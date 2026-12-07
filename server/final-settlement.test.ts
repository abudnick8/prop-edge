import test from "node:test";
import assert from "node:assert/strict";
import {anFinalEvents, matchFinal, settleSide, propActual, uniqueWeeklyRows} from "./final-settlement";
const kick="2026-12-06T18:00Z";
test("fallback: same-date confirmed finals only, never default missing scores to zero",()=>{
  const g={id:123,start_time:kick,status:"complete",away_team_id:1,home_team_id:2,
    teams:[{id:2,full_name:"Tennessee Titans"},{id:1,full_name:"Washington Commanders"}],
    boxscore:{total_away_points:20,total_home_points:27}};
  const find=(x:any,day="20261206")=>matchFinal(anFinalEvents([x],day),kick,"Washington Commanders","Tennessee Titans");
  assert.deepEqual(find(g),{id:"an-123",away:20,home:27});
  assert.equal(find({...g,status:"inprogress"}),null);
  assert.equal(find({...g,boxscore:{total_home_points:27}}),null);
  assert.equal(find(g,"20261207"),null);
});
test("duplicate weekly slot counts once; other official bets remain",()=>{
  const a={pick:"Bills ML",date:"2026-12-06",matchup:"Bills @ Patriots",grade:{kind:"pow",market:"ml"}};
  assert.deepEqual(uniqueWeeklyRows([{...a,dropped:true},a,{...a,pick:"Patriots ML"}]),[a,{...a,pick:"Patriots ML"}]);
});
const event=(state="post", status="STATUS_FINAL", score:any="27", date=kick)=>({id:"42",date,competitions:[{status:{type:{completed:state==="post",state,name:status}},competitors:[
  {homeAway:"home",score,team:{displayName:"Chicago Bears",abbreviation:"CHI"}},
  {homeAway:"away",score:"9",team:{displayName:"Jacksonville Jaguars",abbreviation:"JAX"}}]}]});
const find=(...events:any[])=>matchFinal(events,kick,"JAX","CHI");
test("final only; same-day and OT settle, live, suspended or incomplete scores do not",()=>{
  assert.deepEqual(find(event()),{id:"42",away:9,home:27});
  assert.ok(find(event("post","STATUS_FINAL_OT")));
  for(const e of [event("in","STATUS_IN_PROGRESS"),event("post","STATUS_POSTPONED"),event("post","STATUS_FINAL","")]) assert.equal(find(e),null);
  assert.equal(find(event(),event()),null);
  assert.equal(matchFinal([event()],kick,"CHI","JAX"),null);
});
test("locked markets, legacy displayed lines and pushes",()=>{
  const settle=(grade:any,pick="")=>settleSide({grade,pick,matchup:"Jaguars @ Bears"},9,27);
  assert.equal(settle({market:"ml"},"Bears ML"),"won");
  assert.equal(settle({market:"ml",side:"away"}),"lost");
  assert.equal(settle({market:"total",side:"under",line:36}),"push");
  assert.equal(settle({market:"total",side:"under"},"Under 35.5"),"lost");
  assert.equal(settle({market:"spread",side:"away"},"Jaguars +18.5 Puck Line"),"won");
  assert.equal(settle({market:"spread",side:"away"}),null);
});
test("final box stats: zero is not missing; suffix, market and team must match",()=>{
  const box={boxscore:{players:[{team:{abbreviation:"PHI"},statistics:[{name:"passing",labels:["YDS","TD"],athletes:[
    {athlete:{displayName:"Joe Milton III"},stats:["155","2"]}]},{name:"rushing",labels:["YDS","TD"],athletes:[
    {athlete:{displayName:"Joe Milton III"},stats:["0","0"]}]}]}]}};
  const p={team:"PHI",playerName:"Joe Milton",market:"Pass Yds O/U"};
  assert.equal(propActual(box,p),155);
  assert.equal(propActual(box,{...p,market:"Rush Yds O/U"}),0);
  assert.equal(propActual(box,{...p,market:"Anytime TD"}),0);
  for(const opt of [{team:"ARI"},{market:"Receptions O/U"},{playerName:"Someone Else"}]) assert.equal(propActual(box,{...p,...opt}),null);
});
