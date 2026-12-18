// 2026/9/26新設: Yahoo Financeの日足(終値)取得の共通処理(各バッチで同じ処理を別々に書いていたのをまとめた)。
// 注意: Yahoo Financeは名証単独上場の銘柄(例: かがやきHD 624A)のデータを持っていない
// (2026/9/26に「.T」「.N」などで確認済み)。そのため名証単独上場の銘柄は株価を自動取得できない。
// 2026/10/24追記(⑩): 名証・福証・札証にだけ上場している銘柄は、上記のとおり自動取得できない。
// その銘柄を自動取得の対象から外す(毎回「取得失敗」の通知が出るのを防ぐ)ための判定。
// exchange は ipo_companies.exchange の値("グロース" "スタンダード" "プライム" "名証ネクスト" "名証メイン" "福証" "札証" "未確認" など)。
// 空欄・「未確認」は、取得を試す側(true)に倒す。
export function isAutoPriceSupported(exchange?: string | null): boolean {
  const ex = String(exchange ?? "").trim();
  if (!ex) return true;
  return !/^(名証|福証|札証)|名古屋|福岡|札幌|アンビシャス|Q-?Board/i.test(ex);
}

export type DailyBar = { date: string; close: number }; // date は日本時間の YYYY-MM-DD

// 2026/11/29修正: 取得に1回失敗しただけで「空(取得失敗)」にしていたため、Yahoo側の一時的なエラー
// (混雑・429など)で新規上場銘柄の株価が取れず、100万円シミュレーションが出ないことがあった。
// 接続先を2つ(query1→query2)用意し、最大3回までやり直す。
const YAHOO_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 2026/12/18追加: 取得に失敗したとき「なぜ失敗したか」を返せるようにした(通知メールに書くため)。
//  not_found = Yahooにその銘柄のデータが無い(404。名証・福証のみの上場銘柄など) / rate_limited = 混雑・回数制限(429)
//  http_error = その他の通信エラー / empty = 応答はあるが日足が空 / network = 通信失敗・時間切れ
export type FetchReason = "ok" | "not_found" | "rate_limited" | "http_error" | "empty" | "network";
export type FetchResult = { bars: DailyBar[]; reason: FetchReason; status?: number };

async function fetchChartDetailed(symbol: string, range: string): Promise<FetchResult> {
  let reason: FetchReason = "network";
  let lastStatus: number | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const host = YAHOO_HOSTS[attempt % YAHOO_HOSTS.length];
    const url = `https://${host}/v8/finance/chart/${symbol}?interval=1d&range=${range}`;
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        lastStatus = res.status;
        // 404(銘柄が存在しない)はやり直しても同じなので即終了。429/5xxなどはやり直す
        if (res.status === 404) return { bars: [], reason: "not_found", status: 404 };
        reason = res.status === 429 ? "rate_limited" : "http_error";
        await sleep(800 * (attempt + 1));
        continue;
      }
      const data = await res.json();
      const result = data?.chart?.result?.[0];
      const ts: number[] = result?.timestamp ?? [];
      const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];
      const out: DailyBar[] = [];
      for (let i = 0; i < ts.length; i++) {
        if (closes[i] == null) continue;
        const date = new Date(ts[i] * 1000).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
        out.push({ date, close: Math.round(closes[i]!) });
      }
      if (out.length > 0) return { bars: out, reason: "ok" };
      reason = "empty";
      await sleep(800 * (attempt + 1));
    } catch {
      reason = "network";
      await sleep(800 * (attempt + 1));
    }
  }
  return { bars: [], reason, status: lastStatus };
}

async function fetchChart(symbol: string, range: string): Promise<DailyBar[]> {
  return (await fetchChartDetailed(symbol, range)).bars;
}

// 日足を古い順に返す(東証 .T)
export async function fetchDailyBars(ticker: string, range = "1y"): Promise<DailyBar[]> {
  return fetchChart(`${ticker}.T`, range);
}

// 失敗の理由つきで返す版(上場日終値の自動取得で使う)
export async function fetchDailyBarsDetailed(ticker: string, range = "1y"): Promise<FetchResult> {
  return fetchChartDetailed(`${ticker}.T`, range);
}

// 失敗理由を管理者向けの短い日本語にする
export function describeFetchReason(r: FetchReason, status?: number): string {
  switch (r) {
    case "not_found": return "Yahooにこの銘柄のデータがありません(名証・福証のみの上場の可能性)";
    case "rate_limited": return "Yahooが混雑していて断られました(429)";
    case "http_error": return "Yahooの応答エラー(" + (status ?? "不明な番号") + ")";
    case "empty": return "Yahooの応答に株価データが入っていません(上場直後で未反映の可能性)";
    case "network": return "通信に失敗しました(時間切れなど)";
    default: return "";
  }
}

// 騰落率(%、小数第1位)。公募価格か基準の株価が無ければ null
export function changeRatePct(price: number | null | undefined, ipoPrice: number | null | undefined): number | null {
  if (price == null || !ipoPrice) return null;
  return Math.round(((Number(price) - Number(ipoPrice)) / Number(ipoPrice)) * 1000) / 10;
}
