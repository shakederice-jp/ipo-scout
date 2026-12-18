import { HIDDEN_STATUS } from "@/lib/listing-cancel";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyAdmin, escapeHtml } from "@/lib/notify-admin";
import { fetchExchangeListings, type ExchangeListing } from "@/lib/ipo-facts";

// 2026/9/22新設: 上場市場(exchange)を複数の情報源で突き合わせて確認する仕組み。
// 過去にedinet-scanが上場市場を「グロース」固定で誤登録していたバグの再発防止策。
//
// 2026/12/18全面改修(市場の二重チェック): 次の問題が見つかったための強化。
//   ・市場が空欄(null)・「不明」のまま登録された銘柄は、以前は「未確認」だけが対象だったため、一度も確認されなかった。
//   ・AIの推測や手入力で「プライム」「グロース」と誤って登録された名証・福証の銘柄(アイビスHD・LTV-X・パイフォトニクス)は、
//     登録後に二度と見直されなかった。その結果、株価を取得できず毎日失敗メールが届いた。
// 改修後の流れ:
//   【確認の対象】
//     A. 市場が空欄・「未確認」「不明」の銘柄(証券コードが判明しているもの)すべて
//     B. 市場が入っていても、上場日が「30日前〜60日先」の銘柄は、毎日見直す(登録された値が実際と違っていないか)
//   【判定】情報源は4つ: 取引所の公式一覧(東証JPX・名証) / 松井証券 / 株探 / 「東証の公式一覧に載っていない」という事実
//     1. 公式一覧に載っている → それを採用(最も信頼できる)。東証の一覧に載っていれば東証の市場区分。
//        名証の一覧だけに載っていれば名証(東証にも載っていなければ、名証のみ)。
//     2. 公式一覧に載っていない場合 → 松井証券と株探の2つが同じ市場を示したときだけ採用。
//     3. 上場まで14日以内なのに東証の公式一覧に載っていない場合(東証の承認は上場の3週間ほど前に出るため) →
//        東証には上場しない疑いが強い。松井証券のページが地方市場を示していれば、地方市場のみと判定(株探は単独では使わない)。
//   【確定後】登録された値と違えば訂正する(訂正したことは必ずメールで知らせる)。
//     名証・福証・札証のみと確認できた銘柄は、状態を「対象外」にして、サイトで取り上げない(listing-cancel.ts参照)。
//   【確定できない場合】自動では変えず、メールで知らせる(上場まで7日以内は毎日、それ以外は月曜だけ)。
export const maxDuration = 60;

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// 想定される市場区分の一覧(長い表記から先に判定させるため、名証系を先頭に置く)
const MARKET_KEYWORDS = [
  "名証ネクスト", "名証プレミア", "名証メイン",
  "福証", "札証",
  "グロース", "スタンダード", "プライム",
];

function extractMarket(text: string): string | null {
  for (const kw of MARKET_KEYWORDS) {
    if (text.includes(kw)) return kw;
  }
  return null;
}

// 登録されている値・情報源の値を、比べられる形にそろえる。
// 例: 「東証グロース」「グロース市場」→「グロース」 / 「福証Q-Board」「福岡証券取引所Q-Board」→「福証」 / 「名証ネクスト市場」→「名証ネクスト」
// 判別できない値(空欄・「不明」「未確認」など)は null。
function canonicalMarket(raw: string | null | undefined): string | null {
  const t = String(raw ?? "").normalize("NFKC").trim();
  if (!t) return null;
  if (/名証|名古屋/.test(t)) {
    if (/ネクスト/.test(t)) return "名証ネクスト";
    if (/プレミア/.test(t)) return "名証プレミア";
    return "名証メイン";
  }
  if (/福証|福岡|Q-?Board|アンビシャス/i.test(t)) return "福証";
  if (/札証|札幌/.test(t)) return "札証";
  if (/グロース|Growth/i.test(t)) return "グロース";
  if (/スタンダード|Standard/i.test(t)) return "スタンダード";
  if (/プライム|Prime/i.test(t)) return "プライム";
  return null;
}

const isLocalCanon = (m: string | null) => !!m && /^(名証|福証|札証)/.test(m);

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

// 情報源1: 松井証券のIPOページ。タイトルに「(証券コード/市場)」の形式で市場区分が入る。
async function fromMatsui(ticker: string): Promise<string | null> {
  const html = await fetchText(`https://finance.matsui.co.jp/ipo/${ticker}/index`);
  if (!html) return null;
  const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
  return canonicalMarket(extractMarket(titleMatch ? titleMatch[1] : html.slice(0, 3000)));
}

// 情報源2: 株探の銘柄ページ
async function fromKabutan(ticker: string): Promise<string | null> {
  const html = await fetchText(`https://kabutan.jp/stock/?code=${ticker}`);
  if (!html) return null;
  return canonicalMarket(extractMarket(html.slice(0, 6000)));
}

// 情報源3: 取引所の公式の新規上場一覧(東証=JPX、名証)。
// 2026/9/25変更: 以前はみんかぶのIPOページを読んでいたが、本番環境からは毎回取得失敗だった
// (アクセスを受け付けてもらえない)ため、市場を運営する取引所自身の公表情報に切り替えた。
function fromExchange(ticker: string, listings: Map<string, ExchangeListing>): string | null {
  const row = listings.get(ticker);
  if (!row || !row.market) return null;
  return canonicalMarket(extractMarket(row.market));
}

type Decision = { market: string; via: string } | null;

// 4つの情報源から市場を判定する(上の説明の【判定】)
function decide(args: {
  official: string | null;
  matsui: string | null;
  kabutan: string | null;
  jpxLoaded: boolean;
  inJpx: boolean;
  daysToListing: number | null;
}): Decision {
  const { official, matsui, kabutan, jpxLoaded, inJpx, daysToListing } = args;
  if (official) return { market: official, via: "取引所の公式一覧" };
  if (matsui && kabutan && matsui === kabutan) return { market: matsui, via: "松井証券と株探が一致" };
  // 東証の公式一覧に載っていない(=東証には上場しない疑い)+ 松井証券のページが地方市場を示している
  // (株探のページは、関係のない場所に他の市場名が出ることがあるため、この単独判定には使わない)
  if (jpxLoaded && !inJpx && daysToListing != null && daysToListing <= 14 && isLocalCanon(matsui)) {
    return {
      market: matsui as string,
      via: "東証の公式一覧に載っておらず、松井証券が地方市場を示す" + (kabutan === matsui ? "(株探も同じ)" : ""),
    };
  }
  return null;
}

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const expected = "Bearer " + process.env.CRON_SECRET;
  if (authHeader !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  const supabase = getSupabase();
  const todayJst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dayMs = 86400000;
  const isMondayJst = new Date(Date.now() + 9 * 60 * 60 * 1000).getUTCDay() === 1;

  // 証券コードが判明している銘柄を読み、対象を絞る
  const { data: rows, error } = await supabase
    .from("ipo_companies")
    .select("id, name, ticker, exchange, status, listing_date")
    .not("ticker", "is", null);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const daysTo = (d: string | null) =>
    d ? Math.round((new Date(String(d).slice(0, 10)).getTime() - new Date(todayJst).getTime()) / dayMs) : null;

  const targets = (rows ?? []).filter((c: any) => {
    if (c.status === "上場中止") return false;
    const canon = canonicalMarket(c.exchange);
    if (!canon) return true; // A: 空欄・未確認・不明・判別できない値
    const d = daysTo(c.listing_date); // B: 上場日が30日前〜60日先
    return d != null && d >= -30 && d <= 60;
  });

  if (targets.length === 0) {
    return NextResponse.json({ message: "確認対象の銘柄なし", confirmed: 0 });
  }

  const exchangeListings = await fetchExchangeListings(todayJst);
  const jpxRows = [...exchangeListings.values()].filter((r) => r.exchange === "東証");
  const jpxLoaded = jpxRows.length >= 5; // 東証の一覧を正しく読めたか(少なすぎる場合は「載っていない」を根拠にしない)

  const confirmed: string[] = [];   // 空欄・未確認から確定
  const corrected: string[] = [];   // 登録された値を訂正
  const hiddenNow: string[] = [];   // 名証・福証・札証のみ → 対象外にした
  const needsManual: { line: string; urgent: boolean }[] = [];
  const debug: any[] = [];

  const processOne = async (company: any) => {
    const [m1, m2] = await Promise.all([fromMatsui(company.ticker), fromKabutan(company.ticker)]);
    const official = fromExchange(company.ticker, exchangeListings);
    const d = daysTo(company.listing_date);
    const inJpx = exchangeListings.get(company.ticker)?.exchange === "東証";
    debug.push({ name: company.name, ticker: company.ticker, registered: company.exchange ?? null, matsui: m1, kabutan: m2, official });

    const decision = decide({ official, matsui: m1, kabutan: m2, jpxLoaded, inJpx, daysToListing: d });
    const registeredCanon = canonicalMarket(company.exchange);

    if (!decision) {
      // 登録が空欄などで確定できない銘柄だけ知らせる(登録済みの値があり、情報源が足りないだけなら、静かに見守る)
      if (!registeredCanon) {
        needsManual.push({
          line: "・" + company.name + "(" + company.ticker + "・上場日 " + String(company.listing_date ?? "未定").slice(0, 10) + "): 登録=" + (company.exchange ?? "空欄") +
            " / 松井=" + (m1 ?? "不明") + " / 株探=" + (m2 ?? "不明") + " / 取引所=" + (official ?? (jpxLoaded && d != null && d <= 14 ? "東証の一覧に載っていません" : "不明")),
          urgent: d != null && d <= 7,
        });
      }
      return;
    }

    // 登録された値と一致しているなら何もしない(ただし地方市場のみで、まだ対象外になっていなければ対象外にする)
    const same = registeredCanon === decision.market;
    const needHide = isLocalCanon(decision.market) && company.status !== HIDDEN_STATUS;
    if (same && !needHide) return;

    const patch: Record<string, any> = { updated_at: new Date().toISOString() };
    if (!same) patch.exchange = decision.market;
    if (needHide) patch.status = HIDDEN_STATUS;
    const { error: upErr } = await supabase.from("ipo_companies").update(patch).eq("id", company.id);
    if (upErr) {
      needsManual.push({ line: "・" + company.name + "(" + company.ticker + "): 保存に失敗 - " + upErr.message, urgent: true });
      return;
    }

    const base = company.name + "(" + company.ticker + ") " + (company.exchange ?? "空欄") + " → " + decision.market + "【" + decision.via + "】";
    if (!same) {
      if (registeredCanon) corrected.push("⚠️ 訂正: " + base);
      else confirmed.push("✅ " + base);
    }
    if (needHide) hiddenNow.push("🚫 " + company.name + "(" + company.ticker + "): " + decision.market + "のみの上場のため、サイトで取り上げない「対象外」にしました");
  };

  // 5社ずつ並べて確認する(実行時間の制限に収めるため、残り時間が少なくなったら打ち切る)
  for (let i = 0; i < targets.length; i += 5) {
    if (Date.now() - startedAt > 45000) break;
    await Promise.all(targets.slice(i, i + 5).map(processOne));
  }

  const notifyManual = isMondayJst ? needsManual : needsManual.filter((m) => m.urgent);

  if (confirmed.length > 0 || corrected.length > 0 || hiddenNow.length > 0 || notifyManual.length > 0) {
    const lines: string[] = [];
    if (corrected.length > 0) {
      lines.push("【登録されていた上場市場が実際と違っていたため、訂正しました】");
      lines.push(...corrected);
    }
    if (confirmed.length > 0) {
      lines.push(...(lines.length ? [""] : []), "【上場市場を自動で確定しました】");
      lines.push(...confirmed);
    }
    if (hiddenNow.length > 0) {
      lines.push(...(lines.length ? [""] : []), "【名証・福証・札証のみの銘柄を、サイトで取り上げない状態にしました】");
      lines.push(...hiddenNow);
      lines.push("(元に戻すときは /ipo-jp/api/admin/cancel-listing?action=show&code=証券コード )");
    }
    if (notifyManual.length > 0) {
      lines.push(...(lines.length ? [""] : []), "【情報源が足りず、上場市場を自動で確定できなかった銘柄(管理画面かSupabaseで確認をお願いします)】");
      lines.push(...notifyManual.map((m) => m.line));
    }
    await notifyAdmin(
      "上場市場クロスチェック結果",
      escapeHtml(lines.join("\n")),
      corrected.length > 0 || hiddenNow.length > 0 || notifyManual.length > 0 ? "warn" : "info"
    );
  }

  return NextResponse.json({
    success: true,
    checked: targets.length,
    jpx_loaded: jpxLoaded,
    confirmed: confirmed.length,
    corrected: corrected.length,
    hidden: hiddenNow.length,
    needs_manual: needsManual.length,
    confirmedList: confirmed,
    correctedList: corrected,
    hiddenList: hiddenNow,
    needsManual: needsManual.map((m) => m.line),
    debug,
    fetched_at: new Date().toISOString(),
  });
}
