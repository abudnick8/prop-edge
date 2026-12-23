import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiRequest} from "@/lib/queryClient";
import {totals,type TrialRow} from "@shared/smart-trial";

const stamp=(at:string)=>new Date(at).toLocaleString("en-US",{timeZone:"America/Chicago",
  month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" CT";
const path="/api/best-bets/owner/smart-money/trial";
export function SmartMoneyTrial({sport}:{sport:string}){
  const [days,setDays]=useState(1);
  const q=useQuery<{games:TrialRow[]}>({queryKey:[path,days,sport],gcTime:0,refetchInterval:120000,retry:1,
    queryFn:async()=>{
      const res=await apiRequest("GET",path+"?days="+days+"&sport="+sport,undefined,localStorage.getItem("ciq_token")??undefined);
      const d=await res.json();
      if(!Array.isArray(d.games)||d.paperOnly!==true)throw Error("Trial unavailable");
      return d;
    }});
  const games=q.data?.games??[],s=totals(games);
  return <section className="space-y-3 text-sm" data-testid="smart-money-trial">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold text-lg">Smart Money <span className="text-xs text-slate-600">Paper trial</span></h2>
      <div role="group" aria-label="Trial period" className="flex rounded-lg border bg-white p-1">
        {[1,7,14].map(n=><button key={n} aria-pressed={n===days} onClick={()=>setDays(n)}
          className={`rounded-md px-3 py-2 text-xs font-bold ${days===n?"bg-[#131A24] text-white":"text-slate-700"}`}>
          {n===1?"Today":n+" days"}</button>)}
      </div>
    </div>
    <p className="text-slate-600">Watch only. This record measures signal accuracy, not profit or recommended bets.</p>
    {q.isLoading?<p role="status">Loading saved snapshots…</p>:q.isError?
      <p role="alert">Trial data unavailable. <button className="underline" onClick={()=>q.refetch()}>Retry</button></p>:
      !games.length?<p role="status">No snapshots saved for this sport and period yet.</p>:<>
      <div className="rounded-xl border bg-white p-4">
        <dl className="grid grid-cols-3 gap-2 text-xs text-slate-600">
          {Object.entries({"Win rate":s.rate===null?"Not graded":s.rate+"%","Wins / losses":s.won+" / "+s.lost,"Snapshots":s.frames.toLocaleString()})
            .map(([k,v])=><div key={k}><dt>{k}</dt><dd className="mt-1 text-base font-bold text-slate-900">{v}</dd></div>)}
        </dl>
        <p className="mt-3 text-xs text-slate-600">{games.length} games · {s.pending} pending · {s.push} pushes</p>
      </div>
      <details className="text-slate-700"><summary className="cursor-pointer font-semibold">How signals are counted</summary>
        <p className="mt-2">We lock the first favorite per game and market with at least 55% of money, under 50% of tickets and a gap of 15 points or more, plus supporting movement or independent confirmation. Conflicting splits are excluded. The favorite must have the shorter price at three or more matching books with no disagreement.</p>
        <p className="mt-2">Only confirmed final scores count. Pushes and pending results stay out of the win rate. Robinhood checks are separate and need a current owner quote. A short trial cannot validate an edge.</p></details>
      {games.map(g=><article key={g.key} className="rounded-xl border bg-white p-4 space-y-2">
        <p className="text-xs font-semibold text-slate-600">{g.sport} · {stamp(g.start)}</p>
        <h3 className="font-bold text-base">{g.matchup}</h3>
        {!g.signals.length&&<p className="text-slate-600">No qualifying signal</p>}
        {g.signals.map(x=><div key={x.market} className="border-t pt-2">
          <div className="flex flex-wrap justify-between gap-1 font-semibold"><span>{x.side} {x.market} {x.line===null?"":x.line}</span>
            <span className={x.result==="won"?"text-green-800":x.result==="lost"?"text-red-800":"text-slate-600"}>{x.result.toUpperCase()}</span></div>
          <p>{x.tickets}% tickets · {x.money}% money · +{+(x.money-x.tickets).toFixed(1)} pts</p>
          <p className="text-xs text-slate-600">{x.reason} · {stamp(x.at)}</p></div>)}
        {g.prices.map((p,i)=><p key={i} className="border-t pt-2 text-xs">Robinhood · {p.pick} · {p.action}: {p.reason}
          {p.ask!=null&&` · Ask ${p.ask}¢ · Max ${p.maxAsk==null?"unavailable":p.maxAsk+"¢"} · Edge ${p.edge?.toFixed(1)} pts`}</p>)}
        <p className="text-xs text-slate-500">{g.count} snapshots · Last saved {stamp(g.last)}</p>
      </article>)}</>}
  </section>;
}
