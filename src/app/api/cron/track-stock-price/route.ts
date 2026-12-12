import { NOT_CANCELLED_FILTER } from "@/lib/listing-cancel";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyAdmin } from "@/lib/notify-admin";
import { fetchDailyBars, isAutoPriceSupported } from "@/lib/yahoo-price";

// 2026/9/6新設: 「100万円投資シミュレーション」機能用の日次株価取得バッチ。
// 上場済み銘柄(ticker設定済み)の株価をYahoo Financeから毎日取得し、
// stock_price_history に1日1レコードずつ積み上げる。detect-ipo-price(初値の
// 一度きりの検出)とは別物で、こちらは上場後ずっと・期限なく動き続ける想定。
export const maxDuration = 60;

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// Yahoo Financeから直近の株価を取得(直近5営業日のうち最新の終値)
// 2026/9/26: 取得処理は共通処理(src/lib/yahoo-price.ts)に切り替えた(動作は従来と同じ)。
async function fetchStockPrice(ticker: string): Promise<number | null> {
  const bars = await fetchDailyBars(ticker, "5d");
  return bars.length > 0 ? bars[bars.length - 1].close : null;
}

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const expected = "Bearer " + process.env.CRON_SECRET;
  if (authHeader !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabase();
  const today = new Date().toISOString().slice(0, 10);

  // 上場日を過ぎていてtickerが設定されている銘柄はすべて対象(初値取得済み/未取得を問わない)
  const { data: allTargets, error } = await supabase
    .from("ipo_companies")
    .select("id, name, ticker, listing_date, exchange")
    .lte("listing_date", today)
    .not("ticker", "is", null)
    .or(NOT_CANCELLED_FILTER); // 2026/12/12: 上場中止の銘柄は株価を取りに行かない

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // 2026/10/24(⑩): 名証・福証・札証のみに上場している銘柄は、Yahoo Financeで株価を取得できないため対象から外す
  // (毎回「株価取得失敗」になって、失敗が多発の通知が出るのを防ぐ)。
  const targets = (allTargets ?? []).filter((c: any) => isAutoPriceSupported(c.exchange));
  const skippedUnsupported = (allTargets ?? []).length - targets.length;

  if (targets.length === 0) {
    return NextResponse.json({ message: "追跡対象銘柄なし", updated: 0, skippedUnsupported });
  }

  const failures: string[] = [];
  let updatedCount = 0;

  for (const company of targets) {
    const price = await fetchStockPrice(company.ticker);
    if (!price) {
      failures.push("⚠️ " + company.name + "(" + company.ticker + "): 株価取得失敗");
      continue;
    }

    // company_id + price_date のuniqueキーでupsertし、同日の再実行でも重複しない
    const { error: upsertError } = await supabase
      .from("stock_price_history")
      .upsert(
        {
          company_id: company.id,
          price_date: today,
          price,
          fetched_at: new Date().toISOString(),
        },
        { onConflict: "company_id,price_date" }
      );

    if (upsertError) {
      failures.push("❌ " + company.name + ": 保存エラー - " + upsertError.message);
    } else {
      updatedCount++;
    }
  }

  // 2026/11/29追加: 上場14日以内の銘柄の株価取得に失敗したときは、失敗の割合に関係なく通知する
  // (新規上場銘柄だけ100万円シミュレーションが出なくなるのを早く気づけるように)。
  const newFailed = targets
    .filter((c: any) => Date.now() - new Date(String(c.listing_date).slice(0, 10)).getTime() <= 14 * 24 * 60 * 60 * 1000)
    .filter((c: any) => failures.some((f) => f.includes(c.name)))
    .map((c: any) => "・" + c.name + "(" + c.ticker + ")");
  if (newFailed.length > 0 && !(failures.length >= targets.length / 2)) {
    await notifyAdmin(
      "新規上場銘柄の株価取得に失敗しました",
      ["次の銘柄は株価を取得できませんでした(100万円シミュレーションが表示されません)。", ...newFailed, "", "翌日の自動取得で復旧しない場合は、管理画面の「初値・騰落率入力」から手入力してください。"].join("\n"),
      "warn"
    );
  }

  // 失敗が多い場合のみ管理者に通知(毎日の正常完了メールで受信箱を埋めないため)
  if (failures.length > 0 && failures.length >= targets.length / 2) {
    await notifyAdmin(
      "株価追跡バッチで失敗が多発",
      failures.join("\n"),
      "warn"
    );
  }

  return NextResponse.json({
    success: true,
    updated: updatedCount,
    failed: failures.length,
    failures,
    skippedUnsupported,
    fetched_at: new Date().toISOString(),
  });
}
