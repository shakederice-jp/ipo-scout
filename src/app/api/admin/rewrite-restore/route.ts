import { NextRequest, NextResponse } from "next/server";
import { restoreBefore } from "@/lib/auto-rewrite";

// 2026/12/17新設: 分析の自動書き直しを、書き直す前の内容に戻す(管理画面にログインした状態で、報告メールのリンクを開く)。
// 同じ銘柄が複数回書き直されているときは、新しい書き直しから順に戻すこと。
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ ok: false, error: "idがありません" }, { status: 400 });
  const r = await restoreBefore(id);
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
