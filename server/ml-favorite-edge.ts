import {median, fresh, type Quote, type Inputs} from "./ml-model";
import {priceCheck, validPrice} from "./ml-pricing";
import type {Side} from "./ml-evidence";

export const edgeVersion="favorite-edge-v1";
export const positiveGap=(money:number,tickets:number)=>money>tickets;
export type Sample={event:string;bookEvent?:string;at:string;homeTickets:number;awayTickets:number;
  homeMoney:number;awayMoney:number};
type News={checked:string|null;status:string[];starters?:string;lineups?:string};
type Input={fixture:string;event:string;snapshot:string|null;at:string;captured:string|null;cutoff:string;
  window:string;books:Quote[];side:Side|null;price:number|null;market:number|null;
  p:number|null;eligible:boolean;screen:boolean;why:string;news:News;prop:Sample|null;play:Sample|null};
export function playerNews(signals:Inputs|null):News{
  const status=(["away","home"] as const).flatMap(side=>
    (signals?.[side]?.players??[]).map(p=>side+":"+p.name+":"+p.status.toLowerCase())).sort();
  return {checked:signals?.checked??null,status,...(signals?.hockey?{starters:JSON.stringify([signals.hockey.away,signals.hockey.home])}:{})};
}
const retail=["draftkings","fanduel","betmgm","williamhill_us","betrivers"];
const time=(s:string|null)=>s?Date.parse(s):NaN;
function usable(i:Input){
  return !!i.snapshot&&!!i.side&&validPrice(i.price)&&fresh(i.captured,time(i.at),10)&&time(i.at)<time(i.cutoff);
}
function price(i:Input,key:string,side:Side){
  const matches=i.books.filter(b=>b.book===key);
  const q=matches[0];
  if(matches.length!==1||!fresh(q.updated,time(i.at),30)||time(q.updated)>time(i.captured)||
    !validPrice(q.home)||!validPrice(q.away)||!(q.fair>0&&q.fair<1))return null;
  return {p:side==="home"?q.fair:1-q.fair,updated:q.updated};
}
function movement(i:Input,early:Input|null,side:Side){
  if(!early||!usable(early)||early.window!=="early"||i.window!=="late"||early.snapshot===i.snapshot||
    !(time(early.at)<time(i.captured)))return null;
  // Freeze the common panel. Adding a shop or changing the best offer cannot create a move.
  const panel=retail.flatMap(key=>{
    const a=price(early,key,side),b=price(i,key,side);
    return a&&b&&time(a.updated)<time(b.updated)?[{key,from:a.p,to:b.p}]:[];
  });
  if(panel.length<3)return null;
  return {books:panel.map(x=>x.key),move:median(panel.map(x=>x.to))!-median(panel.map(x=>x.from))!};
}
function share(s:Sample|null,i:Input,side:Side){
  if(!s||!s.event||!fresh(s.at,time(i.at),30)||
    ![s.homeTickets,s.awayTickets,s.homeMoney,s.awayMoney].every(v=>Number.isFinite(v)&&v>=0&&v<=100)||
    Math.abs(s.homeTickets+s.awayTickets-100)>1||Math.abs(s.homeMoney+s.awayMoney-100)>1)return null;
  const tickets=side==="home"?s.homeTickets:s.awayTickets,money=side==="home"?s.homeMoney:s.awayMoney;
  return {tickets,money,gap:money-tickets};
}
function same(i:Input,p:Input|null){
  return p&&p.fixture===i.fixture&&p.event===i.event&&p.cutoff===i.cutoff&&time(p.at)<time(i.at)?p:null;
}
export function evaluate(i:Input,early:Input|null=null,previous:Input|null=null){
  const prior=same(i,previous),open=same(i,early);
  const notices:string[]=[];
  if(prior){
    if(prior.news.starters!==i.news.starters)notices.push("Starter changed");
    if(prior.news.lineups!==i.news.lineups)notices.push("Batting order changed");
    if(prior.news.status.length&&i.news.status.length&&JSON.stringify(prior.news.status)!==JSON.stringify(i.news.status))
      notices.push("Player report changed");
  }
  if(!usable(i)||!i.side)return {version:edgeVersion,input:i,notices,read:null};
  const side=i.side,move=movement(i,open,side);
  const pin=price(i,"pinnacle",side),circa=price(i,"circasports",side);
  const confirms=pin&&circa?[pin,circa].every(b=>b.p>.5&&priceCheck(i.price,b.p).clears):null;
  const check=priceCheck(i.price,i.p);
  const newsOK=i.eligible&&fresh(i.news.checked,time(i.at),10);
  const edge=newsOK&&check.ev!=null&&check.required!=null&&i.p!=null?i.p-check.required:null;
  const value=edge==null?null:edge>0&&i.p!>.5&&check.clears&&i.screen;
  // Compare the same team over the same interval as the common market panel.
  // A forecast revision is not evidence that a specific injury caused it.
  const priorP=open?.eligible&&open.p!=null&&open.side&&fresh(open.news.checked,time(open.at),10)?
    (open.side===side?open.p:1-open.p):null;
  const forecastMove=move&&priorP!=null&&edge!=null?i.p!-priorP:null;
  const relativeMove=move&&forecastMove!=null?forecastMove-move.move:null;
  function test(k:"prop"|"play"){
    const s=i[k],a=open?.[k],current=share(s,i,side);
    const start=open&&a&&s&&a.event===s.event&&a.bookEvent===s.bookEvent&&time(a.at)<time(s.at)?
      share(a,open,side):null;
    const reverse=!move||!start||!current||start.tickets===50||current.tickets===50||
      (start.tickets>50)!==(current.tickets>50)?null:
      Math.abs(move.move)>1e-9&&(start.tickets<50?move.move>0:move.move<0);
    const toward=reverse==null?null:reverse&&move!.move>0;
    const gap=current?positiveGap(current.money,current.tickets):null;
    const why=value===null?i.why:!value?"Forecast fails the 2% price or player scenario test":
      confirms===null?"Need both sharp books":!confirms?"Sharp books do not both clear the price":
      gap===null?"No verified split":!gap?"Money does not exceed tickets":
      toward===null?"Need matched early and closing evidence with a stable public majority":
      !toward?"No reverse move toward the favorite":null;
    return {current,gap,reverse,toward,combined:why===null,why};
  }
  return {version:edgeVersion,input:i,notices,read:{market:i.market,p:newsOK?i.p:null,
    required:check.required,ev:edge==null?null:check.ev,limit:edge==null?null:check.limit,edge,value,
    forecastMove,relativeMove,move,pinnacle:pin?.p??null,circa:circa?.p??null,confirms,prop:test("prop"),play:test("play")}};
}
export type Edge=ReturnType<typeof evaluate>;
export function edgeView(edge?:Edge){
  if(edge?.version!==edgeVersion)return null;
  const {notices,read,input}=edge;
  return {notices,read,checked:input.news.checked,why:input.why};
}
export function savedInput(edge?:Edge){
  return edge?.version===edgeVersion?edge.input:null;
}
