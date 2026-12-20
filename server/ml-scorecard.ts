import type { Express } from "express";
import { requireOwner } from "./middleware";
import { db } from "./db";
import { decimal, enabled, iso, minute, priceCheck, validPrice, type Fixture, type MLQuery, type Side } from "./ml-evidence";
import { strategies, modelVersion, type Comparison, type Strategy } from "./ml-model";
import { mlbSources, mlbVersion, termResult } from "./mlb-trial-model";
import type { BaseballInputs } from "./mlb-trial-feeds";
import {edgeView} from "./ml-favorite-edge";
import {identity,qualityLeague} from "./pick-identity";

export type Filter={sport:string;strategy:Strategy;book:string;band:string;version:string;terms?:"action"|"listed"};
type Event={id:string;fixture:string;observed:Date|string;stored?:Date|string;kind:string;evidence:{game:Fixture;data:any};
  away:number|null;home:number|null;close_at:string|null;close_home:number|null;
  gamePk?:number;disposition?:"review"|"void"|"settle"};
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
  let w=0,l=0,push=0,pending=0,passes=0,missing=0,voids=0,review=0;
  const profits:number[]=[],worse:number[]=[],close:number[]=[],brier:number[]=[],logs:number[]=[],bench:number[]=[],benchLog:number[]=[];
  const bins=Array.from({length:10},(_,i)=>({from:i/10,n:0,p:0,w:0}));
  const days=new Map<string,number[]>();
  for(const e of entries){
    if(e.event.disposition==="void"){voids++;continue;}
    if(e.event.disposition==="review"){review++;continue;}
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
  return {w,l,push,pending,passes,missing,voids,review,games:entries.length,rate,roi,units:rounded(profits.reduce((a,b)=>a+b,0)),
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
  const data:Round=event.evidence.data,r=data.rows.find(x=>x.strategy===strategy) as
    (Round["rows"][number]&{screen?:boolean})|undefined;
  if(event.evidence.data.conflict&&qualityLeague(event.evidence.game.sport))return {
    event,id:event.id,book:data.book,side:data.side,price:data.price,p:null,market:null,
    bet:false,missing:true,why:"Conflicting sides or game identities"};
  return {event,id:event.id,book:data.book,side:data.side,price:data.price,p:r?.p??null,market:data.market,
    bet:event.evidence.game.sport==="mlb"?r?.screen===true:r?.action==="BET",
    missing:!r?.eligible,why:r?.reason??"Signal not captured",range:r?.range};
}
function selected(e:Entry,f:Filter){
  if(f.book!=="all"&&e.book!==f.book)return false;
  if(f.band==="all")return true;
  if(!validPrice(e.price))return false;
  return f.band==="light"?e.price>=-150:f.band==="middle"?e.price< -150&&e.price>=-250:e.price< -250;
}
// Reconcile in memory only. The later window may itself have a new fixture
// key. Pick one stable group instead of making A and B each other's alias.
function histories(rows:Event[],f:Filter,now:number){
  const byGame=new Map<string,Event[]>();
  for(const r of rows){
    const g=r.evidence.game;
    // NHL and MLB use their own windows; in particular, a baseball recheck
    // is stamped when its feeds return, not at the start of the poll.
    if(g.sport!==f.sport||r.kind==="decision"&&r.evidence.data.version!==f.version||
      !(time(r.observed)<Date.parse(g.start))||qualityLeague(g.sport)&&time(r.observed)>now)continue;
    const key=identity(g)?.exposure??r.fixture;
    const group=byGame.get(key)??[];
    group.push(r);byGame.set(key,group);
  }
  return Array.from(byGame.values()).flatMap<Event[]>(group=>{
    const first=group[0].evidence.game;
    if(!qualityLeague(first.sport)||!identity(first))return [group];
    const decisions=group.filter(r=>r.kind==="decision"&&r.evidence.data.cutoff);
    const starts=group.map(r=>Date.parse(r.evidence.game.start));
    const cut=Math.min(...starts,...decisions.map(r=>Date.parse(r.evidence.data.cutoff)));
    const valid=group.filter(r=>Math.max(time(r.observed),time(r.stored??r.observed))<cut);
    if(!valid.length)return [];
    const verified=decisions.filter(r=>{
      const d=r.evidence.data,o=d.signals?.official;
      return valid.includes(r)&&d.identity&&!d.identity.issue&&o?.id&&o.venue&&o.neutral===false;
    });
    const aliases=new Set(valid.map(r=>r.fixture));
    const linked=verified.some(r=>{
      const keys=new Set([r.fixture,...(r.evidence.data.aliases??[])]);
      return Array.from(aliases).every(k=>keys.has(k));
    });
    const distinct=(read:(d:any)=>unknown)=>new Set(decisions.map(r=>read(r.evidence.data)).filter(Boolean)).size;
    const clash=aliases.size>1&&!linked||Math.max(...starts)-cut>15*minute||
      new Set(valid.map(r=>identity(r.evidence.game)?.ordered)).size>1||
      distinct(d=>d.event)>1||distinct(d=>d.signals?.official?.id)>1||distinct(d=>d.signals?.official?.venue)>1;
    const key=Array.from(aliases).sort()[0];
    return [valid.map(r=>({...r,fixture:key,evidence:{
      game:{...r.evidence.game,start:iso(cut)},data:clash?{...r.evidence.data,conflict:true}:r.evidence.data}}))];
  });
}
export function summarize(rows:Event[],f:Filter,now:number){
  const baseball=f.sport==="mlb";
  const original:Entry[]=[],current:Entry[]=[],first:Entry[]=[],latest:Entry[]=[],market:Entry[]=[];
  const priced:Entry[]=[],common:Event[]=[];
  const arms=Object.keys(mlbSources) as (keyof typeof mlbSources)[];
  const exits:number[]=[],tickets:Entry[]=[];
  const games=histories(rows,f,now).map(history=>{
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
      // A missed early window remains the first decision. Show the first
      // priced round separately, never the first round to clear the hurdle.
      const quoted=baseball?decisions.find(e=>!trial(e,"market").missing):undefined;
      if(quoted)priced.push(trial(quoted,f.strategy));
      const m=trial(quoted??decisions[0],"market");
      market.push({...m,bet:m.market!=null&&validPrice(m.price)&&(!baseball||!m.missing),missing:m.market==null||(baseball&&m.missing)});
      if(baseball){
        const together=decisions.find(e=>arms.every(k=>k==="agreement"||!trial(e,k).missing));
        if(together)common.push(together);
      }
    }
    const exit=history.find(r=>r.kind==="exit"&&orig&&r.evidence.data.id===orig.id);
    if(exit&&orig&&selected(orig,f))exits.push(exit.evidence.data.net-1);
    if(!last&&!orig)return null;
    const view=baseball&&f.book==="original"&&orig?orig:last??orig!;
    if(!selected(view,f))return null;
    const d:Round|undefined=last?.event.evidence.data;
    const checked=iso(time(last?.event.observed??view.event.observed)),active=Date.parse(game.start)>now;
    const quoted=d?.books?.find(q=>q.book===d.book)?.updated;
    const expires=Math.min(Date.parse(game.start),Date.parse(d?.captured??"")+10*minute,
      quoted?Date.parse(quoted)+30*minute:Infinity);
    const stale=!d?.captured||Date.parse(d.captured)>now||!(now<expires);
    const nhl=game.sport==="nhl";
    const actionable=!baseball&&!nhl&&active&&!stale&&!!last?.bet;
    const p=last?.p??null;
    const held=last&&orig?.bet&&orig.side&&validPrice(orig.price)&&p!=null&&!last.missing?(orig.side===last.side?p:1-p)*decimal(orig.price):null;
    const publicSide=last?.side;
    const why=!last?"Waiting for a fresh trial quote":active&&stale&&last.bet?"Quote expired. Recheck required":last.why;
    const signals=d?.signals;
    const data=baseball?last?.event.evidence.data:null;
    const research=data?{gamePk:last?.event.gamePk,context:data.inputs as BaseballInputs|null,edge:edgeView(data.edge),
      splitRecent:data.split?.recent===true,gap:data.gap as number|null,screen:last?.bet===true,
      disposition:last?.event.disposition}:null;
    return {key:view.event.fixture,game,active,checked,expires:Number.isFinite(expires)?iso(expires):null,
      action:active?(actionable?"BET":"PASS"):"FROZEN",
      side:publicSide??null,p,price:last?.price??null,book:last?.book??null,market:last?.market??null,sharp:d?.sharp??null,
      why,hockey:signals?.hockey??null,held:baseball||nhl||active&&stale?null:held,research,range:last?.range,original:orig?.side&&orig.bet?{id:orig.id,side:orig.side,price:orig.price,check:priceCheck(orig.price,orig.p)}:null,
      exit:exit?.evidence.data.net??null,check:priceCheck(last?.price??null,p),prior:prior&&prior.id!==last?.id?{p:prior.p,price:prior.price,side:prior.side,bet:prior.bet}:null,
      result:last?.bet?outcome(last):null,finalAction:!baseball&&!nhl&&last?.bet?"BET":"PASS",marketMove:d?.marketMove??null,sharpMove:d?.sharpMove??null,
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
    ...(baseball?{priced:record(filtered(priced)),common:arms.map(k=>({name:mlbSources[k],
      stats:record(filtered(common.map(e=>trial(e,k))))}))}:{}),
    exits:{count:exits.length,units:rounded(exits.reduce((a,b)=>a+b,0))},matched:{n:matched.length,control:avg(matched),trial:avg(treated)},live,recent};
}
export type Scorecard=ReturnType<typeof summarize>;

// Original ticket terms are not supplied by the odds feed. Keep originals
// visible but never settle one using a hypothetical action/listed filter.
export async function baseballEvents(q:MLQuery,f:Filter):Promise<Event[]>{
  const {rows}=await q(`SELECT a.*,g.status,g.evidence AS grade FROM mlb_trial_frames a
    LEFT JOIN mlb_trial_grades g USING(game_pk) WHERE a.version=$1
    AND a.observed<a.kickoff AND a.stored<a.kickoff ORDER BY a.observed,a.id`,[f.version]);
  const events:Event[]=[],ids=new Map<string,number>(),cutoffs=new Map<number,number>();
  for(const row of rows){
    const {grade,evidence,game_pk:pk}=row;
    if(pk!==evidence.official.gamePk||evidence.game.sport!=="mlb")continue;
    if(grade?.first){
      cutoffs.set(pk,time(grade.first));
      if(Math.max(time(row.observed),time(row.stored))>=time(grade.first))continue;
    }
    if(ids.has(row.fixture)&&ids.get(row.fixture)!==pk)ids.set(row.fixture,0);
    else ids.set(row.fixture,pk);
    const disposition=row.status==="review"?"review":row.status==="final"?
      termResult(f.terms??"action",evidence.data.players.starters,grade.starters):undefined;
    const settled=disposition==="settle";
    events.push({id:row.id,kind:"decision",gamePk:pk,fixture:"mlb:gamePk:"+pk,observed:row.observed,evidence,disposition,
      home:settled?grade.home:null,away:settled?grade.away:null,
      close_at:settled?grade.closeAt:null,close_home:settled?grade.closeHome:null});
  }
  if(ids.size){
    const originals=await q(`SELECT id,kind,fixture,observed,stored,evidence FROM ml_trial_events WHERE sport='mlb'
      AND kind IN ('board','exit') AND observed<kickoff AND fixture=ANY($1::text[])`,[Array.from(ids.keys())]);
    for(const r of originals.rows){
      const pk=ids.get(r.fixture);
      if(pk&&Math.max(time(r.observed),time(r.stored))<(cutoffs.get(pk)??Infinity))
        events.push({...r,gamePk:pk,fixture:"mlb:gamePk:"+pk,disposition:"review",
        home:null,away:null,close_home:null,close_at:null});
    }
  }
  return events;
}

export function registerScorecard(app:Express,q:MLQuery=db.query,available=enabled){
  const url="/api/owner/moneyline";
  app.get(url+"/scorecard",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const sport=String(req.query.sport??"nba"),mlb=sport==="mlb";
    const f:Filter={sport,strategy:String(req.query.strategy??(mlb?"market":sport==="nhl"?"news":"combined")) as Strategy,
      book:String(req.query.book??"all"),band:String(req.query.band??"all"),version:String(req.query.version??(mlb?mlbVersion:modelVersion(sport)))};
    if(mlb)f.terms=String(req.query.terms??"action") as Filter["terms"];
    const validModel=mlb?f.version===mlbVersion&&Object.hasOwn(mlbSources,f.strategy)&&["action","listed"].includes(f.terms!):
      ["nba","nfl","nhl"].includes(f.sport)&&strategies.includes(f.strategy)&&f.version===modelVersion(f.sport)&&
      (sport!=="nhl"||["news","market","sharp"].includes(f.strategy));
    if(!validModel||
       !["all","light","middle","heavy"].includes(f.band)||!["all","original","draftkings","fanduel","betmgm","williamhill_us","betrivers"].includes(f.book)){
      res.status(400).json({error:"Invalid filter"});return;
    }
    if(!available()){res.status(503).json({error:"Private trial is off"});return;}
    try{
      if(mlb){res.json(summarize(await baseballEvents(q,f),f,Date.now()));return;}
      const {rows}=await q(`SELECT e.id,e.fixture,e.kind,e.observed,e.stored,e.evidence,r.home,r.away,r.close_at,r.close_home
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
        SELECT DISTINCT ON(fixture) fixture,sport,kickoff,evidence,observed FROM ml_trial_events
        WHERE kind='board' AND sport IN ('nba','nfl','mlb','nhl') ORDER BY fixture,observed,id
      ), original AS (
        SELECT b.*,c.card FROM first_board b CROSS JOIN LATERAL (
          SELECT card FROM jsonb_array_elements(b.evidence->'data'->'cards') WITH ORDINALITY AS items(card,seq)
          WHERE card->>'state'='recommended' AND card->>'price' IS NOT NULL ORDER BY seq LIMIT 1
        ) c WHERE c.card->>'id'=$1 AND NOT (b.evidence->'data'->>'conflict')::boolean
        ORDER BY b.observed,b.fixture LIMIT 1
      ), deadline AS (
        SELECT o.*,LEAST(o.kickoff,(
          SELECT min(LEAST(d.kickoff,(d.evidence#>>'{data,cutoff}')::timestamptz))
          FROM ml_trial_events d WHERE d.sport=o.sport AND d.kind='decision' AND
            (d.fixture=o.fixture OR (d.evidence#>'{data,aliases}') ? o.fixture)
        )) AS cutoff FROM original o
      ) INSERT INTO ml_trial_events(id,fixture,sport,kind,observed,kickoff,evidence)
        SELECT $1::text||'|exit|first',fixture,sport,'exit',clock_timestamp(),cutoff,
          jsonb_build_object('game', evidence->'game','data',jsonb_build_object('id',$1::text,'net',$2::numeric,'confirmed',true))
        FROM deadline WHERE clock_timestamp()<cutoff AND
          $2::numeric <= CASE WHEN (card->>'price')::numeric < 0 THEN 1-100/(card->>'price')::numeric
           ELSE 1+(card->>'price')::numeric/100 END
          AND NOT EXISTS (SELECT 1 FROM ml_trial_events old WHERE old.kind='exit' AND old.evidence->'data'->>'id'=$1)
        ON CONFLICT DO NOTHING RETURNING id`,[id,net]);
      res.status(rows.length?201:409).json({saved:!!rows.length});
    }catch{res.status(503).json({error:"Cash-out not saved"});}
  });
}
