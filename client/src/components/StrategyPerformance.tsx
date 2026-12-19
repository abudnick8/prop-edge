import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiRequest} from "@/lib/queryClient";
import type {Performance} from "../../../server/ml-performance";

type Row=Performance["rows"][number];
const labels={
  market:["Market favorite","Every priced favorite, regardless of the forecast."],
  gap:["Money gap","More dollars than tickets by share. This does not identify professional bettors."],
  reverse:["Reverse move","Comparable prices moved toward the favorite against a stable public majority."],
  news:["Team + news","Forecast clears the 2% return hurdle and passes player and availability checks."],
  sharp:["Sharp books","Pinnacle and Circa each confirm at least 2% expected return at the saved price."],
  combined:["Combined","Team value, both sharp books, positive money gap and reverse movement on one feed."]
};
const pct=(n:number|null)=>n==null?"N/A":(100*n).toFixed(1)+"%";
const signed=(n:number)=> (n>0?"+":"")+n.toFixed(2);
const tone=(n:number|null)=>n==null||!n?"":n>0?"text-emerald-700 dark:text-emerald-400":"text-red-700 dark:text-red-400";
const field="rounded-md border border-border bg-background text-foreground px-2 py-1.5 w-full min-w-0";
const grid="grid grid-cols-5 sm:grid-cols-[minmax(9rem,2fr)_repeat(5,minmax(0,1fr))] gap-1 items-center text-right";
function Strategy({row,early}:{row:Row;early:boolean}){
  const {stats:s,key,recent}=row,n=s.w+s.l;
  const unavailable=early&&(key==="reverse"||key==="combined");
  return <details className="border-t border-border group">
    <summary className={grid+" cursor-pointer py-2.5 list-none hover:bg-muted/40"}>
      <span className="col-span-5 sm:col-span-1 font-semibold text-left"><span aria-hidden="true" className="inline-block group-open:rotate-90 mr-1">›</span>{labels[key][0]}</span>
      {unavailable?<span className="col-span-5 text-muted-foreground">Closing window only</span>:<>
        {[["W-L",n?s.w+"-"+s.l:"N/A",""],["Win",pct(s.rate),""],["Units",n?signed(s.units):"N/A",tone(s.units)],
          ["ROI",pct(s.roi),tone(s.roi)],["CLV",pct(s.clv),tone(s.clv)]].map(([label,v,color])=>
          <span key={label} className="text-center sm:text-right"><span className="block sm:hidden text-muted-foreground">{label}</span><span className={color}>{v}</span></span>)}
      </>}
    </summary>
    <div className="rounded-md bg-muted/50 p-3 space-y-2 mb-2 leading-relaxed">
      <p>{labels[key][1]}</p>
      {!unavailable&&<>
        <p>{n} of 300 settled for review · {s.pending} pending · {s.push} pushes · {s.voids} void · {s.review} in review</p>
        <progress className="w-full h-1.5 accent-primary" aria-label={labels[key][0]+" settled progress"} max={300} value={Math.min(n,300)}/>
        <p>{s.passes} passes · {s.missing} missing evidence · {s.closes} independent closes</p>
        <p>95% win interval: {s.winInterval?pct(s.winInterval[0])+" to "+pct(s.winInterval[1]):"N/A"} · ROI at five cents worse: {pct(s.worse)}</p>
        {recent.length>0&&<div><strong>Latest paper entries</strong>
          {recent.map(r=><div key={r.id} className="flex flex-wrap justify-between gap-x-2 border-t border-border py-1">
            <span>{new Date(r.at).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Chicago"})} CT · {r.team} vs {r.opponent}</span>
            <span>{r.book} ML {r.price!>0?"+":""}{r.price} · <b>{r.result.toUpperCase()}</b></span>
          </div>)}
        </div>}
      </>}
    </div>
  </details>;
}
function History({history:h,sport}:{history:Performance["history"];sport:string}){
  const source=sport==="nba"||sport==="nfl"?"BetMGM":"Action Network";
  const cells=(name:string,s:typeof h.market)=>{
    const n=s.w+s.l;
    return <div className="border-t border-border py-2 space-y-1">
      <div className="flex flex-wrap justify-between gap-x-2"><b>{name}</b><span>{n.toLocaleString("en-US")} games</span></div>
      <div className="flex flex-wrap justify-between gap-x-2">
        <span>{s.w}-{s.l} · {pct(s.w/n)} wins</span>
        <span className={tone(s.units)}>{signed(s.units)}u · {pct(s.units/n)} ROI</span>
      </div>
      <p className="text-muted-foreground">{s.from} to {s.to}</p>
    </div>;
  };
  return <section aria-label="Historical backtests" className="rounded-md bg-muted/40 p-3 leading-relaxed">
    <h4 className="font-semibold text-sm">Historical backtests · {sport.toUpperCase()}</h4>
    <p className="text-muted-foreground mb-2">{source} archive · One unit per game. Separate from live filters and the 300-decision review.</p>
    {cells("All priced favorites",h.market)}
    {cells("Positive money gap",h.gap)}
    <p>Same archived sample, with the gap row limited to favorites whose money share exceeded ticket share. Entry times are unverified. No test of live feeds, news or reverse moves.</p>
    {h.hockey&&<details className="mt-2">
      <summary className="cursor-pointer font-semibold">NHL form and rest · Only {h.hockey.form.w+h.hockey.form.l} qualifiers</summary>
      <p>Too few to judge. Separate closing prices, without injury or goalie filters. Fit on {h.hockey.training.toLocaleString("en-US")} earlier games.</p>
      {cells("Later seasons · All favorites",h.hockey.baseline)}
      {cells("Form estimate · 2% hurdle",h.hockey.form)}
    </details>}
  </section>;
}
export function StrategyPerformance({sport,terms}:{sport:string;terms:string}){
  const [feed,setFeed]=useState("prop"),[window,setWindow]=useState("late"),[paired,setPaired]=useState(false);
  const mlb=sport==="mlb",nhl=sport==="nhl",early=window==="early";
  const source=nhl?"play":mlb?"prop":feed;
  const args=new URLSearchParams({sport,feed:source,window,terms:mlb?terms:"action",paired:String(!early&&paired)});
  const path="/api/owner/moneyline/performance?"+args;
  const {data,isLoading,isError,refetch,isFetching}=useQuery<Performance>({queryKey:[path],
    queryFn:()=>apiRequest("GET",path).then(r=>r.json()),retry:false,refetchInterval:60000,gcTime:0});
  return <section aria-label="Strategy performance" className="rounded-lg border border-border p-3 text-xs space-y-3 tabular-nums min-w-0">
    <div className="flex flex-wrap justify-between items-center gap-2">
      <h3 className="text-sm font-semibold">Strategy performance · {sport.toUpperCase()}</h3>
      <button type="button" className="underline" disabled={isFetching} onClick={()=>refetch()}>Refresh results</button>
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 items-end">
      <label>Split source<select className={field} value={source} disabled={mlb||nhl} onChange={e=>setFeed(e.target.value)}>
        {!nhl&&<option value="prop">PropLine</option>}{!mlb&&<option value="play">Playbook</option>}</select></label>
      <label>Window<select className={field} value={window} onChange={e=>setWindow(e.target.value)}>
        <option value="late">Closing</option><option value="early">Early</option></select></label>
      <label className="col-span-2 sm:col-span-1 flex items-center gap-2 py-1.5">
        <input type="checkbox" checked={!early&&paired} disabled={early} onChange={e=>setPaired(e.target.checked)}/>Complete evidence only
      </label>
    </div>
    <p className="text-muted-foreground">All saved v1 games · All books and prices{mlb?" · "+(terms==="listed"?"Listed pitchers":"Action"):""}. Last check per game in this window. Strategies overlap. One unit risked per qualifier.</p>
    {isLoading?<p>Loading results…</p>:isError||!data?<p role="alert">Results unavailable. No records inferred.</p>:<>
      <p>Live trial · {data.games} games in window{!early?" · "+data.comparable+" with all signals":""}{data.excluded?" · "+data.excluded+" identity conflicts excluded":""}</p>
      {!data.games?<p className="bg-muted/50 rounded-md p-3">No saved checks for this window yet. Records start with new pregame observations.</p>:
        data.filter.paired&&!data.comparable?<p>No games have all six signals available. Clear the checkbox to see separate samples.</p>:
        <div>
          <div className={grid+" hidden sm:grid py-2 text-muted-foreground"}><span className="text-left">Strategy</span>
            <span>W-L</span><span>Win</span><span>Units</span><span>ROI</span><span>CLV</span></div>
          {data.rows.map(r=><Strategy key={path+r.key} row={r} early={early}/>)}
        </div>}
      {data.history&&<History history={data.history} sport={sport}/>}
    </>}
    <p className="text-muted-foreground leading-relaxed">CLV compares the saved payout with a later fair closing probability. N/A means no qualifying sample. Expand a strategy for coverage and entries.</p>
    <p><b>Research only.</b> 70% minimum · 80% goal. Reaching 300 decisions does not approve a strategy.</p>
  </section>;
}
