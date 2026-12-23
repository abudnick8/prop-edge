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
  assert.deepEqual(totals(rows),{frames:12,won:1,lost:1,push:1,pending:1,rate:50});
});
test("conflicting split blocks a price-supported candidate",()=>{
  const g=structuredClone(game);
  for(const s of g.timeline)s.signals[0].confirmation={dk:15,play:-20,status:"conflicting"};
  assert.equal(trialRow(g,null,start).signals.length,0);
});
