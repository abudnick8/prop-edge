import {useQuery} from "@tanstack/react-query";
import {useState} from "react";
import type {TapeGame,PaperReport} from "@shared/pregame-paper";
import {Reading} from "./SignalMotion";

const dash="–";
const price=(x:number|null)=>x==null?dash:x>0?"+"+x:String(x);
const pct=(x:number|null)=>x==null?dash:(x*100).toFixed(1)+"%";
const pp=(x:number|null)=>x==null?dash:price(Number(x.toFixed(2)))+" pts";
const clock=new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/New_York"});
function PriceGrid({points}:{points:TapeGame["points"]}){
  return <div className="pt-prices">{points.map((p,i)=><div key={i} title={clock.format(new Date(p.capturedAt))+" ET"}>
    <small>{p.label} · {p.books} books</small>
    <b>{price(p.away)} / {price(p.home)}</b>
    <small>{p.homePct==null?dash:p.homePct.toFixed(1)+"%"} · {price(p.homeSpread)}</small>
  </div>)}</div>;
}
function Prices({game:g}:{game:TapeGame}){
  const priced=g.points.filter(p=>p.homePct!=null);
  const first=priced[0],last=priced[priced.length-1];
  const move=priced.length<2||first.homePct==null||last.homePct==null?null:last.homePct-first.homePct;
  return <div className="ciq-learn pt-game">
    <div><b>{g.away} @ {g.home}</b><br/><small>{g.sport.toUpperCase()} · {clock.format(new Date(g.start))} ET</small></div>
    <small>Home move {move!=null&&first.label+" to "+last.label+" "}<Reading id={"pt-"+g.eventId} value={pp(move)}>{pp(move)}</Reading></small>
    <PriceGrid points={g.points.slice(-6)}/>
    {g.points.length>6&&<details className="w-full min-w-0">
      <summary>Show {g.points.length-6} earlier prices</summary>
      <PriceGrid points={g.points.slice(0,-6)}/>
    </details>}
  </div>;
}
function Study({r}:{r:PaperReport}){
  const s=r.record;
  return <div className="ciq-learn pt-study">
    <div><strong data-state="WATCH">Tracking</strong> <small>{r.status} · No stake</small></div>
    <h3>{r.name}</h3>
    <p>{r.description}</p>
    <div className="pt-stats">
      <div>Record<b>{s.w}-{s.l}-{s.p}</b></div><div>Win<b>{pct(s.winPct)}</b></div>
      <div>Return<b>{pct(s.roi)}</b></div><div>CLV<b>{r.clvNote??pp(r.averageClv)}</b></div>
    </div>
    <label>{r.n} of {r.target} decisions<progress value={r.n} max={r.target}/></label>
    <small>{r.backtest}</small>
    {r.entries.length===0?<p>No entries yet. This rule logs only when it triggers.</p>:
      <details><summary>Latest entries ({r.entries.length})</summary>{r.entries.map(e=>
        <div key={e.id} className="pt-entry">
          <div><b>{e[e.side]} {e.line==null?"ML":price(e.line)} at {price(e.price)}</b>
            <br/><small>{e.away} @ {e.home} · {new Date(e.start).toLocaleDateString("en-US",{timeZone:"America/New_York"})}</small></div>
          <strong data-state={e.result==="WIN"?"LEAN":e.result==="LOSS"?"PASS":""}>{e.result??"Pending"}</strong>
        </div>)}</details>}
  </div>;
}
export function PregameTests({sport}:{sport:string}){
  const [selected,setSelected]=useState("Today");
  const today=new Date().toLocaleDateString("sv-SE",{timeZone:"America/New_York"});
  const day=selected==="Today"?today:new Date(Date.parse(today+"T00:00:00Z")+86400000).toISOString().slice(0,10);
  const tape=useQuery<{games:TapeGame[]}>({queryKey:["/api/pregame/tape?sport="+encodeURIComponent(sport)+"&day="+day],refetchInterval:60000});
  const paper=useQuery<{rules:PaperReport[];notRunning:string[]}>({queryKey:["/api/pregame/paper"],refetchInterval:60000});
  return <section className="pt-tests" aria-label="Pre-game tests">
    <h2>Pre-game tests</h2>
    <p>Research only. Each result assumes one unit at the saved price. No official picks or records change.</p>
    <h3>Price tape</h3>
    <div className="cb-tabs" role="group" aria-label="Price tape day">
      {["Today","Tomorrow"].map(d=><button key={d} type="button" aria-pressed={selected===d} onClick={()=>setSelected(d)}>{d}</button>)}
    </div>
    <small>{selected} ET · The Odds API · Away / home moneylines, home chance without the bookmaker margin and home spread.</small>
    {tape.data?.games.map(g=><Prices key={g.sport+g.eventId} game={g}/>)}
    {!tape.data?.games.length&&<p>{tape.isError?"Price tape unavailable.":tape.isLoading?"Loading prices...":
      "No saved prices yet. Points fill in as games approach and only when free credits allow."}</p>}
    <div className="pt-grid">{paper.data?.rules.map(r=><Study r={r} key={r.rule}/>)}</div>
    {paper.isError&&<p>Pre-game tests unavailable.</p>}
    {paper.data&&<><small>CLV is the change in the team's chance from entry to close, in percentage points without the bookmaker margin.</small>
      <h3>Not running</h3><ul>{paper.data.notRunning.map(text=><li key={text}>{text}</li>)}</ul></>}
  </section>;
}
