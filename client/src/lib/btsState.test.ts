import test from "node:test";
import assert from "node:assert/strict";
import {btsState, feedLabel, gradedLabel, hasRecord, streakProgress} from "./btsState";

const date = "2026-12-25";
const empty = {date, slate:[], picks:[], mbPicks:[]};
test("release notice is neither a schedule decision nor an error", () => {
  for (const mb of [true, false]) {
    assert.equal(btsState({...empty, message:"BTS picks are available starting at 8:00 AM CT. Check back in 7h."}, date, mb),"waiting");
    assert.equal(btsState({...empty, error:"No MLB games scheduled"},date,mb),"off");
    assert.equal(btsState({...empty, error:"timeout"},date,mb),"unavailable");
    assert.equal(btsState(undefined,date,mb),"unavailable");
    assert.equal(btsState({...empty,date:"2026-10-07"},date,mb),"unavailable");
    assert.equal(btsState(empty,date,mb),"empty");
  }
});
test("tab eligibility and missing results are independent", () => {
  const hitters={...empty,picks:[{}]};
  assert.equal(btsState(hitters,date,false),"ready");
  assert.equal(btsState(hitters,date,true),"empty");
  assert.equal(btsState({...empty,mbPicks:[{}]},date,true),"ready");
  assert.equal(btsState({...empty,mbPicks:undefined},date,true),"unavailable");
  assert.equal(hasRecord(undefined),false);
  assert.equal(hasRecord({wins:0,losses:0}),true);
});
test("historical labels use the saved date, not an assumed yesterday", () => {
  assert.equal(gradedLabel("2026-10-07"),"Last graded · Oct 7, 2026");
  assert.equal(gradedLabel(undefined),"Last graded");
});
test("matching 56 is not reaching 57", () => {
  assert.equal(streakProgress(56,57),98);
  assert.equal(streakProgress(57,57),100);
  assert.equal(streakProgress(58,57),100);
});
test("an idle connection is not a live game", () => {
  assert.equal(feedLabel(true,false),"Idle");
  assert.equal(feedLabel(true,true),"Live");
  assert.equal(feedLabel(false,true),"Reconnecting");
});
