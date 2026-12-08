import { test } from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { scoreGame, scoreSide, labelFor, quote, matchAnGame, anSplits, type Snap } from "./sharp-score";
import { withSharpScores, MAX_AN_PULLS } from "./odds-snapshots";

const ml = (away: number, home: number) => ({ key: "h2h", outcomes: [{ name: "Dallas Cowboys", price: away }, { name: "Seattle Seahawks", price: home }] });
const sp = (awayPt: number, ao = -110, ho = -110) => ({ key: "spreads", outcomes: [{ name: "Dallas Cowboys", price: ao, point: awayPt }, { name: "Seattle Seahawks", price: ho, point: -awayPt }] });
const book = (key: string, ...markets: any[]) => ({ key, markets });
const snap = (at: string, books: any[]): Snap => ({ capturedAt: at, isClose: false, bookmakers: books });

// Last night's live example (moneyline): Pinnacle +248/-296, retail books around +250..+265.
const close = snap("2026-12-08T01:05:14Z", [
  book("pinnacle", ml(248, -296), sp(7, -105, -105)),
  book("draftkings", ml(251, -308), sp(6.5, -104, -116)), book("fanduel", ml(260, -320), sp(6.5, -104, -116)),
  book("betmgm", ml(250, -300), sp(6.5, -105, -112)), book("williamhill_us", ml(255, -325), sp(6.5, -104, -117)),
  book("betrivers", ml(265, -345), sp(6.5, -113, -108)),
]);
const splits = {
  h2h: { "Dallas Cowboys": { tickets: 15, money: 33 }, "Seattle Seahawks": { tickets: 85, money: 67 } },
  spreads: { "Dallas Cowboys": { tickets: 64, money: 63 }, "Seattle Seahawks": { tickets: 36, money: 37 } },
};

test("no-vig quote", () => {
  const q = quote(close.bookmakers[0] as any, "h2h", "Dallas Cowboys")!;
  assert.ok(Math.abs(q.fair - 0.2777) < 0.0005);
});

test("worked example: Dallas moneyline G and V, price check against Pinnacle", () => {
  const s = scoreSide("nfl", "h2h", "Dallas Cowboys", [close], splits);
  assert.equal(s.components.G, 0.9);
  assert.ok(s.components.V! > 0.4 && s.components.V! < 0.6, String(s.components.V));
  assert.equal(s.components.P, null); assert.equal(s.components.R, null); // one snapshot only
  assert.deepEqual(s.bestRetail, { book: "betrivers", price: 265, point: null });
  assert.ok(Math.abs(s.ev! - 1.35) < 0.05, String(s.ev));
});

test("spread: Pinnacle -7 vs retail -6.5 leans Seattle; mixed with the Dallas moneyline is a Pass", () => {
  const g = scoreGame("nfl", "Dallas Cowboys", "Seattle Seahawks", [close], splits);
  const spread = g.markets.find(m => m.market === "spreads")!;
  assert.equal(spread.best.side, "Seattle Seahawks");
  assert.equal(spread.best.components.V, 0.5);
  const moneyline = g.markets.find(m => m.market === "h2h")!;
  assert.equal(moneyline.best.side, "Dallas Cowboys");
  assert.ok(moneyline.best.score >= 30);
  assert.equal(g.status, "Tracking – not verified");
});

test("two snapshots give P (sharp move) and R (reverse line movement)", () => {
  const early = snap("2026-12-07T21:15:00Z", [book("pinnacle", sp(7.5)), book("draftkings", sp(7)), book("fanduel", sp(7))]);
  const late = snap("2026-12-08T01:05:00Z", [book("pinnacle", sp(6.5)), book("draftkings", sp(6.5)), book("fanduel", sp(6.5))]);
  const sx = { spreads: { "Dallas Cowboys": { tickets: 30, money: 40 }, "Seattle Seahawks": { tickets: 70, money: 60 } } };
  const s = scoreSide("nfl", "spreads", "Dallas Cowboys", [early, late], sx);
  // Dallas went from +7.5 to +6.5 at Pinnacle: 1 point toward Dallas / 1.5 full scale.
  assert.equal(s.components.P, 0.67);
  assert.equal(s.components.R, 1); // 70% of tickets on Seattle, line moved 0.5 toward Dallas
  assert.equal(s.components.G, 0.5);
  assert.equal(s.score, Math.round((25 * 0.5 + 20 + 20 * (1 / 1.5)) * 10) / 10);
});

test("labels and price check", () => {
  assert.equal(labelFor(55, 1.2), "Sharp");
  assert.equal(labelFor(55, 0.4), "Lean");
  assert.equal(labelFor(40, -0.5), "Pass – price gone");
  assert.equal(labelFor(40, null), "Lean – price not checked");
  assert.equal(labelFor(20, 5), "No sharp play");
});

test("Action Network match by nickname and start time; splits mapped to outcome names", () => {
  const an = [{ id: 1, start_time: "2026-12-08T01:15:00Z", away_team_id: 1, home_team_id: 2,
    teams: [{ id: 1, full_name: "Dallas Cowboys" }, { id: 2, full_name: "Seattle Seahawks" }],
    markets: { "15": { event: { moneyline: [{ side: "away", bet_info: { tickets: { percent: 15 }, money: { percent: 33 } } },
      { side: "home", bet_info: { tickets: { percent: 85 }, money: { percent: 67 } } }] } } } }];
  const g = matchAnGame(an, "Dallas Cowboys", "Seattle Seahawks", "2026-12-08T01:15:00Z");
  assert.equal(g?.id, 1);
  assert.equal(matchAnGame(an, "Dallas Cowboys", "Seattle Seahawks", "2026-12-09T01:15:00Z"), null);
  assert.deepEqual(anSplits(g, "Dallas Cowboys", "Seattle Seahawks")!.h2h!["Dallas Cowboys"], { tickets: 15, money: 33 });
});

test("status scores use no Odds API credits and cap Action Network pulls", async () => {
  const orig = (axios as any).get;
  let oddsApiCalls = 0;
  (axios as any).get = async (url: string) => { if (String(url).includes("the-odds-api")) oddsApiCalls++; return { data: [] }; };
  try {
    const games = Array.from({ length: 20 }, (_, i) => ({ sport: ["nfl", "nba", "nhl", "mlb"][i % 4], eventId: "e" + i,
      game: "A at H", awayTeam: "A", homeTeam: "H", commenceTime: new Date(Date.UTC(2026, 11, 1 + Math.floor(i / 4))).toISOString(),
      snapshots: 1, hasClose: false, firstCaptured: null, lastCaptured: null, snapshotsUrl: "" }));
    const pulls: string[] = [];
    const q = async () => ({ rows: [] as any[] });
    const out = await withSharpScores(q, games, async (l, d) => { pulls.push(`${l}|${d}`); return []; });
    assert.equal(out.length, 20);
    assert.equal(pulls.length, MAX_AN_PULLS);           // 20 sport/day combos requested, capped at 8
    assert.equal(new Set(pulls).size, pulls.length);     // never the same sport/day twice
    assert.equal(oddsApiCalls, 0);
  } finally { (axios as any).get = orig; }
});

test("Action Network backup check: lines vs our Odds API snapshot, splits sanity, manual links", async () => {
  const { crossCheckAn } = await import("./sharp-score");
  const o = (side: string, value: number | undefined, odds: number, t: number, m: number) => ({ side, value, odds, is_live: false, is_alt_market: false, bet_info: { tickets: { percent: t }, money: { percent: m } } });
  const anGame = (awaySpread: number, ticketsAway = 64) => ({ markets: { "15": { event: {
    spread: [o("away", awaySpread, -110, ticketsAway, 63), o("home", -awaySpread, -110, 100 - ticketsAway, 37)],
    moneyline: [o("away", undefined, 250, 15, 33), o("home", undefined, -314, 85, 67)],
  } } } });
  const ok = crossCheckAn("nfl", anGame(6.5), "Dallas Cowboys", "Seattle Seahawks", [close]);
  assert.equal(ok.status, "agrees");
  assert.deepEqual(ok.lines[0], { market: "spread (away)", actionNetwork: 6.5, oddsApiRetail: 6.5, gap: 0, ok: true });
  assert.equal(ok.lines[2].ok, true);
  assert.deepEqual(ok.splits.map(s => [s.market, s.ok]), [["spread", true], ["total", false], ["moneyline", true]]);
  assert.equal(ok.manualChecks.length, 3);
  const bad = crossCheckAn("nfl", anGame(4.5), "Dallas Cowboys", "Seattle Seahawks", [close]);
  assert.equal(bad.status, "disagrees");
  assert.equal(bad.lines[0].gap, 2);
  const badSplit = crossCheckAn("nfl", anGame(6.5, 80), "Dallas Cowboys", "Seattle Seahawks", [close]);
  assert.equal(badSplit.splits[0].ok, true); // 80/20 still sums to 100
  assert.equal(crossCheckAn("nfl", null, "A", "H", [close]).status, "not checked");
});

test("splits are left out of the score when Action Network's line disagrees with our snapshot", async () => {
  const rows = [{ sport: "nfl", event_id: "e1", captured_at: new Date(close.capturedAt), is_close: true, bookmakers: close.bookmakers }];
  const q = async () => ({ rows });
  const g = [{ sport: "nfl", eventId: "e1", game: "Dallas Cowboys at Seattle Seahawks", awayTeam: "Dallas Cowboys", homeTeam: "Seattle Seahawks",
    commenceTime: "2026-12-08T01:15:00.000Z", snapshots: 1, hasClose: true, firstCaptured: null, lastCaptured: null, snapshotsUrl: "" }];
  const mk = (awaySpread: number) => [{ id: 9, start_time: "2026-12-08T01:15:00Z", away_team_id: 1, home_team_id: 2,
    teams: [{ id: 1, full_name: "Dallas Cowboys" }, { id: 2, full_name: "Seattle Seahawks" }],
    markets: { "15": { event: {
      spread: [{ side: "away", value: awaySpread, odds: -110, bet_info: { tickets: { percent: 64 }, money: { percent: 63 } } }, { side: "home", value: -awaySpread, odds: -110, bet_info: { tickets: { percent: 36 }, money: { percent: 37 } } }],
      moneyline: [{ side: "away", odds: 250, bet_info: { tickets: { percent: 15 }, money: { percent: 33 } } }, { side: "home", odds: -314, bet_info: { tickets: { percent: 85 }, money: { percent: 67 } } }],
    } } } }];
  const [agree] = await withSharpScores(q, g, async () => mk(6.5));
  assert.equal(agree.actionNetworkCheck.status, "agrees");
  assert.equal(agree.sharpScore!.markets.find(m => m.market === "h2h")!.best.components.G, 0.9);
  const [disagree] = await withSharpScores(q, g, async () => mk(3.5));
  assert.equal(disagree.actionNetworkCheck.status, "disagrees");
  assert.equal(disagree.splitsSource, null);
  assert.equal(disagree.sharpScore!.markets.find(m => m.market === "h2h")!.best.components.G, null);
});

test("arbitrage: best prices at two books that lock a profit, with equal-payout stakes", async () => {
  const { findArbs } = await import("./sharp-score");
  // Dallas +270 at BetRivers, Seattle -250 at DraftKings: 1/3.7 + 1/1.4 = 0.9846 → +1.57%
  const s = snap("2026-12-08T01:05:14Z", [book("betrivers", ml(270, -345)), book("draftkings", ml(240, -250)), book("pinnacle", ml(300, -380))]);
  const arbs = findArbs(s, "Dallas Cowboys", "Seattle Seahawks");
  const us = arbs.find(a => a.scope === "usRetail")!;
  assert.equal(us.marginPct, 1.57);
  assert.deepEqual(us.legs.map(l => [l.book, l.price, l.stake]), [["betrivers", 270, 27.45], ["draftkings", -250, 72.55]]);
  // Payout is equal either way.
  assert.ok(Math.abs(27.45 * 3.7 - 72.55 * 1.4) < 0.1);
  // With Pinnacle included, Dallas +300 makes a bigger arb.
  const all = arbs.find(a => a.scope === "allBooks")!;
  assert.equal(all.legs[0].book, "pinnacle");
  assert.ok(all.marginPct > us.marginPct);
});

test("arbitrage: spreads pair only matching numbers, and normal markets show none", async () => {
  const { findArbs } = await import("./sharp-score");
  // +7 +105 at FanDuel vs -7 +105 at BetMGM is an arb; -6.5 at DraftKings must not pair with +7.
  const s = snap("t", [book("fanduel", sp(7, 105, -125)), book("betmgm", sp(7, -125, 105)), book("draftkings", sp(6.5, 110, -130))]);
  const arbs = findArbs(s, "Dallas Cowboys", "Seattle Seahawks").filter(a => a.scope === "usRetail");
  assert.equal(arbs.length, 1);
  assert.equal(arbs[0].line, "Dallas Cowboys +7");
  assert.deepEqual(arbs[0].legs.map(l => [l.book, l.point]), [["fanduel", 7], ["betmgm", -7]]);
  assert.deepEqual(findArbs(close, "Dallas Cowboys", "Seattle Seahawks"), []);
});
