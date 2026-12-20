import test from "node:test";
import assert from "node:assert/strict";
import {
  americanFromProb, payoutPer100, priceScale, verdictFor, favGame, fitLegModel, legChance, parlayChance,
  bandTable, simulate, favWinProb, bandOf, type ParlayHistRow,
  kalshiCheck, MAX_BUILDER_LEGS,
} from "../shared/nhl-parlay";
import {
  allFavGames, buildHistoryPayload, buildTonight, nhlGamesFromEspnScoreboard, parlayFetchers, anLinesFromScoreboard, resetParlayCheckState, syncParlayHistory,
} from "./nhl-parlay-check";
import type { NhlApiGame, NhlFetchers } from "./lead-capture-nhl";

const NOW = Date.parse("2026-12-20T15:00:00Z"); // 10:00 am ET, Dec 20 2026

test("P1 break-even prices match the analysis", () => {
  assert.equal(americanFromProb(0.625), -167);
  assert.equal(americanFromProb(0.857), -599);
  assert.equal(americanFromProb(0.5), -100);
  assert.equal(americanFromProb(0.4), 150);
  assert.equal(payoutPer100(-300), 100 * 100 / 300);
  assert.equal(payoutPer100(150), 150);
  assert.equal(priceScale(110) - priceScale(-100), 10);
  assert.equal(priceScale(-150) - priceScale(-167), 17);
});

test("P2 verdict is BET above, CLOSE within 10 cents, PASS below break-even", () => {
  const c = 0.625; // break-even -167
  assert.equal(verdictFor(-150, c).verdict, "BET");
  assert.equal(verdictFor(-167, c).verdict, "CLOSE");
  assert.equal(verdictFor(-160, c).verdict, "CLOSE");
  assert.equal(verdictFor(-177, c).verdict, "CLOSE");
  assert.equal(verdictFor(-178, c).verdict, "PASS");
  assert.equal(verdictFor(-300, c).verdict, "PASS");
  const v = verdictFor(-300, c);
  assert.ok(v.expectedPer100 < 0);
  assert.match(v.sentence, /loses money over time/);
  assert.equal(v.breakEven, -167);
});

test("P3 favorite, margin and +2.5 result", () => {
  const lostBy3: ParlayHistRow = ["2026-11-15", 2026, 0, "VGK", "VAN", 3, 6, -467, 360];
  const g = favGame(lostBy3)!;
  assert.equal(g.fav, "VGK"); assert.equal(g.margin, -3); assert.equal(g.covered, false);
  const lostBy2 = favGame(["2026-11-15", 2026, 0, "VGK", "VAN", 2, 4, 130, -150])!;
  assert.equal(lostBy2.fav, "VAN"); assert.equal(lostBy2.margin, 2); assert.equal(lostBy2.covered, true);
  const roadFavLostBy2 = favGame(["2026-11-15", 2026, 0, "VGK", "VAN", 4, 2, 130, -150])!;
  assert.equal(roadFavLostBy2.margin, -2); assert.equal(roadFavLostBy2.covered, true);
  assert.equal(favGame(["2026-11-15", 2026, 0, "VGK", "VAN", 4, 2, -110, -110]), null, "pick'em has no favorite");
  assert.equal(favWinProb(-110, -110), null);
  assert.equal(bandOf(-150), "-101 to -150"); assert.equal(bandOf(-151), "-151 to -250"); assert.equal(bandOf(-251), "-251 or shorter");
});

test("P4 seed history reproduces the 3-year counts", () => {
  resetParlayCheckState();
  const { fav, total, pickem } = allFavGames();
  assert.equal(total, 4271);
  assert.equal(pickem, 75);
  assert.equal(fav.length, 4196);
  assert.equal(fav.filter(g => g.margin > 0).length, 2499);
  assert.equal(fav.filter(g => !g.covered).length, 599);
  const bands = bandTable(fav);
  assert.deepEqual(bands.map(b => [b.games, b.lostBy3Plus]), [[1988, 355], [1793, 221], [415, 23]]);
});

test("P5 leg model is sensible and parlay chance multiplies", () => {
  const { fav } = allFavGames();
  const m = fitLegModel(fav);
  assert.ok(legChance(m, 0.55) < legChance(m, 0.75), "bigger favorites win +2.5 more often");
  assert.ok(Math.abs(legChance(m, 0.55) - 0.83) < 0.03);
  assert.ok(Math.abs(legChance(m, 0.75) - 0.94) < 0.03);
  assert.ok(Math.abs(parlayChance([0.9, 0.8, 0.5]) - 0.36) < 1e-12);
});

test("P6 replay matches the analysis nights and wins", () => {
  const { fav } = allFavGames();
  const m = fitLegModel(fav);
  const y1 = simulate(fav, m, 3, "2025-12-20").summary;
  assert.equal(y1.nights, 167); assert.equal(y1.wins, 120); // 119 in the first analysis; ties between equal prices now break by team code
  assert.ok(y1.byPricing.normal.profit < 0 && y1.byPricing.expensive.profit < y1.byPricing.normal.profit);
  const y2 = simulate(fav, m, 4, "2024-12-20").summary;
  assert.equal(y2.nights, 304); assert.equal(y2.wins, 177);
  assert.ok(y2.byPricing.fair.profit < 0);
  const pts = simulate(fav, m, 3, "2025-12-20").points;
  assert.equal(pts.length, 167); assert.equal(pts.at(-1)!.normal, y1.byPricing.normal.profit);
});

test("P7 payload has the card's numbers", () => {
  resetParlayCheckState();
  const p = buildHistoryPayload(NOW);
  assert.equal(p.history.lostBy3Plus, 599);
  assert.equal(p.history.lostBy3PlusPct, 14.3);
  assert.equal(p.history.legWinPct, 85.7);
  assert.deepEqual(Object.keys(p.sims), ["1y", "2y"]);
  assert.deepEqual(Object.keys(p.sims["1y"]), ["2", "3", "4"]);
  assert.equal(p.avgParlay.find(x => x.legs === 3)!.breakEven, -170);
});

const game = (o: Partial<NhlApiGame>): NhlApiGame => ({
  id: 1, season: 2026, gameType: 2, date: "2026-12-20", startAt: "2026-12-21T00:00:00Z", state: "FUT", schedule: "OK",
  home: "BOS", away: "SJS", hs: null, as: null, lastPeriodType: null, ...o,
});

function fakes(byDay: Record<string, NhlApiGame[]>, lines: Record<string, any>): NhlFetchers {
  return {
    async score(d) { return byDay[d] ?? []; },
    async espnEvents(d) { return (byDay[d] ?? []).map(g => ({ espnId: `${d}-${g.home}`, home: g.home, away: g.away, start: g.startAt })); },
    async dk(id) { return lines[id] ?? null; },
  };
}

test("P8 sync adds finished games after the seed and stops at unfinished days", async () => {
  resetParlayCheckState();
  const f = fakes({
    "2026-12-20": [game({ id: 9, date: "2026-12-20", state: "OFF", hs: 1, as: 5 })],
  }, { "2026-12-20-BOS": { home: -200, away: 170, closeHome: -210, closeAway: 175, openHome: null, openAway: null } });
  const r = await syncParlayHistory(Date.parse("2026-12-21T15:00:00Z"), f);
  assert.equal(r.added, 1); assert.equal(r.through, "2026-12-20");
  const { fav } = allFavGames();
  assert.equal(fav.length, 4197);
  assert.equal(fav.filter(g => !g.covered).length, 600);
  resetParlayCheckState();
  const live = fakes({ "2026-12-20": [game({ state: "LIVE", hs: 1, as: 0 })] }, {});
  const r2 = await syncParlayHistory(Date.parse("2026-12-21T15:00:00Z"), live);
  assert.equal(r2.added, 0); assert.equal(r2.through, "2026-12-19");
  resetParlayCheckState();
});

test("P9 tonight lists favorites with their +2.5 chance, biggest first", async () => {
  const f = fakes({
    "2026-12-20": [game({ id: 1, home: "BOS", away: "SJS" }), game({ id: 2, home: "NYR", away: "COL" }), game({ id: 3, home: "DAL", away: "MIN" })],
  }, {
    "2026-12-20-BOS": { home: -250, away: 205, closeHome: null, closeAway: null, openHome: null, openAway: null },
    "2026-12-20-NYR": { home: 140, away: -165, closeHome: null, closeAway: null, openHome: null, openAway: null },
  });
  const t = await buildTonight(NOW, f);
  assert.equal(t.day, "2026-12-20");
  assert.deepEqual(t.games.map(g => g.fav), ["BOS", "COL", null]);
  assert.ok(t.games[0].plus25Chance! > t.games[1].plus25Chance!);
  assert.equal(t.games[0].started, false);
  assert.equal(t.games[1].favMl, -165);
});

test("P10 tonight falls back to ESPN's schedule when the NHL API fails", async () => {
  const sb = { events: [{
    id: "401800001", date: "2026-12-21T02:00Z", season: { year: 2027, type: 2 }, status: { type: { state: "pre" } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { abbreviation: "COL" } }, { homeAway: "away", team: { abbreviation: "SEA" } },
    ] }],
  }] };
  const parsed = nhlGamesFromEspnScoreboard(sb, "2026-12-20");
  assert.deepEqual(parsed, [{
    id: 401800001, season: 2026, gameType: 2, date: "2026-12-20", startAt: "2026-12-21T02:00Z", state: "FUT", schedule: "OK",
    home: "COL", away: "SEA", hs: null, as: null, lastPeriodType: null,
  }]);
  const f = {
    async score() { throw new Error("Request failed with status code 403"); },
    async espnGames(d: string) { return nhlGamesFromEspnScoreboard(sb, d); },
    async espnEvents() { return [{ espnId: "401800001", home: "COL", away: "SEA", start: "2026-12-21T02:00Z" }]; },
    async dk() { return { home: -325, away: 260, closeHome: null, closeAway: null, openHome: null, openAway: null }; },
  } as NhlFetchers;
  const t = await buildTonight(NOW, f);
  assert.equal(t.games.length, 1);
  assert.equal(t.games[0].fav, "COL");
  assert.equal(t.games[0].favMl, -325);
  assert.equal(t.games[0].started, false);
  const noFallback = { ...f, espnGames: undefined } as unknown as NhlFetchers;
  await assert.rejects(buildTonight(NOW, noFallback), /403/);
});

test("P11 feed fetches send browser headers and report the failing host", async () => {
  const orig = globalThis.fetch;
  let seen: any = null;
  globalThis.fetch = (async (_url: any, init: any) => { seen = init; return new Response("forbidden", { status: 403 }); }) as typeof fetch;
  try {
    await assert.rejects(parlayFetchers.dk("1"), /sports\.core\.api\.espn\.com returned 403/);
    assert.equal(seen.headers["User-Agent"], "Mozilla/5.0");
    assert.equal(seen.headers.Accept, "application/json");
  } finally { globalThis.fetch = orig; }
});

test("P12 tonight uses Action Network prices when ESPN's scoreboard is blocked", async () => {
  const an = { games: [{ home_team_id: 1, away_team_id: 2,
    teams: [{ id: 1, full_name: "Colorado Avalanche" }, { id: 2, full_name: "Seattle Kraken" }],
    markets: { "68": { event: { moneyline: [{ side: "home", odds: -325 }, { side: "away", odds: 260 }] } } } },
    { home_team_id: 3, away_team_id: 4, teams: [{ id: 3, full_name: "Montréal Canadiens" }, { id: 4, full_name: "Boston Bruins" }],
    markets: { "15": { event: { moneyline: [{ side: "home", odds: 120 }, { side: "away", odds: -140 }] } } } }] };
  assert.deepEqual(anLinesFromScoreboard(an).map(x => [x.home, x.away, x.mlHome, x.book]),
    [["COL", "SEA", -325, "DraftKings"], ["MTL", "BOS", 120, "Consensus"]]);
  const f: any = {
    async score() { return [{ id: 1, season: 2026, gameType: 2, date: "2026-12-20", startAt: "2026-12-21T00:00Z", state: "FUT",
      schedule: "OK", home: "COL", away: "SEA", hs: null, as: null, lastPeriodType: null }]; },
    async espnEvents() { throw new Error("site.api.espn.com returned 403"); },
    async dk() { throw new Error("should not be called"); },
    async anLines() { return anLinesFromScoreboard(an); },
  };
  const t = await buildTonight(NOW, f);
  assert.equal(t.games[0].fav, "COL");
  assert.equal(t.games[0].favMl, -325);
  assert.equal(t.games[0].priceSource, "Action Network (DraftKings)");
});

test("P13 Kalshi cents price and the 8-leg builder limit", () => {
  assert.equal(MAX_BUILDER_LEGS, 8);
  const a = kalshiCheck("45", 0.6), b = kalshiCheck("45c", 0.6), c = kalshiCheck("0.45", 0.6);
  assert.ok(a.ok && b.ok && c.ok);
  if (!a.ok || !b.ok || !c.ok) return;
  assert.equal(a.costCents, b.costCents); assert.equal(a.costCents, c.costCents);
  assert.equal(a.feeCents, 1.7);           // 0.07 x 100 x 0.45 x 0.55 = $1.7325, rounds up to $1.74
  assert.equal(a.costCents, 46.7);
  assert.equal(a.verdict, "BET");          // 60% chance for 46.7 cents
  const d = kalshiCheck("62", 0.6); assert.ok(d.ok && d.verdict === "PASS");
  assert.equal(kalshiCheck("abc", 0.6).ok, false);
  assert.equal(kalshiCheck("150", 0.6).ok, false);
});
