import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {ChevronRight,Search} from "lucide-react";
import {Link} from "wouter";
import {searchModules,workspaceHref,type Module} from "@/lib/brainDirectory";
import {apiRequest} from "@/lib/queryClient";
import {gameDay,type ScoreFeed} from "@/lib/gameDay";
import {pickLine,pickGap} from "@/lib/brainPicks";

export function Explorer({list,open}:{list:Module[];open:(name:string)=>void}){
  const [query,set]=useState("");
  const matches=searchModules(list,query);
  return <section className="cb-panel">
    <h2><Search size={20}/>Explore Clubhouse IQ</h2>
    <small>Inspect a feed or open a full tool inside the Brain.</small>
    <label>Search {list.length} tools<input type="search" placeholder="Try Moneyball, fantasy or NFL" value={query} onChange={e=>set(e.target.value)}/></label>
    {!matches.length&&<p>No matching tools. Try a league or player topic.</p>}
    {matches.map(m=>{
      const label=<span><b>{m.name}</b><small>{m.hint}</small></span>;
      return m.lab||m.feed ? <button className="cb-tool" key={m.name} onClick={()=>open(m.name)}>{label}<ChevronRight size={18}/></button> :
        <Link className="cb-tool" key={m.name} href={workspaceHref(m)}>{label}<ChevronRight size={18}/></Link>;
    })}
  </section>;
}

type Reading={name:string;detail:string;note?:string;time?:string;
  pick?:ReturnType<typeof pickLine>;player?:string;compare?:string;gap?:string|null};
type Feed={
  props:{playerName:string;market:string;line:number;pickSide:string;modelPct:number;bookPct:number;notes:string;gameTime:string;team:string;opponent:string}[];
  games:{pickTeam:string;oppTeam:string;reasons:string[];grade:string;commenceTime:string}[];
  primary?:Feed["games"][number];week:string;
  players:{name:string;team:string;position:string;injuryStatus?:string;status:string;latestNews?:{headline:string}}[];
  headlines:{headline:string;sport:string;published:string}[];
  trendingAdd:{count:number;player?:{name:string;team:string;position:string}}[];
  trendingDrop:Feed["trendingAdd"];
  traders:{displayName:string;rank:string;source:string;trades:unknown[]}[];
  overall:{won:number;lost:number;push:number};sample_size:number;last_run:string;
  sports:ScoreFeed["sports"];
};
type Market={sport:string;source:string;title:string;yesPrice:number;noPrice:number;gameTime:string};
type Pick={sport:string;playerName?:string;awayTeam:string;homeTeam:string;betType:string;gameTime:string;teamStats?:{statType?:string;pickSide?:string};line?:number};
const cents=(v:number)=>Number.isFinite(v)&&v>=0&&v<=1?Math.round(100*v)+"¢":"N/A";
function readings(path:string,data:unknown):Reading[]{
  const d=data as Feed;
  switch(path){
    case "/api/nfl/props":return d.props.map(p=>({name:p.playerName+" · "+p.market,time:p.gameTime,
      player:[p.playerName,p.team&&p.opponent?p.team+" vs "+p.opponent:null].filter(Boolean).join(" · "),
      pick:pickLine(p.pickSide,p.line,p.market),gap:pickGap(p.modelPct,p.bookPct),
      compare:"Model "+(p.modelPct??"?")+"% · Book "+(p.bookPct??"?")+"%",
      detail:p.pickSide+" "+p.line+" · Model "+(p.modelPct??"?")+"% · Book "+(p.bookPct??"?")+"%",note:p.notes}));
    case "/api/nfl/pick-of-week":return [d.primary,...d.games].flatMap((p,i)=>p?.pickTeam&&(!i||p.pickTeam!==d.primary?.pickTeam)?
      [{name:p.pickTeam+" vs "+p.oppTeam,time:p.commenceTime,detail:d.week+(i?" · Evaluated":" · Primary")+" · Grade "+(p.grade??"N/A"),note:p.reasons?.slice(0,3).join(" ")}]:[]);
    case "/api/fantasy-intel":return [
      ...d.headlines.map(h=>({name:h.headline,detail:h.sport+" · "+h.published})),
      ...[d.trendingAdd,d.trendingDrop].flatMap((list,i)=>(list??[]).flatMap(({player:p,count})=>p?.name?
        [{name:p.name+" · "+(p.team||"Free agent"),detail:[p.position,i?"Trending drops":"Trending adds",count?.toLocaleString()].join(" · ")}]:[])),
      ...d.players.map(p=>({name:p.name+" · "+p.team,detail:p.position+" · "+(p.injuryStatus||p.status||"No status"),note:p.latestNews?.headline}))];
    case "/api/prediction-markets":return (data as Market[]).map(m=>({name:m.title,time:m.gameTime,
      detail:m.source+" · Yes "+cents(m.yesPrice)+" · No "+cents(m.noPrice),note:"Provider snapshot, not a Robinhood quote."}));
    case "/api/top-traders":return d.traders.map(t=>({name:t.displayName||"Trader "+t.rank,detail:t.source+" · Rank "+t.rank+" · "+(t.trades?.length??0)+" trades returned"}));
    case "/api/ml-insights":return [{name:"Training sample",detail:d.sample_size+" records",
      note:d.sample_size?[d.overall.won+" wins",d.overall.lost+" losses",d.overall.push+" pushes"].join(" · "):"No graded sample available."}];
    case "/api/live-scores":return Object.entries(d.sports).flatMap(([sport,games])=>games.map(g=>({
      name:sport+" · "+g.teams.map(t=>t.displayName+" "+(t.score??"")).join(" / "),time:g.date,detail:g.status.description||g.status.state})));
    case "/api/bets":return (data as Pick[]).map(p=>({name:p.sport+" · "+(p.playerName||[p.awayTeam,p.homeTeam].join(" vs ")),
      pick:p.betType==="player_prop"?pickLine(p.teamStats?.pickSide,p.line,p.teamStats?.statType??""):null,
      time:p.gameTime,detail:[p.teamStats?.statType||p.betType,p.line].filter(x=>x!=null).join(" · ")}));
    default:return [];
  }
}
export function Inspector({tool,now}:{tool:Module;now:number}){
  const [sport,select]=useState("NFL"),[query,set]=useState(""),[limit,more]=useState(8);
  const fantasy=tool.feed==="/api/fantasy-intel";
  const url=tool.feed!+(fantasy?"?sport="+sport:"");
  const q=useQuery({queryKey:["brain-inspect",url,gameDay(now)],staleTime:60000,retry:false,
    queryFn:async()=>readings(tool.feed!,await (await apiRequest("GET",url)).json())});
  const rows=q.data?.filter(r=>[r.name,r.detail,r.note,r.player,r.pick?.headline,r.pick?.market].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="cb-panel">
    <h2>{tool.name}</h2><small>Research only · Not new entry instructions</small>
    {fantasy&&<div className="cb-tabs">{["NFL","NBA","MLB","NHL"].map(s=>
      <button key={s} aria-pressed={s===sport} onClick={()=>{select(s);set("");more(8)}}>{s}</button>)}</div>}
    <Link href={workspaceHref(tool)}>Open {tool.name} workspace <ChevronRight size={15}/></Link>
    <small role="status">{q.isError?"Feed unavailable":q.isFetching?"Reading feed…":"Read "+new Date(q.dataUpdatedAt).toLocaleTimeString("en-US",{timeZone:"America/Chicago"})+" CT"} · {url}</small>
    <button className="cb-refresh" disabled={q.isFetching} onClick={()=>void q.refetch()}>Refresh feed</button>
    {rows&&!q.isError&&<>
      <label>Filter {q.data?.length} readings<input type="search" value={query} onChange={e=>{set(e.target.value);more(8)}}/></label>
      {!rows.length&&<p>{query?"No matches.":"No readings returned."}</p>}
      {rows.slice(0,limit).map((r,i)=><details key={r.name+i+url+r.detail} className={r.pick?"cb-prop":undefined}>
        {r.pick?<summary>
          <span className="cb-athlete">{r.player||r.name}<ChevronRight size={18}/></span>
          <span className="cb-line"><b>{r.pick.headline}</b> {r.pick.market}</span>
          {r.compare&&<span className="cb-compare">{r.compare}{r.gap&&<strong>{r.gap}</strong>}</span>}
          <span className="cb-timing">{!r.time||!Number.isFinite(Date.parse(r.time))?"Time unavailable":
            Date.parse(r.time)<=now?"Started · No new entry":"Pregame · Research only"}</span>
        </summary>:<><summary>{r.name}</summary><p>{r.detail}</p></>}
        {r.time&&Number.isFinite(Date.parse(r.time))&&<small>{new Date(r.time).toLocaleString("en-US",{timeZone:"America/Chicago"})} CT{Date.parse(r.time)<=now?" · Start time passed":""}</small>}
        {r.note&&<p>{r.note}</p>}
      </details>)}
      {rows.length>limit&&<button className="cb-refresh" onClick={()=>more(limit+12)}>Show more</button>}
    </>}
  </section>;
}
