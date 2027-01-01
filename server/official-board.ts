import type { Express } from "express";
import { buildBestBets, displayCard, fmtOdds, type BestBet } from "../shared/best-bets-board";
import {classify} from "../shared/bet-entry";
import {supportedSport} from "../shared/matchup";
import { lockBoard, switchKey, type CurrentCard, type HeldOriginal, type LockState } from "../shared/board-lock";
import { originalPick, EvidenceStore } from "./pick-evidence";
import { labelLocked, publicPolicy, qualify, type Policy } from "./ml-promotion";
import { americanOf, priceCheckFor, v2Enabled, type Rec } from "../shared/best-bets-v2";
import { applyV2, pullCompare, trackingStatus, type ShadowLog, type V2Context } from "./best-bets-v2-server";
import { requireOwner } from "./middleware";
import type { PhaseB } from "./phase-b";
import { registerPhaseC } from "./phase-c";
import replayJson from "./data/best-bets-replay.json";
import { createBoardBrain, type BrainInput } from "./brain-board";
import {currentMatchups} from "./current-matchup";

const DAY=86_400_000;
const ctDay=(ms:number)=>new Date(ms).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
/** Card as first shown, kept with the original so a held card renders after it leaves the ranked list or after a restart. */
const snapshot=(b:BestBet):BestBet=>{const {status:_s,permanentId:_p,...rest}=b;return rest;};
// The captured price can come from a verified book rather than the ranked card.
const atSavedPrice=(b:BestBet):BestBet=>b.priceCheck&&b.priceCheck.hit!=null&&americanOf(b.odds)!==b.priceCheck.price
  ?{...b,priceCheck:priceCheckFor(b.odds,b.grade?.market,{pct:b.priceCheck.hit,basis:b.priceCheck.hitBasis??"",n:null})}:b;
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

export async function publishBoard(data:Record<string,any>, store:EvidenceStore, lastStates=defaultStates, now=Date.now(), legacy?:LegacyLookup, policy:Policy|null=null, v2?:V2Context|null) {
  // BEST_BETS_V2 (Phase 3) changes cards built now only. Held originals keep their saved terms.
  const built0 = buildBestBets(data,!!policy,now);
  const candidates = v2?applyV2(built0,v2):built0;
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
    if(!r){saved.set(c,null);continue}
    const first=atSavedPrice({...c.bet,permanentId:r.id,gameTime:r.gameTime,odds:fmtOdds(r.priceAmerican),
      status:{state:"recommended",since:r.capturedAt,text:""}});
    const shown=displayCard(policy?labelLocked([first],now)[0]:first);
    const entryAction=classify(shown,now,!shown.privateTracking).bucket;
    const s=await store.put({...r,card:{...snapshot(c.bet),entryAction}});
    saved.set(c,(s as HeldOriginal|null)??null);
  }
  // Break-even uses the price on the card as shown (held cards show their saved price).
  const locked=lock.finish(saved).map(atSavedPrice);
  const bets=policy?labelLocked(locked.filter(b=>b.permanentId||!supportedSport(b.sport.toUpperCase())),now):locked;
  const logged=bets.filter(b=>b.permanentId);
  return {bets,logged,candidates};
}

export function registerOfficialBoard(app:Express, store:EvidenceStore, track:()=>unknown, log:(bets:BestBet[])=>void|Promise<void>, legacy?:LegacyLookup,
  observe?:(raw:BestBet[],data:Record<string,any>,at:number)=>void, shadow?:ShadowLog, env:Record<string,string|undefined>=process.env, phaseB?:PhaseB,
  query?:Parameters<typeof registerPhaseC>[2]) {
  const phaseC = env.BEST_BETS_PHASE_C_MANUAL==="true" && query && legacy
    ? registerPhaseC(app,store,query,legacy) : undefined;
  let latest:{bets:BestBet[];asOf:string;inputs:BrainInput[];strictMoneylines?:boolean;v2?:boolean}|undefined;
  let owner:{asOf:string;v2:boolean;board:BestBet[];pull:ReturnType<typeof pullCompare>;byCategory:Record<string,Rec>}|undefined;
  const lastStates=new Map<string,Exclude<LockState,"started">>();
  const readBoardInputs=createBoardBrain(track);
  let flight:Promise<void>|undefined;
  async function refresh() {
    if(flight) return flight;
    flight=(async()=>{
      const {data,inputs,readStarted}=await readBoardInputs();
      // No change to the issued selections without a separately approved
      // rollout. The independent comparison cannot populate the public log.
      const policy=await publicPolicy(Date.now());
      const on=v2Enabled(env);
      const byCategory:Record<string,Rec>=(data.track as any)?.byCategory??{};
      const ctx:V2Context|null=on?{byCategory,shadow:shadow?.summary(),shadowCards:shadow?.cards()}:null;
      const {bets,logged,candidates}=await publishBoard(data,store,lastStates,Date.now(),legacy,policy,ctx);
      await log(logged);
      // Apply confidence and entry labels to the response only. Keep the
      // original selection, tier and terms in the permanent log. Private
      // Tracking cards (BEST_BETS_V2 only) are logged but not shown.
      latest={bets:bets.filter(b=>!b.privateTracking).map(displayCard),asOf:new Date().toISOString(),inputs,v2:on,...(policy?{strictMoneylines:true}:{})};
      // No Phase B return value can enter the board, grading, or publication path.
      if (phaseB) void phaseB.observe(latest.bets,candidates,data,Date.parse(latest.asOf));
      phaseC?.(latest.bets,candidates,data,readStarted);
      try{owner={asOf:latest.asOf,v2:on,board:bets,pull:pullCompare(bets,candidates,data),byCategory};}catch{/* owner preview is optional */}
      if(shadow)try{shadow.observe(data,buildBestBets(data,!!policy));}catch{console.warn("[Best Bets] shadow log skipped");}
      if(shadow)shadow.grade(data).catch(()=>console.warn("[Best Bets] shadow grading retry later"));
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
      res.json({...latest,bets:latest.bets.map(currentMatchups().bet)});
    }catch{res.status(503).json({error:"Pregame capture is unavailable"});}
  });
  // Owner-only preview of the plan's Phase 2 and 3 rules (pull rules, private Tracking, shadow model, replay).
  app.get("/api/best-bets/owner/v2",requireOwner,(_req,res)=>{
    res.json({v2Enabled:v2Enabled(env),asOf:owner?.asOf??null,phaseB:phaseB?.preview(),phaseC:!!phaseC,
      privateTracking:(owner?.board??[]).filter(b=>b.privateTracking).map(displayCard),
      passGate:(owner?.board??[]).filter(b=>b.priceGate==="PASS").map(displayCard),
      pullRules:owner?.pull??[],tracking:trackingStatus(owner?.byCategory),
      shadow:shadow?{summary:shadow.summary(),recent:shadow.rows.slice(-60)}:null,replay:replayJson});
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
