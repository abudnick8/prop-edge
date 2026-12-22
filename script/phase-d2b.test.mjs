import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {forms,inspect,settle} from "./phase-d2b.mjs";

const fixture=()=>JSON.parse(readFileSync(new URL("../docs/phase-d2b-observations.json",import.meta.url)))[0];
const mock=player=>({rate:player===8473575?1:0});
function paper(){
  const e=fixture();
  Object.assign(e.quote,{homeOdds:-180,awayOdds:155});
  return {...e,action:"PAPER",reason:null};
}
const sample=Array.from({length:12},(_,i)=>({
  game_type:"2",season:"20262027",game_id:String(2026020100+i),player_id:"8473575",
  name:"Semyon Varlamov",team:"NYI",date:"2026-11-"+(10+i),unblocked_shots_faced:"30",gsax:"0.9"
}));
const metric=rows=>forms(rows)(8473575,"2026-12-22","NYI");
test("prior dates only, rolling ten, weighted by attempts, no cross-season pooling",()=>{
  const rows=structuredClone(sample);
  rows[0].gsax="99";
  rows[10].gsax="12";
  rows[11].season="20252026";
  rows[9].unblocked_shots_faced="60";
  const get=forms(rows);
  assert.equal(get(8473575,"2026-11-20","NYI").rate,107.1*100/330);
  assert.deepEqual(metric(rows),{n:10,shots:330,total:20.1,rate:2010/330,through:"2026-11-20"});
});
test("no blank, duplicate, low sample or ambiguous identity fallback",()=>{
  assert.equal(metric(sample.slice(0,4)),null);
  assert.equal(metric(sample.map(r=>({...r,unblocked_shots_faced:"10"}))),null);
  assert.equal(metric([...sample.slice(0,5),{...sample[5],gsax:""}]),null);
  assert.throws(()=>forms([...sample,sample[0]]),/duplicate/);
  assert.equal(forms(sample)(8473575,"2026-12-22","BOS"),null);
  assert.equal(forms(sample)(8473575,"2026-12-22","NYI","Other"),null);
});
test("pregame ledger enforces identity, order, release and price cap",()=>{
  assert.equal(inspect(fixture(),mock).reason,"price");
  assert.equal(inspect(paper(),mock).action,"PAPER");
  for(const change of [
    e=>e.home.status="projected",e=>e.away.player=e.home.player,e=>e.away.source="",
    e=>e.stored=e.decision,e=>e.observed=e.start,e=>e.decision=e.start,e=>e.release="later",
    e=>e.quote.received=e.start,e=>e.quote.home="DET",e=>e.quote.start=e.decision,
    e=>e.quote.awayLine=1.5,e=>e.quote.homeOdds=null,e=>e.rested=[],e=>e.quote.state="live",
    e=>e.decision="2026-12-22T23:50:00Z",e=>e.id++,e=>e.date="2026-12-21"
  ]){
    const e=paper();change(e);assert.equal(inspect(e,mock).action,"PASS",String(change));
  }
  assert.equal(inspect(paper(),()=>null).reason,"sample");
  assert.equal(inspect(paper(),()=>({rate:1})).reason,"gap");
});
test("late substitution never removes a loss or converts a pass",()=>{
  const e=paper(),r={id:e.id,home:"NYI",away:"BOS",date:e.date,state:"OFF",home_score:1,away_score:3,
    homeStarter:8478009,awayStarter:e.away.player};
  assert.equal(settle(e,r,mock).changed,true);
  assert.equal(settle(e,r,mock).net,-1);
  assert.equal(settle(fixture(),r,mock),null);
  assert.equal(settle(e,{...r,id:1},mock),null);
  assert.equal(settle(e,{...r,state:"LIVE"},mock),null);
  Object.assign(e.quote,{homeOdds:155,awayOdds:-180});
  const away=settle(e,r,p=>({rate:p===e.away.player?1:0}));
  assert.equal(away.win,true);
  assert.ok(Math.abs(away.net-100/180)<1e-10);
});
