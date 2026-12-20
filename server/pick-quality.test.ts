import test from "node:test";
import assert from "node:assert/strict";
import {buildBestBets,displayCard,type BestBet} from "../shared/best-bets-board";
import {decimal,offerToExit,priceCheck} from "../shared/ticket-guidance";
import {iso,minute} from "./ml-pricing";
import {fixtureKey,type Fixture} from "./ml-evidence";
import {compare} from "./ml-model";
import {summarize} from "./ml-scorecard";
import {windowGroups} from "./ml-runner";
import {originalPick} from "./pick-evidence";
import {allocate,identity,reconcile,ticketGame,type Observation,type Ticket} from "./pick-identity";
import {gameMarkets,propBooks,screen,worstPrice,type Offer,type Terms} from "./pick-price";
import {capped,metrics,propIdeas,replay,type Sample} from "./pick-replay";
import {forward,freezeStudy,initialTotal,type DecisionRow} from "./pick-study";
import {observations} from "./pick-trial";

const start=Date.parse("2026-12-20T02:00:00Z"),at=start-7*minute;
const g={sport:"nba",away:"Los Angeles Lakers",home:"Denver Nuggets",start:iso(start)};
const early=iso(start-100*minute);
const game=(minutes:number)=>({...g,start:iso(start+minutes*minute)});
const observed=(base:Fixture,drift:number):Observation[]=>[
  {game:base,source:"board",id:"lm-1"},
  {game:{...base,start:iso(Date.parse(base.start)+drift*minute)},source:"odds",id:"odds-1"},
  {game:base,source:"espn",id:"espn-1",venue:"Arena",neutral:false}
];
const terms:Terms={event:"odds-1",player:null,market:"ml",line:null};
const estimate={...terms,at:iso(at),p:.7,low:.69,high:.76,model:"test-only"};
const offers:Offer[]=["draftkings","fanduel","betmgm"].map((book,i)=>({
  ...terms,book,received:iso(at),updated:iso(at-minute),first:i?-200:-155,second:i?180:135
}));
const sample=(id:string,opts:Partial<Sample>={}):Sample=>({id,sport:"nfl",gameTime:iso(start),at:early,
  matchup:"Chicago Bears @ Buffalo Bills",market:"ml",side:"home",risk:1,grade:"lost",price:-150,p:.7,...opts});

test("all three observed start mismatches preserve home/away, Central day and earliest start",()=>{
  for(const [base,drift] of [
    [{sport:"nfl",away:"Seattle Seahawks",home:"Philadelphia Eagles",start:"2026-12-19T22:00Z"},5],
    [{sport:"nfl",away:"Chicago Bears",home:"Buffalo Bills",start:"2026-12-20T01:20Z"},3],
    [g,10],
  ] as const){
    const list=observed(base,drift);
    const m=reconcile(list.reverse());
    assert.equal(m.issue,null);assert.equal(m.cutoff,Date.parse(base.start));assert.equal(m.starts.length,2);
    assert.equal(identity(base)?.day,"2026-12-19");
    const {away,home,sport,start}=list[1].game;
    const grouped=windowGroups([{...base,event:"odds-1"}],
      [{sport,away_team:away,home_team:home,commence_time:start,event_id:"odds-1"}],[]);
    assert.equal(grouped.length,1);assert.equal(grouped[0].clash,false);
  }
  assert.equal(identity({...g,away:"LA Lakers"})?.ordered,identity(g)?.ordered);
  assert.equal(identity({...g,away:"Los Angeles"}),null);
  const base=observed(g,10);
  for(const extra of [{...base[1],id:"another"},{...base[1],game:game(16)},{...base[0],id:null},
    {...base[2],venue:"Other"},{...base[2],neutral:true},{...base[0],game:game(1440)},
    {...base[0],game:{...g,away:g.home,home:g.away}},{...base[0],game:{...g,sport:"nfl"}}])
    assert.ok(reconcile([...base,extra]).issue);
  assert.ok(reconcile([base[0],{...base[2],game:game(2)}]).issue);
  const clash=windowGroups([{...g,event:"same"},{...g,event:"same",home:"Boston Celtics"}],[],[]);
  assert.ok(clash.every(x=>x.clash));
});
test("no Chargers/Raiders straddle, no ambiguous book IDs and no duplicated risk",()=>{
  const chargers:Ticket={...sample("a"),matchup:"Los Angeles Chargers @ Las Vegas Raiders",side:"away",event:"game-1"};
  const raiders={...chargers,id:"b",side:"home",matchup:"LA Chargers @ Las Vegas Raiders"};
  const positions=allocate([chargers,raiders]);
  assert.equal(positions.get("a")?.stake,0);assert.match(positions.get("b")!.reason!,/Opposing/);
  assert.equal(allocate([chargers,{...raiders,market:"spread"}]).get("b")?.stake,0);
  assert.equal(allocate([chargers,{...chargers,id:"b",event:"bad"}]).get("a")?.stake,0);
  assert.equal(allocate([chargers,{...raiders,id:"a"}]).get("a")?.stake,0);
  const pass=sample("pass",{athlete:"Josh Allen",market:"Pass Yds O/U",line:254.5,side:"under",
    matchup:"BUF vs CHI",homeAway:"home",gameTime:iso(start+3*minute)});
  assert.equal(ticketGame(pass)?.ordered,ticketGame(sample("ml"))?.ordered);
  assert.deepEqual(capped([sample("ml"),pass]).map(x=>x.risk),[.5,.5]);
  assert.equal(metrics(capped([sample("ml"),pass])).units,-1);
  assert.equal(metrics(capped([sample("ml"),{...pass,grade:"pending"}])).risk,.5);
  assert.equal(metrics(capped([pass,pass,{...pass,id:"moved",line:248.5}])).taken,1);
  assert.equal(metrics(capped([pass,{...pass,id:"other",side:"over"}])).taken,0);
  assert.equal(metrics(capped([sample("ml"),{...pass,gameTime:iso(start+16*minute)}])).taken,0);
});
test("favorite first, exact terms, independent price, and a robust 2% threshold",()=>{
  const pick=screen(terms,offers,estimate,at,start);
  assert.equal(pick.pass,false);assert.equal(pick.side,"home");assert.equal(pick.book,"draftkings");
  assert.equal(pick.limit,worstPrice(.69));assert.equal(pick.price,-155);
  assert.ok(priceCheck(pick.limit,.69).clears);assert.ok(!priceCheck(pick.limit!-1,.69).clears);
  assert.ok(Math.abs(pick.marketP!-1/(1+decimal(-200)/decimal(180)))<1e-12);
  assert.equal(worstPrice(.829),-434);assert.equal(worstPrice(.51),100);assert.equal(worstPrice(.5),104);
  assert.equal(priceCheck(-650,.829).clears,false);
  assert.match(screen(terms,offers,{...estimate,low:.57},at,start).reason,/One prior game/);
  assert.ok(screen(terms,offers,{...estimate,p:.35,low:.32,high:.4},at,start).pass);
  for(const change of [{event:"other"},{line:12.5},{player:"Stranger"},{market:"spread"},
    {second:0},{first:-99},{updated:null},{updated:iso(at+1)},{received:iso(at-11*minute)},{updated:iso(at-31*minute)}]){
    const altered=[{...offers[0],...change},...offers.slice(1)];
    assert.equal(screen(terms,altered,estimate,at,start).pass,true);
  }
  for(const patch of [{player:"someone"},{at:iso(at-11*minute)},{at:iso(at+1)},{line:1.5},{market:"spread"},{model:""}])
    assert.equal(screen(terms,offers,{...estimate,...patch},at,start).pass,true);
  assert.equal(screen(terms,[...offers,offers[0]],estimate,at,start).quotes,2);
  assert.equal(screen(terms,offers,estimate,at,at).pass,true);
  assert.equal(screen(terms,offers,null,at,start).pass,true);
  assert.equal(screen(terms,offers,estimate,at,start,"Conflicting sides").pass,true);
  const integer={...terms,market:"total",line:218};
  assert.equal(screen(integer,offers.map(x=>({...x,...integer})),{...estimate,...integer},at,start).pass,true);
});
test("a fetch time is not a book update and both sides must quote the same line",()=>{
  const current=(value:number,updatedAt?:string)=>({current:{value,odds:{american:-110},updatedAt}});
  const row={player:{fullName:"Quarter Back"},gameId:"20261219-CHI-BUF",name:"PASSING_YARDS",books:{
    draftkings:{over:current(254.5),under:current(254.5)},fanduel:{over:current(254.5),under:current(250.5)},
    caesars:{over:current(254.5,iso(at+1)),under:current(254.5,iso(at))},
    betmgm:{over:current(254.5,iso(at)),under:current(254.5,iso(at-minute))}}};
  const q=propBooks(row,at);
  assert.equal(q.length,3);assert.equal(q[0].updated,null);assert.equal(q[1].updated,null);
  assert.equal(q[2].updated,iso(at-minute));assert.equal(q[0].received,iso(at));
  const totals={key:"totals",outcomes:[{name:"Under",point:217.5,price:-110},{name:"Over",point:217.5,price:-110}]};
  const snap={sport:"nba",event_id:"event",home_team:g.home,away_team:g.away,commence_time:g.start,
    captured_at:iso(at),bookmakers:[{key:"betmgm",lastUpdate:iso(at),markets:[totals]}]};
  assert.equal(gameMarkets(g,snap)[0].line,217.5);
  assert.deepEqual(gameMarkets(game(1),snap),[]);
  assert.deepEqual(gameMarkets(g,{...snap,away_team:g.home}),[]);
  totals.outcomes[0].point=218.5;assert.deepEqual(gameMarkets(g,snap),[]);
});
test("an unknown side is never displayed or graded as an away pick or an under",()=>{
  for(const t of [terms,{...terms,market:"total",line:215.5}]){
    const missing=screen(t,[],null,at,start);
    assert.ok(missing.pass&&missing.missing&&!missing.directionKnown);
    assert.equal(missing.price,null);
  }
  const f=freezeStudy(snapshot(),null,null,at)!;
  const row={frame:f,result:{event:f.official!,away:100,home:95,props:{}}};
  const review=forward([row],start+1);
  assert.equal(review.forecasts.length,0);
  assert.ok(review.games[0].rows.every(r=>!r.directionKnown&&r.grade==="pending"&&!r.risk));
});
test("HOLD without a verified offer above remaining ticket value plus the buffer",()=>{
  assert.equal(offerToExit(1.01,false,.9,-150),"HOLD");
  assert.equal(offerToExit(1.01,true,null,-150),"HOLD");
  assert.equal(offerToExit(1.01,true,.99,-150),"HOLD");
  assert.equal(offerToExit(1.01,true,.98,-150),"SELL");
  assert.equal(offerToExit(1.70,true,.99,-150),"HOLD");
});
test("public originals retain terms and grades; the private builder cannot feed back to the public board",()=>{
  const lm=[{id:"lm-nba-17",sport:"NBA",awayTeam:g.away,homeTeam:g.home,status:"scheduled",gameTime:iso(Date.now()+60*minute),
    spread:{current:4,awayPublic:75},moneyline:{homeCurrent:-206,awayCurrent:175}}];
  const data={lm,track:{demote:{Verified:true},target:70}};
  const inputs=structuredClone(data);
  const before=buildBestBets(data);
  const originals=before.map(b=>originalPick(b,data,Date.now()));
  assert.ok(before.some(b=>b.pick==="Denver Nuggets ML"));
  const raw=buildBestBets(data,true);
  assert.ok(!raw.some(b=>b.grade?.market==="ml"||b.source==="Daily Minimum"||b.tier==="Strong"));
  observations(raw,data,Date.now());
  assert.deepEqual(data,inputs);assert.deepEqual(buildBestBets(data),before);
  const shown=before.map(displayCard);
  for(let i=0;i<shown.length;i++){
    const saved=originals[i]!,updated=originalPick(shown[i],data,Date.now())!;
    assert.equal(saved.id,updated.id);assert.equal(updated.priceAmerican,saved.priceAmerican);
    assert.deepEqual(shown[i].grade,before[i].grade);
    assert.notEqual(shown[i].tier,"Strong");assert.equal(shown[i].howTo,undefined);
  }
  assert.equal(displayCard({...before[0],sport:"NHL",tier:"Strong"}).tier,"Strong");
  assert.equal(displayCard({...before[0],reviewPR:1,tier:"Strong"}).tier,"Strong");
  const prior={...before[0],id:"vs-lm-nba-17-nba-sp-fade-dog70",reasons:[
    "The signal is on the spread; recommended as a moneyline.",
    "Sharp money agrees: the spread moved.", "Shown as Strong until it recovers."
  ]};
  assert.deepEqual(displayCard(prior).reasons,["This was a spread signal, not a reviewed moneyline forecast."]);
  assert.equal(prior.reasons.length,3);
});
test("date-ordered replay separates prices, missing fields, stale status, unsettled and dropped tickets",()=>{
  const bet:BestBet={id:"vs-lm-nba-7-nba-sp-fade-dog70",tier:"Strong",sport:"NBA",source:"Verified Strategy",
    gameTime:g.start,matchup:g.away+" @ "+g.home,pick:"Denver Nuggets ML",odds:"-206",link:"/line-movement",score:1,reasons:[],
    grade:{kind:"team",market:"ml",side:"home",gameId:"lm-7",line:null},edge:{model:75}};
  const o={...originalPick(bet,{},at)!,card:bet};
  const e={...bet,permanentId:o.id,loggedAt:iso(at),lastSeenAt:iso(at+1),boardStatus:"recommended",result:"lost"};
  const run=(patch={},orig={})=>replay({originals:[{...o,...orig},o],log:[{...e,...patch}]},"nba",o.day,o.day);
  const r=run();
  assert.equal(r.original.units,-1);assert.equal(r.direct.taken,0);assert.equal(r.price.taken,1);
  assert.equal(r.strict.taken,0);assert.equal(r.excluded.duplicate,1);
  assert.equal(run({loggedAt:g.start}).excluded.late,1);assert.equal(run({lastSeenAt:g.start}).final.taken,0);
  assert.equal(run({odds:"-200"}).excluded.unmatched,1);
  assert.equal(run({dropped:true}).excluded.dropped,1);assert.equal(run({result:"pending"}).original.pending,1);
  assert.equal(run({boardStatus:"switched"}).final.taken,0);assert.equal(run({},{priceAmerican:null}).excluded.unpriced,1);
  const idea={team:"BUF",opponent:"CHI",market:"Pass Yds O/U",pickSide:"Over",playerName:"QB",gameTime:g.start,loggedAt:early,result:"win"};
  assert.deepEqual(propIdeas([{...idea,loggedAt:iso(at),result:"loss"},idea,{...idea,loggedAt:g.start}],o.day),
    {entries:2,ideas:1,w:1,l:0,units:null});
  const s=metrics([sample("1",{at:early,grade:"won",price:125,closeAt:iso(at),close:.6}),
    sample("2",{at:early,closeAt:g.start,close:.9}),sample("3",{price:null})]);
  assert.equal(s.units,.25);assert.equal(s.closes,1);assert.equal(s.forecasts,2);assert.equal(s.missing,1);
});

function snapshot(){
  const report={at:iso(at),out:0,uncertain:0,players:[]};
  const signals={official:{id:"401910148",start:g.start,venue:"Arena",neutral:false},margin:4,rest:1,
    checked:iso(at),stop:null,home:report,away:report};
  const data={...compare(g,[],signals,null,false,at),event:"odds-1",slot:"close",window:"late" as const,
    conflict:false,identity:reconcile(observed(g,0)),cutoff:g.start};
  return {id:"decision",evidence:{game:g,data},snap:null,watch:null} satisfies DecisionRow;
}
test("split withdrawal pairs use the earliest named board offer, not an early moneyline quote or assumed sale",()=>{
  const lm={id:"lm-7",sport:"NBA",status:"scheduled",awayTeam:g.away,homeTeam:g.home,gameTime:g.start,
    total:{current:217.5,overMoney:49,overPublic:77,underMoney:51,underPublic:23},
    sourceCheck:{books:[{book:"DraftKings",total:217.5,underOdds:-108}]}};
  const bet:BestBet={id:"u",tier:"Verified",source:"Verified Strategy",sport:"NBA",gameTime:g.start,
    pick:"Under 217.5",matchup:g.away+" @ "+g.home,reasons:[],score:1,link:"/",
    grade:{kind:"team",market:"total",gameId:lm.id,side:"under",line:217.5}};
  const restricted=observations([bet],{lm:[{...lm,spread:{awayPublic:40,homePublic:60}}]},Date.parse(early),false)[0].data;
  assert.equal(restricted.total,null);assert.equal(initialTotal(restricted,start),null);
  assert.equal((restricted.cards[0] as any).ticketSplit,null);
  assert.equal((restricted.cards[0] as any).spreadContext,null);
  assert.equal(restricted.cards[0].price,-108);
  const seed=observations([bet],{lm:[lm]},Date.parse(early),true)[0].data;
  const watch=observations([],{lm:[{...lm,total:{...lm.total,underMoney:31,overMoney:69}}]},at,true)[0].data;
  assert.equal(initialTotal(seed,start)?.ticket.price,-108);
  assert.equal(initialTotal({...seed,cards:[{...seed.cards[0],book:null}]},start),null);
  const row={...snapshot(),seed,watch};
  assert.equal(freezeStudy(row,null,null,start),null);
  const frame=freezeStudy(row,null,null,at)!;
  assert.ok(frame.rows.every(x=>x.decision.pass));
  const result={event:frame.official!,home:100,away:90,props:{}};
  const r=forward([{frame,result}],start+1);
  assert.equal(r.first.taken,0);assert.equal(r.hold.w,1);assert.equal(r.hold.units,.925926);
  assert.equal(r.clockedPairs,0);assert.equal(r.withdraw.taken,0);assert.equal(r.last.taken,0);
  assert.equal(forward([{frame,result:{...result,event:"other"}}],start+1).hold.pending,1);
  assert.equal(forward([{frame:{...frame,total:{...watch.total!,line:218.5}},result}],start+1).hold.n,0);
  assert.equal(forward([{frame,result},{frame,result}],start+1).hold.n,0);
});
test("scorecard joins a changing odds key without altering source records or accepting post-cutoff data",()=>{
  const original={id:"permanent",state:"recommended",side:"home",price:-150,forecast:.7};
  const ev=(m:number,kind:string,age:number,data:any)=>({fixture:fixtureKey(game(m)),id:kind+age,kind,observed:iso(start-age*minute),
    evidence:{game:game(m),data},away:90,home:100,close_at:iso(start+minute),close_home:.72});
  const d={...snapshot().evidence.data,aliases:[fixtureKey(g),fixtureKey(game(3))],market:.63,side:"home",price:-155,
    rows:[{strategy:"news",action:"BET",eligible:true,p:.71}],book:"draftkings",captured:iso(at)};
  const f={sport:"nba",strategy:"news" as const,book:"all",band:"all",version:d.version};
  const rows=[ev(0,"board",110,{cards:[original]}),ev(3,"decision",100,{...d,window:"early"}),
    ev(10,"decision",7,d),ev(10,"exit",-1,{id:"permanent",net:1.2})];
  const copy=structuredClone(rows);
  const r=summarize(rows,f,start+5*minute);
  assert.equal(r.recent.length,1);assert.equal(r.recent[0].game.start,g.start);assert.equal(r.original.games,1);
  assert.equal(r.first.games,1);assert.equal(r.latest.games,1);assert.equal(r.first.closes,0);
  assert.equal(r.exits.count,0);assert.equal(r.live.length,0);assert.deepEqual(rows,copy);
  const bad=summarize([...rows,ev(7,"decision",6,{...d,event:"other"})],f,start+5*minute);
  assert.equal(bad.latest.w,0);assert.equal(bad.latest.missing,1);
});
