import type {BestBet} from "./best-bets-board";
import {americanOf} from "./best-bets-v2";
import {canSwitch,isRed} from "./board-lock";
import {VERIFIED_LABEL} from "./strategy-evidence";

export type Bucket="recommended"|"emerging"|"pass";
type Classification={bucket:Bucket;reason:string;replacement?:string;priceOnly?:boolean};

// This is the preliminary eligibility check. Only sections can clear an entry.
export function cardAction(bet:BestBet){
  if(bet.status?.state==="started")return "LOCKED";
  if(canSwitch(bet.status))return "SWITCH";
  if(isRed(bet.status)||bet.tier==="Unverified"||bet.priceGate==="PASS"||
    (["NBA","NFL"].includes(bet.sport)&&!bet.reviewPR))return "PASS";
  if(bet.tier==="Tracking"||(bet.tier==="Verified"&&bet.displayTier!==VERIFIED_LABEL))return "TRACKING";
  if(!bet.permanentId)return "NOT OPEN FOR CAPTURE";
  return bet.tier==="Lean"?"LEAN":"BET";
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

export function classify(b:BestBet,now:number,boardOK:boolean,decision:string=cardAction(b)):Classification{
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
