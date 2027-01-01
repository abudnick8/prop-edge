import {MATCHUP_TTL,matchupDay,matchupSeason,teamKey,type Matchup} from "../shared/matchup";
import type {NflDvp,NflPos} from "./nfl-live-data";

export async function optionalReview<T>(read:()=>Promise<T>,ms=3000){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([Promise.resolve().then(read),new Promise<undefined>(resolve=>{
      timer=setTimeout(()=>resolve(undefined),ms);
    })]);
  }catch{return undefined}
  finally{clearTimeout(timer)}
}

export function savedBaseballSlate(result:any,slots:string[]){
  const saved={...result};
  for(const key of slots)saved[key]=result[key]?{...result[key],result:"pending"}:null;
  return saved;
}

/** Exclude static and partial DvP tables, including cached prior seasons. */
export function verifiedPosition(dvp:NflDvp|null,team:string,pos:NflPos,now:number){
  if(!dvp||dvp.season!==matchupSeason("NFL",now))return null;
  const age=now-Date.parse(dvp.computedAt);
  if(!(age>=0&&age<MATCHUP_TTL))return null;
  const rows=Object.values(dvp.teams??{}).map(r=>r?.[pos]);
  if(rows.length!==32||!rows.every(x=>x&&x.observedGames>=4&&x.observedGames===x.games&&
    Number.isInteger(x.rank)&&x.rank>=1&&x.rank<=32&&Number.isFinite(x.ydsPg))||
    new Set(rows.map(x=>x.rank)).size!==32)return null;
  return dvp.teams[team]?.[pos]??null;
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

export function teamBatting(stats:{name:string;displayValue?:string}[]){
  const stat=(label:string)=>stats.find(x=>x.name===label)?.displayValue??"—";
  const obp=stat("onBasePct"),slg=stat("slugAvg");
  return {obp,slg,ops:battingOps({obp,slg})?.toFixed(3)??"—"};
}

/** A book's identifier isn't necessarily the official MLB gamePk. Match
 * both clubs and the start on the Central slate; never reuse a team price. */
export function fixtureMoneylines(game:any,slate:any[],offers:any[]){
  const at=Date.parse(game.gameDate);
  const key=(s:string)=>teamKey("MLB",s??"");
  const home=key(game.teams?.home?.team?.name),away=key(game.teams?.away?.team?.name);
  if(!Number.isFinite(at)||!home||!away||home===away)return null;
  const near=(start:string)=>Math.abs(Date.parse(start)-at)<=15*60_000&&matchupDay(Date.parse(start))===matchupDay(at);
  if(slate.filter(g=>near(g.gameDate)&&key(g.teams?.home?.team?.name)===home&&key(g.teams?.away?.team?.name)===away).length!==1)return null;
  const matches=offers.filter(x=>near(x.commence_time)&&key(x.home_team)===home&&key(x.away_team)===away&&
    (x.gamePk==null||String(x.gamePk)===String(game.gamePk)));
  if(matches.length!==1)return null;
  const outcomes=matches[0].bookmakers?.[0]?.markets?.find((m:any)=>m.key==="h2h")?.outcomes;
  if(!Array.isArray(outcomes)||outcomes.length!==2)return null;
  const quote=(team:string)=>{
    const ml=outcomes.find(x=>key(x.name)===team)?.price;
    if(!Number.isInteger(ml)||Math.abs(ml)<100)return null;
    return {ml,impliedProb:ml>0?100/(ml+100):-ml/(100-ml)};
  };
  const h=quote(home),a=quote(away);
  return h&&a?{home:h,away:a}:null;
}
