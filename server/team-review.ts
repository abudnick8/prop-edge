import {MATCHUP_TTL,matchupSeason,type Matchup} from "../shared/matchup";
import type {NflDvp,NflPos} from "./nfl-live-data";

/** Exclude static and partial DvP tables, including cached prior seasons. */
export function verifiedPosition(dvp:NflDvp|null,team:string,pos:NflPos,now:number){
  if(!dvp||dvp.season!==matchupSeason("NFL",now))return null;
  const age=now-Date.parse(dvp.computedAt);
  const x=dvp.teams[team]?.[pos];
  if(!(age>=0&&age<MATCHUP_TTL)||!x||!(x.observedGames>=4&&x.observedGames===x.games)||
    !Number.isInteger(x.rank)||x.rank<1||x.rank>32||!Number.isFinite(x.ydsPg))return null;
  return x;
}

/** Replace the old offense-minus-offense term, never add a second bonus.
 * These are the original confidence-score caps, not a verdict gate. */
export function scoringContribution(m:Matchup,side:"home"|"away"){
  if(m.status!=="ok"||!m.projected)return 0;
  const gap=m.projected.margin*(side==="home"?1:-1);
  if(m.sport==="NFL")return gap>=7?10:gap>=3?6:gap<=-7?-8:gap<=-3?-4:0;
  if(m.sport==="MLB")return gap>=.8?8:gap>=.3?4:gap<=-.8?-6:0;
  return 0;
}

type Ranks=Record<"QB"|"WR"|"RB",number>;
/** Original position bands, but compare each team against the same test.
 * The half-difference stays inside the previous positional budget. */
export function positionalContribution(pick:Ranks|null,opp:Ranks|null){
  const facing=(d:Ranks)=>(d.QB<=8?-4:d.QB>=25?5:0)+(d.WR<=6?-3:d.WR>=24?4:0)+(d.RB<=5?-2:d.RB>=26?3:0);
  return pick&&opp?Math.max(-9,Math.min(12,Math.trunc((facing(opp)-facing(pick))/2))):0;
}

export function realStat(x:unknown){
  if(typeof x!=="number"&&(typeof x!=="string"||!x.trim()))return null;
  const n=Number(x);return Number.isFinite(n)&&n>=0?n:null;
}
export function battingOps(stat:any){
  const obp=realStat(stat?.obp),slg=realStat(stat?.slg);
  return obp===null||slg===null||obp>1||slg>4?null:obp+slg;
}
export function opposingStaff(era:number,baseline:number){
  return (era-baseline)*.15;
}
