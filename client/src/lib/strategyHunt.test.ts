import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HUNT_GRADED_TARGET,
  buildHuntEventBody,
  entryBadgeLabel,
  entryBadgeState,
  filterIdeasBySport,
  formatClv,
  formatDrawdown,
  formatMoney,
  formatPct,
  formatPf,
  formatRecord,
  formatScore,
  gradedCount,
  groupBracketRounds,
  progressPct,
  resolveIdeaName,
  type HuntBracket,
  type HuntIdeaView,
  type HuntMetrics,
} from "./strategyHunt";

const sampleSaved: HuntMetrics = {
  bets: 42,
  w: 25,
  l: 16,
  p: 1,
  winPct: 61.0,
  returnPct: 14.8,
  pf: 1.42,
  maxDrawdown: 3.1,
  drawdownPct: 4.6,
  averageClv: 1.35,
  units: 6.22,
};

const sampleIdea: HuntIdeaView = {
  id: "H1",
  version: 2,
  name: "NBA sharp side at 1h",
  sport: "nba",
  description: "Follow the side priced higher at sharp books.",
  stage: "Forward study",
  ruleText: "Take the sharp side on the moneyline an hour before tipoff.",
  reason: "Collecting results",
  premortem: {
    savedAt: "2027-01-02T01:00:00Z",
    likelyLoss: "Books disagree for a reason.",
    worstLoss: "A late injury erases the edge.",
    warnings: [{ text: "Pause when books diverge." }],
  },
  evidence: null,
  saved: sampleSaved,
  worse: { ...sampleSaved, returnPct: 8.4, pf: 1.19, averageClv: -0.65 },
  riskPct: 0.2,
  account: 10018.18,
  blocked: 2,
  canApprove: true,
  canFund: false,
  canRaise:false,
  nextRiskPct:null,
  approved: false,
  entries: [
    {
      id: "pp_123",
      play: "Boston Celtics ML at -110",
      start: "2027-01-01T20:00:00Z",
      result: "WIN",
      tier: "Tracking",
      stake: 0,
    },
  ],
};

test("formatters handle nullable percentages, profit factor, CLV, drawdown, money, and scores", () => {
  assert.equal(formatPct(61.0), "61.0%");
  assert.equal(formatPct(14.8, true), "+14.8%");
  assert.equal(formatPct(-3.2, true), "-3.2%");
  assert.equal(formatPct(null), "N/A");
  assert.equal(formatPf(1.42), "1.42");
  assert.equal(formatPf(null), "N/A");
  assert.equal(formatClv(1.35), "+1.35 pts");
  assert.equal(formatClv(-0.8), "-0.80 pts");
  assert.equal(formatClv(null), "N/A");
  assert.equal(formatRecord(sampleSaved), "25-16-1");
  assert.equal(formatDrawdown(sampleSaved), "4.6%");
  assert.equal(formatMoney(10018.18), "$10,018.18");
  assert.equal(formatScore(2.4), "+2.40");
  assert.equal(formatScore(null), "TBD");
});

test("progress to 110 graded bets clamps cleanly between 0 and 100", () => {
  assert.equal(HUNT_GRADED_TARGET, 110);
  assert.equal(gradedCount(sampleSaved), 42);
  assert.equal(progressPct(42), 38);
  assert.equal(progressPct(110), 100);
  assert.equal(progressPct(140), 100);
  assert.equal(progressPct(0), 0);
});

test("filterIdeasBySport matches case-insensitively and preserves all when All is selected", () => {
  const nflIdea: HuntIdeaView = { ...sampleIdea, id: "H2", sport: "nfl", name: "NFL home dog" };
  assert.equal(filterIdeasBySport([sampleIdea, nflIdea], "All").length, 2);
  assert.deepEqual(
    filterIdeasBySport([sampleIdea, nflIdea], "NBA").map((x) => x.id),
    ["H1"],
  );
  assert.deepEqual(
    filterIdeasBySport([sampleIdea, nflIdea], "NHL").map((x) => x.id),
    [],
  );
});

test("groupBracketRounds splits quarterfinals and semifinals and resolves idea names", () => {
  const bracket: HuntBracket = {
    startDay: "2027-01-01",
    day: 3,
    round: "Semifinals",
    matches: [
      { left: "H1", right: "H2", winner: "H1", round: "Quarterfinal 1", leftScore: 3.1, rightScore: -0.8 },
      { left: "H1", right: null, winner: null, round: "Semifinal 1", leftScore: null, rightScore: null },
    ],
    finalists: ["H1"],
  };
  const grouped = groupBracketRounds(bracket);
  assert.equal(grouped.quarterfinals.length, 1);
  assert.equal(grouped.semifinals.length, 1);
  assert.equal(grouped.other.length, 0);
  assert.equal(resolveIdeaName("H1", [sampleIdea]), "NBA sharp side at 1h");
  assert.equal(resolveIdeaName("H1:"+sampleIdea.version,[sampleIdea]),sampleIdea.name);
  assert.equal(resolveIdeaName("H1:900",[sampleIdea]),"Archived idea");
  assert.equal(resolveIdeaName(null, [sampleIdea]), "Open slot");
});

test("entryBadge helpers map WIN, LOSS, PUSH, and null to Pending", () => {
  assert.equal(entryBadgeLabel("WIN"), "WIN");
  assert.equal(entryBadgeState("WIN"), "LEAN");
  assert.equal(entryBadgeLabel("LOSS"), "LOSS");
  assert.equal(entryBadgeState("LOSS"), "PASS");
  assert.equal(entryBadgeLabel("PUSH"), "PUSH");
  assert.equal(entryBadgeState("PUSH"), "WATCH");
  assert.equal(entryBadgeLabel(null), "Pending");
  assert.equal(entryBadgeState(null), "");
});

test("raise approval binds a single version and explicit target level",()=>{
  for(const level of [.4,.5])assert.deepEqual(buildHuntEventBody("raise_risk",{id:"H1",version:2,nextRiskPct:level}),
    {action:"raise_risk",id:"H1",version:2,riskPct:level});
  assert.throws(()=>buildHuntEventBody("raise_risk",{id:"H1",version:1}));
  assert.throws(()=>buildHuntEventBody("raise_risk",{id:"H1",version:1,nextRiskPct:.6}));
});
test("owner controls only send idea identity for targeted actions", () => {
  assert.deepEqual(buildHuntEventBody("stop"), { action: "stop" });
  assert.deepEqual(buildHuntEventBody("resume"), { action: "resume" });
  assert.deepEqual(buildHuntEventBody("start_tournament"), { action: "start_tournament" });
  assert.deepEqual(buildHuntEventBody("approve_ticket", { id: "H1", version: 2 }), {
    action: "approve_ticket",
    id: "H1",
    version: 2,
  });
  assert.deepEqual(buildHuntEventBody("fund", { id: "H1", version: 2 }), {
    action: "fund",
    id: "H1",
    version: 2,
  });
  assert.throws(() => buildHuntEventBody("approve_ticket"));
  assert.throws(() => buildHuntEventBody("fund"));
});
