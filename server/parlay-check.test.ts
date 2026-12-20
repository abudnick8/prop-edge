import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  americanFromProb, americanFromDecimal, decimalFromAmerican, probFromAmerican, parsePrice, kalshiFee, polymarketFee,
  breakEvenFor, verdictFor, bandFor, gradeLeg, legsCanAllWin, evaluateTicket, SportModel, gameFromRow, backtest,
  SPORTS, MAX_LEGS, type HistRow, type Leg, type StatusMap, type Sport,
} from "../shared/parlay-check";
import {
  parlayCheckEnabled, registerParlayCheckRoutes, rowsFor, modelFor, evaluatePayload, anFinalRow, kalshiPropsFromEvents,
  nflRowsFromCsv, syncAll, resetParlayCheckAllState, buildTonight, STATUS, type Fetchers,
} from "./parlay-check";
import { validateSport, statusFrom, loadRows } from "../script/parlay-check-validate";

const ALL_VALID: StatusMap = Object.fromEntries(SPORTS.map(s => [s, { ml: "validated", spread: "validated", total: "validated" }])) as StatusMap;

function leg(p: Partial<Leg>): Leg {
  return { sport: "nba", gameKey: "g1", kind: "ml", side: "home", market: { mlHome: -150, mlAway: 130, spreadHome: -3.5, spreadHomeOdds: -110, spreadAwayOdds: -110, total: 220.5, overOdds: -110, underOdds: -110 }, ...p };
}

test("A1 conversions and round trips at the edges", () => {
  for (const a of [-10000, -101, 100, 101, 5000]) {
    const p = probFromAmerican(a);
    const back = americanFromProb(p);
    assert.equal(Math.abs(back), Math.abs(a) === 100 ? 100 : Math.abs(a), `american ${a}`);
    assert.ok(Math.abs(decimalFromAmerican(a) - 1 / p) < 1e-12);
    assert.equal(americanFromDecimal(decimalFromAmerican(a)), a === 100 ? 100 : a);
  }
  for (const c of [0.01, 0.5, 0.99]) {
    const r = parsePrice(String(c), "contract");
    assert.ok(r.ok && Math.abs(r.prob - c) < 1e-12);
    if (r.ok) assert.ok(Math.abs(probFromAmerican(r.american) - c) < 0.0051);
  }
  assert.equal(americanFromProb(0.5), -100);
  assert.throws(() => americanFromProb(1));
});

test("A2 price parsing in every format, and a bare 45 asks", () => {
  const prob = (t: string) => { const r = parsePrice(t); assert.ok(r.ok, t); return r.ok ? r.prob : NaN; };
  assert.equal(prob("0.45"), 0.45);
  assert.equal(prob(".45"), 0.45);
  assert.equal(prob("45c"), 0.45);
  assert.equal(prob("45¢"), 0.45);
  assert.ok(Math.abs(prob("2.30") - 1 / 2.3) < 1e-12);
  assert.ok(Math.abs(prob("-150") - 0.6) < 1e-12);
  assert.ok(Math.abs(prob("+130") - 100 / 230) < 1e-12);
  const r = parsePrice("45");
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.ambiguous, true);
  const c = parsePrice("45", "contract");
  assert.ok(c.ok && c.prob === 0.45);
  assert.equal(parsePrice("-50", "american").ok, false);
  assert.equal(parsePrice("0.9", "decimal").ok, false);
  assert.equal(parsePrice("abc").ok, false);
});

test("A3 Kalshi fees round up to the cent", () => {
  assert.equal(kalshiFee(0.5, 100), 1.75);
  assert.equal(kalshiFee(0.25, 100), 1.32);
  assert.equal(kalshiFee(0.1, 100), 0.63);
  assert.equal(kalshiFee(0.45, 1), 0.02);
  assert.equal(kalshiFee(0.5, 100, { maker: true }), 0);
  assert.equal(kalshiFee(0.5, 100, { maker: true, combo: true }), 0.88);
  const be = breakEvenFor(0.5, { venue: "kalshi", contracts: 100 });
  assert.equal(be.breakEven, 0.5175);
  assert.equal(breakEvenFor(0.5, { venue: "sportsbook" }).breakEven, 0.5);
});

test("A4 Polymarket fees", () => {
  assert.equal(polymarketFee(0.5, 100), 1.25);
  assert.equal(polymarketFee(0.1, 100), 0.45);
  assert.equal(polymarketFee(0.5, 100, { maker: true }), 0);
  assert.equal(polymarketFee(0.5, 100, { rate: 0.11 }), 2.75);
  assert.equal(breakEvenFor(0.5, { venue: "polymarket_us", contracts: 100 }).feeTotal, 2.75);
});

test("A5 verdict boundaries, band widening and blockers", () => {
  assert.equal(bandFor(1, false), 0.05);
  assert.equal(bandFor(4, false), 0.05);
  assert.ok(Math.abs(bandFor(6, false) - 0.07) < 1e-12);
  assert.ok(Math.abs(bandFor(6, true) - 0.09) < 1e-12);
  assert.ok(Math.abs(bandFor(10, false) - 0.11) < 1e-12);
  assert.equal(verdictFor(0.53, 0.5, 2, false).verdict, "BET");        // +6%
  assert.equal(verdictFor(0.52, 0.5, 2, false).verdict, "CLOSE");      // +4%
  assert.equal(verdictFor(0.48, 0.5, 2, false).verdict, "CLOSE");      // -4%
  assert.equal(verdictFor(0.47, 0.5, 2, false).verdict, "PASS");       // -6%
  assert.equal(verdictFor(0.53, 0.5, 6, false).verdict, "CLOSE");      // band 7%
  assert.equal(verdictFor(0.54, 0.5, 6, false).verdict, "BET");
  assert.equal(verdictFor(0.53, 0.5, 2, true).verdict, "CLOSE");       // thin band 7%
  const b = verdictFor(0.6, 0.5, 2, false, ["player props are a market check only"]);
  assert.equal(b.verdict, "CLOSE");
  assert.match(b.sentence, /stops at CLOSE/);
  assert.equal(verdictFor(0.4, 0.5, 2, false, ["x"]).verdict, "PASS");
  assert.equal(verdictFor(0.6, 0.5, 2, false).expectedPer100, 20);
});

test("A6 grading, pushes and impossible same-game combinations", () => {
  assert.equal(gradeLeg("ml", "home", null, 3, 2), "win");
  assert.equal(gradeLeg("spread", "home", -3, 20, 17), "push");
  assert.equal(gradeLeg("spread", "away", 3.5, 17, 20), "win");
  assert.equal(gradeLeg("total", "over", 45, 24, 21), "push");
  assert.equal(gradeLeg("total", "under", 45.5, 24, 21), "win");
  const home = leg({ kind: "ml", side: "home" }), away = leg({ kind: "ml", side: "away" });
  assert.equal(legsCanAllWin([home, away], 175), false);
  assert.equal(legsCanAllWin([leg({ kind: "spread", side: "home", line: -10.5 }), leg({ kind: "spread", side: "away", line: 5.5 })], 175), false);
  assert.equal(legsCanAllWin([leg({ kind: "total", side: "over", line: 230.5 }), leg({ kind: "total", side: "under", line: 220.5 })], 175), false);
  assert.equal(legsCanAllWin([leg({ kind: "spread", side: "home", line: -3.5 }), leg({ kind: "total", side: "over", line: 220.5 })], 175), true);
  // nested legs: home -3.5 and home ML can both win
  assert.equal(legsCanAllWin([leg({ kind: "spread", side: "home", line: -3.5 }), home], 175), true);
});

test("A7 ticket: same-game detection, nested legs, props and per-leg pricing rules", () => {
  const m = modelFor("nba");
  const models = { nba: m };
  // two games, sportsbook per-leg prices multiply
  const t1 = evaluateTicket({ legs: [leg({ priceText: "-150" }), leg({ gameKey: "g2", priceText: "-150" })], setup: { venue: "sportsbook" } }, models, ALL_VALID);
  assert.ok(t1.ok);
  assert.equal(t1.sameGame.length, 0);
  const nv = 0.6 / (0.6 + 100 / 230);
  assert.ok(Math.abs(t1.chance! - nv * nv) < 1e-9);
  assert.equal(t1.price?.source, "legs");
  assert.ok(Math.abs(t1.price!.decimal - (5 / 3) ** 2) < 1e-9);
  // same game, nested (home -3.5 and home ML): joint chance capped at the smaller leg
  const t2 = evaluateTicket({ legs: [leg({ kind: "spread", side: "home", line: -3.5 }), leg({})], priceText: "+120", setup: { venue: "sportsbook" } }, models, ALL_VALID);
  assert.ok(t2.ok);
  assert.equal(t2.sameGame.length, 1);
  assert.ok(t2.sameGame[0].measured);
  assert.ok(t2.chance! <= Math.min(...t2.legs.map(l => l.estimate!.chance)) + 1e-12);
  assert.ok(t2.chance! > t2.independentChance!);
  // same game per-leg prices are not multiplied
  const t3 = evaluateTicket({ legs: [leg({ kind: "spread", side: "home", line: -3.5, priceText: "-110" }), leg({ priceText: "-150" })], setup: { venue: "sportsbook" } }, models, ALL_VALID);
  assert.equal(t3.price, null);
  assert.ok(t3.warnings.some(w => /priced as one ticket/.test(w)));
  // impossible
  const t4 = evaluateTicket({ legs: [leg({}), leg({ side: "away" })], priceText: "+300", setup: { venue: "sportsbook" } }, models, ALL_VALID);
  assert.equal(t4.ok, false);
  assert.ok(t4.errors.some(e => /cannot all win/.test(e)));
  // same-game prop: unmeasured, never BET
  const t5 = evaluateTicket({ legs: [leg({}), leg({ kind: "prop", side: "yes", propChance: 0.9, propLabel: "Star 20+ points" })], priceText: "+500", setup: { venue: "sportsbook" } }, models, ALL_VALID);
  assert.ok(t5.ok);
  assert.equal(t5.sameGame[0].measured, false);
  assert.notEqual(t5.verdict?.verdict, "BET");
  assert.ok(t5.blockers.some(b => /correlation is not measured/.test(b)));
  // same game ML + spread + prop: the measured line link is kept, only the prop multiplies in
  const t5b = evaluateTicket({ legs: [leg({ kind: "spread", side: "home", line: -3.5 }), leg({}), leg({ kind: "prop", side: "yes", propChance: 0.4, propLabel: "Star 20+ points" })], priceText: "+500", setup: { venue: "sportsbook" } }, models, ALL_VALID);
  assert.ok(t5b.ok);
  assert.ok(Math.abs(t5b.chance! - t2.chance! * 0.4) < 1e-9);
  assert.notEqual(t5b.verdict?.verdict, "BET");
  // Kalshi singles are not a parlay
  const t6 = evaluateTicket({ legs: [leg({ priceText: "0.55" }), leg({ gameKey: "g2", priceText: "0.55" })], setup: { venue: "kalshi", contracts: 100 } }, models, ALL_VALID);
  assert.equal(t6.price, null);
  assert.ok(t6.legs.every(l => l.single));
  // duplicates and too many legs
  assert.equal(evaluateTicket({ legs: [leg({}), leg({})], setup: { venue: "sportsbook" } }, models, ALL_VALID).ok, false);
  assert.equal(evaluateTicket({ legs: Array.from({ length: MAX_LEGS + 1 }, (_, i) => leg({ gameKey: `g${i}` })), setup: { venue: "sportsbook" } }, models, ALL_VALID).ok, false);
  assert.equal(evaluateTicket({ legs: Array.from({ length: MAX_LEGS }, (_, i) => leg({ gameKey: `g${i}` })), priceText: "+5000", setup: { venue: "sportsbook" } }, models, ALL_VALID).ok, true);
});

test("A8 unvalidated leg types never say BET and off leg types are refused", () => {
  const models = { nba: modelFor("nba") };
  const market = { ...ALL_VALID, nba: { ml: "market", spread: "validated", total: "off" } } as StatusMap;
  const r = evaluateTicket({ legs: [leg({})], priceText: "+300", setup: { venue: "sportsbook" } }, models, market);
  assert.ok(r.ok);
  assert.equal(r.verdict?.verdict, "CLOSE");
  const off = evaluateTicket({ legs: [leg({ kind: "total", side: "over", line: 220.5 })], priceText: "-110", setup: { venue: "sportsbook" } }, models, market);
  assert.equal(off.ok, false);
  const good = evaluateTicket({ legs: [leg({})], priceText: "+300", setup: { venue: "sportsbook" } }, models, ALL_VALID);
  assert.equal(good.verdict?.verdict, "BET");
  assert.equal(evaluateTicket({ legs: [leg({ sport: "mlb", kind: "spread", line: -1 })], priceText: "+150", setup: { venue: "sportsbook" } }, { mlb: modelFor("mlb") }, ALL_VALID).ok, false);
});

test("A9 seeds load with three seasons and sane rows", () => {
  const min: Record<Sport, number> = { nfl: 2500, nba: 3500, mlb: 6000, nhl: 3500 };
  for (const s of SPORTS) {
    const rows = rowsFor(s);
    assert.ok(rows.length >= min[s], `${s} has ${rows.length}`);
    const seasons = new Set(rows.map(r => r[1]));
    assert.ok(seasons.size >= 3, `${s} seasons`);
    for (const r of rows.slice(0, 200)) {
      assert.match(r[0], /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(Number.isFinite(r[5]) && Number.isFinite(r[6]));
    }
    const withMl = rows.filter(r => r[7] != null && r[8] != null).length;
    assert.ok(withMl / rows.length > 0.95, `${s} moneylines ${withMl}/${rows.length}`);
  }
});

test("A10 committed status file matches a fresh validation run", () => {
  const reports = SPORTS.map(s => validateSport(s, loadRows(s)));
  assert.deepEqual(statusFrom(reports), STATUS.status);
  const doc = fs.readFileSync("docs/parlay-check-validation.md", "utf8");
  for (const s of ["NFL", "NBA", "MLB", "NHL"]) assert.match(doc, new RegExp(`## ${s}`));
});

test("A11 flag is off by default and every route answers enabled:false", async () => {
  assert.equal(parlayCheckEnabled({} as any), false);
  assert.equal(parlayCheckEnabled({ PARLAY_CHECK_ALL_SPORTS: "0" } as any), false);
  assert.equal(parlayCheckEnabled({ PARLAY_CHECK_ALL_SPORTS: "true" } as any), true);
  const routes: Record<string, Function> = {};
  const app: any = { get: (p: string, h: Function) => { routes[`GET ${p}`] = h; }, post: (p: string, h: Function) => { routes[`POST ${p}`] = h; } };
  registerParlayCheckRoutes(app, undefined as any, {} as any);
  assert.equal(Object.keys(routes).length, 5);
  for (const h of Object.values(routes)) {
    let body: any = null;
    await h({ query: { sport: "nba" }, body: {} }, { json: (b: any) => { body = b; }, status() { return this; } });
    assert.deepEqual(body, { enabled: false });
  }
});

test("A12 feeds: Action Network finals, Kalshi props, nflverse rows, tonight fallback and sync", async () => {
  const g = {
    id: 1, status: "complete", type: "reg", start_time: "2026-12-20T00:30:00Z", home_team_id: 10, away_team_id: 20,
    teams: [{ id: 10, abbr: "BOS", full_name: "Boston Celtics" }, { id: 20, abbr: "NYK", full_name: "New York Knicks" }],
    boxscore: { total_home_points: 110, total_away_points: 100 },
    markets: { "15": { event: {
      moneyline: [{ side: "home", odds: -200 }, { side: "away", odds: 170 }],
      spread: [{ side: "home", value: -5.5, odds: -110 }, { side: "away", value: 5.5, odds: -110 }, { side: "home", value: -9.5, odds: 150, is_alt_market: true }],
      total: [{ side: "over", value: 221.5, odds: -105 }, { side: "under", value: 221.5, odds: -115 }],
    } } },
  };
  const row = anFinalRow(g, 2026)!;
  assert.deepEqual(row, ["2026-12-19", 2026, 0, "BOS", "NYK", 110, 100, -200, 170, -5.5, -110, -110, 221.5, -105, -115]);
  const props = kalshiPropsFromEvents([{ event_ticker: "E", title: "Knicks at Celtics", markets: [{ ticker: "T", status: "active", yes_sub_title: "Jalen Brunson: 25+", yes_bid_dollars: "0.40", yes_ask_dollars: "0.44" }] }], "Points");
  assert.equal(props.length, 1);
  assert.equal(props[0].mid, 0.42);
  const csv = "season,game_type,gameday,home_team,away_team,home_score,away_score,home_moneyline,away_moneyline,spread_line,home_spread_odds,away_spread_odds,total_line,over_odds,under_odds\n2026,REG,2026-12-21,KC,LV,27,10,-400,310,9.5,-110,-110,44.5,-110,-110\n2026,REG,2026-12-28,KC,DEN,NA,NA,-150,130,3,-110,-110,45,-110,-110";
  assert.deepEqual(nflRowsFromCsv(csv, "2026-12-19"), [["2026-12-21", 2026, 0, "KC", "LV", 27, 10, -400, 310, -9.5, -110, -110, 44.5, -110, -110]]);

  const f: Fetchers = {
    anBoard: async () => { throw new Error("403"); },
    espnBoard: async () => [{ id: "9", date: "2026-12-21T00:00Z", competitions: [{ status: { type: { state: "pre" } }, competitors: [
      { homeAway: "home", team: { abbreviation: "BOS", displayName: "Boston Celtics" } }, { homeAway: "away", team: { abbreviation: "NYK", displayName: "New York Knicks" } }],
      odds: [{ provider: { name: "DraftKings" }, spread: -4.5, overUnder: 224.5, moneyline: { home: { close: { odds: "-180" } }, away: { close: { odds: "+150" } } } }] }] }],
    nflverse: async () => csv,
    kalshiEvents: async () => [],
  };
  const tn = await buildTonight("nba", Date.parse("2026-12-20T18:00:00Z"), f);
  assert.equal(tn.games.length, 1);
  assert.equal(tn.games[0].market.mlHome, -180);
  assert.equal(tn.games[0].market.spreadHome, -4.5);

  resetParlayCheckAllState();
  const before = rowsFor("nba").length;
  let calls = 0;
  const f2: Fetchers = { ...f, anBoard: async (_l, d) => { calls++; return d === "2026-12-19" || d === "2026-12-20" ? [{ ...g, start_time: `${d}T23:00:00Z` }] : []; } };
  const added = await syncAll(Date.parse("2026-12-21T15:00:00Z"), f2);
  assert.ok(calls <= 3 * 45);
  assert.ok(added.nba >= 1);
  assert.ok(rowsFor("nba").length > before);
  resetParlayCheckAllState();
  assert.equal(rowsFor("nba").length, before);
});

test("A13 evaluate endpoint body is cleaned and backtest is reproducible", () => {
  const r: any = evaluatePayload({ legs: [{ sport: "nba", gameKey: "x", kind: "ml", side: "home", market: { mlHome: "-150", mlAway: "130" } }], priceText: "-120", setup: { venue: "bogus" } });
  assert.ok(r.ok);
  assert.ok(r.price.breakEven.breakEven > r.price.prob, "Kalshi taker fee applied by default");
  const bad: any = evaluatePayload({ legs: [{ sport: "cfb", kind: "ml" }] });
  assert.equal(bad.ok, false);
  const m = new SportModel("nhl", (rowsFor("nhl") as HistRow[]).map(gameFromRow));
  const a = backtest(m, "ml", 3, "2025-10-01", "2026-06-30"), b = backtest(m, "ml", 3, "2025-10-01", "2026-06-30");
  assert.deepEqual(a.summary, b.summary);
  assert.ok(a.summary.nights > 100);
  assert.ok(a.summary.hitPct > 5 && a.summary.hitPct < 60);
});

test("A14 an offseason day with no games is empty, not an error, even when ESPN is blocked", async () => {
  const f: Fetchers = {
    anBoard: async () => [],
    espnBoard: async () => { throw new Error("site.api.espn.com returned 403"); },
    nflverse: async () => "",
    kalshiEvents: async () => [],
  };
  const tn = await buildTonight("mlb", Date.parse("2026-12-20T18:00:00Z"), f);
  assert.equal(tn.games.length, 0);
  const both: Fetchers = { ...f, anBoard: async () => { throw new Error("down"); } };
  await assert.rejects(buildTonight("mlb", Date.parse("2026-12-20T18:00:00Z"), both), /403/);
});
