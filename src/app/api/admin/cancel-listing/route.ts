import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { CANCELLED_STATUS, KNOWN_CANCELLATIONS, type CancelInfo } from "@/lib/listing-cancel";

// 2026/12/12新設: 管理者用。銘柄を「上場中止」にする・元に戻す。
// このAPIは src/proxy.ts により、管理画面にログイン中でなければ動かない(/api/admin/ 配下は全部そうなる)。
//   GET ?action=apply-known                       … lib/listing-cancel.ts に載っている銘柄を、まとめて上場中止にする
//   GET ?action=cancel&code=679A[&reason=…&announced=2026-12-07]  … 1銘柄を上場中止にする
//   GET ?action=restore&code=679A                 … 上場中止を取り消して、日付にもとづく通常の状態に戻す(再上場が決まったとき)
//   GET ?action=list                              … 上場中止の銘柄の一覧
export const maxDuration = 30;

const page = (title: string, body: string) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
     <body style="font-family:sans-serif;max-width:600px;margin:60px auto;padding:0 20px;color:#082b2e;line-height:1.8">
     <h2 style="color:#0d4f52">${title}</h2>${body}</body>`,
    { headers: { "content-type": "text/html; charset=utf-8" } }
  );

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function normalStatus(c: any, today: string): string {
  if (c.listing_date && today >= String(c.listing_date).slice(0, 10)) return "上場済";
  if (c.apply_start_date && today >= c.apply_start_date) return "申込中";
  if (c.bb_start_date && today >= c.bb_start_date) return "BB中";
  return "仮条件決定前";
}

async function cancelOne(supabase: any, code: string, info: CancelInfo): Promise<string> {
  const { data: c } = await supabase.from("ipo_companies").select("id,name,ticker,status,structured_data").eq("ticker", code).maybeSingle();
  if (!c) return `${code}: 登録されていません(スキップ)`;
  const sd = (c.structured_data && typeof c.structured_data === "object") ? c.structured_data : {};
  const prev = c.status === CANCELLED_STATUS ? (sd.listing_cancel?.prev_status ?? null) : (c.status ?? null);
  const next = { ...sd, listing_cancel: { ...info, prev_status: prev } };
  const { error } = await supabase.from("ipo_companies").update({ status: CANCELLED_STATUS, structured_data: next, updated_at: new Date().toISOString() }).eq("id", c.id);
  if (error) return `${c.name}(${code}): 保存に失敗 - ${error.message}`;
  return `${c.name}(${code}): 上場中止にしました`;
}

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const action = sp.get("action") ?? "list";
  const code = (sp.get("code") ?? "").trim().toUpperCase();
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  try {
    if (action === "list") {
      const { data } = await supabase.from("ipo_companies").select("name,ticker,listing_date,structured_data").eq("status", CANCELLED_STATUS);
      const rows = (data ?? []).map((c: any) => `<li>${esc(c.name)}(${esc(c.ticker ?? "")}) 上場予定だった日: ${esc(String(c.listing_date ?? "").slice(0, 10))}</li>`).join("");
      return page("上場中止の銘柄", rows ? `<ul>${rows}</ul>` : "<p>現在、上場中止にしている銘柄はありません。</p>");
    }

    if (action === "apply-known") {
      const lines: string[] = [];
      for (const [k, info] of Object.entries(KNOWN_CANCELLATIONS)) lines.push(await cancelOne(supabase, k, info));
      return page("上場中止を反映しました", `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><p>トップページを再読み込みして、「上場中止」と表示されているか確認してください。</p>`);
    }

    if (!code) return NextResponse.json({ error: "code(証券コード)が必要です" }, { status: 400 });

    if (action === "cancel") {
      const info: CancelInfo = { ...(KNOWN_CANCELLATIONS[code] ?? {}) };
      if (sp.get("reason")) info.reason = sp.get("reason")!;
      if (sp.get("announced")) info.announced = sp.get("announced")!;
      const line = await cancelOne(supabase, code, info);
      return page("上場中止にしました", `<p>${esc(line)}</p>`);
    }

    if (action === "restore") {
      const { data: c } = await supabase.from("ipo_companies").select("id,name,ticker,status,listing_date,bb_start_date,apply_start_date,structured_data").eq("ticker", code).maybeSingle();
      if (!c) return NextResponse.json({ error: "該当する銘柄が見つかりません" }, { status: 404 });
      const sd = (c.structured_data && typeof c.structured_data === "object") ? { ...c.structured_data } : {};
      delete (sd as any).listing_cancel;
      const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      const { error } = await supabase.from("ipo_companies").update({ status: normalStatus(c, today), structured_data: sd, updated_at: new Date().toISOString() }).eq("id", c.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return page("上場中止を取り消しました", `<p>${esc(c.name)}(${esc(code)}) を通常の状態に戻しました。上場日などの日程は、管理画面で入れ直してください。</p>`);
    }
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 });
  }
  return NextResponse.json({ error: "action が不正です" }, { status: 400 });
}
