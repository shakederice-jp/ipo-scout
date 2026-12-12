// 2026/12/12新設: 「上場中止(新規上場の承認取消し)」になった銘柄の扱いの共通部品。
// ・状態は ipo_companies.status に「上場中止」と入れて表す(SQLの変更は不要)。
// ・理由・発表日は structured_data.listing_cancel に入れる(表示用)。
// ・通知・週刊ブリーフ・株価取得など「これから上場する銘柄」を対象にする処理は、NOT_CANCELLED_FILTER で
//   上場中止の銘柄を除く(statusが空欄の銘柄は対象に残す)。
export const CANCELLED_STATUS = "上場中止";

// supabase-js の .or(...) に渡す。status が空欄、または「上場中止」以外
export const NOT_CANCELLED_FILTER = `status.is.null,status.neq.${CANCELLED_STATUS}`;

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
