import type {Frame,Query} from "./smart-history";
import {club,decimal,minute,validPrice} from "./ml-pricing";

export type Market="ml"|"spread"|"total";
type Book=Frame["books"][number];
export function fair(prices:(number|null)[],side:number){
  const a=prices[side],b=prices[1-side];
  if(!validPrice(a)||!validPrice(b))return null;
  const x=1/decimal(a),sum=x+1/decimal(b);
  return sum>=1-1e-10&&sum<=1.12+1e-10?x/sum:null;
}
export function retail(f:Frame){
  const names=["DraftKings","FanDuel","BetMGM","Caesars","BetRivers","bet365"];
  return f.books.filter(b=>names.includes(b.name)&&f.books.filter(c=>c.name===b.name).length===1);
}
function movement(a:Book,b:Book,m:Market,i:number){
  if(m==="ml"){
    const x=fair(a.ml,i),y=fair(b.ml,i);
    return x===null||y===null?null:(y-x)/.02;
  }
  const key=m==="total"?"totalLine":"awayLine";
  const x=a[key],y=b[key];
  if(x===null||y===null)return null;
  return (y-x)*(m==="total"?1:-1)*(i===0?1:-1)/.5;
}
function moves(old:Frame|undefined,f:Frame,m:Market,i:number){
  if(!old)return null;
  const prior=retail(old);
  const changes=retail(f).flatMap(b=>{
    const a=prior.find(c=>c.name===b.name);
    const delta=a?movement(a,b,m,i):null;
    return delta===null?[]:[{book:b.name,delta}];
  });
  return {measured:changes.length,toward:changes.filter(c=>c.delta>=1-1e-9).map(c=>c.book),
    against:changes.filter(c=>c.delta<=-1+1e-9).map(c=>c.book)};
}
const fixture=(f:Frame)=>[f.sport.toLowerCase(),club(f.away),club(f.home),f.start,"ml"].join("|");
// The aggregate is never a second independent vote. Join two existing, audited
// samples as of capture, including the original Playbook upstream list.
export async function audits(q:Query,frames:Frame[]){
  if(!frames.length||!(await q("SELECT to_regclass('ml_split_audits') AS present",[])).rows[0]?.present)return [];
  return (await q(`SELECT a.fixture,a.stored,a.observed,a.evidence AS data,
    p.evidence#>'{data,books}' AS upstream FROM ml_split_audits a
    LEFT JOIN ml_trial_events p ON p.id=a.evidence#>>'{play,point,id}' AND p.fixture=a.fixture AND p.kind='split'
    WHERE a.fixture=ANY($1::text[]) AND a.version='split-audit-v1' ORDER BY a.stored DESC,a.id DESC`,
    [frames.map(fixture)])).rows;
}
export function confirmation(f:Frame,i:number,rows:any[]){
  const now=Date.parse(f.at),key=fixture(f);
  const r=rows.find(x=>x.fixture===key && new Date(x.stored).getTime()<=now && new Date(x.observed).getTime()<=now);
  const prefix=i===0?"away":"home";
  function gap(p:any){
    const t=p?.[prefix+"Tickets"],h=p?.[prefix+"Money"],at=Date.parse(p?.at);
    return at<=now&&now-at<=30*minute&&[t,h].every(n=>Number.isFinite(n)&&n>=0&&n<=100)?h-t:null;
  }
  const dk=gap(r?.data?.prop?.point),play=gap(r?.data?.play?.point);
  const other=Array.isArray(r?.upstream)&&r.upstream.length>0&&
    r.upstream.every((b:unknown)=>typeof b==="string"&&["fanduel","betmgm","circa","caesars","betrivers","bet365"].includes(club(b)));
  const status=dk===null||play===null?"insufficient sources":
    (dk>=8&&play<=-8)||(play>=8&&dk<=-8)?"conflicting":
    !other?"independence unknown":dk>=8&&play>=8?"split confirmed":"not confirmed";
  return {dk,play,status};
}
export function timeline(frames:Frame[],rows:any[]){
  return frames.map((f,index)=>{
    const now=Date.parse(f.at),prev=frames[index-1];
    const recent=prev&&now>Date.parse(prev.at)&&now-Date.parse(prev.at)<=5*minute?prev:undefined;
    return {at:f.at,signals:(["ml","spread","total"] as const).flatMap(m=>f[m].sides.map((s,i)=>{
      const label=m==="total"?["over","under"][i]:["away","home"][i];
      const opposite=f[m].sides[1-i];
      const valid=(a:number|null,b:number|null)=>a!==null&&b!==null&&Math.abs(a+b-100)<=1;
      const tickets=valid(s.tickets,opposite.tickets);
      const gap=tickets&&valid(s.money,opposite.money)?s.gap:null;
      const strong=(v:typeof s)=>v.gap!==null&&v.gap>=15&&v.tickets!<50&&v.money!>=55;
      const old=prev?.[m].sides[i];
      const changed=old&&old.gap!==null&&(old.tickets!==s.tickets||old.money!==s.money);
      let persistent=false;
      if(gap!==null&&strong(s)&&changed)for(let j=index-1;j>=0;j--){
        const past=frames[j],v=past[m].sides[i],o=past[m].sides[1-i];
        if(!strong(v)||!valid(v.tickets,o.tickets)||!valid(v.money,o.money)||
          Date.parse(frames[j+1].at)-Date.parse(past.at)>5*minute)break;
        if(now-Date.parse(past.at)>=10*minute&&(v.tickets!==s.tickets||v.money!==s.money)){persistent=true;break;}
      }
      const trend=moves(index?frames[0]:undefined,f,m,i),fast=moves(recent,f,m,i);
      const supported=trend&&trend.measured>=2?trend.toward.length>trend.measured/2:null;
      return {market:m,side:label,gap,interest:gap===null?null:gap>=8,
        minority:gap!==null&&strong(s),persistent,
        lateIncrease:!!recent&&gap!==null&&old?.money!=null&&s.money!-old.money>=10&&
          Date.parse(f.start)-Date.parse(recent.at)<=60*minute,
        reversal:gap!==null&&old?.gap!=null&&old.gap>=8&&gap<=-8,
        trend,priceSupported:supported,reverse:tickets&&supported!==null?opposite.tickets!>=60&&supported:null,
        steamProxy:fast&&fast.measured>=3?fast.toward.length>=3&&fast.against.length===0:null,
        fast,confirmation:m==="ml"?confirmation(f,i,rows):null};
    }))};
  });
}
