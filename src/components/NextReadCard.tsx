// 2026/12/27新設(サイト分析の改善): 個別銘柄の分析ページの末尾に置く「次に読む」の案内。
// アクセス解析で、分析ページが1ページだけ見られて帰られている(1人あたり約1.2ページ)ことが
// 分かったため、読み終えた人が次に進む先を、行き先の説明つきで見せる。
// 前後の銘柄ボタンの下に置く。サーバー・ブラウザのどちらでも描画できる(状態を持たない)。
type Co = { id: string; ticker?: string | null; name?: string | null; listing_date?: string | null };

function jstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function md(d?: string | null) {
  if (!d) return "";
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(d);
  return m ? `${Number(m[1])}/${Number(m[2])}` : "";
}

export default function NextReadCard({
  current, allCompanies, level, loggedIn,
}: {
  current: { id: string; ticker?: string | null };
  allCompanies?: Co[];
  level: "expert" | "beginner";
  loggedIn: boolean;
}) {
  const today = jstToday();
  const upcoming = (allCompanies ?? [])
    .filter((c) => c.id !== current.id && c.listing_date && c.listing_date >= today)
    .sort((a, b) => String(a.listing_date).localeCompare(String(b.listing_date)))
    .slice(0, 3);
  const key = current.ticker || current.id;
  const links = [
    { href: "/ipo-jp/schedule", label: "📋 上場スケジュール一覧表", note: "これから上場する銘柄を、日程つきでまとめて確認できます。" },
    { href: "/ipo-jp/results", label: "📊 初値の結果一覧", note: "公募価格と初値の差を、過去の銘柄で確かめられます。" },
    { href: "/ipo-jp/lockup", label: "🔓 ロックアップ解除予定", note: "株が売られやすくなる時期を、事前に確認できます。" },
    level === "expert"
      ? { href: `/ipo-jp/analysis/${key}/beginner`, label: "🌱 この銘柄の初心者向け分析", note: "専門用語をやさしく言い換えた版です。" }
      : { href: `/ipo-jp/analysis/${key}`, label: "📈 この銘柄の上級者向け分析", note: "財務の数字まで踏み込んだ版です。" },
  ];
  return (
    <section aria-label="次に読む" style={{ backgroundColor: "white", border: "1px solid #b3e8ea", borderRadius: 14, padding: "16px 16px 14px" }}>
      <h2 style={{ fontSize: 15, fontWeight: 900, color: "#082b2e", margin: "0 0 4px" }}>次に読む</h2>
      <p style={{ fontSize: 12, color: "#2a7a7e", lineHeight: 1.7, margin: "0 0 10px" }}>このレポートを読み終えたら、次はこちらをご覧ください。</p>
      {upcoming.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 900, color: "#64748b", marginBottom: 6 }}>もうすぐ上場する銘柄</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {upcoming.map((c) => (
              <a key={c.id} href={`/ipo-jp/analysis/${c.ticker || c.id}`}
                style={{ fontSize: 12, fontWeight: 700, color: "#0d4f52", textDecoration: "none", padding: "8px 12px", borderRadius: 8, border: "1.5px solid #66c3c6", backgroundColor: "#f4fbfc" }}>
                {c.name}{md(c.listing_date) ? `（${md(c.listing_date)}上場）` : ""} →
              </a>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: "grid", gap: 8 }}>
        {links.map((l) => (
          <a key={l.href} href={l.href}
            style={{ display: "block", textDecoration: "none", padding: "10px 12px", borderRadius: 10, border: "1px solid #b3e8ea", backgroundColor: "#f4fbfc" }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: "#0d4f52" }}>{l.label} →</div>
            <div style={{ fontSize: 11, color: "#475569", lineHeight: 1.6, marginTop: 2 }}>{l.note}</div>
          </a>
        ))}
      </div>
      {!loggedIn && (
        <a href="/ipo-jp/auth"
          style={{ display: "block", marginTop: 12, textDecoration: "none", textAlign: "center", padding: "11px 12px", borderRadius: 10, backgroundColor: "#0d4f52", color: "white", fontSize: 13, fontWeight: 900 }}>
          無料会員登録で、お気に入り登録と100万円シミュレーションを使う →
        </a>
      )}
    </section>
  );
}
