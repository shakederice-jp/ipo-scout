// 2026/12/12新設: 「上場中止(新規上場の承認取消し)」になった銘柄の扱いの共通部品。
// ・状態は ipo_companies.status に「上場中止」と入れて表す(SQLの変更は不要)。
// ・理由・発表日は structured_data.listing_cancel に入れる(表示用)。
// ・通知・週刊ブリーフ・株価取得など「これから上場する銘柄」を対象にする処理は、NOT_CANCELLED_FILTER で
//   上場中止の銘柄を除く(statusが空欄の銘柄は対象に残す)。
export const CANCELLED_STATUS = "上場中止";

// 2026/12/18追加: 「対象外(取り上げない銘柄)」。名証・福証・札証にしか上場していない銘柄が対象。
// Yahoo Financeに株価が無く、100万円シミュレーションや初値の自動取得ができないため、サイトでは扱わない。
// ・状態は ipo_companies.status に「対象外」と入れて表す(SQLの変更は不要。データは消さずに残す)。
// ・カレンダー・一覧・分析ページ・サイトマップ・通知・株価取得などから外れる。
// ・管理画面の ?action=hide-local で一括反映、?action=show&code=… で元に戻せる(admin/cancel-listing)。
export const HIDDEN_STATUS = "対象外";

// supabase-js の .or(...) に渡す。status が空欄、または「上場中止」「対象外」以外
// (2026/12/18: 「対象外」も除くようにした。これを使っている通知・週刊ブリーフ・株価取得などは自動で対象外銘柄を外す)
export const NOT_CANCELLED_FILTER = `status.is.null,and(status.neq.${CANCELLED_STATUS},status.neq.${HIDDEN_STATUS})`;

// 「対象外」だけを除く(「上場中止」は残す)。カレンダー・サイトマップなど表示まわりで使う
export const NOT_HIDDEN_FILTER = `status.is.null,status.neq.${HIDDEN_STATUS}`;

// 名証・福証・札証のみに上場している市場名かどうか(東証にも上場していれば exchange は東証の区分になる想定)
export function isLocalOnlyExchange(exchange?: string | null): boolean {
  const ex = String(exchange ?? "").trim();
  if (!ex) return false;
  return /^(名証|福証|札証)|名古屋|福岡|札幌|アンビシャス|Q-?Board/i.test(ex);
}

// 市場の登録が実際と違っていた銘柄(2026/12/18に確認)。管理画面から ?action=hide-local を開くと、
// ここに載っている銘柄と「市場が名証・福証・札証になっている銘柄」をまとめて対象外にする。
// 新しい地方市場のみの銘柄が見つかったら、ここに1件足す(または ?action=hide&code=証券コード)。
export const KNOWN_LOCAL_ONLY: Record<string, string> = {
  "9334": "アイビスホールディングス(名証ネクスト・福証Q-Board)",
  "655A": "LTV-X(名証ネクスト)",
  "680A": "パイフォトニクス(名証ネクスト)",
  "624A": "かがやきホールディングス(名証ネクスト)",
  "249A": "ヒューマンアジャスト(福証Q-Board)",
  "249A0": "ヒューマンアジャスト(重複登録・福証Q-Board)",
  "687A": "コスモルート(名証ネクスト)",
};

export type CancelInfo = {
  reason?: string;       // 中止の理由(会社の発表にもとづく)
  announced?: string;    // 発表日 YYYY-MM-DD
  prev_status?: string | null;
};

// 管理画面から ?action=apply-known を開くと、ここに載っている銘柄をまとめて「上場中止」にする。
// 新しい中止銘柄が出たら、ここに1件足す(または ?action=cancel&code=証券コード&reason=… で個別に指定)。
export const KNOWN_CANCELLATIONS: Record<string, CancelInfo> = {
  "679A": {
    reason: "子会社(サイダス)のクラウドストレージへの不正アクセス(2026年11月)による情報漏えいへの対応を優先するため、同社が株式売出しの中止と上場手続の延期を決議。同社の申出にもとづき東証が新規上場の承認を取り消しました。再開の時期は示されていません。",
    announced: "2026-12-07",
  },
  "681A": {
    reason: "公募・売出しについて確認すべき係争事案が発生し、確認に時間を要するため、同社の申出にもとづき東証が新規上場の承認を取り消しました。上場手続の再開は確認の結果を踏まえて判断される予定で、時期は未定です。",
    announced: "2026-12-09",
  },
};
