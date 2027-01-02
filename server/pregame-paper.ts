import type {Express} from "express";
import {createHash} from "node:crypto";
import {db} from "./db";
import {espnScoreboard,matchFinal} from "./final-settlement";
import {etDay,snapshotDDL,type SnapSport,type ApiEvent} from "./odds-snapshots";
import {runTape,tapeDDL,tapeGames,type Query} from "./price-tape";
import {onHuntPlans,setupHunt,registerHunt} from "./strategy-hunt";
import {lateMove,moneyline,notRunning,paperGrade,paperStats,restedTeam,tests,
  type Entry,type Rule,type PaperReport} from "../shared/pregame-paper";

const version=1;
const enabled=()=>process.env.PREGAME_PAPER_ENABLED!=="false";
const iso=(t:string|Date)=>new Date(t).toISOString();
export const paperId=(rule:string,sport:string,event:string,v=version)=>
  "pp_"+createHash("sha256").update(JSON.stringify([rule,v,sport,event])).digest("hex");
export const pregameDDL=[
  tapeDDL,
  `CREATE TABLE IF NOT EXISTS pregame_paper (
    id text PRIMARY KEY,rule text NOT NULL,version int NOT NULL,sport text NOT NULL,event_id text NOT NULL,
    away text NOT NULL,home text NOT NULL,start_at timestamptz NOT NULL,side text NOT NULL CHECK(side IN ('home','away')),
    line float8,price int NOT NULL,books int NOT NULL,entry_captured_at timestamptz NOT NULL,checkpoint text NOT NULL,
    inputs jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(rule,version,sport,event_id),CHECK(entry_captured_at<=created_at AND created_at<start_at))`,
  `CREATE TABLE IF NOT EXISTS pregame_paper_grades (
    id text PRIMARY KEY REFERENCES pregame_paper(id),outcome text NOT NULL CHECK(outcome IN ('WIN','LOSS','PUSH','VOID')),
    units float8 NOT NULL,final_score jsonb,close_line float8,close_price int,clv float8,
    graded_at timestamptz NOT NULL DEFAULT clock_timestamp())`,
  `DO $$ BEGIN
    IF to_regprocedure('pregame_no_change()') IS NULL THEN
      CREATE FUNCTION pregame_no_change() RETURNS trigger LANGUAGE plpgsql AS $body$
      BEGIN RAISE EXCEPTION 'Pre-game research is insert-only'; END $body$;
    END IF;
  END $$`,
  ...["price_tape","pregame_paper","pregame_paper_grades"].map(table=>`DO $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='${table}_immutable') THEN
      CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION pregame_no_change();
    END IF;
  END $$`)
];

export const key=(s:string)=>s.toLowerCase().replace(/^la /,"los angeles ").replace(/[^a-z0-9]/g,"");
const team=(e:any,side:string)=>e.competitions?.[0]?.competitors?.find((t:any)=>t.homeAway===side)?.team?.displayName;
const state=(e:any)=>e.competitions?.[0]?.status?.type??e.status?.type;
const cancelled=(e:any)=>/^STATUS_(POSTPONED|CANCELLED|CANCELED)$/.test(state(e)?.name);
export function playedYesterday(events:any[],day:string){
  if(!Array.isArray(events)||!events.length||events.length>=100)return null;
  const played=new Set<string>();
  for(const e of events){
    if(!Number.isFinite(Date.parse(e?.date)))return null;
    if(etDay(Date.parse(e.date))!==day||cancelled(e))continue;
    const st=state(e);
    if(!st?.completed||!/^STATUS_FINAL/.test(st.name)||!team(e,"away")||!team(e,"home"))return null;
    for(const side of ["away","home"])played.add(key(team(e,side)));
  }
  return played;
}
async function save(q:Query,r:any,entry:Entry,checkpoint:string){
  await q(`INSERT INTO pregame_paper
    (id,rule,version,sport,event_id,away,home,start_at,side,line,price,books,entry_captured_at,checkpoint,inputs)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9,$10,$11,$12,$13,$14,$15::jsonb
    WHERE $8::timestamptz>clock_timestamp() ON CONFLICT DO NOTHING`,
    [paperId(entry.rule,r.sport,r.event_id),entry.rule,version,r.sport,r.event_id,r.away_team,r.home_team,
      r.commence_time,entry.side,entry.line,entry.price,entry.books,r.captured_at,checkpoint,JSON.stringify(entry.inputs)]);
}
// Invoked only for this tick's newly claimed, successfully saved plans.
// No history scan on startup, refresh, or a missed checkpoint.
export async function capturePaper(q:Query,planKey:string,read=espnScoreboard){
  if(!enabled())return;
  if(planKey.startsWith("nfl:close:")){
    const {rows}=await q(`SELECT c.*,t.bookmakers AS previous,t.captured_at AS early_at
      FROM odds_api_snapshots c JOIN price_tape t USING(sport,event_id,home_team,away_team)
      WHERE c.plan_key=$1 AND c.sport='nfl' AND c.is_close AND t.checkpoint='t24'
        AND t.commence_time BETWEEN c.commence_time - interval '3 hours' AND c.commence_time + interval '3 hours'
        AND c.commence_time>clock_timestamp()`,[planKey]);
    for(const r of rows){
      const left=(t:string)=>(+new Date(r.commence_time)- +new Date(t))/60000;
      const entry=lateMove({...r,bookmakers:r.previous},r,left(r.early_at),left(r.captured_at));
      if(entry)await save(q,r,entry,"close");
    }
  }else if(planKey.startsWith("nba:tape:morning:")){
    const {rows}=await q(`SELECT * FROM price_tape WHERE sport='nba' AND plan_key=$1 AND checkpoint='morning'
      AND commence_time>clock_timestamp()`,[planKey]);
    if(!rows.length)return;
    const day=planKey.slice(-10),yesterday=new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
    const played=playedYesterday((await read("NBA",yesterday))?.events,yesterday);
    if(!played)return;
    for(const r of rows){
      if(etDay(+new Date(r.commence_time))!==day||etDay(+new Date(r.captured_at))!==day)continue;
      const entry=restedTeam(r,played.has(key(r.home_team)),played.has(key(r.away_team)));
      if(entry)await save(q,r,entry,"morning");
    }
  }
}

async function huntReference(q:Query,r:any){
  const cols="sport,event_id,home_team,away_team,commence_time,captured_at,bookmakers";
  const {rows}=await q(`SELECT * FROM (
      SELECT ${cols},'tape t1' AS source FROM price_tape WHERE checkpoint='t1'
      UNION ALL SELECT ${cols},'snapshot' FROM odds_api_snapshots
    ) h WHERE sport=$1 AND event_id=$2 AND home_team=$3 AND away_team=$4
    AND commence_time BETWEEN $5::timestamptz-interval '3 hours' AND $5::timestamptz+interval '3 hours'
    AND captured_at>$6 AND captured_at>=$5::timestamptz-interval '90 minutes' AND captured_at<$5
    ORDER BY captured_at DESC`,[r.sport,r.event_id,r.home,r.away,r.start_at,r.entry_captured_at]);
  for(const x of rows){
    const ml=moneyline(x);
    if(ml.homePct==null)continue;
    const minutes=Math.round((+new Date(r.start_at)- +new Date(x.captured_at))/60000);
    const when=minutes>=55&&minutes<=70?"about 1 hour":minutes+" minutes";
    return {ml,clvSource:x.source,clvAt:iso(x.captured_at),clvNote:"CLV to the last reading, "+when+" out"};
  }
}
export async function gradePaper(q:Query,read=espnScoreboard,hunt=false){
  if(!hunt&&!enabled())return;
  const {rows}=await q(`SELECT p.*,c.bookmakers,c.captured_at AS close_at FROM pregame_paper p
    LEFT JOIN LATERAL (SELECT bookmakers,captured_at FROM odds_api_snapshots s
      WHERE s.sport=p.sport AND s.event_id=p.event_id AND s.is_close
      AND s.commence_time BETWEEN p.start_at - interval '3 hours' AND p.start_at + interval '3 hours'
      AND s.home_team=p.home AND s.away_team=p.away AND (s.captured_at>p.entry_captured_at OR ($1 AND s.captured_at=p.entry_captured_at))
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(s.bookmakers) b,jsonb_array_elements(b->'markets') m WHERE m->>'key'='h2h')
      ORDER BY captured_at DESC LIMIT 1) c ON p.line IS NULL
    WHERE p.start_at<=clock_timestamp() AND COALESCE(p.inputs->>'hunt'='true',false)=$1
    AND NOT EXISTS(SELECT 1 FROM pregame_paper_grades g WHERE g.id=p.id)`,[hunt]);
  for(const r of rows){
    const start=iso(r.start_at),day=etDay(Date.parse(start));
    const events=(await read(r.sport.toUpperCase(),day))?.events;
    if(!Array.isArray(events))continue;
    const matches=events.filter(e=>team(e,"away")&&team(e,"home")&&key(team(e,"away"))===key(r.away)&&
      key(team(e,"home"))===key(r.home)&&etDay(Date.parse(e.date))===day);
    const candidates=hunt&&matches.length>1?matches.filter(e=>Math.abs(Date.parse(e.date)-Date.parse(start))<=900000):matches;
    if(candidates.length!==1)continue;
    const score=cancelled(candidates[0])?"void":matchFinal(candidates,start,r.away,r.home,true,true);
    if(!score||score!=="void"&&(![score.home,score.away].every(s=>Number.isInteger(s)&&s>=0)||
      r.sport!=="nfl"&&score.home===score.away))continue;
    const grade=hunt&&r.line==null&&score!=="void"&&score.home===score.away?{outcome:"PUSH",units:0}:
      paperGrade(r.line==null?r:{...r,rule:"NFL_LATE_MOVE"},score);
    const close=r.bookmakers?moneyline({...r,away_team:r.away,home_team:r.home}):null;
    const fallback=hunt&&r.line==null&&score!=="void"&&close?.homePct==null&&Number.isFinite(r.inputs.entryPct)
      ?await huntReference(q,r):undefined;
    const ml=fallback?.ml??close;
    const pct=ml?.homePct==null?null:r.side==="home"?ml.homePct:100-ml.homePct;
    const clv=score!=="void"&&pct!=null&&Number.isFinite(r.inputs.entryPct)?pct-r.inputs.entryPct:null;
    const final=score==="void"?null:!hunt||clv==null?score:{...score,clvSource:fallback?.clvSource??"close",
      clvAt:fallback?.clvAt??iso(r.close_at),clvNote:fallback?.clvNote??"CLV to the close"};
    await q(`INSERT INTO pregame_paper_grades(id,outcome,units,final_score,close_line,close_price,clv)
      VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [r.id,grade.outcome,grade.units,final?JSON.stringify(final):null,r.line,
        r.line!=null&&r.checkpoint==="close"?r.price:r.side==="home"?ml?.home:ml?.away,clv]);
  }
}

export async function paperReport(q:Query){
  const {rows}=await q(`SELECT p.id,p.rule,p.away,p.home,p.start_at,p.side,p.line,p.price,p.books,p.entry_captured_at,
    p.checkpoint,g.outcome,g.units,g.clv FROM pregame_paper p LEFT JOIN pregame_paper_grades g USING(id)
    WHERE p.version=$1 AND p.rule IN ('NBA_VS_B2B','NFL_LATE_MOVE') ORDER BY p.entry_captured_at DESC,p.id`,[version]);
  const rules:PaperReport[]=(Object.keys(tests) as Rule[]).map(rule=>{
    const list=rows.filter(r=>r.rule===rule);
    return {rule,...tests[rule],...paperStats(list.filter(r=>r.outcome)),clvNote:rule==="NFL_LATE_MOVE"?"Logged at the close":null,
      entries:list.slice(0,50).map(r=>({id:r.id,away:r.away,home:r.home,start:iso(r.start_at),side:r.side,line:r.line,
        price:r.price,books:r.books,capturedAt:iso(r.entry_captured_at),checkpoint:r.checkpoint,
        tier:"Tracking",stake:0,result:r.outcome,clv:r.clv}))};
  });
  return {rules,notRunning};
}

let ready=false;
export async function afterSnapshots(q:Query,now:number,taken:Set<string>,cache:Map<SnapSport,{ts:number;events:ApiEvent[]}>,plans:string[],huntPlans:string[]=[]){
  if(!ready)return;
  const schedule=Object.fromEntries(Array.from(cache).filter(([,x])=>now-x.ts<3600000).map(([s,x])=>[s,x.events]));
  const tape=await runTape(q,schedule,now,taken).catch(()=>{console.warn("[pregame] tape unavailable")});
  if(tape?.checkpoint==="morning")plans.push(tape.planKey);
  for(const plan of plans)await capturePaper(q,plan).catch(()=>console.warn("[pregame] entry unavailable"));
  if(tape)huntPlans.push(tape.planKey);
  if(huntPlans.length)await onHuntPlans(q,huntPlans).catch(()=>console.warn("[hunt] capture unavailable"));
}
export function setupPregame(ensureSnapshots:boolean){
  const q=db.query;
  void (async()=>{
    if(ensureSnapshots)for(const sql of snapshotDDL)await q(sql);
    for(const sql of pregameDDL)await q(sql);
    ready=true;
    void setupHunt(q).catch(()=>console.warn("[hunt] setup unavailable"));
    if(enabled()){
      const grade=()=>gradePaper(q).catch(()=>console.warn("[pregame] grading delayed"));
      setTimeout(grade,60000).unref();
      setInterval(grade,15*60000).unref();
    }
  })().catch(()=>console.warn("[pregame] setup unavailable"));
}
export function registerPregame(app:Express){
  const q=db.query;
  registerHunt(app);
  app.get("/api/pregame/tape",async(req,res)=>{
    const day=String(req.query.day??etDay(Date.now())),sport=String(req.query.sport||"all").toLowerCase();
    if(!["nba","nfl","mlb","nhl","all"].includes(sport)||!/^\d{4}-\d\d-\d\d$/.test(day)||
      !Number.isFinite(Date.parse(day))||iso(day).slice(0,10)!==day)return res.status(400).json({error:"Invalid sport or ET day"});
    try{res.json({source:"The Odds API",day,sport,games:await tapeGames(q,sport,day)})}
    catch{res.status(503).json({error:"Price tape unavailable"})}
  });
  app.get("/api/pregame/paper",async(_req,res)=>{
    try{res.json(await paperReport(q))}
    catch{res.status(503).json({error:"Pre-game tests unavailable"})}
  });
}
