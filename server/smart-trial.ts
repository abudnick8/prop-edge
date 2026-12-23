import {conflict,CONFLICT} from "../shared/signal-conflict";
import type {TrialRow} from "../shared/smart-trial";
import type {history} from "./smart-history";
import {fair,retail,type Market} from "./smart-signals";
import {settleSide} from "./final-settlement";
import {decimal,minute} from "./ml-pricing";
type Game=Awaited<ReturnType<typeof history>>[number];
type Final={away:number;home:number};
function veto(f:Game["frames"][number],x:Game["timeline"][number]["signals"][number]){
  // Never retroactively remove an entry reconstructed from a pre-rule frame.
  if(!f.conflictRule)return false;
  const t=x.trend;
  return conflict(f,x.market)||!!(x.minority&&t&&t.measured>=2&&t.against.length>t.measured/2);
}

export function trialRow(g:Game,score:Final|null,now:number):TrialRow{
  const f=g.frames[0],matchup=f.away+" @ "+f.home;
  const locked=new Set<Market>();
  const signals:TrialRow["signals"]=[];
  const latest=g.frames[g.frames.length-1];
  const currentStep=g.timeline[g.timeline.length-1];
  const prices=now>=Date.parse(f.start)?[]:g.pricing.map(p=>{
    const t=g.picks.find(o=>o.id===p.id);
    const pick=[t?.side,t?.market,t?.line].filter(v=>v!=null).join(" ");
    const {action,reason,ask,maxAsk,edge}:Omit<TrialRow["prices"][number],"pick">=p.current;
    if(t&&currentStep.signals.some(x=>x.market===t.market&&veto(latest,x)))
      return {pick,action:"PASS",reason:CONFLICT,ask,maxAsk,edge,id:p.id};
    return {pick,action,reason,ask,maxAsk,edge,id:p.id};
  });
  for(let n=0;n<g.timeline.length;n++){
    const step=g.timeline[n];
    const frame=g.frames[n];
    if(Date.parse(step.at)>now||Date.parse(step.at)>=Date.parse(f.start))continue;
    for(const x of step.signals){
      const m=x.market;
      if(locked.has(m)||!x.minority||x.confirmation?.status==="conflicting"||veto(frame,x))continue;
      const confirmed=x.confirmation?.status==="split confirmed";
      if(!confirmed&&!x.priceSupported)continue;
      const i=x.side==="away"||x.side==="over"?0:1;
      const line=m==="ml"?null:m==="total"?frame.total.current:
        frame.spread.current===null?null:frame.spread.current*(i===0?1:-1);
      if(m!=="ml"&&line===null)continue;
      const offers=(snapshot:typeof frame)=>retail(snapshot).filter(b=>m==="ml"||
        (m==="spread"?b.awayLine===frame.spread.current:b.totalLine===line))
        .flatMap(b=>{
          const p=fair(b[m],i);
          return p===null?[]:[{p,book:b.name,price:b[m][i]!}];
        }).sort((a,b)=>decimal(b.price)-decimal(a.price)||a.book.localeCompare(b.book));
      const refs=offers(frame);
      if(refs.length<3||refs.some(b=>b.p<=.5))continue;
      const {price,book}=refs[0];
      const fresh=now-Date.parse(latest.at)<5*minute&&Date.parse(latest.at)<=now;
      const live=offers(latest);
      const current=fresh&&now<Date.parse(f.start)?live[0]?.price??null:null;
      const active=currentStep.signals.find(v=>v.market===m&&v.side===x.side);
      const matches=g.picks.filter(o=>o.side===x.side&&o.market===m&&o.line===line);
      const quote=matches.length===1?prices.find(p=>p.id===matches[0].id):undefined;
      const caution=!fresh?"Snapshot over five minutes old":active&&veto(latest,active)?CONFLICT:live.length<3||live.some(b=>b.p<=.5)?
        "Favorite or line no longer confirmed":!active?.minority||active.confirmation?.status==="conflicting"||
        (!active.priceSupported&&active.confirmation?.status!=="split confirmed")?"Pressure no longer confirmed":null;
      const s=frame[m].sides[i];
      const result=score&&now>=Date.parse(f.start)?
        settleSide({grade:{market:m,side:x.side,line},matchup},score.away,score.home):null;
      signals.push({market:m==="ml"?"ML":m,side:m==="total"?x.side:i===0?f.away:f.home,
        id:[f.game,f.start,m,x.side,frame.bucket].join("|"),book,price,current,quote,
        net:result==="won"?decimal(price)-1:result==="lost"?-1:result==="push"?0:null,
        action:now>=Date.parse(f.start)?result?.toUpperCase()??"AWAITING FINAL":
          caution||quote?.action==="PASS"?"PASS NOW":"PAPER PICK",
        note:now>=Date.parse(f.start)?"Entry closed":caution??quote?.reason??"No matching Robinhood quote",
        line,at:step.at,tickets:s.tickets!,money:s.money!,result:result??"pending",
        reason:[confirmed&&"Independent splits",x.priceSupported&&"Price support",
          x.steamProxy&&"Rapid move",x.reverse&&"Reverse move",x.persistent&&"Persistent"].filter(Boolean).join(" · ")});
      locked.add(m);
    }
  }
  const markets=currentStep.signals.filter(x=>!locked.has(x.market)).map(x=>{
    const side=x.side==="away"?f.away:x.side==="home"?f.home:x.side;
    return {name:x.market==="ml"?"ML":x.market,side,gap:x.gap,
      status:veto(latest,x)?"PASS: "+CONFLICT:x.gap===null?"Missing splits":!x.minority?"Below split threshold":
        x.confirmation?.status==="conflicting"?"Conflicting splits":
        !x.priceSupported&&x.confirmation?.status!=="split confirmed"?"Awaiting price support":"No three-book favorite"};
  });
  return {key:JSON.stringify([f.sport,f.game,f.start,matchup]),sport:f.sport,matchup,start:f.start,
    count:g.frames.length,last:g.lastSeen,signals,prices,markets};
}
