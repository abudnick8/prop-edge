import { append, fixtureKey, iso, minute, type Fixture, type MLQuery } from "./ml-evidence";
import { compare, median, quotes, type Inputs } from "./ml-model";
import { etDay, trialSchedule } from "./odds-snapshots";
import { finalGame } from "./final-settlement";
import {gradeHockey} from "./ml-inputs";

export const resultDDL=`CREATE TABLE IF NOT EXISTS ml_trial_results(
  fixture text PRIMARY KEY, provider_id text NOT NULL, away int NOT NULL, home int NOT NULL,
  close_home double precision, close_at timestamptz, graded_at timestamptz NOT NULL DEFAULT clock_timestamp())`;
const asGame=(s:any):Fixture=>({sport:s.sport,away:s.away_team,home:s.home_team,start:iso(+new Date(s.commence_time))});
const stamp=(v:any)=>new Date(v).getTime();
type Row={game:Fixture;snaps:any[];events:any[];identities:Set<string>};
export function windowAt(start:number,now:number,capture?:number){
  const until=(start-now)/minute;
  if(until<=0||until>245)return null;
  const before=capture==null?Infinity:(start-capture)/minute;
  const recent=capture!=null&&capture<=now&&now-capture<=10*minute;
  if(recent&&before>=5&&before<=10)return "close";
  if(until<4)return "cutoff";
  if(recent&&before>=30&&before<=245)return "early";
  if(until>=25&&until<30)return "early-missed";
  return null;
}
// One row per scheduled fixture per window. A missing closing quote is an
// explicit pass, never a replay of an hours-old price.
export async function runWindows(q:MLQuery,now:number,read:(g:Fixture)=>Promise<Inputs>,schedule=trialSchedule(now)){
  const [snaps,events]=await Promise.all([
    q(`SELECT * FROM odds_api_snapshots WHERE sport IN ('nba','nfl','nhl') AND commence_time>$1
      AND commence_time<=$2 AND captured_at<=$1 ORDER BY captured_at DESC`,[iso(now),iso(now+245*minute)]),
    q(`SELECT * FROM ml_trial_events WHERE sport IN ('nba','nfl','nhl') AND kickoff>$1
      AND kickoff<=$2 AND observed<=$1 ORDER BY observed DESC`,[iso(now),iso(now+245*minute)])
  ]);
  const index=new Map<string,Row>();
  function get(game:Fixture){
    const key=fixtureKey(game);
    if(!index.has(key))index.set(key,{game,snaps:[],events:[],identities:new Set()});
    return index.get(key)!;
  }
  for(const s of schedule)if(Date.parse(s.start)-now<=245*minute)get(s).identities.add(s.event);
  for(const s of snaps.rows){const row=get(asGame(s));row.snaps.push(s);row.identities.add(s.event_id);}
  for(const r of events.rows)get(r.evidence.game).events.push(r);
  const entries=Array.from(index.values());
  const sameDay=(g:Fixture)=>fixtureKey(g).split("|").slice(0,3).join("|")+etDay(Date.parse(g.start));
  await Promise.all(entries.map(async({game,snaps,events,identities})=>{
    const start=Date.parse(game.start),snap=snaps[0],capture=snap?stamp(snap.captured_at):undefined;
    const slot=windowAt(start,now,capture);
    if(!slot)return;
    const token=slot.startsWith("early")?"early":"late";
    const previous=events.filter(e=>e.kind==="decision");
    if(previous.some(e=>e.evidence.data.window===token))return;
    const board=events.find(e=>e.kind==="board"),s=events.find(e=>e.kind==="split");
    const split=s?{...s.evidence.data,received:iso(stamp(s.observed))}:null;
    const conflict=!!board?.evidence.data.conflict||identities.size>1||entries.filter(e=>sameDay(e.game)===sameDay(game)).length>1;
    const live=slot==="early"||slot==="close";
    const signals=live?await read(game).catch(()=>null):null;
    const at=Date.now();
    if(at>=start)return;
    const books=live?quotes(game,snap.bookmakers,capture!,at):[];
    const result=compare(game,books,signals,split,conflict,at);
    const prev=previous[0],prior=prev?.evidence.data;
    const movement=(key:"market"|"sharp")=>prior?.[key]!=null&&result[key]!=null?
      result[key]!-(prior.side===result.side?prior[key]:1-prior[key]):null;
    await append(q,game,"decision",token,at,{...result,window:token,slot,
      boardId:board?.id??null,originals:board?.evidence.data.cards??[],splitId:s?.id??null,prior:prev?.id??null,
      event:snap?.event_id??null,snapshot:live?String(snap.id):null,source:"The Odds API",captured:live?iso(capture!):null,
      marketMove:movement("market"),sharpMove:movement("sharp")});
  }));
}
export async function gradeTrials(q:MLQuery,now:number,lookup=finalGame,hockey=gradeHockey){
  const pending=await q(`SELECT DISTINCT ON (e.fixture) e.fixture,e.evidence,e.kickoff,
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
    if(!result)continue;
    const candidates=await q(`SELECT * FROM odds_api_snapshots WHERE sport=$1 AND commence_time=$2
      AND is_close AND captured_at<commence_time ORDER BY captured_at DESC`,[g.sport,g.start]);
    const same=candidates.rows.filter(s=>fixtureKey(asGame(s))===row.fixture);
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
