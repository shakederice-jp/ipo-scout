"use client";
import KeyFacts from "@/components/KeyFacts";
import ThreeMinuteCard from "@/components/ThreeMinuteCard";
import LatestNewsBox from "@/components/LatestNewsBox";
import WeeklyBriefSignup from "@/components/WeeklyBriefSignup";
import type { LatestNewsEntry } from "@/lib/company-news";
import type { KeyFactsData } from "@/lib/key-facts";
import {
  RevenueChart, KeyMetricsTable, ShareholdersChart,
  ValuationTable, ShareStructureChart, RecentIpoChart,
} from "@/components/VizCharts";
import {
  IpoSummaryTable, UseOfProceedsTable, ShareholdersLockupTable, RiskTable,
} from "@/components/VizTables";
import { useState, useEffect } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { trackEvent } from "@/lib/ga";
import NextReadCard from "@/components/NextReadCard";
import { PlanButton } from "@/components/PlanButton";
import { SHOWCASE_MODE } from "@/lib/showcase";
import { NineCrossCard, AxisBadge } from "@/components/NineCross";
import type { NineCrossBadge } from "@/lib/value-growth";
import { Zap, TrendingUp, Users, Shield, BarChart2, Star, ArrowUpRight, ArrowDownRight, Minus, Info, Clock, Calendar, ChevronRight, AlertTriangle } from "lucide-react";

interface AxisItem { id:string;title:string;score:number;index:string;why_matters:string;description:string;verdict:string;doc_guide:string;grade?:string;label?:string; }
interface Insight { title:string;desc?:string;detail?:string;body?:string; }
interface Scenario { id:string;name:string;verdict:string;prob:string;vsIpo:string;positives:string[];negatives:string[];conclusion:string; }
interface Analysis {
  summary:string;total_score:number;grade:string;
  insights?:Insight[];scenarios_short?:Scenario[];
  axes:{ultra_short:AxisItem[];short:AxisItem[];long:AxisItem[]};
  sources:{label:string;url:string}[];
}
interface IpoCompany { id:string;name:string;ticker?:string;exchange?:string;sector?:string;biz_type?:string;listing_date?:string;listing_date_confirmed?:boolean;lockup_90_date?:string;lockup_180_date?:string;initial_price?:number|null;price_change_rate?:number|null;status?:string|null; }

const PRIMARY="#66c3c6",DARK="#082b2e",MID="#0d4f52",LIGHT="#e8f9f9",BORDER="#b3e8ea",TTEXT="#2a7a7e";

function ScoreRing({score,size=80}:{score:number;size?:number}) {
  const r=size*0.38,circ=2*Math.PI*r,dash=(Math.min(score,100)/100)*circ;
  const col=score>=80?PRIMARY:score>=60?"#f59e0b":"#ef4444";
  return (
    <div style={{position:"relative",width:size,height:size,display:"flex",alignItems:"center",justifyContent:"center"}}>
      <svg width={size} height={size} style={{transform:"rotate(-90deg)",position:"absolute"}}>
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={size*0.08}/>
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={col} strokeWidth={size*0.08}
          strokeDasharray={`${dash} ${circ-dash}`} strokeLinecap="round"/>
      </svg>
      <div style={{display:"flex",flexDirection:"column",alignItems:"center",zIndex:1}}>
        <span style={{fontWeight:900,fontSize:size*0.24,color:"#1e293b",lineHeight:1}}>{score}</span>
        <span style={{fontSize:size*0.1,color:"#94a3b8",fontWeight:600}}>/100</span>
      </div>
    </div>
  );
}

function RadarSVG({data}:{data:{metric:string;value:number}[]}) {
  if(!data||!data.length) return null;
  const n=data.length,cx=100,cy=100;
  const pt=(i:number,v:number)=>{const a=(i*(360/n)-90)*Math.PI/180,rv=v*0.72;return{x:cx+rv*Math.cos(a),y:cy+rv*Math.sin(a)};};
  return (
    <svg viewBox="0 0 200 200" style={{width:"100%",height:"100%"}}>
      {[20,40,60,80,100].map(rv=>(
        <polygon key={rv} fill="none" stroke="#e2e8f0" strokeWidth="0.8"
          points={data.map((_,i)=>{const p=pt(i,rv);return`${p.x},${p.y}`;}).join(" ")}/>
      ))}
      {data.map((_,i)=>{const p=pt(i,100);return<line key={i} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="#e2e8f0" strokeWidth="0.8"/>;}) }
      <polygon fill={PRIMARY} fillOpacity={0.18} stroke={PRIMARY} strokeWidth={2}
        points={data.map((d,i)=>{const p=pt(i,d.value);return`${p.x},${p.y}`;}).join(" ")}/>
      {data.map((d,i)=>{const p=pt(i,d.value);return<circle key={i} cx={p.x} cy={p.y} r="3" fill={PRIMARY}/>;}) }
      {data.map((d,i)=>{const p=pt(i,118);return(
        <text key={i} x={p.x} y={p.y} textAnchor="middle" dominantBaseline="middle"
          style={{fontSize:9,fontWeight:700,fill:"#64748b"}}>{d.metric}</text>
      );})}
    </svg>
  );
}

function Card({children,style={}}:{children:React.ReactNode;style?:React.CSSProperties}) {
  return (
    <div style={{backgroundColor:"white",borderRadius:16,border:`1px solid ${BORDER}`,
      boxShadow:"0 1px 4px rgba(102,195,198,0.12)",padding:"16px",...style}}>
      {children}
    </div>
  );
}

// 参考資料セクションの詳細な表・グラフの直前に、初心者向けだけ「これは何を表す表か」を一言添える
function BeginnerCaption({text,level}:{text:string;level:"expert"|"beginner"}) {
  if(level!=="beginner") return null;
  return (
    <p style={{fontSize:11,color:TTEXT,backgroundColor:LIGHT,border:`1px solid ${BORDER}`,
      borderRadius:8,padding:"8px 12px",margin:"4px 0",lineHeight:1.6}}>
      💡 {text}
    </p>
  );
}

// 2026/9/14変更: 以前は初心者向けで「▼詳しいデータを見る」ボタンによるデフォルト
// 折りたたみを行っていたが、「無料ユーザーにも無料でここまで公開しているんだぞ、
// というのを見てもらいたい」との要望を受け、折りたたみ自体を廃止。初心者・中上級者
// 問わず、参考資料の中身は常にそのまま表示する。
function ReferenceGroup({icon,order,title,subtitle,accent,children}:{
  icon:string;order:string;title:string;subtitle:string;accent:string;
  level:"expert"|"beginner";children:React.ReactNode;
}) {
  return (
    <>
      <ReferenceGroupHeader icon={icon} order={order} title={title} subtitle={subtitle} accent={accent}/>
      {children}
    </>
  );
}

// 2026/9/4追加: "**太字**" のマークダウン記法を、単に記号を取り除くのではなく
// 実際に部分太字として表示するためのヘルパー。読み手が長文の中から要点だけを
// 拾い読みしやすくするための「読みやすさ」改善の一環。
function renderInline(text:string):React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part,idx) => {
    if(part.startsWith('**') && part.endsWith('**') && part.length > 4){
      return <strong key={idx} style={{fontWeight:800,color:"#0d4f52"}}>{part.slice(2,-2)}</strong>;
    }
    return <span key={idx}>{part}</span>;
  });
}

function MarkdownReport({text,beginner=false}:{text:string;beginner?:boolean}) {
  // AIが生成時に実際の改行ではなく "\n" という文字列のまま出力してしまうケースへの保険
  const normalizedText = text.replace(/\\n/g, "\n").replace(/\n{3,}/g, "\n\n");

  if(beginner){
    // 見出し的な行（体言止め・短文）かどうかの判定
    const isHeadingLikeLine = (s: string) =>
      (s.length <= 28 && !s.includes('。')) ||
      (!s.endsWith('。') && !s.endsWith('.') && !s.endsWith('！') && !s.endsWith('？') && s.length <= 40);

    // 行を「見出し／箇条書き／本文」に分類し、本文どうしは意味段落としてまとめて1ブロックにする
    type Block = { type:"h4"|"h3"|"h2"|"bullet"|"para"|"headingline"; text:string };
    const blocks: Block[] = [];
    let buffer = "";
    const flushBuffer = () => {
      if (buffer.trim()) blocks.push({ type:"para", text: buffer.trim() });
      buffer = "";
    };

    for (const line of normalizedText.split('\n')) {
      if (line.trim() === '') continue; // 空行は段落の切れ目の目安としてのみ扱い、表示上は無視する
      if (line.startsWith('#### ')) { flushBuffer(); blocks.push({type:"h4", text:line.replace(/^#### /,'')}); continue; }
      if (line.startsWith('### '))  { flushBuffer(); blocks.push({type:"h3", text:line.replace(/^### /,'')}); continue; }
      if (line.startsWith('## '))   { flushBuffer(); blocks.push({type:"h2", text:line.replace(/^## /,'')}); continue; }
      if (line.startsWith('# '))    { flushBuffer(); blocks.push({type:"h2", text:line.replace(/^# /,'')}); continue; }
      if (line.startsWith('- '))    { flushBuffer(); blocks.push({type:"bullet", text:line.replace(/^- /,'')}); continue; }

      if (isHeadingLikeLine(line)) {
        flushBuffer();
        blocks.push({ type:"headingline", text: line });
        continue;
      }
      // 通常の文はバッファに連結し、ある程度の長さになったら1つの意味段落として確定する
      buffer += line;
      if (buffer.length >= 110) flushBuffer();
    }
    flushBuffer();

    return (
      <div style={{fontSize:14,color:"#334155",lineHeight:2.1}}>
        {blocks.map((b,i)=>{
          if(b.type==="h4") return <div key={i} style={{fontWeight:900,fontSize:15,color:"#0d4f52",margin:"24px 0 10px",display:"flex",alignItems:"center",gap:6}}><span>📌</span>{b.text}</div>;
          if(b.type==="h3") return <div key={i} style={{fontWeight:900,fontSize:16,color:"#082b2e",margin:"28px 0 12px",paddingBottom:6,borderBottom:`2px solid ${LIGHT}`}}>{b.text}</div>;
          if(b.type==="h2") return <div key={i} style={{fontWeight:900,fontSize:17,color:"#082b2e",margin:"30px 0 14px"}}>{b.text}</div>;
          if(b.type==="bullet") return (
            <div key={i} style={{display:"flex",gap:8,marginBottom:10,padding:"8px 10px",backgroundColor:LIGHT,borderRadius:8}}>
              <span style={{color:PRIMARY,flexShrink:0}}>✓</span>
              <span>{renderInline(b.text)}</span>
            </div>
          );
          if(b.type==="headingline") return <p key={i} style={{marginBottom:4,fontWeight:700,fontSize:15,color:"#0d4f52"}}>{renderInline(b.text)}</p>;
          return <p key={i} style={{marginBottom:18,lineHeight:2.1}}>{renderInline(b.text)}</p>;
        })}
      </div>
    );
  }

  return (
    <div style={{fontSize:12,color:"#334155",lineHeight:1.9}}>
      {normalizedText.split('\n').map((line,i)=>{
        if(line.startsWith('#### ')) return <div key={i} style={{fontWeight:900,fontSize:13,color:"#0d4f52",margin:"16px 0 6px"}}>{line.replace(/^#### /,'')}</div>;
        if(line.startsWith('### ')) return <div key={i} style={{fontWeight:900,fontSize:14,color:"#082b2e",margin:"18px 0 8px"}}>{line.replace(/^### /,'')}</div>;
        if(line.startsWith('## ')) return <div key={i} style={{fontWeight:900,fontSize:15,color:"#082b2e",margin:"20px 0 10px"}}>{line.replace(/^## /,'')}</div>;
        if(line.startsWith('- ')) return <div key={i} style={{paddingLeft:12,marginBottom:6}}>{'• '}{renderInline(line.replace(/^- /,''))}</div>;
        if(line.trim()==='') return <div key={i} style={{height:12}}/>;
        return <div key={i} style={{marginBottom:10}}>{renderInline(line)}</div>;
      })}
    </div>
  );
}

const ALL_AXIS_ORDER=["float","lockup","timing","valuation","vc_sell","growth","management","unit_econ","competitor"];
const ALL_AXIS_LABELS:Record<string,string>={
  float:"需給の軽さ",lockup:"ロックアップ",timing:"上場タイミング",
  valuation:"バリュエーション",vc_sell:"VC売圧",growth:"成長性",
  management:"経営陣",unit_econ:"ユニットエコノミクス",competitor:"競合環境",
};
const ALL_AXIS_SHORT:Record<string,string>={
  float:"需給",lockup:"ロックアップ",timing:"タイミング",
  valuation:"バリュエ",vc_sell:"VC売圧",growth:"成長性",
  management:"経営陣",unit_econ:"収益性",competitor:"競合",
};

function parseAxisReport(text:string):{sections:Record<string,string>;positives:string[];negatives:string[];summary:string} {
  const sections:Record<string,string>={};
  let current="";
  (text||"").split("\n").forEach(line=>{
    const m=line.match(/^###\s+(.+)/);
    if(m){current=m[1].trim();sections[current]="";}
    else if(current){sections[current]+=line+"\n";}
  });
  const extractBullets=(key:string)=>(sections[key]||"")
    .split("\n")
    .map(l=>l.trim())
    .filter(l=>l.startsWith("- "))
    .map(l=>l.replace(/^- /,"").replace(/\*\*([^*]+)\*\*/g,"$1").trim())
    .filter(Boolean);
  const positives=extractBullets("ポジティブ要因");
  const negatives=extractBullets("ネガティブ要因・リスク");
  const sugg=(sections["まとめ"]||sections["投資家への示唆"]||sections["なぜ重要か"]||"").replace(/\*\*([^*]+)\*\*/g,"$1").trim();
  const summary=sugg.split("\n").map(l=>l.trim()).filter(Boolean).join(" ").slice(0,110);
  return {sections,positives,negatives,summary};
}

function parseNumbers(s?:string):number[] {
  if(!s) return [];
  const m=s.match(/-?\d+(\.\d+)?/g);
  return m?m.map(Number):[];
}

function avg(nums:number[]):number {
  if(!nums.length) return 0;
  return nums.reduce((a,b)=>a+b,0)/nums.length;
}

function parseScenarioRange(vsIpo:string):[number,number] {
  const pm=vsIpo.match(/±\s*(\d+(\.\d+)?)\s*%/);
  if(pm){const d=parseFloat(pm[1]);return[100-d,100+d];}
  const bai=vsIpo.match(/(\d+(\.\d+)?)\s*倍/);
  if(bai){const c=parseFloat(bai[1])*100;return[c-10,c+10];}
  const pct=vsIpo.match(/([+-]?\d+(\.\d+)?)\s*%/);
  if(pct){const c=100+parseFloat(pct[1]);return[c-10,c+10];}
  return[90,110];
}

function ScenarioCompareChart({scenarios,periodLabel,isLong}:{scenarios:Scenario[];periodLabel?:string;isLong?:boolean}) {
  if(!scenarios||scenarios.length===0) return null;
  const colorFor=(v:string)=>v==="強気"?"#22c55e":v==="弱気"?"#f87171":"#f59e0b";
  const textColorFor=(v:string)=>v==="強気"?"#15803d":v==="弱気"?"#b91c1c":"#92400e";
  const rows=scenarios.map(s=>{const[lo,hi]=parseScenarioRange(s.vsIpo);return{...s,lo,hi};});
  const allVals=rows.flatMap(r=>[r.lo,r.hi,100]);
  const minV=Math.floor((Math.min(...allVals)-20)/10)*10;
  const maxV=Math.ceil((Math.max(...allVals)+20)/10)*10;
  const range=(maxV-minV)||1;
  const W=600,H=300,padL=58,padR=150,padT=24,padB=40;
  const chartW=W-padL-padR,chartH=H-padT-padB;
  const x0=padL,x1=padL+chartW;
  const xMid=x0+chartW*0.06;
  const yFor=(v:number)=>padT+chartH-((v-minV)/range)*chartH;
  const y100=yFor(100);

  const rawRange=maxV-minV;
  const tickStep=rawRange>300?100:rawRange>150?50:rawRange>60?20:10;
  const ticks:number[]=[];
  for(let v=Math.ceil(minV/tickStep)*tickStep;v<=maxV;v+=tickStep) ticks.push(v);

  const getPoints=(lo:number,hi:number,verdict:string)=>{
    const mid=(lo+hi)/2;
    const earlySpread=isLong?25:30;
    const earlyMidOffset=verdict==="強気"?15:verdict==="弱気"?-15:0;
    const earlyMid=100+earlyMidOffset;
    const earlyHi=earlyMid+earlySpread;
    const earlyLo=earlyMid-earlySpread;
    const lateSpread=isLong?(hi-lo)*1.3:(hi-lo)*0.7;
    const lateHi=mid+lateSpread/2;
    const lateLo=mid-lateSpread/2;
    return {earlyHi,earlyLo,lateHi,lateLo};
  };

  return (
    <div style={{width:"100%",overflowX:"auto",marginBottom:14}}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height:H,minWidth:480}}>
        {ticks.map(v=>(
          <g key={v}>
            <line x1={x0} y1={yFor(v)} x2={x1} y2={yFor(v)}
              stroke={v===100?"#475569":"#e2e8f0"}
              strokeWidth={v===100?1.5:0.8}
              strokeDasharray={v===100?"5 3":"none"}/>
            <text x={x0-6} y={yFor(v)+4} textAnchor="end" fontSize={8}
              fill={v===100?"#475569":"#94a3b8"}>
              {(v/100).toFixed(v%100===0&&rawRange>60?1:2)}倍
            </text>
          </g>
        ))}
        <line x1={x0} y1={padT} x2={x0} y2={padT+chartH} stroke="#475569" strokeWidth={1.5}/>
        <line x1={x0} y1={padT+chartH} x2={x1} y2={padT+chartH} stroke="#475569" strokeWidth={1.5}/>
        <line x1={xMid} y1={padT} x2={xMid} y2={padT+chartH}
          stroke="#cbd5e1" strokeWidth={0.8} strokeDasharray="3 3"/>
        <text x={xMid} y={padT-6} textAnchor="middle" fontSize={8} fill="#94a3b8">上場直後</text>
        {[...rows].reverse().map(r=>{
          const{earlyHi,earlyLo,lateHi,lateLo}=getPoints(r.lo,r.hi,r.verdict);
          return (
            <polygon key={r.id}
              points={`${x0},${y100} ${xMid},${yFor(earlyHi)} ${x1},${yFor(lateHi)} ${x1},${yFor(lateLo)} ${xMid},${yFor(earlyLo)}`}
              fill={colorFor(r.verdict)} fillOpacity={0.15}
              stroke={colorFor(r.verdict)} strokeWidth={1.5} strokeOpacity={0.8}/>
          );
        })}
        {rows.map(r=>{
          const{earlyHi,earlyLo,lateHi,lateLo}=getPoints(r.lo,r.hi,r.verdict);
          const earlyMid=(earlyHi+earlyLo)/2;
          const lateMid=(lateHi+lateLo)/2;
          return (
            <polyline key={r.id+"-mid"}
              points={`${x0},${y100} ${xMid},${yFor(earlyMid)} ${x1},${yFor(lateMid)}`}
              fill="none" stroke={colorFor(r.verdict)}
              strokeWidth={1.2} strokeDasharray="4 3" strokeOpacity={0.7}/>
          );
        })}
        <circle cx={x0} cy={y100} r={5} fill="#0d4f52" stroke="white" strokeWidth={2}/>
        <text x={x0+8} y={y100-7} fontSize={9} fontWeight={900} fill="#0d4f52">公募価格</text>
        <text x={x0} y={padT+chartH+14} textAnchor="middle" fontSize={9} fill="#64748b">上場日</text>
        <text x={x1} y={padT+chartH+14} textAnchor="middle" fontSize={9} fill="#64748b">{periodLabel||"期間終了"}</text>
        {rows.map(r=>{
          const{lateHi,lateLo}=getPoints(r.lo,r.hi,r.verdict);
          const midY=(yFor(lateLo)+yFor(lateHi))/2;
          return (
            <g key={r.id+"-label"}>
              <line x1={x1} y1={yFor(lateHi)} x2={x1+6} y2={yFor(lateHi)} stroke={colorFor(r.verdict)} strokeWidth={1.5}/>
              <line x1={x1} y1={yFor(lateLo)} x2={x1+6} y2={yFor(lateLo)} stroke={colorFor(r.verdict)} strokeWidth={1.5}/>
              <text x={x1+10} y={midY-7} fontSize={10} fontWeight={900} fill={textColorFor(r.verdict)}>{r.verdict}</text>
              <text x={x1+10} y={midY+5} fontSize={9} fill="#475569">
                {(r.lo/100).toFixed(2)}〜{(r.hi/100).toFixed(2)}倍
              </text>
              <text x={x1+10} y={midY+17} fontSize={8} fill="#94a3b8">確率{r.prob}</text>
            </g>
          );
        })}
      </svg>
      <p style={{fontSize:9,color:"#cbd5e1",marginTop:2}}>
        ※ 上場直後の急激な価格変動を考慮した目安レンジです（AI試算の中心値に対し前後10%を仮定）
      </p>
    </div>
  );
}

function LockupTimeline({lockupPeriod, lockup90Date, lockup180Date, vcRatio}:{lockupPeriod:string; lockup90Date?:string|null; lockup180Date?:string|null; vcRatio?:number|null}) {
  const today = new Date(); today.setHours(0,0,0,0);
  const daysUntil = (dateStr?: string | null) => {
    if (!dateStr) return null;
    const d = new Date(dateStr); d.setHours(0,0,0,0);
    return Math.ceil((d.getTime() - today.getTime()) / (1000*60*60*24));
  };
  const d90 = daysUntil(lockup90Date);
  const d180 = daysUntil(lockup180Date);
  const isNear = (d: number | null) => d !== null && d >= 0 && d <= 30;

  const dateLabel = (dateStr?: string | null) => {
    if (!dateStr) return "";
    const d = new Date(dateStr);
    return `${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日`;
  };

  if (!lockup90Date && !lockup180Date) {
    return (
      <div style={{marginTop:10,padding:"16px 10px 8px"}}>
        <div style={{position:"relative",height:2,backgroundColor:"#e2e8f0",borderRadius:1,marginBottom:24}}>
          <div style={{position:"absolute",left:0,top:-5,width:12,height:12,borderRadius:"50%",backgroundColor:PRIMARY,border:"2px solid white",boxShadow:"0 0 0 1px #e2e8f0"}}/>
          <div style={{position:"absolute",right:0,top:-5,width:12,height:12,borderRadius:"50%",backgroundColor:"#ef4444",border:"2px solid white",boxShadow:"0 0 0 1px #e2e8f0"}}/>
        </div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8}}>
          <div style={{fontSize:9,fontWeight:700,color:TTEXT}}>🔔 上場日</div>
          <div style={{fontSize:9,fontWeight:700,color:"#ef4444",textAlign:"right",maxWidth:"60%",lineHeight:1.4}}>🔓 解除：{lockupPeriod}</div>
        </div>
      </div>
    );
  }

  const items = [
    { label: "90日ロックアップ解除", date: lockup90Date, days: d90 },
    { label: "180日ロックアップ解除", date: lockup180Date, days: d180 },
  ].filter(item => item.date);
  const anyNear = items.some(item => isNear(item.days));

  return (
    <div style={{marginTop:14, borderRadius:14, overflow:"hidden", border:`2px solid ${anyNear ? "#ef4444" : PRIMARY}`}}>
      <div style={{padding:"10px 14px", backgroundColor: anyNear ? "#ef4444" : "#0d4f52", display:"flex", alignItems:"center", gap:8}}>
        <span style={{fontSize:18}}>{anyNear ? "🚨" : "🔓"}</span>
        <span style={{fontWeight:900, fontSize:13, color:"white"}}>ロックアップ解除アラート</span>
      </div>
      <div style={{padding:"14px", backgroundColor:"white", display:"flex", flexDirection:"column", gap:10}}>
        {items.map((item, i) => {
          const near = isNear(item.days);
          const passed = item.days !== null && item.days < 0;
          return (
            <div key={i} style={{
              display:"flex", alignItems:"center", justifyContent:"space-between", gap:10,
              padding:"12px 14px", borderRadius:10,
              backgroundColor: near ? "#fef2f2" : passed ? "#f8fafc" : "#f0fafa",
              border: `1.5px solid ${near ? "#ef4444" : passed ? "#e2e8f0" : BORDER}`,
            }}>
              <div>
                <div style={{fontSize:12,fontWeight:900,color: near ? "#b91c1c" : passed ? "#94a3b8" : "#0d4f52", marginBottom:3}}>
                  {near && "⚠️ "}{item.label}
                </div>
                <div style={{fontSize:11,color: near ? "#dc2626" : "#64748b"}}>{dateLabel(item.date)}</div>
              </div>
              <div style={{
                textAlign:"center", padding:"8px 14px", borderRadius:10,
                backgroundColor: near ? "#ef4444" : passed ? "#e2e8f0" : PRIMARY,
                minWidth:70,
              }}>
                {passed ? (
                  <div style={{fontSize:11,fontWeight:900,color:"#64748b"}}>解除済み</div>
                ) : item.days === 0 ? (
                  <div style={{fontSize:13,fontWeight:900,color:"white"}}>本日</div>
                ) : (
                  <>
                    <div style={{fontSize:20,fontWeight:900,color:"white",lineHeight:1}}>{item.days}</div>
                    <div style={{fontSize:9,fontWeight:700,color:"white"}}>日後</div>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {vcRatio !== null && vcRatio !== undefined && vcRatio >= 15 && anyNear && (
          <div style={{fontSize:11,color:"#b91c1c",backgroundColor:"#fef2f2",borderRadius:8,padding:"10px 12px",lineHeight:1.7,border:"1px solid #fecaca",fontWeight:700}}>
            ⚠️ 大株主・VCの保有比率が約{vcRatio.toFixed(0)}%と高く、解除後の売り圧力に注意が必要です。
          </div>
        )}
      </div>
    </div>
  );
}

const ICONS=[<Zap size={13} key="z"/>,<TrendingUp size={13} key="t"/>,<Users size={13} key="u"/>];
function InsightCard({ins,idx,level="expert"}:{ins:Insight;idx:number;level?:"expert"|"beginner"}) {
  const [open,setOpen]=useState(false);
  const isBeginner=level==="beginner";
  const beginnerDetail=(ins as any).detail_beginner??"";
  const detailText=isBeginner&&beginnerDetail?beginnerDetail:(ins.detail??"");
  return (
    <div style={{borderRadius:10,overflow:"hidden",border:`1px solid ${BORDER}`}}>
      <button onClick={()=>setOpen(!open)} style={{width:"100%",display:"flex",gap:8,padding:"10px 12px",
        backgroundColor:LIGHT,textAlign:"left",cursor:"pointer",border:"none",alignItems:"flex-start"}}>
        <span style={{color:PRIMARY,marginTop:2,flexShrink:0}}>{ICONS[idx]||<Star size={13}/>}</span>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontWeight:900,fontSize:12,color:DARK,lineHeight:1.3}}>{ins.title}</div>
          <div style={{fontSize:10,color:"#64748b",marginTop:2,lineHeight:1.5}}>{ins.desc||ins.body||""}</div>
        </div>
        <span style={{color:PRIMARY,fontSize:10,flexShrink:0,transition:"transform 0.2s",
          display:"inline-block",transform:open?"rotate(180deg)":"none"}}>▼</span>
      </button>
      {open&&(
        <div style={{backgroundColor:"white",borderTop:`1px solid ${BORDER}`,padding:isBeginner?"14px":"10px 12px"}}>
          {isBeginner&&!beginnerDetail&&(
            <p style={{fontSize:11,color:"#92400e",backgroundColor:"#fffbeb",padding:"8px 10px",borderRadius:8,marginBottom:10}}>📖 初心者向け解説は準備中のため、通常の解説を表示しています。</p>
          )}
          {detailText.split(/\n\n+/).map((para:string,i:number)=>(
            <p key={i} style={{fontSize:isBeginner?13:11,color:"#475569",lineHeight:isBeginner?2:1.8,whiteSpace:"pre-wrap",margin:i===0?`0 0 ${isBeginner?14:10}px`:`${isBeginner?14:10}px 0`}}>{renderInline(para)}</p>
          ))}
        </div>
      )}
    </div>
  );
}

function DeepDiveCard({item,accentColor,level="expert",badge}:{item:AxisItem;accentColor:string;level?:"expert"|"beginner";badge?:NineCrossBadge}) {
  const [open,setOpen]=useState(false);
  const sc=Math.max(0,Math.min(100,item.score||0));
  const grade=item.grade||(sc>=80?"A":sc>=65?"B":sc>=50?"C":sc>=35?"D":"E");
  const r=22,circ=2*Math.PI*r,dash=(sc/100)*circ;
  const isBeginner=level==="beginner";
  const reportBeginner=(item as any).report_beginner??"";
  const hasBeginnerReport=!!reportBeginner;
  const hasReport=!!(item as any).report;
  const report=isBeginner?(hasBeginnerReport?reportBeginner:""):((item as any).report??"");
  const parsed=(!isBeginner&&hasReport)?parseAxisReport(report):null;

  return (
    <div style={{borderLeft:`3px solid ${open?accentColor:"#e2e8f0"}`,backgroundColor:open?"#fafffe":"white",transition:"background 0.15s"}}>
      <button onClick={()=>setOpen(!open)} style={{width:"100%",display:"flex",alignItems:"flex-start",
        gap:12,padding:"12px 16px",textAlign:"left",cursor:"pointer",border:"none",
        backgroundColor:open?"#f4fbfc":"white"}}>
        <div style={{position:"relative",width:52,height:52,flexShrink:0}}>
          <svg width="52" height="52" style={{transform:"rotate(-90deg)",position:"absolute"}}>
            <circle cx="26" cy="26" r={r} fill="none" stroke={open?"rgba(255,255,255,0.3)":"#e2e8f0"} strokeWidth="4"/>
            <circle cx="26" cy="26" r={r} fill="none" stroke={open?"white":accentColor} strokeWidth="4"
              strokeDasharray={`${dash} ${circ-dash}`} strokeLinecap="round"/>
          </svg>
          <div style={{position:"absolute",inset:0,borderRadius:"50%",display:"flex",flexDirection:"column",
            alignItems:"center",justifyContent:"center",backgroundColor:open?accentColor:"transparent"}}>
            <span style={{fontWeight:900,fontSize:14,color:open?"white":accentColor,lineHeight:1}}>{grade}</span>
            <span style={{fontSize:8,fontWeight:700,color:open?"rgba(255,255,255,0.8)":TTEXT}}>{sc}</span>
          </div>
        </div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontWeight:900,fontSize:10,color:accentColor,letterSpacing:"0.05em"}}>{item.id}</div>
          <div style={{fontWeight:900,fontSize:15,color:DARK,lineHeight:1.3}}>{item.label||item.title||item.id}</div>
          {/* 2026/9/26追加: 独自AIナインクロスの数値バッジ(解除株価・売出比率・社長保有・市場浸透率)。有料会員のみ */}
          <AxisBadge badge={badge}/>
          {!open&&parsed?.summary&&(
            <p style={{fontSize:11,color:"#64748b",lineHeight:1.6,margin:"4px 0 0",
              display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden"}}>
              {parsed.summary}
            </p>
          )}
        </div>
        <span style={{color:accentColor,fontSize:12,flexShrink:0,display:"inline-block",
          transform:open?"rotate(180deg)":"none",transition:"transform 0.2s",marginTop:6}}>▼</span>
      </button>
      {open&&(
        <div style={{borderTop:`1px solid ${BORDER}`,padding:"12px 16px 16px"}}>
          {isBeginner&&!hasBeginnerReport?(
            <div style={{backgroundColor:"#fffbeb",borderRadius:10,padding:"14px",border:"1px solid #fde68a",textAlign:"center"}}>
              <p style={{fontSize:12,color:"#92400e",lineHeight:1.8,margin:0}}>📖 この項目の初心者向け解説は、現在準備中です。<br/>もう少しお待ちください。</p>
            </div>
          ):isBeginner&&hasBeginnerReport?(
            <div style={{backgroundColor:"white",borderRadius:12,padding:"16px",border:`1px solid ${BORDER}`}}>
              <MarkdownReport text={report} beginner/>
            </div>
          ):hasReport?(
            <div style={{backgroundColor:"white",borderRadius:10,padding:"12px",border:`1px solid ${BORDER}`}}>
              <MarkdownReport text={report}/>
            </div>
          ):(
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              <div style={{backgroundColor:LIGHT,borderRadius:10,padding:"10px 12px",border:`1px solid ${BORDER}`}}>
                <div style={{fontWeight:900,fontSize:10,color:TTEXT,marginBottom:4}}>💡 なぜ重要か</div>
                <p style={{fontSize:11,color:"#475569",lineHeight:1.7,whiteSpace:"pre-wrap"}}>{item.why_matters}</p>
              </div>
              <div style={{backgroundColor:"white",borderRadius:10,padding:"10px 12px",border:`1px solid ${BORDER}`}}>
                <div style={{fontWeight:900,fontSize:10,color:TTEXT,marginBottom:4}}>📋 詳細分析</div>
                <p style={{fontSize:11,color:"#475569",lineHeight:1.7,whiteSpace:"pre-wrap"}}>{item.description}</p>
              </div>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
                <div style={{backgroundColor:"#f0fdf4",borderRadius:10,padding:"8px 10px",border:"1px solid #bbf7d0"}}>
                  <div style={{fontWeight:900,fontSize:9,color:"#15803d",marginBottom:3}}>✅ 総評</div>
                  <p style={{fontSize:11,color:"#0d3d40",lineHeight:1.6}}>{item.verdict}</p>
                </div>
                <div style={{backgroundColor:"#fffbeb",borderRadius:10,padding:"8px 10px",border:"1px solid #fde68a"}}>
                  <div style={{fontWeight:900,fontSize:9,color:"#92400e",marginBottom:3}}>📄 確認書類</div>
                  <p style={{fontSize:11,color:"#0d3d40",lineHeight:1.6}}>{item.doc_guide}</p>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ScenarioCard({s}:{s:Scenario}) {
  const [open,setOpen]=useState(false);
  const isUp=s.verdict==="強気",isDown=s.verdict==="弱気";
  const vs=isUp?{bg:"#f0fdf4",text:"#15803d",border:"#bbf7d0"}:isDown?{bg:"#fef2f2",text:"#b91c1c",border:"#fecaca"}:{bg:"#fffbeb",text:"#92400e",border:"#fde68a"};
  const icon=isUp?<ArrowUpRight size={11}/>:isDown?<ArrowDownRight size={11}/>:<Minus size={11}/>;
  return (
    <div style={{borderRadius:10,overflow:"hidden",border:`1px solid ${vs.border}`}}>
      <button onClick={()=>setOpen(!open)} style={{width:"100%",display:"flex",alignItems:"center",gap:6,padding:"8px 12px",backgroundColor:vs.bg,textAlign:"left",cursor:"pointer",border:"none"}}>
        <span style={{fontWeight:900,fontSize:10,padding:"2px 8px",borderRadius:20,backgroundColor:"white",color:vs.text,border:`1px solid ${vs.border}`,flexShrink:0,whiteSpace:"nowrap"}}>{s.verdict}</span>
        <div style={{flex:1,minWidth:0,overflow:"hidden",whiteSpace:"nowrap"}}>
          <div style={{display:"flex",alignItems:"center",gap:4,fontWeight:900,fontSize:11,color:vs.text}}>
            {icon}{s.name||s.verdict}
          </div>
        </div>
        <span style={{fontWeight:900,fontSize:12,color:vs.text,flexShrink:0}}>{s.vsIpo}</span>
        <span style={{fontWeight:900,fontSize:10,padding:"2px 6px",borderRadius:20,backgroundColor:"white",color:vs.text,border:`1px solid ${vs.border}`,marginLeft:4,flexShrink:0}}>{s.prob}</span>
        <span style={{color:vs.text,fontSize:10,flexShrink:0,display:"inline-block",transform:open?"rotate(90deg)":"none"}}>▶</span>
      </button>
      {open&&(
        <div style={{backgroundColor:"white",borderTop:`1px solid ${vs.border}`,padding:"10px 12px"}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <div>
              <div style={{fontSize:10,fontWeight:900,color:"#15803d",marginBottom:4,display:"flex",alignItems:"center",gap:3}}><ArrowUpRight size={9}/>好材料</div>
              {(s.positives||[]).map((p,i)=><div key={i} style={{fontSize:10,color:"#475569",display:"flex",gap:4,marginBottom:2}}><span style={{color:"#22c55e",flexShrink:0}}>✓</span>{p}</div>)}
            </div>
            <div>
              <div style={{fontSize:10,fontWeight:900,color:"#ef4444",marginBottom:4,display:"flex",alignItems:"center",gap:3}}><ArrowDownRight size={9}/>リスク</div>
              {(s.negatives||[]).map((n,i)=><div key={i} style={{fontSize:10,color:"#475569",display:"flex",gap:4,marginBottom:2}}><span style={{color:"#f87171",flexShrink:0}}>✕</span>{n}</div>)}
            </div>
          </div>
          {s.conclusion&&(
            <div style={{backgroundColor:vs.bg,borderRadius:8,padding:"8px 10px",border:`1px solid ${vs.border}`,fontSize:10,color:"#475569",lineHeight:1.6}}>
              <span style={{fontWeight:900,color:vs.text}}><Info size={8} style={{display:"inline",marginRight:3}}/>要点：</span>{s.conclusion}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NotifyModal({company,userId,onClose}:{company:IpoCompany;userId:string|null;onClose:()=>void}) {
  const [settings,setSettings]=useState({notify_listing:true,notify_bb:true,notify_lockup_90:false,notify_lockup_180:false,method_email:true});
  const [status,setStatus]=useState<"idle"|"saving"|"done"|"error"|"needsPlan">("idle");
  const toggle=(k:keyof typeof settings)=>setSettings(p=>({...p,[k]:!p[k]}));
  const save=async()=>{
    setStatus("saving");
    const res=await fetch("/ipo-jp/api/notification",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({user_id:userId??"guest",company_id:company.id,...settings})});
    if(!userId){setStatus("needsPlan");return;}
    const data=await res.json();
    if(data.needsPlan){setStatus("needsPlan");return;}
    if(data.success){setStatus("done");}else{setStatus("error");}
  };
  return (
    <div style={{position:"fixed",inset:0,backgroundColor:"rgba(0,0,0,0.5)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
      <div style={{backgroundColor:"white",borderRadius:16,padding:24,maxWidth:360,width:"100%",border:`2px solid ${PRIMARY}`}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
          <div style={{fontWeight:900,fontSize:16,color:DARK}}>🔔 通知設定</div>
          <button onClick={onClose} style={{background:"none",border:"none",cursor:"pointer",fontSize:18,color:"#94a3b8"}}>✕</button>
        </div>
        <div style={{fontSize:13,fontWeight:700,color:DARK,marginBottom:4}}>{company.name}</div>
        {status==="needsPlan"&&(
          <div style={{backgroundColor:"#fffbeb",border:"1px solid #fde68a",borderRadius:10,padding:12,marginBottom:12,fontSize:12,color:"#92400e"}}>
            {/* 2026/9/12改修: 「ログインが必要」とだけ表示すると、通知機能そのものが
                有料なのか無料会員登録だけで使えるのかが伝わらなかったため、
                「登録は無料・実際の配信にはB以上のプランが必要」の2段階を明示する
                文言に変更(サイト全体のフリー/有料導線見直しの一環)。 */}
            {!userId
              ? <>通知の設定にはまず<strong>無料会員登録</strong>（ログインのみ・課金不要）が必要です。登録後、<strong>B 分析見放題＋通知プラン（¥3,890/月）</strong>以上に加入すると配信が始まります。<a href="/ipo-jp/auth" style={{display:"block",marginTop:6,color:PRIMARY,fontWeight:700}}>無料会員登録・ログイン →</a></>
              : <>通知の配信には<strong>B 分析見放題＋通知プラン（¥3,890/月）</strong>以上への加入が必要です。<a href="/ipo-jp" style={{display:"block",marginTop:6,color:PRIMARY,fontWeight:700}}>プランを確認する →</a></>
            }
          </div>
        )}
        {status==="done"&&(
          <div style={{backgroundColor:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:10,padding:12,marginBottom:12,fontSize:12,color:"#15803d"}}>
            ✅ 通知設定を保存しました！毎週金曜18時にお知らせします。
          </div>
        )}
        {status!=="needsPlan"&&status!=="done"&&(
          <>
            <div style={{fontSize:11,color:"#64748b",marginBottom:12}}>通知を受け取るイベントを選択してください（前週金曜18時送信）</div>
            {([["notify_listing","🔴 上場日"],["notify_bb","🟦 BB開始日"],["notify_lockup_90","🔓 ロックアップ90日解除"],["notify_lockup_180","🔓 ロックアップ180日解除"]] as [keyof typeof settings,string][]).map(([k,label])=>(
              <div key={k} onClick={()=>toggle(k)} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"10px 0",borderBottom:"1px solid #f1f5f9",cursor:"pointer"}}>
                <span style={{fontSize:12,color:DARK}}>{label}</span>
                <div style={{width:36,height:20,borderRadius:10,backgroundColor:settings[k]?PRIMARY:"#e2e8f0",position:"relative",transition:"background 0.2s"}}>
                  <div style={{position:"absolute",top:2,left:settings[k]?18:2,width:16,height:16,borderRadius:"50%",backgroundColor:"white",transition:"left 0.2s"}}/>
                </div>
              </div>
            ))}
            <button onClick={save} disabled={status==="saving"} style={{width:"100%",marginTop:16,padding:"12px",backgroundColor:PRIMARY,color:"white",border:"none",borderRadius:10,fontWeight:900,fontSize:14,cursor:"pointer"}}>
              {status==="saving"?"保存中...":"通知を設定する"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* 参考資料セクションの見出し（超短期・短期・長期の3分類、実践的法則ページと世界観を統一） */
/* 「詳細分析 深掘りレポート」ヘッダーと同じPRIMARYグリーンで統一し、アイコン背景だけをアクセントカラーで差し替える */
// 2026/9/4追加: 「ビジネスモデル(儲けの手法・からくり)」「上場までのストーリー」
// 「競合との違い」の3要素。無料公開・折りたたみ式。有料のスコア分析(AI分析要約以降)
// より上に配置し、読んだ人がさらに続き(有料部分)も読みたくなる導線として機能させる。
// データはipo_companies.analysis_deep_dive(jsonb)に保存され、管理画面の新STEPで
// 生成する(EDINETデータのみ・ビジネスモデル/ストーリーと、既存の市場・競合情報を
// 使う競合との違い、の2つの独立したAI呼び出しに分けて生成されるため、
// 3つのうち一部だけ生成済み、ということもありうる)。
function DeepDiveAccordionItem({icon,title,text,accent,defaultOpen=false}:{icon:string;title:string;text:string;accent:string;defaultOpen?:boolean}) {
  const [open,setOpen]=useState(defaultOpen);
  return (
    <div style={{borderRadius:10,overflow:"hidden",border:`1px solid ${BORDER}`,marginBottom:8}}>
      <button onClick={()=>setOpen(o=>!o)} style={{width:"100%",display:"flex",alignItems:"center",gap:8,
        padding:"12px 14px",backgroundColor:open?accent:LIGHT,textAlign:"left",cursor:"pointer",border:"none"}}>
        <span style={{fontSize:16,flexShrink:0}}>{icon}</span>
        <span style={{flex:1,fontWeight:900,fontSize:13,color:open?"#ffffff":DARK}}>{title}</span>
        <span style={{fontSize:11,flexShrink:0,color:open?"#ffffff":TTEXT,transition:"transform 0.2s",
          display:"inline-block",transform:open?"rotate(180deg)":"none"}}>▼</span>
      </button>
      {open&&(
        <div style={{backgroundColor:"white",padding:"14px 16px"}}>
          {text.split(/\n\n+/).map((para,i)=>(
            <p key={i} style={{fontSize:13,color:"#334155",lineHeight:2,margin:i===0?"0 0 12px":"12px 0"}}>{renderInline(para.trim())}</p>
          ))}
        </div>
      )}
    </div>
  );
}

function DeepDiveSection({deepDive}:{deepDive:any}) {
  if(!deepDive) return null;
  const items:{icon:string;title:string;text:string;accent:string}[]=[];
  if(deepDive.business_model) items.push({icon:"💼",title:"ビジネスモデル（儲けの仕組み）",text:deepDive.business_model,accent:"#0d4f52"});
  if(deepDive.story) items.push({icon:"📖",title:"上場までのストーリー",text:deepDive.story,accent:"#7c3aed"});
  if(deepDive.competitor_diff) items.push({icon:"⚖️",title:"競合企業との違い",text:deepDive.competitor_diff,accent:"#db2777"});
  if(items.length===0) return null;
  return (
    <Card>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:6,marginBottom:4}}>
        <div style={{display:"flex",alignItems:"center",gap:6}}>
          <Info size={14} color={PRIMARY}/>
          <span style={{fontWeight:900,fontSize:14,color:DARK}}>この銘柄をもっと知る</span>
        </div>
        {!SHOWCASE_MODE&&<span style={{fontSize:10,fontWeight:900,padding:"3px 10px",borderRadius:20,backgroundColor:"#dcfce7",color:"#15803d"}}>🆓 無料公開</span>}
      </div>
      <p style={{fontSize:11,color:"#64748b",lineHeight:1.7,margin:"0 0 12px"}}>
        タップして開くと、この会社が「どう儲けているか」「なぜ今上場するのか」「競合とどう違うのか」を読めます。
      </p>
      {items.map((it,i)=>(
        <DeepDiveAccordionItem key={it.title} icon={it.icon} title={it.title} text={it.text} accent={it.accent} defaultOpen={false}/>
      ))}
    </Card>
  );
}

// 2026/9/12追加: 9軸分析(目論見書ベース)が財務不安要素に偏りがちという相談を受け、
// STEP8内でWeb検索して生成した「差別化・強み・優位性」の文章を9軸長期区分の末尾に
// 追加表示するためのカード。既存のDeepDiveSection(無料公開)とは異なり、このカードは
// 9軸長期のitems.length>0のときだけ呼ばれる箇所に置くことで有料会員限定にしている
// (無料ユーザー分はpage.tsx側でanalysis_deep_dive.long_term_strength自体を取り除いて
// 渡している)。誠実に書く方針のため煽り文句は無く、事実ベースの範囲にとどめている。
function LongTermStrengthCard({text}:{text:string}) {
  if(!text) return null;
  return (
    <div style={{margin:"10px 14px 14px",padding:"14px 16px",borderRadius:10,
      backgroundColor:"#faf5ff",border:"1px solid #e9d5ff"}}>
      <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:8}}>
        <span style={{fontSize:15,lineHeight:1}}>🌟</span>
        <span style={{fontWeight:900,fontSize:13,color:"#6b21a8"}}>この会社の強み・差別化ポイント</span>
      </div>
      {text.split(/\n\n+/).map((para,i)=>(
        <p key={i} style={{fontSize:12,color:"#334155",lineHeight:1.9,margin:i===0?"0 0 10px":"10px 0"}}>{renderInline(para.trim())}</p>
      ))}
      <p style={{fontSize:9,color:"#a78bfa",margin:"6px 0 0"}}>※ AIによるWeb調査をもとにした情報整理であり、投資助言ではありません</p>
    </div>
  );
}

function ReferenceGroupHeader({icon,order,title,subtitle,accent}:{icon:string;order:string;title:string;subtitle:string;accent:string}) {
  return (
    <div style={{display:"flex",alignItems:"center",gap:12,margin:"28px 0 4px",padding:"14px 16px",
      borderRadius:12,backgroundColor:PRIMARY,borderLeft:`6px solid ${accent}`}}>
      <div style={{width:40,height:40,borderRadius:10,backgroundColor:accent,display:"flex",
        alignItems:"center",justifyContent:"center",flexShrink:0}}>
        <span style={{fontSize:20,lineHeight:1}}>{icon}</span>
      </div>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontWeight:900,fontSize:11,color:accent,letterSpacing:"0.02em",marginBottom:2}}>【参考資料{order}】</div>
        <div style={{fontWeight:900,fontSize:15,color:DARK,lineHeight:1.3}}>{title}</div>
        <div style={{fontSize:10,color:MID,marginTop:3}}>{subtitle}</div>
      </div>
      <a href="/ipo-jp/ipo-guide" style={{fontSize:10,color:accent,textDecoration:"none",fontWeight:700,
        whiteSpace:"nowrap",flexShrink:0,border:`1px solid ${accent}`,borderRadius:20,padding:"4px 10px",
        backgroundColor:"rgba(255,255,255,0.7)"}}>
        法則を読む →
      </a>
    </div>
  );
}

// 2026/9/12新設: 「この銘柄をマイページにお気に入り登録する」機能。公募価格が未確定の
// 上場前の銘柄でも使える軽量なブックマーク(virtual_investmentsと違い、価格確定を待たずに
// 「気になる」段階から登録できる)。無料会員でも利用可(api/favorite-companies参照)。
function FavoriteCompanyButton({companyId,userId}:{companyId:string;userId:string|null}) {
  const [status,setStatus]=useState<"loading"|"idle"|"saved"|"saving"|"removing">("loading");

  useEffect(()=>{
    if(!userId){ setStatus("idle"); return; }
    let cancelled=false;
    fetch(`/ipo-jp/api/favorite-companies?companyId=${companyId}`)
      .then(r=>r.json())
      .then(d=>{ if(!cancelled) setStatus(d.favorited?"saved":"idle"); })
      .catch(()=>{ if(!cancelled) setStatus("idle"); });
    return ()=>{ cancelled=true; };
  },[userId,companyId]);

  if(!userId){
    return (
      <a href="/ipo-jp/auth" style={{fontSize:11,fontWeight:700,color:"white",textDecoration:"none",backgroundColor:"rgba(255,255,255,0.2)",border:"1px solid rgba(255,255,255,0.5)",borderRadius:20,padding:"6px 12px",display:"inline-flex",alignItems:"center",gap:4}}>
        {/* 2026/9/12改修: 「ログインしてお気に入り登録」だけだと、課金が必要だと
            誤解されうるため、無料でできることを明示する文言に変更(サイト全体の
            フリー/有料導線見直しの一環)。 */}
        ☆ 無料登録でお気に入り登録
      </a>
    );
  }

  const handleClick=async()=>{
    if(status==="saved"){
      setStatus("removing");
      try{
        await fetch(`/ipo-jp/api/favorite-companies?companyId=${companyId}`,{method:"DELETE"});
        setStatus("idle");
      }catch{ setStatus("saved"); }
    }else{
      setStatus("saving");
      try{
        await fetch("/ipo-jp/api/favorite-companies",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({companyId})});
        setStatus("saved");
      }catch{ setStatus("idle"); }
    }
  };

  return (
    <button onClick={handleClick} disabled={status==="loading"||status==="saving"||status==="removing"}
      style={{fontSize:11,fontWeight:700,color:status==="saved"?"#78350f":"white",backgroundColor:status==="saved"?"#fef3c7":"rgba(255,255,255,0.2)",border:`1px solid ${status==="saved"?"#f59e0b":"rgba(255,255,255,0.5)"}`,borderRadius:20,padding:"6px 12px",display:"inline-flex",alignItems:"center",gap:4,cursor:status==="loading"?"default":"pointer"}}>
      {status==="saved" ? "★ マイページのお気に入り銘柄に登録済み" : status==="saving" ? "登録中..." : status==="removing" ? "解除中..." : "☆ この銘柄をマイページにお気に入り登録する"}
    </button>
  );
}

// 2026/9/6新設: 「100万円投資シミュレーション」機能。上のシナリオ別試算テーブルは
// AIが目論見書から予測した"仮想"レンジだが、こちらは公募価格で実際に100万円ぶん
// 購入したと仮定し、上場後の"本物の"株価(Yahoo Financeから毎日取得・
// src/app/api/cron/track-stock-price/route.ts)を追跡し続ける、ユーザーごとに
// 永続する仕組み。マイページに一覧表示することで再訪動機を作る狙い。
function VirtualInvestmentTracker({companyId,ipoPrice,userId}:{companyId:string;ipoPrice:number;userId:string|null}) {
  const [status,setStatus]=useState<"idle"|"loading"|"added"|"already"|"error">("idle");
  const [errorMsg,setErrorMsg]=useState<string|null>(null);

  async function handleAdd() {
    setStatus("loading");
    setErrorMsg(null);
    try {
      const res=await fetch("/ipo-jp/api/portfolio",{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({companyId}),
      });
      const body=await res.json();
      if(!res.ok){
        setErrorMsg(body.error??"追加に失敗しました");
        setStatus("error");
        return;
      }
      setStatus(body.alreadyExists?"already":"added");
    } catch {
      setErrorMsg("通信エラーが発生しました");
      setStatus("error");
    }
  }

  const shares=1000000/ipoPrice;

  return (
    <div style={{marginTop:12,padding:"16px",borderRadius:12,backgroundColor:"#f0fafa",border:`1px solid ${BORDER}`}}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
        <span style={{fontSize:16}}>🧪</span>
        <div style={{fontWeight:900,fontSize:14,color:DARK}}>もし実際に100万円投資していたら</div>
      </div>
      <p style={{fontSize:11,color:"#64748b",lineHeight:1.7,margin:"0 0 12px"}}>
        公募価格(¥{ipoPrice.toLocaleString()})で100万円ぶん(約{shares.toFixed(0)}株相当)を購入したと仮定し、実際の株価の値動きを毎日追跡します。マイページでいつでも現在の評価額・損益（基準額100万円からの＋○○％／－○○％表示つき）を確認できます。これは仮定にもとづく参考の計算であり、将来の成果を保証するものではありません。
      </p>

      {!userId ? (
        <>
          <a href="/ipo-jp/auth" style={{display:"inline-block",padding:"10px 20px",backgroundColor:PRIMARY,borderRadius:20,color:"white",fontWeight:900,fontSize:12,textDecoration:"none"}}>
            無料登録して追跡を始める
          </a>
          {/* 2026/9/12改修: 「ログインして追跡を始める」だけでは課金要否が伝わらず離脱に
              つながりうるため、無料会員登録だけで使える機能であることを明示(サイト全体の
              フリー/有料導線見直しの一環)。 */}
          <p style={{fontSize:10,color:"#64748b",margin:"8px 0 0"}}>※ 無料会員登録（メールアドレスのみ・課金不要）でご利用いただけます</p>
        </>
      ) : status==="added" ? (
        <div style={{fontSize:12,color:"#15803d",fontWeight:700}}>
          ✅ ポートフォリオに追加しました。<a href="/ipo-jp/mypage" style={{color:"#15803d",textDecoration:"underline"}}>マイページ</a>で値動きを確認できます。
        </div>
      ) : status==="already" ? (
        <div style={{fontSize:12,color:"#0369a1",fontWeight:700}}>
          すでに追跡中です。<a href="/ipo-jp/mypage" style={{color:"#0369a1",textDecoration:"underline"}}>マイページ</a>で確認できます。
        </div>
      ) : (
        <>
          <button
            onClick={handleAdd}
            disabled={status==="loading"}
            style={{display:"inline-flex",alignItems:"center",gap:6,padding:"10px 20px",backgroundColor:PRIMARY,borderRadius:20,border:"none",cursor:status==="loading"?"default":"pointer",boxShadow:"0 2px 8px rgba(102,195,198,0.3)"}}>
            <span style={{fontSize:14}}>🧪</span>
            <span style={{fontSize:12,color:"white",fontWeight:900}}>{status==="loading"?"追加中...":"100万円投資したと仮定して追跡開始"}</span>
          </button>
          {status==="error" && errorMsg && (
            <div style={{marginTop:8,fontSize:11,color:"#b91c1c"}}>{errorMsg}</div>
          )}
        </>
      )}
    </div>
  );
}

export default function AnalysisClient({company,initialAnalysis,visualizationData,allCompanies,hasAccess=true,level="expert",keyFacts,latestNews}:{latestNews?:LatestNewsEntry[];company:IpoCompany;initialAnalysis:Analysis|null;visualizationData?:any;allCompanies?:any[];hasAccess?:boolean;level?:"expert"|"beginner";keyFacts?:KeyFactsData}) {
  const [analysis]=useState<Analysis|null>(initialAnalysis);
  const [scenTab,setScenTab]=useState<"short"|"long">("short");
  const [showNotify,setShowNotify]=useState(false);
  const [userId,setUserId]=useState<string|null>(null);
  // 2026/9/12新設: 「あなたの投資スタイル、どのタイプですか？」を実際の1問ミニクイズに変更。
  // 選んだタイプに応じて、対応する9軸グループ(超短期/短期/長期)まで自動スクロールする。
  const [quizAnswer,setQuizAnswer]=useState<"ultra_short"|"short"|"long"|null>(null);
  // 2026/9/12改修: 無料/有料の境目が、詳細分析の直前(下までスクロールしないと分からない)
  // にしか出ておらず分かりにくかったため、タイトルカードに「今この銘柄が読めるかどうか」を
  // 一目で示すバッジを追加(サイト全体のフリー/有料導線見直しの一環)。
  const isFreeCompany = allCompanies?.find(c=>c.id===company.id)?.is_free ?? false;

  useEffect(()=>{
    const supabase=createSupabaseBrowserClient();
    supabase.auth.getSession().then(({data})=>{
      setUserId(data.session?.user?.id??null);
    });
  },[]);

  // 2026/12/27追加(サイト分析の改善): 銘柄の分析レポートが開かれた回数をGA4に記録する
  // (どの銘柄が読まれているか・無料で読めた/読めなかったかの把握用)
  useEffect(()=>{
    trackEvent("view_analysis",{ticker:(company as any).ticker??"",level,has_access:hasAccess});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[company.id]);

  if(!analysis) return (
    <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",backgroundColor:"#eef9f9"}}>
      <div style={{textAlign:"center",padding:24}}>
        <AlertTriangle size={32} color="#f59e0b" style={{margin:"0 auto 12px"}}/>
        <p style={{fontWeight:700,color:"#475569"}}>分析データを取得できませんでした</p>
        <a href="/ipo-jp" style={{display:"inline-block",marginTop:16,padding:"8px 16px",borderRadius:10,
          backgroundColor:PRIMARY,color:"white",fontWeight:700,fontSize:13,textDecoration:"none"}}>← トップへ戻る</a>
      </div>
    </div>
  );

  const score=analysis.total_score||65;
  const grade=analysis.grade||"B";
  const axes=analysis.axes||{ultra_short:[],short:[],long:[]};
  // 2026/9/26追加: 独自AIナインクロスの独自試算(毎日のcron /api/cron/nine-cross で計算・保存)。
  // analysis_market(=market_data)の中にあり、有料会員でない場合はpage.tsxでそもそも送られない。
  const nineCross=(analysis as any).market_data?.nine_cross??null;
  const insights=analysis.insights||[];
  const scenarios_short=(analysis as any).scenarios_short||(analysis as any).scenarios||[];
  const scenarios_long=(analysis as any).scenarios_long||[];

  const allAxesFlat=[...(axes.ultra_short||[]),...(axes.short||[]),...(axes.long||[])];
  const radarData=ALL_AXIS_ORDER.map(id=>{
    const found=allAxesFlat.find(x=>x.id===id);
    const sc=Math.max(0,Math.min(100,found?.score??0));
    return {
      id,
      metric:ALL_AXIS_SHORT[id]||id,
      fullLabel:ALL_AXIS_LABELS[id]||id,
      value:sc,
      grade:found?.grade||(sc>=80?"A":sc>=65?"B":sc>=50?"C":sc>=35?"D":"E"),
    };
  });

  const GROUPS=[
    {key:"ultra_short" as const,label:"超短期",sub:"初値売り・当日トレード",icon:"⚡",color:"#ef4444",bg:"#fee2e2",anchor:"ultra"},
    {key:"short"       as const,label:"短期",  sub:"数週間〜数ヶ月",        icon:"📈",color:"#d97706",bg:"#fef3c7",anchor:"short"},
    {key:"long"        as const,label:"長期",  sub:"数年〜",                icon:"🏛",color:"#7c3aed",bg:"#ede9fe",anchor:"long"},
  ];

  const wrap:React.CSSProperties={maxWidth:720,margin:"0 auto",padding:"0 16px"};

   // 需給・VC分析（超短期ブロック用）の中身を関数化
   const renderSupplyDemand=()=>{
    const sd=(company as any).structured_data;
    const lockupPeriod=sd?.ipo_details?.lockup_period||"上場後180日";
    const floatRatio=sd?.ipo_details?.float_ratio||"参考値";
    const lockup90Date=(company as any).lockup_90_date??null;
    const lockup180Date=(company as any).lockup_180_date??null;
    const shareholders:any[]=sd?.shareholders||[];
    const valid=(Array.isArray(shareholders)?shareholders:[]).filter((s:any)=>parseFloat(String(s.ratio||'0').replace('%',''))>0);
    // VC・事業会社の合計保有比率を、解除後の売り圧力注意喚起に使う
    const vcRatio=valid.length>0
      ? valid.filter((s:any)=>s.type==="VC"||s.type==="事業会社").reduce((sum:number,s:any)=>sum+parseFloat(String(s.ratio||'0').replace('%','')),0)
      : null;
    const colors=["#f87171","#fb923c","#facc15","#4ade80","#60a5fa"];
    const chart=valid.length>0
      ?valid.slice(0,4).map((s:any,i:number)=>({label:s.name||`株主${i+1}`,pct:parseFloat(String(s.ratio||'0').replace('%','')),color:colors[i],lockup:s.lockup==="有"?"ロックアップあり":"上場時より流通"}))
      :[{label:"創業者・役員",pct:50,color:"#f87171",lockup:lockupPeriod},{label:"その他株主",pct:35,color:"#fb923c",lockup:"各種条件あり"},{label:"一般投資家（公募）",pct:15,color:"#4ade80",lockup:"上場時より流通"}];
    const sz=160,cx=80,cy=80,r=60,ir=36;
    let ang=-Math.PI/2;
    const slices=chart.map((d:any)=>{const a=2*Math.PI*(d.pct/100);const x1=cx+r*Math.cos(ang),y1=cy+r*Math.sin(ang),x2=cx+r*Math.cos(ang+a),y2=cy+r*Math.sin(ang+a),ix1=cx+ir*Math.cos(ang),iy1=cy+ir*Math.sin(ang),ix2=cx+ir*Math.cos(ang+a),iy2=cy+ir*Math.sin(ang+a),lg=a>Math.PI?1:0,path=`M ${ix1} ${iy1} L ${x1} ${y1} A ${r} ${r} 0 ${lg} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${ir} ${ir} 0 ${lg} 0 ${ix1} ${iy1} Z`;ang+=a;return{...d,path};});
    return(
      <Card>
        {/* 2026/9/16改修: スマホ幅で見出しバッジ・株主構成の凡例テキストが極端に狭い列に
            押し込められ、日本語が1文字ずつ縦に改行される不具合(flexboxの子要素がCJKテキストの
            改行可能性を利用して極小幅まで縮んでしまう罠、Footer.tsx等と同種)が発生していた。
            対応として、①バッジ類にflexShrink:0+whiteSpace:nowrapを付け縮まないようにし、
            ②チャート行にflexWrap:"wrap"を付け、幅が足りない時は凡例がチャートの下に回り込む
            (横に押し込められない)ようにし、③凡例列にminWidth(200px)を設定して、それ以上は
            縮まず通常の複数文字ずつの折り返しになるようにした。 */}
        <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:10,flexWrap:"wrap"}}>
          <Shield size={14} color="#ef4444" style={{flexShrink:0}}/>
          {/* 2026/9/14改修(追記⑩): 「流動性」「ロックアップ」「VC売却懸念」という
              投資家が検索で使う語句を見出しに明示。狭い固定幅チップ(ALL_AXIS_LABELS等)は
              レイアウト崩れのリスクがあるため触らず、この余白のある見出し側で対応した。 */}
          <span style={{fontWeight:900,fontSize:14,color:"#1e293b"}}>需給・VC分析（流動性・ロックアップ・VC売却懸念）</span>
          <span style={{fontSize:9,color:"#94a3b8",backgroundColor:"#f1f5f9",padding:"2px 6px",borderRadius:10,flexShrink:0,whiteSpace:"nowrap"}}>参考値</span>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:16,marginBottom:10,flexWrap:"wrap"}}>
          <svg width={sz} height={sz} style={{flexShrink:0}}>
            {slices.map((s:any,i:number)=><path key={i} d={s.path} fill={s.color} stroke="white" strokeWidth={2}/>)}
            <text x={cx} y={cy-6} textAnchor="middle" fontSize={9} fill="#64748b">株主構成</text>
            <text x={cx} y={cy+8} textAnchor="middle" fontSize={9} fill="#64748b">{valid.length>0?"(実データ)":"(概算)"}</text>
          </svg>
          <div style={{flex:1,minWidth:200,display:"flex",flexDirection:"column",gap:6}}>
            {chart.map((d:any,i:number)=>(
              <div key={i} style={{display:"flex",alignItems:"center",gap:6}}>
                <div style={{width:10,height:10,borderRadius:2,backgroundColor:d.color,flexShrink:0}}/>
                <div style={{flex:1}}><div style={{fontSize:10,fontWeight:700,color:"#475569"}}>{d.label}</div><div style={{fontSize:9,color:"#94a3b8"}}>{d.lockup}</div></div>
                <span style={{fontSize:11,fontWeight:900,color:"#1e293b",flexShrink:0,whiteSpace:"nowrap"}}>{valid.length>0?`${d.pct}%`:"目論見書参照"}</span>
              </div>
            ))}
            {valid.length===0&&shareholders.length>0&&(
              <div style={{fontSize:9,color:"#94a3b8",padding:"4px 6px",backgroundColor:"#f8fafc",borderRadius:6}}>
              主要株主：{(Array.isArray(shareholders)?shareholders:[]).slice(0,3).map((s:any)=>s.name).filter(Boolean).join('、')}
              </div>
            )}
          </div>
        </div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:6}}>
          {[{label:"流通比率",val:floatRatio,c:"#d97706"},{label:"ロックアップ",val:lockupPeriod.replace("上場後","").replace("間",""),c:"#ef4444"},{label:"売り圧力",val:valid.length>0&&parseFloat(String(valid[valid.length-1]?.ratio||'0').replace('%',''))<=20?"低":"参考値",c:"#475569"}].map(({label,val,c})=>(
            <div key={label} style={{backgroundColor:"#f8fafc",borderRadius:8,padding:"6px",textAlign:"center",border:"1px solid #e2e8f0"}}>
              <div style={{fontSize:9,fontWeight:700,color:c,marginBottom:2}}>{label}</div>
              <div style={{fontSize:11,fontWeight:900,color:"#1e293b"}}>{val}</div>
            </div>
          ))}
        </div>
        <LockupTimeline lockupPeriod={lockupPeriod} lockup90Date={lockup90Date} lockup180Date={lockup180Date} vcRatio={vcRatio}/>
      </Card>
    );
  };

  // 競合他社 財務比較（長期ブロック用）の中身を関数化
  const renderCompetitorFinancials=()=>{
    const cf=(analysis as any).market_data?.competitor_financials;
    if(!cf||!cf.length) return null;
    const valid=cf.filter((c:any)=>!c.error&&(c.revenue!=null||c.net_profit!=null));
    if(!valid.length) return null;
    const sd=(company as any).structured_data;
    const km=sd?.key_metrics;
    const latestKm=Array.isArray(km)&&km.length>0?km[km.length-1]:null;
    const parseJpNum=(s:string|null|undefined)=>{
      if(!s) return null;
      const neg=s.includes("△")||s.includes("-");
      const n=parseFloat(s.replace(/[△▲\-,△円千万億]/g,"").replace(/,/g,""));
      if(isNaN(n)) return null;
      return neg?-n:n;
    };
    const toOku=(sen:number|null)=>sen==null?null:Math.round(sen/10000)/10;
    const ownRevenue=toOku(parseJpNum(latestKm?.revenue));
    const ownProfit=toOku(parseJpNum(latestKm?.ordinary_profit));
    const ownNetProfit=toOku(parseJpNum(latestKm?.net_profit));
    const ownFiscalYear=latestKm?.period??null;
    return (
      <Card>
        <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:12}}>
          <BarChart2 size={14} color="#7c3aed"/>
          <span style={{fontWeight:900,fontSize:14,color:DARK}}>競合他社 財務比較</span>
          <span style={{fontSize:9,color:"#94a3b8",backgroundColor:"#f1f5f9",padding:"2px 6px",borderRadius:10}}>有価証券報告書より</span>
        </div>
        <div style={{overflowX:"auto"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
            <thead>
              <tr style={{backgroundColor:LIGHT}}>
                <th style={{padding:"8px 10px",textAlign:"left",fontWeight:900,color:TTEXT,fontSize:10,borderBottom:`1px solid ${BORDER}`}}>企業名</th>
                <th style={{padding:"8px 10px",textAlign:"right",fontWeight:900,color:TTEXT,fontSize:10,borderBottom:`1px solid ${BORDER}`}}>売上高</th>
                <th style={{padding:"8px 10px",textAlign:"right",fontWeight:900,color:TTEXT,fontSize:10,borderBottom:`1px solid ${BORDER}`}}>経常利益</th>
                <th style={{padding:"8px 10px",textAlign:"right",fontWeight:900,color:TTEXT,fontSize:10,borderBottom:`1px solid ${BORDER}`}}>当期純利益</th>
                <th style={{padding:"8px 10px",textAlign:"right",fontWeight:900,color:TTEXT,fontSize:10,borderBottom:`1px solid ${BORDER}`}}>PER</th>
                <th style={{padding:"8px 10px",textAlign:"right",fontWeight:900,color:TTEXT,fontSize:10,borderBottom:`1px solid ${BORDER}`}}>決算期</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{borderBottom:`1px solid ${BORDER}`,backgroundColor:PRIMARY+"22"}}>
                <td style={{padding:"8px 10px",fontWeight:900,color:DARK}}>🎯 {company.name}（IPO銘柄）</td>
                <td style={{padding:"8px 10px",textAlign:"right",fontWeight:700,color:"#1e293b"}}>{ownRevenue!=null?`${ownRevenue}億円`:"-"}</td>
                <td style={{padding:"8px 10px",textAlign:"right",fontWeight:700,color:"#1e293b"}}>{ownProfit!=null?`${ownProfit}億円`:"-"}</td>
                <td style={{padding:"8px 10px",textAlign:"right",fontWeight:700,color:"#1e293b"}}>{ownNetProfit!=null?`${ownNetProfit}億円`:"-"}</td>
                <td style={{padding:"8px 10px",textAlign:"right",fontWeight:700,color:"#1e293b"}}>
                  {(()=>{const ipoPrice=(company as any).ipo_price;const eps=parseJpNum(latestKm?.eps);return ipoPrice&&eps&&eps>0?`${Math.round(ipoPrice/eps*10)/10}倍`:"-";})()}
                </td>
                <td style={{padding:"8px 10px",textAlign:"right",color:"#64748b",fontSize:10}}>{ownFiscalYear||"目論見書参照"}</td>
              </tr>
              {valid.map((c:any,i:number)=>(
                <tr key={i} style={{borderBottom:`1px solid ${BORDER}`,backgroundColor:i%2===0?"white":LIGHT}}>
                  <td style={{padding:"8px 10px",fontWeight:700,color:DARK}}>{c.name}</td>
                  <td style={{padding:"8px 10px",textAlign:"right",color:"#1e293b"}}>{c.revenue!=null?`${c.revenue}億円`:"–"}</td>
                  <td style={{padding:"8px 10px",textAlign:"right",color:c.operating_profit>=0?"#15803d":"#ef4444"}}>{c.operating_profit!=null?`${c.operating_profit}億円`:"–"}</td>
                  <td style={{padding:"8px 10px",textAlign:"right",color:c.net_profit>=0?"#15803d":"#ef4444"}}>{c.net_profit!=null?`${c.net_profit}億円`:"–"}</td>
                  <td style={{padding:"8px 10px",textAlign:"right",color:"#1e293b"}}>{c.per!=null?`${c.per}倍`:"–"}</td>
                  <td style={{padding:"8px 10px",textAlign:"right",color:"#64748b",fontSize:10}}>{c.fiscal_year||"–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={{fontSize:10,color:"#94a3b8",marginTop:8,lineHeight:1.6}}>※ EDINETの有価証券報告書から自動取得。単位：億円（百万円未満切り捨て）</p>
      </Card>
    );
  };

  return (
    <div style={{backgroundColor:"#eef9f9",minHeight:"100vh",fontFamily:"'Noto Sans JP',sans-serif"}}>
     <div style={{display:"flex",alignItems:"center",gap:8,padding:"8px 16px",backgroundColor:"#e8f4f5",borderBottom:"1px solid #d0e8ea",flexWrap:"wrap"}}>
        {allCompanies && allCompanies.length > 0 && (
          <select onChange={e => { if(e.target.value) window.location.href=`/ipo-jp/analysis/${e.target.value}`; }}
            style={{fontSize:12,padding:"6px 8px",borderRadius:8,border:"1px solid #b3e8ea",color:"#0d4f52",backgroundColor:"white",cursor:"pointer",flex:"1 1 140px",minWidth:0}}>
            <option value="">他の銘柄を選ぶ</option>
            {allCompanies.map((c:any) => (
              <option key={c.id} value={c.ticker||c.id} selected={c.id===company.id}>{c.name}</option>
            ))}
          </select>
        )}
        <div style={{display:"flex",gap:8,flexShrink:0}}>
          {!SHOWCASE_MODE&&(
          <button onClick={()=>setShowNotify(true)} aria-label="通知設定"
            style={{display:"flex",alignItems:"center",justifyContent:"center",width:36,height:36,borderRadius:8,backgroundColor:"#0d4f52",border:"none",cursor:"pointer",color:"white",fontSize:15}}>
            🔔
          </button>
          )}
          {showNotify&&<NotifyModal company={company} userId={userId} onClose={()=>setShowNotify(false)}/>}
          <button
            aria-label="Xでシェア"
            onClick={() => {
              const grade = analysis?.grade ?? "B";
              const score = analysis?.total_score ?? 0;
              const text = `📊【IPO分析】${company.name}（${company.ticker ?? ""}）\n独自AIナインクロスの総合評価：${grade}ランク ${score}点/100点\n\n目論見書をAIが解析した詳細レポートはこちら👇\n#IPO #新規上場 #IPO投資`;
              const shareId = company.ticker ?? company.id;
              const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(`https://finance-tower.com/ipo-jp/analysis/${shareId}`)}`;
              window.open(url, "_blank");
            }}
            style={{display:"flex",alignItems:"center",justifyContent:"center",width:36,height:36,borderRadius:8,backgroundColor:"#000000",border:"none",cursor:"pointer",color:"white",fontSize:14,fontWeight:700}}
          >
            𝕏
          </button>
        </div>
      </div>

      <div style={{...wrap,paddingTop:12,paddingBottom:40,display:"flex",flexDirection:"column",gap:12}}>
        <div style={{borderRadius:16,overflow:"hidden",border:`2px solid ${PRIMARY}`}}>
          <div style={{backgroundColor:PRIMARY,padding:"16px 20px"}}>
            <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12}}>
              <div style={{flex:1,minWidth:0}}>
                <div style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap",marginBottom:8}}>
                  {!SHOWCASE_MODE&&(isFreeCompany
                    ? <span style={{fontWeight:900,fontSize:10,padding:"2px 8px",borderRadius:8,backgroundColor:"#dcfce7",color:"#15803d"}}>🆓 今月の無料公開銘柄</span>
                    : !hasAccess && <span style={{fontWeight:900,fontSize:10,padding:"2px 8px",borderRadius:8,backgroundColor:"#fef3c7",color:"#92400e"}}>🔒 詳細は有料会員限定</span>
                  )}
                  {company.exchange&&<span style={{fontWeight:900,fontSize:10,padding:"2px 8px",borderRadius:8,backgroundColor:"rgba(255,255,255,0.25)",color:DARK}}>{company.exchange}</span>}
                  {company.ticker&&<span style={{fontWeight:700,fontSize:10,color:MID}}>{company.ticker}</span>}
                </div>
                {/* 2026/9/14改修(追記⑩ロングテールキーワード対応): H1テキスト自体に
                    「IPO・上場情報」という検索語を含める。見た目の主役は引き続き会社名にしたいため、
                    サフィックス部分はfontSize/fontWeightを落として視覚的な重みは変えず、
                    H1のテキストコンテンツとしてのみキーワードを含める形にした。 */}
                <h1 style={{fontWeight:900,fontSize:24,color:DARK,lineHeight:1.2,margin:"0 0 4px"}}>
                  {company.name}
                  <span style={{fontWeight:700,fontSize:13,color:MID,marginLeft:6}}>のIPO・上場情報</span>
                </h1>
                {company.sector&&<div style={{fontWeight:600,fontSize:12,color:MID,marginBottom:10}}>{company.sector}</div>}
                <div style={{marginBottom:10}}>
                  <FavoriteCompanyButton companyId={company.id} userId={userId}/>
                </div>
                <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
                  {company.listing_date&&(
                    <div style={{backgroundColor:"rgba(255,255,255,0.85)",borderRadius:8,padding:"6px 10px"}}>
                      <div style={{fontSize:9,color:MID,fontWeight:700}}>上場日</div>
                      <div style={{fontWeight:900,fontSize:13,color:DARK}}>{company.listing_date}</div>
                    </div>
                  )}
                  {/* 2026/9/12新設: 「上場まであと○日」カウントダウン。上場予定日がネット情報で
                      確認済み(listing_date_confirmed)の銘柄のみ表示し、未確認銘柄は非表示のまま
                      にする(日程が動いた場合に信用を落とさないため)。 */}
                  {company.listing_date&&company.listing_date_confirmed&&(()=>{
                    const today=new Date();today.setHours(0,0,0,0);
                    const ld=new Date(company.listing_date);ld.setHours(0,0,0,0);
                    const daysLeft=Math.ceil((ld.getTime()-today.getTime())/(1000*60*60*24));
                    return (
                      <div style={{display:"flex",alignItems:"center"}}>
                        <span style={{fontSize:11,fontWeight:900,color:"white",backgroundColor:"#dc2626",border:"1.5px solid #dc2626",borderRadius:8,padding:"6px 10px"}}>
                          {daysLeft>0?`上場まであと${daysLeft}日`:daysLeft===0?"本日上場！":"上場済み"}
                        </span>
                      </div>
                    );
                  })()}
                  {company.biz_type&&(
                    <div style={{backgroundColor:"rgba(255,255,255,0.85)",borderRadius:8,padding:"6px 10px"}}>
                      <div style={{fontSize:9,color:MID,fontWeight:700}}>業態</div>
                      <div style={{fontWeight:900,fontSize:13,color:DARK}}>{company.biz_type}</div>
                    </div>
                  )}
                </div>
              </div>
              <div style={{display:"flex",flexDirection:"column",alignItems:"center",flexShrink:0,backgroundColor:"rgba(255,255,255,0.9)",borderRadius:12,padding:"10px 14px"}}>
                <ScoreRing score={score} size={80}/>
                <div style={{fontWeight:900,fontSize:10,color:TTEXT,marginTop:4}}>AI総合評価</div>
                <div style={{fontWeight:900,fontSize:12,color:PRIMARY}}>{grade}ランク</div>
                {/* 2026/9/25追加(改善要望⑤): A〜Eの評価が、当調査室の独自AI「ナインクロス」による
                    独自の見立てであることを明示する注記 */}
                <div style={{fontWeight:700,fontSize:8,color:MID,marginTop:3,textAlign:"center",lineHeight:1.35}}>※独自AI<br/>ナインクロスによる評価</div>
              </div>
            </div>
          </div>
        </div>

        {/* 2026/10/20新設(「時間のない資産層」向け・案1): 冒頭に「3分で分かる結論カード」を置く。
            注目点2つ・注意点1つ・AIの見立てを、登録済みの分析から自動でまとめる(src/components/ThreeMinuteCard.tsx)。
            有料の中身は、閲覧権(hasAccess)のある人にだけ表示する。 */}
        {/* 2026/11/1新設: 友達紹介キャンペーンの案内(Xの末尾リンクが押されなかったため、Xから来た人が一番多く見る
            銘柄ページの冒頭にも、控えめな1行を置く)。対象は、有料の中身を読めず、まだログインしていない人だけ。
            サイト内のリンクなので、GA4の流入元を上書きしないよう、UTMは付けない。 */}
        {!SHOWCASE_MODE&&!hasAccess&&!userId&&(
          <a href="/ipo-jp/campaign" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,padding:"10px 14px",borderRadius:12,backgroundColor:"#fef2f2",border:"1.5px solid #dc2626",textDecoration:"none"}}>
            <span style={{fontSize:12,fontWeight:900,color:"#7f1d1d",lineHeight:1.6}}>🎁 無料登録で、有料分析が2ヶ月間読み放題<span style={{display:"block",fontSize:10,fontWeight:700,color:"#b91c1c"}}>先着300名限定・クレジットカード不要</span></span>
            <span style={{fontSize:12,fontWeight:900,color:"white",backgroundColor:"#dc2626",borderRadius:20,padding:"6px 12px",whiteSpace:"nowrap"}}>くわしく →</span>
          </a>
        )}

        <ThreeMinuteCard
          grade={grade}
          score={score}
          summary={analysis.summary}
          insights={insights as any}
          axes={allAxesFlat as any}
          hasAccess={hasAccess}
          termGrades={{
            ultra:(analysis as any).ultra_short_grade??null,
            short:(analysis as any).short_grade??null,
            long:(analysis as any).long_grade??null,
          }}
        />

        {/* 2026/10/24新設(束D・⑦): 「この銘柄の最新情報」欄。新情報が無い銘柄では表示しない。
            データは company_news(src/lib/company-news.ts の定期収集)とマーケットトレンドの記事から読む。 */}
        <LatestNewsBox items={latestNews}/>

        {/* 2026/10/18新設(SEO・GEO対応): 分析ページの冒頭に「結論1行＋主要数値表」を置く。
            登録済みの情報から自動で作る(src/lib/key-facts.ts)。サーバー側で最初のHTMLに入るので、
            検索エンジンや生成AIが上場日・公募価格などをそのまま文字として読み取れる。 */}
        {keyFacts&&<KeyFacts data={keyFacts}/>}

        {/* 「よくある質問」。2026/9/14に2問で新設、2026/10/18に上場日・公募価格・初値・BB/申込・
            ロックアップ・主幹事・AI評価へ拡充。対応するFAQPage構造化データは、同じ関数
            (src/lib/key-facts.ts)から作っており、見た目と中身が必ず一致する。 */}
        {keyFacts&&keyFacts.faq.length>0&&(
          <div style={{borderRadius:12,padding:"12px 14px",backgroundColor:"white",border:`1px solid ${BORDER}`}}>
            <div style={{fontWeight:900,fontSize:12,color:DARK,marginBottom:8,display:"flex",alignItems:"center",gap:6}}>
              <span>❓</span><span>よくある質問</span>
            </div>
            <div style={{display:"flex",flexDirection:"column",gap:8}}>
              {keyFacts.faq.map((f,i)=>(
                <div key={i}>
                  <div style={{fontSize:11,fontWeight:700,color:"#475569"}}>Q. {f.q}</div>
                  <div style={{fontSize:11,color:"#64748b",lineHeight:1.7,marginTop:2}}>A. {f.a}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 2026/11/1新設(集客施策2): IPO週報(無料)の申込み欄。未ログインの人にはメールアドレスだけの入力欄、
            ログイン済みで未登録の人にはボタン、すでに受け取り中の人には何も出さない(compact)。 */}
        <WeeklyBriefSignup compact style={{marginBottom:0,borderRadius:12,padding:"12px 14px"}}/>

        {/* このレポートの読み方（総論→各論→参考資料という設計思想の案内） */}
        <div style={{display:"flex",alignItems:"flex-start",gap:8,padding:"10px 14px",borderRadius:10,
          backgroundColor:"white",border:`1px dashed ${BORDER}`}}>
          <span style={{fontSize:14,flexShrink:0,marginTop:1}}>📖</span>
          <p style={{fontSize:11,color:"#64748b",lineHeight:1.8,margin:0}}>
            <strong style={{color:TTEXT}}>このレポートの読み方：</strong>
            まず「まずここに注目！」と「株価シナリオ」で全体像をつかみ、続く「詳細分析 深掘りレポート」で9軸を掘り下げます。
            その先は<strong style={{color:"#ef4444"}}>⚡超短期</strong>・<strong style={{color:"#d97706"}}>📈短期</strong>・<strong style={{color:"#7c3aed"}}>🌱長期</strong>、
            ご自身の投資スタイルに合わせて参考資料を選んでお読みください（分類の考え方は
            <a href="/ipo-jp/ipo-guide" style={{color:PRIMARY,fontWeight:700}}>実践的法則ページ</a>で解説しています）。
          </p>
        </div>

        {/* ビジネスモデル・ストーリー・競合との違い(無料・折りたたみ、有料のスコア分析より上に配置) */}
        <DeepDiveSection deepDive={(company as any).analysis_deep_dive}/>

        {/* ① AI分析要約 */}
        <Card>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:6,marginBottom:8}}>
            <div style={{display:"flex",alignItems:"center",gap:6}}>
              <Zap size={14} color={PRIMARY}/>
              <span style={{fontWeight:900,fontSize:14,color:DARK}}>AI分析要約</span>
            </div>
            {(analysis as any).data_confidence && (
              <span style={{
                fontSize:10, fontWeight:700, padding:"2px 8px", borderRadius:20,
                backgroundColor:
                  (analysis as any).data_confidence === "high" ? "#dcfce7" :
                  (analysis as any).data_confidence === "medium" ? "#fef3c7" : "#fef2f2",
                color:
                  (analysis as any).data_confidence === "high" ? "#15803d" :
                  (analysis as any).data_confidence === "medium" ? "#92400e" : "#b91c1c",
              }}>
                {(analysis as any).data_confidence === "high" ? "✅ 実データ引用" :
                 (analysis as any).data_confidence === "medium" ? "⚠️ 一部推定含む" : "❌ データ不足"}
              </span>
            )}
          </div>
          {(()=>{
            const isBeginner=level==="beginner";
            const beginnerSummary=(analysis as any).summary_beginner??"";
            const summaryText=isBeginner&&beginnerSummary?beginnerSummary:(analysis.summary??"");
            return (
              <>
                {isBeginner&&!beginnerSummary&&(
                  <p style={{fontSize:11,color:"#92400e",backgroundColor:"#fffbeb",padding:"8px 10px",borderRadius:8,marginBottom:10}}>📖 初心者向け要約は準備中のため、通常の要約を表示しています。</p>
                )}
                {summaryText.split(/\n\n+/).map((para:string,i:number)=>(
                  <p key={i} style={{fontSize:isBeginner?15:13,color:"#475569",lineHeight:isBeginner?2:1.8,margin:i===0?`0 0 ${isBeginner?12:10}px`:`${isBeginner?12:10}px 0`}}>{renderInline(para)}</p>
                ))}
              </>
            );
          })()}
          {(analysis as any).missing_data_points?.length > 0 && (
            <div style={{marginTop:10,padding:"10px 12px",backgroundColor:"#fffbeb",borderRadius:8,border:"1px solid #fde68a"}}>
              <div style={{fontSize:10,fontWeight:700,color:"#92400e",marginBottom:6}}>📭 目論見書に記載がなかった項目</div>
              {(analysis as any).missing_data_points.map((m:string, i:number) => (
                <div key={i} style={{fontSize:11,color:"#78350f",display:"flex",gap:6,marginBottom:3}}>
                  <span style={{color:"#f59e0b",flexShrink:0}}>›</span>{m}
                </div>
              ))}
              <p style={{fontSize:10,color:"#92400e",marginTop:8,paddingTop:8,borderTop:"1px solid #fde68a",lineHeight:1.6}}>
                ※これらの項目は目論見書に記載がなく判断材料に欠けるため、AIをもってしても分析できていない点、あらかじめご了承ください。
              </p>
            </div>
          )}
          {(analysis as any).data_citations?.length > 0 && (
            <div style={{marginTop:10,padding:"10px 12px",backgroundColor:"#f8fafc",borderRadius:8,border:"1px solid #e2e8f0"}}>
              <div style={{fontSize:10,fontWeight:700,color:"#64748b",marginBottom:6}}>📄 引用データ根拠</div>
              {(analysis as any).data_citations.map((c:string, i:number) => (
                <div key={i} style={{fontSize:11,color:"#475569",display:"flex",gap:6,marginBottom:3}}>
                  <span style={{color:"#66c3c6",flexShrink:0}}>›</span>{c}
                </div>
              ))}
            </div>
          )}
        </Card>

        {!SHOWCASE_MODE && !hasAccess && (
          <div style={{borderRadius:14,padding:"20px",backgroundColor:"#0d4f52",color:"white",textAlign:"center"}}>
            <div style={{fontSize:15,fontWeight:900,marginBottom:6}}>🔒 ここから先は有料コンテンツです</div>
            <p style={{fontSize:12,color:"#a0d4d6",margin:"0 0 14px",lineHeight:1.7}}>
            軸別スコア・シナリオ分析・詳細インサイトをご覧いただくには、分析見放題プラン(A)以上へのご加入、またはこの銘柄の単品購入（¥500）が必要です。
            </p>
            {/* 2026/11/1追加: 未ログインの人には、課金より先に、いちばんハードルの低い「無料登録で2ヶ月読み放題」を見せる */}
            {!userId&&(
              <div style={{maxWidth:380,margin:"0 auto 14px"}}>
                <a href="/ipo-jp/campaign" style={{display:"block",padding:"14px 16px",backgroundColor:"#dc2626",color:"white",borderRadius:10,fontWeight:900,fontSize:14,textDecoration:"none",lineHeight:1.5}}>
                  🎁 無料登録で、全銘柄が2ヶ月間読み放題
                  <span style={{display:"block",fontSize:11,fontWeight:700,opacity:0.9}}>先着300名限定・クレジットカード不要 →</span>
                </a>
              </div>
            )}
            <div style={{display:"flex",flexDirection:"column",gap:10,maxWidth:380,margin:"0 auto"}}>
              <PlanButton plan="single" stockId={company.id} label={"この銘柄だけ読む（¥500・買い切り）"}
                style={{display:"block",width:"100%",padding:"13px 16px",backgroundColor:"#66c3c6",color:"#082b2e",borderRadius:10,fontWeight:900,fontSize:14,border:"none"}} messageStyle={{color:"#fecaca"}} />
              <PlanButton plan="plan_a" label={"全銘柄が読み放題（分析見放題プラン ¥2,890/月）"}
                style={{display:"block",width:"100%",padding:"12px 16px",backgroundColor:"transparent",color:"#ffffff",borderRadius:10,fontWeight:800,fontSize:13,border:"1.5px solid #66c3c6"}} messageStyle={{color:"#fecaca"}} />
              <a href="/ipo-jp/plans" style={{fontSize:12,color:"#a0d4d6",textDecoration:"underline"}}>
                通知・週刊スライドつきプランも含めて、全プランを比較する →
              </a>
            </div>
            {/* 2026/9/14追加(追記⑫-①、友達紹介プログラムの露出強化): 有料の壁にぶつかった
                まさにその瞬間に、課金以外の選択肢(友達紹介で有料分析2ヶ月読み放題)も併せて案内する。
                離脱してしまう前にもう1つの導線を見せる狙い。 */}
            {userId&&(
            <div style={{marginTop:10,fontSize:11,color:"#a0d4d6"}}>
              または<a href="/ipo-jp/mypage" style={{color:"#66c3c6",fontWeight:700,textDecoration:"underline"}}>友達紹介プログラム</a>で無料会員登録すると、有料分析が2ヶ月間読み放題になります🎁
            </div>
            )}
          </div>
        )}

        {/* 通知促進バナー */}
        {!SHOWCASE_MODE && !userId && (
          <div style={{borderRadius:12,padding:"14px 16px",backgroundColor:"#fffbeb",border:"1px solid #fde68a",display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
            <div style={{display:"flex",alignItems:"center",gap:8}}>
              <span style={{fontSize:20}}>🔔</span>
              <div>
                <div style={{fontWeight:900,fontSize:13,color:"#082b2e"}}>BB開始・上場日・公募価格確定をお知らせ</div>
                <div style={{fontSize:11,color:"#92400e",marginTop:2}}>B・Cプランで前週金曜18時に自動配信</div>
              </div>
            </div>
            <button onClick={() => setShowNotify(true)}
              style={{padding:"8px 18px",backgroundColor:"#f59e0b",color:"white",border:"none",borderRadius:20,cursor:"pointer",fontWeight:900,fontSize:12,whiteSpace:"nowrap",flexShrink:0}}>
              今すぐ通知設定 →
            </button>
          </div>
        )}

        {/* ⑨ まずここに注目！ */}
        {insights.length>0&&(
          <Card>
            <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:10}}>
              <Star size={14} color="#f59e0b"/>
              <span style={{fontWeight:900,fontSize:14,color:"#1e293b"}}>まずここに注目！</span>
            </div>
            <div style={{display:"flex",flexDirection:"column",gap:6}}>
              {insights.map((ins,i)=><InsightCard key={i} ins={ins} idx={i} level={level}/>)}
            </div>
          </Card>
        )}

        {/* 上場日終値実績カード：上場後、株価データが入力されている銘柄のみ表示。
            2026/9/6注記: この値はYahoo Financeの日足終値を自動取得したもので、
            上場日に最初についた取引価格(いわゆる「初値」)そのものとは異なる場合がある
            ため、ラベルは「初値」ではなく「上場日終値」で正確に表記する。 */}
        {(company as any).initial_price != null && (
          <Card style={{ border:`2px solid ${((company as any).price_change_rate ?? 0) >= 0 ? "#22c55e" : "#ef4444"}` }}>
            <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:10}}>
              <span style={{fontSize:16}}>🔔</span>
              <span style={{fontWeight:900,fontSize:14,color:"#1e293b"}}>上場日終値実績</span>
              {(company as any).status && (
                <span style={{fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:20,backgroundColor:"#f1f5f9",color:"#475569"}}>{(company as any).status}</span>
              )}
            </div>
            <div style={{display:"flex",gap:12,alignItems:"center"}}>
              <div style={{flex:1,textAlign:"center",padding:"10px 8px",backgroundColor:"#f8fafc",borderRadius:10}}>
                <div style={{fontSize:10,color:"#64748b",marginBottom:2}}>公募価格</div>
                <div style={{fontSize:16,fontWeight:900,color:"#1e293b"}}>¥{((company as any).ipo_price ?? 0).toLocaleString()}</div>
              </div>
              <div style={{fontSize:18,color:"#94a3b8"}}>→</div>
              <div style={{flex:1,textAlign:"center",padding:"10px 8px",backgroundColor: ((company as any).price_change_rate ?? 0) >= 0 ? "#f0fdf4" : "#fef2f2",borderRadius:10}}>
                <div style={{fontSize:10,color:"#64748b",marginBottom:2}}>上場日終値</div>
                <div style={{fontSize:16,fontWeight:900,color: ((company as any).price_change_rate ?? 0) >= 0 ? "#15803d" : "#b91c1c"}}>
                  ¥{((company as any).initial_price ?? 0).toLocaleString()}
                </div>
              </div>
            </div>
            {(company as any).price_change_rate != null && (
              <div style={{marginTop:10,textAlign:"center",padding:"8px",borderRadius:10,backgroundColor: (company as any).price_change_rate >= 0 ? "#dcfce7" : "#fef2f2"}}>
                <span style={{fontSize:20,fontWeight:900,color: (company as any).price_change_rate >= 0 ? "#15803d" : "#b91c1c"}}>
                  {(company as any).price_change_rate >= 0 ? "▲ +" : "▼ "}{(company as any).price_change_rate}%
                </span>
                <span style={{fontSize:11,color:"#64748b",marginLeft:6}}>（公募価格比）</span>
              </div>
            )}
            <p style={{fontSize:10,color:"#94a3b8",marginTop:10,lineHeight:1.6,textAlign:"center"}}>
              上場日の終値です（当日の寄り付き価格＝いわゆる「初値」とは異なる場合があります）。AIによる事前シナリオ予想と見比べてみましょう。
            </p>
          </Card>
        )}


        {/* ⑫⑬ 株価シナリオ分析＋投資シミュレーション */}
        <Card>
          <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:10}}>
            <BarChart2 size={14} color={PRIMARY}/>
            {/* 2026/9/14改修(追記⑩): 「公募割れ」という検索語を、既存の正直なリスク開示方針
                (強気一辺倒にしない)と整合する形で見出しに含めた。 */}
            <span style={{fontWeight:900,fontSize:14,color:"#1e293b"}}>株価シナリオ分析（公募割れリスクを含む）</span>
          </div>
          <div style={{display:"flex",gap:6,marginBottom:10}}>
            {(["short","long"] as const).map(tab=>(
              <button key={tab} onClick={()=>setScenTab(tab)} style={{display:"flex",alignItems:"center",gap:4,padding:"6px 12px",borderRadius:8,fontSize:12,fontWeight:900,cursor:"pointer",border:"none",backgroundColor:scenTab===tab?DARK:"#f1f5f9",color:scenTab===tab?"white":"#64748b"}}>
                {tab==="short"?<><Clock size={10}/>短期（〜6ヶ月）</>:<><Calendar size={10}/>長期（5〜10年）</>}
              </button>
            ))}
          </div>
          <ScenarioCompareChart scenarios={scenTab==="short"?scenarios_short:scenarios_long} periodLabel={scenTab==="short"?"6ヶ月後":"5〜10年後"} isLong={scenTab==="long"}/>
          <div style={{display:"flex",flexDirection:"column",gap:6}}>
          {scenTab==="short"?(
  scenarios_short.length>0
    ?scenarios_short.map((s:any)=><ScenarioCard key={s.id} s={s}/>)
    :<div style={{textAlign:"center",padding:"24px",color:"#94a3b8",fontSize:13}}>シナリオ生成中...</div>
):(
  scenarios_long.length>0
    ?scenarios_long.map((s:any)=><ScenarioCard key={s.id} s={s}/>)
    :<div style={{textAlign:"center",padding:"24px",color:"#94a3b8",fontSize:13}}>シナリオ生成中...</div>
)}
          </div>
          <div style={{marginTop:16,padding:"10px 14px",borderRadius:10,backgroundColor:"#f0f9ff",border:"1px solid #bae6fd",display:"flex",alignItems:"flex-start",gap:8}}>
  <span style={{fontSize:16,flexShrink:0}}>💡</span>
  <p style={{fontSize:11,color:"#0369a1",margin:0,lineHeight:1.7}}>
    各シナリオの背景にある財務データ・需給構造・市場環境の詳細は、<br/>
    <strong>下部の「詳細分析 深掘りレポート」</strong>に9軸で体系的に整理しています。
  </p>
</div>
{(()=>{
            const ipoPrice = (company as any).ipo_price;
            const scenarios = scenTab==="short" ? scenarios_short : scenarios_long;
            const periodLabel = scenTab==="short" ? "6ヶ月後" : "5〜10年後";

            return (
              <div style={{marginTop:16,borderRadius:12,overflow:"hidden",border:"1px solid #d0f0f0"}}>
                <div style={{backgroundColor:"white",padding:"12px 16px",display:"flex",alignItems:"center",gap:8,borderBottom:"1px solid #d0f0f0"}}>
                  <span style={{fontSize:16}}>💰</span>
                  <div>
                  <div style={{fontWeight:900,fontSize:14,color:"#082b2e"}}>投資シミュレーション（100株購入の場合）</div>
                  <div style={{fontSize:10,color:"#6b9ea0"}}>公募価格が決定した場合の試算</div>
                  </div>
                </div>

                {!ipoPrice ? (
                  <div style={{backgroundColor:"white",padding:"20px 16px",textAlign:"center"}}>
                    <div style={{fontSize:28,marginBottom:8}}>📅</div>
                    <div style={{fontWeight:900,fontSize:14,color:"#082b2e",marginBottom:8}}>公募価格確定後に自動表示されます</div>
                    <p style={{fontSize:12,color:"#64748b",lineHeight:1.8,marginBottom:16}}>
                      {company.name}（{(company as any).ticker ?? ""}）の公募価格はブックビルディング期間終了後に決定されます。<br/>
                      価格決定後は当サイトに再度ご訪問いただくと、具体的な投資金額シミュレーションをご確認いただけます。
                    </p>
                    {!SHOWCASE_MODE&&(
                    <button
                      onClick={() => setShowNotify(true)}
                      style={{display:"inline-flex",alignItems:"center",gap:6,padding:"10px 20px",backgroundColor:"#66c3c6",borderRadius:20,border:"none",cursor:"pointer",boxShadow:"0 2px 8px rgba(102,195,198,0.3)"}}>
                      <span style={{fontSize:14}}>🔔</span>
                      <span style={{fontSize:12,color:"white",fontWeight:900}}>通知設定をする</span>
                    </button>
                    )}
                  </div>
                ) : (
                  <div style={{backgroundColor:"white",padding:"16px"}}>
                    <div style={{display:"flex",gap:12,marginBottom:16,padding:"10px 14px",backgroundColor:"#f0fafa",borderRadius:10}}>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:10,color:"#6b9ea0"}}>公募価格</div>
                        <div style={{fontWeight:900,fontSize:18,color:"#082b2e"}}>¥{ipoPrice.toLocaleString()}</div>
                      </div>
                      <div style={{width:1,backgroundColor:"#d0f0f0"}}/>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:10,color:"#6b9ea0"}}>最小投資額（100株）</div>
                        <div style={{fontWeight:900,fontSize:18,color:"#082b2e"}}>¥{(ipoPrice*100).toLocaleString()}</div>
                      </div>
                    </div>

                    <div style={{fontSize:11,fontWeight:700,color:"#0d4f52",marginBottom:8}}>{periodLabel}のシナリオ別試算</div>
                    <div style={{overflowX:"auto"}}>
                      <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
                        <thead>
                          <tr style={{backgroundColor:"#f0fafa"}}>
                            <th style={{padding:"8px 10px",textAlign:"left",color:"#6b9ea0",fontWeight:700,borderBottom:"1px solid #d0f0f0"}}>シナリオ</th>
                            <th style={{padding:"8px 10px",textAlign:"right",color:"#6b9ea0",fontWeight:700,borderBottom:"1px solid #d0f0f0"}}>株価レンジ</th>
                            <th style={{padding:"8px 10px",textAlign:"right",color:"#6b9ea0",fontWeight:700,borderBottom:"1px solid #d0f0f0"}}>評価額(100株)</th>
                            <th style={{padding:"8px 10px",textAlign:"right",color:"#6b9ea0",fontWeight:700,borderBottom:"1px solid #d0f0f0"}}>損益</th>
                          </tr>
                        </thead>
                        <tbody>
                          {scenarios.map((s:any)=>{
                            const isUp=s.verdict==="強気",isDown=s.verdict==="弱気";
                            const bg=isUp?"#f0fdf4":isDown?"#fef2f2":"#fffbeb";
                            const col=isUp?"#15803d":isDown?"#b91c1c":"#92400e";
                            const icon=isUp?"🟢":isDown?"🔴":"🟡";
                            const nums=s.vsIpo.match(/[\d.]+/g)?.map(Number)??[];
                            let loPrice=0,hiPrice=0,loVal=0,hiVal=0,loPnl=0,hiPnl=0;
                            const base=ipoPrice*100;
                            if(s.vsIpo.includes("倍")&&nums.length>=1){
                              const lo=nums[0],hi=nums[1]??nums[0];
                              loPrice=Math.round(ipoPrice*lo);
                              hiPrice=Math.round(ipoPrice*hi);
                              loVal=loPrice*100; hiVal=hiPrice*100;
                              loPnl=loVal-base; hiPnl=hiVal-base;
                            } else if(s.vsIpo.includes("%")&&nums.length>=1){
                              const lo=1+(nums[0]/100)*(s.vsIpo.includes("-")?-1:1);
                              const hi=nums[1]?1+(nums[1]/100):lo;
                              loPrice=Math.round(ipoPrice*lo);
                              hiPrice=Math.round(ipoPrice*hi);
                              loVal=loPrice*100; hiVal=hiPrice*100;
                              loPnl=loVal-base; hiPnl=hiVal-base;
                            }
                            const samePrice=loPrice===hiPrice;
                            const samePnl=loPnl===hiPnl;
                            const pnlStr=(v:number)=>`${v>=0?"+":""}¥${Math.abs(v).toLocaleString()}`;
                            return (
                              <tr key={s.id} style={{backgroundColor:bg,borderBottom:"1px solid #f0fafa"}}>
                                <td style={{padding:"10px 10px",fontWeight:900,color:col}}>
                                  {icon} {s.verdict}<br/>
                                  <span style={{fontSize:9,fontWeight:400,color:"#94a3b8"}}>確率{s.prob}</span>
                                </td>
                                <td style={{padding:"10px 10px",textAlign:"right",color:"#082b2e",fontWeight:700}}>
                                  {loPrice>0?(samePrice?`¥${loPrice.toLocaleString()}`:`¥${loPrice.toLocaleString()}〜¥${hiPrice.toLocaleString()}`):"計算中"}
                                </td>
                                <td style={{padding:"10px 10px",textAlign:"right",color:"#082b2e",fontWeight:700}}>
                                  {loVal>0?(loVal===hiVal?`¥${loVal.toLocaleString()}`:`¥${loVal.toLocaleString()}〜¥${hiVal.toLocaleString()}`):"計算中"}
                                </td>
                                <td style={{padding:"10px 10px",textAlign:"right",fontWeight:900,color:loPnl>=0?"#15803d":"#b91c1c"}}>
                                  {loPnl!==0?(samePnl?pnlStr(loPnl):`${pnlStr(loPnl)}〜${pnlStr(hiPnl)}`):"計算中"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div style={{marginTop:12,padding:"10px 12px",backgroundColor:"#fffbeb",borderRadius:8,border:"1px solid #fde68a"}}>
                      <p style={{fontSize:10,color:"#92400e",lineHeight:1.8,margin:0}}>
                        ⚠️ 【重要】本シミュレーションは、IPO企業が金融庁に提出した目論見書をAIが分析した結果に基づく試算値であり、実際の株価を保証するものではありません。実際の株価は市場環境・需給・業績等により大きく影響を受け、試算値より大幅に乖離することがあります。想定外の値動きが生じた場合は、ご自身の判断で躊躇なく損切り等の対応をご検討ください。投資判断および結果に対する責任は当サービスでは負いかねます。
                      </p>
                    </div>

                    <VirtualInvestmentTracker companyId={company.id} ipoPrice={ipoPrice} userId={userId}/>
                  </div>
                )}
              </div>
            );
          })()}
        </Card>

       {/* ⑭ 詳細分析 深掘りレポート（各論・本題） */}
       <div style={{borderRadius:16,overflow:"hidden",border:`2px solid ${BORDER}`}}>
          <div style={{backgroundColor:PRIMARY,padding:"16px 20px"}}>
            <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12,marginBottom:12}}>
              <div>
                <span style={{fontWeight:900,fontSize:9,letterSpacing:"0.1em",padding:"2px 8px",borderRadius:4,backgroundColor:DARK,color:"white",display:"inline-block",marginBottom:6}}>DEEP ANALYSIS</span>
                <h2 style={{fontWeight:900,fontSize:18,color:DARK,margin:"0 0 2px"}}>詳細分析 深掘りレポート</h2>
                <p style={{fontSize:10,color:MID,margin:"0 0 8px"}}>投資時間軸（超短期・短期・長期）で整理した9軸分析</p>
                <div style={{display:"flex",flexDirection:"column",gap:8,marginTop:4}}>
                  {(()=>{
                    const shareId=(company as any).ticker??company.id;
                    const expertHref=`/ipo-jp/analysis/${shareId}`;
                    const beginnerHref=`/ipo-jp/analysis/${shareId}/beginner`;
                    return (
                      <>
                        <a href={beginnerHref} style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,
                          fontSize:14,fontWeight:900,padding:"12px 16px",borderRadius:12,textDecoration:"none",
                          backgroundColor:level==="beginner"?DARK:"rgba(255,255,255,0.75)",
                          color:level==="beginner"?"white":DARK,
                          border:level==="beginner"?"none":`2px solid ${DARK}`}}>
                          📖 初心者向け分析
                        </a>
                        <a href={expertHref} style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,
                          fontSize:14,fontWeight:900,padding:"12px 16px",borderRadius:12,textDecoration:"none",
                          backgroundColor:level==="expert"?DARK:"rgba(255,255,255,0.75)",
                          color:level==="expert"?"white":DARK,
                          border:level==="expert"?"none":`2px solid ${DARK}`}}>
                          🎓 中・上級者向け分析
                        </a>
                      </>
                    );
                  })()}
                </div>
              </div>
              <div style={{backgroundColor:"rgba(255,255,255,0.9)",borderRadius:10,padding:"8px 14px",textAlign:"center",flexShrink:0}}>
                <div style={{fontWeight:900,fontSize:26,color:DARK,lineHeight:1}}>{score}</div>
                <div style={{fontSize:9,fontWeight:700,color:TTEXT}}>総合 / 100</div>
              </div>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
              {GROUPS.map(g=>{
                const items=axes[g.key]||[];
                const avgScore=items.length?Math.round(items.reduce((s,x)=>s+x.score,0)/items.length):0;
                return (
                  <div key={g.key} style={{backgroundColor:"rgba(255,255,255,0.85)",borderRadius:10,padding:"8px",textAlign:"center"}}>
                    <div style={{fontSize:18,lineHeight:1,marginBottom:2}}>{g.icon}</div>
                    <div style={{fontWeight:900,fontSize:10,color:DARK}}>{g.label}</div>
                    <div style={{fontWeight:900,fontSize:22,color:g.color,lineHeight:1}}>{avgScore}</div>
                    <div style={{fontSize:8,color:TTEXT}}>/100</div>
                  </div>
                );
              })}
           </div>
          </div>
          {/* 2026/9/5: 「投資スタイル別」訴求の第1弾。無料ユーザーに対して「この下の9軸分析を
              読む価値」を先に伝える目的で、リード文(見出し+補足)を追加し、視覚的にも目立つ
              カードに変更した。既存の/ipo-guideへのリンクはCTAボタンとして残す。
              2026/9/12改訂: 単なる問いかけコピーから、実際に選べる1問ミニクイズに変更。
              選んだ答えに応じて対応する9軸グループまで自動スクロールし、パーソナライズされた
              体験にすることでエンゲージメントを高める狙い(⑧マーケティング施策)。 */}
          <div style={{padding:"18px 20px",background:"linear-gradient(135deg, #fff9ec 0%, #fef3c7 100%)",borderTop:`1px solid ${BORDER}`,borderBottom:`1px solid ${BORDER}`}}>
            <div style={{display:"flex",alignItems:"flex-start",gap:10,marginBottom:14}}>
              <span style={{fontSize:22,lineHeight:1,flexShrink:0}}>💡</span>
              <div>
                <div style={{fontWeight:900,fontSize:15,color:"#78350f",marginBottom:4,lineHeight:1.4}}>
                  あなたの投資スタイル、どのタイプですか？
                </div>
                <p style={{fontSize:12,color:"#92400e",lineHeight:1.7,margin:0}}>
                  1問だけ答えると、この銘柄のどの分析軸から読むべきかがわかります。
                </p>
              </div>
            </div>
            {!quizAnswer ? (
              <div style={{display:"flex",flexWrap:"wrap",gap:8,justifyContent:"center"}}>
                {[
                  {key:"ultra_short" as const,label:"⚡ 初値で売り抜けたい",sub:"超短期"},
                  {key:"short"       as const,label:"📈 数週間〜数ヶ月で利益を取りたい",sub:"短期"},
                  {key:"long"        as const,label:"🏛 数年単位でじっくり育てたい",sub:"長期"},
                ].map(opt=>(
                  <button key={opt.key}
                    onClick={()=>{
                      setQuizAnswer(opt.key);
                      setTimeout(()=>{
                        document.getElementById(`axis-${opt.key}`)?.scrollIntoView({behavior:"smooth",block:"start"});
                      },50);
                    }}
                    style={{fontSize:12,fontWeight:700,color:"#92400e",backgroundColor:"white",border:"1.5px solid #f59e0b",borderRadius:20,padding:"10px 16px",cursor:"pointer"}}>
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : (
              <div style={{textAlign:"center"}}>
                <p style={{fontSize:13,fontWeight:900,color:"#78350f",margin:"0 0 12px"}}>
                  {(()=>{const g=GROUPS.find(g=>g.key===quizAnswer);return `あなたは「${g?.label}」タイプです。下の${g?.label}セクションが特に参考になります👇`;})()}
                </p>
                <button onClick={()=>setQuizAnswer(null)} style={{fontSize:11,color:"#92400e",background:"none",border:"none",textDecoration:"underline",cursor:"pointer",marginBottom:10}}>
                  もう一度選び直す
                </button>
              </div>
            )}
            <div style={{display:"flex",justifyContent:"center",marginTop:14}}>
              <a href="/ipo-jp/ipo-guide" style={{fontSize:13,color:"white",textDecoration:"none",fontWeight:900,display:"flex",alignItems:"center",gap:8,padding:"12px 22px",borderRadius:22,backgroundColor:"#f59e0b",boxShadow:"0 3px 8px rgba(245,158,11,0.4)",textAlign:"center"}}>
                <span style={{display:"flex",flexDirection:"column",lineHeight:1.5}}>
                  <span>IPO投資で資産を増やす</span>
                  <span>実践的法則（超短期・短期・長期別）</span>
                </span>
                <span style={{fontSize:16}}>→</span>
              </a>
            </div>
          </div>
          <div style={{backgroundColor:"white"}}>
            {GROUPS.map(g=>{
              const items=axes[g.key]||[];
              if(!items.length) return null;
              const avgScore=items.length?Math.round(items.reduce((s,x)=>s+x.score,0)/items.length):0;
              return (
                <div key={g.key} id={`axis-${g.key}`} style={{borderBottom:"1px solid #f1f5f9"}}>
                  <div style={{backgroundColor:g.bg,borderBottom:`1px solid ${g.color}`,padding:"12px 16px"}}>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <span style={{fontSize:20,lineHeight:1}}>{g.icon}</span>
                      <div style={{flex:1}}>
                        <span style={{fontWeight:900,fontSize:16,color:DARK}}>{g.label}</span>
                        <span style={{fontWeight:700,fontSize:10,padding:"2px 8px",borderRadius:20,backgroundColor:g.color,color:"white",marginLeft:8}}>{g.sub}</span>
                      </div>
                      <div style={{fontWeight:900,fontSize:22,color:g.color,lineHeight:1}}>
                        {avgScore}<span style={{fontSize:10,color:TTEXT}}>/100</span>
                      </div>
                    </div>
                  </div>
                  <div>
                    {g.key==="long" && <NineCrossCard data={nineCross}/>}
                    {items.map((item:AxisItem)=>(
                      <div key={item.id} style={{borderBottom:"1px solid #f8fafc"}}>
                        <DeepDiveCard item={item} accentColor={g.color} level={level} badge={nineCross?.badges?.[item.id]}/>
                      </div>
                    ))}
                    {g.key==="long" && (
                      <LongTermStrengthCard text={(company as any).analysis_deep_dive?.long_term_strength}/>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

       {/* 事業等のリスク（重要度別）：深掘りレポートの直後、参考資料の手前に配置 */}
       <BeginnerCaption level={level} text="この会社が事業を行ううえでのリスク（注意点）を、重要度別にまとめた表です。"/>
       {visualizationData && <RiskTable vizData={visualizationData} />}

{/* ===== ここから参考資料（超短期・短期・長期の3分類） ===== */}
{/* 初心者向けでは、各グループをデフォルト折りたたみ表示にして情報量の圧迫感を減らす(ReferenceGroup) */}

<ReferenceGroup
  icon="⚡" order="①" title="超短期投資家向け" subtitle="初値で勝つ：公募条件・需給・類似IPOの着地点を確認"
  accent="#ef4444" level={level}
>
        <BeginnerCaption level={level} text="上場時の想定価格帯や、調達する資金の規模など、IPOの基本条件をまとめた表です。"/>
        {visualizationData && <IpoSummaryTable vizData={visualizationData} />}
        <BeginnerCaption level={level} text="上場した時点で、株を「誰が」「どれくらいの割合」持っているかを示すグラフです。"/>
        {visualizationData && <ShareStructureChart vizData={visualizationData} />}
        {renderSupplyDemand()}
        <BeginnerCaption level={level} text="似た業種で最近上場した会社が、上場後に株価がどう動いたかを比較したグラフです。値上がりした銘柄が多いかどうかの参考になります。"/>
        {visualizationData && <RecentIpoChart vizData={visualizationData} />}
</ReferenceGroup>

        <ReferenceGroup
          icon="📈" order="②" title="短期投資家向け" subtitle="ロックアップを読む：総合スコア・価格の妥当性・今後のイベント"
          accent="#d97706" level={level}
        >
        <Card>
          <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:10}}>
            <BarChart2 size={14} color="#d97706"/>
            <span style={{fontWeight:900,fontSize:14,color:"#1e293b"}}>パフォーマンス・レーダー（9軸）</span>
          </div>
          <div style={{height:200}}><RadarSVG data={radarData}/></div>
          <div style={{marginTop:8,display:"flex",flexDirection:"column",gap:5}}>
            {radarData.map(({id,fullLabel,value,grade})=>(
              <div key={id} style={{display:"flex",alignItems:"center",gap:8}}>
                <span style={{fontSize:10,fontWeight:700,color:"#475569",width:92,flexShrink:0}}>{fullLabel}</span>
                <div style={{flex:1,height:6,borderRadius:3,backgroundColor:BORDER,overflow:"hidden"}}>
                  <div style={{height:"100%",borderRadius:3,width:`${value}%`,backgroundColor:value>=80?PRIMARY:value>=65?"#f59e0b":"#f97316"}}/>
                </div>
                <span style={{fontSize:11,fontWeight:900,color:"#1e293b",width:24,textAlign:"right"}}>{value}</span>
                <span style={{fontSize:9,fontWeight:900,color:TTEXT,width:18,textAlign:"center",backgroundColor:LIGHT,borderRadius:4,padding:"1px 0",flexShrink:0}}>{grade}</span>
              </div>
            ))}
          </div>
          {/* 2026/9/14追加: この9軸がなぜ・どう分かれているかを説明する専用ページへの導線。
              まさに9軸が表示されているこの場所からのリンクが最も文脈に合う。 */}
          <a href="/ipo-jp/methodology" style={{display:"block",marginTop:10,fontSize:10,color:"#66c3c6",textDecoration:"none"}}>
            この9軸の見方・分け方を詳しく見る →
          </a>
        </Card>
        <BeginnerCaption level={level} text="株価が「割安か割高か」を判断するための指標（PER・PBR・時価総額など）をまとめた表です。"/>
        {visualizationData && <ValuationTable vizData={visualizationData} />}
        <BeginnerCaption level={level} text="大株主が「いつまで株を売れないか」というルール（ロックアップ）をまとめた表です。この期間が終わると株が売られ、株価が下がりやすくなることがあります。"/>
        {visualizationData && <ShareholdersLockupTable vizData={visualizationData} />}
        </ReferenceGroup>

        <ReferenceGroup
          icon="🌱" order="③" title="長期投資家向け" subtitle="10倍株を狙う：業績実績・株主構成・資金使途・事業リスク"
          accent="#7c3aed" level={level}
        >
        <BeginnerCaption level={level} text="これまでの売上・利益がどう推移してきたかを示すグラフです。"/>
        {visualizationData && <RevenueChart vizData={visualizationData} />}
        <BeginnerCaption level={level} text="会社の経営状態を表す主要な数値（売上高・利益率など）の推移をまとめた表です。"/>
        {visualizationData && <KeyMetricsTable vizData={visualizationData} />}
        <BeginnerCaption level={level} text="現在、株を「誰が」「どれくらいの割合」持っているかを示すグラフです。"/>
        {visualizationData && <ShareholdersChart vizData={visualizationData} />}
        {renderCompetitorFinancials()}
        <BeginnerCaption level={level} text="上場で集めたお金を、会社が何に使う予定かをまとめた表です。"/>
        {visualizationData && <UseOfProceedsTable vizData={visualizationData} />}
        </ReferenceGroup>

{allCompanies && allCompanies.length > 1 && (()=>{
          const sorted=[...allCompanies].sort((a,b)=>new Date(a.listing_date??0).getTime()-new Date(b.listing_date??0).getTime());
          const idx=sorted.findIndex(c=>c.id===company.id);
          const prev=idx>0?sorted[idx-1]:null;
          const next=idx<sorted.length-1?sorted[idx+1]:null;
          return (
            <div style={{display:"flex",gap:8,justifyContent:"space-between"}}>
              <a href={prev?`/ipo-jp/analysis/${prev.ticker||prev.id}`:undefined as any}
                style={{flex:1,padding:"12px 16px",borderRadius:12,backgroundColor:prev?"white":"#f1f5f9",border:`1px solid ${prev?"#b3e8ea":"#e2e8f0"}`,textDecoration:"none",opacity:prev?1:0.4,pointerEvents:prev?"auto":"none"}}>
                <div style={{fontSize:10,color:"#94a3b8",marginBottom:2}}>← 前の銘柄</div>
                <div style={{fontSize:13,fontWeight:700,color:"#082b2e"}}>{prev?.name??""}</div>
                <div style={{fontSize:10,color:"#66c3c6"}}>{prev?.listing_date??""}</div>
              </a>
              <a href={next?`/ipo-jp/analysis/${next.ticker||next.id}`:undefined as any}
                style={{flex:1,padding:"12px 16px",borderRadius:12,backgroundColor:next?"white":"#f1f5f9",border:`1px solid ${next?"#b3e8ea":"#e2e8f0"}`,textDecoration:"none",textAlign:"right",opacity:next?1:0.4,pointerEvents:next?"auto":"none"}}>
                <div style={{fontSize:10,color:"#94a3b8",marginBottom:2}}>次の銘柄 →</div>
                <div style={{fontSize:13,fontWeight:700,color:"#082b2e"}}>{next?.name??""}</div>
                <div style={{fontSize:10,color:"#66c3c6"}}>{next?.listing_date??""}</div>
              </a>
            </div>
          );
        })()}
        <NextReadCard current={{id:company.id,ticker:(company as any).ticker}} allCompanies={allCompanies} level={level} loggedIn={!!userId}/>
        <div style={{textAlign:"center",fontSize:10,color:"#94a3b8",paddingTop:8}}>
          <div style={{fontWeight:900,fontSize:11,color:"#64748b",marginBottom:4}}>⚠ 免責事項</div>
          <p style={{lineHeight:1.7,maxWidth:560,margin:"0 auto 8px"}}>
            本レポートはAIによる情報整理・判断材料の提供を目的としており、
            <strong style={{color:"#475569"}}>投資勧誘ではありません。</strong>
            スコア・価格目標はAIの試算値であり将来の結果を保証しません。最終的な投資判断はご自身の責任において行ってください。
          </p>
          <p style={{color:"#cbd5e1"}}>© 大手町調査室九課</p>
        </div>
      </div>
    </div>
  );
}