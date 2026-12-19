import test from "node:test";
import assert from "node:assert/strict";
import {evaluate,edgeView,savedInput,playerNews} from "./ml-favorite-edge";
import {iso,minute} from "./ml-pricing";
type Input=Parameters<typeof evaluate>[0];
const t=Date.parse("2026-12-19T21:54:00Z");
function input(early=false):Input{
  const now=early?t-90*minute:t,at=iso(now);
  const prop={event:"p",bookEvent:"dk",at:iso(now-3*minute),homeTickets:40,awayTickets:60,homeMoney:61,awayMoney:39};
  return {at,captured:iso(now-minute),cutoff:iso(t+6*minute),fixture:"one",event:"g",snapshot:early?"1":"2",
    window:early?"early":"late",side:"home",price:-150,market:.63,p:.65,eligible:true,screen:true,why:"ok",
    news:{checked:at,status:["away:Guard:out"]},prop,play:{...prop,event:"pb",homeMoney:35,awayMoney:65},
    books:["draftkings","fanduel","betmgm","pinnacle","circasports"].map(book=>({
      book,home:early?-140:-180,away:early?125:155,updated:iso(now-2*minute),fair:early?.57:.63}))};
}
test("independent gap, reverse, sharp and value tests can agree on only one feed",()=>{
  const early=input(true),late=input(),copy=structuredClone(early);
  const e=evaluate(late,early,early),r=e.read!;
  assert.ok(Math.abs(r.edge!-.05)<1e-8);
  assert.equal(r.value,true);assert.equal(r.confirms,true);assert.equal(r.prop.reverse,true);
  assert.equal(r.prop.combined,true);assert.equal(r.play.combined,false);
  assert.equal(r.play.gap,false);assert.deepEqual(early,copy);
  assert.equal(savedInput(e),late);assert.ok(!("input" in edgeView(e)!));
  assert.equal(edgeView(undefined),null);assert.equal(savedInput(undefined),null);
});
test("a likely winner can be overpriced; one sharp book cannot confirm the pair",()=>{
  const i=input();
  i.p=.8;i.price=-500;
  const r=evaluate(i,input(true)).read!;
  assert.equal(r.value,false);assert.ok(r.ev!<0);assert.equal(r.prop.combined,false);
  i.price=-150;i.books[4].fair=.59;i.books[3].fair=.75;
  assert.equal(evaluate(i,input(true)).read!.confirms,false);
  i.books.pop();
  assert.equal(evaluate(i,input(true)).read!.confirms,null);
  i.books.push(i.books[3]);
  assert.equal(evaluate(i,input(true)).read!.prop.combined,false);
});
test("no reverse label across changed identities, missing windows, stale quotes or shifted majority",()=>{
  const late=input(),early=input(true);
  for(const patch of [{fixture:"two"},{event:"other"},{snapshot:"2"},{window:"late"},{cutoff:iso(t+2*minute)},
    {prop:null},{prop:{...early.prop!,event:"other"}},{prop:{...early.prop!,bookEvent:"new"}},
    {prop:{...early.prop!,homeTickets:60,awayTickets:40}},{prop:{...early.prop!,homeTickets:50,awayTickets:50}},
    {books:early.books.slice(1)},{books:early.books.map(b=>({...b,updated:iso(t-130*minute)}))}]){
    const r=evaluate(late,{...early,...patch}).read!;
    assert.equal(r.prop.reverse,null);assert.equal(r.prop.combined,false);
  }
  assert.equal(evaluate(late).read!.move,null);
  late.books[0].updated=iso(t);
  assert.equal(evaluate(late,early).read!.move,null);
});
test("favorite flip uses the same team, not the earlier favorite probability",()=>{
  const late=input(),early=input(true);
  early.side="away";early.p=.56;
  early.books.forEach(b=>b.fair=.44);
  const r=evaluate(late,early,early).read!;
  assert.ok(Math.abs(r.move!.move-.19)<1e-8);
  assert.ok(Math.abs(r.forecastMove!-.21)<1e-8);
  assert.ok(Math.abs(r.relativeMove!-.02)<1e-8);
  late.side="away";
  const opposite=evaluate(late,early).read!;
  assert.equal(opposite.prop.reverse,true);assert.equal(opposite.prop.toward,false);
  assert.equal(opposite.prop.combined,false);
});
test("a model move already reflected by the market creates no extra change",()=>{
  const late=input(),early=input(true);
  early.p=.59;
  const r=evaluate(late,early).read!;
  assert.ok(Math.abs(r.relativeMove!)<1e-8);
  early.eligible=false;
  assert.equal(evaluate(late,early).read!.relativeMove,null);
});
test("stale or unresolved news, invalid pairs and expired quotes cannot qualify",()=>{
  const i=input(),a=input(true);
  for(const patch of [{screen:false},{eligible:false},{news:{checked:iso(t-11*minute),status:[]}},
    {prop:{...i.prop!,at:iso(t+minute)}},{prop:{...i.prop!,homeTickets:80}},{prop:null}]){
    assert.equal(evaluate({...i,...patch},a).read!.prop.combined,false);
  }
  for(const patch of [{snapshot:null},{captured:iso(t-11*minute)},{cutoff:iso(t)},{side:null}]){
    assert.equal(evaluate({...i,...patch},a).read,null);
  }
  assert.deepEqual(playerNews(null).status,[]);
  i.news.status=["away:Guard:active"];
  assert.deepEqual(evaluate(i,a,a).notices,["Player report changed"]);
  i.news={checked:null,status:[],starters:"new",lineups:"new"};
  assert.deepEqual(evaluate({...i,price:null},a,a).notices,["Starter changed","Batting order changed"]);
});
