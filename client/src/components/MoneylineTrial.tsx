import { useEffect, useState } from "react";
import { offerToExit } from "@shared/ticket-guidance";
import { PickQuality } from "./PickQuality";
import { StrategyPerformance } from "./StrategyPerformance";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { Scorecard } from "../../../server/ml-scorecard";
import type { PropLineReport } from "../../../server/ml-propline";
import type { reportFrames } from "../../../server/ml-split-audit";

type Game=Scorecard["live"][number];
const signals={market:"Retail consensus",calibrated:"Recalibrated",form:"Team form",news:"Team + news",sharp:"Pinnacle + Circa",
  split:"Team + splits",combined:"Team + news + splits",agreement:"Combined + sharp check"};
const baseballSignals={market:"Retail consensus",form:"MLB form + availability",sharp:"Pinnacle + Circa",
  split:"Retail + PropLine",combined:"MLB + PropLine",agreement:"MLB + recent PropLine"};
const shops:Record<string,string>={draftkings:"DraftKings",fanduel:"FanDuel",betmgm:"BetMGM",williamhill_us:"Caesars",betrivers:"BetRivers"};
const format=(v:number|null,dp=1)=>v==null?"N/A":v.toFixed(dp);
const pct=(v:number|null)=>v==null?"N/A":format(100*v)+"%";
const odds=(v:number|null)=>v==null?"N/A":v>0?"+"+v:String(v);
const clock=(v:string)=>new Date(v).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Chicago"})+" CT";
const field="rounded-md border border-border bg-background text-foreground px-2 py-1.5 text-xs w-full min-w-0";

function Ticket({g,reload}:{g:Game;reload:()=>void}){
  const [amount,setAmount]=useState(""),[note,setNote]=useState(""),[saving,setSaving]=useState(false);
  const [verification,verify]=useState<{at:number;id:string;decision:string}|null>(null);
  useEffect(()=>{
    if(!verification)return;
    const expires=Math.min(verification.at+60000,Date.parse(g.game.start),Date.parse(g.expires??g.game.start));
    const timer=window.setTimeout(()=>verify(null),Math.max(0,expires-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[verification,g.expires,g.game.start]);
  if(!g.original)return null;
  if(g.game.sport==="nhl")return <p>Original: {g.game[g.original.side]} ML {odds(g.original.price)}. Research only. No sale or switch.</p>;
  const original=g.original;
  const maximum=original.price==null?0:original.price<0?1-100/original.price:1+original.price/100;
  const valid=amount.trim()!==""&&Number.isFinite(+amount)&&+amount>=0&&+amount<=maximum;
  const verified=verification?.id===original.id&&verification.decision===g.checked&&
    Date.now()-verification.at<60000&&Date.now()<Date.parse(g.expires??"")&&Date.now()<Date.parse(g.game.start);
  const sale=offerToExit(+amount,!!verified&&valid&&!g.research,g.held,original.price??0);
  async function record(){
    if(!valid||!window.confirm("Record an already completed cash-out of "+amount+"u per 1u staked? This saves a permanent record only. It cannot sell a bet."))return;
    setSaving(true);
    try{
      await apiRequest("POST","/api/owner/moneyline/exit",{id:original.id,net:+amount,confirmed:true});
      setNote("Confirmed exit saved.");reload();
    }catch{setNote("Not recorded. Check the original, start time and existing exits.");}
    finally{setSaving(false);}
  }
  return <div className="text-xs border-t border-border pt-2 mt-2 space-y-1">
    <div>Original: {g.game[original.side]} ML {odds(original.price)}. {original.check.ev!=null&&
      (original.check.clears?"Cleared":"Did not clear")+" the original price test."}</div>
    {g.exit!=null?<div>Confirmed return: {format(g.exit,2)}u for 1u staked.</div>:g.active&&<>
      <p><strong>{sale==="SELL"?"SELL at the verified offer only.":"HOLD if bought."}</strong> {g.held==null?"No current valuation.":"Estimated return "+format(g.held,2)+"u per 1u staked."} {g.side&&g.side!==original.side?"Do not add the opposing side while holding this ticket.":""}</p>
      <details className="pt-1"><summary className="cursor-pointer font-semibold">{g.research?"Log a completed cash-out":"Compare a cash-out"}</summary>
        <p className="my-2 text-muted-foreground">Enter the book’s net payout including stake, per unit risked. {g.research?"Only record a completed exit. This model cannot recommend a sale or switch.":"A sale needs more than the estimated return plus 0.02u."} No bet is placed or sold here.</p>
        <div className="flex flex-wrap gap-2 items-center">
          <input className={field+" max-w-[9rem]"} type="number" aria-label="Net cash-out return in units" placeholder="Return in units" min="0" step="0.01" value={amount} onChange={e=>{verify(null);setAmount(e.target.value);}}/>
          <button type="button" className="font-semibold underline disabled:opacity-40" disabled={!valid||saving} onClick={record}>Log completed exit</button>
        </div>
        {!g.research&&valid&&g.held!=null&&<label className="flex gap-2 items-start mt-2">
          <input type="checkbox" checked={!!verified} onChange={e=>verify(e.target.checked?{at:Date.now(),id:original.id,decision:g.checked}:null)}/>
          I verified this current net offer for this ticket in my sportsbook. Recheck after 60 seconds.
        </label>}
        {note&&<div role="status">{note}</div>}
      </details>
    </>}
  </div>;
}
function BaseballContext({g}:{g:Game}){
  const r=g.research,c=r?.context;
  if(!r)return null;
  return <div className="space-y-1 mt-2">
    <p className="font-medium">Game {r.gamePk} · {r.disposition==="review"?"Needs review":r.disposition==="void"?"Void":
      r.screen?"Met the paper threshold":"Did not qualify"}</p>
    <FavoriteEdge edge={r.edge} baseball/>
    {c?.reason&&c.reason!==g.why&&<p>{c.reason}</p>}
    {c?.teams&&(["away","home"] as const).map(s=>{
      const t=c.teams![s];
      return <div key={s} className="border-t border-border pt-1">
        <strong>{g.game[s]}</strong> · {t.starter} ({t.hand}) · Starter xwOBA allowed {format(t.starterX,3)}
        <p>Relief pitches, 3 days: {t.relief?.pitches??"N/A"} · Opposite-side bats: {t.platoon}/9 vs {t.opposing}</p>
        <p>Lineup xwOBA: {format(t.lineupX,3)} ({t.covered}/9) · {c.statcastYear} Statcast</p>
        {!!t.flagged.length&&<p>ESPN flags: {t.flagged.join(", ")}</p>}
      </div>;
    })}
    {c?.weather&&<p>{c.venue} · {c.weather.condition}, {c.weather.temp}°F · {c.weather.wind}</p>}
    {c?.availability&&<p>ESPN availability checked {clock(c.availability)}</p>}
    {r.gap!=null&&<p>Handle minus tickets: {format(r.gap)} points. {r.splitRecent?"Both sides changed in 30 minutes.":"At least one side last changed over 30 minutes ago."}</p>}
  </div>;
}
function Decision({g,reload}:{g:Game;reload:()=>void}){
  const [,refresh]=useState(0);
  useEffect(()=>{
    const timers=[g.expires,g.game.start].map(t=>t&&Date.parse(t)).filter((n):n is number=>typeof n==="number"&&n>Date.now())
      .map(t=>window.setTimeout(()=>refresh(i=>i+1),Math.min(2147483647,t-Date.now()+1)));
    return ()=>timers.forEach(t=>window.clearTimeout(t));
  },[g.game.start,g.expires]);
  if(g.active&&Date.now()>=Date.parse(g.game.start))g={...g,active:false,held:null};
  else if(g.active&&(g.action==="BET"||g.held!=null)&&!(Date.now()<Date.parse(g.expires??"")))
    g={...g,held:null,action:"PASS",why:"Quote expired. Recheck required"};
  const shop=g.book?shops[g.book]:null;
  const opposing=g.original&&g.original.side!==g.side&&g.exit==null;
  return <article className="rounded-lg border border-border p-3 text-xs leading-relaxed min-w-0 only:col-span-full">
    <div className="flex flex-wrap gap-1 justify-between text-muted-foreground"><span>{g.game.away} at {g.game.home}</span><span>{clock(g.game.start)}</span></div>
    <div className="text-sm font-bold mt-1">{g.active?(g.action==="BET"&&opposing?"Paper SWITCH only if unbought or exited":g.action==="BET"?"Paper BET":"PASS"):"Final paper decision: "+g.finalAction}
      {g.research&&g.side?" · Paper price":""}
      {g.side?" · "+g.game[g.side]+" ML "+odds(g.price):""}{shop?" at "+shop:""}{!g.active&&g.result?" · "+(g.research?"Paper ":"")+g.result:""}</div>
    <div>{g.why}. {!g.research&&g.game.sport!=="nhl"&&g.check.limit!=null?"Price limit "+g.check.limit+" or better after recheck.":""}</div>
    {g.active&&g.action==="BET"&&<p>Private test only. Maximum 1u for the entire game, not per signal.</p>}
    {g.game.sport==="nhl"&&<p>Goalies (away / home): {g.hockey?.away??"Unconfirmed"} / {g.hockey?.home??"Unconfirmed"}. Paper research only.</p>}
    {g.research&&<p className="text-muted-foreground">Research only. No verified betting edge or ticket terms.</p>}
    <div className="grid grid-cols-2 gap-1 my-2 tabular-nums">
      <span>Win estimate <b>{pct(g.p)}</b></span><span>Break-even <b>{pct(g.check.required)}</b></span>
      <span>Est. return <b>{pct(g.check.ev)}</b></span><span>Market <b>{pct(g.market)}</b></span>
    </div>
    <div className="text-muted-foreground">Checked {clock(g.checked)}</div>
    <details className="pt-1">
      <summary className="cursor-pointer font-semibold">Signals and changes</summary>
      <div className="pt-1">Sharp books {pct(g.sharp)} · Change {pct(g.sharpMove)} · Market change {pct(g.marketMove)}</div>
      <div>{g.split&&g.split.at?(g.research?"PropLine · DraftKings: ":"Playbook: ")+g.split.tickets+"% tickets, "+g.split.money+"% dollars at "+clock(g.split.at):"Timestamped splits unavailable"}</div>
      {g.research?<BaseballContext g={g}/>:<div>{g.reports?"ESPN updates: away "+clock(g.reports[0])+", home "+clock(g.reports[1]):"Player reports incomplete"}</div>}
      {g.range&&<div>In/out estimates: {pct(g.range[0])} to {pct(g.range[1])}</div>}
      {g.prior&&<div>First check: {g.prior.bet?g.research||g.game.sport==="nhl"?"Paper qualifier":"BET":"PASS"} {g.prior.side?g.game[g.prior.side]:""} {odds(g.prior.price)} · {pct(g.prior.p)}</div>}
    </details>
    <Ticket g={g} reload={reload}/>
  </article>;
}
function Results({data:d,reload}:{data:Scorecard;reload:()=>void}){
  const f=d.first,n=f.w+f.l;
  const mlb=d.filter.sport==="mlb";
  const labels:[string,Scorecard["first"]][]=[[mlb?"First paper test":"First decision",f],[mlb?"Latest paper test":"Latest advice",d.latest],["Every favorite",d.market],["Original board",d.original],["Latest board",d.current],["All original IDs",d.tickets]];
  if(mlb&&d.priced)labels.splice(1,0,["First priced test",d.priced]);
  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-1"><h3 className="text-sm font-bold">Pregame decisions</h3>
      <span className="text-xs text-muted-foreground">{n} settled {mlb?"paper picks":"first bets"} · Review starts at 300</span></div>
    {d.live.length?<div className="grid grid-cols-1 lg:grid-cols-2 gap-2">{d.live.map(g=><Decision key={g.key} g={g} reload={reload}/>)}</div>:
      <div className="text-sm py-3 px-3 rounded-lg bg-muted/50">No upcoming games match these filters. No bet is required.</div>}
    <div className="overflow-x-auto">
      <table className="text-xs w-full tabular-nums text-right whitespace-nowrap">
        <thead className="text-muted-foreground"><tr>{["Record","W-L-P","Win","Units","ROI","Pass","Missing","Pending",...(mlb?["Void","Review"]:[])].map((s,i)=><th key={s} className={"py-2 pr-3 "+(!i?"text-left":"")}>{s}</th>)}</tr></thead>
        <tbody>{labels.map(([label,r])=><tr className="border-t border-border" key={label}>
          <th className="text-left pr-3 py-2">{label}</th>{[r.w+"-"+r.l+"-"+r.push,pct(r.rate),format(r.units,2),pct(r.roi),r.passes,r.missing,r.pending,...(mlb?[r.voids,r.review]:[])].map((s,i)=><td key={i} className="pr-3">{s}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="text-xs text-muted-foreground">Rows overlap. {mlb?
      "The first test includes missed windows. First priced and Every favorite use the first verified offer, even if it fails the 2% test. Every favorite has no price hurdle. Original tickets with unknown terms stay in review.":
      "The first two count one decision per game. Every favorite uses the first available window, without a price hurdle. Original IDs can include both sides."} Passes never count as wins or losses.</p>
    {mlb&&d.common&&<details className="text-xs">
      <summary className="font-bold cursor-pointer">Compare signals on the same games ({d.common[0]?.stats.games??0})</summary>
      <p className="text-muted-foreground my-2">First check per game with retail, MLB, sharp and PropLine inputs together. All tests use the same price. Recent changes are an additional filter. These records overlap.</p>
      {!!d.common[0]?.stats.games&&<div className="overflow-x-auto"><table className="w-full tabular-nums text-right whitespace-nowrap">
        <thead><tr><th className="text-left">Signal</th>{["W-L","Units","ROI","Pass","Pending","Void","Review"].map(k=><th key={k} className="pl-3">{k}</th>)}</tr></thead>
        <tbody>{d.common.map(({name,stats:r})=><tr key={name} className="border-t border-border">
          <th className="py-2 text-left">{name}</th>{[r.w+"-"+r.l,format(r.units,2),pct(r.roi),r.passes,r.pending,r.voids,r.review].map((v,i)=><td key={i} className="pl-3">{v}</td>)}
        </tr>)}</tbody>
      </table></div>}
    </details>}
    <div className="text-xs font-semibold">Confirmed exits: {d.exits.count} · {format(d.exits.units,2)}u net, separate from game grades</div>
    <details className="text-xs">
      <summary className="font-bold cursor-pointer">First-decision accuracy and price checks</summary>
      <div className="space-y-1 mt-2 leading-relaxed">
        <p>Coverage: {f.games-f.missing} of {f.games} · {f.forecasts} paired final forecasts</p>
        <p>95% win range: {f.winInterval?f.winInterval.map(pct).join(" to "):"N/A"} · Targets: 70% and 80%</p>
        <p>Approx. 95% ROI lower bound by game day: {pct(f.roiLow)} · Five points worse: {pct(f.worse)}</p>
        <p>Closing value: {pct(f.clv)} across {f.closes} independent later closes</p>
        <p>Same price and book: {d.matched.n} matches · Trial {pct(d.matched.trial)} vs other favorites {pct(d.matched.control)}</p>
        <p>Brier: {format(f.brier,4)} vs market {format(f.marketBrier,4)} · Log loss: {format(f.logLoss,4)} vs market {format(f.marketLog,4)}. Lower is better.</p>
        {f.calibration.map(b=><p key={b.from}>{pct(b.p)} predicted · {pct(b.actual)} won ({b.n} games)</p>)}
      </div>
    </details>
    {!!d.recent.length&&<details><summary className="cursor-pointer text-xs font-bold">Recent frozen decisions ({d.recent.length})</summary>
      <div className="grid lg:grid-cols-2 gap-2 mt-2">{d.recent.map(g=><Decision key={g.key} g={g} reload={reload}/>)}</div>
    </details>}
  </>;
}
type FeedStatus={active:boolean;ready:boolean;delayed:boolean;lastRun:string|null;report:PropLineReport|null};
function SplitCapture(){
  const path="/api/owner/moneyline/propline";
  const {data,error,isLoading}=useQuery<FeedStatus>({queryKey:[path],queryFn:()=>apiRequest("GET",path).then(r=>r.json()),
    retry:false,refetchInterval:60000,gcTime:0});
  const r=data?.report;
  const status=isLoading?"Checking…":error||!data?"Unavailable":!data.active?"Off":data.delayed?"Delayed":
    !data.ready||!r?"Starting":r.stopped?"Paused for today":r.used+" of "+r.cap+" requests today (UTC)";
  return <details className="rounded-lg border border-border p-3 text-xs">
    <summary className="cursor-pointer font-semibold">PropLine capture · {status}</summary>
    <p className="mt-2 text-muted-foreground">{data&&!data.active?"Capture is off. ":""}DraftKings splits can filter MLB research samples. They never change win probabilities or Best Bets.</p>
    {r&&!error&&<>
      <p className="mt-2 font-medium">Last 30 days · Early and closing checks</p>
      {r.leagues.map(row=><div className="border-t border-border mt-2 pt-2" key={row.sport}>
        <div className="flex flex-wrap justify-between gap-1 tabular-nums">
          <strong>{row.sport.toUpperCase()}</strong>
          <span>{row.captured} saved · {row.recent} recent · {row.gaps} {row.gaps===1?"gap":"gaps"}</span>
        </div>
        <div className="mt-1 text-muted-foreground">{row.last?clock(row.last)+" · "+row.reason:"No checks recorded"}</div>
      </div>)}
      <p className="mt-2 text-muted-foreground">Recent means each side changed within 30 minutes of the check. A price change alone can count. These are observations, not wins or bets.</p>
    </>}
  </details>;
}
type AuditRows=ReturnType<typeof reportFrames>;
const points=(n:number)=>(n>0?"+":"")+format(n)+" pp";
function FavoriteEdge({edge,baseball=false,hockey=false}:{edge:AuditRows[number]["edge"];baseball?:boolean;hockey?:boolean}){
  if(!edge)return null;
  const r=edge.read;
  const change=(v:number|null)=>v==null?"N/A":points(v*100);
  return <section className="rounded-md border border-border p-2 my-2 space-y-1 tabular-nums">
    <strong>Favorite value · {r?.value?"Meets paper threshold":"PASS"}</strong>
    {edge.notices.map(n=><p key={n}>{n}</p>)}
    {!r?<p>{edge.why}</p>:<>
      <div className="grid grid-cols-2 gap-1">
        <span>Model <b>{pct(r.p)}</b></span><span>Break-even <b>{pct(r.required)}</b></span>
        <span>Edge {change(r.edge)}</span><span>Est. return {pct(r.ev)}</span>
      </div>
      <p>Fair market {pct(r.market)} · 2% price limit {odds(r.limit)}{r.limit!=null?" or better":""}</p>
      {!r.value&&<p>{edge.why}</p>}
      <p>Player check {edge.checked?clock(edge.checked):"unavailable"} · Forecast change {change(r.forecastMove)}</p>
      <p>Pinnacle {pct(r.pinnacle)} · Circa {pct(r.circa)} · {r.confirms==null?"Incomplete":r.confirms?"Both confirm":"Not confirmed"}</p>
      <p>{r.move?"Market change: "+change(r.move.move)+" across "+r.move.books.length+" books":"No comparable early and closing prices"}</p>
      {r.relativeMove!=null&&<p>Forecast change minus market change: {change(r.relativeMove)}</p>}
      {(["prop","play"] as const).map(k=>{
        if(baseball&&k==="play"||hockey&&k==="prop")return null;
        const s=r[k];
        return <div className="pt-1 border-t border-border" key={k}>
          <strong>{k==="prop"?"PropLine":"Playbook"} combined: {s.combined?"Paper qualifier":"PASS"}</strong>
          <p>{s.current?"Money minus tickets "+points(s.current.gap):"Split unavailable"} · {s.reverse===null?"Reverse move unknown":
            !s.reverse?"No reverse move":s.toward?"Reverse move favors favorite":"Reverse move opposes favorite"}</p>
          {s.why&&<p className="text-muted-foreground">{s.why}</p>}
        </div>;
      })}
    </>}
    <p className="text-muted-foreground">Saved research only. A money gap does not identify professional bettors. No sale or switch.</p>
  </section>;
}
export function AuditList({rows}:{rows:AuditRows}){
  return <div className="space-y-3 mt-2 leading-relaxed">
    <p>PASS · Research only. No sale or switch. Each feed must show more money than tickets on a favorite that clears the team and news test. Neither feed changes the forecast.</p>
    {!rows.length&&<p>No saved comparisons in the last seven days.</p>}
    {rows.map(r=><article className="border-t border-border pt-2 space-y-1" key={r.game.event+r.game.start}>
      <strong>{r.game.away} at {r.game.home} · {clock(r.game.start)}</strong>
      {r.cards.map(c=><p key={c.id}>Original pick: {r.game[c.side]} ML {odds(c.price)} · {pct(c.forecast)} · {clock(c.at)}</p>)}
      <p>{r.game.sport==="nhl"?"First form + split screen":"First combined test"}: {r.game.sport==="nhl"&&r.first.action==="BET"?"Paper qualifier":r.first.action} · {r.first.side?r.game[r.first.side]:"No favorite"} {odds(r.first.price)} · {pct(r.first.p)} · {clock(r.first.at)}</p>
      <p>Latest {r.window==="late"?"closing":"early"} check: {r.side?r.game[r.side]+" ML":"No favorite"} {odds(r.price)} {r.book&&shops[r.book]} · {clock(r.at)} · {r.checks} saved</p>
      <p>Team + news: {pct(r.p)} · {r.baseline.why}</p>
      <FavoriteEdge edge={r.edge} hockey={r.game.sport==="nhl"}/>
      <div className="grid gap-2 sm:grid-cols-2">
        {(["prop","play"] as const).map(k=>{
          if(r.game.sport==="nhl"&&k==="prop")return null;
          const {current:c,delta:d,screen,why,missing}=r[k];
          return <div key={k} className="rounded-md bg-muted/50 p-2 min-w-0">
            <strong>{k==="prop"?"PropLine · DraftKings":"Playbook"} gap test: {missing?"Unavailable":screen?"Qualifies on paper":"PASS"}</strong>
            {!missing&&<p>{!screen?(r.first.action==="BET"?"Changes to PASS":"Still PASS"):
              r.first.action==="PASS"?"New paper qualifier":r.side!==r.first.side?"Favorite changed":"Still qualifies"}</p>}
            {c&&<>
              <p>{format(c.tickets)}% tickets · {format(c.money)}% money · {points(c.gap)} gap</p>
              <p>Updated {clock(c.at)}{c.dk!=null?" · DK "+odds(c.dk):""}</p>
              {c.changed&&<p>Side last changed {clock(c.changed)}</p>}
              {d&&<p>Since early: tickets {points(d.tickets)}, money {points(d.money)}</p>}
            </>}
            <p className="text-muted-foreground">{why}</p>
          </div>;
        })}
      </div>
    </article>)}
  </div>;
}
function SplitAudit({sport}:{sport:string}){
  const path="/api/owner/moneyline/split-audit?sport="+sport;
  const {data,error,isLoading}=useQuery<AuditRows>({queryKey:[path],queryFn:()=>apiRequest("GET",path).then(r=>r.json()),
    retry:false,refetchInterval:60000,gcTime:0});
  return <details className="rounded-lg border border-border p-3 text-xs">
    <summary className="cursor-pointer font-semibold">{sport.toUpperCase()} split comparison · {isLoading?"Checking…":error||!data?"Unavailable":data.length+(data.length===1?" game":" games")+" · 7 days"}</summary>
    {data&&!error&&<AuditList rows={data}/>}
  </details>;
}
export function MoneylineTrial(){
  const [f,set]=useState({sport:"nba",strategy:"combined",book:"all",band:"all",version:"pregame-v1",terms:"action"});
  const mlb=f.sport==="mlb",nhl=f.sport==="nhl";
  const path="/api/owner/moneyline/scorecard?"+new URLSearchParams(f);
  const query=useQuery<Scorecard>({queryKey:[path],queryFn:()=>apiRequest("GET",path).then(r=>r.json()),retry:false,refetchInterval:60000,gcTime:0});
  function filter(key:keyof typeof f,label:string,items:Record<string,string>){
    return <label className="text-xs text-muted-foreground min-w-0">{label}
      <select aria-label={label} className={field+" mt-1"} value={f[key]} onChange={e=>{
        const value=e.target.value;
        if(key==="sport")set({...f,sport:value,version:value==="mlb"?"mlb-research-v1":value==="nhl"?"nhl-form-v1":"pregame-v1",
          strategy:value==="mlb"?"market":value==="nhl"?"news":"combined",terms:"action",band:"all",book:"all"});
        else set({...f,[key]:value});
      }}>
        {Object.entries(items).map(([v,s])=><option key={v} value={v}>{s}</option>)}
      </select>
    </label>;
  }
  return <section className="rounded-xl border border-border p-3 sm:p-4 space-y-3 mt-2 min-w-0" data-testid="moneyline-trial">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-bold">Moneyline trial <span className="text-xs font-normal text-muted-foreground">(owner only)</span></h2>
      <button className="text-xs font-semibold underline" disabled={query.isFetching} onClick={()=>query.refetch()}>Refresh</button>
    </div>
    {mlb?<div className="text-xs space-y-1 rounded-lg bg-muted/50 p-3 leading-relaxed">
      <strong>PASS · MLB research only</strong>
      <p>The form model lost 19.91 units on 254 paper picks in the 2023 opening-price test. This was not a splits test. The 2% threshold is not proof of an edge.</p>
      <p>Only full-game favorites qualify. Action ignores a starter change for settlement. Listed pitchers must both start. Unclear results stay in review.</p>
      <p>PropLine tests require a higher share of money than tickets. Recent also requires both selections to have changed in 30 minutes.</p>
    </div>:<p className="text-xs text-muted-foreground">Private test, not Best Bets. Each forecast needs a 2% expected return to qualify. A projected winner can still be a pass.</p>}
    {nhl?<p className="text-xs rounded-lg bg-muted/50 p-3 leading-relaxed"><strong>PASS · NHL research only.</strong> Full game including overtime and shootouts. Last 10 games and rest adjust the market estimate. Unconfirmed goalies or incomplete injury checks block the team test. Playbook only, when timestamped.</p>:<SplitCapture/>}
    {!mlb&&<SplitAudit sport={f.sport}/>}
    <div className={"grid grid-cols-2 gap-2 "+(mlb?"md:grid-cols-3":"md:grid-cols-5")}>
      {filter("sport","League",{nba:"NBA",nfl:"NFL",nhl:"NHL",mlb:"MLB"})}{filter("strategy",mlb?"Source and signal":"Signal",mlb?baseballSignals:nhl?{news:"NHL form + news",market:signals.market,sharp:signals.sharp}:signals)}
      {filter("book","Book",{all:"All books",original:"Board only",...shops})}
      {filter("band","Price",{all:"All prices",light:"-150 or better",middle:"-151 to -250",heavy:"-251 or worse"})}
      {filter("version","Model",mlb?{"mlb-research-v1":"MLB research v1"}:nhl?{"nhl-form-v1":"NHL form v1"}:{"pregame-v1":"Pregame v1"})}
      {mlb&&filter("terms","Paper terms",{action:"Action",listed:"Listed pitchers"})}
    </div>
    {!mlb&&!nhl&&<PickQuality key={f.sport} sport={f.sport}/>}
    <StrategyPerformance sport={f.sport} terms={f.terms}/>
    {query.isLoading?<p className="text-xs">Loading private decisions…</p>:query.isError||!query.data?
      <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">Trial unavailable. Pass until the data refreshes.</p>:
      <Results data={query.data} reload={()=>query.refetch()}/>}
  </section>;
}
