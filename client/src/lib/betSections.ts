import type {BestBet} from "../../../shared/best-bets-board";
import {americanOf} from "../../../shared/best-bets-v2";
import {strategyName} from "./strategyNames";
export type Check={id:string;sport:string;start:string;pick:string;price:string;status:string;pendingVerification?:boolean;
  reason:string;matches:string[];matchup:string;result?:string|null;book:string};
export type Bucket="recommended"|"emerging"|"pass";
export type Entry={key:string;bucket:Bucket;strategy:string;reason:string;start:string;bet?:BestBet;check?:Check;replacement?:string;priceOnly?:boolean};
// A model lean is a display group, never a new entry decision. A failed
// price can appear here only when it was the sole blocker on a saved lean.
export function displayGroup(row:Entry):Bucket|"lean" {
  const b=row.bet;
  if(b?.tier!=="Lean"||row.bucket==="recommended")return row.bucket;
  if(row.bucket==="emerging")return "lean";
  const p=b.priceCheck;
  if(row.priceOnly && p?.verdict==="PASS" && !p.assumedPrice && p.price!=null &&
    p.price===americanOf(b.odds) && p.margin!=null && Number.isFinite(p.margin) && p.margin<=0)
    return "lean";
  return row.bucket;
}
export function recent(stamp:string|undefined,now:number){
  const t=Date.parse(stamp??"");
  return t<=now+5000&&now-t<=180000;
}
// The quote may come from the reviewed moneyline pipeline instead of the generic
// price card. Never reuse a held offer beyond the server's freshness windows.
function reviewedQuote(b:BestBet,now:number){
  const q=b.mlQuote;
  if(!q||!b.reviewPR||!q.id||!q.book||!b.howTo||b.grade?.market!=="ml")return false;
  const checked=Date.parse(q.checked),updated=Date.parse(q.updated);
  return updated<=checked&&checked<=now&&now-checked<=600000&&now-updated<=1800000&&
    americanOf(q.price)!==null&&americanOf(q.limit)!==null&&q.price>=q.limit;
}

function classify(b:BestBet,now:number,boardOK:boolean,decision:string):Pick<Entry,"bucket"|"reason"|"replacement"|"priceOnly">{
  const pass=(reason:string)=>({bucket:"pass" as const,reason});
  if(!boardOK)return pass("Board refresh pending");
  if(decision==="SWITCH")return {...pass("Review the replacement below"),replacement:b.status?.switchTo};
  if(b.status?.state!=="recommended")return pass(b.status?.reason||"Original signal is not active");
  if(b.tier==="Unverified"||b.source==="Daily Minimum")return pass("Unverified model estimate");
  if(!b.permanentId||!(Date.parse(b.gameTime??"")>now))return pass("No confirmed pregame record");
  if(b.priceGate==="PASS"||b.priceCheck?.verdict==="PASS")
    return {...pass("Price fails the entry check"),priceOnly:!b.status.now&&!b.mlQuote&&b.priceGate!=="PASS"};
  const approved=b.pregameVerified===true||!!b.reviewPR;
  const cleared=approved&&decision==="BET";
  if(b.mlQuote){
    if(!cleared||!reviewedQuote(b,now))return pass("Reviewed quote no longer available");
    return {bucket:"recommended",reason:"Current reviewed offer"};
  }
  const price=b.priceCheck;
  if(b.status.now)return pass("Terms changed. A new price check is required");
  const saved=americanOf(b.odds);
  if(saved===null||price?.assumedPrice||price?.verdict!=="BET"||price.price!==saved)
    return pass("No verified entry price");
  if(cleared)return {bucket:"recommended",reason:"Validated at the saved price"};
  if(price.margin==null||!Number.isFinite(price.margin)||price.margin<=0)return pass("No positive price margin");
  return {bucket:"emerging",reason:(price.hitBasis==="model"?"Model":"Historical rate")+" +"+
    price.margin.toFixed(1)+" pts vs. break-even at the saved price. Awaiting validation."};
}

// The two sources have independent authority. A research PASS is not a
// withdrawal of an issued ticket; a paper match cannot reopen one either.
export function sections(bets:BestBet[],checks:Check[],now:number,boardOK:boolean,checksOK:boolean,action:(b:BestBet)=>string){
  const rows:Entry[]=[],seen=new Set<string>();
  for(const b of bets){
    if(b.privateTracking||b.status?.state==="started"||Date.parse(b.gameTime??"")<=now)continue;
    const key=b.permanentId??b.id;
    if(seen.has(key))continue;
    seen.add(key);
    rows.push({key,bet:b,start:b.gameTime??"",...classify(b,now,boardOK,action(b)),
      strategy:b.sport+" · "+strategyName(b)});
  }
  for(const c of checks){
    if(c.result||!(Date.parse(c.start)>now)||seen.has("check:"+c.id))continue;
    seen.add("check:"+c.id);
    const original=rows.find(r=>r.bet?.grade?.gameId===c.id&&r.bet.sport===c.sport&&
      Date.parse(r.start)===Date.parse(c.start)&&r.bet.pick===c.pick);
    // A paper quote is not an alternative way to buy a withdrawn original.
    const match=checksOK&&c.matches.length>0&&(c.status==="SIGNAL"||
      (c.status==="PASS"&&c.pendingVerification===true));
    if(original&&(!match||original.bucket!=="recommended")){
      original.check=c;
      continue;
    }
    rows.push({key:"check:"+c.id,check:c,start:c.start,bucket:match?"emerging":"pass",
      reason:!checksOK?"Waiting for fresh checks":!match?c.reason:
        c.matches[0]+(c.pendingVerification?" · Goalie verification pending":"")+
        (original?" · Separate paper test, not another ticket":""),
      strategy:c.sport==="NHL"?"NHL · Goalie advantage":c.sport+" · Favorite price drop"});
  }
  return rows.sort((a,b)=>Number(!a.bet)-Number(!b.bet)||(Date.parse(a.start)||Infinity)-(Date.parse(b.start)||Infinity));
}
