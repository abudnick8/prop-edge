import test from "node:test";
import assert from "node:assert/strict";
import {resultLabel,sameProp,teamResult} from "./lockedResult";

test("official badges use saved result rather than score or phase",()=>{
  assert.deepEqual(["win","won","W","loss","lost","L","void","push","pending","ungraded"].map(s=>resultLabel(s)),
    ["WIN","WIN","WIN","LOSS","LOSS","LOSS","VOID","PUSH","PENDING","UNGRADED"]);
  assert.equal(resultLabel("pending","LIVE · LOCKED"),"LIVE");
  assert.equal(resultLabel(undefined,"FINAL"),"PENDING");
  assert.equal(resultLabel("won","LIVE · LOCKED"),"WIN");
});
test("team picks respect ticket slot, fixture, selection and original price",()=>{
  const primary={pickTeam:"Houston",awayTeam:"Houston",homeTeam:"Philadelphia",pickSide:"away",
    commenceTime:"2026-12-25T01:15Z",pickML:-353};
  const data={primary,week:"2026-W16",history:{"2026-W16":{primary:{...primary,result:"win"}}}};
  assert.equal(teamResult(data),"win");
  assert.equal(teamResult(data,"runnerUp"),"pending");
  for(const diff of [{pickTeam:"Philadelphia"},{pickML:-297},{commenceTime:"2026-12-25T01:16Z"}])
    assert.equal(teamResult({...data,primary:{...primary,...diff}}),"pending");
  const prop={id:"123",gameTime:primary.commenceTime,player:"Runner",market:"Rush",team:"HOU",opponent:"PHI",pickSide:"Under",line:55};
  assert.ok(sameProp(prop,prop));
  assert.ok(!sameProp(prop,{...prop,line:56}));
  assert.ok(!sameProp(prop,{...prop,gameTime:"2026-12-26T01:15Z"}));
});
