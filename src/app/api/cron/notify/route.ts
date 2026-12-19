import { NOT_CANCELLED_FILTER } from "@/lib/listing-cancel";
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { notifyAdmin } from '@/lib/notify-admin';
import { buildBlurbs } from '@/lib/email-blurb';
import { postToX } from '@/lib/post-to-x';
import { xShortPostLinkHtml } from '@/lib/x-short-link';
import { SHOWCASE_MODE } from "@/lib/showcase";

export const maxDuration = 60;

const getSupabase = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const resend = new Resend(process.env.RESEND_API_KEY);

const SITE_URL = 'https://finance-tower.com/ipo-jp';

const gradeColor: Record<string, string> = {
  A: '#15803d', B: '#0369a1', C: '#d97706', D: '#dc2626', E: '#7c3aed'
};
const gradeBg: Record<string, string> = {
  A: '#dcfce7', B: '#dbeafe', C: '#fef3c7', D: '#fee2e2', E: '#ede9fe'
};
const gradeLabel: Record<string, string> = {
  A: '強気', B: 'やや強気', C: '中立', D: 'やや弱気', E: '弱気'
};

function gradeTag(grade: string | null | undefined): string {
  const g = grade ?? 'C';
  const color = gradeColor[g] ?? '#64748b';
  const bg = gradeBg[g] ?? '#f1f5f9';
  const label = gradeLabel[g] ?? '中立';
  return `<span style="display:inline-block;padding:2px 10px;border-radius:20px;background:${bg};color:${color};font-weight:800;font-size:13px;border:1px solid ${color}">評価 ${g}（${label}）</span>`;
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization');
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = getSupabase();
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const dow = today.getDay();
  const daysUntilMonday = dow === 0 ? 1 : 8 - dow;
  const nextMonday = new Date(today);
  nextMonday.setDate(today.getDate() + daysUntilMonday);
  const nextSunday = new Date(nextMonday);
  nextSunday.setDate(nextMonday.getDate() + 6);

  const fromDate = nextMonday.toISOString().slice(0, 10);
  const toDate   = nextSunday.toISOString().slice(0, 10);

  const selectFields = 'id,name,ticker,bb_start_date,apply_start_date,listing_date,lockup_90_date,lockup_180_date,ai_summary,analysis_summary,structured_data';

  // 2026/9/12追記: 設定画面には「🔓ロックアップ90日解除」「🔓ロックアップ180日解除」の
  // トグルがあるが、このcronでは元々listing/BB/applyの3種類しか処理しておらず、
  // ユーザーがONにしても実際には何も送られない不整合があった。lockup_90_date/
  // lockup_180_dateも同じ翌週(月〜日)の範囲で取得し、対応するsectionを追加する。
  const [{ data: bbList }, { data: applyList }, { data: listingList }, { data: lockup90List }, { data: lockup180List }] = await Promise.all([
    supabase.from('ipo_companies').select(selectFields).gte('bb_start_date', fromDate).lte('bb_start_date', toDate).or(NOT_CANCELLED_FILTER),
    supabase.from('ipo_companies').select(selectFields).gte('apply_start_date', fromDate).lte('apply_start_date', toDate).or(NOT_CANCELLED_FILTER),
    supabase.from('ipo_companies').select(selectFields).gte('listing_date', fromDate).lte('listing_date', toDate).or(NOT_CANCELLED_FILTER),
    supabase.from('ipo_companies').select(selectFields).gte('lockup_90_date', fromDate).lte('lockup_90_date', toDate).or(NOT_CANCELLED_FILTER),
    supabase.from('ipo_companies').select(selectFields).gte('lockup_180_date', fromDate).lte('lockup_180_date', toDate).or(NOT_CANCELLED_FILTER),
  ]);

  const hasAny = (bbList?.length ?? 0) + (applyList?.length ?? 0) + (listingList?.length ?? 0) + (lockup90List?.length ?? 0) + (lockup180List?.length ?? 0) > 0;
  if (!hasAny) {
    return NextResponse.json({ message: '翌週の通知対象なし', sent: 0 });
  }

  const formatDate = (d: string) => {
    const dt = new Date(d);
    const dow = ["日","月","火","水","木","金","土"][dt.getDay()];
    return `${dt.getMonth()+1}/${dt.getDate()}（${dow}）`;
  };

  // 注目銘柄を選出（グレード優先: A>B>C>D>E）
  const gradeOrder: Record<string, number> = { A: 5, B: 4, C: 3, D: 2, E: 1 };
  const allCompanies = [...(listingList ?? []), ...(bbList ?? []), ...(applyList ?? [])];
  const featured = allCompanies.reduce((best: any, c: any) => {
    const cGrade = gradeOrder[c.analysis_summary?.grade ?? 'C'] ?? 3;
    const bGrade = gradeOrder[best?.analysis_summary?.grade ?? 'C'] ?? 3;
    return cGrade > bGrade ? c : best;
  }, allCompanies[0]);

  // X（旧Twitter）への自動投稿
  const xLines: string[] = [];
  if (listingList?.length) listingList.forEach((c: any) => xLines.push(`▶ ${formatDate(c.listing_date)} ${c.name} 上場`));
  if (bbList?.length) bbList.forEach((c: any) => xLines.push(`▶ ${formatDate(c.bb_start_date)} ${c.name} BB開始`));
  if (applyList?.length) applyList.forEach((c: any) => xLines.push(`▶ ${formatDate(c.apply_start_date)} ${c.name} 申込開始`));

  if (xLines.length > 0) {
    const xText = `📊【翌週のIPOスケジュール】\n${xLines.slice(0, 6).join("\n")}\n\n詳細はプロフィールのリンクから👇\n\n#IPO #新規上場 #IPO投資`;
    const xResult = await postToX(xText);
    if (!xResult.success) {
      // 2026/10/11追加: 失敗しても手動で投稿できるよう、投稿予定だった原稿と「この原稿で投稿する」リンクを添える
      await notifyAdmin(
        "X自動投稿失敗",
        `エラー: ${xResult.error}\n\n▼ 投稿予定だった原稿\n\n${xText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}\n\n${await xShortPostLinkHtml(xText, { kind: "週次ツイート", title: "翌週のIPOスケジュール" })}`,
        "warn"
      );
    }
  }

  // 通知設定を取得
  // 2026/9/12追記: company_idで絞り込んでいなかったため、マイページの全体設定
  // (company_id: null)に加えて、各分析ページの「今すぐ通知設定」ボタンで保存される
  // 銘柄ごとの設定(company_id: 特定の銘柄)も同時にヒットし、両方設定しているユーザーには
  // この週次ダイジェストメールが重複して複数回送信されてしまう不具合があった。
  // この週次ダイジェストは元々マイページの全体設定のみを対象にする設計のため、
  // daily-reminder(前日通知)と同様に company_id is null で絞り込む。
  const { data: settings } = await supabase
    .from('notification_settings')
    .select('user_id, notify_bb, notify_apply, notify_listing, notify_lockup_90, notify_lockup_180, method_email')
    .is('company_id', null)
    .eq('method_email', true);

  if (!settings || settings.length === 0) {
    return NextResponse.json({ message: '通知ユーザーなし', sent: 0 });
  }

  const { data: { users } } = await supabase.auth.admin.listUsers();
  const emailMap: Record<string, string> = {};
  users.forEach((u: any) => { if (u.email) emailMap[u.id] = u.email; });

  let sentCount = 0;

  // 2026/10/18追加: 銘柄カードの紹介文を、ai_summary(120字以内)から300〜500字のメール用紹介文に変更。
  // 同じ銘柄は全ユーザー共通なので、ユーザーのループの前に1回だけ作る(src/lib/email-blurb.ts)。
  const blurbs = await buildBlurbs([
    ...(listingList ?? []), ...(bbList ?? []), ...(applyList ?? []), ...(lockup90List ?? []), ...(lockup180List ?? []),
  ]);
  const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  for (const setting of settings) {
    const email = emailMap[setting.user_id];
    if (!email) continue;

    // 銘柄カードを生成する関数
    const buildCard = (c: any, eventLabel: string, eventColor: string, dateStr: string) => {
      const grade = c.analysis_summary?.grade ?? null;
      const ultraGrade = c.analysis_summary?.ultra_short_grade ?? null;
      const shortGrade = c.analysis_summary?.short_grade ?? null;
      const longGrade = c.analysis_summary?.long_grade ?? null;
      const blurb = blurbs.get(c.id) ?? null;
      const aiSummary = c.ai_summary ?? null;
      const offerPrice = c.structured_data?.ipo_details?.offer_price 
  ? `¥${Number(c.structured_data.ipo_details.offer_price).toLocaleString()}` 
  : null;
      const ticker = c.ticker ?? null;
      const analysisUrl = ticker ? `${SITE_URL}/analysis/${ticker}` : SITE_URL;

      return `
        <div style="background:white;border:1px solid #b3e8ea;border-radius:12px;padding:20px;margin-bottom:16px">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px">
            <div>
              <span style="font-size:16px;font-weight:800;color:#082b2e">${c.name}</span>
              ${ticker ? `<span style="font-size:12px;color:#64748b;margin-left:8px">${ticker}</span>` : ''}
            </div>
            <span style="background:${eventColor}15;color:${eventColor};font-weight:700;font-size:12px;padding:3px 10px;border-radius:20px;border:1px solid ${eventColor};white-space:nowrap">${eventLabel}</span>
          </div>
          <div style="font-size:13px;color:#475569;margin-bottom:12px">
            📅 <strong>${dateStr}</strong>
            ${offerPrice ? `　💴 公募価格 <strong>${offerPrice}</strong>` : ''}
          </div>
          ${grade ? `
          <div style="margin-bottom:12px">
            ${gradeTag(grade)}
            ${ultraGrade ? `<span style="font-size:11px;color:#64748b;margin-left:8px">超短期:${ultraGrade} / 短期:${shortGrade ?? '-'} / 長期:${longGrade ?? '-'}</span>` : ''}
          <span style="display:block;margin-top:4px;font-size:10px;color:#94a3b8">※独自AIナインクロスによる評価</span>
          </div>` : ''}
          ${blurb
            ? `<div style="font-size:13px;color:#334155;background:#f8fafc;padding:12px;border-radius:8px;margin:0 0 12px;border-left:3px solid #66c3c6;line-height:1.8;white-space:pre-line">${escapeHtml(blurb)}</div>`
            : aiSummary ? `<p style="font-size:13px;color:#334155;background:#f8fafc;padding:12px;border-radius:8px;margin:0 0 12px;border-left:3px solid #66c3c6;line-height:1.6">${aiSummary}</p>` : ''}
          ${ticker ? `<a href="${analysisUrl}" style="display:inline-block;padding:8px 18px;background:#0d4f52;color:white;text-decoration:none;border-radius:8px;font-size:12px;font-weight:700">詳細レポートを見る →</a>
          <div style="margin-top:6px;font-size:11px;color:#94a3b8;word-break:break-all">${analysisUrl}</div>` : ''}
        </div>
      `;
    };

    const sections: string[] = [];

    if (setting.notify_listing && listingList?.length) {
      sections.push(`<h3 style="color:#15803d;font-size:14px;margin:20px 0 8px">🟢 上場銘柄</h3>`);
      listingList.forEach((c: any) => sections.push(buildCard(c, '上場日', '#15803d', formatDate(c.listing_date))));
    }
    if (setting.notify_bb && bbList?.length) {
      sections.push(`<h3 style="color:#0369a1;font-size:14px;margin:20px 0 8px">🔵 BB開始銘柄</h3>`);
      bbList.forEach((c: any) => sections.push(buildCard(c, 'BB開始', '#0369a1', formatDate(c.bb_start_date))));
    }
    if (setting.notify_apply && applyList?.length) {
      sections.push(`<h3 style="color:#d97706;font-size:14px;margin:20px 0 8px">🟡 申込開始銘柄</h3>`);
      applyList.forEach((c: any) => sections.push(buildCard(c, '申込開始', '#d97706', formatDate(c.apply_start_date))));
    }
    if (setting.notify_lockup_90 && lockup90List?.length) {
      sections.push(`<h3 style="color:#7c3aed;font-size:14px;margin:20px 0 8px">🔓 ロックアップ90日解除銘柄</h3>`);
      lockup90List.forEach((c: any) => sections.push(buildCard(c, 'ロックアップ解除(90日)', '#7c3aed', formatDate(c.lockup_90_date))));
    }
    if (setting.notify_lockup_180 && lockup180List?.length) {
      sections.push(`<h3 style="color:#7c3aed;font-size:14px;margin:20px 0 8px">🔓 ロックアップ180日解除銘柄</h3>`);
      lockup180List.forEach((c: any) => sections.push(buildCard(c, 'ロックアップ解除(180日)', '#7c3aed', formatDate(c.lockup_180_date))));
    }

    if (sections.length === 0) continue;

    // 注目銘柄バナー
    const featuredGrade = featured?.analysis_summary?.grade ?? null;
    const featuredBanner = featured ? `
      <div style="background:linear-gradient(135deg,#0d4f52,#2a7a7e);border-radius:12px;padding:16px 20px;margin-bottom:20px">
        <p style="color:#a0d4d6;font-size:11px;margin:0 0 4px;font-weight:700">✨ 今週の注目銘柄</p>
        <p style="color:white;font-size:16px;font-weight:800;margin:0 0 6px">${featured.name}${featured.ticker ? ` (${featured.ticker})` : ''}</p>
        ${featuredGrade ? `<span style="background:white;color:#0d4f52;font-size:12px;font-weight:800;padding:2px 10px;border-radius:20px">総合評価 ${featuredGrade}（${gradeLabel[featuredGrade] ?? ''}）</span>` : ''}
        ${featuredGrade ? `<span style="display:block;margin-top:4px;font-size:10px;color:rgba(255,255,255,0.8)">※独自AIナインクロスによる評価</span>` : ''}
      </div>
    ` : '';

    try {
      const { data, error } = await resend.emails.send({
        from: 'IPO分析レポート <noreply@finance-tower.com>',
        to: email,
        subject: `【IPO週次通知】翌週（${fromDate}〜${toDate}）のIPOイベント`,
        html: `
          <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f4fbfc">
            <div style="background:#0d4f52;padding:16px 24px;border-radius:12px 12px 0 0">
              <h2 style="color:white;margin:0;font-size:16px">📊 IPO企業情報AI分析レポート</h2>
              <p style="color:#a0d4d6;margin:4px 0 0;font-size:12px">担当：大手町調査室九課</p>
            </div>
            <div style="background:#f4fbfc;padding:20px 24px">
              <p style="color:#082b2e;font-size:14px;margin:0 0 16px">
                翌週（<strong>${fromDate}〜${toDate}</strong>）のIPOイベントをお知らせします。
              </p>
              ${featuredBanner}
              ${sections.join('')}
              <div style="text-align:center;margin-top:24px">
                <a href="${SITE_URL}" style="display:inline-block;padding:14px 32px;background:#66c3c6;color:white;text-decoration:none;border-radius:8px;font-weight:800;font-size:14px">
                  全銘柄の分析レポートを見る →
                </a>
              </div>
              <!-- 2026/9/14追加(追記⑫-①、友達紹介プログラムの露出強化): 既に通知設定をONにしている
                   エンゲージメントの高いユーザー宛のメールに、紹介プログラムの案内を追加。
                   個人ごとの紹介コードをこのメール内に出すには対象ユーザーの絞り込みロジックの
                   変更が必要になり影響範囲が大きいため、まずはマイページへの導線のみのシンプルな
                   案内にとどめた(招待URL自体はマイページ側で確認できる)。 -->
              ${SHOWCASE_MODE ? "" : `
              <div style="margin-top:16px;padding:14px 16px;background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;text-align:center">
                <p style="margin:0 0 8px;font-size:12px;color:#92400e;font-weight:700">🎁 友達を紹介すると、あなたも友達も有料分析が2ヶ月間読み放題</p>
                <a href="${SITE_URL}/mypage" style="font-size:12px;color:#0d4f52;font-weight:700;text-decoration:underline">マイページで招待URLを確認する →</a>
              </div>
              `}
              <p style="margin-top:24px;font-size:11px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:12px">
                このメールは毎週金曜日18時に通知設定を有効にしているユーザーへ送信されます。<br/>
                © 大手町調査室九課
              </p>
            </div>
          </div>
        `,
      });

      if (error) {
        console.error(`Resend APIエラー: ${email}`, error);
        await notifyAdmin(
          `週次通知メール送信失敗（Resend APIエラー）`,
          `送信先: ${email}\nエラー: ${JSON.stringify(error)}`,
          'error'
        );
        continue;
      }

      await supabase.from('notification_logs').insert({
        user_id: setting.user_id,
        sent_at: new Date().toISOString(),
        method: 'email',
      });

      sentCount++;
    } catch (e) {
      console.error(`メール送信失敗: ${email}`, e);
      await notifyAdmin(
        `週次通知メール送信失敗`,
        `送信先: ${email}\nエラー: ${String(e)}`,
        'error'
      );
    }
  }

  return NextResponse.json({ success: true, sent: sentCount, range: `${fromDate}〜${toDate}` });
}