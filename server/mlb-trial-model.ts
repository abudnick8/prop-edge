import type { Fixture, Side } from "./ml-evidence";
import { club, iso, minute, priceCheck } from "./ml-pricing";
import { adjust, fresh, median, retailMarket, type Quote } from "./ml-model";
import type { BaseballInputs } from "./mlb-trial-feeds";
import type { Official } from "./ml-propline-match";

export const mlbVersion="mlb-research-v1";
export const mlbSources={
  market:"Retail consensus", form:"MLB form + availability", sharp:"Pinnacle + Circa",
  split:"Retail + PropLine", combined:"MLB + PropLine", agreement:"MLB + recent PropLine"
} as const;
// Fitted on MLB openers, 2021 and 2022 only. The 2023 holdout did NOT
// beat the market. No baseball strategy is approved to issue a ticket.
const weights=[.038818743550193616,-.04734726981393725,.01148714636965856,-.04243286410962431];
export function sharpHome(books:Quote[]){
  const pair=["pinnacle","circasports"].map(k=>books.find(b=>b.book===k));
  return pair.every(Boolean)?median(pair.map(b=>b!.fair)):null;
}
export function linkedSplit(row:any,official:Official,game:Fixture & {event:string},snapshot:string,books:Quote[],now:number){
  const d=row?.evidence,dk=books.find(b=>b.book==="draftkings");
  if(!dk||row.reason!=="captured"||d?.provider!=="PropLine"||d.book!=="draftkings"||d.market!=="moneyline"||
    d.version!=="propline-capture-v1"||d.game?.sport!=="mlb"||d.game.event!==game.event||d.odds?.snapshot!==snapshot||
    Date.parse(d.game.start)!==Date.parse(game.start)||Date.parse(d.providerStart)!==Date.parse(game.start)||
    ![game.home,game.away].every((team,i)=>club(team)===club((i?d.game.away:d.game.home)??""))||
    d.official?.gamePk!==official.gamePk||d.official.gameNumber!==official.gameNumber||
    d.official.homeId!==official.homeId||d.official.awayId!==official.awayId||d.official.gameType!=="R"||
    d.home?.teamId!==official.homeId||d.away?.teamId!==official.awayId||
    dk.home!==d.home.price||dk.away!==d.away.price||!fresh(d.sourceUpdated,now,30)||!fresh(d.received,now,30)||
    !(Date.parse(d.sourceUpdated)<=Date.parse(d.fetched)&&Date.parse(d.fetched)<=Date.parse(d.received)&&
      Date.parse(d.received)<=Date.parse(d.checked)&&Date.parse(d.checked)<=now)||
    ![d.home,d.away].every(s=>Date.parse(s.lastChange)>0&&Date.parse(s.lastChange)<=Date.parse(d.fetched)&&
      [s.tickets,s.handle].every(x=>Number.isFinite(x)&&x>=0&&x<=100))||
    Math.abs(d.home.tickets+d.away.tickets-100)>1||Math.abs(d.home.handle+d.away.handle-100)>1)return null;
  return {source:"PropLine",id:row.id,providerTime:d.sourceUpdated,received:d.received,tickets:d.home.tickets,
    money:d.home.handle,awayTickets:d.away.tickets,awayMoney:d.away.handle,
    recent:[d.home,d.away].every(s=>fresh(s.lastChange,now,30))};
}
export function baseballComparison(books:Quote[],inputs:BaseballInputs|null,split:ReturnType<typeof linkedSplit>,now:number,stop:string|null){
  const offer=retailMarket(books),side:Side|null=offer?.side??null,price=offer?.price??null;
  const probability=(h:number|null)=>h==null||!side?null:side==="home"?h:1-h;
  const market=probability(offer?.market??null),sharp=probability(sharpHome(books));
  const form=inputs?.form;
  const baseball=offer&&form?probability(adjust(offer.market,weights,[form.margin,form.rest])):null;
  const gap=!split||!side?null:side==="home"?split.money-split.tickets:split.awayMoney-split.awayTickets;
  const rows=(Object.keys(mlbSources) as (keyof typeof mlbSources)[]).map(strategy=>{
    const team=["form","combined","agreement"].includes(strategy);
    const publicData=["split","combined","agreement"].includes(strategy);
    // Gaps are sample filters, not probabilities. Never apply the Playbook or NFL coefficients.
    const p=team?baseball:strategy==="sharp"?sharp:market;
    const check=priceCheck(price,p);
    const missing=stop||(!offer?"Need a favorite and three fresh retail moneylines":
      team&&(!inputs||!fresh(inputs.checked,now,10))?"Fresh baseball checks missing":
      team&&inputs?.reason?inputs.reason:
      strategy==="sharp"&&sharp==null?"Need both independent sharp books":
      publicData&&!split?"No verified PropLine observation for this quote":
      strategy==="agreement"&&!split?.recent?"Both selections must have changed in 30 minutes":
      p==null?"Estimate unavailable":null);
    const rejected=publicData&&!(gap!=null&&gap>0)?"Favorite handle does not exceed ticket share":
      p==null||p<=.5||!check.clears?"Below the 2% research threshold":null;
    return {strategy,source:mlbSources[strategy],p,...check,eligible:!missing,screen:!missing&&!rejected,
      action:"PASS" as const,reason:missing||rejected||"Research threshold met, not validated for betting"};
  });
  return {version:mlbVersion,side,book:offer?.best.book??null,market,price,sharp,books,split,rows,baseball,
    at:iso(now),inputs,gap,terms:"unconfirmed",paperTerms:"full-game action",signals:null};
}

// Only an unambiguous full-length final can settle the research benchmark.
// A listed-pitcher ticket additionally requires both starters to match.
export function settlement(g:any,reference:any,feed:any){
  const o:Official=reference.official;
  if(!g||g.gamePk!==o.gamePk||g.gameNumber!==o.gameNumber||g.gameType!=="R"||
    "mlb:"+g.teams?.home?.team?.id!==o.homeId||"mlb:"+g.teams?.away?.team?.id!==o.awayId||
    Date.parse(g.gameDate)!==Date.parse(reference.game.start)||g.scheduledInnings!==9||
    g.rescheduledFrom||g.rescheduleDate||g.resumeDate||g.resumedFrom||g.isSuspended)return "review";
  const state=g.status?.detailedState;
  if(["Postponed","Cancelled","Canceled","Suspended","Game Over","Delayed"].includes(state))return state==="Game Over"||state==="Delayed"?"wait":"review";
  if(g.status?.abstractGameState!=="Final")return "wait";
  if(state!=="Final"||g.isTie||!(g.linescore?.currentInning>=9))return "review";
  if(!feed)return "wait";
  const box=feed.liveData?.boxscore?.teams,score=feed.liveData?.linescore,gd=feed.gameData;
  const plate=feed.liveData?.plays?.allPlays?.[0];
  const first=Date.parse(Array.isArray(plate?.playEvents)?plate.playEvents.find((e:any)=>e?.isPitch===true)?.startTime:undefined);
  if(feed.gamePk!==o.gamePk||gd?.game?.gameNumber!==o.gameNumber||gd.game.type!=="R"||
    gd.status?.detailedState!=="Final"||gd.datetime?.officialDate!==g.officialDate||
    Date.parse(gd.datetime?.dateTime)!==Date.parse(g.gameDate)||
    score?.currentInning!==g.linescore.currentInning||!Number.isFinite(first)||
    Math.abs(first-Date.parse(g.gameDate))>6*60*minute)return "review";
  for(const s of ["away","home"]){
    const runs=g.teams[s].score;
    if(!Number.isInteger(runs)||runs<0||gd.teams?.[s]?.id!==g.teams[s].team.id||
      runs!==score.teams?.[s]?.runs||runs!==g.linescore.teams?.[s]?.runs)return "review";
  }
  if(g.teams.home.score===g.teams.away.score)return "review";
  return {home:g.teams.home.score,away:g.teams.away.score,first:iso(first),
    starters:[box?.away?.pitchers?.[0]??null,box?.home?.pitchers?.[0]??null]};
}
export function termResult(terms:string,listed:number[],actual:number[]){
  if(terms==="action")return "settle";
  if(terms!=="listed"||![listed,actual].every(p=>p?.length===2&&p.every(x=>Number.isSafeInteger(x)&&x>0)))return "review";
  return listed.every((id,i)=>id===actual[i])?"settle":"void";
}
