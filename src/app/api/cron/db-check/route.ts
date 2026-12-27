import { NOT_HIDDEN_FILTER } from "@/lib/listing-cancel";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyAdmin } from "@/lib/notify-admin";
import { isAdminRequest } from "@/lib/admin-auth";

export const maxDuration = 60;

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: NextRequest) {
    // 2026/9/26: パスワードの直書きをやめ、定期実行の合言葉か管理画面のログイン状態で判定(src/lib/admin-auth.ts)
    if (!isAdminRequest(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

  const supabase = getSupabase();
  const issues: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const in7days = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const in30days = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // ① 目論見書取得済みなのにai_summaryがない銘柄
  const { data: noSummary } = await supabase
    .from("ipo_companies")
    .select("name, listing_date")
    .or(NOT_HIDDEN_FILTER)
    .not("raw_prospectus", "is", null)
    .is("ai_summary", null);

  if (noSummary && noSummary.length > 0) {
    issues.push(`⚠️ 目論見書あり・ai_summary未生成（${noSummary.length}件）:\n` +
      noSummary.map(c => `  - ${c.name}（${c.listing_date}）`).join("\n"));
  }

 // ② 上場まで7日以内なのにanalysis_summaryがない銘柄（緊急度：高）
 const { data: noAnalysis } = await supabase
 .from("ipo_companies")
 .select("name, listing_date")
    .or(NOT_HIDDEN_FILTER)
 .gte("listing_date", today)
 .lte("listing_date", in7days)
 .is("analysis_summary", null);

if (noAnalysis && noAnalysis.length > 0) {
 issues.push(`🚨 上場7日以内・分析未生成（${noAnalysis.length}件）:\n` +
   noAnalysis.map(c => `  - ${c.name}（${c.listing_date}）`).join("\n"));
}

// ②-B 上場まで8〜30日なのにanalysis_summaryがない銘柄（早期警告・緊急度：中）
const { data: noAnalysisEarly } = await supabase
 .from("ipo_companies")
 .select("name, listing_date")
    .or(NOT_HIDDEN_FILTER)
 .gt("listing_date", in7days)
 .lte("listing_date", in30days)
 .is("analysis_summary", null);

if (noAnalysisEarly && noAnalysisEarly.length > 0) {
 issues.push(`📅 上場8〜30日先・分析未生成（早めの対応推奨、${noAnalysisEarly.length}件）:\n` +
   noAnalysisEarly.map(c => `  - ${c.name}（${c.listing_date}）`).join("\n"));
}

  // ③ 上場済みなのにanalysis_summaryがない銘柄
  const { data: listedNoAnalysis } = await supabase
    .from("ipo_companies")
    .select("name, listing_date")
    .or(NOT_HIDDEN_FILTER)
    .lt("listing_date", today)
    .is("analysis_summary", null);

  if (listedNoAnalysis && listedNoAnalysis.length > 0) {
    issues.push(`📋 上場済み・分析未生成（${listedNoAnalysis.length}件）:\n` +
      listedNoAnalysis.map(c => `  - ${c.name}（${c.listing_date}）`).join("\n"));
  }

  // ④ structured_dataがないのにraw_prospectusがある銘柄（Step2未実行）
  const { data: noStructure } = await supabase
    .from("ipo_companies")
    .select("name, listing_date")
    .or(NOT_HIDDEN_FILTER)
    .not("raw_prospectus", "is", null)
    .is("structured_data", null);

  if (noStructure && noStructure.length > 0) {
    issues.push(`⚠️ 目論見書あり・構造化未実施（${noStructure.length}件）:\n` +
      noStructure.map(c => `  - ${c.name}（${c.listing_date}）`).join("\n"));
  }

  // ④-B 上場市場が空欄・「未確認」「不明」のまま(上場日が前後30日以内)。2026/12/18追加(市場の二重チェックの見張り役)
  // 通常は毎朝の市場クロスチェック(verify-exchange)が確定させるため、ここに出るのは自動確定できなかった銘柄。
  const ago30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data: marketCandidates } = await supabase
    .from("ipo_companies")
    .select("name, ticker, exchange, listing_date")
    .or(NOT_HIDDEN_FILTER)
    .gte("listing_date", ago30)
    .lte("listing_date", in30days);
  const noMarket = (marketCandidates ?? []).filter((c: any) => {
    const ex = String(c.exchange ?? "").trim();
    return !ex || ex === "未確認" || ex === "不明";
  });
  if (noMarket.length > 0) {
    issues.push(`⚠️ 上場市場が未確定のまま（${noMarket.length}件）:\n` +
      noMarket.map((c: any) => `  - ${c.name}（${c.ticker ?? "コード未定"}・${c.listing_date}）市場=${c.exchange ?? "空欄"}`).join("\n") +
      `\n  → 名証・福証・札証のみの銘柄は、サイトで取り上げない方針です。市場を確認し、該当すれば /ipo-jp/api/admin/cancel-listing?action=hide&code=証券コード を開いてください。`);
  }

  // ⑤ 重複登録の疑いがある銘柄
  // 2026/8/31追記: 「かがやきホールディングス」と「かがやきホールディングス株式会社」が
  // 別々の行として二重登録される事故が発覚したことを受けて追加。株式会社等の法人格表記や
  // 空白の違いを無視して社名を正規化し、同じ会社とみられる行が複数あれば警告する。
  const { data: allForDupCheck } = await supabase
    .from("ipo_companies")
    .select("id, name, listing_date")
    .or(NOT_HIDDEN_FILTER);

  if (allForDupCheck) {
    const normalize = (s: string) => s
      .replace(/株式会社|㈱|（株）|\(株\)|合同会社|有限会社/g, "")
      .replace(/[\s　]/g, "")
      .trim();
    const groups = new Map<string, { id: string; name: string; listing_date: string | null }[]>();
    for (const c of allForDupCheck) {
      const key = normalize(c.name);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    }
    const dupGroups = Array.from(groups.values()).filter(g => g.length > 1);
    if (dupGroups.length > 0) {
      issues.push(`🚨 重複登録の疑いがある銘柄（${dupGroups.length}件）:\n` +
        dupGroups.map(g => `  - ${g.map(c => `「${c.name}」（${c.listing_date ?? "日付未定"}）`).join(" と ")}`).join("\n") +
        `\n  → admin画面の「🛠 手動実行ツール」内「🗑 銘柄を削除」にある「🧹 重複銘柄を整理する」を押すと、自動で1つにまとめられます。`);
    }
  }

  // ⑥ 証券コードの形式チェック(2026/12/27追加)
  // 証券コードは4文字(「249A」など)が正しい。EDINET形式の5文字(「249A0」)で入ると、IPOスケジュール表の
  // 銘柄と照合できず二重登録になったり、株価が取れなくなったりする。
  {
    const { data: tickerRows } = await supabase
      .from("ipo_companies")
      .select("id, name, ticker")
      .or(NOT_HIDDEN_FILTER)
      .not("ticker", "is", null);
    const badTickers = (tickerRows ?? []).filter((c: any) => String(c.ticker).trim().length !== 4);
    if (badTickers.length > 0) {
      issues.push(`⚠️ 証券コードが4文字ではない銘柄（${badTickers.length}件）:\n` +
        badTickers.map((c: any) => `  - 「${c.name}」（${c.ticker}）`).join("\n") +
        `\n  → admin画面の「🛠 手動実行ツール」内「🗑 銘柄を削除」にある「🧹 重複銘柄・証券コードを整理する」で、自動で直せます。`);
    }
  }

  // 問題があれば管理者通知
  if (issues.length > 0) {
    await notifyAdmin(
      `DB整合性チェック：${issues.length}件の問題を検出`,
      `確認日時: ${new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}\n\n` +
      issues.join("\n\n"),
      "warn"
    );
    return NextResponse.json({
      ok: false,
      issues_count: issues.length,
      issues,
      checked_at: new Date().toISOString()
    });
  }

  return NextResponse.json({
    ok: true,
    message: "問題なし",
    checked_at: new Date().toISOString()
  });
}