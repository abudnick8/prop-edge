import type { BestBet } from "../shared/best-bets-board";
import { fixtureKey, priceCheck, validPrice, type Fixture } from "./ml-evidence";
import { fresh, retailMarket, strategies, version, type Comparison, type Strategy } from "./ml-model";
import { allocate, qualityLeague } from "./pick-identity";
import {supportedSport} from "../shared/matchup";
import { limits } from "./pick-price";
import { db } from "./db";

// No automatic promotion. Each signed-off review must be added by a separate
// reviewed change with the frozen cohort and later confirmation audit attached.
export type Review={
  sport:"nba"|"nfl";strategy:Strategy;version:string;reviewPR:number;
  distinctSettled:number;lastStudyGame:string;confirmationFrom:string;confirmationThrough:string;expires:string;
  confirmationSettled:number;confirmed:boolean;wellCalibrated:boolean;coverageReviewed:boolean;
  winRate:number;roi:number;roiLow:number;worse:number;matchedAdvantage:number;independentCLV:number;
  pairedBrierGain:number;pairedLogGain:number;
};
const reviews:readonly Review[]=[];
export function reviewed(r:Review,now:number){
  return ["nba","nfl"].includes(r.sport)&&strategies.includes(r.strategy)&&r.version===version&&
    Number.isInteger(r.reviewPR)&&r.reviewPR>0&&Number.isInteger(r.distinctSettled)&&r.distinctSettled>=limits.minimumML&&
    Number.isInteger(r.confirmationSettled)&&r.confirmationSettled>0&&
    Date.parse(r.lastStudyGame)<Date.parse(r.confirmationFrom)&&Date.parse(r.confirmationFrom)<=Date.parse(r.confirmationThrough)&&
    Date.parse(r.confirmationThrough)<now&&now<Date.parse(r.expires)&&r.confirmed===true&&r.wellCalibrated===true&&
    r.coverageReviewed===true&&Number.isFinite(r.winRate)&&r.winRate>=limits.minimum&&r.winRate<=1&&
    [r.roi,r.roiLow,r.worse,r.matchedAdvantage,r.independentCLV,r.pairedBrierGain,r.pairedLogGain].every(n=>Number.isFinite(n)&&n>0);
}
export type Frame={id:string;fixture:string;evidence:{game:Fixture;data:Comparison&{captured:string|null;window:string;cutoff?:string}}};
export type Policy={reviews:readonly Review[];frames:Frame[]};
export async function publicPolicy(now:number):Promise<Policy|null>{
  if(process.env.ML_PUBLIC_ENABLED!=="true"||!reviews.length)return null;
  const valid=reviews.filter(r=>reviewed(r,now));
  const off={reviews:valid,frames:[]};
  if(!valid.length||process.env.ML_TRIAL_ENABLED==="false"||!process.env.DATABASE_URL)return off;
  try{
    const {rows}=await db.query(`SELECT DISTINCT ON (fixture) id,fixture,evidence FROM ml_trial_events
      WHERE kind='decision' AND kickoff>clock_timestamp() AND observed<kickoff
      AND observed>clock_timestamp()-interval '10 minutes' ORDER BY fixture,observed DESC,id`);
    return {reviews:valid,frames:rows};
  }catch{return off;}
}
const names:Record<string,string>={fanduel:"FanDuel",draftkings:"DraftKings",betmgm:"BetMGM",williamhill_us:"Caesars",betrivers:"BetRivers"};
function identify(b:BestBet){
  const [away,home]=(b.matchup??"").split(" @ ");
  if(!away||!home||!b.gameTime||!Number.isFinite(Date.parse(b.gameTime)))return null;
  return fixtureKey({sport:b.sport,away,home,start:b.gameTime});
}
export function qualify(bets:BestBet[],policy:Policy,now:number){
  const seen=new Set<string>();
  const stakes=allocate(bets.filter(b=>supportedSport(b.sport.toUpperCase())).map(b=>({
    id:b.id,sport:b.sport,market:b.grade?.market,side:b.grade?.side??b.grade?.pickSide??"",
    gameTime:b.gameTime??"",matchup:b.matchup,athlete:b.grade?.playerName,event:b.grade?.gameId??b.grade?.fixtureId,
    source:b.source,homeAway:b.grade?.homeAway,
  })));
  return bets.flatMap((bet):BestBet[]=>{
    if(bet.watchOnly)return [];
    // Coverage is wider than reviewed league support. No verified game
    // identity, stake or matching review means no offer, not a bypass.
    if(!supportedSport(bet.sport.toUpperCase()))return [bet];
    // Never use the ML approval for a spread, total or player prop. There are
    // no approved reviews for those new studies. Keep them in research.
    if(bet.grade?.market!=="ml"||!stakes.get(bet.id)?.stake)return [];
    const key=identify(bet),side=bet.grade.side;
    if(!key||seen.has(key)||bet.source==="Daily Minimum"||!["home","away"].includes(side))return [];
    if(bets.some(other=>other.grade?.market==="ml"&&identify(other)===key&&other.grade.side!==side))return [];
    const approved=policy.reviews.filter(r=>r.sport===bet.sport.toLowerCase()&&reviewed(r,now));
    const frames=policy.frames.filter(f=>f.fixture===key);
    if(approved.length!==1||frames.length!==1)return [];
    const {game,data:d}=frames[0].evidence;
    if(fixtureKey(game)!==key||!(Date.parse(d.cutoff??game.start)>now)||Date.parse(game.start)<=now||d.version!==approved[0].version||d.side!==side||
       !fresh(d.captured,now,10)||!fresh(d.at,now,10)||Date.parse(d.captured!)>Date.parse(d.at)||
       !d.book||!names[d.book]||!validPrice(d.price)||d.market==null||d.market<=.5)return [];
    const freshBooks=d.books.filter(q=>names[q.book]&&d.books.filter(x=>x.book===q.book).length===1&&
      validPrice(q.home)&&validPrice(q.away)&&fresh(q.updated,now,30)&&Date.parse(q.updated)<=Date.parse(d.captured!));
    const market=retailMarket(freshBooks);
    if(!market||market.side!==side||market.best.book!==d.book||market.price!==d.price)return [];
    const quote=market.best;
    const row=d.rows.find(r=>r.strategy===approved[0].strategy);
    if(!quote||!d.side||quote[d.side]!==d.price||!fresh(quote.updated,now,30)||!row?.eligible||row.action!=="BET"||
       row.p==null||row.p<=.5||row.limit==null||!priceCheck(d.price,row.p).clears)return [];
    const check=priceCheck(d.price,row.p);
    if(check.limit!==row.limit)return [];
    const book=names[d.book],pick=game[d.side]+" ML",price=String(d.price);
    const ct=new Date(d.at).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/Chicago"});
    const text="BET "+pick+" at "+price+" with "+book+". Limit "+row.limit+" or better. Checked "+ct+" CT.";
    const counter=d.sharp==null?"Independent sharp comparison unavailable.":
      "Independent sharp estimate "+(d.sharp*100).toFixed(1)+"%"+(d.sharp<row.p?" is lower than the model.":".");
    seen.add(key);
    return [{...bet,pick,odds:price,reviewPR:approved[0].reviewPR,pregameVerified:true,displayTier:undefined,
      tier:"Strong",rawTier:"Strong",riskUnits:limits.stake,edge:{model:100*row.p,book:100*check.required!,pct:100*(row.p-check.required!)},
      howTo:text,reasons:["Retail favorite at "+(100*d.market).toFixed(1)+"% fair probability.",
        "Win estimate "+(row.p*100).toFixed(1)+"% vs "+(check.required!*100).toFixed(1)+"% break-even. Expected return "+(100*check.ev!).toFixed(1)+"%.",counter,
        ...(bet.matchupDecision?["Matchup: "+bet.matchupDecision.text]:[])],
      mlQuote:{id:frames[0].id,book,updated:quote.updated,checked:d.at,price:d.price,limit:row.limit}}];
  });
}

// A held card may contain a reviewed quote from an earlier refresh. Do
// not reuse it as an offer for a new entry or replacement.
function liveOffer(b:BestBet,now:number){
  const q=b.mlQuote;
  return b.status?.state==="recommended"&&b.grade?.market==="ml"&&["home","away"].includes(b.grade.side)&&
    !!b.permanentId&&!!b.reviewPR&&!!b.howTo&&Date.parse(b.gameTime??"")>now&&!!identify(b)&&
    !!q&&!!q.id&&Object.values(names).includes(q.book)&&validPrice(q.price)&&validPrice(q.limit)&&q.price>=q.limit&&
    fresh(q.checked,now,10)&&fresh(q.updated,now,30)&&Date.parse(q.updated)<=Date.parse(q.checked);
}

// The lock keeps the original ID, pick, odds, tier history and settlement.
// Only replace the advice text. Never infer a sale from a weaker forecast.
export function labelLocked(bets:BestBet[],now:number){
  const offers=bets.filter(x=>qualityLeague(x.sport.toLowerCase())&&!x.watchOnly&&liveOffer(x,now));
  return bets.map(b=>{
    if(!supportedSport(b.sport.toUpperCase())||!b.status)return b;
    if(b.status.state==="started"||Date.parse(b.gameTime??"")<=now)return {...b,howTo:"Game started. Original locked.",status:{...b.status,text:"Game started. Original locked."}};
    if(offers.includes(b)){
      return {...b,status:{...b.status,text:b.howTo+" Max 1u across this game. If already bought, HOLD. Do not add a second ticket."}};
    }
    const game=identify(b),side=b.grade?.side;
    const options=b.grade?.market==="ml"&&game&&["home","away"].includes(side)?offers.filter(x=>
      x.sport===b.sport&&x.permanentId!==b.permanentId&&
      (identify(x)===game?x.grade?.side!==side:x.source===b.source&&x.pick===b.status?.switchTo)):[];
    const replacement=options.length===1?options[0]:null;
    const hold="PASS for a new ticket. No current reviewed price for this bet. If already bought, HOLD. No verified better exit.";
    const text=replacement?hold+" SWITCH only if unbought or exited: "+replacement.howTo+" Never hold both sides.":hold;
    return {...b,tier:b.tier==="Tracking"||b.tier==="Unverified"?b.tier:"Lean" as const,riskUnits:0,howTo:text,status:{...b.status,state:replacement?"switched" as const:"not_recommended" as const,
      reviewedSwitch:!!replacement,
      switchTo:replacement?replacement.pick+" "+replacement.mlQuote!.price+" at "+replacement.mlQuote!.book+" (limit "+replacement.mlQuote!.limit+")":undefined,text}};
  });
}
