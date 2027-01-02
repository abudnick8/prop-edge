import {LockedResult} from "@/components/LockedResult";
import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {StrategyHunt} from "@/components/StrategyHunt";
import {Link} from "wouter";
import {BrainCircuit,RefreshCw,ArrowUpRight,Database,ChevronDown,History,FlaskConical} from "lucide-react";
import {flowGroups,actions,type Action} from "@/lib/flowGroups";
import {previewAction} from "@/lib/brainDecision";
import type {dayBoard} from "@/lib/gameDay";
import {NeuralMap,regions} from "@/components/NeuralMap";
import {TierChip,TimingNote} from "@/components/EdgeCard";
import {BrainBaseball} from "@/components/BrainBaseball";
import {Explorer,Inspector} from "@/components/BrainExplorer";
import {available,type Flag} from "@/lib/brainDirectory";
import {useAuth} from "@/context/AuthContext";
import {updatedOdds} from "@/lib/brain";
import {PASS_MARGIN} from "@shared/best-bets-v2";
import {apiRequest} from "@/lib/queryClient";
import {displayGroup,type Entry,type Check} from "@/lib/betSections";
import {gameDay} from "@/lib/gameDay";
import {useBrainBoard,boardPaths} from "@/lib/useBrainBoard";
import type {BoardInput} from "@/lib/brainDecision";
import {brainAction,experiment,memoryLabel,memoryRows,movement,validShare,matchesGame,type MemoryPick} from "@/lib/brain";
import {ruleName} from "@/lib/strategyNames";
import type {BestBet} from "@shared/best-bets-board";
import "./brain.css";
import {CoveragePanel,useCoverage} from "@/components/CoveragePanel";
import {MotionControl} from "@/components/SignalMotion";
import {MatchupReview} from "@/components/MatchupReview";

type Market="spread"|"moneyline"|"total";
type Line=Record<string,number|null>;
type Game={id:string;sport:string;awayTeam:string;homeTeam:string;gameTime:string;status:string;
  spread?:Line;moneyline?:Line;total?:Line;sharp?:Partial<Record<Market,{reason?:string;rlm?:boolean}>>;
  finalScore?:{away:number;home:number}};
type Rule={sport:string;name:string;history:string;w:number;l:number;units:number};
type Replay={id:string;sport:string;matchup:string;start:string;note:string;checks:{name:string;price:string;pick:string;reason:string}[]};
type Study={rules:Rule[];games:Check[];at:string;delayed:boolean;afterStart?:Replay[]};
const paths=["/api/line-movement?day=today",...boardPaths];
function useFeed<T,>(i:number,day:string,valid:(data:T)=>boolean){
  return useQuery<T>({queryKey:["brain",paths[i],day],refetchInterval:60000,retry:1,
    queryFn:async()=>{
      const data=await (await apiRequest("GET",paths[i])).json();
      if(!data||!valid(data))throw Error("No reading");
      return data;
    }});
}
function stamp(value?:string|number){
  const d=new Date(value??NaN);
  return Number.isFinite(+d)?d.toLocaleString("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" CT":"Time unavailable";
}
const signed=(n:number)=>n>0?"+"+n:String(n);
function Selector({label,value,items,onChange}:{label:string;value:string;items:[string,string][];onChange:(s:string)=>void}){
  return <label className="cb-select">{label}<select value={value} onChange={e=>onChange(e.target.value)}>
    {items.map(([k,t])=><option value={k} key={k}>{t}</option>)}
  </select></label>;
}
function Markets({games,now,saved,study}:{games:Game[];now:number;saved:MemoryPick[];study?:Study}){
  const [id,set]=useState("");
  const [m,market]=useState<Market>("spread");
  const g=games.find(x=>x.id===id)??games[0];
  if(!g)return <p>No games on today’s Central schedule for this filter.</p>;
  const line=g[m], sides=m==="total"?["over","under"]:["away","home"];
  const closed=!!g.finalScore||!(Date.parse(g.gameTime)>now)||/live|progress|final|cancel|postpon/i.test(g.status);
  const first=line?.[m==="moneyline"?"awayOpen":"open"],last=line?.[m==="moneyline"?"awayCurrent":"current"];
  const delta=movement(first,last);
  const originals=saved.filter(p=>matchesGame(g,p));
  const same=(x:Replay|Check)=>x.sport===g.sport&&x.id===g.id&&Date.parse(x.start)===Date.parse(g.gameTime);
  const replay=study?.afterStart?.find(same);
  const pre=study?.games.find(same);
  const fmt=(x?:number|null)=>x==null?"N/A":m==="total"?String(x):signed(x);
  return <>
    <Selector label="Today’s games" value={g.id} onChange={set} items={games.map(x=>[x.id,x.awayTeam+" @ "+x.homeTeam])}/>
    <p><strong className="sm:hidden">{g.awayTeam} @ {g.homeTeam}<br/></strong>{g.sport} · {stamp(g.gameTime)} · {g.finalScore?"Final "+g.finalScore.away+"–"+g.finalScore.home:closed?"Pregame closed":g.status}</p>
    <div className="cb-tabs">{(["spread","moneyline","total"] as const).map(k=><button key={k} aria-pressed={m===k} onClick={()=>market(k)}>{k}</button>)}</div>
    <strong>{m==="total"?"Game total":g.awayTeam}</strong>
    <div className="cb-read"><div>Opening<b>{fmt(first)}</b></div><div>{closed?"Last line":"Current"}<b>{fmt(last)}</b></div><div>Move<b>{delta==null?"N/A":signed(delta)}</b></div></div>
    {sides.map((s,i)=>{
      const t=line?.[s+"Public"],h=line?.[s+"Money"];
      return <div key={s} className="cb-side">
        <strong>{m==="total"?(i?"Under":"Over"):i?g.homeTeam:g.awayTeam}</strong>
        {m==="moneyline"&&" · "+fmt(line?.[s+"Current"])}
        {([["Tickets",t],["Money",h]] as const).map(([label,v])=><div className="cb-bar" key={label}>
          {label}<span>{validShare(v)&&<i style={{width:v+"%"}}/>}</span><b>{validShare(v)?v+"%":"N/A"}</b></div>)}
      </div>;
    })}
    <div className="cb-note"><p>{g.sharp?.[m]?.reason||"No published sharp signal for this market."}</p><p className="mt-1 font-semibold">Market reading only, not a bet.</p></div>
    <details key={g.id}><summary>Trace this game · All markets</summary>
      <p>{closed?"Entry closed. These are saved readings, not live offers.":"Saved prices are not new entry instructions."}</p>
      {originals.map(p=><p key={p.permanentId}><TierChip card={p}/> <strong>Original · {p.pick} {p.odds}</strong><br/>{memoryLabel(p)}{memoryLabel(p)==="Pending"?" · Awaiting final score":" · "+p.result}</p>)}
      {!originals.length&&<p>No matching original in the loaded records.</p>}
      {pre&&<p>First strategy check · {pre.pick} {pre.price} · {pre.reason}</p>}
      {replay&&<><p>{replay.note}</p>{replay.checks.map(c=><p key={c.name}><strong>{ruleName(c.name)}</strong> · {c.pick} {c.price}<br/>{c.reason}</p>)}</>}
      {!pre&&!replay&&<p>No matching strategy check available.</p>}
    </details>
    <Link href="/brain/tool/line-movement">Open Line Movement <ArrowUpRight size={16}/></Link>
  </>;
}
type PriceFeed={asOf?:string;fresh:boolean;refresh:()=>void;busy:boolean};
function Simulator({bet,feed}:{bet:BestBet;feed:PriceFeed}){
  const [custom,change]=useState<string|null>(null);
  const latest=updatedOdds(bet);
  const input=custom??latest??bet.odds??"";
  const rate=bet.priceCheck?.hit;
  if(!validShare(rate))return <p>No saved hit rate for a price comparison.</p>;
  const result=experiment(input,rate);
  function row(label:string,price:string){
    const x=experiment(price,rate!);
    if(!x)return null;
    return <div><b>{label} {price}</b><span>{x.required.toFixed(1)}%</span><strong>{signed(Number(x.gap.toFixed(1)))}</strong></div>;
  }
  return <div className="cb-lab"><h3>Price check</h3>
    <p>{bet.priceCheck?.hitBasis==="model"?"Model":"Historical rate"}: {rate}% · Minimum gap: +{PASS_MARGIN} pts</p>
    <div className="cb-price">
      <div><b>Price</b><span>Break-even</span><b>Gap (pts)</b></div>
      {row("Saved",bet.odds??"")}
      {latest&&row("Board",latest)}
      {custom!==null&&row("Test",custom)}
    </div>
    <small>{feed.fresh?"Board":"Delayed board"} · {stamp(feed.asOf)}. {latest?"Same line, unreviewed price.":bet.status?.now?"Terms changed. Do not reuse the old rate on a new line.":"No separate same-line update."}</small>
    <button className="cb-refresh" disabled={feed.busy} onClick={feed.refresh}><RefreshCw size={14}/>{feed.busy?"Refreshing":"Refresh board"}</button>
    <h3>What if the price changes?</h3>
    <label>{custom!==null?"Your test odds":latest?"Following board odds":"Starting from saved odds"}<input value={input} onChange={e=>change(e.target.value.replace(/−/g,"-"))} placeholder="-110"/></label>
    <div className="cb-tabs">{["-150","-110","+100","+150"].map(p=><button key={p} aria-pressed={input===p} onClick={()=>change(p)}>{p}</button>)}
      <button onClick={()=>change(null)}>{latest?"Use board":"Reset"}</button></div>
    <p aria-live="polite">{result?(custom!==null?"Test":latest?"Board":"Saved")+" "+input+": "+(Number(result.gap.toFixed(1))>=PASS_MARGIN?"clears the price threshold only":"below the price threshold")+".":"Enter whole odds of −100 or lower, or +100 or higher."}</p>
    <small>Fixed hit rate, not a new forecast. Test odds are hypothetical. No change to the official decision.</small>
  </div>;
}
function Decisions({rows,feed}:{rows:Entry[];feed:PriceFeed}){
  const [key,set]=useState("");
  const r=rows.find(x=>x.key===key)??rows[0],b=r?.bet;
  if(!r)return <p>No upcoming picks or paper checks for this filter. Check Memory for locked games.</p>;
  return <>
    <Selector label="Upcoming picks and paper checks" value={r.key} items={rows.map(x=>[x.key,(x.bet?.pick??"Paper · "+x.check?.pick)+" · "+brainAction(x)])} onChange={set}/>
    <p>{r.strategy} · {stamp(r.start)}</p>
    {b&&<>
    <h3 className="cb-decision"><TierChip card={b}/> {b.pick}</h3><p>{b.matchup} · Saved {b.odds??"price unavailable"}</p>
    <div className="cb-note"><strong className="flow-verdict">{brainAction(r)}</strong><p>{r.reason==="Price fails the entry check"&&updatedOdds(b)?"Saved price failed. The changed price has not been approved.":r.reason}</p>
      {b.status?.now&&(r.bucket==="recommended"||!b.status.text?.includes(b.status.now))&&<p>{b.status.now}</p>}
      {b.status?.text&&r.bucket!=="recommended"&&<p>{b.status.text}</p>}</div>
    {b.priceCheck&&!validShare(b.priceCheck.hit)&&<p>{b.priceCheck.text}</p>}
    <MatchupReview matchup={b.matchupReview} decision={b.matchupDecision} isProp={b.grade?.kind==="prop"} />
    <details><summary>Evidence behind this pick</summary>
      {b.reasons.map((s,i)=><p key={i}>{s}</p>)}
      {b.permanentId&&<a href={"/api/best-bets/originals/"+b.permanentId} target="_blank" rel="noreferrer">Original record <ArrowUpRight size={15}/></a>}
    </details>
    <Simulator key={b.permanentId??r.key} bet={b} feed={feed}/>
    </>}
    {r.check&&<div className="cb-lab">
      <strong>{b?"Separate strategy check":"Paper only · "+brainAction(r)}</strong>
      <h3>{r.check.pick} · {r.check.price}</h3>
      <p>{r.check.matchup} · {r.check.book}</p>
      <p>{b?r.check.reason:r.reason}</p>
      <small>Research only. This check cannot create or reopen a ticket.</small>
    </div>}
    <Link href="/brain/tool/best-bets">Open Best Bets <ArrowUpRight size={16}/></Link>
  </>;
}
function Research({rules,checks,stale,late}:{rules:Rule[];checks:Check[];stale:boolean;late:Replay[]}){
  const [id,set]=useState("");
  const key=(r:Rule)=>r.sport+":"+r.name;
  const rule=rules.find(r=>key(r)===id)??rules[0];
  const games=rule?checks.filter(g=>g.sport===rule.sport):checks;
  const closed=late.filter(g=>!rule||g.sport===rule.sport);
  return <>
    {rule?<><Selector label="Strategy under study" value={key(rule)} onChange={set} items={rules.map(r=>[key(r),r.sport+" · "+ruleName(r.name)])}/>
      <h3>{ruleName(rule.name)}</h3>
      <p>Historical study · {rule.history||"No baseline"}</p>
      <div className="cb-read"><div>Paper wins<b>{rule.w}</b></div><div>Losses<b>{rule.l}</b></div><div>Units<b>{rule.units?.toFixed(2)??"N/A"}</b></div></div>
      <p>Forward results are paper only. Historical performance is not a forecast.</p></>:<p>No published strategies for this filter.</p>}
    <h3>{rule?.sport} pregame checks</h3>
    {!games.length&&<p>No upcoming checks in this league.</p>}
    {closed.map(g=><details key={g.id}><summary>Closed · {g.matchup}</summary><p>{g.note}</p>
      {g.checks.map(c=><p key={c.name}><strong>{ruleName(c.name)}</strong> · {c.pick} {c.price}<br/>{c.reason}</p>)}</details>)}
    {rule?.sport==="NHL"&&<a href="https://pucknightly.com/data-license" target="_blank" rel="noreferrer">Goalie rates: Puck Nightly · CC BY 4.0</a>}
    {games.map(g=><div className="cb-note" key={g.id}>
      <strong>{g.pick} · {g.price}</strong><p>{g.matchup} · {stamp(g.start)}</p>
      <p>{stale?"Refresh pending":g.status==="PASS"?"PASS · "+g.reason:
        rule&&g.matches.some(s=>ruleName(s)===ruleName(rule.name))?"Paper match":"No confirmed match for this rule"}</p>
      <small>First price · {g.book}</small>
    </div>)}
  </>;
}
function Memory({rows}:{rows:MemoryPick[]}){
  const [date,setDate]=useState(""),[result,setResult]=useState("");
  const dates=Array.from(new Set(rows.map(p=>p.date).filter((s):s is string=>!!s))).sort().reverse();
  const selected=dates.includes(date)?date:"";
  const list=rows.filter(p=>(!selected||p.date===selected)&&(!result||p.result===result));
  return <>
    <div className="cb-pair">
      <Selector label="Game date" value={selected} onChange={setDate} items={[["","All dates"],...dates.map(d=>[d,d] as [string,string])]}/>
      <Selector label="Outcome" value={result} onChange={setResult} items={[["","All outcomes"],["won","Won"],["lost","Lost"],["push","Push"],["pending","Pending"],["void","Void"]]}/>
    </div>
    <p>{list.length} saved records · Seven-day log, including upcoming picks. Expand a record to see its original terms.</p>
    {list.map(p=><details key={p.permanentId}><summary><TierChip card={p}/> {p.pick} · {p.result.toUpperCase()}</summary>
      <strong>{memoryLabel(p)} · {p.sport}</strong><p>{p.matchup} · {stamp(p.gameTime??undefined)}</p>
      <p>Saved odds {p.odds??"N/A"}{p.detail&&" · "+p.detail}</p>
      <a href={"/api/best-bets/originals/"+p.permanentId} target="_blank" rel="noreferrer">Original record <ArrowUpRight size={15}/></a>
    </details>)}
  </>;
}
function Flow({inputs,feed,rows,locked,checks,stale,open,loading,hasBoard}:{
  inputs?:BoardInput[];feed:PriceFeed;rows:Entry[];locked:ReturnType<typeof dayBoard>["cards"];
  checks:Check[];stale:boolean;open:(i:number)=>void;loading:boolean;hasBoard:boolean;
}){
  const [filter,setFilter]=useState<Action|"All">("All");
  const {groups,all}=flowGroups(rows);
  const selected=filter==="All"||groups[filter].length?filter:"All";
  const shown=selected==="All"?all:groups[selected];
  const labels={All:"All",BET:"Bet",SWITCH:"Switch","WATCH ONLY":"Watch",PASS:"Pass"};
  const title=loading?"Reading the board…":!feed.fresh?"Waiting for verification":
    !all.length?"No upcoming picks":groups.BET.length?groups.BET.length+" recommended "+(groups.BET.length===1?"bet":"bets"):
    groups.SWITCH.length?"Review suggested switches":groups["WATCH ONLY"].length?"Watch only. No new bets.":all.length===1?"Pass on this pick":"Pass on all "+all.length+" picks";
  return <div className="flow-layout">
    <section className="flow-main" aria-label="Upcoming picks">
      <div className={"flow-head"+(feed.fresh&&all.length?" signal-edge":"")} role="status">
        <div>UPCOMING PICKS {hasBoard&&" · "+all.length}</div>
        <h2>{title}</h2>
        <span>{!loading&&!feed.fresh?"No new entries. ":""}{feed.asOf?"Updated "+stamp(feed.asOf):"Awaiting board update"}</span>
      </div>
      {!!all.length&&<div role="group" className="flow-filter" aria-label="Filter by decision">
        {(["All",...actions] as const).map(k=>k==="SWITCH"&&!groups.SWITCH.length?null:
          <button key={k} disabled={k!=="All"&&!groups[k].length} aria-pressed={selected===k} onClick={()=>setFilter(k)}>
            {labels[k]} <b>{k==="All"?all.length:groups[k].length}</b></button>)}
      </div>}
      {shown.map(r=>{
        const b=r.bet,action=previewAction(r);
        return <article key={r.key} className="flow-pick" data-action={action}>
          <div className="flow-meta"><b>{action}</b><small>{b.sport} · {stamp(r.start)}</small></div>
          <h3><TierChip card={b}/> {b.pick}</h3>
          <div className="flow-price">{b.matchup} · Saved <b>{b.odds??"price unavailable"}</b></div>
          {r.replacement&&<strong>Switch to {r.replacement}</strong>}
          <p>{r.reason==="Price fails the entry check"?"The saved price did not clear the entry check.":r.reason}</p>
          {b.status?.state!=="recommended"&&b.status?.text&&<p>{b.status.text}</p>}
          <TimingNote bet={b} action={action}/>
          <MatchupReview matchup={b.matchupReview} decision={b.matchupDecision} isProp={b.grade?.kind==="prop"} />
          <details><summary>Why this decision?<ChevronDown size={16}/></summary>
            <strong>{r.strategy}{displayGroup(r)==="lean"?" · Lean Play":""}</strong>
            {b.status?.state==="recommended"&&b.status.text&&<p>{b.status.text}</p>}
            {b.reasons.length>0&&<ul>{b.reasons.map((s,i)=><li key={i}>{s}</li>)}</ul>}
            {b.permanentId&&<a href={"/api/best-bets/originals/"+b.permanentId} target="_blank" rel="noreferrer">Original record <ArrowUpRight size={15}/></a>}
          </details>
        </article>;
      })}
      <Link href="/brain/tool/best-bets">Open Best Bets <ArrowUpRight size={15}/></Link>
    </section>
    <aside className="flow-side" aria-label="Results, research and sources">
      <h3>Beyond upcoming picks</h3>
      <details><summary><History size={18}/>Locked today <b>{locked.length}</b><ChevronDown size={16}/></summary>
        {!locked.length&&<p>No locked picks to show.</p>}
        {locked.map(({p,label,score})=><div key={p.permanentId} className="flow-line"><strong><TierChip card={p}/> {p.pick}</strong>
          <small><LockedResult result={p.result} phase={label}/> {label==="FINAL"?"Final ":""}{score??p.detail} · Saved {p.odds??"price unavailable"}</small></div>)}
        <Link href="/brain/tool/results">Results and grading <ArrowUpRight size={15}/></Link>
      </details>
      <details><summary><FlaskConical size={18}/>Paper research <b>{stale?"Delayed":checks.length}</b><ChevronDown size={16}/></summary>
        <p>Tracked separately. These checks are not recommendations.</p>
        {checks.map(c=><div key={c.id} className="flow-line"><strong>{c.pick}</strong><small>{c.reason}</small></div>)}
        <button onClick={()=>open(2)}>Explore research <ArrowUpRight size={15}/></button>
      </details>
      <details><summary><Database size={18}/>Data sources <b>{inputs?.length??"N/A"}</b><ChevronDown size={16}/></summary>
        <p>Board-wide read times, not sportsbook quote times. Not every source applies to every pick.</p>
        {inputs?.map(x=><div key={x.key} className="flow-line"><strong>{x.label}</strong><small>{x.cached?"Cached":"Read"} · {stamp(x.readAt)}</small></div>)}
        {!inputs?.length&&<p>Source times unavailable.</p>}
      </details>
    </aside>
  </div>;
}
export default function ClubhouseBrain({flags}:{flags:Flag[]|null}){
  const {isOwner}=useAuth();
  const tools=available(flags,isOwner);
  const [view,change]=useState(()=>window.location.hash==="#/brain/tools"?"Explore":"Map");
  const tool=tools.find(m=>m.name===view);
  const map=view==="Map";
  const baseball=tools.some(m=>m.lab);
  function open(name:string){
    change(name);
    requestAnimationFrame(()=>{
      const panel=document.querySelector<HTMLElement>(".cb-brain .cb-panel");
      if(panel&&window.matchMedia("(max-width:1050px)").matches){
        panel.focus({preventScroll:true});
        panel.scrollIntoView({block:"start"});
      }
    });
  }
  const queryClient=useQueryClient();
  const [active,choose]=useState(0),[sport,setSport]=useState("All");
  const [section,setSection]=useState("Game scan");
  const huntVisible=view==="Flow"&&section==="Strategy hunt";
  const scanVisible=view==="Flow"&&(section==="Game scan"||section==="Learning");
  const coverage=useCoverage(scanVisible);
  const {board,paper,log,scores,now,rows:allRows,cards,boardOK,checksOK,isLoading}=useBrainBoard();
  const day=gameDay(now);
  const lines=useFeed<Game[]>(0,day,Array.isArray);
  const feeds=[lines,board,paper,log,scores],q=feeds[active];
  const inSport=(x:{sport:string})=>sport==="All"||x.sport===sport;
  const games=(lines.data??[]).filter(inSport);
  const saved=memoryRows(log.data?.rows??[]).filter(inSport);
  const stale=!checksOK;
  const rows=allRows.filter(r=>inSport(r.bet??r.check!));
  const study:Study|undefined=paper.data;
  const rules=(study?.rules??[]).filter(inSport);
  const checks=(study?.games??[]).filter(g=>inSport(g)&&!g.result&&Date.parse(g.start)>now);
  const counts=[games.length,rows.filter(r=>r.bet).length,rules.length,saved.length].map((n,i)=>feeds[i].data?n:null);
  const busy=huntVisible?queryClient.isFetching({queryKey:["/api/hunt"]})>0:scanVisible?coverage.isFetching:feeds.some(f=>f.isFetching);
  const refresh=()=>{if(huntVisible)void queryClient.invalidateQueries({queryKey:["/api/hunt"]});else if(scanVisible)void coverage.refetch();else feeds.forEach(f=>void f.refetch());};
  const delayed=q.isError||(active===1&&!boardOK)||(active===2&&stale)||now-q.dataUpdatedAt>180000;
  const Region=regions[active].icon;
  return <main className="cb-brain">
    <header><div><h1><BrainCircuit size={30}/>Clubhouse Brain</h1><p>Trace a decision, replay a matchup or explore the full app.</p></div>
      <div className="signal-buttons"><MotionControl/>
        {(map||view==="Flow")&&<button className="cb-refresh" disabled={busy} onClick={refresh} aria-label={busy?"Updating":"Refresh"}>
          <RefreshCw size={15}/><span>{busy?"Updating":"Refresh"}</span></button>}
      </div>
    </header>
    <nav className="cb-navigation" aria-label="Brain views">
      <button aria-pressed={map} onClick={()=>change("Map")}>Signal map</button>
      <button aria-pressed={view==="Flow"} onClick={()=>change("Flow")}>Flow</button>
      <button aria-pressed={!!tool?.lab||view==="Paused"} onClick={()=>open(baseball?"Beat the Streak":"Paused")}>MLB Lab</button>
      <button aria-pressed={view==="Explore"||!!tool?.feed} onClick={()=>open("Explore")}>All tools</button>
    </nav>
    {(map||view==="Flow")&&<div className="cb-tabs" role="group" aria-label="League">{["All","NFL","NBA","NHL","MLB"].map(s=>
      <button key={s} aria-pressed={sport===s} onClick={()=>setSport(s)}>{s}</button>)}</div>}
    {view==="Flow"&&<div className="cb-tabs" role="group" aria-label="Flow views">
      {["Game scan","Official picks","Learning","Strategy hunt"].map(s=><button style={{textTransform:"none"}} key={s}
        aria-pressed={section===s} onClick={()=>setSection(s)}>{s}</button>)}</div>}
    {huntVisible?<StrategyHunt sport={sport} isOwner={isOwner}/>:
    scanVisible?<CoveragePanel data={coverage.data} failed={coverage.isError} sport={sport} now={now} learning={section==="Learning"}/>:
    view==="Flow"?<Flow key={sport} inputs={board.data?.inputs} feed={{asOf:board.data?.asOf,fresh:boardOK,busy,refresh}}
      loading={isLoading} hasBoard={!!board.data} rows={rows} checks={checks} stale={stale}
      locked={cards.filter(c=>inSport(c.p))} open={i=>{choose(i);open("Map")}}/>:<div className="cb-layout">
      <section className={"cb-map"+(map?"":" cb-secondary")}>
        <div className="cb-kicker">SIGNAL MAP <span>{sport==="All"?"ALL LEAGUES":sport}</span></div>
        <NeuralMap counts={counts} choose={i=>{choose(i);open("Map")}} active={active}
          fresh={counts.map((n,i)=>!!n&&!feeds[i].isError&&now-feeds[i].dataUpdatedAt<180000&&
            (i!==1||boardOK)&&(i!==2||checksOK))}/>
        <div className="cb-caption">{map?"Select a region to inspect its evidence.":"Select a region to return to the signal map."}</div>
        <div className="cb-shortcuts">
          {baseball&&<><button onClick={()=>open("Beat the Streak")}>Beat the Streak</button>
          <button onClick={()=>open("Moneyball")}>Moneyball</button></>}
          <button onClick={()=>open("Explore")}>All tools ↗</button>
        </div>
      </section>
      {!map?<div className="cb-work">
        {tool&&<button className="cb-back" onClick={()=>open("Explore")}>‹ All tools</button>}
        {view==="Paused"&&!baseball?<section className="cb-panel"><h2>MLB Lab</h2>
          <p>{flags?"Beat the Streak is disabled in Feature Access Control. BTS, Moneyball, streaks and team picks are paused.":"Waiting for feature access settings."}</p>
          <Link href="/data-breakdown">Open inning breakdown <ArrowUpRight size={16}/></Link>
        </section>:tool?.lab||view==="Paused"?<BrainBaseball day={day} initial={tool?.lab??"bts"}/>:tool?.feed?<Inspector tool={tool} now={now} key={view}/>:<Explorer list={tools} open={open}/>}
      </div>:<section className="cb-panel" tabIndex={-1} key={active+sport}>
        <h2><Region size={22}/>{regions[active].name}</h2>
        <small role="status">{q.isLoading?"Reading feed…":!q.data?"Feed unavailable":(delayed?"Delayed · Last read ":"Read ")+stamp(q.dataUpdatedAt)}</small>
        {sport==="MLB"&&baseball&&<button className="cb-note" onClick={()=>open("Beat the Streak")}>Open MLB Lab · BTS, Moneyball &amp; team picks →</button>}
        {q.data&&<>{active===0&&<Markets games={games} now={now} saved={saved} study={paper.data}/>}
          {active===1&&<Decisions rows={rows} feed={{asOf:board.data?.asOf,fresh:boardOK,busy,refresh}}/>}
          {active===2&&<Research rules={rules} checks={checks} stale={stale} late={(study?.afterStart??[]).filter(inSport)}/>}
          {active===3&&<Memory rows={saved}/>}</>}
        {q.isError&&<button className="cb-refresh" onClick={()=>q.refetch()}>Retry feed</button>}
        <details className="cb-sources"><summary><Database size={14}/> Data sources</summary>
          {(active===1?[1,2,3,4]:active===0?[0,2,3]:[active]).map(i=><p key={i}>GET {paths[i]}<br/>{feeds[i].isError?"Unavailable":feeds[i].dataUpdatedAt?stamp(feeds[i].dataUpdatedAt):"Waiting"}</p>)}
          <p>Times show the last successful read, not when a sportsbook updated its lines. Checks refresh every minute while open.</p>
        </details>
      </section>}
    </div>}
  </main>;
}
