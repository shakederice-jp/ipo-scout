import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { ECONOMIC_EVENTS_PRESET } from "@/lib/economic-events-preset";

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function GET() {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("economic_events")
    .select("id, event_date, event_type, label")
    .order("event_date", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(req: NextRequest) {
  const supabase = getSupabase();
  const body = await req.json();

  // 2026/12/27追加: ボタン1つで、あらかじめ用意した経済指標(src/lib/economic-events-preset.ts)を一括登録する。
  // 同じ日付・同じ種別がすでに登録されていれば飛ばすので、何度押しても二重登録にならない。
  if (body?.action === "bulk") {
    const { data: existing, error: selErr } = await supabase
      .from("economic_events")
      .select("event_date, event_type");
    if (selErr) return NextResponse.json({ error: selErr.message }, { status: 500 });
    const have = new Set((existing ?? []).map((e: any) => `${e.event_date}|${e.event_type}`));
    const toInsert = ECONOMIC_EVENTS_PRESET.filter(e => !have.has(`${e.event_date}|${e.event_type}`));
    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from("economic_events").insert(toInsert);
      if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, added: toInsert.length, skipped: ECONOMIC_EVENTS_PRESET.length - toInsert.length });
  }

  const { event_date, event_type, label } = body;
  if (!event_date || !event_type) return NextResponse.json({ error: "日付とイベント種別は必須です" }, { status: 400 });

  const { error } = await supabase
    .from("economic_events")
    .insert({ event_date, event_type, label: label || null });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
  const supabase = getSupabase();
  const { id } = await req.json();
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const { error } = await supabase.from("economic_events").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}