import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isAdminRequest } from "@/lib/admin-auth";
import { isSameCompanyName, isSameTicker, normalizeTicker } from "@/lib/edinet";
import { NOT_HIDDEN_FILTER } from "@/lib/listing-cancel";

// 2026/12/27新設: 同じ会社が2行以上登録されてしまった場合の「重複の自動整理」。
// 1) 会社名(株式会社の有無・全角半角・空白の違いを無視)または証券コードが同じ行をグループにまとめる
// 2) グループごとに「分析データがいちばん入っている行」を残す
// 3) 残す行の空欄は、消す行の値で補う(証券コード・上場日・書類IDなど)
// 4) お気に入り登録などの紐づきを残す行に付け替えてから、消す行を削除する
// execute を付けない呼び出しは「予定の確認(何も変更しない)」だけを返す。

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// company_id で銘柄に紐づく表(付け替えに失敗しても処理は止めない)
const LINKED_TABLES = [
  "favorite_companies", "purchased_stocks", "virtual_investments", "stock_price_history",
  "company_news", "company_news_state", "paid_access_logs", "infographics",
];

function richness(row: Record<string, any>): number {
  let n = 0;
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined || v === "" || v === false) continue;
    n += 1;
    // 分析済み・目論見書取得済みの行を強く優先する
    if ((k === "analysis_detail" || k === "raw_prospectus") && v) n += 20;
  }
  return n;
}

export async function POST(req: NextRequest) {
  try {
    if (!isAdminRequest(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { execute } = await req.json().catch(() => ({ execute: false }));
    const supabase = getSupabase();

    const { data: rows, error } = await supabase
      .from("ipo_companies")
      .select("*")
      .or(NOT_HIDDEN_FILTER);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const list = rows ?? [];
    const groups: any[][] = [];
    const used = new Set<string>();
    for (const a of list) {
      if (used.has(a.id)) continue;
      const g = [a];
      used.add(a.id);
      for (const b of list) {
        if (used.has(b.id)) continue;
        const sameTicker = isSameTicker(a.ticker, b.ticker);
        if (sameTicker || g.some(x => isSameCompanyName(x.name, b.name))) {
          g.push(b);
          used.add(b.id);
        }
      }
      if (g.length > 1) groups.push(g);
    }

    const plan = groups.map(g => {
      const sorted = [...g].sort((x, y) => richness(y) - richness(x));
      const keep = sorted[0];
      const remove = sorted.slice(1);
      const fill: Record<string, any> = {};
      for (const r of remove) {
        for (const [k, v] of Object.entries(r)) {
          if (["id", "created_at", "updated_at"].includes(k)) continue;
          const cur = (keep as any)[k];
          const empty = cur === null || cur === undefined || cur === "";
          if (empty && v !== null && v !== undefined && v !== "" && !(k in fill)) fill[k] = v;
        }
      }
      return {
        name: keep.name,
        keep: { id: keep.id, name: keep.name, ticker: keep.ticker ?? null, listing_date: keep.listing_date ?? null },
        remove: remove.map(r => ({ id: r.id, name: r.name, ticker: r.ticker ?? null, listing_date: r.listing_date ?? null })),
        fill_fields: Object.keys(fill),
        _fill: fill,
      };
    });

    // 証券コードの表記直し: EDINET形式の5文字(「249A0」)で保存されているものを、4文字(「249A」)に直す
    // (重複グループの「残す行」は、あとで整理する際にこの直しも受ける)
    const removeIds = new Set(plan.flatMap(p => p.remove.map(r => r.id)));
    const tickerFixes = list
      .filter(r => r.ticker && normalizeTicker(r.ticker) !== r.ticker && !removeIds.has(r.id))
      .map(r => ({ id: r.id, name: r.name, from: r.ticker as string, to: normalizeTicker(r.ticker) as string }));

    if (!execute) {
      return NextResponse.json({ groups: plan.map(({ _fill, ...p }) => p), ticker_fixes: tickerFixes.map(({ id, ...x }) => x) });
    }

    const done: string[] = [];
    const failed: string[] = [];
    for (const p of plan) {
      try {
        if (typeof p._fill.ticker === "string") p._fill.ticker = normalizeTicker(p._fill.ticker);
        if (Object.keys(p._fill).length > 0) {
          const { error: upErr } = await supabase.from("ipo_companies").update(p._fill).eq("id", p.keep.id);
          if (upErr) throw new Error(`補完に失敗: ${upErr.message}`);
        }
        for (const r of p.remove) {
          for (const table of LINKED_TABLES) {
            await supabase.from(table).update({ company_id: p.keep.id }).eq("company_id", r.id);
          }
          const { error: delErr } = await supabase.from("ipo_companies").delete().eq("id", r.id);
          if (delErr) throw new Error(`削除に失敗: ${delErr.message}`);
        }
        done.push(p.name);
      } catch (e: any) {
        failed.push(`${p.name}: ${e?.message ?? e}`);
      }
    }
    // 証券コードの表記直し(重複整理のあとで行うので、正しい4文字のコードが重複しない)
    const fixedTickers: string[] = [];
    for (const fx of tickerFixes) {
      const { error: tErr } = await supabase.from("ipo_companies").update({ ticker: fx.to }).eq("id", fx.id);
      if (tErr) failed.push(`${fx.name}(証券コード ${fx.from}→${fx.to}): ${tErr.message}`);
      else fixedTickers.push(`${fx.name} ${fx.from}→${fx.to}`);
    }
    return NextResponse.json({ success: failed.length === 0, merged: done, failed, fixed_tickers: fixedTickers });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "整理に失敗しました" }, { status: 500 });
  }
}
