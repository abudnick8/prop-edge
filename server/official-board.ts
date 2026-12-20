import type { Express } from "express";
import { buildBestBets, displayCard, type BestBet } from "../shared/best-bets-board";
import { lockBoard, switchKey, type CurrentCard, type HeldOriginal, type LockState } from "../shared/board-lock";
import { originalPick, EvidenceStore } from "./pick-evidence";
import { labelLocked, publicPolicy, qualify, type Policy } from "./ml-promotion";
const feeds = {fade:"/api/line-movement/fade-public?sport=all", lm:"/api/line-movement?day=today", pow:"/api/nfl/pick-of-week", props:"/api/nfl/props", bts:"/api/bts-picks", btsStreak:"/api/bts/ciq-streak", btsAnalytics:"/api/bts-analytics", propsGraded:"/api/nfl/props/graded"};
// Published evidence refreshes every minute. Slow-moving historical summaries
// need not be rebuilt on every tick; never substitute an empty failed feed.
const referenceTTL:Record<string,number>={fade:300_000,btsStreak:900_000,btsAnalytics:1_800_000,propsGraded:1_800_000};

const DAY=86_400_000;
const ctDay=(ms:number)=>new Date(ms).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
/** Card as first shown, kept with the original so a held card renders after it leaves the ranked list or after a restart. */
const snapshot=(b:BestBet):BestBet=>{const {status:_s,permanentId:_p,...rest}=b;return rest;};
const defaultStates=new Map<string,Exclude<LockState,"started">>();
/** PR #80 (the lock) merged at this time. Originals saved before it have no card snapshot. */
export const LOCK_LIVE_AT="2026-12-09T21:51:23Z";
/** Best Bets log entry for a permanent ID (pick, tier, grade, lastSeenAt), used to rebuild older cards. */
export type LegacyLookup=(id:string)=>Record<string,any>|undefined;

/**
 * An original saved before the lock has no card. If it was still on the board when the lock went live,
 * rebuild its card from the Best Bets log so it is held (and turns red) like newer cards.
 * Cards that had already left the board before then stay off.
 */
export function legacyCard(o:{id:string}, legacy?:LegacyLookup):BestBet|undefined {
  const e=legacy?.(o.id);
  if(!e || !e.grade?.kind || !e.tier || String(e.lastSeenAt??"")<LOCK_LIVE_AT) return undefined;
  return {id:String(e.id??`held-${o.id}`), tier:e.tier, rawTier:e.rawTier??e.tier, sport:e.sport, source:e.source,
    pick:e.pick, odds:e.odds, matchup:e.matchup, gameTime:e.gameTime, grade:e.grade, reasons:[], link:"/best-bets", score:0};
}

export async function publishBoard(data:Record<string,any>, store:EvidenceStore, lastStates=defaultStates, now=Date.now(), legacy?:LegacyLookup, policy:Policy|null=null) {
  const candidates = buildBestBets(data,!!policy);
  const built = policy?qualify(candidates,policy,now):candidates;
  const current:CurrentCard[]=built.map(bet=>{
    const r=originalPick(bet,data,now,{allowStarted:true});
    return {bet,id:r?.id??null,key:r?switchKey(r):null};
  });
  // Held: originals saved with a card snapshot (the lock), from yesterday through 8 days ahead (weekly picks),
  // plus older originals that were still on the board when the lock went live (card rebuilt from the log).
  const held=(await store.range(ctDay(now-DAY),ctDay(now+8*DAY)))
    .map(o=>o.card?o:{...o,card:legacyCard(o,legacy)})
    .filter(o=>o.card) as HeldOriginal[];
  const lock=lockBoard(current,held,policy?{...data,reviewRequired:true}:data,now,lastStates);
  const saved=new Map<CurrentCard,HeldOriginal|null>();
  for(const c of lock.allowed){
    const r=originalPick(c.bet,data,now);
    const s=r?await store.put({...r,card:snapshot(c.bet)}):null;
    saved.set(c,(s as HeldOriginal|null)??null);
  }
  const locked=lock.finish(saved);
  const bets=policy?labelLocked(locked.filter(b=>b.permanentId||!["NBA","NFL"].includes(b.sport)),now):locked;
  const logged=bets.filter(b=>b.permanentId);
  return {bets,logged};
}

export function registerOfficialBoard(app:Express, store:EvidenceStore, track:()=>unknown, log:(bets:BestBet[])=>void|Promise<void>, legacy?:LegacyLookup,
  observe?:(raw:BestBet[],data:Record<string,any>,at:number)=>void) {
  let latest:{bets:BestBet[];asOf:string;strictMoneylines?:boolean}|undefined;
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
      // No change to the issued selections without a separately approved
      // rollout. The independent comparison cannot populate the public log.
      const policy=await publicPolicy(Date.now());
      const {bets,logged}=await publishBoard(data,store,lastStates,Date.now(),legacy,policy);
      await log(logged);
      // Apply confidence and entry labels to the response only. Keep the
      // original selection, tier and terms in the permanent log.
      latest={bets:bets.map(displayCard),asOf:new Date().toISOString(),...(policy?{strictMoneylines:true}:{})};
      if(observe)try{observe(buildBestBets(data,true),data,Date.now());}
      catch{console.warn("[Pick quality] Skipped a private board observation");}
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
