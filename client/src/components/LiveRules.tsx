import {useQuery} from "@tanstack/react-query";
import {useState} from "react";
import {ruleName} from "@/lib/strategyNames";
import {apiRequest} from "@/lib/queryClient";

const clock=(iso:string)=>new Date(iso).toLocaleTimeString("en-US",{timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"})+" CT";
export function useChecks(enabled=true){
  return useQuery({
    enabled,
    queryKey:["/api/best-bets/live-rules"],
    queryFn:async()=>{
      const data=await (await apiRequest("GET","/api/best-bets/live-rules")).json();
      if(!Array.isArray(data?.rules)||!Array.isArray(data?.games)||!data.games.every((g:any)=>Array.isArray(g?.matches)))
        throw Error("Invalid research response");
      return data;
    },
    refetchInterval:60000,staleTime:30000
  });
}
export function LiveRules({sport,displayed}:{sport:string;displayed:Set<string>}){
  const [choice,setChoice]=useState("");
  const {data,isError}=useChecks();
  const show=(x:any)=>sport==="All"||x.sport===sport;
  const rules=(data?.rules??[]).filter(show);
  const selected=rules.some((r:any)=>r.name===choice)?choice:"";
  const all=(data?.games??[]).filter(show);
  const games=all.filter((g:any)=>!selected||g.matches.includes(selected));
  const late=(data?.afterStart??[]).filter(show);
  const stale=isError||data?.delayed||Date.now()-Date.parse(data?.at)>180000;
  return <section data-testid="live-strategies" className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs text-slate-700">
    <h2 className="font-bold text-sm text-slate-900">Strategy research · Paper only</h2>
    <p>These checks never replace an original ticket. Multiple matches count as one game. Prices are sportsbook snapshots, not Robinhood quotes.</p>
    {rules.length>0&&<select aria-label="Filter pregame research by strategy" className="w-full rounded-lg border border-slate-300 bg-white p-2 font-semibold" value={selected} onChange={e=>setChoice(e.target.value)}>
      <option value="">All pregame checks ({all.length})</option>
      {rules.map((r:any)=><option key={r.name} value={r.name}>{r.sport} · {ruleName(r.name)} ({all.filter((g:any)=>g.matches.includes(r.name)).length})</option>)}
    </select>}
    {!data&&!isError?<p>Checking prices and starters…</p>:stale?<p role="status">PASS · Waiting for fresh checks.</p>:
      !games.length?<p>No matching pregame checks.</p>:null}
    {games.map((g:any)=>{
      const closed=Date.parse(g.start)<=Date.now();
      const label=g.result?g.result.toUpperCase():closed?"CLOSED":stale?"PASS":g.status==="SIGNAL"?"PAPER MATCH":"PASS";
      return <details key={g.id} className="border-t border-slate-100 pt-2">
        <summary className="cursor-pointer leading-5">
          <strong className={label==="PAPER MATCH"?"text-teal-800":"text-slate-700"}>{label}</strong>{" · "}{g.pick}{" · First price "}{g.price}
          <span className="block text-slate-600">{g.matchup} · {clock(g.start)}</span>
          <span className="block">{g.matches.length} initial {g.matches.length===1?"match":"matches"} · {stale?"Refresh pending":g.reason}</span>
        </summary>
        <div className="pl-3 space-y-1 leading-5">
          <p>{g.book} · First check {clock(g.at)} · Break-even {(100*g.cost).toFixed(1)}%</p>
          {g.goalies&&<p>Projected starters: {g.goalies}. Not confirmed.</p>}
          {g.matches.length>0&&<ul className="list-disc pl-4">{g.matches.map((m:string)=><li key={m}>{ruleName(m)}</li>)}</ul>}
        </div>
      </details>;
    })}
    {late.length>0&&<details data-testid="after-start" className="border-t border-slate-200 pt-2" open>
      <summary className="cursor-pointer font-bold">After start · {late.length} {late.length===1?"game":"games"}</summary>
      <p className="my-2">Closed for entry. Replays use saved pregame prices, never live prices. Late checks do not count toward pregame records.</p>
      {late.map((g:any)=><details key={g.id} className="border-t border-slate-100 py-2">
        <summary className="cursor-pointer leading-5"><strong>{g.label}</strong> · {g.matchup}</summary>
        <p>{g.note}</p>
        {g.checks.map((c:any)=><p className="mt-1" key={c.name}><strong>{ruleName(c.name)}</strong> · {c.pick} {c.price} · {c.reason}</p>)}
        {g.picks.filter((p:any)=>!displayed.has(p.id)).map((p:any)=><p className="mt-1" key={p.id}>Original: {p.pick} {p.price} · {p.result}</p>)}
      </details>)}
    </details>}
    {rules.length>0&&<details className="border-t border-slate-200 pt-2">
      <summary className="cursor-pointer font-bold">Live records and historical tests</summary>
      {rules.filter((r:any)=>!selected||selected===r.name).map((r:any)=><div key={r.name} className="py-2 border-b border-slate-100">
        <strong>{r.sport} · {ruleName(r.name)}</strong>
        <p>Live sportsbook tracking: {r.w} wins, {r.l} losses · {r.units.toFixed(2)}u</p>
        <p className="text-slate-500">Backtest only: {r.history}</p>
      </div>)}
      <p className="mt-2">Goalie rates calculated from <a className="underline" href="https://pucknightly.com/data-license">Puck Nightly</a> · <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</p>
    </details>}
  </section>;
}
