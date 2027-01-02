import type {BestBet} from "../../../shared/best-bets-board";
import {americanOf} from "../../../shared/best-bets-v2";
import {strategyName} from "./strategyNames";
export type Check={id:string;sport:string;start:string;pick:string;price:string;status:string;pendingVerification?:boolean;
  reason:string;matches:string[];matchup:string;result?:string|null;book:string};
import {classify,type Bucket} from "../../../shared/bet-entry";
export type {Bucket};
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
