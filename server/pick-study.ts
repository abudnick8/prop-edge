import type {Fixture} from "./ml-evidence";
import {fresh,type Comparison} from "./ml-model";
import {iso,minute,validPrice} from "./ml-pricing";
import {identity,allocate,qualityLeague,clubKey,ticketGame,type Observation} from "./pick-identity";
import {basketball,playerKey,type Basketball,type Projection} from "./pick-models";
import {nflCases,type FootballFeeds} from "./pick-nfl";
import {gameMarkets,marketView,protocol,screen,type Offer,type Terms,type Screen} from "./pick-price";
import {capped,metrics,type Grade,type Sample} from "./pick-replay";
import {settleSide} from "./final-settlement";

export type SplitPoint={line:number;over:number;under:number;overMoney:number;underMoney:number;
  providerAt:string|null;captured:string;source:"Action Network"};
export type Watch={providerId:string|null;conflict:boolean;total:SplitPoint|null;cards:Sample[];observed?:string;removed?:boolean};
export type Decision=Comparison&{event:string|null;window:"early"|"late";slot:string;cutoff:string;
  conflict:boolean;identity:{issue:string|null;starts:string[];sources:Omit<Observation,"game">[]}|null};
export type DecisionRow={id:string;evidence:{game:Fixture;data:Decision};snap:any;watch:Watch|null;seed?:Watch|null};
type Candidate={id:string;team:string|null;playerId:string|null;decision:Screen;risk:number;
  values:Record<string,number>;offers:Offer[];inputs?:unknown;originalOver?:number|null};
export type Frame={protocol:string;decision:string;event:string|null;official:string|null;at:string;cutoff:string;
  window:"early"|"late";game:Fixture;issues:string|null;total:SplitPoint|null;lineups:Basketball|null;
  rows:Candidate[];watch:Sample[];seed?:{ticket:Sample;point:SplitPoint}|null;providerId?:string|null};

// A saved board price is observational evidence only. Neither its capture
// time nor the odds feed's moneyline clock establishes an executable total.
export function initialTotal(w:Watch|null|undefined,cut:number){
  const point=w?.total;
  if(!w?.providerId||w.conflict||!point||!(Date.parse(point.captured)<=cut-30*minute))return null;
  const eligible=w.cards.filter(x=>x.market==="total"&&x.line===point.line&&x.event===w.providerId&&
    ["under","over"].includes(x.side)&&x.sport.toLowerCase()==="nba"&&validPrice(x.price)&&
    x.book&&x.book!=="Line Movement board"&&x.at===point.captured&&
    (gap(point,x.side,x.line)??0)>=20);
  return eligible.length===1?{point,ticket:eligible[0]}:null;
}

// Pick the most widely quoted total, not whichever alternate tested best.
export function totalTerms(event:string,offers:Offer[],at:number):Terms{
  const terms=(line:number|null)=>({market:"total",player:null,event,line});
  const lines=Array.from(new Set(offers.filter(o=>o.market==="total"&&o.line!=null).map(o=>o.line!)));
  const count=(line:number)=>marketView(terms(line),offers,at).retail.length;
  lines.sort((a,b)=>count(b)-count(a)||a-b);
  return terms(lines[0]??null);
}

export function freezeStudy(r:DecisionRow,nba:Basketball|null,feeds:FootballFeeds|null,at:number):Frame|null{
  const {game:g,data:d}=r.evidence;
  const key=identity(g),signals=d.signals,official=signals?.official;
  const cutoff=Date.parse(d.cutoff);
  if(!key||!qualityLeague(g.sport)||!(at<cutoff&&cutoff<=Date.parse(g.start))||!(Date.parse(d.at)<=at))return null;
  const watch=r.watch&&!r.watch.removed&&fresh(r.watch.observed,at,10)?r.watch:null;
  const watched=watch?.cards.filter(x=>fresh(x.at,at,10)&&ticketGame(x)?.ordered===key.ordered)??[];
  const issues=d.identity?.issue??(d.conflict||watch?.conflict?"Opposing sides or conflicting game identity":
    !official?.id||!official.venue||official.neutral==null||!(Date.parse(official.start)>=cutoff&&Date.parse(official.start)<=cutoff+15*minute)||
      !fresh(signals?.checked,at,10)?"Schedule, venue or cutoff not verified":null);
  const offers=gameMarkets(g,r.snap).filter(x=>x.event===d.event);
  const rows:Candidate[]=[];
  const add=(terms:Terms,book:Offer[],p:Projection,team:string|null=null,playerId:string|null=null,inputs?:unknown,originalOver?:number|null)=>{
    const id=[key.ordered,terms.player??"",terms.market].join("|");
    const decision=screen(terms,book,p.estimate,at,cutoff,issues||p.reason);
    rows.push({id,team,playerId,decision,risk:0,values:p.values,offers:book.filter(x=>x.market===terms.market),inputs,originalOver});
  };
  const event=d.event??"";
  const ml:Terms={event,player:null,line:null,market:"ml"};
  if(g.sport==="nba"){
    const lineup=nba&&nba.espnId===official?.id?nba:null;
    add(ml,offers,basketball(ml,lineup,at,cutoff));
    const terms=totalTerms(event,offers,at);
    add(terms,offers,basketball(terms,lineup,at,cutoff));
  }else{
    // Keep the existing NFL team/news forecast as the moneyline control.
    // A passing-yards projection cannot stand in for it, or vice versa.
    const news=d.rows.find(x=>x.strategy==="news");
    const p=news?.p==null||!d.side?null:d.side==="home"?news.p:1-news.p;
    add(ml,offers,{estimate:p==null?null:{...ml,p,low:p,high:p,at:d.at,model:d.version},
      reason:news?.eligible?null:news?.reason??"Team and injury inputs missing",values:{}});
    const props=nflCases(g,signals,feeds,at,cutoff);
    for(const x of props)add(x.terms,x.offers,x.projection,x.team,x.playerId,
      {context:x.inputs,unavailable:x.unavailable,bookPlayer:x.bookPlayer,script:x.script},x.originalOver);
    if(!props.length)add({event:"",market:"Player props",line:null,player:null},[],
      {estimate:null,reason:"No verified NFL player feed for this game",values:{}});
  }
  const tickets=rows.filter(x=>!x.decision.pass).map(x=>({
    id:x.id,sport:g.sport,gameTime:d.cutoff,market:x.decision.market,side:x.decision.side,athlete:x.decision.player,
    matchup:g.away+" @ "+g.home,event:x.decision.event,
  }));
  const stakes=allocate(tickets);
  for(const row of rows){
    const s=stakes.get(row.id);
    if(rows.filter(o=>o.id===row.id).length!==1||s?.reason){
      row.decision.pass=true;row.decision.missing=true;row.decision.reason=s?.reason??"Duplicate player market";
    }else if(s)row.risk=s.stake;
  }
  const point=watch?.total;
  const seed=initialTotal(r.seed,cutoff);
  return {protocol,decision:r.id,event:d.event,official:official?.id??null,at:iso(at),cutoff:d.cutoff,
    game:g,window:d.window,issues,lineups:nba,rows,watch:watched,
    providerId:watch?.providerId??null,
    seed:seed&&seed.ticket.event===watch?.providerId&&ticketGame(seed.ticket)?.ordered===key.ordered&&Date.parse(seed.ticket.at)<at?seed:null,
    total:point&&fresh(point.captured,at,10)?point:null};
}

export type Final={away:number;home:number;event:string;props:Record<string,number>};
export type ResultRow={frame:Frame;result:Final|null;close?:any};
export function playerToken(team:string,player:string,market:string){
  return JSON.stringify([clubKey("nfl",team)??team,playerKey(player),market]);
}
export function grade(r:Sample,actual:Final|null,team:string|null):Grade{
  if(!actual)return "pending";
  if(!r.athlete)return settleSide({grade:r},actual.away,actual.home)??"pending";
  if(!team||typeof r.line!=="number"||!["over","under"].includes(r.side))return "pending";
  const value=actual.props[playerToken(team,String(r.athlete),r.market)];
  if(!Number.isFinite(value))return "pending";
  return value===r.line?"push":(value>r.line)===(r.side==="over")?"won":"lost";
}
function reference(g:Fixture,d:Screen,close:any,cutoff:string){
  if(d.player||!close?.is_close||close.event_id!==d.event)return null;
  const time=+new Date(close.captured_at);
  if(!(Date.parse(d.at)<time&&time<Date.parse(cutoff)))return null;
  const books=gameMarkets(g,close).filter(q=>q.updated&&Date.parse(q.updated)>Date.parse(d.at));
  const {sharp}=marketView(d,books,time);
  return sharp==null?null:{close:["over","home"].includes(d.side)?sharp:1-sharp,closeAt:iso(time)};
}
const gap=(point:SplitPoint|null,side:string,line:number|null)=>{
  if(!point||line!==point.line)return null;
  return side==="over"?point.overMoney-point.over:point.underMoney-point.under;
};

// Score the probability even when no executable odds were supplied. There
// are no stakes, units or ROI here. Each original comparison uses the same
// player, posted line, side and final as the new forecast.
type Forecast={market:string;p:number;y:number;old:number|null;priced:boolean};
function predictionScores(rows:Forecast[]){
  const markets=Array.from(new Set(rows.map(x=>x.market)));
  return markets.map(market=>{
    const sample=rows.filter(x=>x.market===market);
    const paired=sample.filter(x=>x.old!=null);
    const n=sample.length;
    const brier=sample.reduce((sum,x)=>sum+(x.p-x.y)**2,0)/n;
    const gain=paired.length?paired.reduce((sum,x)=>sum+(x.old!-x.y)**2-(x.p-x.y)**2,0)/paired.length:null;
    return {market,n,unpriced:sample.filter(x=>!x.priced).length,brier,paired:paired.length,gain};
  });
}

// Each protocol has one first and one final observation per game. Those
// cohorts are compared, never added. Results cannot select the window.
export function forward(input:ResultRow[],now:number){
  const groups=new Map<string,ResultRow[]>();
  for(const r of input){
    const f=r.frame,key=identity(f.game)?.exposure;
    if(!key||f.protocol!==protocol||!(Date.parse(f.at)<Date.parse(f.cutoff)&&Date.parse(f.at)<=now))continue;
    const family=groups.get(key)??[];
    family.push(r);groups.set(key,family);
  }
  const first:Sample[]=[],last:Sample[]=[],uncapped:Sample[]=[],raw:Sample[]=[],hold:Sample[]=[],withdraw:Sample[]=[];
  const forecasts:Forecast[]=[];
  let clockedPairs=0;
  const reasons=new Map<string,number>();
  const games=Array.from(groups.values()).flatMap(list=>{
    const cut=Math.min(...list.map(r=>Date.parse(r.frame.cutoff)));
    const valid=list.filter(r=>Date.parse(r.frame.at)<cut).sort((a,b)=>Date.parse(a.frame.at)-Date.parse(b.frame.at));
    if(!valid.length)return [];
    const early=valid.filter(r=>r.frame.window==="early"),late=valid.filter(r=>r.frame.window==="late");
    const latest=late[0]??early[0];
    const stop=early.length>1||late.length>1||new Set(list.map(r=>r.frame.official).filter(Boolean)).size>1||
      new Set(list.map(r=>r.frame.providerId).filter(Boolean)).size>1||
      new Set(list.map(r=>r.frame.lineups?.gameId).filter(Boolean)).size>1||
      new Set(list.map(r=>r.frame.event).filter(Boolean)).size>1||new Set(list.map(r=>identity(r.frame.game)?.ordered)).size>1;
    const evaluate=({frame:f,result,close}:ResultRow)=>{
      const actual=result&&f.official&&result.event===f.official&&cut<=now&&!stop?result:null;
      return f.rows.map(x=>{
        const d=x.decision;
        const s:Sample={id:x.id,sport:f.game.sport,market:d.market,athlete:d.player,line:d.line,side:d.side,
          event:d.event,matchup:f.game.away+" @ "+f.game.home,gameTime:iso(cut),at:f.at,price:d.price,
          book:d.book,marketP:d.marketP,p:d.p,risk:stop?0:x.risk,grade:"pending",missing:d.missing||stop,
          ...reference(f.game,d,close,iso(cut))};
        if(d.directionKnown)s.grade=grade(s,actual,x.team);
        return s;
      });
    };
    const prior=early.length?evaluate(early[0]):[];
    first.push(...prior);
    const recent=evaluate(latest),{frame:f}=latest;
    if(late.length){
      last.push(...recent);
      uncapped.push(...recent.map(x=>({...x,risk:x.risk>0?1:0})));
      const result=latest.result?.event===f.official&&!stop&&cut<=now?latest.result:null;
      for(const x of f.watch){
        raw.push({...x,risk:stop?0:x.risk,gameTime:iso(cut),grade:grade(x,result,x.homeAway?x.matchup?.split(" vs ")[0]??null:null)});
      }
      for(let i=0;i<recent.length;i++){
        const s=recent[i];
        const row=f.rows[i];
        if(f.issues||s.p==null||!["won","lost"].includes(s.grade)||f.rows.filter(x=>x.id===s.id).length!==1||
          (s.market!=="ml"&&!(typeof s.line==="number"&&s.line%1===.5)))continue;
        forecasts.push({market:s.market,p:s.p,y:s.grade==="won"?1:0,priced:!s.missing,
          old:row.originalOver==null?null:s.side==="over"?row.originalOver:1-row.originalOver});
      }
      // Use the first qualifying board observation, not an early h2h-only
      // odds pull. Compare new-entry filters at the original terms. A changed
      // line, fixture or missing split cannot answer this paired question.
      const seed=f.seed;
      if(!f.issues&&!stop&&seed&&f.total&&seed.ticket.event===f.providerId&&
        Date.parse(seed.ticket.at)<=cut-30*minute&&Date.parse(seed.ticket.at)<Date.parse(f.total.captured)&&
        Date.parse(f.total.captured)<cut&&fresh(f.total.captured,Date.parse(f.at),10)){
        const x=seed.ticket;
        const start=gap(seed.point,x.side,x.line??null),end=gap(f.total,x.side,x.line??null);
        if(start!=null&&start>=20&&end!=null&&validPrice(x.price)&&x.book){
          const ticket={...x,gameTime:iso(cut),grade:grade(x,result,null),risk:1};
          hold.push(ticket);withdraw.push({...ticket,risk:end>=20?1:0});
          if(seed.point.providerAt&&f.total.providerAt&&Date.parse(seed.point.providerAt)<Date.parse(f.total.providerAt))clockedPairs++;
        }
      }
    }
    const rows=recent.map((s,i)=>{
      const {decision:d,values,offers}=f.rows[i];
      const posted=offers.find(o=>o.book==="draftkings"&&o.line===s.line);
      const reason=stop?"Conflicting match records":d.reason;
      if(late.length&&!s.risk)reasons.set(reason,(reasons.get(reason)??0)+1);
      const before=prior.find(x=>x.id===s.id&&x.line===s.line);
      const value=before?.p==null?null:before.side===s.side?before.p:1-before.p;
      return {id:s.id,market:s.market,player:s.athlete,side:s.side,line:s.line,risk:s.risk,
        book:s.book,price:s.price,p:s.p,required:d.required,ev:d.ev,limit:d.limit,quotes:d.quotes,missing:s.missing,
        reason,values,grade:s.grade,captured:d.captured,providerAt:d.providerAt,low:d.low,high:d.high,
        directionKnown:d.directionKnown,postedAt:posted?.received??null,
        prior:late.length?value:null};
    });
    rows.sort((a,b)=>b.risk-a.risk||Number(a.missing)-Number(b.missing)||Number(b.market==="Pass Yds O/U")-Number(a.market==="Pass Yds O/U"));
    return [{key:identity(f.game)!.ordered,away:f.game.away,home:f.game.home,cutoff:iso(cut),checked:f.at,
      window:f.window,rows,issues:stop?"Ambiguous fixture":f.issues,total:f.total,confirmed:f.lineups?.confirmedAt??null}];
  });
  games.sort((a,b)=>Date.parse(b.checked)-Date.parse(a.checked));
  const byMarket=Array.from(new Set(last.map(r=>r.market))).map(m=>({market:m,stats:metrics(last.filter(r=>r.market===m))}));
  return {first:metrics(first),last:metrics(last),uncapped:metrics(uncapped),baseline:metrics(raw),baselineCap:metrics(capped(raw)),
    hold:metrics(hold),withdraw:metrics(withdraw),clockedPairs,byMarket,forecasts:predictionScores(forecasts),
    reasons:Array.from(reasons,([reason,n])=>({reason,n})).sort((a,b)=>b.n-a.n),
    games:games.slice(0,20),missingLast:games.filter(g=>g.window!=="late"&&Date.parse(g.cutoff)<=now).length};
}
