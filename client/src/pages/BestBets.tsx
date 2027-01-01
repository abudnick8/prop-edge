import {LockedResult} from "@/components/LockedResult";
import { PlayMark } from "@/components/PlayMark";
import { useEffect, useState } from "react";
import type { dayBoard } from "@/lib/gameDay";
import { TrackRecordChart } from "@/components/PickCharts";
import { Link } from "wouter";
import { MotionControl,SignalStrip } from "@/components/SignalMotion";
import { countedPick, splitLines } from "@shared/best-bets-track";
import { useBestBets, useBestBetsResults, useBestBetsTrackRecord, type BetTier, type ResultPick, type TierRec } from "@/lib/bestBets";
import { EdgeCard, TierChip, TIER_STYLE, RED } from "@/components/EdgeCard";
import { MatchupReview } from "@/components/MatchupReview";
import { strategyName, ruleName } from "@/lib/strategyNames";
import { displayGroup, type Entry } from "@/lib/betSections";
import { ARCHIVE_BANNER } from "@shared/strategy-evidence";
import { ParlayCheckPanel } from "@/components/ParlayCheckPanel";
import { RobinhoodJournal } from "@/components/RobinhoodJournal";
import { SmartMoneyTrial } from "@/components/SmartMoneyTrial";
import { LiveRules } from "@/components/LiveRules";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { GOAL_PCT, STRONG_MIN_PCT, unitsFor } from "@shared/best-bets-v2";

const hashParams = () => { const h = window.location.hash || ""; return new URLSearchParams(h.includes("?") ? h.slice(h.indexOf("?") + 1) : ""); };

const SPORTS = ["All", "NFL", "NBA", "NHL", "MLB"] as const;

export default function BestBets() {
  const { brain, portfolio, isLoading, v2 } = useBestBets();
  const { isOwner } = useAuth();
  const [strategy,setStrategy]=useState("");
  const [leansOnly,setLeansOnly]=useState(false);
  const [view, setView] = useState<"Today" | "Results" | "Parlay Check" | "Smart Money">(() => {
    const path = window.location.hash.split("?")[0];
    const initial = path.startsWith("#/brain/tool/") ? path.slice("#/brain/tool/".length) : hashParams().get("view");
    if (initial === "results") return "Results";
    if (initial === "parlay") return "Parlay Check";
    if (initial === "smart-money" && isOwner) return "Smart Money";
    return "Today";
  });
  useEffect(()=>{if(!isOwner&&view==="Smart Money")setView("Today");},[isOwner,view]);
  const [parlayCard] = useState<"all" | "nhl">(() => (hashParams().get("card") === "nhl" ? "nhl" : "all"));
  const [sport, setSport] = useState<(typeof SPORTS)[number]>("All");
  const {paper:research,log,cards,boardOK,checksOK}=brain;
  const inSport=(g:{sport:string})=>sport==="All"||g.sport===sport;
  const shown=cards.filter(({p})=>inSport(p));
  const rows=brain.rows.filter(r=>inSport(r.bet??r.check!));
  const options=Array.from(new Set(rows.map(r=>r.strategy)));
  const selected=options.includes(strategy)?strategy:"";
  const visible=rows.filter(r=>!selected||r.strategy===selected);
  const leanCount=visible.filter(r=>displayGroup(r)==="lean").length;
  const extraGames=(research.data?.afterStart??[]).filter(inSport).filter((g:any)=>
    !shown.some(({p})=>p.grade?.gameId===g.id||g.picks.some((x:any)=>x.id===p.permanentId)));

  const pill = (active: boolean): React.CSSProperties => ({
    padding: "5px 11px", borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: "pointer",
    border: `1px solid ${active ? "#131A24" : "rgba(19,35,58,0.12)"}`, background: active ? "#131A24" : "#fff", color: active ? "#fff" : "#334155",
  });


  return (
    <div data-testid="best-bets-page" style={{ background: "#F6F1E7", minHeight: "100vh", paddingBottom: 90, maxWidth: 720, margin: "0 auto", padding: "20px 16px 90px", color: "#131A24", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", display: "flex", flexDirection: "column", gap: 14 }}>
      <header style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <div className="flex items-center justify-between gap-2">
          <h1 style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 22, fontWeight: 900, margin: 0 }}><PlayMark compact sport={sport}/> Best Bets</h1>
          <MotionControl/>
        </div>
        <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>
          Only Recommended Bets are cleared for a new ticket. Saved picks keep their original price.
        </p>
      </header>

      <div data-testid="best-bets-view" className={`grid ${isOwner?"grid-cols-2 sm:grid-cols-4":"grid-cols-3"} rounded-xl border border-[rgba(19,35,58,0.10)] bg-white p-1`} role="group" aria-label="Best Bets view">
        {(["Today", "Results", "Parlay Check", "Smart Money"] as const).filter(n=>n!=="Smart Money"||isOwner).map(name => (
          <button key={name} aria-pressed={view === name} onClick={() => setView(name)}
            className={`min-h-10 rounded-lg text-sm font-bold transition-colors ${view === name ? "bg-[#131A24] text-white" : "text-slate-600 hover:text-slate-900"}`}>
            {name}
          </button>
        ))}
      </div>

      {view !== "Parlay Check" && <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {SPORTS.map(s => (
          <button key={s} data-testid={`best-bets-sport-${s}`} aria-pressed={sport === s} onClick={() => {setSport(s);setStrategy('');}} style={pill(sport === s)}>
            {s}
          </button>
        ))}
      </div>}

      {view === "Smart Money" && isOwner ? <SmartMoneyTrial sport={sport}/> : view === "Parlay Check" ? (
        <ParlayCheckPanel initialCard={parlayCard} />
      ) : view === "Results" ? (
        <>
          <ResultsSection sport={sport} />
          <TrackRecordSection />
          <GoalTracker />
          <section className="space-y-1.5 rounded-xl border border-[rgba(19,35,58,0.10)] bg-white p-3">
            <h2 className="text-sm font-bold">Strategy archive</h2>
            {portfolio && (
              <p style={{ fontSize: 12, margin: 0 }}>
                Strategy archive record (unverified closes): <b>{portfolio.w}-{portfolio.l}</b> · <b style={{ color: portfolio.units >= 0 ? "#15803D" : "#dc2626" }}>{portfolio.units >= 0 ? "+" : ""}{portfolio.units.toFixed(1)}u</b>
                {portfolio.roi != null && <> · {portfolio.roi >= 0 ? "+" : ""}{portfolio.roi.toFixed(1)}% ROI</>}
              </p>
            )}
            <p data-testid="best-bets-archive-banner" style={{ fontSize: 11, color: "#475569", margin: 0 }}>{ARCHIVE_BANNER}</p>
          </section>
        </>
      ) : (
        <>
          {options.length>1&&<select aria-label="Filter picks by strategy" className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm" value={selected} onChange={e=>setStrategy(e.target.value)}>
            <option value="">All strategies</option>
            {options.map(k=><option key={k} value={k}>{k}</option>)}
          </select>}
          {isLoading?<p role="status">Loading picks…</p>:<>
            {!boardOK&&<p role="status">Board refresh pending. No new entries.</p>}
            {boardOK&&!checksOK&&<p role="status" className="text-xs">Waiting for fresh strategy checks.</p>}
            <div role="group" aria-label="Filter plays" className="flex flex-wrap gap-2">
              <button style={pill(!leansOnly)} aria-pressed={!leansOnly} onClick={()=>setLeansOnly(false)}>All plays ({visible.length})</button>
              <button style={pill(leansOnly)} aria-pressed={leansOnly} onClick={()=>setLeansOnly(true)}>Lean Plays ({leanCount})</button>
            </div>
            {!leansOnly&&!!visible.length&&<SignalStrip title="Jump to section" enabled={boardOK&&checksOK}
              items={panels.map((panel,i)=>({label:shortNames[i],color:["#56e3c1","#9ec9ff","#fbc16c","#ff958c"][i],
                count:visible.filter(row=>displayGroup(row)===panel.id).length}))}
              onChoose={name=>{
                const dest=document.getElementById("signal-"+panels[shortNames.indexOf(name)].id);
                dest?.focus({preventScroll:true});
                dest?.scrollIntoView({block:"start"});
              }}/>}
            {panels.filter(p=>!leansOnly||p.id==="lean").map(panel=><DecisionPanel key={panel.id} panel={panel} rows={visible.filter(r=>displayGroup(r)===panel.id)} />)}
          </>}
          {sport==="MLB"&&<Link href="/bts" className="text-xs font-semibold text-blue-800">Beat the Streak · Player hit projections and results</Link>}

          {log.isError && <p role="status">Saved game updates are delayed.</p>}
          {!leansOnly&&(shown.length>0||extraGames.length>0)&&<TodayResults cards={shown} extraGames={extraGames}/>}
          {isOwner&&<details>
            <summary className="cursor-pointer text-sm font-bold">Owner tools and paper tests</summary>
            <LiveRules sport={sport} displayed={new Set(shown.map(c=>c.p.permanentId).filter((id):id is string=>!!id))}/>
            <OwnerV2Panel v2={v2}/>
          </details>}
        </>
      )}

      <p style={{ fontSize: 10.5, color: "#94a3b8", margin: 0 }}>Not financial advice. Records are from backtests and graded history; past results don't guarantee future wins.</p>
    </div>
  );
}

const shortNames=["Bets","Leans","Emerging","Pass"];
const panels=[
  {id:"recommended",title:"Recommended Bets",color:"#116346",hint:"Reviewed picks at the listed price.",empty:"No bets cleared for entry."},
  {id:"lean",title:"Lean Plays",color:"#24538a",hint:"Active signals, not cleared bets. Odds are saved prices, not live quotes.",empty:"No active leans for these filters. Withdrawn picks stay in Pass / Avoid under All plays."},
  {id:"emerging",title:"Emerging Edges",color:"#86510a",hint:"Research only. Positive price checks and strategy matches are tracked here, not cleared for a new bet.",empty:"No qualifying signals to watch."},
  {id:"pass",title:"Pass / Avoid",color:"#983434",hint:"No new ticket. Expand a pick for details.",empty:"No passes in this view."}
] as const;

export function LeanCard({row,held}:{row:Entry;held?:string}){
  const {bet:b,check,strategy,start,bucket}=row;
  if(!b||displayGroup(row)!=="lean")return null;
  const p=b.priceCheck;
  const pass=bucket==="pass";
  const pct=(v?:number|null)=>v!=null&&Number.isFinite(v)?v.toFixed(1)+"%":"Unavailable";
  const at=new Date(start).toLocaleString("en-US",{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Chicago"});
  return <article data-testid="lean-card" className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-700">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <TierChip card={b}/><span>{strategy}</span><span>{at} CT</span>
    </div>
    <h3 className="mt-1 break-words text-base font-bold text-slate-900">{b.pick}</h3>
    <p>{b.matchup}</p>
    <dl className="my-2 grid grid-cols-3 gap-1 rounded-lg bg-white p-2">
      {[["Saved odds",b.odds],[p?.hitBasis==="model"?"Model":"Historical",pct(p?.hit)],["Break-even",pct(p?.breakEven)]].map(([name,value])=>
        <div key={name}><dt>{name}</dt><dd className="font-bold tabular-nums text-slate-900">{value}</dd></div>)}
    </dl>
    <p><strong style={{color:pass?"#983434":"#24538a"}}>{pass?"PASS at saved price":"WATCH ONLY"}</strong>
      {held?" · "+held+" if bought":""}</p>
    <p>{p?.margin!=null&&Number.isFinite(p.margin)?(p.margin>0?"+":"")+p.margin.toFixed(1)+" pts vs. break-even. ":""}
      {pass?"The saved price does not qualify.":"Not yet validated for entry."}</p>
    <MatchupReview compact matchup={b.matchupReview} decision={b.matchupDecision} isProp={b.grade?.kind==="prop"} />
    <details className="ciq-fold mt-2 border-t border-slate-200 pt-2">
      <summary className="cursor-pointer font-semibold text-blue-900">Why this lean? View details</summary>
      {b.reasons?.map((reason,i)=><p className="mt-1" key={i}>{reason}</p>)}
      {b.record&&<p>{b.record}</p>}
      {check&&<p>Separate strategy check: {check.reason} · {check.book} first price {check.price}</p>}
      {b.permanentId&&<a className="block text-blue-900 underline" href={"/api/best-bets/originals/"+b.permanentId} target="_blank" rel="noopener noreferrer">Original pregame record</a>}
    </details>
  </article>;
}

function DecisionPanel({panel,rows}:{panel:typeof panels[number];rows:Entry[]}){
  return <section id={"signal-"+panel.id} tabIndex={-1} aria-label={panel.title}
    data-testid={"bets-"+panel.id} className="signal-panel rounded-xl border border-slate-200 bg-white p-3">
    <div className="flex items-center justify-between gap-2" style={{color:panel.color}}>
      <h2 className="text-base font-bold">{panel.title}</h2>
      <span className="text-sm font-bold tabular-nums">{rows.length}</span>
    </div>
    <p className="mt-1 text-xs leading-5 text-slate-600">{rows.length?panel.hint:panel.empty}</p>
    {rows.map(row=>{
      const {key,bet:b,check:c,reason,strategy,start,replacement}=row;
      if(b&&panel.id==="recommended")return <div key={key} className="mt-2"><EdgeCard expandable bet={b}/></div>;
      const held=b?.status?.text.match(/if (?:already )?(?:bought|bet)[:,]?\s+(hold|sell)\b/i)?.[1]?.toUpperCase();
      if(panel.id==="lean")return <LeanCard key={key} row={row} held={held}/>;
      return <details key={key} data-testid="decision-row" className="ciq-fold mt-2 border-t border-slate-100 pt-2 text-xs leading-5">
        <summary className="cursor-pointer break-words">
          {b&&<TierChip card={b}/>} <strong className="text-sm">{b?.pick??c?.pick}</strong>
          {b?.odds?" · Saved "+b.odds:!b&&c?" · First price "+c.price:""}
          <span className="block text-slate-600">{strategy}{Number.isFinite(Date.parse(start))?" · "+new Date(start).toLocaleString("en-US",{weekday:"short",hour:"numeric",minute:"2-digit",timeZone:"America/Chicago"})+" CT":""}</span>
          <span className="block"><strong style={{color:panel.color}}>{replacement?"SWITCH to "+replacement:panel.id==="pass"?"PASS":"WATCH ONLY"}</strong>
            {held&&!replacement?" · "+held+" if bought":""} · {reason}</span>
        </summary>
        <div className="mt-1 space-y-1 text-slate-700">
          <p>{b?.matchup??c?.matchup}</p>
          <MatchupReview compact matchup={b?.matchupReview} decision={b?.matchupDecision} isProp={b?.grade?.kind==="prop"} />
          {b?.status&&["not_recommended","switched"].includes(b.status.state)&&<p>{b.status.text}</p>}
          {b?.status?.now&&b.status.state==="recommended"&&<p>{b.status.now}</p>}
          {b?.priceCheck&&<p>{b.priceCheck.text}</p>}
          {b?.grade?.kind==="bts"&&b.edge?.model!=null&&<p>Projected hit rate: {b.edge.model}%</p>}
          {c&&<p>{b?"Separate strategy check: "+c.reason+". ":""}{c.book} first price {c.price}. {c.matches.length} initial {c.matches.length===1?"match":"matches"}.</p>}
          {c&&c.matches.length>0&&<p>{c.matches.join(" · ")}</p>}
          {c?.sport==="NHL"&&<p>Goalie data: <a className="underline" href="https://pucknightly.com/data-license">Puck Nightly</a> · <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</p>}
          {b?.permanentId&&<a className="block font-semibold text-blue-800" href={"/api/best-bets/originals/"+b.permanentId} target="_blank" rel="noopener noreferrer">Original pregame record</a>}
        </div>
      </details>;
    })}
  </section>;
}

const RESULT_STYLE: Record<ResultPick["result"], { label: string; color: string; bg: string }> = {
  won:     { label: "WON",     color: "#15803D", bg: "rgba(21,128,61,0.12)" },
  lost:    { label: "LOST",    color: "#B91C1C", bg: "rgba(185,28,28,0.10)" },
  push:    { label: "PUSH",    color: "#475569", bg: "rgba(71,85,105,0.12)" },
  pending: { label: "PENDING", color: "#B45309", bg: "rgba(180,83,9,0.10)" },
};

/** Today's picks with won/lost results, plus the previous 5 days. Grades itself as games finish. */
export function ResultsSection({ sport }: { sport: string }) {
  const { days, loading } = useBestBetsResults(5);
  const [sel, setSel] = useState(0);
  const inSport=(p:ResultPick)=>sport==="All"||p.sport===sport;
  const filt = (list: ResultPick[]) => list.filter(p => !p.historyOnly&&inSport(p));
  const rec = (list: ResultPick[]) => {
    const w = list.filter(p => p.result === "won").length, l = list.filter(p => p.result === "lost").length;
    return { w, l, pct: w + l ? Math.round((w / (w + l)) * 100) : null, pending: list.filter(p => p.result === "pending").length };
  };
  const all = rec(days.flatMap(d => filt(d.picks)));
  const day = days[sel];
  const history=day?.picks.filter(p=>p.historyOnly&&inSport(p))??[];
  const tracked=history.filter(p=>p.trackingOnly);
  const paper=rec(tracked);
  const pushes=tracked.filter(p=>p.result==="push").length;
  const withdrawn=tracked.filter(p=>p.noLongerRecommended).length;
  const list = day ? filt(day.picks) : [];
  const dr = rec(list);
  const pctColor = (pct: number | null) => pct == null ? "#64748b" : pct >= 70 ? "#15803D" : pct >= 55 ? "#B45309" : "#B91C1C";
  return (
    <section data-testid="best-bets-results" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.12)", borderRadius: 14, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: 15, fontWeight: 900, margin: 0 }}>Picks &amp; Results</h2>
        <span data-testid="best-bets-results-total" style={{ fontSize: 12, fontWeight: 800, color: pctColor(all.pct) }}>
          {loading?"Loading results…":`Official · 6 days: ${all.w}-${all.l}${all.pct != null ? ` (${all.pct}%)` : ""}`}
        </span>
      </div>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
        {days.map((d, i) => {
          const r = rec(filt(d.picks));
          const saved=d.picks.filter(inSport).length;
          const active = i === sel;
          return (
            <button key={d.date} aria-pressed={active} data-testid={`best-bets-results-day-${i}`} onClick={() => setSel(i)} style={{
              flexShrink: 0, padding: "5px 9px", borderRadius: 10, cursor: "pointer", textAlign: "center",
              border: `1px solid ${active ? "#131A24" : "rgba(19,35,58,0.12)"}`, background: active ? "#131A24" : "#FAF8F3", color: active ? "#fff" : "#334155",
            }}>
              <div style={{ fontSize: 11, fontWeight: 800 }}>{d.label}</div>
              <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.85 }}>{loading?"Loading…":saved?`${saved} saved`:"None saved"}</div>
              {r.w+r.l>0&&<div className="text-xs">Official {r.w}-{r.l}</div>}
              {r.pending>0&&<div className="text-xs">{r.pending} pending</div>}
            </button>
          );
        })}
      </div>
      {day && !loading && (
        <p style={{ fontSize: 11.5, margin: 0, color: "#334155" }}>
          <b>{day.label}:</b> {list.length ? `${list.length} official pick${list.length===1?"":"s"}` : "No official picks"}{dr.w+dr.l>0&&<b style={{color:pctColor(dr.pct)}}> · {dr.w}-{dr.l} ({dr.pct}%)</b>}{dr.pending ? ` · ${dr.pending} pending` : ""}
        </p>
      )}
      {day && list.length>0 && (
        <p data-testid="best-bets-results-basis" style={{ fontSize: 11, margin: 0, fontWeight: 700, color: "#15803D" }}>
          Saved before the start. Results use the original terms.
        </p>
      )}
      {loading && !list.length && <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>Loading graded picks…</p>}
      {tracked.length>0&&<div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
        <b>Tracking only · {tracked.length} saved</b>
        <p className="mt-1">{paper.w} won · {paper.l} lost{pushes>0&&` · ${pushes} pushed`}{paper.pending>0&&` · ${paper.pending} pending`}</p>
        <p className="mt-1">{withdrawn>0&&`${withdrawn} withdrawn before game time. `}These results don’t count toward the official record.</p>
      </div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {[...list,...history].map((p,index) => {
          const st = RESULT_STYLE[p.result];
          return (
            <div key={p.id}>
            {index===list.length&&<h3 className="mb-2 text-xs font-bold text-slate-700">Saved history ({history.length}) · Not counted</h3>}
            <div className="ciq-result" data-testid="best-bets-result-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 9px", borderRadius: 10, background: "#FAF8F3", border: "1px solid rgba(19,35,58,0.07)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 800, overflowWrap: "anywhere" }}>
                  <TierChip card={p}/> {p.pick}{p.odds ? <span style={{ color: "#64748b", fontWeight: 700 }}> {p.odds}</span> : null}
                </div>
                <div style={{ fontSize: 10.5, color: "#64748b", overflowWrap: "anywhere" }}>
                  {p.sport} · {strategyName(p)}{p.matchup ? ` · ${p.matchup}` : ""}{p.score ? ` · ${p.score}` : ""}
                </div>
                {p.historyOnly&&<p className="text-xs font-semibold text-slate-600">{p.trackingOnly?"Tracking only":"Not counted"}{p.noLongerRecommended&&<span data-testid="best-bets-result-not-recommended" style={{color:RED.color}}> · PASS · Withdrawn</span>}</p>}
                {p.permanentId && <a href={`/api/best-bets/originals/${p.permanentId}`} target="_blank" rel="noopener noreferrer" style={{fontSize:11}}>Original pregame record</a>}
              </div>
              <span data-testid={`best-bets-result-${p.result}`} style={{ flexShrink: 0, fontSize: 10, fontWeight: 900, padding: "3px 8px", borderRadius: 8, color: st.color, background: st.bg }}>{st.label}</span>
            </div>
            </div>
          );
        })}
      </div>
      <p style={{ fontSize: 11, color: "#475569", margin: 0 }}>Only saved picks are listed. Missing days stay empty. A later PASS does not erase the original or count as a sale.</p>
    </section>
  );
}

/** Track record by tier (logged + graded server-side) vs the 70% target, with auto-demotion status. */
function TrackRecordSection() {
  const { data, isLoading } = useBestBetsTrackRecord();
  const [open, setOpen] = useState(false);
  if (isLoading || !data?.byTier) return null;
  const target = data.target ?? 70;
  const fmt = (r?: TierRec) => !r || r.w + r.l + r.p === 0 ? "—" : `${r.w}-${r.l}${r.p ? `-${r.p}` : ""}`;
  const pctColor = (r?: TierRec) => r?.pct == null ? "#94a3b8" : r.pct >= target ? "#15803D" : r.pct >= 55 ? "#b8930a" : "#dc2626";
  const tiers = (["Verified", "Strong", "Lean", "Tracking"] as BetTier[]).filter(t => t !== "Tracking" || ((data.shownByTier ?? data.byTier)[t]?.season?.w ?? 0) + ((data.shownByTier ?? data.byTier)[t]?.season?.l ?? 0) > 0);
  const unitsFirst = data.v2 === true;
  const u = (x: TierRec) => `${x.units >= 0 ? "+" : ""}${x.units}u`;
  const cell: React.CSSProperties = { fontSize: 11.5, fontWeight: 800, textAlign: "center", padding: "5px 2px" };
  return (
    <section data-testid="best-bets-track-record" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.12)", borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ fontSize: 14, fontWeight: 900, margin: 0 }}>Track Record by Tier</h2>
        <span data-testid="track-header-summary" style={{ fontSize: 10.5, color: "#64748b", fontWeight: 700 }}>{unitsFirst && data.total ? `${u(data.total)} · ${data.total.pct ?? "-"}% · ` : ""}Target {target}%</span>
      </div>
      {data.pending>0&&<p className="text-xs text-slate-600">All sports and dates: {data.pending} pending, including upcoming games.</p>}
      {data.split && (() => {
        const t = splitLines(data.split);
        return (
          <div data-testid="track-headline" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span data-testid="track-headline-record" style={{ fontSize: 12.5, fontWeight: 900, color: data.split.headline.units >= 0 ? "#15803D" : "#b91c1c", lineHeight: 1.3 }}>{t.headline}</span>
            {t.lines.map(l => <span key={l} data-testid="track-headline-other" style={{ fontSize: 10.5, fontWeight: 700, color: "#64748b", lineHeight: 1.35 }}>{l}</span>)}
            <span className="text-xs text-slate-600">{data.firstEntryAt
              ? "From "+new Date(data.firstEntryAt).toLocaleDateString("en-US",{timeZone:"America/Chicago",year:"numeric",month:"short",day:"numeric"})+", new"
              : "Newer"} picks count only when marked BET at entry and still recommended at start with a saved price. Earlier results are unchanged.</span>
          </div>
        );
      })()}
      <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr 1fr", alignItems: "center", rowGap: 2 }}>
        <span style={{ fontSize: 10, color: "#64748b", fontWeight: 800 }}>TIER</span>
        {["7 DAYS", "30 DAYS", "SEASON"].map(h => <span key={h} style={{ fontSize: 10, color: "#64748b", fontWeight: 800, textAlign: "center" }}>{h}</span>)}
        {tiers.map(t => {
          const r = (data.shownByTier ?? data.byTier)[t];
          return (
            <div key={t} data-testid={`track-tier-${t.toLowerCase()}`} style={{ display: "contents" }}>
              <span style={{ fontSize: 12, fontWeight: 900, color: TIER_STYLE[t].color, display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                {TIER_STYLE[t].label}
                {data.demote?.[t] && <span data-testid={`track-demoted-${t.toLowerCase()}`} style={{ fontSize: 9, fontWeight: 800, color: "#b91c1c", background: "rgba(185,28,28,0.08)", borderRadius: 6, padding: "1px 5px" }}>Demoted</span>}
              </span>
              {[r?.d7, r?.d30, r?.season].map((x, i) => (
                <span key={i} style={{ ...cell, color: pctColor(x) }}>
                  {fmt(x)}{x?.pct != null && <span style={{ display: "block", fontSize: 10, fontWeight: 700 }}>{unitsFirst ? `${u(x)} · ${x.pct}%` : `${x.pct}% · ${u(x)}`}</span>}
                </span>
              ))}
            </div>
          );
        })}
      </div>
      <TrackRecordChart target={target} rows={tiers.map(t => ({ label: TIER_STYLE[t].label, color: TIER_STYLE[t].color, ...((data.shownByTier ?? data.byTier)[t] ?? {}) }))} />
      {(() => {
        const moved = tiers.map(t => ({ t, n: data.shownFromOtherTier?.[t] ?? 0 })).filter(x => x.n > 0);
        if (!moved.length) return null;
        const raw = data.byTier.Verified?.d30;
        return (
          <p data-testid="track-shown-tier-note" style={{ fontSize: 10.5, color: "#64748b", margin: 0, lineHeight: 1.45 }}>
            Each row counts picks under the tier they were shown as on the board.{" "}
            {moved.map(x => `${TIER_STYLE[x.t].label} includes ${x.n} pick${x.n === 1 ? "" : "s"} moved down from a higher tier`).join("; ")}.{" "}
            Demotion is checked on each pick's original tier{raw && raw.w + raw.l > 0 ? ` (${TIER_STYLE.Verified.label} 30 days: ${raw.w}-${raw.l}, ${raw.pct}%, ${raw.units >= 0 ? "+" : ""}${raw.units}u)` : ""}.
          </p>
        );
      })()}
      {data.bySource?.length > 0 && (
        <>
          <button onClick={() => setOpen(o => !o)} style={{ alignSelf: "flex-start", fontSize: 11, fontWeight: 700, color: "#3b82f6", background: "none", border: "none", cursor: "pointer", padding: 0 }}>
            {open ? "Hide" : "Show"} 30-day record by source
          </button>
          {open && data.bySource.map(s => (
            <div key={s.label} style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
              <span style={{ color: "#334155", fontWeight: 700 }}>{s.label}</span>
              <span style={{ fontWeight: 800, color: pctColor(s) }}>{fmt(s)}{s.pct != null ? ` (${s.pct}%)` : ""} · {s.units >= 0 ? "+" : ""}{s.units}u</span>
            </div>
          ))}
        </>
      )}
      <p style={{ fontSize: 10.5, color: "#64748b", margin: 0 }}>
        Historical tiers are shown as issued. New Strong picks require a separate review of win rate, profitability at worse prices and performance on later games. The {target}% minimum is a test, not a guarantee.
      </p>
    </section>
  );
}

/** Read-only, including games that have left the ranked pregame board. */
function TodayResults({ cards, extraGames }: { cards: ReturnType<typeof dayBoard>["cards"];extraGames:{id:string;sport:string;matchup:string}[] }) {
  const done = cards.filter(c => c.graded&&countedPick(c.p)).map(c => c.p);
  const units = done.reduce((s, p) => s + unitsFor(p.odds, p.result), 0);
  const w = done.filter(p => p.result === "won").length, l = done.filter(p => p.result === "lost").length, pu = done.filter(p => p.result === "push").length;
  const fmtU = (n: number) => `${n >= 0 ? "+" : ""}${(Math.round(n * 100) / 100).toFixed(2)}u`;
  return (
    <section data-testid="best-bets-today-results" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.12)", borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ fontSize: 14, fontWeight: 900, margin: 0 }}>Live and final</h2>
        {done.length > 0 && <span data-testid="best-bets-today-total" style={{ fontSize: 12, fontWeight: 800, color: units >= 0 ? "#15803D" : "#B91C1C" }}>{w}-{l}{pu ? `-${pu}` : ""} · {fmtU(units)}</span>}
      </div>
      {extraGames.map(g=><p key={g.id} className="text-xs text-slate-600">{g.sport} · {g.matchup} · Closed</p>)}
      {cards.map(({ p, label, score, graded }) => {
        const st = RESULT_STYLE[p.result === "void" ? "pending" : p.result];
        const savedScore = /^\d+-\d+$/.test(p.detail ?? "");
        return (
          <article key={p.permanentId} data-testid="best-bets-today-result" data-status={label}
            className="space-y-1 rounded-lg border border-slate-200 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span className="text-slate-600">{p.sport} · {strategyName(p)}{label==="FINAL"?" · FINAL":""}</span>
              <LockedResult result={p.result} phase={label}/>
              {graded && <span style={{ color: st.color }}>{fmtU(unitsFor(p.odds, p.result))}</span>}
            </div>
            <p className="break-words text-sm font-bold"><TierChip card={p}/> {p.pick} {p.odds}</p>
            <p className="text-slate-600">{p.matchup}</p>
            {p.result !== "void" && <p className="font-semibold">
              {score ?? (savedScore ? p.detail : "Score unavailable")}
              {p.detail && !savedScore ? " · " + p.detail : ""}
            </p>}
            {p.boardStatus === "not_recommended" && <p className="text-red-700">Not recommended at start</p>}
            {p.boardStatus === "switched" && <p className="text-red-700">Switched sides before start</p>}
          </article>
        );
      })}
      <p style={{ fontSize: 10.5, color: "#64748b", margin: 0 }}>Graded at the original saved price, 1 unit per card.</p>
    </section>
  );
}

/** Per-source goal tracker (plan item 7): win rate against the 70% minimum and 80% goal, plus units. */
function GoalTracker() {
  const { data } = useBestBetsTrackRecord();
  const goals = data?.goals ?? [];
  if (!goals.length) return null;
  const min = data?.target ?? STRONG_MIN_PCT, goal = data?.goal ?? GOAL_PCT;
  return (
    <section data-testid="best-bets-goals" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.12)", borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ fontSize: 14, fontWeight: 900, margin: 0 }}>Goal tracker by source</h2>
        <span style={{ fontSize: 10.5, color: "#64748b", fontWeight: 700 }}>Minimum {min}% · goal {goal}%</span>
      </div>
      {goals.map(g => {
        const pct = g.pct ?? 0;
        const color = g.pct == null ? "#94a3b8" : pct >= goal ? "#15803D" : pct >= min ? "#1d4ed8" : "#B91C1C";
        return (
          <div key={g.key} data-testid={`goal-${g.key}`} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 11.5 }}>
              <span style={{ fontWeight: 800, color: "#334155", minWidth: 0 }}>{g.label}{g.tracking && <span style={{ marginLeft: 6, fontSize: 9, fontWeight: 800, color: "#475569", background: "rgba(71,85,105,0.10)", borderRadius: 6, padding: "1px 5px" }}>Tracking</span>}</span>
              <span style={{ fontWeight: 800, color, whiteSpace: "nowrap" }}>{g.w}-{g.l}{g.p ? `-${g.p}` : ""}{g.pct != null ? ` · ${g.pct}%` : ""} · {g.units == null ? "units once priced" : `${g.units >= 0 ? "+" : ""}${g.units.toFixed(1)}u${g.unitsEstimated ? " est. at -110" : ""}`}</span>
            </div>
            <div aria-hidden style={{ position: "relative", height: 6, borderRadius: 4, background: "rgba(19,35,58,0.08)" }}>
              <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${Math.min(100, pct)}%`, background: color, borderRadius: 4 }} />
              <div title={`${min}% minimum`} style={{ position: "absolute", left: `${min}%`, top: -2, bottom: -2, width: 2, background: "#131A24" }} />
              <div title={`${goal}% goal`} style={{ position: "absolute", left: `${goal}%`, top: -2, bottom: -2, width: 2, background: "#15803D" }} />
            </div>
            {!g.enough && <span style={{ fontSize: 10, color: "#64748b" }}>{30 - (g.w + g.l)} more graded picks before it can be Strong</span>}
          </div>
        );
      })}
      <p style={{ fontSize: 10.5, color: "#64748b", margin: 0 }}>Season to date, all logged cards including Tracking. A source under {min}% after 30 graded picks cannot show as Strong.</p>
    </section>
  );
}

/** Owner-only preview of the Phase 2 and 3 rules: new pull rules, private Tracking groups, the shadow model and the replay. */
function OwnerV2Panel({ v2 }: { v2: boolean }) {
  const { data } = useQuery<any>({
    queryKey: ["/api/best-bets/owner/v2"],
    queryFn: async () => {
      const token = localStorage.getItem("ciq_token");
      const r = await fetch("/api/best-bets/owner/v2", { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      return r.ok ? r.json() : null;
    },
    refetchInterval: 120_000,
  });
  if (!data) return null;
  const rec = (r: any) => r ? `${r.w}-${r.l}${r.p ? `-${r.p}` : ""}${r.pct != null ? ` (${r.pct}%)` : ""} · ${r.units >= 0 ? "+" : ""}${r.units}u` : "-";
  const red = (data.pullRules ?? []).filter((r: any) => r.old.state !== "recommended" || r.next.red);
  return (
    <section data-testid="best-bets-owner-v2" style={{ background: "#F8FAFC", border: "1px dashed rgba(19,35,58,0.25)", borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 6, fontSize: 11.5 }}>
      <h2 style={{ fontSize: 13, fontWeight: 900, margin: 0 }}>Owner preview: Best Bets V2 {v2 ? "(on)" : "(off, BEST_BETS_V2 not set)"}</h2>
      {data.phaseC && <RobinhoodJournal/>}
      {data.phaseB?.study && <section data-testid="owner-edge-study" className="space-y-2 border-y border-slate-200 py-3">
        <h3 className="text-sm font-bold">Strategy tests · Paper only</h3>
        <p>First pregame observations, not live instructions. Robinhood requires a matched manual quote including fees. Sportsbook prices are separate comparisons.</p>
        <p>{data.phaseB.study.saved} observations saved. No automatic promotion to Best Bets.</p>
        {data.phaseB.study.delayed && <p role="status">Waiting for fresh data. Saved results may be incomplete.</p>}
        {data.phaseB.study.groups.map((g:any)=><div key={g.key} className="rounded-lg border border-slate-200 bg-white p-2">
          <strong>{ruleName(g.key)}</strong> · {g.label}
          <p>{g.w} wins, {g.n-g.w} losses · {g.n ? (100*g.w/g.n).toFixed(1)+"%" : "No decisions"} · {g.units.toFixed(2)}u · worse prices {g.stress.toFixed(2)}u</p>
        </div>)}
        <details>
          <summary className="cursor-pointer font-bold">Pregame checks ({data.phaseB.study.current.length})</summary>
          {data.phaseB.study.current.map((d:any)=><article key={d.id} className="my-2 rounded-lg border border-slate-200 bg-white p-2">
            <strong>{d.pick} · {d.action}</strong>
            <p>{ruleName(d.key)} · {d.book} · {d.price}</p>
            <p>Break-even {(100*d.cost).toFixed(1)}%{d.p!=null ? " · estimate "+(100*d.p).toFixed(1)+"% · edge "+(100*(d.p-d.cost)).toFixed(1)+" pts" : " · no probability estimate"}</p>
            <p>{d.reason} · Saved {new Date(d.at).toLocaleString()}</p>
          </article>)}
        </details>
      </section>}
      {data.phaseB && <section data-testid="owner-phase-b" className="space-y-2 border-y border-slate-200 py-3">
        <h3 className="text-sm font-bold">Phase B · Paper comparison only</h3>
        <p>Sportsbook prices, not Robinhood. Requires 100 settled wins or losses, at least 70% wins, positive units, a win rate above historical break-even and at least 2 points above current break-even.</p>
        <p>{data.phaseB.capture ? `First pregame checks saved: ${data.phaseB.saved}` : "Preview only. Saving is off."} Public picks are unchanged.</p>
        {data.phaseB.delayed && <p role="status">Phase B update delayed. Saved totals may be incomplete.</p>}
        {data.phaseB.capture && <div>
          <p>Original active signals at saved prices: {rec(data.phaseB.baseline)}</p>
          <p>Paper bets at first check: {rec(data.phaseB.paper)}</p>
        </div>}
        {data.phaseB.stale ? <p>Waiting for a fresh board.</p> : !data.phaseB.current.length && <p>No saved pregame cards.</p>}
        {data.phaseB.current.map((c:any) => (
          <article key={c.id} className="space-y-1 rounded-lg border border-slate-200 bg-white p-3">
            <p className="font-bold">{c.sport} · {c.pick} · Original {c.original ?? "unpriced"}</p>
            <p>Original signal: {c.active ? "active" : "inactive"} · Phase B: <strong>{c.verdict}</strong></p>
            <p>{c.group ? (c.price ? "Current group: " : "Saved group: ") + c.group : "No matching price group"}</p>
            <p>{c.live ? `Live: ${c.live.w}-${c.live.l} (${c.live.hit}%) · ${c.live.units}u · historical break-even ${c.live.breakEven}%` : "No qualifying live record for this group."}</p>
            <p>{c.price ? `Current ${c.price} · ${c.priceSource} · break-even ${c.breakEven}%` : "Current price unavailable for these terms."}</p>
            {!!c.reasons.length && <p className="text-red-800">{c.reasons.join(" · ")}</p>}
            {c.archive && <p className="text-slate-500">Backtest, not verified: {c.archive}</p>}
          </article>
        ))}
      </section>}
      <b>Pull rules, old vs new ({red.length} cards differ or are red)</b>
      {red.map((r: any) => (
        <div key={r.permanentId} style={{ display: "flex", flexDirection: "column" }}>
          <span style={{ fontWeight: 800 }}>{r.sport} {r.pick} {r.odds ?? ""}</span>
          <span>Old: {r.old.state}{r.old.reason ? ` (${r.old.reason})` : ""}</span>
          <span style={{ color: r.next.red ? "#B91C1C" : "#15803D" }}>New: {r.next.text}</span>
        </div>
      ))}
      <b>Private Tracking groups</b>
      {(data.tracking ?? []).map((t: any) => <span key={t.key}>{t.key}: {rec(t.rec)} · {t.returned ? "back on the public board" : "private until 30+ graded at 70%+ with positive units"}</span>)}
      {data.shadow && <>
        <b>Shadow model vs strategy picks</b>
        {Object.values(data.shadow.summary ?? {}).map((s: any) => <span key={s.sport}>{s.sport}: day {s.days} of 14 · model {rec(s.shadow)} · strategy {rec(s.strategy)}{s.beats ? " · model ahead" : ""}</span>)}
      </>}
      {data.replay?.summary && <>
        <b>Replay {data.replay.from} to {data.replay.through}</b>
        <span>Old rules: {rec(data.replay.summary.old)}</span>
        <span>New rules: {rec(data.replay.summary.next)}</span>
      </>}
      <PropModelReplay />
    </section>
  );
}

/** Owner only: NFL prop model v2 replay (shadow). v1 still drives every pick. */
function PropModelReplay() {
  const { data } = useQuery<any>({
    queryKey: ["/api/nfl/props/model-replay"],
    queryFn: async () => { const r = await fetch("/api/nfl/props/model-replay"); return r.ok ? r.json() : null; },
    refetchInterval: 300_000,
  });
  const rp = data?.replay;
  const rec = (r: any) => r && r.w + r.l + r.p > 0 ? `${r.w}-${r.l}${r.p ? `-${r.p}` : ""}${r.pct != null ? ` (${r.pct}%)` : ""} · ${r.units >= 0 ? "+" : ""}${r.units}u` : "-";
  const gate = (label: string, g: any) => <span style={{ color: g?.pass ? "#15803D" : "#B91C1C" }}>{g?.pass ? "Pass" : "Fail"}: {label}{g?.pct != null ? ` (${g.pct}%)` : ""}</span>;
  const cell = { padding: "1px 6px", whiteSpace: "nowrap" as const };
  return (
    <div data-testid="prop-model-replay" style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
      <b>NFL prop model v2 replay (shadow, v1 still drives picks)</b>
      {!rp ? <span>{data?.status?.running ? "Replay running..." : data?.status?.lastError ? `Replay failed: ${data.status.lastError}` : "Replay not run yet (first run about 5 minutes after deploy, then daily)."}</span> : <>
        <span>{rp.from} to {rp.through} · {rp.counts.rebuilt} of {rp.counts.graded} graded props rebuilt{rp.loggedLines != null ? ` (from ${rp.loggedLines} logged lines, each prop counted once per game)` : ""} · run {new Date(rp.runAt).toLocaleString()}</span>
        <span>v1 as logged: {rec(rp.v1)} · v2 all: {rec(rp.v2All)} · v2 plays (edge 5+): {rec(rp.v2Plays)}</span>
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", fontSize: 11 }}>
            <thead><tr><th style={cell}>Market and side</th><th style={cell}>v1</th><th style={cell}>v2 all</th><th style={cell}>v2 plays</th></tr></thead>
            <tbody>{rp.byMarketSide.map((m: any) => <tr key={m.key}><td style={cell}>{m.label}</td><td style={cell}>{rec(m.v1)}</td><td style={cell}>{rec(m.v2)}</td><td style={cell}>{rec(m.v2Plays)}</td></tr>)}</tbody>
          </table>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", fontSize: 11 }}>
            <thead><tr><th style={cell}>Edge</th><th style={cell}>v1</th><th style={cell}>v2</th></tr></thead>
            <tbody>{rp.byEdge.map((b: any) => <tr key={b.bucket}><td style={cell}>{b.bucket}</td><td style={cell}>{rec(b.v1)}</td><td style={cell}>{rec(b.v2)}</td></tr>)}</tbody>
          </table>
        </div>
        <b>Gates (v2 plays, break-even {rp.breakEven}% at -110)</b>
        {gate("over 52.4% overall", rp.gates.overall)}
        {gate("over 52.4% on Overs", rp.gates.overs)}
        {gate("over 52.4% on Unders", rp.gates.unders)}
        <span style={{ color: rp.gates.edgeLadder.pass ? "#15803D" : "#B91C1C" }}>{rp.gates.edgeLadder.pass ? "Pass" : "Fail"}: larger edges hit more ({rp.gates.edgeLadder.used.length ? rp.gates.edgeLadder.used.join(", ") : `no bucket has ${rp.gates.edgeLadder.minDecisions}+ decisions`})</span>
        <span>{rp.allGatesPass ? "All gates pass. Switching still needs your approval (Phase 3)." : "Gates not met. v2 stays in shadow."}</span>
      </>}
      {data?.liveShadow && <span>Live shadow: {data.liveShadow.rebuilt} of {data.liveShadow.rows} current props rebuilt · same side {data.liveShadow.sameSide} · v1 plays {data.liveShadow.v1Plays} · v2 plays {data.liveShadow.v2Plays}</span>}
    </div>
  );
}
