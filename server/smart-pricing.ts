import type {Frame,Query} from "./smart-history";
import {fair,retail,type Market} from "./smart-signals";
import {minute} from "./ml-pricing";

export type Ticket={id:string,event:string,sport:string,gameTime:string,capturedAt:string,
  side:string,market:string,line:number|null,matchup:string,athlete:string|null};
type Receipt={pick_id:string,received:string|Date,reading:any};
const watch=(reason:string)=>({action:"WATCH ONLY",reason});
const pass=(reason:string)=>({action:"PASS",reason});
const cents=(x:number)=>Number.isFinite(x)&&x>=0&&x<100&&Math.abs(x*100-Math.round(x*100))<1e-8;
const fresh=(ms:number,at:number)=>ms<=at&&at-ms<5*minute;
const received=(r:Receipt)=>new Date(r.received).getTime();

export async function receipts(q:Query,ids:string[]):Promise<Receipt[]>{
  if(!ids.length||!(await q("SELECT to_regclass('best_bet_rh_quotes') AS present",[])).rows[0]?.present)return [];
  return (await q(`SELECT pick_id,received,reading FROM best_bet_rh_quotes
    WHERE pick_id=ANY($1::text[]) ORDER BY received DESC,seq DESC`,[ids])).rows;
}

export function comparePrice(o:Ticket,f:Frame|undefined,r:Receipt|undefined,at:number){
  if(!(Date.parse(o.capturedAt)<=at&&at<Date.parse(o.gameTime)))return pass("Outside pregame window");
  if(!r||!fresh(received(r),at))return watch("Fresh Robinhood quote missing");
  const a=r.reading,t=a?.target;
  if(!t||r.pick_id!==o.id||received(r)<Date.parse(o.capturedAt)||
    (["id","event","sport","market","line","side","gameTime","matchup","capturedAt","athlete"] as const)
      .some(k=>o[k]!==t[k])||o.athlete!=null||!a.contract||!["Yes","No"].includes(a.outcome)||
    a.source!=="Robinhood · owner reported"||![a.ask,a.bid,a.fee].every(cents)||a.bid>a.ask||a.ask<=0||
    Math.round(a.ask*100)+Math.round(a.fee*100)!==Math.round(a.cost*100))return pass("Quote or contract mismatch");
  if(!f||!fresh(Date.parse(f.at),at))return watch("Fresh book comparison missing");
  if(o.event!==f.game||o.gameTime!==f.start||o.sport!==f.sport||o.matchup!==f.away+" @ "+f.home)
    return pass("Fixture mismatch");
  const m=o.market as Market;
  const i=(m==="total"?["over","under"]:["away","home"]).indexOf(o.side);
  if(i<0||!["ml","spread","total"].includes(m)||(m==="ml"?o.line!==null:
    (o.line===null||!Number.isInteger(o.line*2)||Number.isInteger(o.line))))
    return pass("Unsupported or push-sensitive terms");
  const refs=retail(f).flatMap(b=>{
    const line=m==="ml"?null:m==="total"?b.totalLine:b.awayLine===null?null:b.awayLine*(i===0?1:-1);
    const p=fair(b[m],i);
    return line===o.line&&p!==null?[{book:b.name,p}]:[];
  }).sort((a,b)=>a.p-b.p);
  if(refs.length<3)return watch("Need three exact two-sided books");
  if(refs.some(b=>b.p<=.5))return pass("Not a unanimous favorite");
  const mid=refs.length/2;
  const fairPct=50*(refs[Math.floor(mid)].p+refs[Math.ceil(mid)-1].p);
  const cost=(Math.round(a.ask*100)+Math.round(a.fee*100))/100;
  const edge=fairPct-cost;
  const maxAsk=Math.floor(Math.min(70,fairPct-5)-a.fee+1e-9);
  const decision=cost>70?pass("Above 70 cent all-in cap"):edge>10+1e-9?pass("Outlier: verify contract"):
    edge<5-1e-9?pass("Below five points after fees"):{action:"PAPER ONLY",reason:"Price screen only"};
  return {...decision,ask:a.ask,bid:a.bid,fee:a.fee,cost,edge,fairPct,maxAsk:maxAsk>0?maxAsk:null,
    bookAt:f.at,quoteAt:r.received,books:refs.map(b=>b.book)};
}

// Evaluate every receipt using only frames already stored at that instant.
// Current views use the most recent receipt, never the most favorable one.
export function priceHistory(o:Ticket,frames:Frame[],stored:Map<Frame,number>,all:Receipt[],now:number){
  const quotes=all.filter(r=>r.pick_id===o.id&&received(r)<=now);
  const asOf=(at:number)=>frames.findLast(f=>Date.parse(f.at)<=at&&(stored.get(f)??Infinity)<=at);
  const entries=quotes.map(r=>({received:r.received,decision:comparePrice(o,asOf(received(r)),r,received(r))}));
  const last=quotes[0],current=asOf(now);
  const changed=last&&current&&frames.some(f=>Date.parse(f.at)>received(last)&&Date.parse(f.at)<=now&&
    (o.market==="spread"&&f.spread.current!==(o.side==="home"?-o.line!:o.line)||
    o.market==="total"&&f.total.current!==o.line));
  return {version:"rh-paper-v1",id:o.id,entries,current:changed&&now<Date.parse(o.gameTime)?
    watch("Line changed: refresh quote"):comparePrice(o,current,last,now)};
}
