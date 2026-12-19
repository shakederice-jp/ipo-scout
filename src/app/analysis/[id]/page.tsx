import { HIDDEN_STATUS } from "@/lib/listing-cancel";
import { fetchIpoCompanyById, fetchIpoCompanies, createSupabaseServerClient, createSupabaseRouteClient } from "@/lib/supabase/server";
export const dynamic = "force-dynamic";
import { createClient } from "@supabase/supabase-js";
import AnalysisClient from "@/components/AnalysisClient";
import { getLatestNews } from "@/lib/company-news";
import { getVerifiedUser, getServiceSupabase, canReadPaidAnalysis } from "@/lib/member-auth";
import { SHOWCASE_MODE } from "@/lib/showcase";
import { syncPlanForUser } from "@/lib/plan-sync";
import { toClientCompany } from "@/lib/client-company";
import { buildKeyFacts } from "@/lib/key-facts";
import { notFound } from "next/navigation";

async function fetchCompany(id: string) {
  // ハイフンを含む場合はUUID、そうでなければティッカーコードとして検索
  if (id.includes("-")) {
    return fetchIpoCompanyById(id);
  }
  const supabase = createSupabaseServerClient();
  if (!supabase) return { data: null, error: new Error("no client") };
  const { data, error } = await supabase
    .from("ipo_companies")
    .select("*")
    .eq("ticker", id.toUpperCase())
    .single();
  return { data, error };
}

// この銘柄をこのユーザーが閲覧できるかどうかを判定する
// (無料枠の銘柄 / ログイン済みかつ有料プラン加入 / ログイン済みかつ単品購入済み のいずれか)
// 2026/9/12改修: スクレイピング早期検知(paid_access_logs)のためuser_idも返すよう変更。
async function checkAccess(companyId: string, isFreeCompany: boolean): Promise<{ hasAccess: boolean; userId: string | null }> {
  // 2026/12/19: 公開用モードでは全銘柄を誰でも読める。ログイン中の人は本人確認だけ行う(お気に入り等のため)
  if (SHOWCASE_MODE) { const u = await getVerifiedUser(); return { hasAccess: true, userId: u?.id ?? null }; }
  if (isFreeCompany) return { hasAccess: true, userId: null };

  // 2026/9/26改修: 本人確認を getSession()(クッキーを検証しない)から getUser()(認証サーバーで確認)に変更し、
  // 紹介特典の無料期間中(free_until)も有料分析を読めるようにした(判定は src/lib/member-auth.ts に共通化)。
  const user = await getVerifiedUser();
  if (!user) return { hasAccess: false, userId: null };

  const serviceSupabase = getServiceSupabase();

  const { data: profileRow } = await serviceSupabase
    .from("user_profiles")
    .select("plan, free_until")
    .eq("id", user.id)
    .maybeSingle();
  // 2026/10/10: 日本版・米国版は共通のプラン。Stripeの契約に合わせてプランを最新にしてから判定する(src/lib/plan-sync.ts)
  const synced = await syncPlanForUser(user);
  const profile = synced ? { ...(profileRow ?? {}), plan: synced } : profileRow;

  if (canReadPaidAnalysis(profile)) return { hasAccess: true, userId: user.id };

  const { data: purchase } = await serviceSupabase
    .from("purchased_stocks")
    .select("id")
    .eq("user_id", user.id)
    .eq("company_id", companyId)
    .maybeSingle();

  return { hasAccess: !!purchase, userId: user.id };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data } = await fetchCompany(id);
  if (!data || (data as any).status === HIDDEN_STATUS) return { title: "銘柄分析レポート", robots: { index: false, follow: false } };
  const co = data as any;
  const summary = co.analysis_summary?.summary ?? `${data.name}のIPO分析レポート。スコア・シナリオ・詳細分析を掲載。`;
  const score = co.analysis_summary?.total_score ?? "";
  const grade = co.analysis_summary?.grade ?? "";
  const ticker = (data as any).ticker;

  // 2026/10/18改修(SEO・GEO対応): タイトルと説明文を、検索する人が実際に知りたい
  // 「上場日・公募価格・初値・ロックアップ」に合わせた。説明文の先頭は、登録済みの情報から
  // 自動で作る「結論1行」(src/lib/key-facts.ts)と同じ文にして、ページ本文との食い違いを防ぐ。
  // 具体的な初値の予想数値は掲載していないため、タイトルでは「初値シナリオ」と書く。
  const hasAnalysis = !!(co.analysis_summary || co.analysis_detail);
  const kf = buildKeyFacts(co, {
    underwriter: co.analysis_market?.lead_underwriter || null,
    grade: grade || null,
    score: score !== "" ? Number(score) : null,
  });
  const tickerPart = ticker ? `（${ticker}）` : "";
  const description = (
    `${kf.line}` +
    (score !== "" ? `AI総合評価は${grade}ランク（${score}/100点）。` : "") +
    `目論見書をAIが解析した分析レポートで、初値シナリオや9軸スコアも掲載しています。`
  ).slice(0, 170);
  const title = `${data.name}${tickerPart}のIPO｜上場日・公募価格・初値シナリオ｜大手町調査室九課`;
  const canonicalId = ticker ?? data.id;
  const url = `https://finance-tower.com/ipo-jp/analysis/${canonicalId}`;
  // 2026/11/1追加(集客施策1): 銘柄ごとのシェア画像(会社名・上場日・公募価格・AIスコア入り)。src/app/og/[id]/route.tsx
  const ogImage = `https://finance-tower.com/ipo-jp/og/${encodeURIComponent(String(canonicalId))}`;
  return {
    title,
    description,
    keywords: [`${data.name}`, ticker ?? "", "IPO分析", "初値予想", "上場日", "証券コード", "IPOスコア", "目論見書", "公募割れ", (data as any).sector ?? ""].filter(Boolean),
    openGraph: {
      title, description, url,
      siteName: "大手町調査室九課",
      locale: "ja_JP",
      type: "article",
      images: [{ url: ogImage, width: 1200, height: 630, alt: `${data.name}のIPO分析` }],
    },
    twitter: {
      card: "summary_large_image",
      title, description,
      images: [ogImage],
    },
    alternates: { canonical: url },
    // 分析がまだ無い銘柄ページは中身が薄いため、検索結果に出さない(分析ができたら自動で解除される)
    ...(hasAnalysis ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function AnalysisPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ data: company }, { data: allCompanies }] = await Promise.all([
    fetchCompany(id),
    fetchIpoCompanies(),
  ]);

  // 2026/12/18: 対象外(名証・福証・札証のみ)の銘柄は、ページを表示しない
  if (!company || (company as any).status === HIDDEN_STATUS) notFound();

  const co = company as any;
  const analysisSummary = co.analysis_summary ?? null;
  const axesShort = co.analysis_axes_short ?? null;
  const axesMid = co.analysis_axes_mid ?? null;
  const axesLong = co.analysis_axes_long ?? null;
  const analysisMarket = co.analysis_market ?? null;
  const visualizationData = co.visualization_data ?? null;

  let initialAnalysis: any = null;
  if (analysisSummary) {
    initialAnalysis = {
      ...analysisSummary,
      axes: {
        ultra_short: axesShort ? Object.values(axesShort) : [],
        short: axesMid ? Object.values(axesMid) : [],
        long: axesLong ? Object.values(axesLong) : [],
      },
      market_data: analysisMarket,
      is_new_format: true,
    };
  } else if (co.analysis_detail) {
    initialAnalysis = { ...co.analysis_detail, is_new_format: false };
  }

  // 無料公開対象の銘柄かどうか(月初3銘柄まで)はfetchIpoCompanies側で計算済み
  const isFreeCompany = (allCompanies as any[] | null)?.find((c) => c.id === company.id)?.is_free ?? false;
  const { hasAccess, userId } = await checkAccess(company.id, isFreeCompany);
  console.error("課金判定診断:", "company.id=", company.id, "isFreeCompany=", isFreeCompany, "hasAccess=", hasAccess);

  // 2026/9/12追加: 有料コンテンツの不正スクレイピング早期検知のため、実際に有料コンテンツへの
  // アクセス権が発生したケース(無料公開銘柄を除く)をpaid_access_logsに記録する。
  // 集計・異常検知は別のcron(/api/cron/detect-scraping、1日1回)でまとめて行う設計にし、
  // ここでは書き込みのみ(失敗してもページ表示に影響しないようtry/catchで握りつぶす)。
  if (hasAccess && !isFreeCompany && userId) {
    try {
      const logSupabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!
      );
      await logSupabase.from("paid_access_logs").insert({ user_id: userId, company_id: company.id });
    } catch (e) {
      console.error("paid_access_logsへの記録失敗:", e);
    }
  }

  // アクセス権が無い場合は、要約・スコアなどの「無料プレビュー」部分だけ残し、
  // 詳細分析(軸別スコア・シナリオ・インサイト)はクライアントに一切送らない
  if (initialAnalysis && !hasAccess) {
    initialAnalysis = {
      summary: initialAnalysis.summary,
      total_score: initialAnalysis.total_score,
      grade: initialAnalysis.grade,
      ultra_short_grade: initialAnalysis.ultra_short_grade,
      short_grade: initialAnalysis.short_grade,
      long_grade: initialAnalysis.long_grade,
      is_new_format: initialAnalysis.is_new_format,
    };
  }

  // 2026/9/12追加: STEP8のlong_term_strength(9軸長期の「強み・差別化」補足)は、
  // 既存のbusiness_story/competitor_diffと異なり無料公開にせず、9軸分析の長期区分と
  // 同様に有料会員限定にする方針(2026/9/12相談)。company丸ごとをAnalysisClientに渡す
  // 既存の実装のままだと analysis_deep_dive の中身も無料ユーザーに届いてしまうため、
  // ここで hasAccess が無い場合だけ long_term_strength キーを取り除いたcompanyを渡す。
  // (business_story・competitor_diff・updated_at 等、他のキーは従来通り無料のまま)
  // 2026/9/26変更: 画面で使う項目だけに絞って渡す(有料コンテンツや目論見書本文がページの
  // データに含まれてしまっていた問題の修正。詳細は src/lib/client-company.ts)。
  // long_term_strength を無料ユーザーに送らない従来の処理もこの中に含めている。
  const companyForClient = toClientCompany(co, hasAccess);
  // 2026/10/24追加(束D・⑦): 「この銘柄の最新情報」欄のデータ(取得に失敗しても分析ページは表示する)
  const latestNews = await getLatestNews(company.id, 5).catch(() => []);

  const ticker = co.ticker;
  const canonicalId = ticker ?? company.id;
  const url = `https://finance-tower.com/ipo-jp/analysis/${canonicalId}`;

  // 2026/9/5追加: dateModifiedが常に「今」(new Date())になっており、実際には
  // 中身が変わっていないアクセスのたびにGoogleへ「更新した」という偽の鮮度シグナルを
  // 送ってしまっていた不具合を修正。STEP4(スコア・シナリオ生成)保存時刻
  // (analysis_summary.generated_at)と、STEP8(深掘り3要素)保存時刻
  // (analysis_deep_dive.updated_at)のうち、実際に記録されている一番新しい時刻を使う。
  // どちらも無ければ上場日、それも無ければ現在時刻にフォールバックする。
  const contentTimestamps = [
    analysisSummary?.generated_at,
    co.analysis_deep_dive?.updated_at,
  ]
    .filter(Boolean)
    .map((d: string) => new Date(d).getTime())
    .filter((t: number) => !Number.isNaN(t));
  const dateModified = contentTimestamps.length
    ? new Date(Math.max(...contentTimestamps)).toISOString()
    : new Date().toISOString();
  const datePublished = analysisSummary?.generated_at ?? company.listing_date ?? dateModified;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": `${company.name} IPO分析レポート`,
    "description": analysisSummary?.summary ?? `${company.name}のIPO分析`,
    "publisher": {
      "@type": "Organization",
      "name": "大手町調査室九課",
      "url": "https://finance-tower.com/ipo-jp",
    },
    "datePublished": datePublished,
    "dateModified": dateModified,
    "mainEntityOfPage": {
      "@type": "WebPage",
      "@id": `https://finance-tower.com/ipo-jp/analysis/${canonicalId}`,
    },
  };

  // 2026/9/12追加: 画面上のパンくず(AppHeader.tsxの「トップ＞銘柄分析」)は見た目のみで
  // Google向けの構造化データが無かったため、こちらで別途BreadcrumbListを付与する。
  // AppHeaderは全ページ共通のクライアントコンポーネントで会社名を持たないため、末尾の
  // 項目には(見た目の「銘柄分析」より具体的な)実際の会社名を使い、検索結果でのパンくず
  // 表示の精度を優先した(見た目のラベルと完全一致させる必要はない)。
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "トップ", "item": "https://finance-tower.com/ipo-jp" },
      { "@type": "ListItem", "position": 2, "name": company.name, "item": url },
    ],
  };

  // 2026/10/18改修(SEO・GEO対応): FAQを「上場日・公募価格・初値・BB/申込・ロックアップ・主幹事・AI評価」
  // に拡充。画面のFAQ・冒頭の「結論＋主要数値表」と同じ関数(src/lib/key-facts.ts)から作るので、
  // 見た目とFAQPage構造化データの内容は必ず一致する(Googleのガイドラインに沿うため)。
  const hasAnalysis = !!(analysisSummary || co.analysis_detail);
  const keyFacts = buildKeyFacts(co, {
    underwriter: co.analysis_market?.lead_underwriter || null,
    grade: hasAnalysis ? (analysisSummary?.grade ?? co.analysis_detail?.grade ?? null) : null,
    score: hasAnalysis ? (analysisSummary?.total_score ?? co.analysis_detail?.total_score ?? null) : null,
  });
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": keyFacts.faq.map((f) => ({
      "@type": "Question",
      "name": f.q,
      "acceptedAnswer": { "@type": "Answer", "text": f.a },
    })),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }} />
      <AnalysisClient
        company={companyForClient as any}
        initialAnalysis={initialAnalysis}
        visualizationData={hasAccess ? visualizationData : null}
        allCompanies={allCompanies as any[]}
        hasAccess={hasAccess}
        keyFacts={keyFacts}
        latestNews={latestNews}
      />
    </>
  );
}