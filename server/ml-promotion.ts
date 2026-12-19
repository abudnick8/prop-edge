import type { BestBet } from "../shared/best-bets-board";
import { fixtureKey, priceCheck, validPrice, type Fixture } from "./ml-evidence";
import { fresh, strategies, version, type Comparison, type Strategy } from "./ml-model";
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
    Number.isInteger(r.reviewPR)&&r.reviewPR>0&&Number.isInteger(r.distinctSettled)&&r.distinctSettled>=300&&
    Number.isInteger(r.confirmationSettled)&&r.confirmationSettled>0&&
    Date.parse(r.lastStudyGame)<Date.parse(r.confirmationFrom)&&Date.parse(r.confirmationFrom)<=Date.parse(r.confirmationThrough)&&
    Date.parse(r.confirmationThrough)<now&&now<Date.parse(r.expires)&&r.confirmed===true&&r.wellCalibrated===true&&
    r.coverageReviewed===true&&Number.isFinite(r.winRate)&&r.winRate>=.70&&r.winRate<=1&&
    [r.roi,r.roiLow,r.worse,r.matchedAdvantage,r.independentCLV,r.pairedBrierGain,r.pairedLogGain].every(n=>Number.isFinite(n)&&n>0);
}
export type Frame={id:string;fixture:string;evidence:{game:Fixture;data:Comparison&{captured:string|null;window:string}}};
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
  return bets.flatMap((bet):BestBet[]=>{
    if(bet.grade?.market!=="ml")return [bet];
    const key=identify(bet),side=bet.grade.side;
    if(!key||seen.has(key)||bet.source==="Daily Minimum"||!["home","away"].includes(side))return [];
    if(bets.some(other=>other.grade?.market==="ml"&&identify(other)===key&&other.grade.side!==side))return [];
    const approved=policy.reviews.filter(r=>r.sport===bet.sport.toLowerCase()&&reviewed(r,now));
    const frames=policy.frames.filter(f=>f.fixture===key);
    if(approved.length!==1||frames.length!==1)return [];
    const {game,data:d}=frames[0].evidence;
    if(fixtureKey(game)!==key||Date.parse(game.start)<=now||d.version!==approved[0].version||d.side!==side||
       !fresh(d.captured,now,10)||!fresh(d.at,now,10)||Date.parse(d.captured!)>Date.parse(d.at)||
       !d.book||!names[d.book]||!validPrice(d.price)||d.market==null||d.market<=.5)return [];
    const quote=d.books.find(b=>b.book===d.book);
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
    return [{...bet,pick,odds:price,edge:{model:100*row.p,book:100*check.required!,pct:100*(row.p-check.required!)},
      howTo:text,reasons:["Retail favorite at "+(100*d.market).toFixed(1)+"% fair probability.",
        "Win estimate "+(row.p*100).toFixed(1)+"% vs "+(check.required!*100).toFixed(1)+"% break-even. Expected return "+(100*check.ev!).toFixed(1)+"%.",counter],
      mlQuote:{id:frames[0].id,book,updated:quote.updated,checked:d.at,price:d.price,limit:row.limit}}];
  });
}

// The lock keeps the original ID, pick, odds, tier history and settlement.
// Only replace the advice text. Never infer a sale from a weaker forecast.
export function labelLocked(bets:BestBet[],now:number){
  return bets.map(b=>{
    if(b.grade?.market!=="ml"||!b.status)return b;
    if(b.status.state==="started"||Date.parse(b.gameTime??"")<=now)return {...b,howTo:"Game started. Original locked.",status:{...b.status,text:"Game started. Original locked."}};
    if(b.status.state==="recommended"&&b.mlQuote){
      return {...b,status:{...b.status,text:b.howTo+" If already bought, HOLD. Do not add a second ticket."}};
    }
    const replacement=bets.find(x=>x.status?.state==="recommended"&&x.grade?.market==="ml"&&x.mlQuote&&
      (identify(x)===identify(b)||x.pick===b.status?.switchTo)&&Date.parse(x.gameTime??"")>now);
    const hold="PASS on this price. If already bought, HOLD unless a verified net cash-out beats the ticket value plus the buffer.";
    const text=replacement?hold+" SWITCH only if unbought or exited: "+replacement.howTo+" Never hold both sides.":hold;
    return {...b,howTo:text,status:{...b.status,text}};
  });
}
