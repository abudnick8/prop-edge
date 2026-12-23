import type {TrialRow} from "../shared/smart-trial";
import type {history} from "./smart-history";
import {fair,retail,type Market} from "./smart-signals";
import {settleSide} from "./final-settlement";
type Game=Awaited<ReturnType<typeof history>>[number];
type Final={away:number;home:number};

export function trialRow(g:Game,score:Final|null,now:number):TrialRow{
  const f=g.frames[0],matchup=f.away+" @ "+f.home;
  const locked=new Set<Market>();
  const signals:TrialRow["signals"]=[];
  for(let n=0;n<g.timeline.length;n++){
    const step=g.timeline[n];
    const frame=g.frames[n];
    if(Date.parse(step.at)>now||Date.parse(step.at)>=Date.parse(f.start))continue;
    for(const x of step.signals){
      const m=x.market;
      if(locked.has(m)||!x.minority||x.confirmation?.status==="conflicting")continue;
      const confirmed=x.confirmation?.status==="split confirmed";
      if(!confirmed&&!x.priceSupported)continue;
      const i=x.side==="away"||x.side==="over"?0:1;
      const line=m==="ml"?null:m==="total"?frame.total.current:
        frame.spread.current===null?null:frame.spread.current*(i===0?1:-1);
      if(m!=="ml"&&line===null)continue;
      const refs=retail(frame).filter(b=>m==="ml"||(m==="spread"?b.awayLine===frame.spread.current:b.totalLine===line))
        .map(b=>fair(b[m],i)).filter((p):p is number=>p!==null);
      if(refs.length<3||refs.some(p=>p<=.5))continue;
      const s=frame[m].sides[i];
      const result=score&&now>=Date.parse(f.start)?
        settleSide({grade:{market:m,side:x.side,line},matchup},score.away,score.home):null;
      signals.push({market:m==="ml"?"ML":m,side:m==="total"?x.side:i===0?f.away:f.home,
        line,at:step.at,tickets:s.tickets!,money:s.money!,result:result??"pending",
        reason:[confirmed&&"Independent splits",x.priceSupported&&"Price support",
          x.steamProxy&&"Rapid move",x.reverse&&"Reverse move",x.persistent&&"Persistent"].filter(Boolean).join(" · ")});
      locked.add(m);
    }
  }
  const prices=now>=Date.parse(f.start)?[]:g.pricing.map(p=>{
    const t=g.picks.find(o=>o.id===p.id);
    const pick=[t?.side,t?.market,t?.line].filter(v=>v!=null).join(" ");
    const {action,reason,ask,maxAsk,edge}:Omit<TrialRow["prices"][number],"pick">=p.current;
    return {pick,action,reason,ask,maxAsk,edge};
  });
  return {key:JSON.stringify([f.sport,f.game,f.start,matchup]),sport:f.sport,matchup,start:f.start,
    count:g.frames.length,last:g.lastSeen,signals,prices};
}
