import test from "node:test";
import assert from "node:assert/strict";
import {pickGap,pickLine} from "./brainPicks";

test("End Zone shows the exact prop and model minus book in percentage points",()=>{
  assert.deepEqual(pickLine("Under",56.5,"Rush Yds O/U"),{headline:"UNDER 56.5",market:"Rushing yards"});
  assert.equal(pickGap(65.4,50.4),"+15 pts");
  assert.equal(pickGap(43.1,50.5),"-7.4 pts");
  assert.equal(pickGap(NaN,54),null);
  assert.equal(pickGap(55,101),null);
});
test("No implied side on ambiguous or missing lines",()=>{
  assert.equal(pickLine("OVER",0.5,"Anytime TD")?.headline,"OVER 0.5");
  assert.equal(pickLine(null,56.5,"Rush Yds"),null);
  assert.equal(pickLine("Under",null,"Rush Yds"),null);
  assert.equal(pickLine("Over",Infinity,"Receptions"),null);
  assert.equal(pickLine("Over",15,""),null);
});
