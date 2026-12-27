import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRequest } from "@/lib/admin-auth";
import { normalizeTicker, isSameTicker } from "@/lib/edinet";
import { fetchDailyBars, isAutoPriceSupported } from "@/lib/yahoo-price";

// 2026/12/27新設: 管理画面から、銘柄の証券コードを直接直せるようにする。
// 証券コードが間違っていると、株価・時価総額・100万円シミュレーションが取れなくなるため。
// 入力は全角・小文字・5文字(EDINET形式の「249A0」)でも受け付け、4文字に直して保存する。
// 同じコードが別の銘柄に入っているときは保存せず、その銘柄名を知らせる(二重登録の見落とし防止)。
// 保存したら、その場で今日の株価を取って保存する(翌日の自動取得を待たなくてよいように)。

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: NextRequest) {
  try {
    if (!isAdminRequest(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { company_id, ticker } = await req.json();
    if (!company_id || typeof company_id !== "string") {
      return NextResponse.json({ error: "銘柄を選んでください" }, { status: 400 });
    }
    const code = normalizeTicker(ticker);
    if (!code || !/^[0-9A-Z]{4}$/.test(code)) {
      return NextResponse.json({ error: "証券コードは英数字4文字で入力してください(例: 249A、7203)" }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: company, error: fetchErr } = await supabase
      .from("ipo_companies")
      .select("id, name, ticker, listing_date, exchange")
      .eq("id", company_id)
      .single();
    if (fetchErr || !company) {
      return NextResponse.json({ error: "指定された銘柄が見つかりません" }, { status: 404 });
    }

    const { data: others } = await supabase.from("ipo_companies").select("id, name, ticker").neq("id", company_id).not("ticker", "is", null);
    const dup = (others ?? []).find((o: any) => isSameTicker(o.ticker, code));
    if (dup) {
      return NextResponse.json(
        { error: `証券コード ${code} は、すでに「${dup.name}」に登録されています。同じ会社の二重登録なら、先に「重複銘柄・証券コードを整理する」を押してください。` },
        { status: 409 }
      );
    }

    const { error: upErr } = await supabase.from("ipo_companies").update({ ticker: code }).eq("id", company_id);
    if (upErr) return NextResponse.json({ error: upErr.message }, { status: 500 });

    // 上場日を過ぎていれば、今日の株価をすぐ取得して保存する
    let priceNote = "";
    const today = new Date().toISOString().slice(0, 10);
    const listed = company.listing_date && String(company.listing_date).slice(0, 10) <= today;
    if (listed && isAutoPriceSupported(company.exchange)) {
      try {
        const bars = await fetchDailyBars(code, "5d");
        const price = bars.length > 0 ? bars[bars.length - 1].close : null;
        if (price) {
          const { error: pErr } = await supabase
            .from("stock_price_history")
            .upsert(
              { company_id, price_date: today, price, fetched_at: new Date().toISOString() },
              { onConflict: "company_id,price_date" }
            );
          priceNote = pErr ? `(株価の保存に失敗: ${pErr.message})` : `(株価 ${price.toLocaleString()}円 を取得しました)`;
        } else {
          priceNote = "(株価はまだ取得できませんでした。コードが合っているか確認し、翌日の自動取得を待ってください)";
        }
      } catch {
        priceNote = "(株価の取得に失敗しました。翌日の自動取得を待ってください)";
      }
    }

    return NextResponse.json({ success: true, name: company.name, from: company.ticker ?? null, to: code, priceNote });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "証券コードの修正に失敗しました" }, { status: 500 });
  }
}
