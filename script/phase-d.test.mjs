import test from "node:test";
import assert from "node:assert/strict";
import { favorite, stats, archiveSelection, splitSelection, logged, tickPrice, passes } from "./phase-d.mjs";

const game=["2025-01-01",2024,0,"H","A",105,102,-150,130,-3.5,-115,-105,207,100,-120];
test("select by price, not score; grade signed spreads and refund a total push",()=>{
  const a=archiveSelection(game,"nba");
  assert.equal(a["ML 60–<70"].result,1);
  assert.equal(a.Spread.result,-1);
  assert.equal(a.Total.first,false);
  assert.equal(a.Total.result,0);
  const b=archiveSelection([...game.slice(0,5),91,101,...game.slice(7)],"nba");
  assert.equal(b["ML all"].first,a["ML all"].first);
  assert.equal(b["ML all"].result,-1);
  assert.equal(b.Total.result,1);
});
test("skip unmatched, invalid, equal and implausible pairs",()=>{
  for(const [a,b] of [[-110,-110],[100,-100],[null,110],[-90,-110],[-300,-200],[150,150]])
    assert.equal(favorite("d",a,b,1),null);
  assert.equal(favorite("d",130,-150,-2).result,1);
  assert.equal(archiveSelection([...game.slice(0,9),null,...game.slice(10)],"nba").Spread,undefined);
});
test("exclude non-NFL ties instead of inferring a settlement",()=>{
  const tie=[...game.slice(0,5),4,4,...game.slice(7)];
  assert.deepEqual(archiveSelection(tie,"nhl"),{});
  assert.equal(archiveSelection(tie,"nfl")["ML all"].result,0);
  assert.deepEqual(splitSelection({lg:"nhl",ap:4,hp:4,ml:[0,0,-132,110,75,25]}),{});
});
test("favorite splits follow home/away orientation, missing money is not zero",()=>{
  const g={lg:"mlb",ap:1,hp:5,ml:[0,0,120,-140,28,72,null,18,82]};
  assert.equal(splitSelection(g)["Money gap ≥10"].result,1);
  g.ml[7]=null;
  assert.equal(splitSelection(g)["Money gap ≥10"],null);
  assert.equal(splitSelection(g)["Tickets ≥70"].result,1);
});
test("never roll back past suspension, conflicting odds, null or stale state",()=>{
  const tick=[100,-150,null,0];
  assert.equal(tickPrice([[150,-190,null,0],tick],120),-150);
  for(const bad of [[110,-150,null,1],[100,-140,null,0],[110,null,null,0],[110,-110,1,0]])
    assert.equal(tickPrice([tick,bad],120),null);
  assert.equal(tickPrice([tick],1901),null);
});
test("pushes contribute turnover not wins, odds and stress apply bet by bet",()=>{
  const s=stats([1,-1,0].map((result,i)=>({day:String(i),result,price:i===0?-200:-100})));
  assert.equal(s.n,2);
  assert.equal(s.units,-.5);
  assert.equal(s.roi,-.5/3);
  assert.ok(s.stress<s.units);
  assert.equal(stats([]).rate,null);
});
test("small, expensive and single-day winners cannot pass",()=>{
  const run=(n,w,price,days=n)=>stats(Array.from({length:n},(_,i)=>({day:i%days,price,result:i<w?1:-1})));
  const strong=run(300,250,-150);
  assert.ok(passes(strong,strong));
  for(const bad of [run(20,20,-110),run(300,240,-600),run(300,250,-150,1),run(300,210,-220)])
    assert.equal(passes(strong,bad),false);
});
test("board audit excludes late, duplicate, withdrawn and invalid results",()=>{
  const r={sport:"NFL",date:"2026-01-02",permanentId:"a",grade:{kind:"team",market:"ml"},
    gameTime:"2026-01-02",loggedAt:"2026-01-01",gradedAt:"2026-01-03",odds:"-125",
    result:"won",boardStatus:"recommended"};
  assert.equal(logged([r,r]).length,1);
  for(const edit of [{loggedAt:r.gameTime},{gradedAt:r.loggedAt},{dropped:true},{odds:null},
    {privateTracking:true},{boardStatus:"not_recommended"},{result:"pending"}])
    assert.equal(logged([{...r,...edit}]).length,0);
  const prop={...r,grade:{kind:"prop",fixtureId:"game",playerName:"Player",market:"yards",line:20.5}};
  const later={...prop,permanentId:"b",loggedAt:"2026-01-01T10:00Z",grade:{...prop.grade,line:25.5}};
  assert.equal(logged([later,prop]).length,1);
});
