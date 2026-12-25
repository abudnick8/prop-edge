import test from "node:test";
import {playerHistory} from "./brainBaseball";
import assert from "node:assert/strict";
import {baseballDays,baseballSource,recordOf} from "./brainBaseball";

const today = "2026-07-01", prior = "2026-06-30";
test("Player search spans saved dates, isolates same names and preserves the original archive",()=>{
  const picks=[{name:"José Ramírez",playerId:1,team:"CLE",result:"win"},{name:"Jose Ramirez",playerId:2,result:"loss"},
    {name:"José Ramírez",playerId:1,snapshot:{_mbExtraSlot:true},result:"loss"}];
  const feed={days:[{date:prior,picks},{date:"2026-06-25",picks:[{name:"J. Ramirez",team:"SEA",playerId:"1",result:"pending"}]},
    {date:today,picks}]};
  const source=baseballDays(feed,"bts",today,true);
  const result=playerHistory(source," JOSE ramírez ","");
  assert.equal(result.players.size,2);
  assert.equal(result.days.length,2);
  const single=playerHistory(source,"rami","id:1");
  assert.deepEqual(single.days.map(d=>d.rows[0].team),["CLE","SEA"]);
  assert.deepEqual(recordOf(single.days.flatMap(d=>d.rows)),{wins:1,losses:0,rate:100});
  assert.equal(playerHistory(source,"not found","").days.length,0);
  assert.equal(playerHistory(source,"...","").days.length,0);
  assert.equal(playerHistory(source,"","").days,source);
  assert.equal(source[0].rows.length,2);
  assert.equal(playerHistory(baseballDays(feed,"moneyball",today,true),"ramirez","").days[0].rows[0].result,"loss");
});
test("Searching one hitter preserves the separate CIQ double outcome",()=>{
  const history=[{date:prior,isDouble:true,result:"loss",picks:[{name:"O’Neill",result:"win"},{name:"Other",result:"loss"}]}];
  const [d]=playerHistory(baseballDays({history},"streak",today,true),"oneill","").days;
  assert.equal(d.rows.length,1);
  assert.equal(d.rows[0].result,"win");
  assert.equal(d.entry.result,"loss");
  assert.equal(d.entry.picks?.length,2);
});
test("Current Moneyball uses only mbPicks; main list excludes duplicates and flagged slots",()=>{
  const feed = {date:today,picks:[{playerId:1},{playerId:"2"},{playerId:3,_mbExtraSlot:true}],mbPicks:[{playerId:2}]};
  assert.deepEqual(baseballDays(feed,"bts",today,false)[0].rows,[{playerId:1}]);
  assert.deepEqual(baseballDays(feed,"moneyball",today,false)[0].rows,feed.mbPicks);
  assert.deepEqual(baseballDays({...feed,date:prior},"bts",today,false),[]);
  assert.equal(baseballSource("moneyball",false),"/api/bts-picks");
});
test("Archive excludes today and future, separates saved slots, retains grade over snapshot",()=>{
  const picks = [{name:"A",snapshot:{mbGrade:"B"}},{name:"B",result:"loss",snapshot:{_mbExtraSlot:true,result:"pending",mbScore:82}}];
  const feed = {days:[prior,today,"2026-08-01"].map(date=>({date,picks}))};
  const mb = baseballDays(feed,"moneyball",today,true);
  assert.deepEqual(mb.map(d=>d.date),[prior]);
  assert.deepEqual(mb[0].rows.map(p=>[p.name,p.mbScore,p.result]),[["B",82,"loss"]]);
  assert.deepEqual(baseballDays(feed,"bts",today,true)[0].rows.map(p=>p.name),["A"]);
  assert.equal(baseballSource("bts",true),"/api/bts-history");
});
test("CIQ day result remains separate from player result and cannot leak into today",()=>{
  const history = [{date:prior,isDouble:true,result:"loss",picks:[{result:"win"},{result:"loss"}]}];
  assert.deepEqual(baseballDays({history},"streak",today,false),[]);
  const [saved] = baseballDays({history},"streak",today,true);
  assert.equal(saved.entry.result,"loss");
  assert.equal(saved.rows[0].result,"win");
});
test("Teams and POD use matching saved records without mixing slots",()=>{
  const entry = {pick1:{pickTeam:"Home",result:"win"},primary:{pickTeam:"Away",result:"loss"}};
  const feed = {date:today,pick1:{pickTeam:"New"},history:{[today]:entry,[prior]:entry}};
  assert.equal(baseballDays(feed,"teams",today,false)[0].rows[0].result,"win");
  assert.equal(baseballDays(feed,"pod",today,true)[0].rows[0].result,"loss");
  assert.equal(recordOf([{result:"pending"}]).rate,null);
  assert.equal(recordOf(["win","loss","push","pending","no_game"].map(result=>({result}))).rate,50);
});
