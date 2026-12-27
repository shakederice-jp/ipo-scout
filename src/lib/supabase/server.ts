import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { IpoCompany } from "@/types/ipo";
import { NOT_HIDDEN_FILTER, HIDDEN_STATUS } from "@/lib/listing-cancel";
import { SHOWCASE_MODE } from "@/lib/showcase";
import { cache } from "react";

function getEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return { url, key };
}

export function createSupabaseServerClient(): SupabaseClient | null {
  const { url, key } = getEnv();
  if (!url || !key) return null;
  return createClient(url, key);
}

export async function createSupabaseRouteClient() {
  const { url, key } = getEnv();
  if (!url || !key) return null;
  const cookieStore = await cookies();

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {}
      },
    },
  });
}

export async function fetchIpoCompanies(): Promise<{
  data: IpoCompany[] | null;
  error: string | null;
}> {
  const supabase = createSupabaseServerClient();
  if (!supabase) {
    return {
      data: null,
      error: "Supabase の環境変数（NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY）が設定されていません。",
    };
  }

  const { data, error } = await supabase
    .from("ipo_companies")
    .select("id,name,sector,listing_date,ai_summary,ticker,created_at,status,highlight,ai_score,exchange,biz_type")
    .or(NOT_HIDDEN_FILTER) // 2026/12/18: 対象外(名証・福証・札証のみ)の銘柄は除く
    .order("listing_date", { ascending: true, nullsFirst: false });

  if (error) {
    return { data: null, error: error.message };
  }

  // 月ごと（現在・過去・未来を問わず）に、上場日が早い順で先頭2社を無料開放とする
  const monthFreeCount: Record<string, number> = {};
  const result = (data as IpoCompany[]).map((company) => {
    const monthKey = company.listing_date
      ? company.listing_date.slice(0, 7)
      : "unknown";
    if (monthKey === "unknown") {
      return { ...company, is_free: SHOWCASE_MODE }; // 2026/12/19: 公開用モードでは全銘柄を無料公開
    }
    monthFreeCount[monthKey] = (monthFreeCount[monthKey] ?? 0) + 1;
    const isFree = SHOWCASE_MODE || monthFreeCount[monthKey] <= 2; // 2026/12/19: 公開用モードでは全銘柄を無料公開
    return {
      ...company,
      is_free: isFree,
    };
  });

  return { data: result, error: null };
}

export async function fetchIpoCompaniesForCalendar(): Promise<{
  data: IpoCompany[] | null;
  error: string | null;
}> {
  const supabase = createSupabaseServerClient();
  if (!supabase) {
    return {
      data: null,
      error: "Supabase の環境変数が設定されていません。",
    };
  }
  const { data, error } = await supabase
  .from("ipo_companies")
  .select("*")
  .or(NOT_HIDDEN_FILTER) // 2026/12/18: 対象外の銘柄は除く
  .order("listing_date", { ascending: true, nullsFirst: false });

  if (error) {
    return { data: null, error: error.message };
  }

  return { data: data as IpoCompany[], error: null };
}

export async function fetchIpoCompanyById(id: string): Promise<{
  data: IpoCompany | null;
  error: string | null;
  order: number | null;
}> {
  const supabase = createSupabaseServerClient();
  if (!supabase) {
    return { data: null, error: "Supabase の環境変数が設定されていません。", order: null };
  }

  const { data, error } = await supabase
    .from("ipo_companies")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) {
    return { data: null, error: error?.message ?? "銘柄が見つかりません", order: null };
  }
  // 2026/12/18: 対象外(名証・福証・札証のみ)の銘柄は、見つからないものとして扱う
  if ((data as any).status === HIDDEN_STATUS) {
    return { data: null, error: "銘柄が見つかりません", order: null };
  }

  const { data: allData } = await supabase
    .from("ipo_companies")
    .select("id")
    .or(NOT_HIDDEN_FILTER)
    .order("listing_date", { ascending: true, nullsFirst: false });

  const order = allData ? allData.findIndex((c) => c.id === id) + 1 : null;

  return { data: data as IpoCompany, error: null, order };
}

// 2026/12/27新設(表示速度の改善): 銘柄の分析ページ(通常版・初心者向け)が使う銘柄1件の取得。
//  ・以前は select("*") で、ページに使わない巨大な列(目論見書の本文 raw_prospectus)まで毎回読んでいた。
//    画面(page.tsx / beginner/page.tsx / toClientCompany / buildKeyFacts)が使う列だけを読む。
//    万一、列名の違いでエラーになったときは、従来どおり "*" で読み直す(表示が止まらないように)。
//  ・「並び順(order)」を数えるための全銘柄のid取得は、分析ページでは使っていないので行わない。
//  ・React の cache() で包み、同じ表示の中で generateMetadata と本体が同じ銘柄を二重に取得しないようにする。
const PAGE_COMPANY_COLUMNS = [
  "id", "name", "ticker", "exchange", "sector", "biz_type",
  "listing_date", "listing_date_confirmed", "bb_start_date", "apply_start_date",
  "lockup_90_date", "lockup_180_date", "price_range_min", "price_range_max",
  "ipo_price", "initial_price", "price_change_rate", "status", "highlight",
  "ai_score", "ai_summary", "infographic_url", "created_at", "updated_at",
  "structured_data", "analysis_deep_dive", "analysis_summary", "analysis_detail",
  "analysis_axes_short", "analysis_axes_mid", "analysis_axes_long", "analysis_market",
  "visualization_data",
].join(",");

export const fetchIpoCompanyForPage = cache(
  async (id: string): Promise<{ data: any | null; error: string | null }> => {
    const supabase = createSupabaseServerClient();
    if (!supabase) return { data: null, error: "Supabase の環境変数が設定されていません。" };
    // ハイフンを含む場合はUUID、そうでなければティッカーコードとして検索
    const byId = id.includes("-");
    const run = (cols: string) => {
      const q = supabase.from("ipo_companies").select(cols);
      return byId ? q.eq("id", id).single() : q.eq("ticker", id.toUpperCase()).single();
    };
    let res: { data: any; error: any } = await run(PAGE_COMPANY_COLUMNS);
    if (res.error && (res.error.code === "42703" || /does not exist/i.test(res.error.message ?? ""))) {
      res = await run("*");
    }
    if (res.error || !res.data) return { data: null, error: res.error?.message ?? "銘柄が見つかりません" };
    // 対象外(名証・福証・札証のみ)の銘柄は、見つからないものとして扱う
    if (res.data.status === HIDDEN_STATUS) return { data: null, error: "銘柄が見つかりません" };
    return { data: res.data, error: null };
  }
);
