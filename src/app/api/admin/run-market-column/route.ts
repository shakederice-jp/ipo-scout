import { SELF_URL } from "@/lib/base-path";
import { NextResponse } from "next/server";

// 2026/12/12新設: 管理者ログイン中に、URLを開くだけで「市況コラム」を試せるプロキシ(中でCRON_SECRETを付けてcronを呼ぶ)。
//   …/api/admin/run-market-column?dry=1   → 試し書き(メールは送らず、タイトルと本文を画面に表示)
//   …/api/admin/run-market-column?force=1 → 本番どおりメールを送る(今日すでに送っていても、もう一度)
export const maxDuration = 180;

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const qs = new URLSearchParams();
    if (searchParams.get("dry") === "1") qs.set("dry", "1");
    if (searchParams.get("force") === "1") qs.set("force", "1");
    const res = await fetch(`${SELF_URL}/api/cron/market-column${qs.toString() ? `?${qs}` : ""}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    const data = await res.json();
    return NextResponse.json(data);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message }, { status: 500 });
  }
}
