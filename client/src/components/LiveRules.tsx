import {useQuery} from "@tanstack/react-query";
import {apiRequest} from "@/lib/queryClient";

export function LiveRules({sport}:{sport:string}){
  const {data,isError}=useQuery({
    queryKey:["/api/best-bets/live-rules"],
    queryFn:async()=>(await apiRequest("GET","/api/best-bets/live-rules")).json(),
    refetchInterval:60000,staleTime:30000
  });
  const show=(x:any)=>sport==="All"||x.sport===sport;
  const games=(data?.games??[]).filter(show);
  const late=(data?.afterStart??[]).filter(show);
  const stale=isError||data?.delayed||Date.now()-Date.parse(data?.at)>180000;
  return <section data-testid="live-strategies" className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs text-slate-700">
    <h2 className="font-bold text-sm text-slate-900">Live strategy signals</h2>
    <p>Tracking only, not verified bets. One game can match several rules. No Robinhood price is assumed.</p>
    {!data&&!isError?<p>Checking prices and starters…</p>:stale?<p role="status">PASS · Waiting for fresh checks.</p>:
      !games.length&&!late.length?<p>No matching games yet today.</p>:null}
    {games.map((g:any)=>{
      const closed=Date.parse(g.start)<=Date.now();
      const label=g.result?g.result.toUpperCase():closed?"CLOSED":stale?"PASS":g.status;
      return <details key={g.id} className="border-t border-slate-100 pt-2">
        <summary className="cursor-pointer leading-5">
          <strong className={label==="SIGNAL"?"text-teal-800":"text-slate-700"}>{label}</strong>{" · "}{g.pick}{" · "}{g.price}
          <span className="block text-slate-500">{g.matchup} · {new Date(g.start).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}</span>
        </summary>
        <div className="pl-3 space-y-1 leading-5">
          <p>{g.book} · First check {new Date(g.at).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})} · Break-even {(100*g.cost).toFixed(1)}%</p>
          {g.goalies&&<p>Projected starters: {g.goalies}. Not confirmed.</p>}
          <p>{g.reason}</p>
          {g.matches.length>0&&<p>Matched at first check: {g.matches.join(" · ")}</p>}
        </div>
      </details>;
    })}
    {late.length>0&&<details data-testid="after-start" className="border-t border-slate-200 pt-2" open>
      <summary className="cursor-pointer font-bold">After start · {late.length} games</summary>
      <p className="my-2">Closed for entry. Replays use saved pregame prices, never live prices. Late checks do not count toward pregame records.</p>
      {late.map((g:any)=><details key={g.id} className="border-t border-slate-100 py-2">
        <summary className="cursor-pointer leading-5"><strong>{g.label}</strong> · {g.matchup}</summary>
        <p>{g.note}</p>
        {g.checks.map((c:any)=><p className="mt-1" key={c.name}><strong>{c.name}</strong> · {c.pick} {c.price} · {c.reason}</p>)}
        {g.picks.map((p:any)=><p className="mt-1" key={p.id}>Original: {p.pick} {p.price} · {p.result}</p>)}
      </details>)}
    </details>}
    <details className="border-t border-slate-200 pt-2">
      <summary className="cursor-pointer font-bold">Live records and historical tests</summary>
      {(data?.rules??[]).filter(show).map((r:any)=><div key={r.name} className="py-2 border-b border-slate-100">
        <strong>{r.sport} · {r.name}</strong>
        <p>Live sportsbook tracking: {r.w} wins, {r.l} losses · {r.units.toFixed(2)}u</p>
        <p className="text-slate-500">Backtest only: {r.history}</p>
      </div>)}
      <p className="mt-2">Goalie rates calculated from <a className="underline" href="https://pucknightly.com/data-license">Puck Nightly</a> · <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</p>
    </details>
  </section>;
}
