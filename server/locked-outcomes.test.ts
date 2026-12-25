import test from "node:test";
import assert from "node:assert/strict";
import {scan,grade,exactPropResult} from "./coverage";

const gameTime="2026-12-25T01:15:00.000Z",now=Date.parse(gameTime)+4*3600_000;
const game={sport:"NFL",awayTeam:"Houston Texans",homeTeam:"Philadelphia Eagles",gameTime,
  moneyline:{homeCurrent:245,awayCurrent:-297},spread:{current:-6.5,homeOdds:-114,awayOdds:-105},
  total:{current:35.5,overOdds:-106,underOdds:-113}};
const final={...game,status:"final",finalScore:{away:17,home:13}};

test("Dec 24 at Philadelphia: retrospective display for all six sides, no pregame record needed",()=>{
  const {rows}=scan({week:[game],previous:[final]},now);
  assert.equal(rows.length,6);
  for(const r of rows){
    assert.equal(r.action,"LOCKED");
    assert.deepEqual(r.final,final.finalScore);
    assert.equal(grade(r,final.finalScore),null);
    assert.equal("units" in r,false);
  }
  assert.deepEqual(rows.map(r=>[r.market,r.side,r.line,r.price,r.outcome]),[
    ["moneyline","home",null,245,"loss"],["spread","home",6.5,-114,"win"],
    ["moneyline","away",null,-297,"win"],["spread","away",-6.5,-105,"loss"],
    ["total","over",35.5,-106,"loss"],["total","under",35.5,-113,"win"]
  ]);
});

test("no decisive badge for early, incomplete, cancelled, conflicting or different finals",()=>{
  const check=(previous:any[],time=now)=>scan({week:[game],previous},time).rows;
  for(const a of [[{...final,gameTime:new Date(now-1000).toISOString()}],
    [{...final,homeTeam:"Washington Commanders"}],[{...final,finalScore:{away:null,home:17}}],
    [{...final,status:"cancelled"}],[final,{...final,finalScore:{away:16,home:14}}]]){
    assert.ok(check(a).every(x=>!x.final&&["ungraded","pending"].includes(x.outcome!)));
  }
  assert.ok(check([final],Date.parse(gameTime)-60_000).every(r=>!r.final));
  assert.ok(check([{...game,status:"live"}]).every(r=>r.outcome==="live"));
  const {rows}=scan({week:[{...game,spread:{current:-4},total:{current:30}}],previous:[final]},now);
  assert.equal(rows.filter(r=>r.outcome==="push").length,4);
  const missing=scan({week:[{...game,total:null}],previous:[final]},now);
  assert.ok(missing.rows.filter(r=>r.market==="total").every(r=>r.outcome==="ungraded"));
});

test("changed prop line uses confirmed stat only in research, never another grade or team result",()=>{
  const prop={id:"p",playerName:"Runner",team:"HOU",opponent:"PHI",gameTime,homeAway:"away",
    market:"Rush Yds O/U",line:42.5,pickSide:"Over",priceAmerican:-120};
  const logged={...prop,line:40.5,actual:41,result:"win",espnId:"123"};
  const read=(...saved:any[])=>scan({props:[prop],previous:[final]},now,()=>saved).rows.find(r=>r.prop)!;
  assert.equal(exactPropResult(prop,logged),undefined);
  assert.equal(exactPropResult(logged,logged),"win");
  assert.equal(exactPropResult({...logged,pickSide:"Under"},logged),undefined);
  assert.equal(read(logged).outcome,"loss");
  assert.equal(read(logged).actual,41);
  assert.equal(read(logged,{...logged,actual:44}).outcome,"ungraded");
  assert.equal(read(logged,{...logged,espnId:"456"}).outcome,"ungraded");
  for(const mismatch of [{team:"PHI"},{opponent:"DAL"},{market:"Receptions"},{playerName:"Other"},
    {gameTime:"2026-12-25T01:16:00Z"},{result:"pending"},{actual:null},{result:"void"},{privateTracking:true}]){
    assert.equal(read({...logged,...mismatch}).outcome,"ungraded");
  }
});
