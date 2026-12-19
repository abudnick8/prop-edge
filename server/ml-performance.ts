import type { Express } from "express";
import {db} from "./db";
import {requireOwner} from "./middleware";
import {enabled,fixtureKey,iso,minute,validPrice,type MLQuery} from "./ml-evidence";
import {edgeVersion,type Edge} from "./ml-favorite-edge";
import {baseballEvents,record,outcome} from "./ml-scorecard";
import {mlbVersion} from "./mlb-trial-model";
import {auditVersion} from "./ml-split-audit";
import {quotes,retailMarket,modelVersion} from "./ml-model";
import archive from "./data/ml-history.json";

type Entry=Parameters<typeof record>[0][number];
type Event=Entry["event"];
export type Options={sport:"nba"|"nfl"|"mlb"|"nhl";feed:"prop"|"play";window:"early"|"late";terms:"action"|"listed";paired:boolean};
const rules=["market","gap","reverse","news","sharp","combined"] as const;
const ms=(t:Date|string)=>+new Date(t);

// Recheck both independent book update clocks. A late scrape of old odds
// or the entry snapshot itself cannot supply closing value.
function closing(row:any){
  const game=row.evidence.game,at=ms(row.close_at);
  if(!row.close_at||!row.close_books||row.close_event!==game.event||!(at<ms(row.cutoff)&&at>ms(row.observed)))return null;
  const pair=quotes(game,row.close_books,at,at).filter(b=>["pinnacle","circasports"].includes(b.book));
  if(pair.length!==2||pair.some(b=>ms(b.updated)<=ms(row.observed)))return null;
  const fair=(pair[0].fair+pair[1].fair)/2;
  return row.close_home!=null&&Math.abs(fair-row.close_home)<1e-8?fair:null;
}
export async function strategyEvents(q:MLQuery,f:Options):Promise<Event[]>{
  if(f.sport==="mlb")return (await baseballEvents(q,{sport:"mlb",terms:f.terms,version:mlbVersion,
    strategy:"market",book:"all",band:"all"})).filter(e=>e.kind==="decision");
  const {rows}=await q(`SELECT a.id,a.fixture,a.observed,a.cutoff,a.evidence,r.provider_id,r.home,r.away,r.close_home,r.close_at,
    c.event_id AS close_event,c.bookmakers AS close_books
    FROM ml_split_audits a JOIN ml_trial_events e ON e.id=a.decision AND e.fixture=a.fixture
      AND e.sport=a.sport AND e.kind='decision' AND e.observed<=a.observed AND e.stored<=a.observed
      AND e.evidence#>>'{data,version}'=$3 AND e.evidence#>>'{data,snapshot}'=a.evidence->>'snapshot'
      AND e.evidence#>>'{data,event}'=a.evidence#>>'{game,event}'
    LEFT JOIN ml_trial_results r ON r.fixture=a.fixture
    LEFT JOIN LATERAL (SELECT s.event_id,s.bookmakers FROM odds_api_snapshots s
      JOIN odds_api_calls p ON p.plan_key=s.plan_key AND p.status='ok' AND p.sport=s.sport
      WHERE s.sport=a.sport AND s.event_id=a.evidence#>>'{game,event}' AND s.commence_time=e.kickoff
        AND s.captured_at=r.close_at AND s.is_close ORDER BY s.id DESC LIMIT 1) c ON true
    WHERE a.sport=$1 AND a.version=$2 AND a.observed<a.cutoff AND a.stored<a.cutoff
      AND a.evidence#>>'{edge,version}'=$4 AND a.evidence->>'window'=$5
    ORDER BY a.observed,a.stored,a.id`,[f.sport,auditVersion,modelVersion(f.sport),edgeVersion,f.window]);
  return rows.map(r=>({id:r.id,fixture:r.fixture,kind:"decision",observed:r.observed,
    evidence:{game:r.evidence.game,data:r.evidence},home:r.home,away:r.away,
    providerId:r.provider_id,cutoff:r.cutoff,close_at:r.close_at,close_home:closing(r)}));
}

type Source=Event&{providerId?:string;cutoff?:string|Date};
export function performance(events:Source[],f:Options,now=Date.now()){
  const latest=new Map<string,Source>(),seen=new Map<string,string>(),conflicts=new Set<string>();
  // Resolve the window BEFORE looking at price, eligibility, feed or outcome.
  for(const e of events){
    const {data:d,game:g}=e.evidence,edge:Edge|undefined=d.edge;
    if(e.kind!=="decision"||g.sport!==f.sport||edge?.version!==edgeVersion||d.window!==f.window||
      ms(e.observed)>now||!(ms(e.observed)<ms(g.start)))continue;
    const i=edge.input;
    if(!i||!i.event||i.fixture!==fixtureKey(g)||i.event!==(g as typeof g & {event:string}).event||ms(i.at)!==ms(e.observed)||
      i.window!==d.window||ms(i.cutoff)>ms(g.start)||!(ms(e.observed)<ms(i.cutoff))||
      (e.cutoff&&ms(e.cutoff)!==ms(i.cutoff))||
      (f.sport==="mlb"?e.fixture!=="mlb:gamePk:"+e.gamePk:e.fixture!==i.fixture))continue;
    for(const key of ["event:"+i.event,...(e.providerId?["result:"+e.providerId]:[])]){
      const other=seen.get(key);
      if(other&&other!==e.fixture){conflicts.add(other);conflicts.add(e.fixture);}
      seen.set(key,e.fixture);
    }
    const prev=latest.get(e.fixture);
    if(prev&&prev.evidence.data.edge.input.event!==i.event)conflicts.add(e.fixture);
    if(!prev||ms(prev.observed)<=ms(e.observed))latest.set(e.fixture,e);
  }
  const entries:Record<string,Entry[]>={};
  for(const key of rules)entries[key]=[];
  let comparable=0,excluded=0;
  for(const [fixture,e] of Array.from(latest)){
    if(conflicts.has(fixture)){excluded++;continue;}
    const d=e.evidence.data,edge:Edge=d.edge,i=edge.input,r=edge.read;
    const offer=retailMarket(i.books);
    const priced=!!r&&!!offer&&!!i.snapshot&&i.snapshot===d.snapshot&&i.side===d.side&&i.side===offer.side&&
      validPrice(i.price)&&i.price===d.price&&i.price===offer.price&&offer.best.book===d.book&&
      ms(i.captured!)<=ms(i.at)&&ms(i.at)-ms(i.captured!)<=10*minute;
    const s=r?.[f.feed];
    const full=priced&&s?.gap!=null&&s.toward!=null&&r?.value!=null&&r.confirms!=null;
    if(full)comparable++;
    if(f.paired&&!full)continue;
    const bets={market:priced?true:null,gap:s?.gap,reverse:s?.toward,news:r?.value,sharp:r?.confirms,
      combined:full?s?.combined:null};
    const event={...e,close_home:e.close_at&&ms(e.close_at)<ms(i.cutoff)&&e.close_home!=null&&
      e.close_home>0&&e.close_home<1?e.close_home:null};
    if(ms(e.evidence.game.start)>now){event.home=null;event.away=null;}
    for(const key of rules){
      const signal=priced?bets[key]:null;
      entries[key].push({id:e.id,event:signal===true?event:{...event,disposition:undefined},book:d.book,side:i.side,price:i.price,p:null,market:null,
        missing:signal==null,bet:signal===true,why:""});
    }
  }
  const rows=rules.map(key=>{
    const list=entries[key],stats=record(list);
    const recent=list.filter(e=>e.bet).sort((a,b)=>ms(b.event.observed)-ms(a.event.observed)).slice(0,8).map(e=>{
      const g=e.event.evidence.game;
      return {id:e.id,team:g[e.side!],opponent:g[e.side==="away"?"home":"away"],price:e.price,book:e.book,
        at:iso(ms(e.event.observed)),result:e.event.disposition==="review"?"review":e.event.disposition==="void"?"void":outcome(e)??"pending"};
    });
    return {key,stats:{...stats,passes:stats.passes-stats.missing},recent};
  });
  const {form,baseline,training}=archive.hockey;
  const history={...archive.leagues[f.sport],hockey:f.sport==="nhl"?{form,baseline,training}:null};
  return {version:edgeVersion,filter:f,games:latest.size-excluded,comparable,excluded,rows,history};
}
export type Performance=ReturnType<typeof performance>;
export function registerPerformance(app:Express,q:MLQuery=db.query,active=enabled){
  app.get("/api/owner/moneyline/performance",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const {sport,feed=sport==="nhl"?"play":"prop",window="late",terms="action",paired="false"}=req.query;
    if((sport!=="nba"&&sport!=="nfl"&&sport!=="nhl"&&sport!=="mlb")||(feed!=="prop"&&feed!=="play")||
      (window!=="early"&&window!=="late")||(terms!=="action"&&terms!=="listed")||
      (paired!=="true"&&paired!=="false")||(sport==="mlb"&&feed!=="prop")||(sport==="nhl"&&feed!=="play")||
      (sport!=="mlb"&&terms!=="action")||(window==="early"&&paired==="true"))return res.sendStatus(400);
    if(!active())return res.sendStatus(503);
    const f:Options={sport,feed,window,terms,paired:paired==="true"};
    try{return res.json(performance(await strategyEvents(q,f),f));}
    catch{return res.status(503).json({error:"Strategy history unavailable"});}
  });
}
