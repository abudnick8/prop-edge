import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { Scorecard } from "../../../server/ml-scorecard";
import type { PropLineReport } from "../../../server/ml-propline";

type Game=Scorecard["live"][number];
const signals={market:"Retail consensus",calibrated:"Recalibrated",form:"Team form",news:"Team + news",sharp:"Pinnacle + Circa",
  split:"Team + splits",combined:"Team + news + splits",agreement:"Combined + sharp check"};
const shops:Record<string,string>={draftkings:"DraftKings",fanduel:"FanDuel",betmgm:"BetMGM",williamhill_us:"Caesars",betrivers:"BetRivers"};
const format=(v:number|null,dp=1)=>v==null?"N/A":v.toFixed(dp);
const pct=(v:number|null)=>v==null?"N/A":format(100*v)+"%";
const odds=(v:number|null)=>v==null?"N/A":v>0?"+"+v:String(v);
const clock=(v:string)=>new Date(v).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Chicago"})+" CT";
const field="rounded-md border border-border bg-background text-foreground px-2 py-1.5 text-xs w-full min-w-0";

function Ticket({g,reload}:{g:Game;reload:()=>void}){
  const [amount,setAmount]=useState(""),[note,setNote]=useState(""),[saving,setSaving]=useState(false);
  if(!g.original)return null;
  const original=g.original;
  const maximum=original.price==null?0:original.price<0?1-100/original.price:1+original.price/100;
  const valid=amount.trim()!==""&&Number.isFinite(+amount)&&+amount>=0&&+amount<=maximum;
  const sell=valid&&g.held!=null&&+amount>g.held+.02;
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
      <p><strong>{sell?"SELL if the offer is verified.":"HOLD if bought."}</strong> {g.held==null?"No current valuation.":"Estimated return "+format(g.held,2)+"u per 1u staked."} {g.side&&g.side!==original.side?"Do not add the opposing side while holding this ticket.":""}</p>
      <details className="pt-1"><summary className="cursor-pointer font-semibold">Compare a cash-out</summary>
        <p className="my-2 text-muted-foreground">Enter the book’s net payout including stake, per unit risked. A sale needs more than the estimated return plus 0.02u. No bet is placed or sold here.</p>
        <div className="flex flex-wrap gap-2 items-center">
          <input className={field+" max-w-[9rem]"} type="number" aria-label="Net cash-out return in units" placeholder="Return in units" min="0" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/>
          <button type="button" className="font-semibold underline disabled:opacity-40" disabled={!valid||saving} onClick={record}>Log completed exit</button>
        </div>
        {note&&<div role="status">{note}</div>}
      </details>
    </>}
  </div>;
}
function Decision({g,reload}:{g:Game;reload:()=>void}){
  const shop=g.book?shops[g.book]:null;
  const opposing=g.original&&g.original.side!==g.side;
  return <article className="rounded-lg border border-border p-3 text-xs leading-relaxed min-w-0 only:col-span-full">
    <div className="flex flex-wrap gap-1 justify-between text-muted-foreground"><span>{g.game.away} at {g.game.home}</span><span>{clock(g.game.start)}</span></div>
    <div className="text-sm font-bold mt-1">{g.active?(g.action==="BET"&&opposing?"SWITCH only after exit":g.action):"Final advice: "+g.finalAction}
      {g.side?" · "+g.game[g.side]+" ML "+odds(g.price):""}{shop?" at "+shop:""}{!g.active&&g.result?" · "+g.result:""}</div>
    <div>{g.why}. {g.check.limit!=null?"Price limit "+g.check.limit+" or better after recheck.":""}</div>
    <div className="grid grid-cols-2 gap-1 my-2 tabular-nums">
      <span>Win estimate <b>{pct(g.p)}</b></span><span>Break-even <b>{pct(g.check.required)}</b></span>
      <span>Est. return <b>{pct(g.check.ev)}</b></span><span>Market <b>{pct(g.market)}</b></span>
    </div>
    <div className="text-muted-foreground">Checked {clock(g.checked)}</div>
    <details className="pt-1">
      <summary className="cursor-pointer font-semibold">Signals and changes</summary>
      <div className="pt-1">Sharp books {pct(g.sharp)} · Change {pct(g.sharpMove)} · Market change {pct(g.marketMove)}</div>
      <div>{g.split&&g.split.at?"Playbook: "+g.split.tickets+"% tickets, "+g.split.money+"% dollars at "+clock(g.split.at):"Timestamped splits unavailable"}</div>
      <div>{g.reports?"ESPN updates: away "+clock(g.reports[0])+", home "+clock(g.reports[1]):"Player reports incomplete"}</div>
      {g.range&&<div>In/out estimates: {pct(g.range[0])} to {pct(g.range[1])}</div>}
      {g.prior&&<div>First check: {g.prior.bet?"BET":"PASS"} {g.prior.side?g.game[g.prior.side]:""} {odds(g.prior.price)} · {pct(g.prior.p)}</div>}
    </details>
    <Ticket g={g} reload={reload}/>
  </article>;
}
function Results({data:d,reload}:{data:Scorecard;reload:()=>void}){
  const f=d.first,n=f.w+f.l;
  const labels:[string,Scorecard["first"]][]=[["First decision",f],["Latest advice",d.latest],["Every favorite",d.market],["Original board",d.original],["Latest board",d.current],["All original IDs",d.tickets]];
  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-1"><h3 className="text-sm font-bold">Pregame decisions</h3>
      <span className="text-xs text-muted-foreground">{n} settled first bets · Review starts at 300</span></div>
    {d.live.length?<div className="grid grid-cols-1 lg:grid-cols-2 gap-2">{d.live.map(g=><Decision key={g.key} g={g} reload={reload}/>)}</div>:
      <div className="text-sm py-3 px-3 rounded-lg bg-muted/50">No upcoming games match these filters. No bet is required.</div>}
    <div className="overflow-x-auto">
      <table className="text-xs w-full tabular-nums text-right whitespace-nowrap">
        <thead className="text-muted-foreground"><tr>{["Record","W-L-P","Win","Units","ROI","Pass","Missing","Pending"].map((s,i)=><th key={s} className={"py-2 pr-3 "+(!i?"text-left":"")}>{s}</th>)}</tr></thead>
        <tbody>{labels.map(([label,r])=><tr className="border-t border-border" key={label}>
          <th className="text-left pr-3 py-2">{label}</th>{[r.w+"-"+r.l+"-"+r.push,pct(r.rate),format(r.units,2),pct(r.roi),r.passes,r.missing,r.pending].map((s,i)=><td key={i} className="pr-3">{s}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="text-xs text-muted-foreground">Rows overlap. The first two count one decision per game. Every favorite uses the first available window, without a price hurdle. Original IDs can include both sides. Passes never count as wins or losses.</p>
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
    <p className="mt-2 text-muted-foreground">{data&&!data.active?"Capture is off. ":""}DraftKings moneyline splits are for research only. They do not change forecasts or Best Bets.</p>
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
export function MoneylineTrial(){
  const [f,set]=useState({sport:"nba",strategy:"combined",book:"all",band:"all",version:"pregame-v1"});
  const path="/api/owner/moneyline/scorecard?"+new URLSearchParams(f);
  const query=useQuery<Scorecard>({queryKey:[path],queryFn:()=>apiRequest("GET",path).then(r=>r.json()),retry:false,refetchInterval:60000,gcTime:0});
  function filter(key:keyof typeof f,label:string,items:Record<string,string>){
    return <label className="text-xs text-muted-foreground min-w-0">{label}
      <select aria-label={label} className={field+" mt-1"} value={f[key]} onChange={e=>set({...f,[key]:e.target.value})}>
        {Object.entries(items).map(([v,s])=><option key={v} value={v}>{s}</option>)}
      </select>
    </label>;
  }
  return <section className="rounded-xl border border-border p-3 sm:p-4 space-y-3 mt-2 min-w-0" data-testid="moneyline-trial">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-bold">Moneyline trial <span className="text-xs font-normal text-muted-foreground">(owner only)</span></h2>
      <button className="text-xs font-semibold underline" disabled={query.isFetching} onClick={()=>query.refetch()}>Refresh</button>
    </div>
    <p className="text-xs text-muted-foreground">Private test, not Best Bets. Each forecast needs a 2% expected return to qualify. A projected winner can still be a pass.</p>
    <SplitCapture/>
    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
      {filter("sport","League",{nba:"NBA",nfl:"NFL"})}{filter("strategy","Signal",signals)}
      {filter("book","Book",{all:"All books",original:"Board only",...shops})}
      {filter("band","Price",{all:"All prices",light:"-150 or better",middle:"-151 to -250",heavy:"-251 or worse"})}
      {filter("version","Model",{"pregame-v1":"Pregame v1"})}
    </div>
    {query.isLoading?<p className="text-xs">Loading private decisions…</p>:query.isError||!query.data?
      <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">Trial unavailable. Pass until the data refreshes.</p>:
      <Results data={query.data} reload={()=>query.refetch()}/>}
  </section>;
}
