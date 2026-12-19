import { test } from "node:test";
import assert from "node:assert/strict";
import { searchReports, scoreboardGroups, reportFromLink } from "./researchNavigation";

test("legacy MLB links open innings, explicit reports take precedence", () => {
  const registry = [{ id: "nfl-usage" }, { id: "mlb-innings" }];
  const open = (q: string) => reportFromLink(registry, new URLSearchParams(q));
  assert.equal(open("team=MIL"), "mlb-innings");
  assert.equal(open("view=slate"), "mlb-innings");
  assert.equal(open("module=nfl-usage&team=MIL"), "nfl-usage");
  assert.equal(open("module=unknown"), "nfl-adp-history");
});

const reports = [
  { sport: "NFL", category: "Fantasy", title: "ADP", subtitle: "Draft history" },
  { sport: "MLB", category: "Team", title: "Runs", subtitle: "By inning" },
];
test("report picker combines sport, topic and subtitle in any order", () => {
  assert.deepEqual(searchReports(reports, " history  NFL fantasy "), [reports[0]]);
  assert.deepEqual(searchReports(reports, "mlb inning"), [reports[1]]);
});
test("empty result never substitutes a different report", () => {
  assert.deepEqual(searchReports(reports, "MLB draft"), []);
  assert.deepEqual(searchReports(reports, "  "), reports);
});
const sports = {
  nba: [{status: {state: "post"}}, {status: {state: "pre"}}],
  nhl: [{status: {state: "in"}}, {status: {state: "pre"}}],
  nfl: undefined,
};
test("live NHL precedes upcoming games in other sports and all finals", () => {
  const groups = scoreboardGroups(sports, "all");
  assert.deepEqual(groups.map(group => group.label), ["Live", "Upcoming", "Final"]);
  assert.deepEqual(groups[1].leagues.map(l => l.sport), ["NBA", "NHL"]);
  assert.equal(groups.flatMap(g => g.leagues.flatMap(l => l.games)).length, 4);
});
test("league filter preserves games and removes empty groups", () => {
  const groups = scoreboardGroups(sports, "nhl");
  assert.deepEqual(groups.flatMap(g => g.leagues.flatMap(l => l.games)), sports.nhl);
  assert.deepEqual(scoreboardGroups(sports, "nfl"), []);
});
