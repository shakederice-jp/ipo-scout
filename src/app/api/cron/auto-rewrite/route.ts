import { NextRequest, NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { processQueue, enqueueRewrite, type TriggerNews } from "@/lib/auto-rewrite";
import { createClient } from "@supabase/supabase-js";

// 2026/12/17新設: 重要な新情報による「分析の自動書き直し」の実行役(src/lib/auto-rewrite.ts)。
// 毎日2回(vercel.json。企業ニュースの収集のあと)。待ち行列から、1回につき最大2銘柄を書き直す。
// 手動で試すとき(管理画面にログインした状態で開く):
//   ?dry=1           … 書き直す予定の銘柄だけを表示(実行しない)
//   ?company=<ID>    … その銘柄の、直近の新情報(company_news)を待ち行列に入れて、今すぐ書き直す(動作確認用)
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const dry = sp.get("dry") === "1";
  const company = sp.get("company") || undefined;
  try {
    if (company && !dry) {
      const d = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
      const { data: news } = await d.from("company_news").select("published_on, headline, summary, source_name, source_url, category")
        .eq("company_id", company).order("published_on", { ascending: false }).limit(3);
      if (!news || news.length === 0) return NextResponse.json({ ok: false, error: "この銘柄には、保存された新情報がありません" });
      const ok = await enqueueRewrite(company, news.map((n: any) => ({ ...n, importance: "high" })) as any);
      if (!ok) return NextResponse.json({ ok: false, error: "待ち行列に入れられませんでした(テーブルは作成済みですか)" });
    }
    const r = await processQueue({ onlyCompany: company, ignoreCooldown: !!company, dry });
    return NextResponse.json({ ok: true, ...r });
  } catch (e: any) {
    console.error("auto-rewrite cron error:", e);
    return NextResponse.json({ ok: false, error: e?.message ?? "unknown" }, { status: 500 });
  }
}
