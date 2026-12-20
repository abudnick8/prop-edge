import { append, fixtureKey, iso, minute, type Fixture, type MLQuery } from "./ml-evidence";
import { compare, median, quotes, type Inputs } from "./ml-model";
import { etDay, trialSchedule } from "./odds-snapshots";
import { finalGame } from "./final-settlement";
import {gradeHockey} from "./ml-inputs";
import {identity,qualityLeague,reconcile,type Observation} from "./pick-identity";
import {initialTotal} from "./pick-study";

export const resultDDL=`CREATE TABLE IF NOT EXISTS ml_trial_results(
  fixture text PRIMARY KEY, provider_id text NOT NULL, away int NOT NULL, home int NOT NULL,
  close_home double precision, close_at timestamptz, graded_at timestamptz NOT NULL DEFAULT clock_timestamp())`;
const asGame=(s:any):Fixture=>({sport:s.sport,away:s.away_team,home:s.home_team,start:iso(+new Date(s.commence_time))});
const stamp=(v:any)=>new Date(v).getTime();
type Start=Fixture&{event:string};
type Row={game:Fixture;snaps:any[];events:any[];obs:Observation[];clash:boolean};
export function windowGroups(schedule:Start[],snapshots:any[],history:any[]){
  const index=new Map<string,Row>();
  const providers=new Map<string,Set<string>>();
  function get(game:Fixture){
    const key=identity(game)?.exposure??fixtureKey(game);
    if(!index.has(key))index.set(key,{game,snaps:[],events:[],obs:[],clash:false});
    return index.get(key)!;
  }
  const note=(item:Observation)=>{
    const row=get(item.game);
    row.obs.push(item);
    if(item.id){
      const key=[item.game.sport,item.source,item.id].join("|");
      const records=providers.get(key)??new Set<string>();
      records.add(identity(item.game)?.ordered??fixtureKey(item.game));
      providers.set(key,records);
    }
    return row;
  };
  for(const {event,...game} of schedule)note({game,source:"odds",id:event});
  for(const s of snapshots){
    const game=asGame(s),row=note({game,source:"odds",id:s.event_id});
    if(!row.snaps.length)row.game=game;
    row.snaps.push(s);
  }
  for(const r of history){
    const {game,data}=r.evidence,row=get(game);
    row.events.push(r);
    if(r.kind==="split")note({game,source:"split",id:data.event});
    if(r.kind==="quality-watch"){
      if(data.providerId)note({game,source:"board",id:data.providerId});
      else note({game,source:"decision"});
    }
    if(r.kind==="board"){
      const ids=Array.from(new Set<string>(data.cards.map((c:any)=>c.providerId).filter(Boolean)));
      for(const id of ids)note({game,source:"board",id});
      if(!ids.length)note({game,source:"decision"});
    }
    if(r.kind==="decision"){
      note({game,source:data.event?"odds":"decision",id:data.event});
      if(data.cutoff)note({game:{...game,start:data.cutoff},source:"decision"});
      const prior=data.signals?.official;
      if(prior?.id&&prior.start)note({game:{...game,start:prior.start},source:"espn",id:prior.id,venue:prior.venue,neutral:prior.neutral});
    }
  }
  const entries=Array.from(index.values());
  for(const row of entries){
    const g=row.game;
    row.clash=row.obs.some(p=>p.id&&(providers.get([g.sport,p.source,p.id].join("|"))?.size??0)>1);
    if(!qualityLeague(g.sport)){
      const siblings=entries.filter(r=>fixtureKey(r.game).split("|").slice(0,3).join("|")===fixtureKey(g).split("|").slice(0,3).join("|")&&etDay(Date.parse(r.game.start))===etDay(Date.parse(g.start)));
      row.clash||=siblings.length>1||new Set(row.obs.filter(o=>o.source==="odds"&&o.id).map(o=>o.id)).size>1;
    }
  }
  return entries;
}
export function windowAt(start:number,now:number,capture?:number,bookStart?:number){
  const until=(start-now)/minute;
  if(until<=0||until>245)return null;
  const before=capture==null?Infinity:(start-capture)/minute;
  const recent=capture!=null&&capture<=now&&now-capture<=10*minute;
  // A genuine scheduled close may be closer than 5 minutes to the
  // earlier verified start. Never extend that start or recycle a stale pull.
  const scheduled=bookStart!=null&&capture!=null?(bookStart-capture)/minute:NaN;
  if(recent&&(before>=5&&before<=10||before>0&&before<5&&scheduled>=5&&scheduled<=10))return "close";
  if(until<4)return "cutoff";
  if(recent&&before>=30&&before<=245)return "early";
  if(until>=25&&until<30)return "early-missed";
  return null;
}
// One row per scheduled fixture per window. A missing closing quote is an
// explicit pass, never a replay of an hours-old price.
export async function runWindows(q:MLQuery,now:number,read:(g:Fixture)=>Promise<Inputs>,schedule=trialSchedule(now)){
  // Include recent earlier starts, even after they pass. A later provider
  // listing must never re-open a game, including across a worker restart.
  const bounds=[iso(now),iso(now+245*minute)];
  const [snaps,events]=await Promise.all([
    q(`SELECT * FROM odds_api_snapshots WHERE sport IN ('nba','nfl','nhl')
      AND commence_time BETWEEN $1::timestamptz-interval '24 hours' AND $2::timestamptz+interval '24 hours'
      AND captured_at<=$1 ORDER BY captured_at DESC,id`,bounds),
    q(`SELECT * FROM ml_trial_events WHERE sport IN ('nba','nfl','nhl') AND kind IN ('board','split','decision','quality-watch')
      AND kickoff BETWEEN $1::timestamptz-interval '24 hours' AND $2::timestamptz+interval '24 hours'
      AND observed<=$1 AND stored<=$1 ORDER BY observed DESC,id`,bounds)
  ]);
  const entries=windowGroups(schedule,snaps.rows,events.rows);
  await Promise.all(entries.map(async({game,snaps,events,obs,clash})=>{
    const check=qualityLeague(game.sport);
    const start=Date.parse(game.start),snap=snaps[0],capture=snap?stamp(snap.captured_at):undefined;
    const preliminary=check?reconcile(obs).cutoff:start;
    const bookStart=check&&snap?.is_close?start:undefined;
    if(!windowAt(preliminary,now,capture,bookStart))return;
    const previous=events.filter(e=>e.kind==="decision");
    const probe=windowAt(preliminary,now,capture,bookStart)!;
    if(previous.some(e=>e.evidence.data.window===(probe.startsWith("early")?"early":"late")))return;
    const board=events.find(e=>e.kind==="board"),s=events.find(e=>e.kind==="split");
    const split=s?{...s.evidence.data,received:iso(stamp(s.observed))}:null;
    const signals=check||probe==="early"||probe==="close"?await read(game).catch(()=>null):null;
    const official=signals?.official;
    if(check&&official)obs.push({game:{...game,start:official.start},source:"espn",id:official.id,venue:official.venue,neutral:official.neutral});
    const match=check?reconcile(Array.from(new Map(obs.map(o=>[JSON.stringify(o),o])).values())):null;
    const cutoff=match?.cutoff??start;
    const slot=windowAt(cutoff,now,capture,bookStart);
    if(!slot)return;
    const token=slot.startsWith("early")?"early":"late";
    if(previous.some(e=>e.evidence.data.window===token))return;
    const at=Date.now();
    if(at>=cutoff)return;
    const live=slot==="early"||slot==="close";
    const cards=new Map<string,any>();
    for(const e of events.filter(e=>e.kind==="board"))for(const c of e.evidence.data.cards)if(!cards.has(c.id))cards.set(c.id,c);
    const originals=Array.from(cards.values());
    const opposing=new Set(originals.filter(c=>c.state==="recommended").map(c=>c.side)).size>1;
    const watched=events.filter(e=>e.kind==="quality-watch");
    const newest=new Set<string>();
    const recent=watched.filter(e=>{
      if(newest.has(e.fixture)||stamp(e.observed)<at-10*minute)return false;
      newest.add(e.fixture);
      return !e.evidence.data.removed;
    });
    const primary=recent.find(e=>e.evidence.data.providerId)??recent[0];
    const seed=game.sport==="nba"?watched.slice().reverse().find(e=>initialTotal(e.evidence.data,cutoff)):null;
    // The independent PropLine audit can itself verify a specific NBA time
    // offset, but cannot override a collision, reversed side or venue change.
    const hardConflict=clash||opposing||recent.some(e=>e.evidence.data.conflict)||!!board?.evidence.data.conflict||
      !!(match?.issue&&match.issue!=="No verified event for time change");
    const conflict=hardConflict||!!match?.issue||
      !!(match&&match.starts.length>1&&(!official?.venue||!official.id||official.neutral!==false));
    const books=live?quotes(game,snap.bookmakers,capture!,at):[];
    const result=compare(game,books,signals,split,conflict,at);
    const prev=previous[0],prior=prev?.evidence.data;
    const movement=(key:"market"|"sharp")=>prior?.[key]!=null&&result[key]!=null?
      result[key]!-(prior.side===result.side?prior[key]:1-prior[key]):null;
    await append(q,game,"decision",token,at,{...result,window:token,slot,
      boardId:board?.id??null,originals,splitId:s?.id??null,prior:prev?.id??null,conflict,hardConflict,
      watch:primary?.id??null,otherWatches:recent.filter(e=>e!==primary).map(e=>e.id),firstWatch:seed?.id??null,
      cutoff:iso(cutoff),identity:match,aliases:Array.from(new Set(events.map(r=>r.fixture))),
      event:snap?.event_id??null,snapshot:live?String(snap.id):null,source:"The Odds API",captured:live?iso(capture!):null,
      marketMove:movement("market"),sharpMove:movement("sharp")},cutoff,check?identity(game)?.exposure:undefined);
  }));
}
export async function gradeTrials(q:MLQuery,now:number,lookup=finalGame,hockey=gradeHockey){
  const pending=await q(`SELECT DISTINCT ON (e.fixture) e.fixture,e.evidence,e.kickoff,
    (SELECT min((v.evidence#>>'{data,cutoff}')::timestamptz) FROM ml_trial_events v
      WHERE v.fixture=e.fixture AND v.kind='decision') earliest,
    (SELECT array_agg(DISTINCT v.evidence#>>'{data,signals,official,id}') FROM ml_trial_events v
      WHERE v.fixture=e.fixture AND v.kind='decision' AND v.evidence#>>'{data,signals,official,id}' IS NOT NULL) espn_ids,
    CASE WHEN e.sport='nhl' THEN (SELECT array_agg(DISTINCT v.evidence#>>'{data,signals,hockey,id}')
      FROM ml_trial_events v WHERE v.fixture=e.fixture AND v.kind='decision'
      AND v.evidence#>>'{data,signals,hockey,id}' IS NOT NULL) END hockey_ids FROM ml_trial_events e
    LEFT JOIN ml_trial_results r ON e.fixture=r.fixture
    WHERE r.fixture IS NULL AND e.kind IN ('decision','board') AND e.sport IN ('nba','nfl','nhl')
    AND e.kickoff<=$1 AND e.kickoff>$2 ORDER BY e.fixture,e.observed`,[iso(now-90*minute),iso(now-30*1440*minute)]);
  for(const row of pending.rows){
    const g:Fixture=row.evidence.game;
    const result=g.sport==="nhl"?(row.hockey_ids?.length===1?await hockey(g,Number(row.hockey_ids[0])):null):
      await lookup(g.sport.toUpperCase(),g.start,g.away,g.home,true,false);
    if(!result||row.espn_ids?.length&&!(row.espn_ids.length===1&&row.espn_ids[0]===String(result.id)))continue;
    const cutoff=Math.min(Date.parse(g.start),row.earliest?stamp(row.earliest):Infinity);
    const candidates=await q(`SELECT * FROM odds_api_snapshots WHERE sport=$1 AND commence_time=$2
      AND is_close AND captured_at<commence_time ORDER BY captured_at DESC`,[g.sport,g.start]);
    const same=candidates.rows.filter(s=>fixtureKey(asGame(s))===row.fixture&&stamp(s.captured_at)<cutoff);
    const close=new Set(same.map(c=>c.event_id)).size===1?same[0]:null;
    const t=close?stamp(close.captured_at):null;
    const refs=close?quotes(g,close.bookmakers,t!,t!).filter(b=>["pinnacle","circasports"].includes(b.book)):[];
    await q(`INSERT INTO ml_trial_results(fixture,provider_id,away,home,close_home,close_at)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[row.fixture,result.id,result.away,result.home,
      refs.length===2?median(refs.map(b=>b.fair)):null,refs.length===2?iso(t!):null]);
  }
}
export function comparisonJob(read:(g:Fixture)=>Promise<Inputs>){
  let lastGrade=0,ready=false;
  return async(q:MLQuery,now:number)=>{
    if(!ready){await q(resultDDL);ready=true;}
    await runWindows(q,now,read);
    if(now-lastGrade>=15*minute){lastGrade=now;await gradeTrials(q,now);}
  };
}
