import type {BestBet} from "../../../shared/best-bets-board";
import {strategyName} from "./strategyNames";
export type Check={id:string;sport:string;start:string;pick:string;price:string;status:string;
  reason:string;matches:string[];matchup:string;result?:string|null;book:string};
export type Bucket="recommended"|"emerging"|"pass";
export type Entry={key:string;bucket:Bucket;strategy:string;reason:string;start:string;bet?:BestBet;check?:Check;replacement?:string};
export function recent(stamp:string|undefined,now:number){
  const t=Date.parse(stamp??"");
  return t<=now+5000&&now-t<=180000;
}
// View only. Never convert a research match to an issued recommendation.
export function sections(bets:BestBet[],checks:Check[],now:number,boardOK:boolean,checksOK:boolean,action:(b:BestBet)=>string){
  const rows:Entry[]=[],seen=new Set<string>();
  for(const b of bets){
    if(b.privateTracking||b.status?.state==="started"||Date.parse(b.gameTime??"")<=now)continue;
    const key=b.permanentId??b.id;
    if(seen.has(key))continue;
    seen.add(key);
    const decision=action(b);
    const approved=b.pregameVerified===true||!!b.reviewPR;
    const price=b.priceCheck;
    const reason=!boardOK?"Board refresh pending":decision==="SWITCH"?"Review the replacement below":
      b.status?.state==="not_recommended"||b.status?.state==="switched"?b.status.reason||"Original signal withdrawn":
      b.tier==="Unverified"?"Unverified model estimate":
      !b.permanentId||!(Date.parse(b.gameTime??"")>now)?"No confirmed pregame record":
      price?.verdict==="PASS"||b.priceGate==="PASS"?"Price fails the entry check":
      !approved||decision!=="BET"?"Not cleared for a new ticket":
      b.status?.state!=="recommended"||b.status.now?"Waiting for a reviewed current line":
      !b.odds||price?.assumedPrice||price?.verdict!=="BET"||price.price!==Number(b.odds)?"No verified entry price":"";
    rows.push({key,bet:b,start:b.gameTime??"",bucket:reason?"pass":"recommended",reason,
      replacement:boardOK&&decision==="SWITCH"?b.status?.switchTo:undefined,strategy:b.sport+" · "+strategyName(b)});
  }
  for(const c of checks){
    if(c.result||!(Date.parse(c.start)>now)||seen.has("check:"+c.id))continue;
    seen.add("check:"+c.id);
    const original=rows.find(r=>r.bet?.grade?.gameId===c.id&&r.bet.sport===c.sport&&
      Date.parse(r.start)===Date.parse(c.start)&&r.bet.pick===c.pick);
    // A paper quote is not an alternative way to buy a withdrawn original.
    if(original){
      original.check=c;
      if(original.bucket==="recommended"&&(!checksOK||c.status==="PASS")){
        original.bucket="pass";
        original.reason=checksOK?c.reason:"Waiting for fresh checks";
      }
      continue;
    }
    const match=checksOK&&boardOK&&c.status==="SIGNAL"&&c.matches.length>0;
    rows.push({key:"check:"+c.id,check:c,start:c.start,bucket:match?"emerging":"pass",
      reason:!checksOK||!boardOK?"Waiting for fresh checks":match?c.matches[0]:c.reason,
      strategy:c.sport==="NHL"?"NHL · Goalie advantage":c.sport+" · Favorite price drop"});
  }
  return rows.sort((a,b)=>Number(!a.bet)-Number(!b.bet)||(Date.parse(a.start)||Infinity)-(Date.parse(b.start)||Infinity));
}
