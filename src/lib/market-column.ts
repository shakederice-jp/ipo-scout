// 2026/12/12新設: 「市況コラム」。毎日夕方16時(平日)に、Xでバズりそうな投資家向けの記事(1200字以上)を1本作り、
// 管理者宛のメール(X投稿用)で届ける。
//
// 材料(すべて自動で集める):
//   ① 相場データ … Yahoo Financeの日足(日経平均・TOPIX・米国株・VIX・ドル円・米金利・エヌビディア・ビットコイン・金・原油)
//   ② ニュースの見出し … はてなブックマーク(経済)・Googleニュース(検索RSS)・Yahoo!ニュース(経済)のRSS。見出しだけをAIの材料にする(転載はしない)
// AIには2段階で書かせる: (1)テーマ選び → (2)記事の執筆。数字は、材料に入っているものだけを使わせる。
// 売買の助言はしない。芸能・スポーツ・事件・ゴシップは扱わない。
import { generateTextWithOptions } from "./gemini";

export interface Quote {
  label: string;
  last: number;
  prev: number;
  chg: number;
  pct: number;
  date: string;
  unit: string;
  dec: number;
}

export interface Headline {
  id: number;
  title: string;
  source: string;
  url: string;
  pub: number; // 公開日時(ミリ秒)。不明なら0
}

export interface ColumnResult {
  ok: boolean;
  reason?: string;
  title?: string;
  postText?: string;
  bodyLength?: number;
  topic?: { topic: string; angle: string };
  quotes: Quote[];
  usedHeadlines: Headline[];
  headlineCount: number;
  feedReport: string[];
  warnings: string[];
}

export const COLUMN_SITE_URL = "https://finance-tower.com/ipo-jp";

// ---------- ① 相場データ ----------

const SYMBOLS: { sym: string; label: string; unit: string; dec: number }[] = [
  { sym: "^N225", label: "日経平均株価", unit: "円", dec: 0 },
  { sym: "998405.T", label: "TOPIX", unit: "", dec: 2 },
  { sym: "^GSPC", label: "S&P500", unit: "", dec: 2 },
  { sym: "^IXIC", label: "ナスダック総合", unit: "", dec: 2 },
  { sym: "^DJI", label: "NYダウ", unit: "ドル", dec: 0 },
  { sym: "^VIX", label: "VIX(恐怖指数)", unit: "", dec: 2 },
  { sym: "JPY=X", label: "ドル円", unit: "円", dec: 2 },
  { sym: "^TNX", label: "米10年国債利回り", unit: "%", dec: 3 },
  { sym: "NVDA", label: "エヌビディア株", unit: "ドル", dec: 2 },
  { sym: "^SOX", label: "フィラデルフィア半導体株指数", unit: "", dec: 2 },
  { sym: "TSLA", label: "テスラ株", unit: "ドル", dec: 2 },
  { sym: "BTC-USD", label: "ビットコイン", unit: "ドル", dec: 0 },
  { sym: "GC=F", label: "金先物", unit: "ドル", dec: 1 },
  { sym: "CL=F", label: "WTI原油先物", unit: "ドル", dec: 2 },
];

const HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchQuote(s: (typeof SYMBOLS)[number]): Promise<Quote | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = `https://${HOSTS[attempt % 2]}/v8/finance/chart/${encodeURIComponent(s.sym)}?interval=1d&range=10d`;
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) { if (res.status === 404) return null; await sleep(600); continue; }
      const data = await res.json();
      const r = data?.chart?.result?.[0];
      const ts: number[] = r?.timestamp ?? [];
      const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
      const tz: string = r?.meta?.exchangeTimezoneName || "UTC";
      const pts: { v: number; t: number }[] = [];
      for (let i = 0; i < ts.length; i++) if (closes[i] != null) pts.push({ v: closes[i] as number, t: ts[i] });
      if (pts.length < 2) { await sleep(600); continue; }
      const a = pts[pts.length - 1], b = pts[pts.length - 2];
      const chg = a.v - b.v;
      return {
        label: s.label, unit: s.unit, dec: s.dec,
        last: a.v, prev: b.v, chg, pct: (chg / b.v) * 100,
        date: new Date(a.t * 1000).toLocaleDateString("sv-SE", { timeZone: tz }),
      };
    } catch {
      await sleep(600);
    }
  }
  return null;
}

export async function fetchQuotes(): Promise<Quote[]> {
  const all = await Promise.all(SYMBOLS.map(fetchQuote));
  return all.filter((q): q is Quote => q !== null);
}

const fmtNum = (n: number, dec: number) => n.toLocaleString("ja-JP", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const sgn = (n: number) => (n >= 0 ? "+" : "-");

export function quoteLine(q: Quote): string {
  const chgTxt = `${sgn(q.chg)}${fmtNum(Math.abs(q.chg), q.dec)}${q.unit === "%" ? "ポイント" : ""}`;
  return `${q.label}: ${fmtNum(q.last, q.dec)}${q.unit}(前日比 ${chgTxt}・${sgn(q.pct)}${Math.abs(q.pct).toFixed(2)}%)[${q.date}時点]`;
}

// ---------- ② ニュースの見出し ----------

const gnews = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:1d`)}&hl=ja&gl=JP&ceid=JP:ja`;

// 見出しの取得元。使えなくなった取得元は、ここから外すか足すだけでよい(1つ失敗しても、他の取得元で続ける)。
const FEEDS: { name: string; url: string }[] = [
  { name: "はてなブックマーク(経済)", url: "https://b.hatena.ne.jp/hotentry/economics.rss" },
  { name: "Yahoo!ニュース(経済)", url: "https://news.yahoo.co.jp/rss/categories/business.xml" },
  { name: "Googleニュース(ビジネス)", url: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=ja&gl=JP&ceid=JP:ja" },
  { name: "検索: エヌビディア フアン", url: gnews("エヌビディア ジェンスン・フアン") },
  { name: "検索: 金融不安", url: gnews("金融不安 OR 信用不安 銀行") },
  { name: "検索: 株価 急落・急騰", url: gnews("日経平均 OR 米国株 急落 OR 急騰 OR 最高値") },
  { name: "検索: 金利・為替", url: gnews("FRB OR 日銀 利上げ OR 利下げ OR 円相場") },
  { name: "検索: AI・半導体株", url: gnews("AI 半導体 株価 エヌビディア OR TSMC") },
  { name: "検索: データセンター・AI投資", url: gnews("データセンター AI投資 OR 設備投資 OR 増設") },
  { name: "検索: 電力・AI電力需要", url: gnews("AI 電力需要 OR 電力不足 OR 原発 OR 送電網 データセンター") },
  { name: "検索: マスク氏の事業(宇宙・EV・AI)", url: gnews("イーロン・マスク スペースX OR テスラ OR xAI OR スターリンク") },
  { name: "検索: 宇宙ビジネス", url: gnews("宇宙ビジネス OR ロケット OR 衛星 OR 月面 企業 株価") },
];

// 芸能・スポーツ・事件など、投資家向けの記事に使わない話題
const EXCLUDE = /芸能|俳優|女優|タレント|ドラマ|アイドル|ジャニーズ|不倫|熱愛|結婚|離婚|逮捕|殺人|容疑|事故|死亡|スポーツ|プロ野球|サッカー|大谷|五輪|W杯|ワールドカップ|選挙|知事|防衛相/;

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function tagText(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  if (!m) return "";
  return decodeEntities(m[1].replace(/^\s*<!\[CDATA\[/, "").replace(/\]\]>\s*$/, "").trim());
}

function parseFeed(xml: string, feedName: string): Omit<Headline, "id">[] {
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  const out: Omit<Headline, "id">[] = [];
  for (const it of items) {
    let title = tagText(it, "title").replace(/\s+/g, " ");
    if (!title) continue;
    let source = feedName;
    const gm = title.match(/^(.*) - ([^-]{2,30})$/); // Googleニュースは「見出し - 媒体名」
    if (gm && feedName.startsWith("検索") || gm && feedName.startsWith("Googleニュース")) { title = gm[1].trim(); source = `${gm[2].trim()}(${feedName})`; }
    const link = tagText(it, "link") || tagText(it, "guid");
    const dateStr = tagText(it, "pubDate") || tagText(it, "dc:date");
    const pub = dateStr ? Date.parse(dateStr) : 0;
    out.push({ title, source, url: link, pub: Number.isFinite(pub) ? pub : 0 });
  }
  return out;
}

export async function fetchHeadlines(): Promise<{ headlines: Headline[]; report: string[] }> {
  const report: string[] = [];
  const results = await Promise.all(
    FEEDS.map(async (f) => {
      try {
        const res = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ipo-scout-column/1.0)", Accept: "application/rss+xml, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(10000) });
        if (!res.ok) { report.push(`${f.name}: 取得できませんでした(HTTP ${res.status})`); return []; }
        const items = parseFeed(await res.text(), f.name);
        report.push(`${f.name}: ${items.length}件`);
        return items.slice(0, 15);
      } catch (e: any) {
        report.push(`${f.name}: 取得できませんでした(${String(e?.message ?? e).slice(0, 60)})`);
        return [];
      }
    })
  );
  const cutoff = Date.now() - 40 * 60 * 60 * 1000;
  const seen = new Set<string>();
  const merged: Omit<Headline, "id">[] = [];
  for (const h of results.flat()) {
    if (EXCLUDE.test(h.title)) continue;
    if (h.pub && h.pub < cutoff) continue;
    const key = h.title.replace(/[\s「」『』【】()（）]/g, "").slice(0, 18);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(h);
  }
  merged.sort((a, b) => b.pub - a.pub);
  return { headlines: merged.slice(0, 70).map((h, i) => ({ ...h, id: i + 1 })), report };
}

// ---------- テーマ選び ----------

function parseJsonLoose(text: string): any {
  const t = text.trim();
  try { return JSON.parse(t); } catch {}
  const i = t.indexOf("{"), j = t.lastIndexOf("}");
  if (i !== -1 && j > i) { try { return JSON.parse(t.slice(i, j + 1)); } catch {} }
  throw new Error("テーマ選びの返答をJSONとして読めませんでした");
}

const jstDate = () => new Date().toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", weekday: "long" });

async function pickTopic(quotes: Quote[], headlines: Headline[], recentTitles: string[]) {
  const prompt = `
あなたは、X(旧Twitter)で数万規模の閲覧と拡散を狙う、日本の投資家向け「市況コラム」の編集長です。
本日(${jstDate()}・日本時間の夕方16時前)に配信する記事のテーマを、下の材料から1つだけ選んでください。

# 選ぶ基準
- 投資家やトレーダーが強く関心を持ち、投資をしない一般の人にも伝わりやすい話題を選ぶ
  例: 株価指数の急騰・急落/金融不安/中央銀行の判断/為替の急変/AI・半導体と著名経営者(例: エヌビディアのジェンスン・フアン氏)の経営判断や発言(ビジネスの話だけ)/ビットコインの急変動
  さらに、その時々の「旬のテーマ」も有力な候補にする: ①AIに伴うデータセンター投資・電力需要(電力不足、原発、送電網、電力株)②イーロン・マスク氏が率いる事業(スペースX・テスラ・xAI・スターリンクなど)を中心とした宇宙ビジネスやAI事業(ビジネス・投資の話だけで、私生活や人格の話は選ばない)。ニュースの見出しで大きく扱われているものを優先する
  同じ系統のテーマが続かないよう、最近のテーマと系統(指数・金融不安・AI半導体・データセンター電力・宇宙・為替など)を変える
- 下の「相場データ」の数字で裏づけられる話題を優先する(動きが大きい指標は、それ自体が話題になる)
- 芸能・スポーツ・事件・政治スキャンダル・私生活のゴシップは選ばない
- 次の最近のテーマと重ならないようにする: ${recentTitles.length ? recentTitles.map((t) => `「${t}」`).join(" ") : "(なし)"}

# 相場データ
${quotes.map(quoteLine).join("\n") || "(取得できませんでした)"}

# ニュースの見出し(番号つき)
${headlines.map((h) => `${h.id}. ${h.title}(${h.source})`).join("\n") || "(取得できませんでした)"}

# 出力(JSONのみ)
{"topic":"テーマを1文で","angle":"分析の切り口を3〜4つ(例: 金利・為替/需給と投資家心理/産業構造/政策)","evidence_headline_ids":[根拠にする見出しの番号を最大6つ],"topic_hashtags":["#...","#..."]}
topic_hashtags は、このテーマで検索されやすい日本語のハッシュタグを2〜3個(例: #エヌビディア #日経平均 #データセンター #電力株 #スペースX #宇宙株)。
`;
  const out = await generateTextWithOptions(prompt, { temperature: 0.4, maxOutputTokens: 16000, timeoutMs: 45000, json: true });
  const j = parseJsonLoose(out);
  const ids: number[] = Array.isArray(j.evidence_headline_ids) ? j.evidence_headline_ids.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n)) : [];
  const tags: string[] = Array.isArray(j.topic_hashtags) ? j.topic_hashtags.map((s: any) => String(s).trim()).filter((s: string) => /^#\S{2,20}$/.test(s)).slice(0, 3) : [];
  return { topic: String(j.topic ?? "").trim(), angle: String(j.angle ?? "").trim(), ids, tags };
}

// ---------- 記事の執筆 ----------

const MIN_BODY = 1200;
const MAX_BODY = 1900;
const BANNED = /買うべき|売るべき|必ず上がる|必ず下がる|絶対|確実に|暴落確定|今が買い|今が売り|全力買い|乗り遅れるな/;

function buildArticlePrompt(args: { topic: string; angle: string; quotes: Quote[]; core: Headline[]; others: Headline[]; feedback: string }): string {
  return `
あなたは、日本の個人投資家に読まれている市況コラムの書き手です。AIでなければ書けない、深くて多角的な分析記事を1本書いてください。
この記事はX(旧Twitter)に長文で投稿されます。目的は、投資家やトレーダーが「最後まで読みたい」「人に教えたい」と感じて、閲覧と拡散が伸びることです。

# 今日のテーマ
${args.topic}
分析の切り口: ${args.angle}

# 使ってよい事実(これ以外の数字・固有名詞・出来事は書かない)
## 相場データ(日本時間 ${jstDate()} 時点で取得)
${args.quotes.map(quoteLine).join("\n") || "(なし)"}
## 根拠となるニュースの見出し
${args.core.map((h) => `- ${h.title}(${h.source})`).join("\n") || "(なし)"}
## 参考(今日のそのほかの見出し)
${args.others.slice(0, 25).map((h) => `- ${h.title}`).join("\n")}

# 出力の形(この順番・この書式を厳守。前置きや説明は書かない)
1行目: タイトル。投資家が思わず手を止めてクリックしたくなる、やや刺激的なもの。30〜45文字。
       先頭に絵文字を1つだけ(🔥 📉 📈 ⚠️ 💥 のうち内容に合うもの)。
       次のどれか2つ以上を組み合わせる: ①材料の数字(例: 2,249円安・4%急反騰) ②意外な対比・矛盾(例: Aは急落なのにBは急騰) ③「なぜ」「本当の理由」「見落とされている」「市場が気づき始めた」「裏で何が」など、続きが気になる言葉 ④読者への問いかけ。
       型の例(そのまま使わず、今日の材料で作ること):
         「📉 〇〇が△△円安の裏で□□だけが急騰した本当の理由」
         「🔥 みんなが見落としている〇〇の異変 △△%の動きが示すもの」
         「⚠️ 〇〇ショック再来か それとも一時的な調整か 市場が割れた3つの理由」
       ただし、事実と矛盾させない。「暴落確定」「今すぐ」などの断定や、恐怖をあおるだけの表現・読者をだます釣りタイトルは禁止。タイトルに入れる数字は、上の事実にあるものだけ。タイトルに読点「、」は使わない。
空行
導入: 2〜3文。いま何が起きているかを数字つきで示し、続きが読みたくなる一言で締める。
空行
次の見出しを、数字つきでこの順に4つ。見出しは「1. 〇〇」のように、半角の数字とピリオドと半角スペースで始め、15文字以内にする。各見出しの下に本文を書く。
1. 何が起きたのか(数字で整理する)
2. なぜ起きたのか(複数の角度から分析する。金利・為替/需給と投資家心理/企業業績や産業構造/政策や地政学のうち、最低3つの角度を入れる)
3. 過去の局面との違い(似た場面との比較。過去の具体的な数字や日付は、確かなものでも書かない。一般に知られた構図だけで比べる)
4. 今後の注目点と私たちの見立て(上振れ・下振れ両方のシナリオと、見るべき指標を示す。「私たちはこう見ている」と立場は明確にしてよいが、売買の指示や価格の予言はしない)
空行
締め: 1〜2文。読者への問いかけで終える(例: 「あなたはどう見ますか?」)。

# 文章のルール(厳守)
- 本文(タイトルを除く)は1,300〜1,700文字。必ず1,200文字以上にする
- 「です・ます」調。段落は2〜3文まで。段落の間は空行を入れて、スマホで読みやすくする
- 読点「、」は、1文に1つまで。長くなる文は2文に分ける。見出しとタイトルには読点を入れない
- 数字は、上の事実に書いてあるものだけを使う。書いてない数字・割合・日付は作らない。確かめられないことは書かない
- 報道ベースの内容は「〜と報じられています」「〜との見方があります」と書く。発言の引用(「」つき)は、見出しに書いてあるものだけ
- 人物(経営者など)の話は、経営判断・発言・事業戦略などビジネスの話だけ。私生活・人格・噂・中傷は書かない。イーロン・マスク氏の話題も、事業と市場への影響に限る
- データセンター・電力・宇宙などのテーマでは、個別銘柄の推奨はせず、「どんな企業群・産業に追い風/逆風か」「投資家が見るべき指標」の形で書く。未上場の企業の価値や将来の株価を断定しない
- 「買うべき」「売るべき」「必ず」「絶対」「確実」など、売買の助言や断定は書かない。特定の銘柄の推奨もしない
- 用語は、初めて出るときに短く言い換える(例: VIX(市場の不安を示す指数))
- URL・ハッシュタグ・「プロフィールへ」の誘導は書かない
${args.feedback ? `\n# 前回の書き直し指示\n${args.feedback}\n` : ""}
記事のみを出力してください。
`;
}

interface Parsed { title: string; body: string }

function parseArticle(raw: string): Parsed {
  const text = raw.trim().replace(/^```[a-z]*\n?|```$/g, "").trim();
  const lines = text.split("\n");
  const title = (lines.shift() ?? "").replace(/^#+\s*/, "").replace(/^タイトル[:：]\s*/, "").trim();
  const body = lines.join("\n").replace(/^\s*\n/, "").trim();
  return { title, body };
}

function checkArticle(a: Parsed): string[] {
  const issues: string[] = [];
  const len = a.body.length;
  if (len < MIN_BODY) issues.push(`本文が${len}文字で短すぎます。1,300〜1,700文字に増やしてください`);
  if (len > MAX_BODY) issues.push(`本文が${len}文字で長すぎます。1,700文字以内に縮めてください`);
  for (const n of [1, 2, 3, 4]) if (!new RegExp(`^${n}\\. \\S`, "m").test(a.body)) issues.push(`見出し「${n}. 〇〇」がありません`);
  if (a.title.length < 12 || a.title.length > 70) issues.push(`タイトルが${a.title.length}文字です。30〜45文字にしてください`);
  if (/https?:\/\//.test(a.body) || /#\S/.test(a.body)) issues.push("URLやハッシュタグが入っています。削除してください");
  const bad = (a.title + a.body).match(BANNED);
  if (bad) issues.push(`禁止表現「${bad[0]}」が入っています。売買の助言や断定は書かないでください`);
  return issues;
}

// 1文に読点が2つ以上ある文の数(サイト共通の文体ルールの確認)
export function countCommaViolations(text: string): number {
  return text.split(/[。！？\n]/).filter((s) => (s.match(/、/g) ?? []).length >= 2).length;
}

function sanitizeTag(t: string): string | null {
  const s = t.trim().replace(/^＃/, "#");
  return /^#[^\s#]{2,20}$/.test(s) ? s : null;
}

export async function generateMarketColumn(opts: { recentTitles: string[] }): Promise<ColumnResult> {
  const startedAt = Date.now();
  const warnings: string[] = [];
  const [quotes, hl] = await Promise.all([fetchQuotes(), fetchHeadlines()]);
  const base: ColumnResult = { ok: false, quotes, usedHeadlines: [], headlineCount: hl.headlines.length, feedReport: hl.report, warnings };
  if (quotes.length < 3 && hl.headlines.length < 5) {
    return { ...base, reason: "相場データもニュースの見出しも、ほとんど取得できませんでした" };
  }

  const picked = await pickTopic(quotes, hl.headlines, opts.recentTitles);
  if (!picked.topic) return { ...base, reason: "テーマを選べませんでした" };
  const core = picked.ids.map((id) => hl.headlines.find((h) => h.id === id)).filter((h): h is Headline => !!h);
  const others = hl.headlines.filter((h) => !core.includes(h));

  // Geminiは「考える分」も出力枠を使うため、枠は大きめにとる(記事そのものは約2,500トークン)。
  // 実行時間の上限(180秒)に収めるため、開始からの経過時間で2回目を行うか・待ち時間を決める。
  let article: Parsed | null = null;
  let feedback = "";
  let issues: string[] = [];
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = 165000 - (Date.now() - startedAt);
    if (remaining < 30000) break;
    try {
      const raw = await generateTextWithOptions(
        buildArticlePrompt({ topic: picked.topic, angle: picked.angle, quotes, core, others, feedback }),
        { temperature: 0.8, maxOutputTokens: attempt === 0 ? 24000 : 32000, timeoutMs: Math.min(80000, remaining - 5000) }
      );
      article = parseArticle(raw);
      issues = checkArticle(article);
      const commaBad = countCommaViolations(article.body);
      if (commaBad > 0) issues.push(`読点「、」が1文に2つ以上ある文が${commaBad}か所あります。2文に分けてください`);
      if (issues.length === 0) break;
      feedback = `前回の原稿には次の問題がありました。直して全文を書き直してください。\n- ${issues.join("\n- ")}`;
    } catch (e: any) {
      lastError = String(e?.message ?? e);
    }
  }
  if (!article) return { ...base, reason: `記事を作れませんでした${lastError ? `(${lastError})` : ""}` };
  const hardIssues = issues.filter((i) => !i.startsWith("読点"));
  if (hardIssues.length > 0) {
    return { ...base, reason: `記事が基準を満たしませんでした: ${hardIssues.join(" / ")}`, topic: picked, usedHeadlines: core };
  }
  if (issues.length > 0) warnings.push(...issues);

  const tags = Array.from(new Set(["#株式投資", "#投資家と繋がりたい", ...picked.tags.map(sanitizeTag).filter((t): t is string => !!t)])).slice(0, 5);
  const postText = [
    article.title,
    article.body,
    `📊 IPO企業情報AI分析レポート(大手町調査室九課)\n${COLUMN_SITE_URL}/?utm_source=x&utm_medium=social&utm_campaign=market-column`,
    "※本記事は情報提供を目的としたもので、投資の勧誘ではありません。投資判断はご自身でお願いします。",
    tags.join(" "),
  ].join("\n\n");

  return { ...base, ok: true, title: article.title, postText, bodyLength: article.body.length, topic: picked, usedHeadlines: core };
}
