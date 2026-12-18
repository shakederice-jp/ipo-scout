import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { postToX } from "@/lib/post-to-x";
import { notifyAdmin } from "@/lib/notify-admin";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// 初値・騰落率の更新
export async function POST(req: NextRequest) {
  const { stockId, initialPrice, priceChangeRate, status } = await req.json();

  if (!stockId) {
    return NextResponse.json({ error: "stockId is required" }, { status: 400 });
  }

  // 更新前の状態を取得（初値が「今回はじめて」入力されたかどうかを判定するため）
  const { data: before } = await supabase
    .from("ipo_companies")
    .select("name, ticker, ipo_price, initial_price, listing_date")
    .eq("id", stockId)
    .single();

  // 2026/12/18追加: 騰落率が空欄のときは、公募価格と初値から自動で計算して入れる(手入力の手間と入れ忘れを防ぐ)
  let autoRate: number | null = null;
  if (initialPrice != null && priceChangeRate == null && before?.ipo_price && Number(initialPrice) > 0) {
    autoRate = Math.round(((Number(initialPrice) - Number(before.ipo_price)) / Number(before.ipo_price)) * 1000) / 10;
  }

  const { error } = await supabase
    .from("ipo_companies")
    .update({
      ...(initialPrice != null ? { initial_price: Number(initialPrice) } : {}),
      ...(priceChangeRate != null ? { price_change_rate: Number(priceChangeRate) } : autoRate != null ? { price_change_rate: autoRate } : {}),
      ...(status ? { status } : initialPrice != null && Number(initialPrice) > 0 && before?.listing_date && String(before.listing_date).slice(0, 10) <= new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10) ? { status: "上場済" } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", stockId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // 2026/11/29追加: 手入力した初値を株価履歴(stock_price_history)にも1件入れる。
  // 「公募価格で100万円買っていたら現在」の表示は株価履歴を使うため、これが無いと
  // 手入力した銘柄(特に名証・福証・札証)では表示が出なかった。同じ日付の行が既にあれば上書きしない。
  if (initialPrice != null && Number(initialPrice) > 0) {
    try {
      const priceDate = before?.listing_date
        ? String(before.listing_date).slice(0, 10)
        : new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
      await supabase
        .from("stock_price_history")
        .upsert(
          { company_id: stockId, price_date: priceDate, price: Number(initialPrice), fetched_at: new Date().toISOString() },
          { onConflict: "company_id,price_date", ignoreDuplicates: true }
        );
    } catch (e) {
      console.error("手入力初値の株価履歴への保存に失敗:", e);
    }
  }

  // X初値実況投稿：初値が「今回はじめて」入力された場合のみ投稿
  // 2026/12/18追加: 上場日から2日(日本時間)を過ぎた銘柄は投稿しない。
  // 自動取得に失敗していた古い銘柄の初値を後から手入力したとき、「初値がつきました」と今ごろ投稿してしまうのを防ぐ。
  const todayJst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const daysSinceListing = before?.listing_date
    ? Math.floor((new Date(todayJst).getTime() - new Date(String(before.listing_date).slice(0, 10)).getTime()) / 86400000)
    : null;
  const isFreshListing = daysSinceListing != null && daysSinceListing >= 0 && daysSinceListing <= 2;
  const isFirstTimeInitialPrice = before && before.initial_price == null && initialPrice != null && isFreshListing;
  if (process.env.X_AUTOPOST_ENABLED === "true" && isFirstTimeInitialPrice && before) {
    try {
      const ipoPrice = before.ipo_price;
      const newInitialPrice = Number(initialPrice);
      const rate = priceChangeRate != null
        ? Number(priceChangeRate)
        : (ipoPrice ? Math.round(((newInitialPrice - ipoPrice) / ipoPrice) * 1000) / 10 : null);
      const rateText = rate != null ? `（${rate >= 0 ? "+" : ""}${rate}%）` : "";
      const emoji = rate != null ? (rate >= 0 ? "📈" : "📉") : "📊";

      const tweetText = `${emoji} ${before.name}（${before.ticker ?? ""}）\n\n` +
        `初値がつきました。\n` +
        (ipoPrice ? `公募価格 ${ipoPrice.toLocaleString()}円 → 初値 ${newInitialPrice.toLocaleString()}円${rateText}\n\n` : `初値 ${newInitialPrice.toLocaleString()}円\n\n`) +
        `#IPO #初値`;

      const postResult = await postToX(tweetText.slice(0, 140));
      if (!postResult.success) {
        await notifyAdmin(
          `⚠️ X投稿失敗: ${before.name}（初値実況）`,
          `エラー: ${postResult.error}`,
          "warn"
        );
      }
    } catch (e: any) {
      await notifyAdmin(`⚠️ X投稿エラー: ${before.name}（初値実況）`, String(e), "warn");
    }
  }

  return NextResponse.json({ success: true });
}