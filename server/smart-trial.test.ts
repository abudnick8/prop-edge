import test from "node:test";
import assert from "node:assert/strict";
import {snapshot} from "./smart-history";
import {timeline} from "./smart-signals";
import {trialRow} from "./smart-trial";
import {totals} from "../shared/smart-trial";
const now=Date.now(),start=now+3600000;
function frame(i:number){
  return snapshot({sport:"NHL",id:"g",awayTeam:"Away",homeTeam:"Home",gameTime:new Date(start).toISOString(),
    status:"pre",moneyline:{awayPublic:35,awayMoney:60,homePublic:65,homeMoney:40},
    sourceCheck:{books:["FanDuel","BetMGM","Caesars"].map(book=>({book,mlAway:i?-180:-125,mlHome:i?160:110}))}
  },now+i*180000)!;
}
const frames=[0,1,2].map(frame);
const game={game:"g",firstSeen:frames[0].at,lastSeen:frames[2].at,frames,timeline:timeline(frames,[]),
  picks:[],pricing:[],signalVersion:"pressure-v1"};
test("first qualifying observation only; repeated receipts never inflate the record",()=>{
  const g=trialRow(game,{away:3,home:1},start+1);
  assert.equal(g.signals.length,1);
  assert.equal(g.signals[0].at,frames[1].at);
  assert.equal(g.signals[0].result,"won");
  assert.equal(g.signals[0].side,"Away");
});
test("pending and pushes excluded; no inferred outcomes from time or future records",()=>{
  assert.equal(trialRow(game,null,now).signals.length,0);
  const pending=trialRow(game,{away:2,home:0},start-1);
  assert.equal(totals([pending]).rate,null);
  const rows=[pending,...[1,2,3].map(away=>trialRow(game,{away,home:2},start+1))];
  const {net,roi,...record}=totals(rows);
  assert.deepEqual(record,{frames:12,won:1,lost:1,push:1,pending:1,rate:50});
  assert.ok(Math.abs(net-(100/180-1))<1e-8);
  assert.equal(roi,100*net/2);
});
test("paper card keeps the first price and retires on stale reads, reversal and start",()=>{
  const t=Date.parse(frames[2].at);
  const card=trialRow(game,null,t).signals[0];
  assert.equal(card.action,"PAPER PICK");
  assert.equal(card.price,-180);
  assert.equal(card.note,"No matching Robinhood quote");
  const changed=structuredClone(game);
  changed.timeline[2].signals[0].minority=false;
  changed.frames[2].books[0].ml=[-170,150];
  const later=trialRow(changed,null,t).signals[0];
  assert.equal(later.id,card.id);
  assert.equal(later.current,-170);
  assert.equal(later.price,-180);
  assert.equal(later.action,"PASS NOW");
  assert.equal(trialRow(game,null,t+300000).signals[0].action,"PASS NOW");
  assert.equal(trialRow(game,null,start).signals[0].action,"AWAITING FINAL");
  assert.equal(trialRow(game,{away:0,home:1},start+1).signals[0].net,-1);
});
test("no false recommendation on the initial snapshot",()=>{
  const one={...game,frames:frames.slice(0,1),timeline:game.timeline.slice(0,1)};
  const row=trialRow(one,null,now);
  assert.equal(row.signals.length,0);
  assert.equal(row.markets[0].status,"Awaiting price support");
  assert.equal(row.markets.length,6);
});
test("opening conflict vetoes independent support, without erasing earlier paper entries",()=>{
  const g=structuredClone(game);
  const t=Date.parse(frames[2].at);
  const quote={...g,picks:[{id:"ticket",side:"away",market:"ml",line:null}],
    pricing:[{id:"ticket",current:{action:"ELIGIBLE",reason:"Under limit",ask:45}}]} as unknown as Parameters<typeof trialRow>[0];
  for(const i of [2,1]){
    g.frames[i].ml.open=[-200,180];g.frames[i].ml.current=[-180,160];
    g.timeline[i].signals[0].confirmation={dk:15,play:15,status:"split confirmed"};
    const r=trialRow(g,null,t);
    assert.equal(trialRow(quote,null,t).prices[0].action,"PASS");
    if(i===2){
      assert.equal(r.signals[0].action,"PASS NOW");
      assert.equal(r.signals[0].price,-180);
    }else{
      assert.equal(r.signals.length,0);
      assert.match(r.markets[0].status,/PASS: Conflicting/);
    }
  }
  Reflect.deleteProperty(g.frames[1],"conflictRule");
  assert.equal(trialRow(g,null,t).signals[0].at,frames[1].at);
});
test("conflicting split blocks a price-supported candidate",()=>{
  const g=structuredClone(game);
  for(const s of g.timeline)s.signals[0].confirmation={dk:15,play:-20,status:"conflicting"};
  assert.equal(trialRow(g,null,start).signals.length,0);
});
