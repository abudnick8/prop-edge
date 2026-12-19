import type { Express } from "express";
import { db } from "./db";
import { requireOwner } from "./middleware";
import { etDay, snapshotDDL } from "./odds-snapshots";
import type { BestBet } from "../shared/best-bets-board";

export type MLQuery = (sql:string,args?:any[])=>Promise<{rows:any[]}>;
export type Fixture = {sport:string;home:string;away:string;start:string};
export type Side = "home"|"away";
export const minute = 60000;
export const iso = (n:number)=>new Date(n).toISOString();
export const validPrice = (a:unknown):a is number=> typeof a==="number" && Number.isInteger(a) && Math.abs(a)>=100;
export const decimal = (a:number)=>a>0 ? 1+a/100 : 1-100/a;
export const hurdle=0.02;
export function priceCheck(price:number|null, p:number|null) {
  const ok = p!==null && Number.isFinite(p) && p>0 && p<1;
  const limit=ok && p>.51 ? -Math.floor(100*p/(1+hurdle-p)+1e-9) : null;
  const required=validPrice(price)?1/decimal(price):null;
  const ev=ok && required!==null?p/required-1:null;
  return {required,limit,ev,clears:ev!==null && ev+1e-12>=hurdle};
}
// No fuzzy nickname-only joins. Duplicate fixtures with changed start times stay separate.
export function club(s:string) {
  return s.toLowerCase().replace(/^la (clippers|lakers|chargers|rams)$/,"los angeles $1")
    .replace(/^ny (giants|jets|knicks)$/,"new york $1").replace(/[^a-z0-9]/g,"");
}
export function fixtureKey(g:Fixture) {
  return [g.sport.toLowerCase(),club(g.away),club(g.home),iso(Date.parse(g.start)),"ml"].join("|");
}
export const mlDDL=[
  ...snapshotDDL,
  `CREATE TABLE IF NOT EXISTS ml_trial_events(
    id text PRIMARY KEY, fixture text NOT NULL, sport text NOT NULL, kind text NOT NULL,
    observed timestamptz NOT NULL, kickoff timestamptz NOT NULL, evidence jsonb NOT NULL,
    stored timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK(observed<kickoff AND stored<kickoff))`,
  "CREATE INDEX IF NOT EXISTS ml_trial_times ON ml_trial_events(kind,kickoff,fixture,observed)",
  `CREATE TABLE IF NOT EXISTS ml_trial_calls(
    slot text PRIMARY KEY, month text NOT NULL, ordinal int NOT NULL,
    UNIQUE(month,ordinal), CHECK(ordinal BETWEEN 1 AND 100))`,
];
export const enabled=()=>Boolean(process.env.DATABASE_URL)&&process.env.ML_TRIAL_ENABLED!=="false";
export async function append(q:MLQuery,g:Fixture,kind:string,token:string,at:number,data:unknown) {
  const t=Date.parse(g.start);
  if(!Number.isFinite(at)||!Number.isFinite(t)||at>=t||at>Date.now()+1000||!g.home||!g.away||club(g.home)===club(g.away))return false;
  const key=fixtureKey(g);
  const r=await q(`INSERT INTO ml_trial_events(id,fixture,sport,kind,observed,kickoff,evidence)
    SELECT $1,$2,$3,$4,$5,$6,$7::jsonb WHERE clock_timestamp()<$6::timestamptz
    ON CONFLICT DO NOTHING RETURNING id`,[key+"|"+kind+"|"+token,key,g.sport.toLowerCase(),kind,iso(at),iso(t),JSON.stringify({game:g,data})]);
  return !!r.rows.length;
}
export function groupBoard(bets:BestBet[],at:number) {
  const groups=new Map<string,{game:Fixture;cards:{id:string;side:Side;state:string;price:number|null;forecast:number|null;check:ReturnType<typeof priceCheck>}[]}>();
  for(const b of bets){
    const side=b.grade?.side;
    if(!b.permanentId||b.grade?.market!=="ml"||(side!=="away"&&side!=="home")||!b.gameTime||!(Date.parse(b.gameTime)>at)||b.status?.state==="started")continue;
    const [away,home]=(b.matchup??"").split(" @ ");
    if(!away||!home)continue;
    const game={sport:b.sport.toLowerCase(),home,away,start:b.gameTime};
    const key=fixtureKey(game);
    if(!groups.has(key))groups.set(key,{game,cards:[]});
    const group=groups.get(key)!;
    const price=validPrice(Number(b.odds))? Number(b.odds):null;
    const forecast=typeof b.edge?.model==="number" && b.edge.model>0 && b.edge.model<100?b.edge.model/100:null;
    group.cards.push({id:b.permanentId,side,state:b.status?.state??"recommended",price,forecast,check:priceCheck(price,forecast)});
    groups.set(key,group);
  }
  return Array.from(groups.values(),({game,cards})=>{
    const sides=new Set(cards.filter(c=>c.state==="recommended").map(c=>c.side));
    return {game,cards,conflict:sides.size>1,active:sides.size===1?Array.from(sides)[0]:null};
  });
}
export async function boardAudit(q:MLQuery,bets:BestBet[],at:number) {
  for(const {game,...audit} of groupBoard(bets,at)){
    const last=(await q("SELECT id,evidence FROM ml_trial_events WHERE fixture=$1 AND kind='board' ORDER BY observed DESC LIMIT 1",[fixtureKey(game)])).rows[0];
    // Compare with the latest event only: preserve A -> B -> A.
    const sig=(a:typeof audit)=>a.cards.map(c=>[c.id,c.side,c.price,c.state,c.forecast].join(":")).sort().join(",");
    if(last && sig(last.evidence.data)===sig(audit))continue;
    await append(q,game,"board",String(at),at,audit);
  }
}
export function splitRows(payload:any,sport:string,now:number) {
  const list=Array.isArray(payload)?payload:payload?.games??payload?.data?.games??payload?.data??payload?.splits;
  if(!Array.isArray(list))return [];
  return list.flatMap((r:any)=>{
    const m=r?.splits?.moneyline;
    const start=Date.parse(r?.startTime);
    if(!r?.gameId || !m || !(start>now) || String(r.league).toLowerCase()!==sport ||
        typeof r.homeTeamName!=="string" || typeof r.awayTeamName!=="string" || r.live===true || r.isLive===true)return [];
    const pair=(v:any)=>[v?.homePercent,v?.awayPercent].every(x=>Number.isFinite(x)&&x>=0&&x<=100)&&Math.abs(v.homePercent+v.awayPercent-100)<=1;
    if(!pair(m.bets)||!pair(m.money))return [];
    return [{game:{sport,home:r.homeTeamName,away:r.awayTeamName,start:iso(start)},split:{
      source:"Playbook",event:String(r.gameId),books:m.source?.booksUsed??null,providerTime:r.updatedAt??null,
      tickets:m.bets.homePercent,money:m.money.homePercent,awayTickets:m.bets.awayPercent,awayMoney:m.money.awayPercent
    }}];
  });
}
export async function captureSplits(q:MLQuery,sport:string,now:number,load:()=>Promise<any>) {
  const month=iso(now).slice(0,7);
  const limit=Math.min(100,Math.max(0,Math.floor(Number(process.env.ML_SPLIT_CALL_CAP??85)||0)));
  // One league slate per Eastern day. Unique ordinal caps parallel workers; a failed request counts.
  const claim=await q(`INSERT INTO ml_trial_calls(slot,month,ordinal)
    SELECT $1,$2,COALESCE(MAX(ordinal),0)+1 FROM ml_trial_calls WHERE month=$2
    HAVING COALESCE(MAX(ordinal),0)<$3 ON CONFLICT DO NOTHING RETURNING ordinal`,[sport+":"+etDay(now),month,limit]);
  if(!claim.rows.length)return;
  const payload=await load();
  const received=Date.now();
  const rows=splitRows(payload,sport,received);
  if(!rows.length)throw Error("no valid pregame splits");
  for(const {game,split} of rows)await append(q,game,"split",split.event,received,split);
}
export type TrialJob=(q:MLQuery,now:number)=>Promise<void>;
export function startTrial(app:Express,job?:TrialJob){
  let ready=false,busy=false,lastRun:string|null=null,error:string|null=null;
  const active=enabled();
  app.get("/api/owner/moneyline/status",requireOwner,async(_req,res)=>{
    res.set("Cache-Control","private, no-store");
    try{
      const counts=ready?(await db.query("SELECT kind,count(*)::int AS n FROM ml_trial_events WHERE kickoff>now()-interval '30 days' GROUP BY kind")).rows:[];
      res.json({active,ready,lastRun,error,counts,playbook:!!process.env.PLAYBOOK_API_KEY});
    }catch{res.status(503).json({error:"Trial status unavailable"});}
  });
  async function run(){
    if(busy)return;
    busy=true;
    try{
      if(!ready){for(const ddl of mlDDL)await db.query(ddl);ready=true;}
      error=null;
      if(process.env.PLAYBOOK_API_KEY){
        const {rows}=await db.query(`SELECT DISTINCT sport FROM odds_api_snapshots WHERE sport IN ('nba','nfl')
          AND commence_time BETWEEN now() AND now()+interval '4 hours' AND captured_at>now()-interval '10 minutes'`);
        for(const {sport} of rows)try{
          await captureSplits(db.query,sport,Date.now(),async()=>{
            const url=new URL("https://api.playbook-api.com/v1/splits");
            url.searchParams.set("league",sport.toUpperCase());
            url.searchParams.set("api_key",process.env.PLAYBOOK_API_KEY!);
            const r=await fetch(url,{signal:AbortSignal.timeout(9000),redirect:"error"});
            if(!r.ok)throw Error("splits unavailable");
            return r.json();
          });
        }catch{error="Pregame splits unavailable";}
      }
      await job?.(db.query,Date.now());
      lastRun=iso(Date.now());
    }catch{error="Trial capture delayed";}finally{busy=false;}
  }
  if(active){void run();setInterval(run,minute).unref();}
  return (cards:BestBet[])=>{
    if(ready)void boardAudit(db.query,cards,Date.now()).catch(()=>{error="Board audit delayed";});
  };
}
