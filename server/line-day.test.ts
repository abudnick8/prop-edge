import test from "node:test";
import assert from "node:assert/strict";
import {lineDay,lineDates,sameLineDay} from "../shared/line-day";

test("11:17 PM Central keeps Wednesday games and excludes Thursday football",()=>{
  const now=Date.parse("2026-12-24T05:17:00Z");
  assert.equal(lineDay(now),"2026-12-23");
  assert.equal(lineDay(now,-1),"2026-12-22");
  assert.equal(lineDay(now,1),"2026-12-24");
  assert.ok(sameLineDay(Date.parse("2026-12-24T00:00:00Z"),now));
  assert.ok(!sameLineDay(Date.parse("2026-12-25T01:15:00Z"),now));
  assert.deepEqual(lineDates(lineDay(now)),["20261222","20261223","20261224"]);
});
test("midnight invalidates even a one-second-old slate in winter and summer",()=>{
  for(const iso of ["2026-12-24T06:00:00Z","2026-07-04T05:00:00Z"]){
    const boundary=Date.parse(iso);
    assert.equal(sameLineDay(boundary-1000,boundary),false);
    assert.equal(sameLineDay(boundary-3600001,boundary-1),true);
  }
});
test("calendar offsets handle daylight saving transitions and year rollover",()=>{
  assert.equal(lineDay(Date.parse("2026-03-08T05:30:00Z"),1),"2026-03-08");
  assert.equal(lineDay(Date.parse("2026-11-02T05:30:00Z"),-1),"2026-10-31");
  assert.equal(lineDay(Date.parse("2027-01-01T05:45:00Z"),1),"2027-01-01");
});
