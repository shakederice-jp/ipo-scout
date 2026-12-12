import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { generateMarketColumn, quoteLine, COLUMN_SITE_URL } from "@/lib/market-column";
import { sendXPostEmail } from "@/lib/x-email";
import { notifyAdmin, escapeHtml } from "@/lib/notify-admin";

// 2026/12/12新設: 平日の夕方17時(日本時間)に、Xでの拡散を狙った投資家向け「市況コラム」(1,200字以上)を
// 1本作って、管理者宛のメール(X投稿用)で届ける。作り方は src/lib/market-column.ts を参照。
// ・?dry=1  … 試し書き。メールも保存もせず、タイトル・本文・文字数・取得状況だけを画面に返す
// ・?force=1 … 「今日はもう送った」の確認を飛ばして、もう一度作って送る
export const maxDuration = 180;

const KIND = "市況コラム";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const dry = searchParams.get("dry") === "1";
  const force = searchParams.get("force") === "1";

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  try {
    // 今日(日本時間)すでに送ったか / 最近のテーマ(重複を避けるため)
    let recentTitles: string[] = [];
    try {
      const since = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from("x_post_links").select("title, created_at").eq("kind", KIND).gte("created_at", since).order("created_at", { ascending: false }).limit(20);
      if (!error && data) {
        recentTitles = data.map((r: any) => String(r.title ?? "")).filter(Boolean).slice(0, 7);
        const todayJst = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
        const sentToday = data.some((r: any) => new Date(r.created_at).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }) === todayJst);
        if (sentToday && !force && !dry) return NextResponse.json({ ok: true, skipped: "今日はすでに送信済みです(やり直すときは force=1)" });
      }
    } catch {
      // 確認できなくても、そのまま続ける
    }

    const r = await generateMarketColumn({ recentTitles });

    if (!r.ok || !r.postText || !r.title) {
      const reason = r.reason ?? "原因不明";
      if (!dry) {
        await notifyAdmin("市況コラムを作れませんでした", escapeHtml(`${reason}\n\n【見出しの取得状況】\n${r.feedReport.join("\n")}\n\n相場データ: ${r.quotes.length}件`), "warn");
      }
      return NextResponse.json({ ok: false, reason, feedReport: r.feedReport, quotes: r.quotes.length });
    }

    if (dry) {
      return NextResponse.json({
        ok: true, dry: true, title: r.title, bodyLength: r.bodyLength, totalLength: r.postText.length,
        topic: r.topic, warnings: r.warnings, feedReport: r.feedReport, headlineCount: r.headlineCount,
        quotes: r.quotes.map(quoteLine), usedHeadlines: r.usedHeadlines.map((h) => `${h.title}(${h.source})`),
        text: r.postText,
      });
    }

    const li = (s: string) => `<li style="margin:2px 0">${s}</li>`;
    const extraHtml = `
      <div style="margin:16px 0 0;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:11px;color:#475569;line-height:1.7">
        <p style="margin:0 0 4px;font-weight:700">📌 投稿前の確認用(この欄は投稿されません)</p>
        <p style="margin:0 0 4px">本文${r.bodyLength}文字。長文投稿には、X Premium(有料プラン)が必要です。数字は下の相場データが出どころです。投稿前にご確認ください。${r.warnings.length ? `<br/>⚠️ ${escapeHtml(r.warnings.join(" / "))}` : ""}</p>
        <p style="margin:6px 0 2px;font-weight:700">使った相場データ</p>
        <ul style="margin:0;padding-left:18px">${r.quotes.map((q) => li(escapeHtml(quoteLine(q)))).join("")}</ul>
        <p style="margin:6px 0 2px;font-weight:700">根拠にしたニュース見出し</p>
        <ul style="margin:0;padding-left:18px">${r.usedHeadlines.map((h) => li(h.url ? `<a href="${escapeHtml(h.url)}">${escapeHtml(h.title)}</a>(${escapeHtml(h.source)})` : `${escapeHtml(h.title)}(${escapeHtml(h.source)})`)).join("") || li("(なし)")}</ul>
      </div>`;

    const sent = await sendXPostEmail({
      slot: "column", kindLabel: KIND, title: r.title, postText: r.postText, linkUrl: COLUMN_SITE_URL, extraHtml,
    });
    if (!sent.ok) {
      await notifyAdmin("市況コラムのメール送信に失敗しました", escapeHtml(sent.error ?? "原因不明"), "error");
      return NextResponse.json({ ok: false, error: sent.error }, { status: 500 });
    }
    return NextResponse.json({ ok: true, title: r.title, bodyLength: r.bodyLength, warnings: r.warnings });
  } catch (e: any) {
    console.error("市況コラムcronでエラー:", e);
    if (!dry) await notifyAdmin("市況コラムの作成でエラー", escapeHtml(String(e?.message ?? e)), "error");
    return NextResponse.json({ ok: false, error: e?.message ?? "unknown error" }, { status: 500 });
  }
}
