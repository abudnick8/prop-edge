import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_DASH,
  FUNNEL_STAGES,
  HUNT_GRADED_TARGET,
  buildHuntEventBody,
  entryBadgeLabel,
  entryBadgeState,
  filterIdeasBySport,
  formatBacktest,
  formatClv,
  formatDrawdown,
  formatMoney,
  formatPct,
  formatPf,
  formatRecord,
  formatRuleText,
  formatScore,
  formatShortDay,
  formatSurprise,
  gradedCount,
  groupBracketRounds,
  plainSurpriseType,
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
  assert.equal(formatPct(null), EMPTY_DASH);
  assert.equal(formatPf(1.42), "1.42");
  assert.equal(formatPf(null), EMPTY_DASH);
  assert.equal(formatClv(1.35), "+1.35 pts");
  assert.equal(formatClv(-0.8), "-0.80 pts");
  assert.equal(formatClv(null), EMPTY_DASH);
  assert.equal(formatRecord(sampleSaved), "25-16-1");
  assert.equal(formatDrawdown(sampleSaved), "4.6%");
  assert.equal(formatDrawdown({ ...sampleSaved, bets: 0, w: 0, l: 0, p: 0 }), EMPTY_DASH);
  assert.equal(formatMoney(10018.18), "$10,018.18");
  assert.equal(formatMoney(null), EMPTY_DASH);
  assert.equal(formatScore(2.4), "+2.40");
  assert.equal(formatScore(null), "TBD");
  assert.equal(FUNNEL_STAGES[0].label, "Ideas");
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

test("formatSurprise turns stored surprise rows into plain words without hashes or ISO timestamps", () => {
  assert.equal(formatShortDay("2027-01-01"), "Jan 1");
  assert.equal(plainSurpriseType("Unpicked move"), "Big move with no idea on it");
  assert.equal(plainSurpriseType("Adverse close"), "Price moved against a pick");
  assert.equal(plainSurpriseType("Favorite upset"), "Heavy favorite lost");

  const unpicked = formatSurprise({
    day: "2027-01-01",
    type: "Unpicked move",
    expected: "Cincinnati Bengals at 72.7%",
    actual: "82.6% with no hunt pick",
    evidence:
      "NFL:be268ce293cf4fad1c0c867a3ca4c257 · Baltimore Ravens at Cincinnati Bengals · early 2026-12-26T21:20:28.134Z (3 books) to close 2027-01-01T01:06:42.460Z (7 books)",
  });
  assert.equal(unpicked.title, "Big move with no idea on it");
  assert.equal(unpicked.dateLabel, "Jan 1");
  assert.equal(
    unpicked.sentence,
    "Baltimore Ravens at Cincinnati Bengals (NFL): the Bengals' win chance went from 72.7% five days out to 82.6% at the close.",
  );
  assert.equal(unpicked.sentence.includes("be268ce2"), false);
  assert.equal(unpicked.sentence.includes("2026-12-26T"), false);

  const adverse = formatSurprise({
    day: "2027-01-02",
    type: "Adverse close",
    expected: "Miami Heat entered at 58.2%",
    actual: "Closed at 53.1%",
    evidence:
      "NBA:abcdef123456 · New York Knicks at Miami Heat · NBA_SHARP_GAP_T6 2027-01-02T18:00:00Z to close 2027-01-03T00:25:00Z (7 books)",
  });
  assert.equal(adverse.title, "Price moved against a pick");
  assert.equal(
    adverse.sentence,
    "New York Knicks at Miami Heat (NBA): the Heat's win chance moved from 58.2% at entry to 53.1% at the close.",
  );

  const upset = formatSurprise({
    day: "2027-01-02",
    type: "Favorite upset",
    expected: "Boston Celtics closed at 84.5%",
    actual: "Miami Heat 108, Boston Celtics 101",
    evidence:
      "NBA:999999999999 · Miami Heat at Boston Celtics · close 2027-01-02T00:25:00Z (7 books) · ESPN final 401705001",
  });
  assert.equal(upset.title, "Heavy favorite lost");
  assert.equal(
    upset.sentence,
    "Miami Heat at Boston Celtics (NBA): the Celtics closed at 84.5% win chance, final score Miami Heat 108, Boston Celtics 101.",
  );
});

test("formatRuleText rewrites sharp-gap and generic rule strings into plain words without comparison symbols", () => {
  assert.equal(
    formatRuleText(
      "Take the side rated higher by sharp books on the moneyline 6 hours out when sharp minus retail chance (points) >= 1 and books >= 5.",
    ),
    "Pick the team Pinnacle rates at least 1 point of win chance higher than the retail books, on the moneyline, 6 hours before the start. At least 5 books must be posting.",
  );
  assert.equal(
    formatRuleText(
      "Take the side rated higher by sharp books on the moneyline one hour out when sharp minus retail chance (points) >= 1 and books >= 5.",
    ),
    "Pick the team Pinnacle rates at least 1 point of win chance higher than the retail books, on the moneyline, 1 hour before the start. At least 5 books must be posting.",
  );
  assert.equal(
    formatRuleText(
      "Take the side rated higher by sharp books on the moneyline 24 hours out when sharp minus retail chance (points) >= 1.5 and books >= 5.",
    ),
    "Pick the team Pinnacle rates at least 1.5 points of win chance higher than the retail books, on the moneyline, 24 hours before the start. At least 5 books must be posting.",
  );
  const generic = formatRuleText("Take the underdog on the spread 6 hours out when home spread <= -3 and books >= 5.");
  assert.equal(generic.includes("<="), false);
  assert.equal(generic.includes(">="), false);
  assert.match(generic, /at most -3/);
  assert.match(generic, /at least 5 books posting/);
});

test("formatBacktest labels the live and stricter rules and signs the units", () => {
  assert.deepEqual(
    formatBacktest({
      rule: "1-point gap", live: true, seasons: "2022-23 to 2024-25", w: 190, l: 113,
      needed: 60.5, units: 12.6, worseUnits: 2.1, result: "Did not pass",
    }),
    {
      ruleLabel: "1-point gap (the live rule)", record: "190-113", winRate: "62.7%",
      needed: "60.5%", units: "+12.6", worseUnits: "+2.1", tone: "WATCH",
    },
  );
  assert.deepEqual(
    formatBacktest({
      rule: "1.2-point gap", live: false, seasons: "2025-26", w: 20, l: 18,
      needed: 56.4, units: -0.7, worseUnits: -2.1, result: "Failed",
    }),
    {
      ruleLabel: "1.2-point gap (stricter version)", record: "20-18", winRate: "52.6%",
      needed: "56.4%", units: "-0.7", worseUnits: "-2.1", tone: "PASS",
    },
  );
});
