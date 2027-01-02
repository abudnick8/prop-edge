import {useMemo,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import type {Coverage,ScanRow} from "@shared/coverage";
import {gameDay} from "@/lib/gameDay";
import "./coverage.css";
import {Reading,SignalStrip} from "./SignalMotion";
import {LockedResult} from "./LockedResult";
import {MatchupReview} from "./MatchupReview";
import {PregameTests} from "./PregameTests";

export function useCoverage(enabled:boolean){
  return useQuery<Coverage>({queryKey:["/api/brain/coverage"],enabled,retry:1,
    refetchInterval:q=>q.state.data?.at?60_000:10_000});
}
const clock=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const ct=(s:string)=>clock.format(Date.parse(s))+" CT";
const signed=(n:number)=>n>0?"+"+n:String(n);
const percent=(p:number)=>(p*100).toFixed(1)+"%";
const actions=["LEAN","WATCH","PASS","WAITING","LOCKED"];
const colors=["#56e3c1","#fbc16c","#ff958c","#9ec9ff","#c2aff6"];
function outcomeNote(r:ScanRow){
  if(r.actual!=null)return "Final stat: "+r.actual;
  if(r.outcome==="ungraded")return "No verified result for this line.";
  if(r.outcome==="pending")return "Awaiting final result.";
  if(!r.final)return r.reason;
  if(r.market==="total")return "Combined score: "+(r.final.home+r.final.away);
  const margin=r.final.away-r.final.home;
  if(!margin)return "Tied game";
  return (margin>0?r.away:r.home)+" by "+Math.abs(margin);
}
function Decision({r}:{r:ScanRow}){
  const side=r.side==="away"||r.side==="home"?r[r.side]:r.side==="over"?"Over":"Under";
  return <article>
    {r.action==="LOCKED"?<LockedResult result={r.outcome}/>:<strong data-state={r.action}>{r.action}</strong>}
    <div><b>{r.prop||r.market} · {side} {r.line!=null&&(r.market==="spread"?signed(r.line):r.line)}</b>
      <p>{outcomeNote(r)}</p>
      <small>{[r.open!=null?"Open "+r.open:null,r.tickets!=null?r.tickets+"% tickets":null,
        r.money!=null?r.money+"% money":null,r.model!=null?"Model "+percent(r.model):null,
        r.required!=null?"Break-even "+percent(r.required):null,r.ev!=null?"Return "+percent(r.ev):null,
        r.sources.join(", ")].filter(Boolean).join(" · ")}</small>
      <MatchupReview compact matchup={r.matchupReview} decision={r.matchupDecision} isProp={r.market==="prop"} />
    </div><b><Reading id={r.id} value={r.price==null?"":String(r.price)}>{r.price!=null?signed(r.price):"No price"}</Reading></b>
  </article>;
}
function GameGroup({rows}:{rows:ScanRow[]}){
  const [expanded,set]=useState(false);
  const [limit,show]=useState(50);
  const first=rows[0];
  const final=rows.find(r=>r.final)?.final;
  const outcomes=new Map<string,number>();
  for(const r of rows)if(r.action==="LOCKED"){
    const label=r.outcome??"pending";
    outcomes.set(label,(outcomes.get(label)??0)+1);
  }
  const counts=actions.map(action=>({action,n:rows.filter(r=>r.action===action).length})).filter(x=>x.n);
  const gameMatchup=rows.find(r=>r.matchupReview)?.matchupReview;
  return <details onToggle={e=>set(e.currentTarget.open)}>
    <summary><small>{first.sport} · {ct(first.start)}</small>
      <h3>{first.away} @ {first.home}</h3>
      <div className="ciq-results">
        {final&&<b>Final {final.away}-{final.home}</b>}
        {counts.map(({action,n})=><strong key={action} data-state={action}>{n} {action}</strong>)}
        {Array.from(outcomes,([result,n])=><LockedResult key={result} result={result} lock={false} count={n}/>)}
      </div>
      {!!outcomes.size&&<small>Retrospective at displayed lines. Not saved picks or units.</small>}
    </summary>
    {expanded&&<div style={{padding:"8px 18px 4px"}}><MatchupReview compact matchup={gameMatchup} /></div>}
    {expanded&&rows.slice(0,limit).map(r=><Decision r={r} key={r.id}/>)}
    {expanded&&rows.length>limit&&<button type="button" className="cb-refresh" style={{margin:12}}
      onClick={()=>show(n=>n+50)}>Show {Math.min(50,rows.length-limit)} more · {rows.length-limit} remaining</button>}
  </details>;
}
export function CoveragePanel({data,failed,sport,now,learning}:{
  data?:Coverage;failed:boolean;sport:string;now:number;learning:boolean
}){
  const [text,search]=useState(""),[market,setMarket]=useState(""),[action,setAction]=useState(""),[day,setDay]=useState("");
  // Several thousand sides may share one start. Format it once per snapshot,
  // not once per row on every keystroke or parent clock tick.
  const starts=useMemo(()=>{
    const index=new Map<string,{date:string;ms:number}>();
    for(const r of data?.rows??[])if(!index.has(r.start)){
      const ms=Date.parse(r.start);
      index.set(r.start,{ms,date:gameDay(ms)});
    }
    return index;
  },[data?.rows]);
  if(!data)return <p role="status">{failed?"Game scan unavailable. Try Refresh.":"Loading game scan…"}</p>;
  const stale=failed||data.stale||!data.at||now-Date.parse(data.at)>360000;
  const selected=(r:{sport:string})=>sport==="All"||r.sport===sport;
  const games=new Map<string,ScanRow[]>();
  const dates=new Set<string>();
  const counts:Record<string,number>={};
  const needle=text.trim().toLowerCase();
  let total=0;
  for(const r of stale?[]:data.rows){
    if(!selected(r))continue;
    const {date,ms}=starts.get(r.start)!;
    dates.add(date);
    const row:ScanRow=now>=ms&&r.action!=="LOCKED"?{...r,action:"LOCKED",reason:"Start reached. No new entries."}:r;
    if(day&&date!==day||market&&market!==r.market||
      needle&&![r.prop,r.away,r.home,row.reason,r.side].join(" ").toLowerCase().includes(needle))continue;
    counts[row.action]=(counts[row.action]??0)+1;
    if(action&&action!==row.action)continue;
    const list=games.get(r.fixture)??[];
    list.push(row);games.set(r.fixture,list);total++;
  }
  const stats=data.learning?.filter(selected)??[];
  const unmatched=Object.entries(data.unmatched);
  return <section className="ciq-scan">
    <header><h2>{learning?"Paper outcomes":"Game scan"}</h2>
      <small>{data.at?"Scanned "+ct(data.at):"Waiting for first scan"} · Every 3 minutes</small></header>
    <p>Research only. These decisions never change official picks or records.</p>
    {(stale||data.partial)&&<p role="status">{stale?"Scan delayed. Do not rely on older prices. ":"Partial scan. "}
      {data.feeds.filter(f=>f.state==="failed").map(f=>f.name+" unavailable. ")}
      {!data.learning&&"Paper journal unavailable."}</p>}
    {learning?<><p>One unit per priced game side, including passes. Results use the first pregame price and line. Unpriced sides and props do not settle here.</p>
      {!stats.length&&<p>{data.learning?"No saved decisions for this league yet.":"No journal data."}</p>}
      {stats.map(s=><div className="ciq-learn" key={s.sport}>
        <h3>{s.sport}</h3><small>{s.saved} saved · {s.passed} passes · {s.revisions} revisions</small>
        <b>Priced passes: {s.pass_won} won · {s.pass_lost} lost · {s.pass_push} pushed · {s.pass_units.toFixed(2)} units</b>
        <span>All priced sides: {s.won} won · {s.lost} lost · {s.push} pushed · {s.units.toFixed(2)} units</span>
      </div>)}<PregameTests sport={sport}/></>:<>
      <details className="ciq-feeds"><summary>Feed status · {data.feeds.filter(f=>f.state==="ok").length} of {data.feeds.length} ready · {unmatched.reduce((a,[,v])=>a+v,0)} unmatched</summary>
        <p>{data.feeds.map(f=>f.name+": "+(f.state==="ok"?f.count:f.state)).join(" · ")}</p>
        {!!unmatched.length&&<p>Excluded: {unmatched.map(([k,v])=>k+" "+v).join(", ")}</p>}
      </details>
      <div className="ciq-filters">
        <input type="search" aria-label="Search game scan" placeholder="Player, team or reason" value={text} onChange={e=>search(e.target.value)}/>
        <select aria-label="Central date" value={day} onChange={e=>setDay(e.target.value)}>
          <option value="">All dates (CT)</option>{Array.from(dates).map(d=><option key={d}>{d}</option>)}
          {day&&!dates.has(day)&&<option>{day}</option>}</select>
        <select aria-label="Market" value={market} onChange={e=>setMarket(e.target.value)}>
          <option value="">All markets</option>{["moneyline","spread","total","prop"].map(m=><option key={m} value={m}>{m}</option>)}</select>
        {(text||day||market)&&<button className="cb-refresh" onClick={()=>{search("");setDay("");setMarket("");setAction("")}}>Reset</button>}
      </div>
      {!stale&&<SignalStrip title="Decision mix" selected={action} enabled={!data.partial}
        items={actions.map((label,i)=>({label,color:colors[i],count:counts[label]??0}))}
        onChoose={a=>setAction(a===action?"":a)}/>}
      <p>{games.size} {games.size===1?"game":"games"} · {total} {total===1?"side":"sides"}</p>
      {!games.size&&<p role="status">{stale?"Decisions hidden until a fresh scan arrives.":data.rows.length?"No games match these filters.":"No games received yet."}</p>}
      {Array.from(games,([id,rows])=><GameGroup rows={rows} key={id}/>)}
    </>}
  </section>;
}
