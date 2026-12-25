import test from "node:test";
import assert from "node:assert/strict";
import {baseballDays,baseballSource,recordOf} from "./brainBaseball";

const today = "2026-07-01", prior = "2026-06-30";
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
