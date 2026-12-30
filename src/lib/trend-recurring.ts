// 2026/12/30新設: 毎日自動で作られる定型記事(IPOカレンダー・スコア傾向・ロックアップ解除カレンダー・
// 週内の重要経済指標カレンダー)かどうかの判定。中身が日替わりで似ており、同じtitleの記事が数百件あるため、
// 検索エンジンには薄い重複に見える。サイトマップから外し、記事ページはnoindexにするために使う。
// 銘柄ごとの記事・投資ワンポイント講座・経済指標速報などは対象外(従来どおり検索に出す)。
const RECURRING = /^(IPOカレンダー|直近承認銘柄のスコア傾向|ロックアップ解除カレンダー|週内の重要経済指標カレンダー)/;

export function isRecurringTrendTitle(title: string | null | undefined): boolean {
  return RECURRING.test((title ?? "").trim());
}
