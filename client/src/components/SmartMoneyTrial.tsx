import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiRequest} from "@/lib/queryClient";
import {totals,type TrialRow} from "@shared/smart-trial";

const stamp=(at:string)=>new Date(at).toLocaleString("en-US",{timeZone:"America/Chicago",
  month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" CT";
const path="/api/best-bets/owner/smart-money/trial";
const odds=(p:number)=>p>0?"+"+p:String(p);
const signed=(v:number)=>v>0?"+"+v.toFixed(2):v.toFixed(2);
function PaperCard({g,x}:{g:TrialRow;x:TrialRow["signals"][number]}){
  const pos=x.market==="spread"&&x.line!==null&&x.line>0?"+":"";
  const q=x.quote;
  return <article className="overflow-hidden rounded-xl border bg-white" data-testid="smart-money-card">
    <header className="flex items-center justify-between gap-2 bg-[#142841] px-4 py-3 text-white">
      <span className="text-xs font-semibold">{g.sport} · {stamp(g.start)}</span>
      <span className="rounded bg-white px-2 py-1 text-xs font-bold text-slate-900">{x.action}</span>
    </header>
    <div className="space-y-3 p-4">
      <div><p className="text-xs text-slate-600">{g.matchup}</p>
        <div className="flex items-center justify-between gap-2 font-bold text-lg">
          <h3>{x.side} {x.market==="spread"?"":x.market==="total"?"total":x.market} {pos}{x.line}</h3>
          <span>{odds(x.price)}</span></div>
        <p className="text-xs text-slate-600">Locked at {x.book} · {stamp(x.at)}{x.current!==null?" · Now "+odds(x.current):""}</p>
      </div>
      <div className="grid grid-cols-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
        {[["Tickets",x.tickets+"%"],["Money",x.money+"%"],["Gap","+"+(x.money-x.tickets).toFixed(1)+" pts"]].map(([k,v])=>
          <div key={k}>{k}<strong className="block text-base text-slate-900">{v}</strong></div>)}
      </div>
      <p className="font-semibold">{x.reason}</p>
      <div className="border-t pt-2 text-xs text-slate-600">
        {x.net!==null?<strong className={x.net<0?"text-red-800":"text-green-800"}>{signed(x.net)} units at locked odds</strong>:
          <p>{x.note}</p>}
        {q&&<p className="mt-1">Robinhood: {q.action}{q.ask!=null&&` · Ask ${q.ask}¢ · Max ${q.maxAsk==null?"unavailable":q.maxAsk+"¢"} · Edge ${q.edge?.toFixed(1)} pts`}</p>}
        <p className="mt-1">{g.count} snapshots · Last saved {stamp(g.last)}</p>
      </div>
    </div>
  </article>;
}
export function SmartMoneyTrial({sport}:{sport:string}){
  const [days,setDays]=useState(1);
  const q=useQuery<{games:TrialRow[]}>({queryKey:[path,days,sport],gcTime:0,refetchInterval:60000,retry:1,
    queryFn:async()=>{
      const res=await apiRequest("GET",path+"?days="+days+"&sport="+sport,undefined,localStorage.getItem("ciq_token")??undefined);
      const d=await res.json();
      if(!Array.isArray(d.games)||d.paperOnly!==true)throw Error("Trial unavailable");
      return d;
    }});
  const games=q.data?.games??[],s=totals(games);
  const cards=games.flatMap(g=>g.signals.map(x=>({g,x})));
  const active=cards.filter(c=>c.x.action==="PAPER PICK");
  const history=cards.filter(c=>c.x.action!=="PAPER PICK");
  return <section className="space-y-3 text-sm" data-testid="smart-money-trial">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold text-lg">Smart Money <span className="text-xs text-slate-600">Paper trial</span></h2>
      <div role="group" aria-label="Trial period" className="flex rounded-lg border bg-white p-1">
        {[1,7,14].map(n=><button key={n} aria-pressed={n===days} onClick={()=>setDays(n)}
          className={`rounded-md px-3 py-2 text-xs font-bold ${days===n?"bg-[#131A24] text-white":"text-slate-700"}`}>
          {n===1?"Today":n+" days"}</button>)}
      </div>
    </div>
    <p className="text-slate-600">These are the system’s paper picks, not official bets. Each result uses one unit at the first qualifying sportsbook price, not a Robinhood fill.</p>
    {q.isLoading?<p role="status">Loading saved snapshots…</p>:q.isError?
      <p role="alert">Trial data unavailable. <button className="underline" onClick={()=>q.refetch()}>Retry</button></p>:
      !games.length?<p role="status">No snapshots saved for this sport and period yet.</p>:<>
      <div className="rounded-xl border bg-white p-4">
        <dl className="grid grid-cols-3 gap-2 text-xs text-slate-600">
          {Object.entries({"Win rate":s.rate===null?"Not graded":s.rate+"%","Wins / losses":s.won+" / "+s.lost,"Snapshots":s.frames.toLocaleString()})
            .map(([k,v])=><div key={k}><dt>{k}</dt><dd className="mt-1 text-base font-bold text-slate-900">{v}</dd></div>)}
        </dl>
        <p className="mt-3 text-xs text-slate-600">{games.length} games · {s.pending} pending · {s.push} pushes</p>
        <p className="mt-2 text-xs font-bold">Paper return: {s.roi===null?"Awaiting finals":signed(s.net)+" units · "+s.roi.toFixed(1)+"% ROI"}</p>
        <button className="mt-2 text-xs font-semibold underline" disabled={q.isFetching} onClick={()=>q.refetch()}>
          {q.isFetching?"Refreshing…":"Refresh now"}</button> <span className="text-xs text-slate-600">Updates every minute</span>
      </div>
      <details className="text-slate-700"><summary className="cursor-pointer font-semibold">How signals are counted</summary>
        <p className="mt-2">We lock the first favorite per game and market with at least 55% of money, under 50% of tickets and a gap of 15 points or more, plus supporting movement or independent confirmation. Conflicting splits are excluded. The favorite must have the shorter price at three or more matching books with no disagreement.</p>
        <p className="mt-2">Only confirmed final scores count. Pushes and pending results stay out of the win rate. Robinhood checks are separate and need a current owner quote. A short trial cannot validate an edge.</p></details>
      <h2 className="text-base font-bold">Recommended paper plays ({active.length})</h2>
      {!active.length&&<p className="rounded-xl border bg-white p-4">Pass for now. No favorite currently meets the entry rules.</p>}
      {active.map(c=><PaperCard key={c.x.id} {...c}/>)}
      {!!history.length&&<h2 className="text-base font-bold">Tracking and results ({history.length})</h2>}
      {history.map(c=><PaperCard key={c.x.id} {...c}/>)}
      <h2 className="text-base font-bold">Games reviewed ({games.length})</h2>
      {games.map(g=><details key={g.key} className="rounded-xl border bg-white p-3">
        <summary className="cursor-pointer font-semibold">{g.matchup} · {g.signals.length?g.signals.length+" tracked":"Pass"}
          <span className="mt-1 block text-xs font-normal text-slate-600">{g.sport} · {stamp(g.start)} · {g.count} snapshots · Last {stamp(g.last)}</span>
        </summary>
        <p className="mt-2 text-xs text-slate-600">Latest read on markets without a pick</p>
        {g.markets.map(m=><p className="mt-2 border-t pt-2 text-xs" key={m.name+m.side}>
          <strong>{m.side} {m.name}</strong> · {m.gap===null?"No gap":(m.gap>0?"+":"")+m.gap.toFixed(1)+" pts"} · {m.status}</p>)}
        {g.prices.map((p,i)=><p key={i} className="mt-2 border-t pt-2 text-xs">Robinhood · {p.pick} · {p.action}: {p.reason}</p>)}
      </details>)}</>}
  </section>;
}
