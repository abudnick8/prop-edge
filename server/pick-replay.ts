// Historical and prospective samples never share a denominator. This module
// reads immutable facts only: no DB, network, article lookups or closing inputs.
import {allocate,central,qualityLeague,ticketGame,type Ticket} from "./pick-identity";
import {decimal,priceCheck,validPrice} from "./ml-pricing";
import {limits,protocol} from "./pick-price";
import type {OriginalPick} from "./pick-evidence";

export type Grade="won"|"lost"|"push"|"pending";
export type Sample=Ticket&{
  at:string; price:number|null; p:number|null; grade:Grade; risk:number;
  missing?:boolean; book?:string|null; marketP?:number|null; close?:number|null; closeAt?:string|null;
};
const mean=(a:number[])=>a.length?a.reduce((s,n)=>s+n,0)/a.length:null;
const probability=(p:unknown):p is number=>typeof p==="number"&&p>0&&p<1;
const round=(n:number)=>Math.round(1e6*n)/1e6;
const order=(a:Sample,b:Sample)=>Date.parse(a.gameTime)-Date.parse(b.gameTime)||Date.parse(a.at)-Date.parse(b.at)||a.id.localeCompare(b.id);
export function capped(rows:Sample[]){
  // Allocate before inspecting results, including unresolved bets. Never
  // reassign a pending ticket's stake to another play after the game.
  const ordered=rows.filter(r=>r.risk>0).sort(order);
  const stakes=allocate(ordered);
  const seen=new Set<string>();
  return ordered.map(r=>{
    const stake=seen.has(r.id)?0:stakes.get(r.id)?.stake??0;
    seen.add(r.id);
    return {...r,risk:stake};
  }).concat(rows.filter(r=>!(r.risk>0)));
}
export function metrics(rows:Sample[]){
  let w=0,l=0,push=0,pending=0,missing=0,taken=0,risk=0,net=0,worse=0,drawdown=0,peak=0;
  const clv:number[]=[],bs:number[]=[],log:number[]=[],pred:number[]=[],actual:number[]=[],paired:number[]=[],lossGain:number[]=[];
  const games=new Set<string>(),all=new Set<string>(),days=new Map<string,{net:number;risk:number}>();
  const bins=Array.from({length:10},(_,i)=>({from:i/10,n:0,p:0,w:0}));
  for(const x of rows.slice().sort(order)){
    const key=ticketGame(x)?.exposure??x.id;
    all.add(key);
    if(x.missing||!validPrice(x.price))missing++;
    if(!validPrice(x.price)||!(x.risk>0&&x.risk<=1)||!(Date.parse(x.at)<Date.parse(x.gameTime)))continue;
    taken++;
    if(x.grade==="pending"){pending++;continue;}
    games.add(key);
    risk+=x.risk;
    const day=central(Date.parse(x.gameTime));
    const group=days.get(day)??{net:0,risk:0};
    days.set(day,group);
    group.risk+=x.risk;
    if(x.grade==="push"){push++;continue;}
    const y=x.grade==="won"?1:0;
    if(y)w++;else l++;
    const profit=x.risk*(decimal(x.price)*y-1);
    group.net+=profit;
    net+=profit;
    const worsePrice=x.price>0&&x.price<105?x.price-205:x.price-5;
    worse+=x.risk*(decimal(worsePrice)*y-1);
    if(probability(x.close)&&x.closeAt&&Date.parse(x.at)<Date.parse(x.closeAt)&&Date.parse(x.closeAt)<Date.parse(x.gameTime))
      clv.push(decimal(x.price)*x.close-1);
    if(probability(x.p)){
      const loss=(p:number)=>-Math.log(y?p:1-p);
      bs.push((x.p-y)**2);log.push(loss(x.p));pred.push(x.p);actual.push(y);
      if(probability(x.marketP)){
        paired.push((x.marketP-y)**2-(x.p-y)**2);
        lossGain.push(loss(x.marketP)-loss(x.p));
      }
      const bin=bins[Math.floor(x.p*10)];
      bin.n++;bin.p+=x.p;bin.w+=y;
    }
  }
  // End-of-day drawdown avoids arbitrary sequencing of simultaneous games.
  let balance=0;
  const series=Array.from(days,([day,d])=>{
    balance+=d.net;peak=Math.max(peak,balance);drawdown=Math.max(drawdown,peak-balance);
    return {day,net:round(balance)};
  });
  const roi=risk?net/risk:null,k=days.size;
  const se=k>1&&roi!=null?Math.sqrt(k/(k-1)*Array.from(days.values()).reduce((s,d)=>s+(d.net-roi*d.risk)**2,0))/risk:null;
  return {n:rows.length,candidates:all.size,taken,coverage:rows.length?taken/rows.length:null,missing,
    games:games.size,w,l,push,pending,rate:w+l?w/(w+l):null,units:round(net),risk:round(risk),roi,
    drawdown:round(drawdown),worse:risk?worse/risk:null,roiLow:se==null?null:roi!-1.96*se,
    closes:clv.length,clv:mean(clv),forecasts:bs.length,brier:mean(bs),logLoss:mean(log),paired:paired.length,
    pairedBrierGain:mean(paired),pairedLogGain:mean(lossGain),predicted:mean(pred),observed:mean(actual),
    calibration:bins.filter(b=>b.n).map(b=>({from:b.from,n:b.n,p:b.p/b.n,actual:b.w/b.n})),series};
}

export type Archive={originals:OriginalPick[];log:any[];props?:any[]};
export function replay({originals,log}:Archive,sport="all",from="0000-01-01",through="9999-12-31"){
  const rows:Sample[]=[],final:Sample[]=[],price:Sample[]=[],withoutConversion:Sample[]=[],totals:Sample[]=[];
  const excluded={duplicate:0,unmatched:0,late:0,dropped:0,unpriced:0,pending:0,invalid:0};
  const seen=new Set<string>();
  for(const o of originals.slice().sort((a,b)=>Date.parse(a.capturedAt)-Date.parse(b.capturedAt))){
    const league=o.sport?.toLowerCase();
    if(!qualityLeague(league)||sport!=="all"&&league!==sport||o.day<from||o.day>through)continue;
    if(seen.has(o.id)){excluded.duplicate++;continue;}
    seen.add(o.id);
    const matched=log.filter(e=>e.permanentId===o.id);
    const e=matched[0],start=Date.parse(o.gameTime);
    if(!o.id||matched.length!==1||e.sport!==o.sport||e.pick!==o.pick||e.matchup!==o.matchup||
      Date.parse(e.gameTime)!==start||e.grade?.market!==o.market||
      (validPrice(Number(e.odds))&&validPrice(o.priceAmerican)&&Number(e.odds)!==o.priceAmerican)||
      (e.grade?.line??null)!==o.line||String(e.grade?.side??e.grade?.pickSide).toLowerCase()!==o.side){
      excluded.unmatched++;continue;
    }
    if(!(Date.parse(o.capturedAt)<start&&Date.parse(e.loggedAt)<start)||central(start)!==o.day){excluded.late++;continue;}
    if(e.dropped){excluded.dropped++;continue;}
    if(!validPrice(o.priceAmerican)){excluded.unpriced++;continue;}
    if(!["won","lost","push","pending"].includes(e.result)){excluded.invalid++;continue;}
    if(e.result==="pending")excluded.pending++;
    const q=o.card?.grade;
    const value=q&&q.market===o.market&&(q.line??null)===o.line&&String(q.side??q.pickSide).toLowerCase()===o.side&&
      (!o.athlete||q.playerName===o.athlete)?o.card?.edge?.model:null;
    const p=value!=null&&probability(value/100)?value/100:null;
    // Original odds, even for a comparison conditional on later advice.
    // A missing or late status is not a recommendation.
    const r:Sample={id:o.id,sport:league,gameTime:o.gameTime,market:o.market,side:o.side,matchup:o.matchup,athlete:o.athlete,
      source:o.source,event:o.event,line:o.line,price:o.priceAmerican,book:o.priceSource,at:o.capturedAt,p,grade:e.result,risk:1,
      homeAway:q?.homeAway};
    rows.push(r);
    if(league==="nba"&&r.market==="total")totals.push(r);
    if(e.boardStatus!=="recommended"||!(Date.parse(e.lastSeenAt)<start&&Date.parse(e.lastSeenAt)>=Date.parse(e.loggedAt)))continue;
    final.push(r);
    // Isolate the arithmetic only. A single archived price is not three
    // provider-timestamped offers and cannot enter the prospective cohort.
    price.push({...r,risk:priceCheck(r.price,p).clears?1:0,missing:p==null});
    const converted=o.market==="ml"&&/-sp-/.test(o.card?.id??e.id??"");
    withoutConversion.push({...r,risk:converted?0:1});
  }
  const last=new Set(final.map(x=>x.id));
  return {protocol,limits,excluded,original:metrics(rows),final:metrics(final),cap:metrics(capped(final)),price:metrics(price),
    direct:metrics(withoutConversion),totals:metrics(totals),withdrawn:metrics(totals.filter(x=>!last.has(x.id))),
    // No attempt to reconstruct a pregame lineup or quote from a box score.
    strict:metrics(final.map(x=>({...x,risk:0,missing:true})))};
}

export function propIdeas(rows:any[],day:string){
  const seen=new Set<string>();let entries=0,w=0,l=0;
  for(const r of rows.slice().sort((a,b)=>Date.parse(a.loggedAt)-Date.parse(b.loggedAt))){
    if(!(Date.parse(r.loggedAt)<Date.parse(r.gameTime))||central(Date.parse(r.gameTime))!==day||!["win","loss"].includes(r.result))continue;
    entries++;
    const key=[day,r.team,r.opponent,r.playerName,r.market,r.pickSide].join("|");
    if(seen.has(key))continue;
    seen.add(key);
    if(r.result==="win")w++;else l++;
  }
  return {entries,ideas:seen.size,w,l,units:null};
}
