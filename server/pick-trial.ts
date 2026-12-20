import type {Express} from "express";
import type {BestBet} from "../shared/best-bets-board";
import {db} from "./db";
import {requireOwner} from "./middleware";
import {append,enabled,fixtureKey,type Fixture,type MLQuery} from "./ml-evidence";
import {load} from "./ml-inputs";
import {iso,minute,validPrice} from "./ml-pricing";
import {propActual} from "./final-settlement";
import {originalPick,type EvidenceStore} from "./pick-evidence";
import {allocate,central,identity,qualityLeague,ticketGame} from "./pick-identity";
import {nbaInputs} from "./pick-nba";
import type {FootballFeeds} from "./pick-nfl";
import {protocol} from "./pick-price";
import {replay,type Sample} from "./pick-replay";
import {forward,freezeStudy,playerToken,type DecisionRow,type Frame,type ResultRow,type SplitPoint,type Watch} from "./pick-study";

// Separate from best_bet_originals and the public log. Never save a paper
// qualifier as an issued ticket, a bet, or a sale. No results in event rows.
export const gradesDDL=`CREATE TABLE IF NOT EXISTS pick_quality_finals(
  frame_id text PRIMARY KEY REFERENCES ml_trial_events(id), result jsonb NOT NULL,
  graded_at timestamptz NOT NULL DEFAULT clock_timestamp())`;
const day=1440*minute;
// The permanent pick record and a repeated market history are different
// uses. Do not start an additional split archive without existing permission.
const splitCapture=()=>process.env.AN_PREGAME_CAPTURE_AUTHORIZED==="true";
const observed=(n:any)=>Number.isFinite(n)&&n>=0&&n<=100;
function point(t:any,at:number):SplitPoint|null{
  if(!Number.isFinite(t?.current)||![t.overPublic,t.underPublic,t.overMoney,t.underMoney].every(observed)||
    Math.abs(t.overPublic+t.underPublic-100)>1||Math.abs(t.overMoney+t.underMoney-100)>1)return null;
  return {line:t.current,over:t.overPublic,under:t.underPublic,overMoney:t.overMoney,underMoney:t.underMoney,
    providerAt:typeof t.updatedAt==="string"&&Date.parse(t.updatedAt)<=at?t.updatedAt:null,
    captured:iso(at),source:"Action Network"};
}
export function observations(raw:BestBet[],data:Record<string,any>,at:number,keepSplits=splitCapture()){
  const groups=new Map<string,{game:Fixture;data:Watch}>();
  function group(game:Fixture){
    const key=fixtureKey(game);
    if(!groups.has(key))groups.set(key,{game,data:{cards:[],conflict:false,providerId:null,total:null,observed:iso(at)}});
    return groups.get(key)!.data;
  }
  for(const g of (Array.isArray(data.lm)?data.lm:data.lm?.games??[])){
    const sport=String(g.sport).toLowerCase();
    if(!qualityLeague(sport)||g.finalScore||!g.id||!(at<Date.parse(g.gameTime))||
      !["scheduled","pregame","pre","not_started"].includes(String(g.status).toLowerCase()))continue;
    const game={sport,away:g.awayTeam,home:g.homeTeam,start:g.gameTime};
    if(!identity(game))continue;
    const a=group(game);
    if(a.providerId&&a.providerId!==String(g.id))a.conflict=true;
    a.providerId=String(g.id);
    if(keepSplits&&sport==="nba")a.total=point(g.total,at);
  }
  for(const b of raw){
    if(!qualityLeague(b.sport.toLowerCase()))continue;
    if(b.grade?.kind==="prop"&&data.props?.cachedAt!=null){
      const age=at-Date.parse(data.props.cachedAt);
      if(!(age>=0&&age<=20*minute))continue;
    }
    const x=originalPick(b,data,at);
    if(!x)continue;
    const r={...x,homeAway:b.grade?.homeAway,
      ...(!keepSplits?{ticketSplit:null,splitSource:null,spreadContext:null}:{})};
    const t=ticketGame(r);
    if(!t?.fixed)continue;
    const groupData=group(t.game);
    const p=b.edge?.model;
    groupData.cards.push({...r,price:x.priceAmerican,book:x.priceSource,risk:validPrice(x.priceAmerican)?1:0,
      at:x.capturedAt,p:p!=null&&0<p&&p<100?p/100:null,grade:"pending"});
  }
  const risk=allocate(Array.from(groups.values()).flatMap(x=>x.data.cards));
  for(const {data:a} of Array.from(groups.values())){
    a.conflict||=a.cards.some(x=>/Opposing|Ambiguous/.test(risk.get(x.id)?.reason??""));
    a.cards.sort((x,y)=>x.id.localeCompare(y.id));
  }
  return Array.from(groups.values());
}

// Repeated polls are not additional observations for the performance sample.
// Preserve A -> B -> A, and retain recent total-split checks near tipoff.
export function watchBoard(q:MLQuery){
  const saved=new Map<string,{signature:string;at:number;game:Fixture;removed?:boolean}>();
  let primed=false;
  return async(raw:BestBet[],data:Record<string,any>,at:number)=>{
    // A process restart must not bring back a price that already left the
    // feed. Only clear stale groups after a successful complete board refresh.
    if(!primed){
      const {rows}=await q(`SELECT DISTINCT ON(fixture) fixture,observed,evidence FROM ml_trial_events
        WHERE kind='quality-watch' AND kickoff>$1 AND observed BETWEEN $1::timestamptz-interval '10 minutes' AND $1
        ORDER BY fixture,observed DESC,id`,[iso(at)]);
      for(const r of rows)if(!saved.has(r.fixture))saved.set(r.fixture,{at:+new Date(r.observed),
        game:r.evidence.game,signature:"",removed:r.evidence.data.removed});
      primed=true;
    }
    const current=observations(raw,data,at);
    const live=new Set(current.map(x=>fixtureKey(x.game)));
    for(const [k,x] of Array.from(saved)){
      if(Date.parse(x.game.start)<=at||at-x.at>8*day){saved.delete(k);continue;}
      if(!live.has(k)&&!x.removed&&at>x.at)current.push({game:x.game,
        data:{cards:[],conflict:false,providerId:null,total:null,removed:true,observed:iso(at)}});
    }
    for(const {game,data:d} of current){
      const signature=JSON.stringify(d,(key,value)=>["at","capturedAt","captured","observed"].includes(key)?undefined:value);
      const key=fixtureKey(game),last=saved.get(key);
      if(last&&(at<=last.at||last.signature===signature&&(Date.parse(game.start)-at>245*minute||at-last.at<5*minute)))continue;
      if(await append(q,game,"quality-watch",String(at),at,d))saved.set(key,{at,signature,game,removed:d.removed});
    }
  };
}
type Feed=()=>Promise<FootballFeeds|null>;
// Use only snapshots already collected by the existing budgeted job.
// Unavailable feeds are explicit misses. Fetch no new odds or split markets.
export async function captureStudy(q:MLQuery,now:number,nfl:Feed,basket=nbaInputs){
  const {rows}=await q(`SELECT d.id,d.evidence,to_jsonb(s) snap,w.evidence->'data' watch,u.evidence->'data' seed,
    (SELECT jsonb_agg(o.evidence->'data') FROM ml_trial_events o
      WHERE o.id IN (SELECT jsonb_array_elements_text(d.evidence#>'{data,otherWatches}'))
        AND o.kind='quality-watch' AND o.sport=d.sport AND o.stored<=d.observed) others
    FROM ml_trial_events d
    LEFT JOIN odds_api_snapshots s ON s.id::text=d.evidence#>>'{data,snapshot}' AND s.sport=d.sport
      AND s.captured_at<=d.observed AND s.event_id=d.evidence#>>'{data,event}'
    LEFT JOIN ml_trial_events w ON w.id=d.evidence#>>'{data,watch}' AND w.kind='quality-watch' AND w.sport=d.sport AND w.stored<=d.observed
    LEFT JOIN ml_trial_events u ON u.id=d.evidence#>>'{data,firstWatch}' AND u.kind='quality-watch' AND u.sport=d.sport AND u.stored<=d.observed
    WHERE d.kind='decision' AND d.sport IN ('nfl','nba') AND d.observed>$1 AND d.observed<=$2
      AND d.kickoff>$2 AND d.evidence#>>'{data,cutoff}' IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM ml_trial_events e WHERE e.kind=$3 AND e.fixture=d.fixture AND e.evidence#>>'{data,decision}'=d.id)
    ORDER BY d.kickoff,d.id`,[iso(now-10*minute),iso(now),protocol]);
  let grid:Promise<FootballFeeds|null>|undefined;
  for(const r of rows as (DecisionRow&{others?:Watch[]})[]){
    const {game:g,data:d}=r.evidence;
    const key=identity(g),cut=Date.parse(d.cutoff);
    if(!key||!(Date.now()<cut))continue;
    if(g.sport==="nfl")grid??=nfl().catch(()=>null);
    const lineups=g.sport==="nba"?await basket(g,d.signals).catch(()=>null):null;
    // Allow time for confirmed starters. The close is still a single frozen
    // test, never select a sample based on whether the model liked the odds.
    if(g.sport==="nba"&&!lineups&&d.window==="late"&&cut-Date.now()>5*minute&&Date.now()-Date.parse(d.at)<6*minute)continue;
    const feeds=g.sport==="nfl"?await grid??null:null;
    const at=Date.now();
    const watches=[r.watch,...r.others??[]].filter((w):w is Watch=>!!w&&!w.removed&&!!w.observed&&
      Date.parse(w.observed)<=Date.parse(d.at)&&at-Date.parse(w.observed)<=10*minute);
    const primary=watches.find(x=>x.providerId)??watches[0];
    const cards=watches.flatMap(x=>x.cards);
    r.watch=primary?{...primary,conflict:watches.some(w=>w.conflict),cards:cards.filter((x,i)=>cards.findIndex(y=>y.id===x.id)===i)}:null;
    const f=freezeStudy(r,lineups,feeds,at);
    if(!f)continue;
    await append(q,g,protocol,d.window,Date.parse(f.at),f,cut,key.exposure);
  }
}
export async function gradeStudy(q:MLQuery,now:number,read=load){
  // Wait for the independent ESPN final in the existing results table. For
  // props require the exact player ID and that same final ESPN box score.
  const {rows}=await q(`SELECT e.id,e.evidence->'data' frame,r.away,r.home,r.provider_id
    FROM ml_trial_events e JOIN ml_trial_results r USING(fixture)
    LEFT JOIN pick_quality_finals f ON e.id=f.frame_id
    WHERE e.kind=$1 AND f.frame_id IS NULL AND e.kickoff BETWEEN $2 AND $3
      AND e.evidence#>>'{data,official}'=r.provider_id AND r.graded_at<=$3`,[protocol,iso(now-30*day),iso(now)]);
  for(const x of rows){
    const f:Frame=x.frame;
    const props:Record<string,number>={};
    if(f.game.sport==="nfl"&&(f.watch.some(c=>c.athlete)||f.rows.some(r=>r.decision.player))){
      const url="https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/summary?event="+x.provider_id;
      const box=await read(url,15);
      const c=box?.header?.competitions?.[0];
      if(!c||String(c.id)!==f.official||c.status?.type?.completed!==true||c.status.type.state!=="post"||
         !/^STATUS_FINAL(?:_|$)/.test(c.status.type.name)||
         !box?.boxscore?.players?.length)continue;
      for(const row of f.rows){
        const {player,market}=row.decision;
        if(!row.team||!player||!row.playerId)continue;
        const p={team:row.team,market,playerName:player,verifiedId:row.playerId};
        const v=propActual(box,p);
        if(v!=null)props[playerToken(row.team,player,market)]=v;
      }
    }
    await q(`INSERT INTO pick_quality_finals(frame_id,result) VALUES($1,$2::jsonb) ON CONFLICT DO NOTHING`,
      [x.id,JSON.stringify({event:x.provider_id,home:x.home,away:x.away,props})]);
  }
}
export function qualityJob(nfl:Feed){
  let ready=false,busy=false,last=0;
  return async(q:MLQuery,now:number)=>{
    if(busy)return;
    busy=true;
    try{
      if(!ready){await q(gradesDDL);ready=true;}
      await captureStudy(q,now,nfl);
      if(now-last>=15*minute){await gradeStudy(q,now);last=now;}
    }finally{busy=false;}
  };
}

export async function report(q:MLQuery,store:Pick<EvidenceStore,"range">,log:any[],sport:string,now:number){
  const from=central(now-89*day),through=central(now);
  const [originals,{rows}]=await Promise.all([store.range(from,through),
    q(`SELECT e.evidence->'data' frame,r.result,to_jsonb(s) AS close
      FROM ml_trial_events e LEFT JOIN pick_quality_finals r ON r.frame_id=e.id
      LEFT JOIN LATERAL(SELECT * FROM odds_api_snapshots os WHERE os.sport=e.sport AND os.is_close
        AND os.event_id=e.evidence#>>'{data,event}' AND os.commence_time=e.kickoff AND os.captured_at>e.observed
        AND os.captured_at<(e.evidence#>>'{data,cutoff}')::timestamptz ORDER BY os.captured_at DESC LIMIT 1)s ON true
      WHERE e.kind=$1 AND e.sport=$2 AND e.kickoff>=$3::date AT TIME ZONE 'America/Chicago'
        AND e.stored<(e.evidence#>>'{data,cutoff}')::timestamptz AND e.observed<=clock_timestamp()
      ORDER BY e.kickoff,e.observed`,[protocol,sport,from])]);
  return {sport,from,through,asOf:iso(now),splitCapture:splitCapture(),history:replay({originals,log},sport,from,through),
    study:forward(rows as ResultRow[],now)};
}
export type QualityReport=Awaited<ReturnType<typeof report>>;
export function registerQuality(app:Express,store:Pick<EvidenceStore,"range">,log:()=>Promise<any[]>,q:MLQuery=db.query,available=enabled){
  app.get("/api/owner/moneyline/pick-quality",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const sport=String(req.query.sport??"");
    if(!qualityLeague(sport)){res.status(400).json({error:"Choose NFL or NBA"});return;}
    if(!available()){res.status(503).json({error:"Private research is disabled"});return;}
    try{res.json(await report(q,store,await log(),sport,Date.now()));}
    catch{res.status(503).json({error:"Private comparison unavailable"});}
  });
}
