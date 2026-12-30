import { createClient } from "@supabase/supabase-js";
import { SHOWCASE_MODE } from "@/lib/showcase";
import { NOT_HIDDEN_FILTER } from "@/lib/listing-cancel";
import { isRecurringTrendTitle } from "@/lib/trend-recurring";

export default async function sitemap() {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data: companies } = await supabase
    .from("ipo_companies")
    .select("id, ticker, listing_date")
    .or(NOT_HIDDEN_FILTER) // 2026/12/18: 対象外(名証・福証・札証のみ)の銘柄はサイトマップに載せない
    .order("listing_date", { ascending: false });

  // 2026/9/5追加: トレンド記事の個別ページ(/trends/[id])を新設したことに伴い、
  // 通常のサイトマップにも掲載する(直近2日以内だけを載せるnews-sitemap.xmlとは別に、
  // こちらは全期間の記事を対象にする。生成後に中身が変わることは無いためmonthly扱い)。
  const { data: trendArticles } = await supabase
    .from("market_trends")
    .select("id, title, fetched_at")
    .eq("is_theme_article", true)
    .order("fetched_at", { ascending: false });

  const baseUrl = "https://finance-tower.com/ipo-jp";

  // 2026/9/5追加: /trends・/plans・/ipo-guideがサイトマップに一件も含まれていなかった
  // 不具合を修正。特に/trendsは1日3回更新される主要ページのため、changeFrequencyを
  // hourlyにしてクロール頻度を上げるよう促す。
  const staticPages = [
    { url: baseUrl, lastModified: new Date(), changeFrequency: "daily" as const, priority: 1.0 },
    { url: `${baseUrl}/trends`, lastModified: new Date(), changeFrequency: "hourly" as const, priority: 0.9 },
    ...(SHOWCASE_MODE ? [] : [ { url: `${baseUrl}/plans`, lastModified: new Date(), changeFrequency: "monthly" as const, priority: 0.7 } ]), // 2026/12/19: 公開用モードでは収益関連ページを載せない
    // 2026/10/24追加(束A・⑤): 友達紹介キャンペーンの申込みページ
    ...(SHOWCASE_MODE ? [] : [ { url: `${baseUrl}/campaign`, lastModified: new Date(), changeFrequency: "weekly" as const, priority: 0.6 } ]), // 2026/12/19: 公開用モードでは収益関連ページを載せない
    // 2026/10/24追加(束C・③): 税金・NISAの無料解説ページ
    { url: `${baseUrl}/tax-nisa`, lastModified: new Date(), changeFrequency: "monthly" as const, priority: 0.6 },
    { url: `${baseUrl}/install`, lastModified: new Date(), changeFrequency: "yearly" as const, priority: 0.4 },
    { url: `${baseUrl}/ipo-guide`, lastModified: new Date(), changeFrequency: "monthly" as const, priority: 0.7 },
    // 2026/9/14追加: E-E-A-T対策として新設した「運営者について・分析手法について」ページ
    { url: `${baseUrl}/about`, lastModified: new Date(), changeFrequency: "monthly" as const, priority: 0.7 },
    // 2026/9/14追加: 「9軸分析メソッド」専用ページ(AI生成コンテンツの差別化要素強化)
    { url: `${baseUrl}/methodology`, lastModified: new Date(), changeFrequency: "monthly" as const, priority: 0.7 },
    { url: `${baseUrl}/guide`, lastModified: new Date(), changeFrequency: "monthly" as const, priority: 0.8 },
    { url: `${baseUrl}/contact`, lastModified: new Date(), changeFrequency: "monthly" as const, priority: 0.5 },
    ...(SHOWCASE_MODE ? [] : [ { url: `${baseUrl}/tokushoho`, lastModified: new Date(), changeFrequency: "yearly" as const, priority: 0.3 } ]), // 2026/12/19: 公開用モードでは収益関連ページを載せない
    { url: `${baseUrl}/privacy`, lastModified: new Date(), changeFrequency: "yearly" as const, priority: 0.3 },
    { url: `${baseUrl}/terms`, lastModified: new Date(), changeFrequency: "yearly" as const, priority: 0.3 },
  ];

  const companyPages = (companies ?? []).map(c => ({
    url: `${baseUrl}/analysis/${(c as any).ticker ?? c.id}`,
    lastModified: new Date(c.listing_date ?? new Date()),
    changeFrequency: "weekly" as const,
    priority: 0.9,
  }));

  // 2026/9/12追加: 初心者向け分析ページ(/analysis/[id]/beginner)が一件もサイトマップに
  // 含まれていなかった漏れを修正。サイト内リンク(ヘッダーの初心者/中上級者切替)からは
  // 辿れるため致命的ではなかったが、通常版と同じ銘柄一覧から機械的に生成できるため追加する。
  const beginnerPages = (companies ?? []).map(c => ({
    url: `${baseUrl}/analysis/${(c as any).ticker ?? c.id}/beginner`,
    lastModified: new Date(c.listing_date ?? new Date()),
    changeFrequency: "weekly" as const,
    priority: 0.7,
  }));

  // 2026/12/30: 日次の定型記事(カレンダー・スコア傾向等)は、薄い重複に見えるためサイトマップに載せない
  const trendArticlePages = (trendArticles ?? []).filter(a => !isRecurringTrendTitle(a.title)).map(a => ({
    url: `${baseUrl}/trends/${a.id}`,
    lastModified: new Date(a.fetched_at ?? new Date()),
    changeFrequency: "monthly" as const,
    priority: 0.6,
  }));

  return [...staticPages, ...companyPages, ...beginnerPages, ...trendArticlePages];
}