import type { Express } from "express";
import { requireOwner } from "./middleware";
import { iso, minute, validPrice } from "./ml-pricing";
import { audits,timeline } from "./smart-signals";
import { receipts,priceHistory,type Ticket } from "./smart-pricing";
import { trialRow } from "./smart-trial";
import { finalGame } from "./final-settlement";
import type { TrialRow } from "../shared/smart-trial";

export type Query = (sql:string,args:any[])=>Promise<{rows:any[]}>;
export const smartDDL = `CREATE TABLE IF NOT EXISTS smart_history_v1 (
  day date NOT NULL, game text NOT NULL, kickoff timestamptz NOT NULL,
  bucket bigint NOT NULL, stored timestamptz NOT NULL DEFAULT clock_timestamp(),
  evidence jsonb NOT NULL, PRIMARY KEY(day,game,kickoff,bucket))`;
const num = (x:unknown)=>typeof x==="number" && Number.isFinite(x)?x:null;
const pct = (x:number)=>num(x)!==null && x>=0 && x<=100?x:null;
const price = (x:number)=>validPrice(x)?x:null;
const ct = (ms:number)=>new Date(ms).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
function split(m:any,side:string) {
  const tickets=pct(m?.[side+"Public"]),money=pct(m?.[side+"Money"]);
  return {tickets,money,gap:tickets===null||money===null?null:money-tickets,
    missing:tickets===null?"tickets unavailable":money===null?"handle unavailable":null};
}
function book(b:any) {
  return {name:String(b.book),ml:[price(b.mlAway),price(b.mlHome)],
    spread:[price(b.awaySpreadOdds),price(b.homeSpreadOdds)],total:[price(b.overOdds),price(b.underOdds)],
    awayLine:num(b.awaySpread),totalLine:num(b.total)};
}
export function snapshot(g:any,now:number) {
  const start=Date.parse(g?.gameTime);
  if (!(start>now) || !g.id || !["NFL","NBA","NHL","MLB"].includes(g.sport) ||
      !g.homeTeam || !g.awayTeam || g.homeTeam===g.awayTeam || g.finalScore ||
      !["scheduled","pregame","pre","not_started"].includes(g.status)) return null;
  const ml=g.moneyline, s=g.spread, t=g.total;
  const raw:any[]=Array.isArray(g.sourceCheck?.books)?g.sourceCheck.books:[];
  const books=raw.filter(b=>b?.book && raw.filter(c=>c?.book===b.book).length===1).map(book);
  return {day:ct(start),game:String(g.id),sport:String(g.sport),start:iso(start),at:iso(now),
    home:String(g.homeTeam),away:String(g.awayTeam),bucket:Math.floor(now/minute),
    source:"Action Network aggregate",conflictRule:1,providerUpdated:null,boardStamp:g.currentInserted??null,
    sample:num(g.numBets),books,
    checkpoints:[1440,360,90,60,30,5].filter(n=>start-now<=n*minute && start-now>(n-5)*minute),
    ml:{open:[price(ml?.awayOpen),price(ml?.homeOpen)],current:[price(ml?.awayCurrent),price(ml?.homeCurrent)],
      sides:[split(ml,"away"),split(ml,"home")]},
    spread:{open:num(s?.open),current:num(s?.current),sides:[split(s,"away"),split(s,"home")]},
    total:{open:num(t?.open),current:num(t?.current),sides:[split(t,"over"),split(t,"under")]}};
}
export type Frame=NonNullable<ReturnType<typeof snapshot>>;
export async function save(q:Query,frames:Frame[]) {
  if(!frames.length)return;
  await q(`INSERT INTO smart_history_v1(day,game,kickoff,bucket,evidence)
    SELECT (j->>'day')::date,j->>'game',(j->>'start')::timestamptz,(j->>'bucket')::bigint,j
    FROM jsonb_array_elements($1::jsonb) j
    WHERE (j->>'at')::timestamptz < (j->>'start')::timestamptz
      AND clock_timestamp() < (j->>'start')::timestamptz
    ON CONFLICT DO NOTHING`,[JSON.stringify(frames)]);
}
export async function history(q:Query,day:string) {
  const rows=await q(`SELECT evidence,stored FROM smart_history_v1 WHERE day=$1::date
    ORDER BY game,kickoff,bucket`,[day]);
  const originals=await q("SELECT evidence FROM best_bet_originals WHERE game_day=$1::date",[day]);
  const groups=new Map<string,Frame[]>();
  const recorded=new Map<Frame,number>();
  for(const {evidence:f,stored} of rows.rows){
    recorded.set(f,new Date(stored).getTime());
    const key=JSON.stringify([f.game,f.sport,f.start,f.away,f.home]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(f);
  }
  const samples=await audits(q,Array.from(groups.values(),g=>g[0]));
  const quotes=await receipts(q,originals.rows.map(r=>r.evidence.id));
  const now=Date.now();
  return Array.from(groups.values(),frames=>{
    const first=frames[0];
    const linked=originals.rows.map(r=>r.evidence).filter(o=>o.event===first.game &&
      o.sport===first.sport && o.gameTime===first.start && Date.parse(o.capturedAt)<Date.parse(first.start));
    const picks=linked.map(({id,market,side,line,priceAmerican,ticketSplit,capturedAt})=>
        ({id,market,side,line,priceAmerican,ticketSplit,capturedAt}));
    return {game:first.game,firstSeen:first.at,lastSeen:frames[frames.length-1].at,picks,frames,
      pricing:linked.map((o:Ticket)=>priceHistory(o,frames,recorded,quotes,now)),
      signalVersion:"pressure-v1",timeline:timeline(frames,samples)};
  });
}
export function registerSmartHistory(app:Express,q:Query) {
  let ready=false;
  async function init(){if(!ready){await q(smartDDL,[]);ready=true;}}
  // Operational counters only. No market evidence, game IDs or owner data.
  let health:{until:number;summary:unknown}|undefined;
  app.get("/api/health/smart-money",async(_req,res)=>{
    res.set("Cache-Control","no-store");
    try{
      if(!health||health.until<=Date.now()){
        const {rows}=await q(`SELECT count(*)::int AS snapshots,count(DISTINCT game)::int AS games,
          count(DISTINCT bucket)::int AS minutes,min(stored) AS first,max(stored) AS latest
          FROM smart_history_v1 WHERE day=$1::date`,[ct(Date.now())]);
        health={until:Date.now()+15000,summary:rows[0]};
      }
      res.json(health.summary);
    }catch{res.status(503).json({status:"awaiting capture"});}
  });
  app.get("/api/best-bets/owner/smart-money/trial",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const now=Date.now(),days=Number(req.query.days??1),sport=String(req.query.sport??"All");
    if(![1,7,14].includes(days)||!["All","NHL","NFL","NBA","MLB"].includes(sport))
      return void res.status(400).json({error:"Unsupported trial filter"});
    try{
      await init();
      const games:TrialRow[]=[];
      for(let i=0;i<days;i++){
        const day=iso(Date.parse(ct(now)+"T12:00:00Z")-i*86400000).slice(0,10);
        const rows=await history(q,day);
        const batch=rows.filter(g=>sport==="All"||g.frames[0].sport===sport);
        games.push(...await Promise.all(batch.map(async g=>{
          const f=g.frames[0],initial=trialRow(g,null,now);
          if(!initial.signals.length||Date.parse(f.start)>now)return initial;
          const score=await finalGame(f.sport,f.start,f.away,f.home,true,false,true).catch(()=>null);
          return score?trialRow(g,score,now):initial;
        })));
      }
      games.sort((a,b)=>Number(!!b.signals.length)-Number(!!a.signals.length)||b.start.localeCompare(a.start));
      res.json({paperOnly:true,games});
    }catch{res.status(503).json({error:"Trial unavailable"});}
  });
  app.get("/api/best-bets/owner/smart-money",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const day=String(req.query.date??ct(Date.now()));
    if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||
      iso(Date.parse(day)).slice(0,10)!==day)return void res.status(400).json({error:"Use YYYY-MM-DD"});
    try {
      await init();
      res.json({day,paperOnly:true,games:await history(q,day)});
    } catch {res.status(503).json({error:"Private history unavailable"});}
  });
  return async(games:any[],now:number)=>{
    const frames=games.map(g=>snapshot(g,now)).filter((x):x is Frame=>x!==null);
    if(!frames.length)return;
    await init();
    await save(q,frames);
  };
}
