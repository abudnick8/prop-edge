import { test } from "node:test";
import assert from "node:assert/strict";
import type { Matchup, MatchupVerdict } from "@shared/matchup";
import {
  formatAsOf,
  formatGamesSampled,
  formatMetric,
  formatProjection,
  formatSideComparison,
  formatSources,
  hasUnitDetails,
  ordinal,
  resolveVerdictView,
  shortTeamName,
} from "./matchupReview";

const sampleNflMatchup: Matchup = {
  sport: "NFL",
  away: {
    team: "Green Bay Packers",
    offense: { rank: 6, of: 32, value: 26.4, label: "pts/g" },
    opposingDefense: { rank: 24, of: 32, value: 24.8, label: "allowed/g" },
    expected: 25.6,
    edge: 3.1,
    grade: "Edge",
    factors: [{ label: "Yards/play", offense: 6.1, defense: 5.8, lean: "offense" }],
  },
  home: {
    team: "Chicago Bears",
    offense: { rank: 22, of: 32, value: 19.2, label: "pts/g" },
    opposingDefense: { rank: 9, of: 32, value: 19.6, label: "allowed/g" },
    expected: 19.4,
    edge: -3.1,
    grade: "Disadvantage",
    factors: [],
  },
  projected: { away: 25.6, home: 19.4, margin: -6.2, total: 45.0 },
  games: { away: 14, home: 14 },
  asOf: "2027-01-01T21:30:00.000Z",
  sources: ["https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams", "nflverse"],
  status: "ok",
};

test("ordinal handles teens and standard suffixes", () => {
  assert.equal(ordinal(1), "1st");
  assert.equal(ordinal(2), "2nd");
  assert.equal(ordinal(3), "3rd");
  assert.equal(ordinal(4), "4th");
  assert.equal(ordinal(11), "11th");
  assert.equal(ordinal(12), "12th");
  assert.equal(ordinal(13), "13th");
  assert.equal(ordinal(21), "21st");
  assert.equal(ordinal(22), "22nd");
  assert.equal(ordinal(23), "23rd");
  assert.equal(ordinal(null), null);
  assert.equal(ordinal(0), null);
});

test("shortTeamName preserves two-word nicknames", () => {
  assert.equal(shortTeamName("Green Bay Packers"), "Packers");
  assert.equal(shortTeamName("Boston Red Sox"), "Red Sox");
  assert.equal(shortTeamName("Toronto Blue Jays"), "Blue Jays");
  assert.equal(shortTeamName("Vegas Golden Knights"), "Golden Knights");
});

test("formatSideComparison builds plain-language headline and metrics", () => {
  const away = formatSideComparison(sampleNflMatchup.away, sampleNflMatchup.home.team, "NFL");
  assert.equal(away.headline, "Packers offense (6th) vs Bears defense (24th): Edge");
  assert.equal(away.offenseText, "26.4 pts/g · 6th of 32");
  assert.equal(away.defenseText, "24.8 allowed/g · 24th of 32");
  assert.equal(away.expectedText, "Projected 25.6 points");
  assert.equal(away.factors.length, 1);
  assert.equal(away.factors[0].label, "Yards/play");
});

test("formatMetric handles missing rank or value without placeholder zeros", () => {
  assert.equal(formatMetric({ rank: null, of: 32, value: null, label: "pts/g" }), "Unavailable");
  assert.equal(formatMetric({ rank: 5, of: 30, value: null, label: "runs/g" }), "5th of 30");
  assert.equal(formatMetric({ rank: null, of: 30, value: 4.7, label: "runs/g" }), "4.7 runs/g");
});

test("formatProjection uses HOME minus AWAY margin sign", () => {
  const proj = formatProjection(sampleNflMatchup)!;
  assert.equal(proj.scoreLine, "Packers 25.6 – Bears 19.4");
  assert.equal(proj.marginLine, "Packers +6.2");
  assert.equal(proj.totalLine, "45.0 points");

  const homeFav: Matchup = {
    ...sampleNflMatchup,
    sport: "NHL",
    projected: { away: 2.4, home: 3.3, margin: 0.9, total: 5.7 },
  };
  assert.equal(formatProjection(homeFav)?.marginLine, "Bears +0.90");
  assert.equal(formatProjection(homeFav)?.totalLine, "5.70 goals");
});

test("resolveVerdictView trusts backend matchupDecision without recomputing", () => {
  const supports: MatchupVerdict = { verdict: "supports", text: "Packers projected margin +6.2 vs spread -3.5. The matchup supports this side." };
  assert.deepEqual(resolveVerdictView(supports, sampleNflMatchup), {
    tone: "supports",
    word: "Supports",
    summaryText: supports.text,
  });

  const against: MatchupVerdict = { verdict: "against", text: "Bears projected margin -6.2. The matchup leans against this side." };
  assert.equal(resolveVerdictView(against, sampleNflMatchup).word, "Against");

  const neutral: MatchupVerdict = { verdict: "neutral", text: "No clear separation." };
  assert.equal(resolveVerdictView(neutral, sampleNflMatchup).word, "No clear edge");

  const unavailable: MatchupVerdict = { verdict: "unavailable", text: "MLB is out of season." };
  assert.deepEqual(resolveVerdictView(unavailable, null), {
    tone: "unavailable",
    word: "Not available",
    summaryText: "MLB is out of season.",
  });
});

test("older picks explain the missing snapshot; a current response label is visible",()=>{
  assert.equal(resolveVerdictView().summaryText,"No comparison was saved with this pick.");
  assert.match(resolveVerdictView(undefined,undefined,{isProp:true}).summaryText,/Team scoring is context only/);
  const text="Current comparison. Added after this pick was saved. The matchup supports this side.";
  assert.equal(resolveVerdictView({verdict:"supports",text},sampleNflMatchup).summaryText,text);
});
test("props show team context only when team matchup is available", () => {
  const propDecision: MatchupVerdict = { verdict: "unavailable", text: "Team scoring is context only, not a player projection." };
  const view = resolveVerdictView(propDecision, sampleNflMatchup, { isProp: true });
  assert.equal(view.tone, "context");
  assert.equal(view.word, "Team context only");
  assert.match(view.summaryText, /not a player projection/i);

  const unavailableProp = resolveVerdictView(propDecision, { ...sampleNflMatchup, status: "unavailable", projected: null }, { isProp: true });
  assert.equal(unavailableProp.tone, "unavailable");
  assert.equal(unavailableProp.word, "Not available");
});

test("metadata formatters handle games, sources, and timestamps", () => {
  assert.equal(formatGamesSampled(sampleNflMatchup), "Packers 14g · Bears 14g");
  assert.match(formatAsOf(sampleNflMatchup.asOf) ?? "", /CT$/);
  assert.equal(formatAsOf(null), null);
  assert.deepEqual(formatSources(sampleNflMatchup.sources), [
    { label: "ESPN", href: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams" },
    { label: "nflverse", href: null },
  ]);
  assert.deepEqual(
    formatSources([
      "https://api-web.nhle.com/v1/standings/now",
      "https://statsapi.mlb.com/api/v1/standings",
      "https://github.com/nflverse/nflverse-data",
      "https://www.espn.com/nba/standings",
      "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams",
    ]),
    [
      { label: "NHL.com", href: "https://api-web.nhle.com/v1/standings/now" },
      { label: "MLB.com", href: "https://statsapi.mlb.com/api/v1/standings" },
      { label: "nflverse", href: "https://github.com/nflverse/nflverse-data" },
      { label: "ESPN", href: "https://www.espn.com/nba/standings" },
    ],
  );
  assert.equal(hasUnitDetails(sampleNflMatchup), true);
  assert.equal(hasUnitDetails({ ...sampleNflMatchup, status: "limited", note: "Early-season sample (3 games)." }), true);
  assert.equal(hasUnitDetails({ ...sampleNflMatchup, status: "unavailable", projected: null }), false);
});
