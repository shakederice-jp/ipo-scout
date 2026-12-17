// 2026/12/17新設: 重要な新情報(決算・増資・株価の急変など)があったときの、分析の「自動書き直し」。
//
// 経緯: 「重要な新情報あり(再分析の検討)」のメールは、これまですべて「分析を書き直してほしい」ものだった。
//       そこで確認なしで自動的に書き直し、管理者への報告は金曜夕方の1通だけにした(マイケルさんの指示)。
//
// 流れ
//  1. company-news.ts が重要な新情報を保存したら、enqueueRewrite() で待ち行列(analysis_rewrite_log)に入れる
//  2. api/cron/auto-rewrite が、待ち行列から1回につき最大2銘柄を取り出して書き直す(processQueue)
//       ・書き直す前の分析を、必ず log.before_data に保存する(元に戻せる)
//       ・STEP4と同じ部品(総合スコア・まずここに注目・株価シナリオ・初心者向け)を、出典つきの最新情報を足して再生成する
//       ・保存は analyze の save_results(rewrite:true)。X下書き・再掲予約・トレンド記事は作らない
//       ・原文(有価証券届出書)との照合(校正)は行わない。新情報は届出書に載っていないため、照合すると正しい情報まで消えてしまう
//       ・9軸の詳細レポート(STEP5〜)・図表・深掘りは書き直さない
//  3. api/cron/rewrite-report が、金曜夕方に、その週に書き直した銘柄をまとめて1通だけ報告する
//       (書き直しが無い週は送らない。失敗が続いて止まったものだけは、すぐ知らせる)
import { createClient } from "@supabase/supabase-js";
import { SELF_URL } from "./base-path";
import { internalAuthHeaders } from "./admin-auth";
import { notifyAdmin, escapeHtml } from "./notify-admin";
import type { NewsItem } from "./company-news";

const DAY = 24 * 60 * 60 * 1000;
const db = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const LOG = "analysis_rewrite_log";

export const MAX_ATTEMPTS = 2;           // 失敗しても、ここまでは自動でやり直す
export const COOLDOWN_MS = 2 * DAY;      // 同じ銘柄を、完了から2日以内には書き直さない(待ち行列には残る)
const STALE_RUNNING_MS = 15 * 60 * 1000; // 実行中のまま止まった(関数が強制終了された)ものは、待ちに戻す
const SITE = "https://finance-tower.com/ipo-jp";

export type TriggerNews = {
  date: string;
  headline: string;
  summary: string | null;
  source_name: string | null;
  source_url: string;
  category: string | null;
};

const slim = (i: NewsItem): TriggerNews => ({
  date: i.published_on, headline: i.headline, summary: i.summary,
  source_name: i.source_name, source_url: i.source_url, category: i.category,
});

// ---- 待ち行列に入れる(入れられたら true) ----
export async function enqueueRewrite(companyId: string, items: NewsItem[]): Promise<boolean> {
  try {
    const d = db();
    const news = items.map(slim);
    const { data: pending, error } = await d.from(LOG).select("id, trigger_news").eq("company_id", companyId).eq("status", "pending").limit(1);
    if (error) throw error;
    if (pending && pending.length > 0) {
      const merged: TriggerNews[] = [...(pending[0].trigger_news ?? [])];
      for (const n of news) if (!merged.some((m) => m.source_url === n.source_url)) merged.push(n);
      const { error: e2 } = await d.from(LOG).update({ trigger_news: merged }).eq("id", pending[0].id);
      if (e2) throw e2;
    } else {
      const { error: e3 } = await d.from(LOG).insert({ company_id: companyId, trigger_news: news });
      if (e3) throw e3;
    }
    return true;
  } catch (e: any) {
    console.error("auto-rewrite: 待ち行列に入れられませんでした", e?.message ?? e);
    return false;
  }
}

// ---- 分析に足す「最新情報」の文章 ----
export function formatNewsForPrompt(items: TriggerNews[]): string {
  const lines = items.slice(0, 6).map(
    (n) => `・${n.date} ${n.headline}${n.summary ? `（${n.summary}）` : ""} 〔出典: ${n.source_name ?? n.source_url}〕`
  );
  return `【最新情報（Web検索で出典を確認済み。分析の前提が変わりうる重要な新情報）】
${lines.join("\n")}
【上記・最新情報の扱い方】
- 上の最新情報は、【実データ】と同じように事実として扱い、分析に反映すること。最新情報で前提が変わる点（業績の見通し・資本政策・株価の評価・リスクなど）は、total_score・各グレード・axes_scores・summary・insights・scenarios を新たに見直すこと
- 最新情報に書かれていない数値・事実は作らない。最新情報の内容を、実データと食い違う形で言い換えない
- 時点を示すときは「2026年12月時点」のように書く。売買の助言や、「確実」「必ず」「絶対」の表現は使わない
- 1文の読点（、）は1つまでにし、長くなる文は2文に分けること`;
}

// ---- 1銘柄を書き直す ----
type LogRow = { id: string; company_id: string; attempts: number; trigger_news: TriggerNews[] };

async function callAnalyze(body: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${SELF_URL}/api/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...internalAuthHeaders() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(110000),
  });
  const data: any = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok || data?.error) throw new Error(`${String(body.part ?? (body.save_results ? "save" : "?"))}: ${String(data?.error ?? `HTTP ${res.status}`).slice(0, 150)}`);
  return data;
}

export type RewriteOutcome = { logId: string; name: string; ok: boolean; message: string };

async function rewriteOne(row: LogRow): Promise<RewriteOutcome> {
  const d = db();
  const attempts = row.attempts + 1;
  await d.from(LOG).update({ status: "running", started_at: new Date().toISOString(), attempts, error: null }).eq("id", row.id);
  let name = row.company_id;
  try {
    const { data: co } = await d.from("ipo_companies").select("id, name, analysis_summary, analysis_detail, ai_summary").eq("id", row.company_id).single();
    if (!co) throw new Error("銘柄が見つかりません");
    name = co.name ?? name;
    if (!co.analysis_summary) throw new Error("分析が未作成の銘柄のため書き直しません");

    // 書き直す前の分析を、先に保存しておく(最初の試行の内容を残す。やり直し時は上書きしない)
    const before = { analysis_summary: co.analysis_summary, analysis_detail: co.analysis_detail, ai_summary: co.ai_summary ?? null };
    const { data: cur } = await d.from(LOG).select("before_data").eq("id", row.id).single();
    if (!cur?.before_data) await d.from(LOG).update({ before_data: before }).eq("id", row.id);

    const extra = formatNewsForPrompt(row.trigger_news);
    const [score, insights, scenarios] = await Promise.all([
      callAnalyze({ id: co.id, part: "score", extra_news: extra }),
      callAnalyze({ id: co.id, part: "insights", extra_news: extra }),
      callAnalyze({ id: co.id, part: "scenarios", extra_news: extra }),
    ]);
    const merged: Record<string, any> = { ...score, ...insights, ...scenarios };

    // 初心者向けの書き直し(失敗しても続行。管理画面のSTEP4と同じ扱い)
    try {
      const b = await callAnalyze({ id: co.id, part: "insights_beginner", insights: merged.insights ?? [] });
      if (Array.isArray(b?.details_beginner) && Array.isArray(merged.insights)) {
        merged.insights = merged.insights.map((ins: any, i: number) => ({ ...ins, detail_beginner: b.details_beginner[i] ?? "" }));
      }
    } catch (e) { console.error("auto-rewrite: 初心者向けの書き直しに失敗(続行)", e); }

    merged.proofread = { checked_at: new Date().toISOString(), fixed: 0, unresolved_count: 0, skipped: "新情報による自動書き直し(原文との照合なし)" };
    await callAnalyze({ id: co.id, save_results: merged, rewrite: true });

    const after_summary = {
      total_score: merged.total_score ?? null, grade: merged.grade ?? null,
      summary: String(merged.summary ?? "").slice(0, 400),
      insight_titles: Array.isArray(merged.insights) ? merged.insights.map((i: any) => i?.title).filter(Boolean) : [],
    };
    await d.from(LOG).update({ status: "done", finished_at: new Date().toISOString(), after_summary, error: null }).eq("id", row.id);
    return { logId: row.id, name, ok: true, message: `書き直しました(${after_summary.total_score ?? "?"}点・${after_summary.grade ?? "?"})` };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 300);
    const final = attempts >= MAX_ATTEMPTS;
    await d.from(LOG).update({ status: final ? "failed" : "pending", finished_at: final ? new Date().toISOString() : null, error: msg }).eq("id", row.id);
    if (final) {
      // 何度やっても失敗したものだけは、金曜まで待たずにすぐ知らせる
      await notifyAdmin(`分析の自動書き直しに失敗しました（${escapeHtml(name)}）`, escapeHtml(`${msg}\n\n分析ページ: ${SITE}/analysis/${row.company_id}\n※ 書き直し前の分析はそのまま残っています。`), "warn");
    }
    return { logId: row.id, name, ok: false, message: `失敗(${attempts}/${MAX_ATTEMPTS}回目): ${msg}` };
  }
}

// ---- 待ち行列を処理する(1回の実行で、時間に余裕のある範囲で最大2銘柄) ----
export async function processQueue(opts: { budgetMs?: number; onlyCompany?: string; ignoreCooldown?: boolean; dry?: boolean } = {}) {
  const started = Date.now();
  const budget = opts.budgetMs ?? 140000; // これを過ぎたら、新しい銘柄は始めない(1銘柄に最大約2分かかる)
  const d = db();

  // 実行中のまま止まったものを戻す
  const staleBefore = new Date(Date.now() - STALE_RUNNING_MS).toISOString();
  await d.from(LOG).update({ status: "pending" }).eq("status", "running").lt("started_at", staleBefore);

  let q = d.from(LOG).select("id, company_id, attempts, trigger_news, created_at").eq("status", "pending").order("created_at", { ascending: true });
  if (opts.onlyCompany) q = q.eq("company_id", opts.onlyCompany);
  const { data: rows, error } = await q.limit(20);
  if (error) throw new Error(`待ち行列を読めません: ${error.message}`);

  const outcomes: RewriteOutcome[] = [];
  const skipped: string[] = [];
  const planned: string[] = [];
  for (const row of (rows ?? []) as LogRow[]) {
    if (Date.now() - started > budget) break;
    if (!opts.ignoreCooldown) {
      const { data: last } = await d.from(LOG).select("finished_at").eq("company_id", row.company_id).eq("status", "done").order("finished_at", { ascending: false }).limit(1);
      const lastAt = last?.[0]?.finished_at ? new Date(last[0].finished_at).getTime() : 0;
      if (lastAt && Date.now() - lastAt < COOLDOWN_MS) { skipped.push(row.company_id); continue; }
    }
    if (opts.dry) { planned.push(row.company_id); continue; }
    outcomes.push(await rewriteOne(row));
  }
  return { outcomes, skippedByCooldown: skipped, planned, pendingCount: (rows ?? []).length };
}

// ---- 金曜夕方の報告(1通) ----
export async function sendWeeklyReport(): Promise<{ sent: boolean; done: number; failed: number }> {
  const d = db();
  const { data: rows, error } = await d.from(LOG).select("*").is("reported_at", null).in("status", ["done", "failed"]).order("finished_at", { ascending: true });
  if (error) throw new Error(`報告用の記録を読めません: ${error.message}`);
  const list = rows ?? [];
  if (list.length === 0) return { sent: false, done: 0, failed: 0 };

  const ids = Array.from(new Set(list.map((r: any) => r.company_id)));
  const { data: cos } = await d.from("ipo_companies").select("id, name").in("id", ids);
  const nameOf = new Map<string, string>((cos ?? []).map((c: any) => [c.id, c.name]));
  const jst = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric" }) : "");

  const done = list.filter((r: any) => r.status === "done");
  const failed = list.filter((r: any) => r.status === "failed");

  const blocks: string[] = [];
  for (const r of done as any[]) {
    const b = r.before_data?.analysis_summary ?? {};
    const a = r.after_summary ?? {};
    const scoreLine = `総合評価: ${b.total_score ?? "?"}点(${b.grade ?? "?"}) → ${a.total_score ?? "?"}点(${a.grade ?? "?"})`;
    const news = (r.trigger_news ?? []).map((n: TriggerNews) => `    ・${n.date} ${n.headline}${n.source_name ? `〔${n.source_name}〕` : ""}\n      ${n.source_url}`).join("\n");
    blocks.push(
      `■ ${nameOf.get(r.company_id) ?? r.company_id}（${jst(r.finished_at)}に書き直し）\n` +
      `  きっかけの新情報:\n${news}\n` +
      `  ${scoreLine}\n` +
      `  新しい要約: ${String(a.summary ?? "").replace(/\*\*/g, "").replace(/\n+/g, " ").slice(0, 120)}…\n` +
      `  分析ページ: ${SITE}/analysis/${r.company_id}\n` +
      `  元に戻す(管理画面にログインして開く): ${SITE}/api/admin/rewrite-restore?id=${r.id}`
    );
  }
  const failBlocks = (failed as any[]).map((r) => `■ ${nameOf.get(r.company_id) ?? r.company_id}\n  理由: ${r.error ?? "不明"}\n  (書き直し前の分析はそのまま残っています)\n  分析ページ: ${SITE}/analysis/${r.company_id}`);

  const text =
    `今週、重要な新情報をもとに、次の銘柄の分析を自動で書き直しました。\n` +
    `書き直したのは、分析ページの「総合評価・要約・まずここに注目・株価シナリオ」です(9軸の詳細レポートは書き直していません)。\n` +
    `原文(有価証券届出書)との照合は行っていません。最新情報の出典は各項目のURLです。\n\n` +
    (blocks.length ? blocks.join("\n\n") : "(今週、書き直しが完了した銘柄はありません)") +
    (failBlocks.length ? `\n\n【書き直しに失敗した銘柄】\n${failBlocks.join("\n\n")}` : "");

  await notifyAdmin(`今週の分析の自動書き直し報告（${done.length}銘柄${failed.length ? `・失敗${failed.length}` : ""}）`, escapeHtml(text), "info");
  await d.from(LOG).update({ reported_at: new Date().toISOString() }).in("id", list.map((r: any) => r.id));
  return { sent: true, done: done.length, failed: failed.length };
}

// ---- 元に戻す ----
export async function restoreBefore(logId: string): Promise<{ ok: boolean; message: string }> {
  const d = db();
  const { data: row } = await d.from(LOG).select("id, company_id, before_data, restored_at, status").eq("id", logId).single();
  if (!row) return { ok: false, message: "記録が見つかりません" };
  if (!row.before_data) return { ok: false, message: "書き直し前の内容が保存されていないため、戻せません" };
  if (row.restored_at) return { ok: false, message: "すでに元に戻してあります" };
  const b: any = row.before_data;
  const { error } = await d.from("ipo_companies").update({
    analysis_summary: b.analysis_summary, analysis_detail: b.analysis_detail, ai_summary: b.ai_summary ?? null,
  }).eq("id", row.company_id);
  if (error) return { ok: false, message: `戻せませんでした: ${error.message}` };
  await d.from(LOG).update({ restored_at: new Date().toISOString() }).eq("id", row.id);
  return { ok: true, message: "書き直す前の分析に戻しました" };
}
