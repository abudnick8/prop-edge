import {breakEvenPct} from "../../../shared/best-bets-v2";
import {countedPick} from "../../../shared/best-bets-track";
import type {SavedLog} from "./gameDay";
import type {Entry} from "./betSections";
import type {BestBet} from "../../../shared/best-bets-board";

// Compare only a price change on identical terms, never a different line or side.
export function updatedOdds(b:Pick<BestBet,"pick"|"odds"|"status">){
  const text=b.status?.now;
  if(!text||b.status?.state!=="recommended"||!b.odds)return null;
  const prefix="Now "+b.pick+" ",suffix=" (was "+b.pick+" "+b.odds+")";
  if(!text.startsWith(prefix)||!text.endsWith(suffix))return null;
  const price=text.slice(prefix.length,-suffix.length);
  return /^[+-]\d+$/.test(price)&&experiment(price,50)?price:null;
}

export type MemoryPick=SavedLog["rows"][number] & {date?:string;loggedAt?:string};
export function matchesGame(g:{id:string;sport:string;gameTime:string;awayTeam:string;homeTeam:string},p:MemoryPick){
  if(p.sport!==g.sport||Date.parse(p.gameTime??"")!==Date.parse(g.gameTime))return false;
  return p.grade?.gameId ? p.grade.gameId===g.id : p.matchup===g.awayTeam+" @ "+g.homeTeam;
}
export function memoryLabel(p:MemoryPick){
  if(p.boardStatus==="not_recommended")return "Withdrawn";
  if(p.boardStatus==="switched")return "Switched";
  if(p.tier==="Tracking")return "Tracking only";
  if(p.result==="pending")return "Pending";
  return countedPick(p)?"Official":"Not counted";
}
export function memoryRows(rows:MemoryPick[]){
  const seen=new Set<string>();
  return rows.filter(p=>{
    if(!p.permanentId||p.privateTracking||p.dropped||seen.has(p.permanentId))return false;
    seen.add(p.permanentId);
    return true;
  }).sort((a,b)=>(b.gameTime??"").localeCompare(a.gameTime??""));
}
export function brainAction(r:Entry){
  if(r.replacement)return "SWITCH to "+r.replacement;
  if(r.bucket==="pass")return "PASS";
  return r.bucket==="recommended"?"RECOMMENDED":"WATCH ONLY";
}
export function experiment(input:string,rate:number){
  if(!/^[+-]?\d+$/.test(input.trim())||!Number.isSafeInteger(Number(input))||
    Math.abs(Number(input))<100||!Number.isFinite(rate)||rate<0||rate>100)return null;
  const required=breakEvenPct(Number(input));
  return {required,gap:rate-required};
}
export function validShare(x:unknown):x is number{
  return typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=100;
}
export function movement(a:unknown,b:unknown){
  return typeof a==="number"&&typeof b==="number"&&Number.isFinite(a)&&Number.isFinite(b)
    ?Math.round((b-a)*100)/100:null;
}
