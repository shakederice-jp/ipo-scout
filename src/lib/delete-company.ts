import type { SupabaseClient } from "@supabase/supabase-js";

// 2026/12/27新設: 銘柄(ipo_companies)の1行を、その銘柄に紐づく他の表のデータも含めて安全に削除する。
// 不具合: 二重登録した銘柄を削除しようとすると「scheduled_posts_company_id_fkey に違反」という
// エラーで削除できなかった。X投稿の予約(scheduled_posts)など、その銘柄を参照する行が残っているため。
// 対策: 削除でこの種のエラー(外部キー違反)が出たら、エラーに書かれた表の行を片づけてから、もう一度削除する。
//  ・会員のお気に入り・購入履歴・株価履歴など(残す価値があるデータ)は、残す側の銘柄(keepId)があればそちらへ付け替える
//  ・X投稿の予約・下書きなど(その銘柄のためだけのデータ)は削除する
const MOVE_TO_KEEPER = new Set([
  "favorite_companies", "purchased_stocks", "virtual_investments", "stock_price_history",
  "paid_access_logs", "company_news", "company_news_state", "infographics",
]);

export async function deleteCompanyCascade(
  supabase: SupabaseClient,
  id: string,
  keepId?: string
): Promise<{ ok: true; cleaned: string[] } | { ok: false; error: string }> {
  const cleaned: string[] = [];
  for (let attempt = 0; attempt < 12; attempt++) {
    const { error } = await supabase.from("ipo_companies").delete().eq("id", id);
    if (!error) return { ok: true, cleaned };
    const isFk = (error as any).code === "23503" || /foreign key constraint/i.test(error.message);
    // エラー文は「update or delete on table "ipo_companies" violates foreign key constraint "○○_fkey" on table "△△"」の形。
    // 片づける対象は最後の「on table」に書かれた表(△△)で、最初の ipo_companies ではない
    const table = /constraint "[^"]+" on table "([^"]+)"/.exec(error.message)?.[1];
    if (!isFk || !table || cleaned.includes(table)) return { ok: false, error: error.message };

    let handled = false;
    if (keepId && MOVE_TO_KEEPER.has(table)) {
      const { error: mvErr } = await supabase.from(table).update({ company_id: keepId }).eq("company_id", id);
      handled = !mvErr;
    }
    if (!handled) {
      const { error: dlErr } = await supabase.from(table).delete().eq("company_id", id);
      if (dlErr) return { ok: false, error: `${table} の関連データを片づけられませんでした: ${dlErr.message}` };
    }
    cleaned.push(table);
  }
  return { ok: false, error: "関連データの片づけが終わりませんでした" };
}
