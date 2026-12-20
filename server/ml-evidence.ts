import type { Express } from "express";
import { db } from "./db";
import { requireOwner } from "./middleware";
import { etDay, snapshotDDL } from "./odds-snapshots";
import type { BestBet } from "../shared/best-bets-board";

export type MLQuery = (sql:string,args?:any[])=>Promise<{rows:any[]}>;
export type Fixture = {sport:string;home:string;away:string;start:string};
export type Side = "home"|"away";
import { club, iso, minute, priceCheck, validPrice } from "./ml-pricing";
export { club, decimal, hurdle, iso, minute, priceCheck, validPrice } from "./ml-pricing";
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
export async function append(q:MLQuery,g:Fixture,kind:string,token:string,at:number,data:unknown,cutoff=Date.parse(g.start),oncePerGame?:string) {
  const t=Date.parse(g.start);
  if(!Number.isFinite(at)||!Number.isFinite(t)||!(at<cutoff&&cutoff<=t)||at>Date.now()+1000||!g.home||!g.away||club(g.home)===club(g.away))return false;
  const key=fixtureKey(g);
  const r=await q(`INSERT INTO ml_trial_events(id,fixture,sport,kind,observed,kickoff,evidence)
    SELECT $1,$2,$3,$4,$5,$6,$7::jsonb WHERE clock_timestamp()<$8::timestamptz
    ON CONFLICT DO NOTHING RETURNING id`,[(oncePerGame??key)+"|"+kind+"|"+token,key,g.sport.toLowerCase(),kind,iso(at),iso(t),JSON.stringify({game:g,data}),iso(cutoff)]);
  return !!r.rows.length;
}
export function groupBoard(bets:BestBet[],at:number) {
  const groups=new Map<string,{game:Fixture;cards:{id:string;side:Side;state:string;price:number|null;forecast:number|null;check:ReturnType<typeof priceCheck>;providerId?:string}[]}>();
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
    const providerId=b.grade?.gameId??b.grade?.boardEvent;
    group.cards.push({id:b.permanentId,side,state:b.status?.state??"recommended",price,forecast,check:priceCheck(price,forecast),
      ...(providerId?{providerId:String(providerId)}:{})});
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
    const sig=(a:typeof audit)=>a.cards.map(c=>[c.id,c.side,c.price,c.state,c.forecast,c.providerId].join(":")).sort().join(",");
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
export async function captureSplits(q:MLQuery,sport:string,now:number,load:()=>Promise<any>,closing=false) {
  const month=iso(now).slice(0,7);
  const limit=Math.min(100,Math.max(0,Math.floor(Number(process.env.ML_SPLIT_CALL_CAP??85)||0)));
  // NHL may have two windows. Keep the shared monthly hard cap, including failures.
  const suffix=sport==="nhl"&&closing?":closing":"";
  // Reserve the remaining daily NBA and NFL slots first.
  const date=new Date(now);
  const days=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate()-date.getUTCDate()+1;
  const allowance=sport==="nhl"?Math.max(0,limit-2*days):limit;
  if(!allowance)return;
  const claim=await q(`INSERT INTO ml_trial_calls(slot,month,ordinal)
    SELECT $1,$2,COALESCE(MAX(ordinal),0)+1 FROM ml_trial_calls WHERE month=$2
    HAVING COALESCE(MAX(ordinal),0)<$3 ON CONFLICT DO NOTHING RETURNING ordinal`,[sport+":"+etDay(now)+suffix,month,allowance]);
  if(!claim.rows.length)return;
  const payload=await load();
  const received=Date.now();
  const rows=splitRows(payload,sport,received);
  if(!rows.length)throw Error("no valid pregame splits");
  for(const {game,split} of rows)await append(q,game,"split",split.event+suffix,received,split);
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
        const {rows}=await db.query(`SELECT sport,bool_or(is_close) AS closing FROM odds_api_snapshots WHERE sport IN ('nba','nfl','nhl')
          AND commence_time BETWEEN now() AND now()+interval '4 hours' AND captured_at>now()-interval '10 minutes'
          AND (sport<>'nhl' OR is_close OR commence_time>=captured_at+interval '30 minutes')
          GROUP BY sport ORDER BY (sport='nhl')`);
        for(const {sport,closing} of rows)try{
          await captureSplits(db.query,sport,Date.now(),async()=>{
            const url=new URL("https://api.playbook-api.com/v1/splits");
            url.searchParams.set("league",sport.toUpperCase());
            url.searchParams.set("api_key",process.env.PLAYBOOK_API_KEY!);
            const r=await fetch(url,{signal:AbortSignal.timeout(9000),redirect:"error"});
            if(!r.ok)throw Error("splits unavailable");
            return r.json();
          },closing);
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
