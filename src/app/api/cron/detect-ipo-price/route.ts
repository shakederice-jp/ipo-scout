import { NOT_CANCELLED_FILTER } from "@/lib/listing-cancel";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyAdmin } from "@/lib/notify-admin";
import { fetchDailyBarsDetailed, isAutoPriceSupported, describeFetchReason, type FetchReason } from "@/lib/yahoo-price";

export const maxDuration = 60;

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// Yahoo Financeから上場日の終値を取得
// 2026/9/26修正: 以前は「直近5営業日の日足の最初の終値」を使っていたため、上場から数日たって
// 実行されると上場日ではない日の終値を「上場日終値」として保存してしまうことがあった。
// 上場日以降で最初の日足(=上場日の終値)を採用する。
// 2026/12/18修正: 失敗の理由(Yahooにデータなし/混雑/通信失敗など)も返すようにした。
async function fetchListingDayClose(
  ticker: string,
  listingDate: string
): Promise<{ price: number | null; reason: FetchReason; detail: string }> {
  const r = await fetchDailyBarsDetailed(ticker, "3mo");
  const bars = r.bars.filter((b) => b.date >= listingDate);
  if (bars.length > 0) return { price: bars[0].close, reason: "ok", detail: "" };
  // 日足は取れたが上場日以降の足がまだ無い場合は「未反映」として扱う
  if (r.reason === "ok") return { price: null, reason: "empty", detail: describeFetchReason("empty") };
  return { price: null, reason: r.reason, detail: describeFetchReason(r.reason, r.status) };
}

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const expected = "Bearer " + process.env.CRON_SECRET;
  if (authHeader !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabase();
  const today = new Date().toISOString().slice(0, 10);

  // 上場日を過ぎているのに上場日終値(initial_price列)未入力の銘柄を取得。
  // 2026/9/6注記: この列に保存する値は、Yahoo Financeの日足終値であり、
  // 上場日に最初についた取引価格(いわゆる「初値」)そのものではない
  // (寄り付き後の値動きにより異なることがある)。管理者向け表示・通知文言も
  // 「上場日終値」で統一する。
  const { data: allTargets, error } = await supabase
    .from("ipo_companies")
    .select("id, name, ticker, listing_date, ipo_price, initial_price, exchange")
    .lte("listing_date", today)
    .is("initial_price", null)
    .not("ticker", "is", null)
    .or(NOT_CANCELLED_FILTER); // 2026/12/12: 上場中止の銘柄は株価を取りに行かない

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // 2026/10/24(⑩): 名証・福証・札証のみに上場している銘柄(例: かがやきHD 624A)は、Yahoo Financeで
  // 株価を取得できない。自動取得の対象から外し、毎回「取得失敗」にならないようにする。
  // 上場日終値は、管理画面の「初値・騰落率入力」で手入力する。手入力が要る銘柄は、毎週月曜(日本時間)にだけ知らせる。
  const targets = (allTargets ?? []).filter((c: any) => isAutoPriceSupported(c.exchange));
  const manualNeeded = (allTargets ?? []).filter((c: any) => !isAutoPriceSupported(c.exchange));
  const isMondayJst = new Date(Date.now() + 9 * 60 * 60 * 1000).getUTCDay() === 1;
  if (manualNeeded.length > 0 && isMondayJst) {
    try {
      await notifyAdmin(
        "初値(上場日終値)の手入力が必要な銘柄があります(週1回のお知らせ)",
        [
          "次の銘柄は、東証以外(名証・福証・札証)のみに上場しているため、株価を自動取得できません。",
          "管理画面の「初値・騰落率入力」から、上場日終値を手入力してください。",
          "",
          ...manualNeeded.map((c: any) => "・" + c.name + "(" + c.ticker + "・" + (c.exchange ?? "市場不明") + ")"),
        ].join("\n"),
        "info"
      );
    } catch (e) {
      console.error("初値手入力のお知らせに失敗:", e);
    }
  }

  if (targets.length === 0) {
    return NextResponse.json({ message: "上場日終値未取得銘柄なし", updated: 0, manualNeeded: manualNeeded.length });
  }

  const results: string[] = [];
  let updatedCount = 0;
  // 2026/12/18追加: Yahooにデータが無い(404)銘柄は、何度やり直しても取れない(名証・福証のみの上場など)。
  // 毎日の失敗メールに混ぜず、手入力が必要な銘柄として別に扱う(上場から7日以内は毎回知らせ、その後は毎週月曜だけ)。
  const noDataLines: string[] = [];
  const noDataNames: { name: string; ticker: string; listing_date: string; exchange: string }[] = [];
  const todayMs = new Date(today).getTime();

  for (let i = 0; i < targets.length; i++) {
    const company = targets[i];
    // Yahooへのアクセスが集中して断られないよう、銘柄ごとに少し間をあける
    if (i > 0) await new Promise((r) => setTimeout(r, 1500));
    const got = await fetchListingDayClose(company.ticker, String(company.listing_date).slice(0, 10));
    const price = got.price;
    if (!price) {
      const line = "⚠️ " + company.name + "(" + company.ticker + "): 株価取得失敗 - " + got.detail;
      if (got.reason === "not_found") {
        noDataLines.push(line);
        noDataNames.push({
          name: company.name,
          ticker: company.ticker,
          listing_date: String(company.listing_date).slice(0, 10),
          exchange: String(company.exchange ?? "未登録"),
        });
      } else {
        results.push(line);
      }
      continue;
    }

    // 騰落率を計算(公募価格がある場合)
    let changeRate: number | null = null;
    if (company.ipo_price) {
      changeRate = Math.round(((price - company.ipo_price) / company.ipo_price) * 1000) / 10;
    }

    const { error: updateError } = await supabase
      .from("ipo_companies")
      .update({
        initial_price: price,
        price_change_rate: changeRate,
        status: "上場済",
        updated_at: new Date().toISOString(),
      })
      .eq("id", company.id);

    if (updateError) {
      results.push("❌ " + company.name + ": 保存エラー - " + updateError.message);
    } else {
      const rateStr = changeRate != null ? "(" + (changeRate > 0 ? "+" : "") + changeRate + "%)" : "";
      results.push("✅ " + company.name + "(" + company.ticker + "): ¥" + price.toLocaleString() + rateStr);
      updatedCount++;
    }
  }

  // 2026/11/29追加: 上場して間もない銘柄(45日以内)の取得に失敗したときは、毎回お知らせする
  // (以前は「成功が1件以上あるとき」しか通知が来ず、1銘柄だけ失敗しても気づけなかった)。
  const recentFailed = results.filter((r) => r.startsWith("⚠️") || r.startsWith("❌"));
  if (recentFailed.length > 0) {
    const limit = Date.now() - 45 * 24 * 60 * 60 * 1000;
    const recentNames = targets
      .filter((c: any) => new Date(String(c.listing_date).slice(0, 10)).getTime() >= limit)
      .map((c: any) => c.name);
    const lines = recentFailed.filter((r) => recentNames.some((n: string) => r.includes(n)));
    if (lines.length > 0) {
      try {
        await notifyAdmin(
          "上場日終値の自動取得に失敗した銘柄があります",
          [
            ...lines,
            "",
            "管理画面の「初値・騰落率入力」から上場日終値を手入力すると、100万円シミュレーションも表示されます。",
          ].join("\n"),
          "warn"
        );
      } catch (e) {
        console.error("取得失敗の通知に失敗:", e);
      }
    }
  }

  // Yahooにデータが無い銘柄: 上場から7日以内は毎回、それ以降は月曜だけ知らせる
  if (noDataNames.length > 0) {
    const recentNoData = noDataNames.filter(
      (c) => (todayMs - new Date(c.listing_date).getTime()) / 86400000 <= 7
    );
    const showNames = isMondayJst ? noDataNames : recentNoData;
    if (showNames.length > 0) {
      try {
        await notifyAdmin(
          "手入力が必要な銘柄があります(Yahooに株価データなし)",
          [
            "次の銘柄は、Yahoo Financeに株価データがなく、自動で取得できませんでした。",
            "名証・福証だけに上場している銘柄が多いです。登録されている市場が実際と違っている可能性もあります(毎朝の上場市場クロスチェックが見直します)。",
            "管理画面の「マスタ管理」→「初値・騰落率入力」から手入力してください。",
            "",
            ...showNames.map((c) => "・" + c.name + "(" + c.ticker + "・上場日 " + c.listing_date + "・登録されている市場: " + c.exchange + ")"),
          ].join("\n"),
          "warn"
        );
      } catch (e) {
        console.error("手入力が必要な銘柄の通知に失敗:", e);
      }
    }
  }

  // 管理者に結果を通知
  if (updatedCount > 0) {
    await notifyAdmin(
      "上場日終値自動取得完了",
      results.join("\n"),
      "info"
    );
  }

  return NextResponse.json({
    success: true,
    updated: updatedCount,
    results,
    noData: noDataLines,
    manualNeeded: manualNeeded.length,
    fetched_at: new Date().toISOString(),
  });
}