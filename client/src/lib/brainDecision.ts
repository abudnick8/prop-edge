import {displayCard,type BestBet} from "../../../shared/best-bets-board";
import {cardAction} from "../../../shared/bet-entry";
export {cardAction};
import {dayBoard,type SavedLog,type ScoreFeed} from "./gameDay";
import {sections,recent,type Check,type Entry} from "./betSections";

export type BoardInput={key:string;label:string;readAt:string;cached:boolean};
export type Publication={bets:BestBet[];asOf?:string;strictMoneylines?:boolean;v2?:boolean;inputs?:BoardInput[]};
export type Research={games:Check[];at?:string;delayed?:boolean};

export function showTimingNote(bet:BestBet,action:string,red:boolean,now=Date.now()){
  return action==="BET"&&!red&&bet.grade?.kind!=="prop"&&bet.status?.state!=="started"&&Date.parse(bet.gameTime??"")>now;
}

export function previewAction(row:Entry){
  if(!row.bet)return "PAPER ONLY";
  return row.replacement?"SWITCH":row.bucket==="recommended"?"BET":row.bucket==="pass"?"PASS":"WATCH ONLY";
}

// One response-only projection. Never write these labels into an original.
export function decideBoard(board:Publication|undefined,log:SavedLog|undefined,scores:ScoreFeed|undefined,
  study:Research|undefined,now:number,failed=false,researchFailed=false){
  const boardOK=!failed&&!!scores?.sports&&Array.isArray(log?.rows)&&Array.isArray(board?.bets)&&recent(board?.asOf,now);
  const checksOK=!researchFailed&&!study?.delayed&&Array.isArray(study?.games)&&recent(study?.at,now);
  const saved=Array.isArray(log?.rows)?log.rows:[];
  const hidden=new Set(saved.filter(x=>x.dropped||x.privateTracking).map(x=>x.permanentId).filter(Boolean));
  const bets=(Array.isArray(board?.bets)?board.bets:[]).filter(b=>!b.privateTracking&&
    !(b.permanentId&&hidden.has(b.permanentId))).map(displayCard);
  const {upcoming,cards}=dayBoard(bets,saved,scores,now);
  const checks=Array.isArray(study?.games)?study.games:[];
  const rows=sections(upcoming,checks,now,boardOK,checksOK,cardAction);
  const issued=rows.filter((r):r is Entry & {bet:BestBet}=>!!r.bet);
  const byId=new Map(issued.map(r=>[r.key,r]));
  return {boardOK,checksOK,cards,rows,issued,bets:upcoming.filter(b=>byId.get(b.permanentId??b.id)?.bet===b),
    actionFor:(b:BestBet)=>{
      const row=byId.get(b.permanentId??b.id);
      return row&&row.bet===b?previewAction(row):"PASS";
    }};
}
