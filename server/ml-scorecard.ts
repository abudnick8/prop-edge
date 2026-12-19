import type { Express } from "express";
import { requireOwner } from "./middleware";
import { db } from "./db";
import { decimal, enabled, iso, minute, priceCheck, validPrice, type Fixture, type MLQuery, type Side } from "./ml-evidence";
import { strategies, version, type Comparison, type Strategy } from "./ml-model";

export type Filter={sport:string;strategy:Strategy;book:string;band:string;version:string};
type Event={id:string;fixture:string;observed:Date|string;kind:string;evidence:{game:Fixture;data:any};
  away:number|null;home:number|null;close_at:string|null;close_home:number|null};
type Card={id:string;side:Side;price:number|null;forecast:number|null;state:string};
type Round=Comparison&{originals:Card[];window:string;captured:string|null;sharpMove:number|null;marketMove:number|null};
type Entry={event:Event;book:string|null;side:Side|null;price:number|null;p:number|null;market:number|null;
  bet:boolean;missing:boolean;why:string;id:string;range?:number[]|null};
const avg=(xs:number[])=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const time=(t:Date|string)=>new Date(t).getTime();
export function outcome(e:Entry){
  const {home,away}=e.event;
  if(home==null||away==null||!e.side)return null;
  return home===away?"push":(home>away)===(e.side==="home")?"win":"loss";
}
function rounded(x:number){return Math.round(x*1e6)/1e6;}
export function record(entries:Entry[]){
  let w=0,l=0,push=0,pending=0,passes=0,missing=0;
  const profits:number[]=[],worse:number[]=[],close:number[]=[],brier:number[]=[],logs:number[]=[],bench:number[]=[],benchLog:number[]=[];
  const bins=Array.from({length:10},(_,i)=>({from:i/10,n:0,p:0,w:0}));
  const days=new Map<string,number[]>();
  for(const e of entries){
    const result=outcome(e);
    if(e.missing)missing++;
    if(result&&result!=="push"&&!e.missing&&e.p!=null&&e.market!=null){
      const y=result==="win"?1:0;
      brier.push((e.p-y)**2);bench.push((e.market-y)**2);
      const loss=(p:number)=>-Math.log(Math.max(1e-12,y?p:1-p));
      logs.push(loss(e.p));benchLog.push(loss(e.market));
      const bin=bins[Math.min(9,Math.floor(e.p*10))];bin.n++;bin.w+=y;bin.p+=e.p;
    }
    if(!e.bet||!validPrice(e.price)){passes++;continue;}
    if(!result){pending++;continue;}
    if(result==="push"){push++;continue;}
    const win=result==="win";if(win)w++;else l++;
    const net=win?decimal(e.price)-1:-1;
    const bad=e.price>0&&e.price<105?e.price-205:e.price-5;
    profits.push(net);worse.push(win?decimal(bad)-1:-1);
    const date=new Date(e.event.evidence.game.start).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
    const cluster=days.get(date)??[];cluster.push(net);days.set(date,cluster);
    if(e.event.close_at && time(e.event.close_at)>time(e.event.observed)&&time(e.event.close_at)<Date.parse(e.event.evidence.game.start)&&e.event.close_home!=null){
      const fair=e.side==="home"?e.event.close_home:1-e.event.close_home;
      close.push(fair*decimal(e.price)-1);
    }
  }
  const n=w+l,rate=n?w/n:null,roi=avg(profits),k=days.size;
  const se=k>1?Math.sqrt(k/(k-1)*Array.from(days.values()).reduce((s,group)=>s+group.reduce((d,x)=>d+x-roi!,0)**2,0))/n:null;
  const z=1.96,center=(w+z*z/2)/(n+z*z),width=z*Math.sqrt((rate??0)*(1-(rate??0))*n+z*z/4)/(n+z*z);
  return {w,l,push,pending,passes,missing,games:entries.length,rate,roi,units:rounded(profits.reduce((a,b)=>a+b,0)),
    winInterval:n?[center-width,center+width]:null,roiLow:se!=null?roi!-1.96*se:null,worse:avg(worse),clv:avg(close),closes:close.length,
    forecasts:brier.length,brier:avg(brier),marketBrier:avg(bench),logLoss:avg(logs),marketLog:avg(benchLog),
    calibration:bins.filter(b=>b.n).map(b=>({from:b.from,n:b.n,p:b.p/b.n,actual:b.w/b.n}))};
}
function board(event:Event,card:Card|null):Entry{
  const bad=event.evidence.data.conflict||!card||!validPrice(card.price);
  return {event,book:"original",id:card?.id??event.id,side:card?.side??null,p:card?.forecast??null,price:card?.price??null,
    bet:!bad&&card?.state==="recommended",missing:bad,market:null,why:bad?"No unique priced original":card!.state};
}
function trial(event:Event,strategy:Strategy):Entry{
  const data:Round=event.evidence.data,r=data.rows.find(x=>x.strategy===strategy);
  return {event,id:event.id,book:data.book,side:data.side,price:data.price,p:r?.p??null,market:data.market,
    bet:r?.action==="BET",missing:!r?.eligible,why:r?.reason??"Signal not captured",range:r?.range};
}
function selected(e:Entry,f:Filter){
  if(f.book!=="all"&&e.book!==f.book)return false;
  if(f.band==="all")return true;
  if(!validPrice(e.price))return false;
  return f.band==="light"?e.price>=-150:f.band==="middle"?e.price< -150&&e.price>=-250:e.price< -250;
}
export function summarize(rows:Event[],f:Filter,now:number){
  const byGame=new Map<string,Event[]>();
  for(const r of rows){
    if(r.kind==="decision"&&r.evidence.data.version!==f.version)continue;
    if(r.evidence.game.sport!==f.sport||time(r.observed)>=Date.parse(r.evidence.game.start))continue;
    const g=byGame.get(r.fixture)??[];g.push(r);byGame.set(r.fixture,g);
  }
  const original:Entry[]=[],current:Entry[]=[],first:Entry[]=[],latest:Entry[]=[],market:Entry[]=[];
  const exits:number[]=[],tickets:Entry[]=[];
  const games=Array.from(byGame.values()).map(history=>{
    history.sort((a,b)=>time(a.observed)-time(b.observed)||a.id.localeCompare(b.id));
    const boards=history.filter(r=>r.kind==="board"),decisions=history.filter(r=>r.kind==="decision");
    const game=history[0].evidence.game;
    const pick=(e:Event)=>board(e,e.evidence.data.cards.find((c:Card)=>c.state==="recommended")??null);
    const orig=boards.length?pick(boards[0]):null;
    if(orig){original.push(orig);current.push(pick(boards[boards.length-1]));}
    const seen=new Set<string>();
    for(const b of boards)for(const c of b.evidence.data.cards as Card[])if(!seen.has(c.id)){
      seen.add(c.id);tickets.push({...board(b,c),bet:validPrice(c.price),missing:!validPrice(c.price)});
    }
    const prior=decisions.length?trial(decisions[0],f.strategy):null;
    const last=decisions.length?trial(decisions[decisions.length-1],f.strategy):null;
    if(prior&&last){
      first.push(prior);latest.push(last);
      const m=trial(decisions[0],"market");
      market.push({...m,bet:m.market!=null&&validPrice(m.price),missing:m.market==null});
    }
    const exit=history.find(r=>r.kind==="exit");
    if(exit&&orig&&selected(orig,f))exits.push(exit.evidence.data.net-1);
    if(!last&&!orig)return null;
    const view=last??orig!;
    if(!selected(view,f))return null;
    const d:Round|undefined=last?.event.evidence.data;
    const checked=iso(time(view.event.observed)),active=Date.parse(game.start)>now;
    const stale=!d?.captured||now-Date.parse(d.captured)>10*minute;
    const actionable=active&&!stale&&!!last?.bet;
    const p=last?.p??null;
    const held=last&&orig?.side&&validPrice(orig.price)&&p!=null&&!last.missing?(orig.side===last.side?p:1-p)*decimal(orig.price):null;
    const publicSide=last?.side;
    const why=!last?"Waiting for a fresh trial quote":active&&stale&&last.bet?"Quote expired. Recheck required":last.why;
    const signals=d?.signals;
    return {key:view.event.fixture,game,active,checked,action:active?(actionable?"BET":"PASS"):"FROZEN",
      side:publicSide??null,p,price:last?.price??null,book:last?.book??null,market:last?.market??null,sharp:d?.sharp??null,
      why,held:active&&stale?null:held,range:last?.range,original:orig?.side&&orig.bet?{id:orig.id,side:orig.side,price:orig.price,check:priceCheck(orig.price,orig.p)}:null,
      exit:exit?.evidence.data.net??null,check:priceCheck(last?.price??null,p),prior:prior&&prior.id!==last?.id?{p:prior.p,price:prior.price,side:prior.side,bet:prior.bet}:null,
      result:last?.bet?outcome(last):null,finalAction:last?.bet?"BET":"PASS",marketMove:d?.marketMove??null,sharpMove:d?.sharpMove??null,
      reports:signals?.home&&signals.away?[signals.away.at,signals.home.at]:null,
      split:d?.split?{tickets:publicSide==="home"?d.split.tickets:d.split.awayTickets,money:publicSide==="home"?d.split.money:d.split.awayMoney,at:d.split.providerTime}:null};
  }).filter((x):x is NonNullable<typeof x>=>!!x);
  const filtered=(xs:Entry[])=>xs.filter(e=>selected(e,f));
  const cohort=filtered(first),control=cohort.filter(e=>!e.bet&&!e.missing&&validPrice(e.price)&&["win","loss"].includes(outcome(e)??""));
  const matched:number[]=[],treated:number[]=[];
  for(const e of cohort){
    if(!e.bet||!validPrice(e.price)||!["win","loss"].includes(outcome(e)??""))continue;
    const refs=control.filter(c=>c.price===e.price&&c.book===e.book&&Math.abs(time(c.event.observed)-time(e.event.observed))<=90*1440*minute);
    if(refs.length){matched.push(avg(refs.map(c=>outcome(c)==="win"?decimal(c.price!)-1:-1))!);treated.push(outcome(e)==="win"?decimal(e.price)-1:-1);}
  }
  const live=games.filter(g=>g.active).sort((a,b)=>Date.parse(a.game.start)-Date.parse(b.game.start));
  const recent=games.filter(g=>!g.active).sort((a,b)=>Date.parse(b.game.start)-Date.parse(a.game.start)).slice(0,10);
  return {filter:f,original:record(filtered(original)),current:record(filtered(current)),tickets:record(filtered(tickets)),
    first:record(cohort),latest:record(filtered(latest)),market:record(filtered(market)),
    exits:{count:exits.length,units:rounded(exits.reduce((a,b)=>a+b,0))},matched:{n:matched.length,control:avg(matched),trial:avg(treated)},live,recent};
}
export type Scorecard=ReturnType<typeof summarize>;

export function registerScorecard(app:Express,q:MLQuery=db.query,available=enabled){
  const url="/api/owner/moneyline";
  app.get(url+"/scorecard",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const f:Filter={sport:String(req.query.sport??"nba"),strategy:String(req.query.strategy??"combined") as Strategy,
      book:String(req.query.book??"all"),band:String(req.query.band??"all"),version:String(req.query.version??version)};
    if(!["nba","nfl"].includes(f.sport)||!strategies.includes(f.strategy)||f.version!==version||
       !["all","light","middle","heavy"].includes(f.band)||!["all","original","draftkings","fanduel","betmgm","williamhill_us","betrivers"].includes(f.book)){
      res.status(400).json({error:"Invalid filter"});return;
    }
    if(!available()){res.status(503).json({error:"Private trial is off"});return;}
    try{
      const {rows}=await q(`SELECT e.id,e.fixture,e.kind,e.observed,e.evidence,r.home,r.away,r.close_at,r.close_home
        FROM ml_trial_events e LEFT JOIN ml_trial_results r ON r.fixture=e.fixture
        WHERE e.sport=$1 AND e.kind IN ('board','decision','exit') AND e.observed<e.kickoff`,[f.sport]);
      res.json(summarize(rows,f,Date.now()));
    }catch{res.status(503).json({error:"Trial data unavailable"});}
  });
  app.post(url+"/exit",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const {id,net,confirmed}=req.body??{};
    if(!available()||confirmed!==true||!/^bp_[a-f0-9]{64}$/.test(id)||typeof net!=="number"||!Number.isFinite(net)||net<0||net>100){
      res.status(400).json({error:"Confirm a completed cash-out in units per unit staked"});return;
    }
    try{
      const {rows}=await q(`WITH first_board AS (
        SELECT DISTINCT ON(fixture) fixture,sport,kickoff,evidence FROM ml_trial_events
        WHERE kind='board' AND kickoff>clock_timestamp() AND sport IN ('nba','nfl') ORDER BY fixture,observed,id
      ) INSERT INTO ml_trial_events(id,fixture,sport,kind,observed,kickoff,evidence)
        SELECT fixture||'|exit|first',fixture,sport,'exit',clock_timestamp(),kickoff,
          jsonb_build_object('game', evidence->'game','data',jsonb_build_object('id',$1::text,'net',$2::numeric,'confirmed',true))
        FROM first_board WHERE NOT (evidence->'data'->>'conflict')::boolean AND
          (SELECT card->>'id' FROM jsonb_array_elements(evidence->'data'->'cards') WITH ORDINALITY AS items(card,seq)
           WHERE card->>'state'='recommended' AND card->>'price' IS NOT NULL
           AND $2::numeric <= CASE WHEN (card->>'price')::numeric < 0 THEN 1-100/(card->>'price')::numeric
           ELSE 1+(card->>'price')::numeric/100 END ORDER BY seq LIMIT 1)=$1
          AND NOT EXISTS (SELECT 1 FROM ml_trial_events old WHERE old.kind='exit' AND old.evidence->'data'->>'id'=$1)
        ON CONFLICT DO NOTHING RETURNING id`,[id,net]);
      res.status(rows.length?201:409).json({saved:!!rows.length});
    }catch{res.status(503).json({error:"Cash-out not saved"});}
  });
}
