import {impliedProb} from "./lead-rules";
import type {HuntMetrics} from "./hunt-api";
import type {Idea} from "./hunt-rules";

// Percentages are in points; stakes are simulated dollars. Inputs in grade order.
export type Settlement={day:string;gradedDay:string;units:number;price:number;stake:number;clv:number|null;sharpGap?:number|null};
export type RaiseApproval={level:number;after:number};
export type Open={game:string;stake:number;riskPct:number};
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
export function worseUnits(b:Settlement){
  if(b.units<=0)return b.units;
  return 1/Math.min(1,impliedProb(b.price)+0.02)-1;
}
export function results(bets:Settlement[],stress=false):HuntMetrics{
  let peak=0,units=0,maxDrawdown=0,w=0,l=0,gross=0,equity=10000,high=equity,drawdownPct=0;
  const clv:number[]=[];
  for(const b of bets){
    const u=stress?worseUnits(b):b.units;
    if(b.units>0){w++;gross+=u}else if(b.units<0)l++;
    units+=u;peak=Math.max(peak,units);maxDrawdown=Math.max(maxDrawdown,peak-units);
    equity+=b.stake*u;high=Math.max(high,equity);drawdownPct=Math.max(drawdownPct,100*(high-equity)/high);
    if(b.clv!=null)clv.push(b.clv-(stress?2:0));
  }
  const n=bets.length;
  return {bets:n,w,l,p:n-w-l,winPct:w+l?100*w/(w+l):null,returnPct:n?100*units/n:null,pf:l?gross/l:null,
    maxDrawdown,drawdownPct,units,averageClv:clv.length?sum(clv)/clv.length:null};
}
const eps=1e-9;
const pfAtLeast=(r:HuntMetrics,n:number)=>r.pf==null?r.units>eps:r.pf>=n-eps;
export function accountState(bets:Settlement[],today:string,funded=false,raises:RaiseApproval[]=[]){
  const record=results(bets);
  let account=10000,opening=account,dayLocked=false,rolling=0,lastLoss=0,n=0;
  for(const b of bets){
    rolling+=b.units;
    if(n>=20)rolling-=bets[n-20].units;
    n++;
    if(n>=20&&rolling< -eps)lastLoss=n;
    account+=b.stake*b.units;
    if(b.gradedDay!==today)opening=account;
    else if(account<=opening*0.985+eps)dayLocked=true;
  }
  const first=bets.reduce((d,b)=>b.day<d?b.day:d,today);
  const days=(Date.parse(today)-Date.parse(first))/86400000;
  let riskPct=funded?0.3:0.2,nextRiskPct:number|null=null;
  // Each authorization binds one step to a settled ledger prefix. Any later
  // losing window cancels both authorizations, even after the window rolls off.
  const approved=(level:number,min:number)=>raises.some(r=>r.level===level&&r.after>=min&&r.after>lastLoss&&r.after<=n);
  if(funded&&n>=70&&lastLoss!==n&&pfAtLeast(record,1.4)&&record.drawdownPct<=4+eps){
    if(!approved(0.4,70))nextRiskPct=0.4;
    else{
      riskPct=0.4;
      if(n>=110&&days>=60){
        if(approved(0.5,110))riskPct=0.5;else nextRiskPct=0.5;
      }
    }
  }
  const stake=Math.floor(account*riskPct+1e-8)/100;
  return {account,stake,riskPct,nextRiskPct:dayLocked?null:nextRiskPct,dayLocked,permanent:record.drawdownPct>=6-eps};
}
export function riskBlock(state:ReturnType<typeof accountState>,open:Open[],sameGame:Open[],stopped:boolean){
  if(stopped)return "Engine stopped";
  if(state.permanent||!(state.stake>0)||state.riskPct>0.5)return "Permanent stop: account fell 6% below peak";
  if(state.dayLocked)return "Daily loss limit of 1.5% reached";
  if(open.length>=4)return "Four entries already open";
  if(sum(open.map(o=>o.stake))+state.stake>state.account*0.015+1e-8)return "Open risk would exceed 1.5%";
  if(sum(sameGame.map(o=>o.riskPct))+state.riskPct>0.75+1e-8)return "Combined game risk would exceed 0.75%";
  return null;
}

// Never split an ET game day. Require complete, settled days passed by caller.
export function forwardGate(bets:Settlement[],minGap?:number){
  const sorted=[...bets].sort((a,b)=>a.day.localeCompare(b.day));
  let split=80;
  while(split<sorted.length&&sorted[split-1].day===sorted[split].day)split++;
  if(sorted.length<split+30)return null;
  let end=split+30;
  while(end<sorted.length&&sorted[end-1].day===sorted[end].day)end++;
  const research=bets.filter(b=>b.day<sorted[split].day);
  const hidden=bets.filter(b=>b.day>=sorted[split].day&&b.day<=sorted[end-1].day);
  const a=results(research,true),b=results(hidden,true);
  const trimmed=sum(research.map(worseUnits).sort((x,y)=>y-x).slice(5));
  const gates=[{name:"Research profit factor at least 1.3",pass:pfAtLeast(a,1.3)},
    {name:"Later profit factor at least 1.3",pass:pfAtLeast(b,1.3)},
    {name:"Research drawdown at most 8%",pass:a.drawdownPct<=8+eps},
    {name:"Later drawdown at most 8%",pass:b.drawdownPct<=8+eps},
    {name:"Research positive without five best wins",pass:trimmed>eps}];
  const strict=research.filter(b=>minGap!=null&&b.sharpGap!=null&&b.sharpGap>=1.2*minGap-eps);
  const label="Positive at a 20% stricter gap";
  gates.push(minGap==null?{name:label+": not applicable",pass:true}:
    strict.length<20?{name:label+": not enough bets ("+strict.length+" of 20)",pass:false}:
      {name:label,pass:sum(strict.map(worseUnits))>eps});
  return {research:a,hidden:b,gates,pass:gates.every(g=>g.pass)};
}

export function assessWarnings(idea:Idea,bets:Settlement[],gameDays:string[],entryDays:string[]){
  const days=Array.from(new Set(gameDays)).sort().slice(0,30);
  return idea.premortem.warnings.map(w=>{
    if(!("check" in w))return w;
    let failed:boolean|null=null;
    if(w.check==="clv40"&&bets.length>=40){
      const sample=bets.slice(0,40);
      if(sample.every(b=>b.clv!=null))failed=results(sample).averageClv!<=eps;
    }
    if(w.check==="clusters60"&&bets.length>=60){
      const sample=bets.slice(0,60);
      if(results(sample,true).maxDrawdown>12+eps||sample.filter(b=>b.clv!=null&&b.clv<=-2+eps).length>21)failed=true;
      else if(sample.every(b=>b.clv!=null))failed=false;
    }
    if(w.check==="volume30"&&days.length>=30)failed=entryDays.filter(d=>days.includes(d)).length<15;
    return {...w,assessment:failed==null?"Not yet assessed":failed?"Rejected":"Passed"};
  });
}
