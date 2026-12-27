"use client";

import { useState, useEffect, useRef } from "react";
import { useApp } from "@/contexts/AppContext";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import WeeklyCalendarView from "@/components/WeeklyCalendarView";
import { SHOWCASE_MODE } from "@/lib/showcase";

type Company = {
  id: string;
  name: string;
  ticker?: string | null;
  sector?: string | null;
  exchange?: string | null;
  listing_date: string;
  listing_date_confirmed?: boolean | null;
  ai_summary?: string | null;
  is_free?: boolean;
  bb_start_date?: string | null;     // 2026/10/24追加(束C): 週間表示で使う
  apply_start_date?: string | null;   // 同上
  lockup_90_date?: string | null;
  lockup_180_date?: string | null;
  initial_price?: number | null;
  price_change_rate?: number | null;
  ipo_price?: number | null;
  latest_price?: number | null;
  listing_shares?: number | null; // 上場時の発行済株式数(上場前+公募)。/api/companies で計算
  status?: string | null;          // 2026/12/12追加: 「上場中止」のとき、カードをグレー表示にする
  cancel_info?: { reason?: string; announced?: string } | null;
};

// 2026/9/29追加: 銘柄カードの時価総額表示。
// ・上場前(または上場後でも株価データがまだ無い間): 公募価格 × 上場時の発行済株式数
// ・上場後: 直近の株価 × 上場時の発行済株式数(オーバーアロットメントの第三者割当や株式分割など
//   上場後の株数の変化は反映しない概算)
// 公募価格が未定、または株数が目論見書との照合で確認できていない銘柄は表示しない。
function marketCapInfo(company: Company, listed: boolean, lang: string): { text: string; basis: string } | null {
  const shares = company.listing_shares;
  if (!shares || !company.ipo_price) return null;
  const useLatest = listed && !!company.latest_price;
  const price = useLatest ? company.latest_price! : company.ipo_price;
  const oku = (price * shares) / 1e8;
  if (!Number.isFinite(oku) || oku <= 0) return null;
  if (lang === "ja") {
    const text = oku >= 100 ? `約${Math.round(oku).toLocaleString()}億円` : `約${(Math.round(oku * 10) / 10).toFixed(1)}億円`;
    return { text, basis: useLatest ? "（直近株価ベース）" : "（公募価格ベース）" };
  }
  const bn = oku / 10; // 1億円 = ¥0.1B
  const text = bn >= 1 ? `approx. ¥${(Math.round(bn * 10) / 10).toFixed(1)}B` : `approx. ¥${Math.round(oku * 100).toLocaleString()}M`;
  return { text, basis: useLatest ? " (at latest price)" : " (at IPO price)" };
}

type CalendarNote = {
  id?: string;
  note_date: string;
  memo: string | null;
  pnl: number | null;
};

type EconomicEvent = {
  id: string;
  event_date: string;
  event_type: string;
  label: string | null;
};

const EVENT_STYLE: Record<string, { emoji: string; color: string; bg: string }> = {
  FOMC: { emoji: "🇺🇸", color: "#b91c1c", bg: "#fef2f2" },
  日銀:  { emoji: "🇯🇵", color: "#c2410c", bg: "#fff7ed" },
  米雇用統計: { emoji: "🇺🇸", color: "#1d4ed8", bg: "#eff6ff" },
  CPI:  { emoji: "📈", color: "#15803d", bg: "#f0fdf4" },
};

const CIRCLE   = ["①","②","③","④","⑤","⑥","⑦","⑧","⑨","⑩","⑪","⑫","⑬","⑭","⑮","⑯","⑰","⑱","⑲","⑳"];
const WEEKDAYS = ["日","月","火","水","木","金","土"];
// 2026/12/12追加: 上場承認が取り消された銘柄(status=「上場中止」)。一覧には残してグレー表示にし、カウントダウン・ロックアップ解除などの対象から外す。
const isCancelled = (c: { status?: string | null }) => c.status === "上場中止";

const C = {
  bg:     "#f0fafa",
  nav:    "#0e5c6b",
  teal:   "#66c3c6",
  tealLt: "#e0f7f8",
  text:   "#1a3a3a",
  muted:  "#6b8e8e",
  border: "#b3e8ea",
  white:  "#ffffff",
};

// 2026/10/7追加(GEO対応): トップページ(src/app/page.tsx)がサーバー側で先に取得した
// 銘柄一覧を受け取る。渡されていれば、ブラウザでの再取得が終わる前から実データを表示できる
// (= 最初のHTMLにすでに実データが入っている状態になり、JavaScriptを実行しないAIの
// 検索・引用ボットにも中身が見えるようになる)。
type CalendarClientProps = { initialCompanies?: Company[] };

export default function CalendarClient({ initialCompanies = [] }: CalendarClientProps) {
  const today = new Date();
  const { lang, level } = useApp();
  const [year,  setYear]  = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [companies, setCompanies] = useState<Company[]>(initialCompanies);
  const [loading, setLoading] = useState(initialCompanies.length === 0);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const itemRefs = useRef<{ [id: string]: HTMLDivElement | null }>({});

  // メモ・損益
  const [notes, setNotes]           = useState<Record<string, CalendarNote>>({});
  const [events, setEvents]         = useState<EconomicEvent[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [memoInput, setMemoInput]   = useState("");
  const [pnlInput,  setPnlInput]    = useState("");
  const [saving, setSaving]         = useState(false);
  const [modalOpen, setModalOpen]   = useState(false);
  // 2026/10/24追加(束C・⑥): 「月 / 週」の表示切替。月間の日付を押すと、その日を含む週の表示に切り替わる。
  const [viewMode, setViewMode] = useState<"month" | "week">("month");
  const [weekAnchor, setWeekAnchor] = useState<string | null>(null);

  useEffect(() => {
    fetch("/ipo-jp/api/companies")
      .then(r => r.json())
      .then(data => { setCompanies(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  // 月が変わるたびにメモ・経済指標を取得
  useEffect(() => {
    const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;

    fetch(`/ipo-jp/api/calendar-notes?month=${monthKey}`)
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) {
          const map: Record<string, CalendarNote> = {};
          data.forEach((n: CalendarNote) => { map[n.note_date] = n; });
          setNotes(prev => ({ ...prev, ...map }));
        }
      })
      .catch(() => {});

    fetch(`/ipo-jp/api/economic-events?month=${monthKey}`)
      .then(r => r.json())
      .then(data => { if (Array.isArray(data)) setEvents(data); })
      .catch(() => {});
  }, [year, month]);

  // 週間表示から呼ばれる: 指定された月のメモを読み込み、すでにあるメモに足す
  const loadNotesForMonths = (months: string[]) => {
    months.forEach(m => {
      fetch(`/ipo-jp/api/calendar-notes?month=${m}`)
        .then(r => r.json())
        .then(data => {
          if (Array.isArray(data)) {
            const map: Record<string, CalendarNote> = {};
            data.forEach((n: CalendarNote) => { map[n.note_date] = n; });
            setNotes(prev => ({ ...prev, ...map }));
          }
        })
        .catch(() => {});
    });
  };
  // 日付を押したら、その日を含む週の表示に切り替える(下の一覧も同じ月に合わせる)
  const openWeekFor = (dateStr: string) => {
    setWeekAnchor(dateStr);
    setYear(parseInt(dateStr.slice(0, 4)));
    setMonth(parseInt(dateStr.slice(5, 7)) - 1);
    setViewMode("week");
  };

  const toDateStr = (d: number) =>
    `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  const openModal = (dateStr: string) => {
    setSelectedDate(dateStr);
    const existing = notes[dateStr];
    setMemoInput(existing?.memo ?? "");
    setPnlInput(existing?.pnl != null ? String(existing.pnl) : "");
    setModalOpen(true);
  };
  const closeModal = () => { setModalOpen(false); setSelectedDate(null); };

  const handleSave = async () => {
    if (!selectedDate) return;
    setSaving(true);
    try {
      const res = await fetch("/ipo-jp/api/calendar-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_date: selectedDate,
          memo: memoInput || null,
          pnl: pnlInput !== "" ? parseInt(pnlInput) : null,
        }),
      });
      const data = await res.json();
      if (data.error) {
        alert(data.error);
      } else {
        if (!memoInput && pnlInput === "") {
          const n = { ...notes }; delete n[selectedDate]; setNotes(n);
        } else {
          setNotes(prev => ({
            ...prev,
            [selectedDate]: { note_date: selectedDate, memo: memoInput || null, pnl: pnlInput !== "" ? parseInt(pnlInput) : null },
          }));
        }
        closeModal();
      }
    } catch { alert("通信エラーが発生しました"); }
    setSaving(false);
  };

  const handleDelete = async () => {
    if (!selectedDate) return;
    setSaving(true);
    try {
      await fetch("/ipo-jp/api/calendar-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note_date: selectedDate, memo: null, pnl: null }),
      });
      const n = { ...notes }; delete n[selectedDate]; setNotes(n);
      closeModal();
    } catch {}
    setSaving(false);
  };

  // 経済指標を日付（数値）でグループ化
  const eventsByDay: Record<number, EconomicEvent[]> = {};
  events.forEach(e => {
    const day = parseInt(e.event_date.slice(8, 10));
    if (!eventsByDay[day]) eventsByDay[day] = [];
    eventsByDay[day].push(e);
  });

  const sorted = [...companies].sort(
    (a, b) => new Date(a.listing_date).getTime() - new Date(b.listing_date).getTime()
  );

  const monthIndexMap: { [id: string]: number } = {};
  const monthCounter: { [monthKey: string]: number } = {};
  sorted.forEach(c => {
    const mk = c.listing_date?.slice(0, 7) ?? "unknown";
    monthCounter[mk] = (monthCounter[mk] ?? 0) + 1;
    monthIndexMap[c.id] = monthCounter[mk] - 1;
  });

  const currentMonthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const monthSorted = sorted.filter(c => c.listing_date?.startsWith(currentMonthKey));

  const byDay: { [day: number]: Company[] } = {};
  sorted.forEach(c => {
    if (!c.listing_date) return;
    const d = new Date(c.listing_date);
    if (d.getFullYear() === year && d.getMonth() === month) {
      const day = d.getDate();
      if (!byDay[day]) byDay[day] = [];
      byDay[day].push(c);
    }
  });

  const firstDow    = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(firstDow).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const prevMonth = () => month === 0  ? (setYear(y=>y-1), setMonth(11)) : setMonth(m=>m-1);
  const nextMonth = () => month === 11 ? (setYear(y=>y+1), setMonth(0))  : setMonth(m=>m+1);

  const jumpTo = (id: string) => {
    const el = itemRefs.current[id];
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setHighlighted(id);
    setTimeout(() => setHighlighted(null), 1800);
  };

  // ロックアップ解除アラート(60日以内に解除を迎える銘柄)の一覧を計算
  const todayForLockup = new Date(); todayForLockup.setHours(0,0,0,0);
  const daysUntilLockup = (dateStr?: string | null) => {
    if (!dateStr) return null;
    const d = new Date(dateStr); d.setHours(0,0,0,0);
    return Math.ceil((d.getTime() - todayForLockup.getTime()) / (1000*60*60*24));
  };
  type LockupAlert = { company: Company; label: string; date: string; days: number };
  const lockupAlerts: LockupAlert[] = [];
  companies.forEach(c => {
    if (isCancelled(c)) return; // 上場中止の銘柄は、ロックアップ解除の対象外
    [
      { label: "90日", date: c.lockup_90_date },
      { label: "180日", date: c.lockup_180_date },
    ].forEach(item => {
      const days = daysUntilLockup(item.date);
      if (item.date && days !== null && days >= 0 && days <= 60) {
        lockupAlerts.push({ company: c, label: item.label, date: item.date, days });
      }
    });
  });
  lockupAlerts.sort((a, b) => a.days - b.days);

  return (
    <div style={{ minHeight:"100vh", backgroundColor:C.bg, fontFamily:"'Noto Sans JP',sans-serif" }}>

      {/* ── メモ入力モーダル ── */}
      {modalOpen && selectedDate && (
        <div
          style={{ position:"fixed", inset:0, backgroundColor:"rgba(0,0,0,0.4)", zIndex:1000, display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}
          onClick={closeModal}
        >
          <div
            style={{ backgroundColor:C.white, borderRadius:16, padding:24, width:"100%", maxWidth:400, boxShadow:"0 20px 60px rgba(0,0,0,0.2)" }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
              <span style={{ fontWeight:900, fontSize:15, color:C.nav }}>
                📝 {selectedDate.slice(0,4)}年{parseInt(selectedDate.slice(5,7))}月{parseInt(selectedDate.slice(8,10))}日
              </span>
              <button onClick={closeModal} style={{ background:"none", border:"none", cursor:"pointer", color:C.muted }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ marginBottom:12 }}>
              <label style={{ fontSize:11, fontWeight:700, color:C.nav, display:"block", marginBottom:4 }}>メモ（自由記述）</label>
              <textarea
                value={memoInput}
                onChange={e => setMemoInput(e.target.value)}
                placeholder="気づいたこと、投資メモなど自由に書けます"
                rows={4}
                style={{ width:"100%", padding:"8px 10px", borderRadius:8, border:`1px solid ${C.border}`, fontSize:13, resize:"vertical", boxSizing:"border-box", fontFamily:"inherit" }}
              />
            </div>

            <div style={{ marginBottom:20 }}>
              <label style={{ fontSize:11, fontWeight:700, color:C.nav, display:"block", marginBottom:4 }}>損益（円）※任意</label>
              <input
                type="number"
                value={pnlInput}
                onChange={e => setPnlInput(e.target.value)}
                placeholder="例：5000 または -3000"
                style={{ width:"100%", padding:"8px 10px", borderRadius:8, border:`1px solid ${C.border}`, fontSize:13, boxSizing:"border-box" }}
              />
              {pnlInput !== "" && !isNaN(parseInt(pnlInput)) && (
                <div style={{ marginTop:4, fontSize:12, fontWeight:700, color: parseInt(pnlInput) >= 0 ? "#15803d" : "#b91c1c" }}>
                  {parseInt(pnlInput) >= 0 ? "▲ +" : "▼ "}{parseInt(pnlInput).toLocaleString()}円
                </div>
              )}
            </div>

            <div style={{ display:"flex", gap:8 }}>
              {notes[selectedDate] && (
                <button onClick={handleDelete} disabled={saving}
                  style={{ flex:1, padding:"10px", backgroundColor:"#fef2f2", color:"#b91c1c", border:"1px solid #fecaca", borderRadius:8, cursor:"pointer", fontWeight:700, fontSize:13 }}>
                  削除
                </button>
              )}
              <button onClick={handleSave} disabled={saving}
                style={{ flex:2, padding:"10px", backgroundColor: saving ? "#94a3b8" : C.nav, color:"white", border:"none", borderRadius:8, cursor: saving ? "default" : "pointer", fontWeight:700, fontSize:13 }}>
                {saving ? "保存中..." : "保存する"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── メインレイアウト ── */}
      <div style={{ maxWidth:900, margin:"0 auto", padding:"16px 12px" }}>
        <div>
          {/* 2026/10/24追加(束C・⑥): 月 / 週 の切替タブ */}
          <div style={{ display:"flex", gap:4, backgroundColor:"#e8f9f9", borderRadius:20, padding:3, marginBottom:10, width:"fit-content" }}>
            {([["month","月間"],["week","週間"]] as const).map(([k, label]) => (
              <button key={k}
                onClick={() => {
                  if (k === "week" && !weekAnchor) {
                    const t = new Date();
                    const ds = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")}`;
                    openWeekFor(ds);
                  } else setViewMode(k);
                }}
                style={{ fontSize:13, fontWeight: viewMode===k ? 800 : 500, color: viewMode===k ? "#ffffff" : C.nav, backgroundColor: viewMode===k ? C.nav : "transparent", border:"none", borderRadius:16, padding:"6px 18px", cursor:"pointer", whiteSpace:"nowrap" }}>
                {label}
              </button>
            ))}
          </div>
          {viewMode === "week" ? (
            <WeeklyCalendarView
              companies={companies.filter(c => !isCancelled(c))}
              level={level}
              anchorDate={weekAnchor}
              notes={notes}
              onLoadNotes={loadNotesForMonths}
              onOpenMemo={openModal}
              onBackToMonth={() => setViewMode("month")}
            />
          ) : (
          <div style={{ backgroundColor:C.white, borderRadius:16, border:`1px solid ${C.border}`, marginBottom:20, overflow:"hidden" }}>

            {/* ヘッダー：月移動 */}
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"14px 16px", borderBottom:`1px solid ${C.border}` }}>
              <button onClick={prevMonth} style={{ background:"none", border:"none", cursor:"pointer", padding:6, color:C.nav, borderRadius:8, display:"flex", alignItems:"center" }}>
                <ChevronLeft size={20} />
              </button>
              <span style={{ fontWeight:900, fontSize:16, color:C.nav }}>{year}年{month+1}月</span>
              <button onClick={nextMonth} style={{ background:"none", border:"none", cursor:"pointer", padding:6, color:C.nav, borderRadius:8, display:"flex", alignItems:"center" }}>
                <ChevronRight size={20} />
              </button>
            </div>

            {/* 曜日ヘッダー */}
            <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", padding:"0 8px" }}>
              {WEEKDAYS.map((w, i) => (
                <div key={w} style={{ textAlign:"center", fontSize:11, fontWeight:700, padding:"8px 0", color: i===0?"#e53e3e": i===6?"#3182ce": C.muted }}>{w}</div>
              ))}
            </div>

            {/* 日付グリッド */}
            <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", padding:"0 8px 12px", gap:2 }}>
              {cells.map((day, idx) => {
                if (!day) return <div key={`e-${idx}`} style={{ minHeight:60 }} />;
                const dow       = (firstDow + day - 1) % 7;
                const ipos      = byDay[day] || [];
                const dayEvents = eventsByDay[day] || [];
                const dateStr   = toDateStr(day);
                const note      = notes[dateStr];
                const hasMemo   = note && (note.memo || note.pnl != null);
                const pnlVal    = note?.pnl;
                const isToday   = day===today.getDate() && month===today.getMonth() && year===today.getFullYear();

                return (
                  <div key={day}
                    onClick={() => openWeekFor(dateStr)}
                    style={{ minHeight:60, padding:"4px 2px", borderRadius:8, backgroundColor: isToday ? C.tealLt : "transparent", border: isToday ? `1px solid ${C.teal}` : "1px solid transparent", cursor:"pointer", transition:"background .15s" }}
                    onMouseEnter={e => (e.currentTarget.style.backgroundColor = isToday ? C.tealLt : "#f5fefe")}
                    onMouseLeave={e => (e.currentTarget.style.backgroundColor = isToday ? C.tealLt : "transparent")}
                  >
                    {/* 日付 + メモ・損益インジケーター */}
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"0 2px", marginBottom:2 }}>
                      <span style={{ fontSize:11, fontWeight: isToday?700:400, color: dow===0?"#e53e3e": dow===6?"#3182ce": C.text }}>{day}</span>
                      <div style={{ display:"flex", gap:2, alignItems:"center" }}>
                        {hasMemo && <span style={{ fontSize:10 }}>📝</span>}
                        {pnlVal != null && (
                          <span style={{ fontSize:9, fontWeight:700, color: pnlVal >= 0 ? "#15803d" : "#b91c1c" }}>
                            {pnlVal >= 0 ? "▲" : "▼"}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 経済指標バッジ */}
                    {dayEvents.map(ev => {
                      const s = EVENT_STYLE[ev.event_type] ?? { emoji:"📅", color:C.nav, bg:C.tealLt };
                      return (
                        <div key={ev.id} title={ev.label ?? ev.event_type}
                          style={{ fontSize:9, fontWeight:700, color:s.color, backgroundColor:s.bg, borderRadius:3, padding:"1px 3px", marginBottom:1, lineHeight:1.5, textAlign:"center" }}>
                          {s.emoji} {ev.event_type === "米雇用統計" ? "雇用統計" : ev.event_type}
                        </div>
                      );
                    })}

                                       {/* IPO銘柄番号 */}
                                       <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:2 }}>
                      {ipos.map(c => (
                        <button key={c.id}
                          onClick={e => { e.stopPropagation(); jumpTo(c.id); }}
                          title={isCancelled(c) ? `${c.name}（上場中止）` : c.name}
                          style={{
                            background: isCancelled(c) ? "#94a3b8" : C.teal, border:"none", cursor:"pointer", padding:0,
                            width:16, height:16, borderRadius:"50%",
                            display:"flex", alignItems:"center", justifyContent:"center",
                            lineHeight:1, fontSize:10, fontWeight:900, color:"white",
                            transition:"transform .1s",
                          }}
                          onMouseEnter={e=>(e.currentTarget.style.transform="scale(1.25)")}
                          onMouseLeave={e=>(e.currentTarget.style.transform="scale(1)")}>
                          {(monthIndexMap[c.id] ?? 0) + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* フッター：凡例 */}
            <div style={{ padding:"8px 16px 12px", borderTop:`1px solid ${C.border}` }}>
              <div style={{ fontSize:10, color:C.muted, marginBottom:6, textAlign:"center" }}>
                日付をタップ → その週の予定表へ｜番号をタップ → 銘柄へジャンプ
              </div>
              <div style={{ display:"flex", flexWrap:"wrap", gap:4, justifyContent:"center" }}>
                {Object.entries(EVENT_STYLE).map(([type, s]) => (
                  <span key={type} style={{ fontSize:10, color:s.color, backgroundColor:s.bg, borderRadius:4, padding:"2px 6px", fontWeight:700 }}>
                    {s.emoji} {type}
                  </span>
                ))}
                <span style={{ fontSize:10, color:"#15803d", backgroundColor:"#f0fdf4", borderRadius:4, padding:"2px 6px", fontWeight:700 }}>📝▲▼ メモ・損益</span>
              </div>
            </div>
          </div>
          )}
        </div>

        {/* ── IPO一覧（カレンダー下） ── */}
        <div style={{ marginTop:16 }}>
          <div style={{ marginBottom:12 }}>
            <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:8 }}>
              {/* 2026/9/14改修(追記⑩): 「IPOカレンダー・スケジュール」という検索語を見出しに追加 */}
              <h2 style={{ fontSize:15, fontWeight:900, color:C.nav, margin:0 }}>
                {lang === "ja" ? "📋 IPO予定企業一覧（IPOカレンダー・スケジュール）" : "Upcoming IPOs (IPO Calendar & Schedule)"}
              </h2>
              <span style={{ fontSize:11, color:C.muted }}>{loading ? (lang === "ja" ? "読み込み中..." : "Loading...") : `（${monthSorted.length}${lang === "en" ? " co." : "社"}）`}</span>
            </div>
            <a href="/ipo-jp/guide" style={{ display:"inline-flex", alignItems:"center", gap:6, padding:"6px 14px", backgroundColor:C.teal, borderRadius:20, textDecoration:"none", marginBottom:8 }}>
              <span style={{ fontSize:11, fontWeight:700, color:"white" }}>📖 このサイトの効果的な使い方</span>
              <span style={{ fontSize:11, color:"rgba(255,255,255,0.8)" }}>→</span>
            </a>
          </div>

          {!SHOWCASE_MODE && (
<div style={{ backgroundColor:"#e8f9f9", border:"1.5px solid #b3e8ea", borderRadius:12, padding:"12px 16px", marginBottom:16, display:"flex", alignItems:"flex-start", gap:10 }}>
            <span style={{ fontSize:18, flexShrink:0 }}>📋</span>
            <div>
              <div style={{ fontWeight:900, fontSize:13, color:"#082b2e", marginBottom:2 }}>
                {lang === "ja" ? "まず無料でお試しください" : "Try for Free First"}
              </div>
              {/* 2026/9/12改修: 「無料公開レポート(ログイン不要)」と「無料会員登録(ログインのみ)」が
                  混同されやすいため、この一番目立つ無料訴求の中で両者を明確に呼び分けて説明する
                  一文を追加(サイト全体のフリー/有料導線見直しの一環)。 */}
              <p style={{ fontSize:12, color:"#2a7a7e", lineHeight:1.7, margin:0 }}>
                {lang === "ja"
                  ? <>毎月、日付順で最初の<strong style={{ color:"#082b2e" }}>2銘柄の分析レポートは完全無料</strong>でご覧いただけます（ログイン不要）。特定銘柄だけをピックアップして読む場合は¥500です。また、分析・通知・週刊スライドがそろった<strong style={{ color:"#082b2e" }}>C フルパックプラン</strong>もあります。無料会員登録（ログインのみ・課金不要）をすると、気になる銘柄のお気に入り登録・100万円投資シミュレーション・友達紹介特典（2ヶ月無料）もご利用いただけます。</>
                  : <>The first <strong style={{ color:"#082b2e" }}>2 IPO reports each month are completely free</strong> (no login required). Single reports are ¥500. A <strong style={{ color:"#082b2e" }}>Complete Pack</strong> with all features is also available. Free member registration (login only, no charge) also unlocks favorites, the ¥1M investment simulation, and referral rewards.</>
                }
              </p>
            </div>
          </div>
)}

          {loading && <div style={{ textAlign:"center", padding:"40px 0", color:C.muted, fontSize:13 }}>データを読み込み中...</div>}

          {!loading && monthSorted.map((company, i) => {
            const d = new Date(company.listing_date);
            const weekStr = "日月火水木金土"[d.getDay()];
            const dateStr = `${d.getMonth()+1}月${d.getDate()}日（${weekStr}）`;
            const isFree = company.is_free ?? i < 2;
            const isHL = highlighted === company.id;
            const cancelled = isCancelled(company);
            return (
              <div key={company.id} ref={el => { itemRefs.current[company.id] = el; }}
                style={{ backgroundColor:C.white, opacity: cancelled ? 0.75 : 1, borderRadius:14, border: cancelled ? "1px dashed #94a3b8" : isHL ? `2px solid ${C.teal}` : isFree ? `1px solid ${C.teal}` : `1px solid #fde68a`, marginBottom:12, overflow:"hidden", transition:"border .3s, box-shadow .3s", boxShadow: isHL ? `0 0 0 4px ${C.tealLt}` : "none" }}>
                <div style={{ padding:"12px 16px" }}>
                  {/* 2026/9/6再々修正: 従来の「左に社名・右に日付+金額」の横並び構成は、
                      画面が狭いと右側が幅を取りすぎて社名が文字単位で折り返されたり、
                      折り返した右側の位置がどっちつかずで美しくなかったりしたため、
                      上から下へ積み上げる縦並びレイアウトに作り直した。社名は目立つよう
                      フォントも拡大(16px→18px)。100万円シミュレーションは独立した
                      色付きのボックスにして、フックとして視覚的にも明確に区別できるようにした。 */}
                  <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                    <span style={{ fontSize:22, color:C.teal, lineHeight:1, flexShrink:0 }}>{CIRCLE[i] ?? `(${i+1})`}</span>
                    <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap", minWidth:0 }}>
                      {!SHOWCASE_MODE && <span style={{ fontSize:10, fontWeight:700, padding:"2px 6px", borderRadius:4, backgroundColor: isFree?"#dcfce7":"#fef3c7", color: isFree?"#15803d":"#92400e", flexShrink:0 }}>{isFree ? (lang === "ja" ? "無料" : "Free") : (lang === "ja" ? "有料" : "Paid")}</span>}
                      <span style={{ fontSize:18, fontWeight:900, color: cancelled ? "#64748b" : C.text, lineHeight:1.3 }}>{company.name}</span>
                      {cancelled && (
                        <span style={{ fontSize:11, fontWeight:900, color:"white", backgroundColor:"#64748b", borderRadius:6, padding:"2px 8px", flexShrink:0 }}>
                          {lang === "ja" ? "上場中止" : "Listing cancelled"}
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ fontSize:11, color:C.muted, marginTop:3, marginLeft:32 }}>{[company.exchange, company.sector, company.ticker].filter(Boolean).join("・")}</div>
                  {(() => {
                    const t0 = new Date(); t0.setHours(0,0,0,0);
                    const l0 = new Date(company.listing_date); l0.setHours(0,0,0,0);
                    const mc = marketCapInfo(company, l0.getTime() < t0.getTime(), lang);
                    if (!mc || cancelled) return null;
                    return (
                      <div style={{ fontSize:11, color:C.text, marginTop:3, marginLeft:32 }}>
                        {lang === "ja" ? "時価総額" : "Market cap"} <strong>{mc.text}</strong>
                        <span style={{ fontSize:10, color:C.muted }}>{mc.basis}</span>
                      </div>
                    );
                  })()}

                  {(() => {
                    const today2 = new Date(); today2.setHours(0,0,0,0);
                    const ld = new Date(company.listing_date); ld.setHours(0,0,0,0);
                    const diff = ld.getTime() - today2.getTime();
                    // 2026/12/12追加: 上場承認が取り消された銘柄は、カウントダウン・100万円シミュレーションを出さず、理由を表示する
                    if (cancelled) {
                      const ann = company.cancel_info?.announced ? new Date(company.cancel_info.announced) : null;
                      const annStr = ann && !isNaN(ann.getTime()) ? `${ann.getMonth()+1}月${ann.getDate()}日` : null;
                      return (
                        <div style={{ marginTop:8, marginLeft:32 }}>
                          <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap" }}>
                            <span style={{ fontSize:10, color:C.muted }}>{lang === "ja" ? "上場予定だった日" : "Originally scheduled"}</span>
                            <span style={{ fontSize:12, fontWeight:700, color:C.muted, textDecoration:"line-through" }}>{dateStr}</span>
                          </div>
                          <div style={{ marginTop:8, padding:"8px 12px", borderRadius:10, backgroundColor:"#f1f5f9", border:"1px solid #cbd5e1" }}>
                            <div style={{ fontSize:12, fontWeight:900, color:"#475569" }}>
                              {lang === "ja" ? `⛔ 新規上場の承認が取り消されました${annStr ? `（${annStr}発表）` : ""}` : "⛔ The listing approval was withdrawn"}
                            </div>
                            {lang === "ja" && company.cancel_info?.reason && (
                              <div style={{ fontSize:11, color:"#475569", lineHeight:1.8, marginTop:4 }}>{company.cancel_info.reason}</div>
                            )}
                            <div style={{ fontSize:10, color:C.muted, marginTop:4 }}>
                              {lang === "ja" ? "上場手続が再開され、日程が決まった場合は、この一覧を更新します。" : "If the listing process resumes and a new date is set, this list will be updated."}
                            </div>
                          </div>
                        </div>
                      );
                    }
                    if (diff < 0) {
                      // 2026/9/6新設: 公募価格(ipo_price)が確定している銘柄は、
                      // 「100万円投資していたら今いくらか」をカード内にも表示する
                      // (マイポートフォリオと同じ考え方の、ユーザー未追跡・全銘柄向けの参考表示)。
                      const hasSim = company.ipo_price && company.latest_price;
                      const simValue = hasSim ? Math.round((1000000 / company.ipo_price!) * company.latest_price!) : null;
                      const simPct = hasSim ? Math.round(((company.latest_price! - company.ipo_price!) / company.ipo_price!) * 1000) / 10 : null;
                      const isUp = (simPct ?? 0) >= 0;
                      return (
                        <>
                          <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap", marginTop:8, marginLeft:32 }}>
                            <div style={{ fontSize:10, fontWeight:700, color:"#64748b", backgroundColor:"#f1f5f9", borderRadius:4, padding:"1px 6px" }}>{lang === "ja" ? "上場済み" : "Listed"}</div>
                            {company.price_change_rate != null && (
                              <div style={{ fontSize:10, fontWeight:900, color: company.price_change_rate >= 0 ? "#15803d" : "#b91c1c", backgroundColor: company.price_change_rate >= 0 ? "#dcfce7" : "#fef2f2", borderRadius:4, padding:"1px 6px" }}>
                                {company.price_change_rate >= 0 ? "▲+" : "▼"}{company.price_change_rate}%
                              </div>
                            )}
                            <div style={{ fontSize:11, fontWeight:700, color:"#64748b" }}>{dateStr}</div>
                          </div>
                          {hasSim && (
                            <div style={{ marginTop:8, marginLeft:32, padding:"8px 12px", borderRadius:10, backgroundColor: isUp ? "#f0fdf4" : "#fef2f2", border: `1px solid ${isUp ? "#bbf7d0" : "#fecaca"}`, display:"flex", alignItems:"center", justifyContent:"space-between", flexWrap:"wrap", gap:"2px 10px" }}>
                              <span style={{ fontSize:11, fontWeight:700, color: isUp ? "#166534" : "#991b1b" }}>💰 {lang === "ja" ? "公募価格で100万円買っていたら現在、" : "If bought $1M at IPO price → now:"}</span>
                              <span style={{ fontSize:18, fontWeight:900, color: isUp ? "#15803d" : "#b91c1c", whiteSpace:"nowrap" }}>
                                ¥{simValue!.toLocaleString()}
                                <span style={{ fontSize:12 }}>{"（"}{isUp ? "+" : ""}{simPct}%{"）"}</span>
                              </span>
                              {/* 2026/12/27追加(サイト分析の改善): 仮の計算であること・将来を保証しないことを、数字のすぐ近くに明記する */}
                              <span style={{ flexBasis:"100%", fontSize:10, color:"#64748b", lineHeight:1.6 }}>
                                {lang === "ja" ? "※公募価格と直近の株価をもとにした参考の計算です。将来の成果を保証するものではありません。" : "* Illustrative calculation based on the IPO price and the latest price. It does not guarantee future results."}
                              </span>
                            </div>
                          )}
                        </>
                      );
                    }
                    // 2026/9/12新設: 「上場まであと○日」カウントダウン(赤枠・白抜き文字)。
                    // 上場予定日がネット情報で確認済み(listing_date_confirmed)の銘柄のみ表示する。
                    // 未確認のまま日程が動いた場合に信用を落とすのを避けるため、未確認銘柄は
                    // 従来通り日付のみの表示にとどめる(ユーザー要望に基づく設計)。
                    const daysLeft = Math.ceil(diff / (1000 * 60 * 60 * 24));
                    return (
                      <div style={{ marginTop:8, marginLeft:32 }}>
                        <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                          <span style={{ fontSize:10, color:C.muted }}>{lang === "ja" ? "上場予定日" : "Listing Date"}</span>
                          <span style={{ fontSize:12, fontWeight:700, color:C.nav }}>{dateStr}</span>
                        </div>
                        {company.listing_date_confirmed && (
                          <span style={{ display:"inline-block", marginTop:6, fontSize:11, fontWeight:900, color:"white", backgroundColor:"#dc2626", border:"1.5px solid #dc2626", borderRadius:6, padding:"2px 10px" }}>
                            {daysLeft <= 0
                              ? (lang === "ja" ? "本日上場！" : "Listing today!")
                              : (lang === "ja" ? `上場まであと${daysLeft}日` : `${daysLeft} days to listing`)}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div style={{ padding:"10px 16px 14px", borderTop:`1px solid ${C.border}` }}>
                  <div style={{ display:"flex", alignItems:"center", gap:5, marginBottom:8 }}>
                    <span style={{ fontSize:11, fontWeight:700, color:C.teal }}>⚡ AI分析要約</span>
                  </div>
                  {company.ai_summary ? (
                    <p style={{ fontSize:12, color:"#374151", lineHeight:1.9, margin:"0 0 12px" }}>
                      {company.ai_summary}
                    </p>
                  ) : (
                    <p style={{ fontSize:11, color:C.muted, lineHeight:1.7, margin:"0 0 12px", fontStyle:"italic" }}>
                      📄 目論見書が公表され次第、AIによる銘柄要約を掲載します。
                    </p>
                  )}
                 <div style={{ display:"flex", justifyContent:"flex-end", gap:8, flexWrap:"wrap" }}>
                    <a href={`/ipo-jp/analysis/${company.id}/beginner`} style={{ padding:"7px 16px", borderRadius:8, fontSize:12, fontWeight:700, textDecoration:"none", backgroundColor:"white", color: isFree ? C.nav : "#92400e", border:`1.5px solid ${isFree ? C.teal : "#f59e0b"}` }}>
                      {lang === "ja" ? "📖 初心者向け分析" : "📖 Beginner"}
                    </a>
                    <a href={`/ipo-jp/analysis/${company.id}`} style={{ padding:"7px 16px", borderRadius:8, fontSize:12, fontWeight:700, textDecoration:"none", backgroundColor: isFree ? C.teal : "#f59e0b", color:"white" }}>
                      {lang === "ja" ? "🎓 中・上級者向け分析" : "🎓 Expert"}
                    </a>
                  </div>
                </div>
              </div>
            );
          })}

          {!loading && sorted.length === 0 && (
            <div style={{ textAlign:"center", padding:"40px 0", fontSize:13, color:C.muted }}>現在登録されている銘柄はありません</div>
          )}

          {/* 2026/11/29移動: カレンダー直下から、IPO予定企業一覧(表)の下へ移動(ユーザー要望)。
              ロックアップ解除アラート一覧（60日以内に解除を迎える銘柄） */}
          {lockupAlerts.length > 0 && (
            <div style={{ marginTop:16, marginBottom:16, borderRadius:16, overflow:"hidden", border:"2px solid #ef4444" }}>
              <div style={{ padding:"12px 16px", backgroundColor:"#ef4444", display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:18 }}>🚨</span>
                <span style={{ fontWeight:900, fontSize:14, color:"white" }}>ロックアップ解除が近い銘柄</span>
                <span style={{ fontSize:11, color:"rgba(255,255,255,0.85)" }}>（60日以内・{lockupAlerts.length}件）</span>
              </div>
              <div style={{ backgroundColor:C.white, padding:"12px 16px", display:"flex", flexDirection:"column", gap:8 }}>
                {lockupAlerts.map((a, i) => {
                  const dd = new Date(a.date);
                  const near = a.days <= 30;
                  return (
                    <a key={i} href={level === "beginner" ? `/ipo-jp/analysis/${a.company.id}/beginner` : `/ipo-jp/analysis/${a.company.id}`} style={{
                      display:"flex", alignItems:"center", justifyContent:"space-between", gap:10,
                      padding:"10px 12px", borderRadius:10, textDecoration:"none",
                      backgroundColor: near ? "#fef2f2" : "#f8fafc",
                      border: `1px solid ${near ? "#fecaca" : "#e2e8f0"}`,
                    }}>
                      <div style={{ minWidth:0 }}>
                        <div style={{ fontSize:13, fontWeight:900, color:"#082b2e", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{a.company.name}</div>
                        <div style={{ fontSize:10, color:"#64748b" }}>{a.label}ロックアップ解除・{dd.getMonth()+1}月{dd.getDate()}日</div>
                      </div>
                      <div style={{
                        textAlign:"center", padding:"6px 12px", borderRadius:8, flexShrink:0,
                        backgroundColor: near ? "#ef4444" : C.teal,
                      }}>
                        <div style={{ fontSize:16, fontWeight:900, color:"white", lineHeight:1 }}>{a.days === 0 ? "本日" : a.days}</div>
                        {a.days !== 0 && <div style={{ fontSize:8, fontWeight:700, color:"white" }}>日後</div>}
                      </div>
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2026/9/12新設: 月移動リンク(フッター)。従来は画面上部の「◀▶」ボタンでしか
              月を移動できず、下までスクロールした後にまた上まで戻る必要があり不親切だった
              ため、一覧の下にも同じ月移動を置いた(ユーザー要望「内部リンクを張り巡らせたい」
              にも合致)。 */}
          {!loading && (() => {
            const prevMonthNum = month === 0 ? 12 : month;
            const prevYear = month === 0 ? year - 1 : year;
            const nextMonthNum = month === 11 ? 1 : month + 2;
            const nextYear = month === 11 ? year + 1 : year;
            const prevLabel = `${prevYear !== year ? prevYear + "年" : ""}${prevMonthNum}月`;
            const nextLabel = `${nextYear !== year ? nextYear + "年" : ""}${nextMonthNum}月`;
            return (
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"14px 4px 4px", marginTop:8, borderTop:`1px solid ${C.border}` }}>
                <button onClick={() => { prevMonth(); window.scrollTo({ top: 0, behavior: "smooth" }); }} style={{ display:"flex", alignItems:"center", gap:2, background:"none", border:"none", cursor:"pointer", color:C.nav, fontWeight:700, fontSize:13, padding:8 }}>
                  <ChevronLeft size={16} />{lang === "ja" ? `${prevLabel}` : `Prev`}
                </button>
                <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} style={{ background:"none", border:"none", cursor:"pointer", color:C.muted, fontSize:11, padding:8 }}>
                  {lang === "ja" ? "▲ 上に戻る" : "▲ Back to top"}
                </button>
                <button onClick={() => { nextMonth(); window.scrollTo({ top: 0, behavior: "smooth" }); }} style={{ display:"flex", alignItems:"center", gap:2, background:"none", border:"none", cursor:"pointer", color:C.nav, fontWeight:700, fontSize:13, padding:8 }}>
                  {lang === "ja" ? `${nextLabel}` : `Next`}<ChevronRight size={16} />
                </button>
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}