import { createClient } from "@supabase/supabase-js";
import { NOT_HIDDEN_FILTER } from "@/lib/listing-cancel";

// 2026/10/7新設: トップページの銘柄一覧データを取得する共通処理。
// もとは src/app/api/companies/route.ts だけが持っていたが、トップページ(src/app/page.tsx)の
// 最初のHTMLにもこのデータを含められるよう、ここに一本化した(GEO対応: AIの検索・引用ボットの
// 多くはページのJavaScriptを実行せず、送られてきたHTMLの文字だけを読むため、ブラウザの中で
// あとから取得していたデータはAIから見えない。最初のHTMLに含めることで見えるようにする)。
export type CompanyListItem = {
  id: string;
  ticker?: string | null;
  name: string;
  exchange?: string | null;
  sector?: string | null;
  biz_type?: string | null;
  price_range_min?: number | null;
  price_range_max?: number | null;
  listing_date: string;
  listing_date_confirmed?: boolean | null;
  apply_start_date?: string | null;
  bb_start_date?: string | null;
  lockup_90_date?: string | null;
  lockup_180_date?: string | null;
  status?: string | null;
  highlight?: boolean | null;
  ai_score?: number | null;
  ai_summary?: string | null;
  ipo_price?: number | null;
  initial_price?: number | null;
  price_change_rate?: number | null;
  created_at?: string;
  updated_at?: string;
  latest_price: number | null;
  listing_shares: number | null;
  // 2026/12/12追加: 状態が「上場中止」の銘柄の理由・発表日(structured_data.listing_cancel)
  cancel_info?: { reason?: string; announced?: string } | null;
};

// 2026/9/26修正時のコメントを引き継ぎ: select列は、このデータを使う画面
// (トップページのカレンダー・管理画面の初値入力欄)が実際に使う列だけに絞ってある。
// 目論見書本文(raw_prospectus)や9軸の詳細レポート・シナリオなど有料会員限定の内容は含めない。
export async function getCompanies(): Promise<CompanyListItem[]> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // 2026/12/27改修(表示速度): 銘柄一覧の取得と「直近の株価」の取得を同時に走らせる。
  //  以前は、(1)銘柄一覧 → (2)公募価格ありの全銘柄の株価履歴を全件(新しい順)読む、を順番に実行しており、
  //  トップページとAPIの表示に約2秒かかっていた。いまは直近6日分の株価だけを銘柄一覧と並行して読み、
  //  それでも見つからない銘柄(上場から日が経ち、株価の記録が止まっている銘柄など)だけ個別に補う。
  const recentCutoff = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const [mainRes, recentRes] = await Promise.all([
    supabase
      .from("ipo_companies")
      .select(
        "id, ticker, name, exchange, sector, biz_type, price_range_min, price_range_max, listing_date, listing_date_confirmed, apply_start_date, bb_start_date, lockup_90_date, lockup_180_date, status, highlight, ai_score, ai_summary, ipo_price, initial_price, price_change_rate, created_at, updated_at, extra:structured_data->extra_facts, cancel:structured_data->listing_cancel"
    )
      .or(NOT_HIDDEN_FILTER) // 2026/12/18: 名証・福証・札証のみの銘柄(対象外)は、カレンダー・一覧・各ページに出さない
      .order("listing_date", { ascending: true }),
    supabase
      .from("stock_price_history")
      .select("company_id, price, price_date")
      .gte("price_date", recentCutoff)
      .order("price_date", { ascending: false }),
  ]);
  const { data, error } = mainRes;

  if (error) {
    throw new Error(error.message);
  }

  // 2026/9/6新設: 「100万円投資シミュレーション」の現在評価額表示用。
  // 公募価格(ipo_price)が確定している銘柄について stock_price_history から最新株価を取得する。
  const priceTargetIds = (data ?? []).filter((c: any) => c.ipo_price).map((c: any) => c.id);
  const targetSet = new Set<string>(priceTargetIds);

  const latestPrices: Record<string, number> = {};
  for (const row of recentRes.data ?? []) {
    if (targetSet.has(row.company_id) && latestPrices[row.company_id] === undefined) {
      latestPrices[row.company_id] = row.price;
    }
  }

  // 直近6日に株価がない銘柄だけ、それぞれの最新の1件を取りにいく(多い場合は、まとめて1回で読む)
  const missingIds = priceTargetIds.filter((id: string) => latestPrices[id] === undefined);
  if (missingIds.length > 0 && missingIds.length <= 30) {
    const rows = await Promise.all(
      missingIds.map((id: string) =>
        supabase
          .from("stock_price_history")
          .select("company_id, price, price_date")
          .eq("company_id", id)
          .order("price_date", { ascending: false })
          .limit(1)
      )
    );
    for (const r of rows) {
      const row = r.data?.[0];
      if (row && latestPrices[row.company_id] === undefined) latestPrices[row.company_id] = row.price;
    }
  } else if (missingIds.length > 30) {
    const { data: historyRows } = await supabase
      .from("stock_price_history")
      .select("company_id, price, price_date")
      .in("company_id", missingIds)
      .order("price_date", { ascending: false });
    for (const row of historyRows ?? []) {
      if (latestPrices[row.company_id] === undefined) latestPrices[row.company_id] = row.price;
    }
  }

  // 2026/9/29追加: 時価総額表示用に、上場時の発行済株式数(目論見書との照合済みの値のみ)を返す。
  const listingShares = (extra: any): number | null => {
    const before = typeof extra?.shares_before_ipo === "number" ? extra.shares_before_ipo : null;
    const fresh = typeof extra?.new_shares === "number" ? extra.new_shares : null;
    if (before == null || fresh == null || before <= 0) return null;
    return before + fresh;
  };

  return (data ?? []).map(({ extra, cancel, ...c }: any) => ({
    ...c,
    cancel_info: cancel ?? null,
    // 2026/11/29修正: 株価履歴(stock_price_history)がまだ無い銘柄でも、初値(上場日終値)が入っていれば
    // それを使って100万円シミュレーションを表示する(手入力した銘柄・名証/福証/札証の銘柄で表示が消えるのを防ぐ)。
    latest_price: c.ipo_price ? (latestPrices[c.id] ?? c.initial_price ?? null) : null,
    listing_shares: listingShares(extra),
  }));
}
