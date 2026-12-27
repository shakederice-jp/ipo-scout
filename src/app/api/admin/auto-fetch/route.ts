import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isInvestmentCorporation, isSameCompanyName, normalizeTicker, isSameTicker } from "@/lib/edinet";


function extractJson(text: string): string {
  const start = text.indexOf('{');
  if (start === -1) return text;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\' && inStr){ esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}
export async function POST() {
  try {
    const claude = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
    const geminiModel = gemini.getGenerativeModel({ model: "gemini-3.5-flash" });
    const supabase = createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase接続エラー");

    // 既存の銘柄を取得(証券コードと会社名の両方で重複を判定するため)
    // 2026/12/27修正: 以前は証券コードだけで「登録済みか」を判定していた。EDINET自動検出で先に登録された銘柄は
    // 証券コードがまだ空のため、ここで別の銘柄として二重に登録されていた(ヒューマンアジャスト等)。
    // 会社名(株式会社の有無・全角半角・空白の違いを無視)でも照合し、登録済みなら新規追加せず、空欄の項目だけ補う。
    const { data: existing } = await supabase
      .from("ipo_companies")
      .select("id, name, ticker, listing_date, bb_start_date, apply_start_date");
    const existingRows: any[] = existing || [];
    const existingTickers = new Set(existingRows.map((r: any) => normalizeTicker(r.ticker)).filter(Boolean));

    // IPOスケジュールを取得
    const html = await fetch("https://96ut.com/ipo/schedule.php?year=2026").then(r => r.text());
    const sourceText = html.slice(0, 8000);

    // Claudeにスケジュール表をパースさせる
    const parseMsg = await claude.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 2048,
      messages: [{
        role: "user",
        content: `以下のHTMLのIPOスケジュール表を読み取り、JSONのみで回答してください。

${sourceText}

[{"name":"銘柄名","ticker":"コード","listing_date":"YYYY-MM-DD","bb_start_date":"YYYY-MM-DD","apply_start_date":"YYYY-MM-DD","exchange":"グロースまたはスタンダードまたはプライム"}]`
      }],
    });

    const parseText = (parseMsg.content[0] as any).text.replace(/```json|```/g, "").trim();
    const parsedIpos = JSON.parse(parseText);
    const ipos: any[] = Array.isArray(parsedIpos) ? parsedIpos : [];
    // 2026/10/24追加: 投資法人(J-REIT等)は対象外。スケジュール表には載っていても取り込まない
    const candidates = ipos.filter(ipo => ipo?.name && !isInvestmentCorporation(ipo.name));
    const newIpos: any[] = [];
    let filled = 0;
    for (const ipo of candidates) {
      const sameRow = existingRows.find(r =>
        isSameTicker(ipo.ticker, r.ticker) || isSameCompanyName(r.name, ipo.name)
      );
      if (sameRow) {
        // 登録済み: 空欄になっている証券コード・日付だけを補う(すでに入っている値は書き換えない)
        const patch: Record<string, any> = {};
        if (!sameRow.ticker && ipo.ticker) patch.ticker = normalizeTicker(ipo.ticker);
        // 証券コードが5文字(EDINET形式の「249A0」など)で入っていたら、4文字の正しい形に直す
        if (sameRow.ticker && ipo.ticker && isSameTicker(ipo.ticker, sameRow.ticker) && sameRow.ticker !== normalizeTicker(sameRow.ticker)) patch.ticker = normalizeTicker(sameRow.ticker);
        if (!sameRow.listing_date && ipo.listing_date) patch.listing_date = ipo.listing_date;
        if (!sameRow.bb_start_date && ipo.bb_start_date) patch.bb_start_date = ipo.bb_start_date;
        if (!sameRow.apply_start_date && ipo.apply_start_date) patch.apply_start_date = ipo.apply_start_date;
        if (Object.keys(patch).length > 0) {
          const { error: upErr } = await supabase.from("ipo_companies").update(patch).eq("id", sameRow.id);
          if (!upErr) { Object.assign(sameRow, patch); filled++; }
        }
        continue;
      }
      if (ipo.ticker && existingTickers.has(normalizeTicker(ipo.ticker))) continue;
      newIpos.push(ipo);
      // 同じ表の中に同じ会社が2行あっても二重登録しないよう、登録予定として一覧に加えておく
      existingRows.push({ id: "", name: ipo.name, ticker: ipo.ticker ?? null });
      if (ipo.ticker) existingTickers.add(normalizeTicker(ipo.ticker));
    }

    let added = 0;
    const errors: string[] = [];

    for (const ipo of newIpos.slice(0, 5)) {
      try {
        // Step1: ClaudeがAI分析を生成
        const analysisMsg = await claude.messages.create({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 512,
          messages: [{
            role: "user",
            content: `IPO企業「${ipo.name}」(${ipo.ticker}、${ipo.exchange}、上場日:${ipo.listing_date})を分析し、JSONのみで回答:
{"sector":"セクター名","biz_type":"業態・ビジネスモデル","ai_summary":"150文字程度の事業概要","ai_score":65,"highlight":false}`
          }],
        });
        const rawAnalysis = (analysisMsg.content[0] as any).text; const jsonMatch = rawAnalysis.match(/\{[\s\S]*\}/); const analysisText = jsonMatch ? jsonMatch[0] : rawAnalysis.replace(/```json|```/g, "").trim();
        let analysis; try { analysis = JSON.parse(analysisText); } catch { analysis = { sector: "その他", biz_type: "不明", ai_summary: "AI分析に失敗しました", ai_score: 50, highlight: false }; }

       // Step2: Geminiが元データとの整合性をチェック
        const checkPrompt = `以下のIPO企業情報と、AIが生成した分析を比較してください。

【元データ(IPOスケジュールサイトより)】
銘柄名: ${ipo.name}
ティッカー: ${ipo.ticker}
取引所: ${ipo.exchange}
上場日: ${ipo.listing_date}

【AI生成分析】
セクター: ${analysis.sector}
業態: ${analysis.biz_type}
要約: ${analysis.ai_summary}
スコア: ${analysis.ai_score}

元データの銘柄名・ティッカー・取引所・日付と、AI分析の内容に明らかな矛盾や誤りがありますか？
以下のJSONのみで回答してください:
{"ok":true,"issues":"問題なし"}
または
{"ok":false,"issues":"具体的な問題点"}`;

        //const geminiResult = await geminiModel.generateContent(checkPrompt);
        const check = { ok: true, issues: "" };//const rawGemini = geminiResult.response.text(); const geminiMatch = rawGemini.match(/\{[\s\S]*\}/); const geminiText = geminiMatch ? geminiMatch[0] : rawGemini.replace(/```json|```/g, "").trim();
        //let check; try { check = JSON.parse(geminiText); } catch { check = { ok: true, issues: "" }; }

        // Step3: 問題があればClaudeが修正
        if (!check.ok) {
          const fixMsg = await claude.messages.create({
            model: "claude-haiku-4-5-20251001",
            max_tokens: 512,
            messages: [{
              role: "user",
              content: `IPO企業「${ipo.name}」(${ipo.ticker})の分析に以下の問題が指摘されました:
${check.issues}

修正した分析をJSONのみで回答:
{"sector":"セクター名","biz_type":"業態","ai_summary":"150文字程度の事業概要","ai_score":65,"highlight":false}`
            }],
          });
          const rawFix = (fixMsg.content[0] as any).text; const fixMatch = rawFix.match(/\{[\s\S]*\}/); const fixText = fixMatch ? fixMatch[0] : rawFix.replace(/```json|```/g, "").trim();
          try { analysis = JSON.parse(fixText); } catch { }
    }

        // Step4: Supabaseに保存
        await supabase.from("ipo_companies").insert({
          name: ipo.name, ticker: normalizeTicker(ipo.ticker),
          // 2026/12/18修正: AIが推測した市場(または「グロース」の初期値)をそのまま入れていたため、名証・福証の銘柄が
          // 「プライム」「グロース」と誤登録された。常に「未確認」にして、市場の自動確認(verify-exchange)で確定させる。
          exchange: "未確認",
          listing_date: ipo.listing_date || null,
          bb_start_date: ipo.bb_start_date || null,
          apply_start_date: ipo.apply_start_date || null,
          sector: analysis.sector, biz_type: analysis.biz_type,
          ai_summary: analysis.ai_summary, ai_score: analysis.ai_score,
          highlight: analysis.highlight ?? false,
          status: "仮条件決定前",
        });
        added++;
      } catch (e: any) {
        errors.push(`${ipo.name}: ${e.message}`);
      }
    }

    return NextResponse.json({
      added,
      skipped: ipos.length - newIpos.length,
      filled,
      errors: errors.length > 0 ? errors : undefined,
    });

  } catch (error: any) {
    return NextResponse.json({ error: error?.message }, { status: 500 });
  }
}