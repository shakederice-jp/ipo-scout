import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyAdmin } from "@/lib/notify-admin";
import { postToX } from "@/lib/post-to-x";
import { xShortPostLinkHtml } from "@/lib/x-short-link";
import Anthropic from "@anthropic-ai/sdk";
import { internalAuthHeaders } from "@/lib/admin-auth";
import { isSameCompanyName, isInvestmentCorporation, normalizeTicker, isSameTicker } from "@/lib/edinet";
import { SELF_URL } from "@/lib/base-path";

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const EDINET_KEY = process.env.EDINET_API_KEY!;

async function fetchEdinetDocuments(date: string) {
  const url = `https://api.edinet-fsa.go.jp/api/v2/documents.json?date=${date}&type=2&Subscription-Key=${EDINET_KEY}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return data?.results ?? [];
}

// 2026/8/31追記: 以前はここで「doc.secCodeが既に入っている＝既存上場企業の書類」とみなして
// 除外していたが、Skyfall(625A)社が見落とされる不具合の調査で、この前提が誤りだと判明した。
// 東証の上場承認・証券コード付番は、目論見書(有価証券届出書)の提出より先に完了しているケースがあり、
// その場合は「新規IPOなのに、提出時点で既に証券コードが入っている」書類になる。この関数の
// !doc.secCodeという条件だけで判定すると、そうした本物の新規IPOまで「既上場企業の書類」と
// 誤判定して恒久的に見落としてしまう(証券コードが付いた時点の書類はスキャン対象の5日間を
// 過ぎればもう二度と拾われないため)。
// 「本当に既上場企業の書類かどうか」は、この関数の外(呼び出し側のfor文)で、
// edinet_companies(既上場企業マスタ)をEDINETコード・会社名の両方で照合して判定しており、
// そちらの方が正確なので、ここでは証券コードの有無では判定しないことにした。
function isProspectus(doc: any): boolean {
  const desc = doc.docDescription || "";
  return (
    doc.ordinanceCode === "010" &&
    doc.formCode === "030000" &&  // 株式の届出書のみ対象(社債・投資信託等を除外)
    desc.includes("有価証券届出書") &&
    !desc.includes("訂正") &&
    !desc.includes("受益証券") &&
    !desc.includes("投資信託") &&
    // 2026/10/24追加: 投資法人(J-REIT等・「内国投資証券」)は対象外
    !isInvestmentCorporation(doc.filerName, desc)
  );
}

function isCorrectedProspectus(doc: any): boolean {
  const desc = doc.docDescription || "";
  return (
    doc.ordinanceCode === "010" &&
    desc.includes("有価証券届出書") &&
    desc.includes("訂正") &&
    !desc.includes("受益証券") &&
    !desc.includes("投資信託") &&
    !isInvestmentCorporation(doc.filerName, desc)
  );
}

// 会社名の類似度チェック(部分一致・正規化)
// 2026/10/5修正: EDINETの社名は英数字が全角(「株式会社ｅｓｔｉｅ」等)のため、半角の銘柄名と一致せず、
// 書類IDの自動設定や訂正届出書からの公募価格の取得が漏れていた。比較用の正規化(全角→半角・大文字小文字・
// 空白・ハイフン)を src/lib/edinet.ts に一本化した。あわせて、正規化後に空になる名前(「株式会社」だけ等)が
// どの会社名にも「含まれる」と判定されて、新規IPOを既上場企業と誤判定する危険も防いだ。
function isNameMatch(edinetName: string, ipoName: string): boolean {
  return isSameCompanyName(edinetName, ipoName);
}

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabase();
  const results: string[] = [];

  // 直近7日分をスキャン(2026/10/5: 5日→7日。土日や一時的なエラーで取りこぼした書類も拾えるように)
  const dates: string[] = [];
  for (let i = 0; i <= 6; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    dates.push(d.toISOString().slice(0, 10));
  }

  // ipo_companiesの全銘柄を取得(名前ベースマッチング用)
  const { data: ipoList } = await supabase
    .from("ipo_companies")
    .select("id, name, edinet_doc_id, raw_prospectus");

// edinet_companiesの全銘柄も取得(既上場企業の安全チェック用)
const { data: edinetCompanyList } = await supabase
.from("edinet_companies")
.select("company_name, security_code");

  for (const date of dates) {
    const docs = await fetchEdinetDocuments(date);

    // 目論見書(ordinance_code=010, form_code=030000)のみ抽出
    const prospectuses = docs.filter((d: any) => isProspectus(d));

    for (const doc of prospectuses) {
      const edinetCode = doc.edinetCode;
      const docId = doc.docID;
      const companyName = doc.filerName;

      if (!edinetCode || !docId) continue;

      // ① まずedinet_companiesテーブルでEDINETコードを検索(既存ロジック)
      const { data: edinetCo } = await supabase
        .from("edinet_companies")
        .select("company_name, security_code")
        .eq("edinet_code", edinetCode)
        .single();

      let targetCompany: any = null;

      if (edinetCo) {
        // EDINETコードで見つかった場合 → ipo_companiesでdocIdを検索
        const { data: found } = await supabase
          .from("ipo_companies")
          .select("id, edinet_doc_id, raw_prospectus, ticker")
          .eq("edinet_doc_id", docId)
          .single();
        targetCompany = found;

        // 安全チェック: EDINETコードそのものが既に証券コードを持つ会社(=既上場企業)で、
        // かつipo_companiesに未登録なら、会社名の表記ゆれに関係なく新規IPOとして扱わない
        if (!targetCompany && edinetCo.security_code) {
          results.push(`⏭️ 既上場企業のため除外: ${companyName}（証券コード: ${edinetCo.security_code}）`);
          continue;
        }

        // 安全チェック2: docId完全一致で見つからなくても、会社名で既に登録済みなら
        // それは「別の書類が追加提出されただけ」なので新規登録せず、既存レコードとして扱う
        if (!targetCompany) {
          const matchedByName = (ipoList ?? []).find(ipo => isNameMatch(companyName, ipo.name));
          if (matchedByName) {
            if (!matchedByName.edinet_doc_id) {
              await supabase
                .from("ipo_companies")
                .update({ edinet_doc_id: docId })
                .eq("id", matchedByName.id);
              results.push(`📋 書類ID自動設定: ${companyName} → ${docId}`);
            } else {
              results.push(`スキップ（登録済み・別書類）: ${companyName}`);
            }
            targetCompany = matchedByName;
          }
        }
      } else {

        // ② EDINETコードで見つからなかった場合 → 会社名でipo_companiesを検索(新規追加)
        const matched = (ipoList ?? []).find(ipo => isNameMatch(companyName, ipo.name));
        if (matched) {
          // docIdが未設定 or 別のdocIdが入っている場合のみ更新
          if (!matched.edinet_doc_id || matched.edinet_doc_id !== docId) {
            await supabase
              .from("ipo_companies")
              .update({ edinet_doc_id: docId })
              .eq("id", matched.id);
            results.push(`📋 書類ID自動設定: ${companyName} → ${docId}`);
          }
          targetCompany = matched;
        }
      }

      // 証券コードが判明していれば、訂正書類を待たずどのタイミングの書類でも即座に反映する
      if (targetCompany && doc.secCode && !targetCompany.ticker) {
        await supabase.from("ipo_companies").update({ ticker: normalizeTicker(doc.secCode) }).eq("id", targetCompany.id);
        results.push(`🔢 証券コード自動反映: ${companyName} → ${normalizeTicker(doc.secCode)}`);
      }

      if (!targetCompany) {
        // 新規IPO候補として自動的にipo_companiesへ登録する
        // 安全チェック: 会社名で既上場企業マスタを照合し、
        // すでに証券コードを持つ会社なら新規IPOではないので登録しない
        const knownListed = (edinetCompanyList ?? []).find(
          (c: any) => c.security_code && isNameMatch(companyName, c.company_name)
        );
        if (knownListed) {
          results.push(`⏭️ 既上場企業のため除外: ${companyName}（証券コード: ${knownListed.security_code}）`);
          continue;
        }
        // 2026/12/27追加: 登録の直前に、いまの登録状況をもう一度確認する。
        // この実行の冒頭で取得した一覧は、その後に管理画面の「IPO情報自動取得」などで追加された銘柄を含まないため、
        // 同じ会社を二重に登録してしまうことがあった(ヒューマンアジャスト等)。会社名と証券コードの両方で照合する。
        {
          const { data: freshList } = await supabase.from("ipo_companies").select("id, name, ticker, edinet_doc_id, raw_prospectus");
          const already = (freshList ?? []).find((r: any) =>
            isNameMatch(companyName, r.name) || isSameTicker(doc.secCode, r.ticker)
          );
          if (already) {
            if (!already.edinet_doc_id) {
              await supabase.from("ipo_companies").update({ edinet_doc_id: docId }).eq("id", already.id);
              results.push(`📋 書類ID自動設定: ${companyName} → ${docId}`);
            } else {
              results.push(`スキップ（登録済み）: ${companyName}`);
            }
            ipoList?.push({ id: already.id, name: already.name, edinet_doc_id: already.edinet_doc_id ?? docId, raw_prospectus: already.raw_prospectus ?? null });
            continue;
          }
        }
        try {
          const claude = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
          const analysisMsg = await claude.messages.create({
            model: "claude-haiku-4-5-20251001",
            max_tokens: 512,
            messages: [{
              role: "user",
              content: `IPO企業「${companyName}」(EDINETコード: ${edinetCode}, EDINET提出書類ID: ${docId})の事業内容を、一般的な知識をもとに推定してください。JSON形式のみで回答してください（前後の説明文は不要）。\n\n{"sector":"業種名","biz_type":"事業内容の一言説明","ai_summary":"150文字程度の事業概要説明"}`
            }],
          });
          const rawAnalysis = (analysisMsg.content[0] as any).text;
          const jsonMatch = rawAnalysis.match(/\{[\s\S]*\}/);
          const analysisText = jsonMatch ? jsonMatch[0] : rawAnalysis.replace(/```json|```/g, "").trim();
          let analysis: any;
          try {
            analysis = JSON.parse(analysisText);
          } catch {
            analysis = { sector: "不明", biz_type: "不明", ai_summary: "自動検出のため詳細情報は後日更新されます" };
          }

          // 2026/9/22修正: 上場市場(exchange)を「グロース」固定で登録していたバグを修正。
          // EDINETの提出書類の時点では実際にどの市場(グロース/スタンダード/プライム、
          // まれに名証など)に上場するか確定していないため、決め打ちせず「未確認」で
          // 登録する(nullにすると既存のNOT NULL制約等で登録自体が失敗するリスクがあるため、
          // 文字列の目印にしている)。実際の上場市場は、上場承認時のお知らせ等で確認でき次第、
          // 管理画面またはSupabaseから正しい値に更新する運用とする。
          const { error: insertError } = await supabase
            .from("ipo_companies")
            .insert({
              name: companyName,
              // EDINETの証券コードは末尾に0が付いた5文字なので、4文字にそろえて保存する(2026/12/27修正)
              ticker: normalizeTicker(edinetCo?.security_code ?? doc.secCode),
              exchange: "未確認",
              sector: analysis.sector,
              biz_type: analysis.biz_type,
              ai_summary: analysis.ai_summary,
              edinet_doc_id: docId,
              status: "自動検出・要確認",
            });

            if (insertError) {
              results.push(`❌ 新規登録失敗: ${companyName} - ${insertError.message}`);
            } else {
              // 重複登録防止: 今登録した会社を、この実行内の一覧にも即座に反映する
              ipoList?.push({ id: "", name: companyName, edinet_doc_id: docId, raw_prospectus: null });
              results.push(`🆕 新規IPO候補として自動登録: ${companyName}（${docId}）`);
              // 2026/10/11追加: X速報の原稿を先に作り、メールにも「この原稿で投稿する」リンクを付ける
              // (自動投稿がオフ・失敗の場合でも、すぐ手動で投稿できる)
              const tweetText = `【新規上場承認】${companyName}\n\n${analysis.biz_type ?? ""}\n\n目論見書が提出されました。詳細を分析していきます。\n\n詳しくはプロフィールのリンクから👆\n\n#IPO #新規上場`;
              const tweetTextHtml = tweetText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
              await notifyAdmin(
                `🆕 新規IPO発見: ${companyName}`,
                `EDINETで新規上場候補を発見し、自動登録しました。\n\n` +
                `会社名: ${companyName}\n` +
                `EDINETコード: ${edinetCode}\n` +
                `書類ID: ${docId}\n` +
                `業種: ${analysis.sector}\n\n` +
                `管理画面から①〜⑥のステップを実行して分析を完成させてください。\n` +
                `https://finance-tower.com/ipo-jp/admin\n\n` +
                `▼ X速報の原稿(手動で投稿する場合)\n\n${tweetTextHtml}\n\n${await xShortPostLinkHtml(tweetText, { kind: "新規IPO発見", title: companyName })}`,
                "info"
              );

              // X速報投稿
              if (process.env.X_AUTOPOST_ENABLED === "true") {
                try {
                  const postResult = await postToX(tweetText.slice(0, 140));
                  if (postResult.success) {
                    results.push(`🐦 X投稿完了: ${companyName}`);
                  } else {
                    await notifyAdmin(
                      `⚠️ X投稿失敗: ${companyName}`,
                      `速報ツイートの投稿に失敗しました。\n\nエラー: ${postResult.error}\n\n▼ 投稿予定だった原稿\n\n${tweetTextHtml}\n\n${await xShortPostLinkHtml(tweetText, { kind: "新規IPO発見", title: companyName })}`,
                      "warn"
                    );
                  }
                } catch (e: any) {
                  await notifyAdmin(`⚠️ X投稿エラー: ${companyName}`, String(e), "warn");
                }
              }
            }
        } catch (e: any) {
          results.push(`❌ 新規登録エラー: ${companyName} - ${String(e)}`);
        }
        continue;
      }

      // すでにテキスト取得済みならスキップ
      if (targetCompany.raw_prospectus) {
        results.push(`スキップ（取得済み）: ${companyName}`);
        continue;
      }

      // 重いテキスト取得・分析はここでは行わず、管理画面から手動実行してもらう
      results.push(`📌 未処理あり（要手動でテキスト取得）: ${companyName}（${docId}）`);
    }
  }

// ③ 公募価格がまだ未確定の銘柄について、訂正届出書から価格を自動取得
const { data: pendingPriceList } = await supabase
.from("ipo_companies")
.select("id, name")
.is("ipo_price", null);

if (pendingPriceList && pendingPriceList.length > 0) {
for (const date of dates) {
  const docs = await fetchEdinetDocuments(date);
  const corrections = docs.filter((d: any) => isCorrectedProspectus(d));

  for (const doc of corrections) {
    const companyName = doc.filerName;
    const matched = pendingPriceList.find((c) => isNameMatch(companyName, c.name));
    if (!matched) continue;

    try {
      const priceRes = await fetch(`${SELF_URL}/api/admin/detect-ipo-price`, {
        method: "POST",
        // 2026/9/26: 管理用APIは認証必須になったため、内部呼び出し用の合言葉を付ける
        headers: { "Content-Type": "application/json", ...internalAuthHeaders() },
        body: JSON.stringify({ doc_id: doc.docID }),
      });
      const priceData = await priceRes.json();

      if (priceData.success && priceData.price) {
        const price = priceData.price;
        const securityCode = normalizeTicker(doc.secCode);
        await supabase
          .from("ipo_companies")
          .update({
            ipo_price: price,
            ...(securityCode ? { ticker: securityCode } : {}),
          })
          .eq("id", matched.id);
        if (securityCode) {
          results.push(`🔢 証券コード自動設定: ${matched.name} → ${securityCode}`);
        }

        // visualization_dataも自動更新
        const { data: companyData } = await supabase
          .from("ipo_companies")
          .select("structured_data, visualization_data")
          .eq("id", matched.id)
          .single();

        if (companyData) {
          const structured = companyData.structured_data;
          const vizData = companyData.visualization_data ?? {};
          const totalShares = structured?.ipo_details?.total_shares
            ? Number(String(structured.ipo_details.total_shares).replace(/[^0-9]/g, ""))
            : null;
            const marketCap = totalShares && price
            ? Math.round((totalShares * price) / 1000000)
            : null;
          const rawFundraising = structured?.ipo_details?.fundraising_amount ?? null;
          let fundraising = null;
          if (rawFundraising) {
            const str = String(rawFundraising);
            const hyakumanMatch = str.match(/([0-9,]+(?:\.[0-9]+)?)\s*百万円/);
            const okuMatch = str.match(/([0-9,]+(?:\.[0-9]+)?)\s*億円/);
            if (hyakumanMatch) {
              fundraising = Math.round(parseFloat(hyakumanMatch[1].replace(/,/g, "")));
            } else if (okuMatch) {
              fundraising = Math.round(parseFloat(okuMatch[1].replace(/,/g, "")) * 100);
            } else {
              const numMatch = str.match(/([0-9,]+)/);
              if (numMatch) fundraising = Math.round(parseFloat(numMatch[1].replace(/,/g, "")));
            }
          }
          await supabase
            .from("ipo_companies")
            .update({
              visualization_data: {
                ...vizData,
                valuation_table: {
                  ...(vizData?.valuation_table ?? {}),
                  available: true,
                  ipo_price: price,
                  market_cap: marketCap,
                  float_ratio: structured?.ipo_details?.float_ratio ?? null,
                  fundraising: fundraising,
                  title: "バリュエーション指標",
                },
              },
            })
            .eq("id", matched.id);
        }

        results.push(`💰 公募価格自動設定: ${matched.name} → ${price}円`);
      } else {
        results.push(`⚠️ 公募価格未検出: ${matched.name}（${priceData.message ?? "不明"}）`);
      }
    } catch {
      results.push(`❌ 公募価格取得通信エラー: ${matched.name}`);
    }
  }
}
}

  const errors = results.filter(r => r.startsWith("❌"));
  if (errors.length > 0) {
    await notifyAdmin(
      `EDINETスキャン エラーあり（${errors.length}件）`,
      `実行日時: ${new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}\n\n結果:\n${results.join("\n")}`,
      "warn"
    );
  }


  return NextResponse.json({ success: true, results, scanned_dates: dates });
}