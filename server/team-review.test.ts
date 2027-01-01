import test from "node:test";
import assert from "node:assert/strict";
import {unavailableMatchup} from "../shared/matchup";
import {battingOps,scoringContribution,verifiedPosition,positionalContribution,opposingStaff} from "./team-review";

test("baseball uses OBP plus SLG and a stronger opposing staff lowers run expectancy",()=>{
  assert.equal(battingOps({avg:".280",obp:".310",slg:".440"}),.75);
  assert.equal(battingOps({avg:".280",slg:".440"}),null);
  assert.equal(battingOps({obp:"",slg:".440"}),null);
  assert.ok(opposingStaff(3,4.5)<0&&opposingStaff(6,4.5)>0);
});
test("missing, previous season, stale and incomplete position ranks do not score",()=>{
  const now=Date.parse("2027-01-01T18:00Z");
  const rank={rank:4,ydsPg:20,observedGames:10,games:10};
  const dvp:any={computedAt:new Date(now).toISOString(),season:2026,teams:{DEN:{QB:rank}}};
  assert.equal(verifiedPosition(dvp,"DEN","QB",now),rank);
  assert.equal(verifiedPosition(dvp,"DEN","RB",now),null);
  assert.equal(verifiedPosition(dvp,"DEN","QB",now+10800000),null);
  assert.equal(verifiedPosition({...dvp,season:2025},"DEN","QB",now),null);
  rank.observedGames=8;
  assert.equal(verifiedPosition(dvp,"DEN","QB",now),null);
  const good={QB:1,WR:1,RB:1},bad={QB:32,WR:32,RB:32};
  assert.equal(positionalContribution(null,bad),0);
  assert.equal(positionalContribution(good,good),0);
  assert.equal(positionalContribution(good,bad),10);
  assert.equal(positionalContribution(bad,good),-9);
});
test("two-sided scoring replaces the old term inside the original caps",()=>{
  for(const sport of ["MLB","NFL"] as const){
    const m=unavailableMatchup(sport,"A","B","missing");
    assert.equal(scoringContribution(m,"home"),0);
    m.status="ok";m.projected={margin:12,home:20,away:8,total:28};
    assert.equal(scoringContribution(m,"home"),sport==="NFL"?10:8);
    assert.equal(scoringContribution(m,"away"),sport==="NFL"?-8:-6);
  }
});
