import { NextRequest, NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { sendWeeklyReport } from "@/lib/auto-rewrite";

// 2026/12/17新設: 分析の自動書き直しの、金曜夕方の報告メール(1通だけ)。書き直しが無い週は送らない。
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await sendWeeklyReport()) });
  } catch (e: any) {
    console.error("rewrite-report error:", e);
    return NextResponse.json({ ok: false, error: e?.message ?? "unknown" }, { status: 500 });
  }
}
