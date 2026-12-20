import {club,decimal,hurdle,iso,priceCheck,validPrice} from "./ml-pricing";
import {fresh,median} from "./ml-model";
import type {Fixture} from "./ml-evidence";
import {saleBuffer} from "../shared/ticket-guidance";

export const protocol="pick-quality-v1";
export const limits={minimum:.70,goal:.80,minimumML:300,stake:1,ev:hurdle,saleBuffer};
export const shops:Record<string,string>={draftkings:"DraftKings",fanduel:"FanDuel",betmgm:"BetMGM",
  williamhill_us:"Caesars",betrivers:"BetRivers"};
export type Offer={
  book:string;event:string;market:string;player:string|null;line:number|null;
  // First = home for moneyline, over for props/totals. Both sides at identical terms.
  first:number;second:number;updated:string|null;received:string;
};
export type Terms=Pick<Offer,"market"|"line"|"player"|"event">;
export type Estimate=Terms&{p:number;at:string;low:number;high:number;model:string};
const time=(s:unknown)=>typeof s==="string"&&/(Z|[+-]\d\d:\d\d)$/i.test(s)&&Number.isFinite(Date.parse(s))?s:null;
const same=(t:Terms,q:Terms)=>!!t.event&&t.event===q.event&&t.line===q.line&&t.market===q.market&&t.player===q.player;
const fair=(q:Offer)=>1/decimal(q.first)/(1/decimal(q.first)+1/decimal(q.second));
function sane(q:Offer){
  const overround=1/decimal(q.first)+1/decimal(q.second);
  return validPrice(q.first)&&validPrice(q.second)&&overround>=.99999&&overround<=1.12;
}
export function eligibleQuotes(t:Terms,offers:Offer[],at:number){
  return offers.filter(q=>same(t,q)&&sane(q)&&q.book&&
    offers.filter(o=>same(t,o)&&o.book===q.book).length===1&&
    fresh(time(q.received),at,10)&&fresh(time(q.updated),at,30)&&Date.parse(q.updated!)<=Date.parse(q.received));
}
export function marketView(t:Terms,offers:Offer[],at:number){
  const quotes=eligibleQuotes(t,offers,at);
  const retail=quotes.filter(q=>Object.hasOwn(shops,q.book));
  const refs=quotes.filter(q=>q.book==="pinnacle"||q.book==="circasports");
  return {retail,market:retail.length>=3?median(retail.map(fair)):null,sharp:refs.length===2?median(refs.map(fair)):null};
}
export function worstPrice(p:number){
  if(!Number.isFinite(p)||p<=0||p>=1)return null;
  return p>.51?-Math.floor(100*p/(1+hurdle-p)+1e-9):Math.ceil(100*((1+hurdle)/p-1)-1e-9);
}
// A study screen is NOT approval. This function never authorizes a public bet.
export function screen(t:Terms,offers:Offer[],forecast:Estimate|null,at:number,cutoff:number,stop:string|null=null){
  const {retail,market,sharp}=marketView(t,offers,at),ml=t.market==="ml";
  const valid=forecast&&!!forecast.model&&same(t,forecast)&&fresh(time(forecast.at),at,10)&&
    0<forecast.low&&forecast.low<=forecast.p&&forecast.p<=forecast.high&&forecast.high<1;
  const validLine=ml?t.line===null&&t.player===null:typeof t.line==="number"&&t.line>0&&t.line%1===.5&&
    (t.market==="total"?t.player===null:!!t.player&&!!t.market);
  // Start with the market favorite. Props and totals can favor either direction.
  // Ties and integer lines require a separate push model.
  const pFirst=valid?forecast.p:null;
  const direction=market!=null&&market!==.5?market:pFirst;
  const directionKnown=direction!=null&&direction!==.5;
  const first=directionKnown&&direction>.5;
  const side=ml?(first?"home":"away"):(first?"over":"under");
  const priceOf=(q:Offer)=>first?q.first:q.second;
  const best=directionKnown?retail.slice().sort((a,b)=>decimal(priceOf(b))-decimal(priceOf(a))||a.book.localeCompare(b.book))[0]:undefined;
  const p=pFirst==null?null:first?pFirst:1-pFirst,price=best?priceOf(best):null;
  const low=valid?(first?forecast.low:1-forecast.high):null;
  const high=valid?(first?forecast.high:1-forecast.low):null;
  const check=priceCheck(price,p);
  const rest=retail.filter(q=>q!==best);
  const independent=median(rest.map(fair));
  const missing=!(at<cutoff)?"Pregame cutoff passed":stop||(!validLine?"Missing line or push estimate":
    !valid?"No fresh forecast for these exact terms":retail.length<3?"Need three fresh two-sided retail quotes":
    (market===.5||!best||independent==null||(fair(best)-.5)*(market!-.5)<=0||(independent-.5)*(market!-.5)<=0)?
      "No clear market favorite":null);
  const why=missing||(p==null||p<=.5?"Forecast does not support this side":
    !check.clears?"Return below 2%":!priceCheck(price,low).clears||low!<=.5?"One prior game changes the decision":null);
  return {...t,at:iso(at),cutoff:iso(cutoff),book:best?.book??null,price,side,quotes:retail.length,
    directionKnown,
    marketP:market==null||independent==null?null:first?independent:1-independent,sharp:sharp==null?null:first?sharp:1-sharp,
    providerAt:best?.updated??null,captured:best?.received??null,
    p,low,high,ev:check.ev,required:check.required,limit:low==null?null:worstPrice(low),
    missing:!!missing,pass:!!why,reason:why??"Clears the 2% paper test; validation pending"};
}
export type Screen=ReturnType<typeof screen>;

export function gameMarkets(game:Fixture,snap:any):Offer[]{
  if(!snap?.event_id||snap.sport!==game.sport||+new Date(snap.commence_time)!==Date.parse(game.start)||
    !snap.home_team||!snap.away_team||club(snap.home_team)!==club(game.home)||club(snap.away_team)!==club(game.away)||
    !snap.captured_at||!(+new Date(snap.captured_at)<Date.parse(game.start))||!Array.isArray(snap.bookmakers))return [];
  const out:Offer[]=[];
  for(const b of snap.bookmakers){
    if(!b?.key||!Array.isArray(b.markets)||snap.bookmakers.filter((x:any)=>x?.key===b.key).length!==1)continue;
    for(const m of b.markets){
      if(!["h2h","totals"].includes(m?.key)||m.outcomes?.length!==2||b.markets.filter((x:any)=>x?.key===m.key).length!==1)continue;
      const ml=m.key==="h2h";
      const read=(name:string)=>m.outcomes.find((q:any)=>typeof q?.name==="string"&&club(q.name)===club(name));
      const a=read(ml?game.home:"Over"),z=read(ml?game.away:"Under");
      if(!a||!z||(ml?a.point!=null||z.point!=null:!Number.isFinite(a.point)||a.point!==z.point))continue;
      out.push({book:b.key,event:String(snap.event_id),market:ml?"ml":"total",line:ml?null:a.point,player:null,
        first:a.price,second:z.price,updated:time(m.lastUpdate??b.lastUpdate),received:iso(+new Date(snap.captured_at))});
    }
  }
  return out;
}

// Read the other books already delivered in the single Linemate response.
// A fetch timestamp cannot replace a missing provider timestamp.
export function propBooks(row:any,received:number) {
  const offers:Offer[]=[];
  for(const [name,raw] of Object.entries(row?.books??{})){
    const b:any=raw,over=b?.over?.current,under=b?.under?.current;
    if(!over||!under||!Number.isFinite(over.value)||over.value!==under.value)continue;
    const book=name==="caesars"?"williamhill_us":name;
    const times=[over,under].map(v=>time(v.updatedAt??v.updated_at??v.timestamp??b.updatedAt));
    const updated=times.every(t=>t&&Date.parse(t)<=received)?iso(Math.min(...times.map(t=>Date.parse(t!)))):null;
    offers.push({book,event:String(row.game?.id??row.gameId??row.eventId??""),player:row.player?.fullName??null,market:row.name,
      line:over.value,first:over.odds?.american,second:under.odds?.american,received:iso(received),updated});
  }
  return offers;
}
