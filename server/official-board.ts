import type { Express } from "express";
import { buildBestBets, type BestBet } from "../shared/best-bets-board";
import { lockBoard, switchKey, type CurrentCard, type HeldOriginal, type LockState } from "../shared/board-lock";
import { originalPick, EvidenceStore } from "./pick-evidence";
const feeds = {fade:"/api/line-movement/fade-public?sport=all", lm:"/api/line-movement?day=today", pow:"/api/nfl/pick-of-week", props:"/api/nfl/props", bts:"/api/bts-picks", btsStreak:"/api/bts/ciq-streak", btsAnalytics:"/api/bts-analytics", propsGraded:"/api/nfl/props/graded"};
// Published evidence refreshes every minute. Slow-moving historical summaries
// need not be rebuilt on every tick; never substitute an empty failed feed.
const referenceTTL:Record<string,number>={fade:300_000,btsStreak:900_000,btsAnalytics:1_800_000,propsGraded:1_800_000};

const DAY=86_400_000;
const ctDay=(ms:number)=>new Date(ms).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
/** Card as first shown, kept with the original so a held card renders after it leaves the ranked list or after a restart. */
const snapshot=(b:BestBet):BestBet=>{const {status:_s,permanentId:_p,...rest}=b;return rest;};
const defaultStates=new Map<string,Exclude<LockState,"started">>();

export async function publishBoard(data:Record<string,any>, store:EvidenceStore, lastStates=defaultStates, now=Date.now()) {
  const built = buildBestBets(data);
  const current:CurrentCard[]=built.map(bet=>{
    const r=originalPick(bet,data,now,{allowStarted:true});
    return {bet,id:r?.id??null,key:r?switchKey(r):null};
  });
  // Held: originals saved with a card snapshot (the lock), from yesterday through 8 days ahead (weekly picks).
  const held=(await store.range(ctDay(now-DAY),ctDay(now+8*DAY))).filter(o=>o.card) as HeldOriginal[];
  const lock=lockBoard(current,held,data,now,lastStates);
  const saved=new Map<CurrentCard,HeldOriginal|null>();
  for(const c of lock.allowed){
    const r=originalPick(c.bet,data,now);
    const s=r?await store.put({...r,card:snapshot(c.bet)}):null;
    saved.set(c,(s as HeldOriginal|null)??null);
  }
  const bets=lock.finish(saved);
  const logged=bets.filter(b=>b.permanentId);
  return {bets,logged};
}

export function registerOfficialBoard(app:Express, store:EvidenceStore, track:()=>unknown, log:(bets:BestBet[])=>void|Promise<void>) {
  let latest:{bets:BestBet[];asOf:string}|undefined;
  const lastStates=new Map<string,Exclude<LockState,"started">>();
  const cached=new Map<string,{data:unknown;until:number}>();
  let flight:Promise<void>|undefined;
  async function refresh() {
    if(flight) return flight;
    flight=(async()=>{
      const base="http://127.0.0.1:"+Number(process.env.PORT||5000);
      const entries=await Promise.all(Object.entries(feeds).map(async([key,url])=>{
        const prev=cached.get(key);
        if(prev && Date.now()<prev.until) return [key,prev.data];
        const res=await fetch(base+url,{signal:AbortSignal.timeout(90_000)});
        if(!res.ok) throw Error(key+" returned "+res.status);
        const data=await res.json();
        if(referenceTTL[key])cached.set(key,{data,until:Date.now()+referenceTTL[key]});
        return [key,data];
      }));
      const data={...Object.fromEntries(entries),track:track()};
      const {bets,logged}=await publishBoard(data,store,lastStates);
      await log(logged);
      latest={bets,asOf:new Date().toISOString()};
    })().finally(()=>{flight=undefined;});
    return flight;
  }
  const tick=()=>{refresh().catch(e=>console.warn("[Best Bets] original capture retry:",e.message));};
  const boot=setTimeout(tick,1000).unref(), timer=setInterval(tick,60_000).unref();
  app.get("/api/best-bets/board",async(_req,res)=>{
    try {
      if(!latest) await refresh();
      if(!latest || Date.now()-Date.parse(latest.asOf)>180_000) {res.status(503).json({error:"Pregame capture is delayed"});return;}
      res.json(latest);
    }catch{res.status(503).json({error:"Pregame capture is unavailable"});}
  });
  app.get("/api/best-bets/originals/:id",async(req,res)=>{
    const row=await store.get(String(req.params.id));
    if(row)res.json(row);else res.status(404).json({error:"Original not found"});
  });
  app.get("/api/best-bets/originals",async(req,res)=>{
    const day=String(req.query.date??new Date().toLocaleDateString("en-CA",{timeZone:"America/Chicago"}));
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)){res.status(400).json({error:"Use YYYY-MM-DD"});return;}
    res.json({day,rows:await store.day(day)});
  });
  return ()=>{clearTimeout(boot);clearInterval(timer);};
}
