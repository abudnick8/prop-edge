import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MLB_L03, NFL_R3, consensus, medianPrice, mlbClv, mlbDecide, mlbEvaluate, mlbGamesFromSchedule, mlbGradeUnder,
  nflClv, nflDecide, nflEvaluate, nflGradeSpread, nflRating, nflTeam, quotesFromOddsApi, stopStatus, summarize,
  type BookQuote, type Grade, type MlbGame, type TrackedBet,
} from "./lead-rules";

// Real MLB Stats API schedule entries, trimmed to the matchups below.
const schedule = JSON.parse(readFileSync(new URL("./lead-rules.fixtures.json", import.meta.url), "utf8"));
const games = mlbGamesFromSchedule(schedule);
/** The entry for gamePk on its played date (the last bucket where it appears). */
const g = (pk: number, date?: string): MlbGame => {
  const all = games.filter(x => x.gamePk === pk && (!date || x.date === date));
  assert.ok(all.length, `fixture has ${pk}`);
  return all[all.length - 1];
};
const window3 = (t: MlbGame) => games.filter(x => x.date <= t.date && Date.parse(x.date) >= Date.parse(t.date) - 2 * 86_400_000);
const evalPk = (pk: number, date?: string) => { const t = g(pk, date); return mlbEvaluate(t, window3(t)); };
const quotes = (line: number, prices: number[]): BookQuote[] =>
  ["draftkings", "fanduel", "betmgm", "williamhill_us", "betrivers"].slice(0, prices.length).map((book, i) => ({ book, line, price: prices[i] }));

// ── MLB: the 10 specification cases ────────────────────────────────────────

test("MLB 1: MIN @ BAL game 2 after a 1-2 game two days earlier qualifies and wins", () => {
  const d = evalPk(824862);
  assert.equal(d.status, "QUALIFIES");
  assert.deepEqual(d.status === "QUALIFIES" && d.prev, { gamePk: 824865, date: "2026-03-26", awayScore: 1, homeScore: 2, dayGap: 2 });
  assert.deepEqual(mlbGradeUnder(g(824862), 7.5, -105), { outcome: "WIN", units: 0.9524 });
});

test("MLB 2: PIT @ CIN after 0-2 qualifies; 11 runs over 9 loses 1 unit", () => {
  assert.equal(evalPk(824537).status, "QUALIFIES");
  assert.deepEqual(mlbGradeUnder(g(824537), 9.0, -108), { outcome: "LOSS", units: -1 });
});

test("MLB 3: MIA @ DET qualifies; landing exactly on 7 is a push", () => {
  assert.equal(evalPk(824294).status, "QUALIFIES");
  assert.deepEqual(mlbGradeUnder(g(824294), 7.0, -100), { outcome: "PUSH", units: 0 });
  assert.equal(mlbGradeUnder(g(824294), 7.5, -100)!.outcome, "WIN");
});

test("MLB 4: doubleheader game 2 uses game 1 the same day; -120 is inside the cap", () => {
  const d = evalPk(824460, "2026-04-05");
  assert.equal(d.status, "QUALIFIES");
  assert.equal(d.status === "QUALIFIES" && d.prev.gamePk, 824459);
  assert.equal(d.status === "QUALIFIES" && d.prev.dayGap, 0);
  assert.equal(mlbDecide(quotes(7.5, [-120, -120, -120])).decision, "BET");
  assert.equal(mlbGradeUnder(g(824460, "2026-04-05"), 7.5, -120)!.outcome, "LOSS");
});

test("MLB 4b: doubleheader game 2 waits while game 1 is unfinished", () => {
  const t = g(824460, "2026-04-05");
  const live = window3(t).map(x => (x.gamePk === 824459 ? { ...x, statusCode: "I", awayScore: 1, homeScore: 0 } : x));
  assert.deepEqual(mlbEvaluate(t, live), { status: "WAIT", reason: "earlier game today not final" });
});

test("MLB 5: a rainout between games is ignored; two days back still links the series", () => {
  const d = evalPk(777735, "2025-05-29");
  assert.equal(d.status, "QUALIFIES");
  assert.equal(d.status === "QUALIFIES" && d.prev.gamePk, 777748);
  // The postponed placeholder carries abstractGameCode F but must never count as final.
  const placeholder = games.find(x => x.gamePk === 777735 && x.date === "2025-05-28")!;
  assert.equal(placeholder.statusCode, "DR");
  assert.equal(mlbGradeUnder(placeholder, 8.0, -115), null);
});

test("MLB 6: suspended game resumed next day; its 1-3 final decides; the resumption is never a bet", () => {
  const d = evalPk(745173);
  assert.equal(d.status, "NO_BET");
  assert.equal(d.status === "NO_BET" && d.prev?.gamePk, 745180);
  assert.equal(evalPk(745180, "2024-05-22").status, "NO_BET");
  assert.equal((evalPk(745180, "2024-05-22") as any).reason, "resumed suspended game");
});

test("MLB 7: qualifies on score but -123 is worse than -120, so PASS", () => {
  assert.equal(evalPk(823892).status, "QUALIFIES");
  const d = mlbDecide(quotes(7.5, [-123, -123, -125]));
  assert.equal(d.decision, "PASS");
  assert.match((d as any).reason, /-123 is worse than -120/);
});

test("MLB 8: a 3-0 previous game does not qualify", () => {
  const d = evalPk(824540);
  assert.equal(d.status, "NO_BET");
  assert.equal((d as any).reason, "previous game 3-0");
});

test("MLB 9: series game 1 is never a bet", () => {
  assert.deepEqual(evalPk(824865), { status: "NO_BET", reason: "series game 1" });
});

test("MLB 10: no park or total filter - Coors at 11 qualifies and wins", () => {
  assert.equal(evalPk(824379).status, "QUALIFIES");
  assert.deepEqual(mlbGradeUnder(g(824379), 11.0, -105), { outcome: "WIN", units: 0.9524 });
});

test("MLB: game 3 after a 4-1 game does not qualify", () => {
  assert.equal(evalPk(824864).status, "NO_BET");
});

test("MLB: a game called before the 9th is void, never a win", () => {
  const short = { ...g(824862), statusCode: "FR", innings: 6 };
  assert.deepEqual(mlbGradeUnder(short, 7.5, -105), { outcome: "VOID", units: 0 });
});

test("MLB: a matching game three days back does not count", () => {
  const t = g(824862);
  const shifted = window3(t).map(x => (x.gamePk === 824865 ? { ...x, date: "2026-03-25" } : x));
  assert.equal(mlbEvaluate(t, shifted).status, "NO_BET");
});

// ── Line choice from the retail books ──────────────────────────────────────

test("consensus: most common total, median price among books on that total", () => {
  const q: BookQuote[] = [
    { book: "draftkings", line: 8.5, price: -110 }, { book: "fanduel", line: 8.5, price: -115 },
    { book: "betmgm", line: 8, price: -125 }, { book: "williamhill_us", line: 8.5, price: -105 },
  ];
  const c = mlbDecide(q);
  assert.equal(c.decision, "BET");
  assert.equal(c.decision === "BET" && c.total, 8.5);
  assert.equal(c.decision === "BET" && c.price, -110);
});

test("consensus: a tie goes to the higher total for an Under; even counts take the worse middle price", () => {
  const q: BookQuote[] = [
    { book: "draftkings", line: 8, price: -105 }, { book: "fanduel", line: 8, price: -110 },
    { book: "betmgm", line: 8.5, price: -118 }, { book: "williamhill_us", line: 8.5, price: -112 },
  ];
  const c = mlbDecide(q);
  assert.equal(c.decision === "BET" && c.total, 8.5);
  assert.equal(c.decision === "BET" && c.price, -118);
  assert.equal(medianPrice([-110, +105]), -110);
});

test("consensus: fewer than 3 books, or no line on 2 books, is a PASS - never a default price", () => {
  assert.deepEqual(mlbDecide(quotes(8.5, [-110, -110])).decision, "PASS");
  const scattered: BookQuote[] = [
    { book: "draftkings", line: 8, price: -110 }, { book: "fanduel", line: 8.5, price: -110 }, { book: "betmgm", line: 9, price: -110 },
  ];
  assert.equal(mlbDecide(scattered).decision, "PASS");
  const noPrice: BookQuote[] = quotes(8.5, [-110, -110]).concat([{ book: "betmgm", line: 8.5, price: null }]);
  assert.equal(mlbDecide(noPrice).decision, "PASS");
  // Non-retail books (Pinnacle) are stored but never set the line.
  assert.equal(consensus([...quotes(8.5, [-110, -110]), { book: "pinnacle", line: 8.5, price: -108 }], t => t[0]).ok, false);
});

test("quotesFromOddsApi reads Odds API snapshot outcomes", () => {
  const bm = [{ key: "draftkings", markets: [{ key: "totals", outcomes: [{ name: "Over", price: -110, point: 8.5 }, { name: "Under", price: -110, point: 8.5 }] }] },
    { key: "fanduel", markets: [{ key: "h2h", outcomes: [] }] }];
  assert.deepEqual(quotesFromOddsApi(bm, "totals", "Under"), [{ book: "draftkings", line: 8.5, price: -110 }]);
});

test("MLB CLV: higher bet total than close is positive", () => {
  assert.deepEqual(mlbClv({ total: 8.5, price: -110 }, { total: 8, price: -110 }), { runs: 0.5, pp: 4.5 });
  assert.ok(mlbClv({ total: 8, price: -110 }, { total: 8, price: -120 }).pp > 0);
});

// ── NFL: the 10 specification cases (HFA 2.0, G = 16 before 2021, 17 after) ─

const nflCases: Array<[number, number, string, string, number, number, number, number, number, "home" | "away", number, "WIN" | "LOSS"]> = [
  // season, week, away, home, W_away, W_home, spread_home, implied, gap, side, result, outcome
  [2007, 3, "BUF", "NE", 6.0, 11.5, 16.5, 13.31, -3.19, "away", 31, "LOSS"],
  [2008, 3, "CLE", "BAL", 8.0, 6.0, 2.5, -1.99, -4.49, "away", 18, "LOSS"],
  [2009, 4, "OAK", "HOU", 6.0, 8.5, 9.0, 6.96, -2.04, "away", 23, "LOSS"],
  [2010, 2, "NO", "SF", 10.5, 9.0, -4.5, -1.08, 3.42, "home", -3, "WIN"],
  [2012, 2, "DAL", "SEA", 8.5, 7.5, -3.0, 0.05, 3.05, "home", 20, "WIN"],
  [2016, 5, "PHI", "DET", 6.5, 7.0, -3.5, 3.00, 6.50, "home", 1, "WIN"],
  [2017, 6, "SF", "WAS", 5.0, 7.5, 12.0, 7.17, -4.83, "away", 2, "WIN"],
  [2018, 4, "SEA", "ARI", 7.5, 6.0, -3.5, -1.01, 2.49, "home", -3, "WIN"],
  [2022, 3, "BAL", "NE", 9.5, 8.5, -2.5, 0.16, 2.66, "home", -11, "LOSS"],
  [2026, 4, "NYJ", "CHI", 5.5, 9.5, 3.5, 9.60, 6.10, "home", 11, "WIN"],
];
for (const [season, week, away, home, wa, wh, sh, implied, gap, side, result, outcome] of nflCases) {
  test(`NFL ${season} wk${week} ${away} @ ${home}: gap ${gap} -> ${side}, ${outcome}`, () => {
    const d = nflEvaluate({ season, week, gameType: "REG", awayWinTotal: wa, homeWinTotal: wh, spreadHome: sh });
    assert.equal(d.decision, "BET");
    if (d.decision !== "BET") return;
    assert.ok(Math.abs(d.implied - implied) < 0.011, `implied ${d.implied}`);
    assert.ok(Math.abs(d.gap - gap) < 0.011, `gap ${d.gap}`);
    assert.equal(d.side, side);
    assert.equal(nflGradeSpread(side, sh, result, -110).outcome, outcome);
  });
}

test("NFL worked 2026 week 1: SF @ LA qualifies (+2.41, LA -3.5 at -115) and loses; NE @ SEA does not", () => {
  const la = nflEvaluate({ season: 2026, week: 1, gameType: "REG", awayWinTotal: 9.5, homeWinTotal: 11.5, spreadHome: 3.5 });
  assert.equal(la.decision === "BET" && la.side, "home");
  assert.ok(la.decision === "BET" && Math.abs(la.gap - 2.41) < 0.011);
  assert.ok(Math.abs(nflRating(11.5, 2026) - 5.755) < 0.001 && Math.abs(nflRating(9.5, 2026) - 1.844) < 0.001);
  assert.deepEqual(nflGradeSpread("home", 3.5, -20, -115), { outcome: "LOSS", units: -1 });
  const sea = nflEvaluate({ season: 2026, week: 1, gameType: "REG", awayWinTotal: 10.5, homeWinTotal: 10.5, spreadHome: 3.0 });
  assert.equal(sea.decision, "NO_BET");
});

test("NFL edges: |gap| exactly 2.0 qualifies; week 7, playoffs and missing totals do not; a zero margin is a push", () => {
  // Equal totals -> implied = HFA = 2.0, so spread_home 0 gives gap exactly +2.0.
  const d = nflEvaluate({ season: 2026, week: 2, gameType: "REG", awayWinTotal: 8.5, homeWinTotal: 8.5, spreadHome: 0 });
  assert.equal(d.decision === "BET" && d.side, "home");
  assert.equal(nflEvaluate({ season: 2026, week: 7, gameType: "REG", awayWinTotal: 4.5, homeWinTotal: 12.5, spreadHome: 0 }).decision, "NO_BET");
  assert.equal(nflEvaluate({ season: 2026, week: 1, gameType: "POST", awayWinTotal: 4.5, homeWinTotal: 12.5, spreadHome: 0 }).decision, "NO_BET");
  assert.equal(nflEvaluate({ season: 2026, week: 1, gameType: "REG", awayWinTotal: null, homeWinTotal: 12.5, spreadHome: 0 }).decision, "NO_BET");
  assert.deepEqual(nflGradeSpread("away", 3, 3, -110), { outcome: "PUSH", units: 0 });
  assert.equal(nflTeam("OAK"), "LV");
  assert.equal(nflTeam("STL"), "LA");
});

test("NFL from books: most common home spread; away price taken from the same line", () => {
  const base = { season: 2026, week: 4, gameType: "REG", awayWinTotal: 5.5, homeWinTotal: 9.5 };
  const home: BookQuote[] = ["draftkings", "fanduel", "betmgm"].map(book => ({ book, line: -3.5, price: -110 }));
  const d = nflDecide(base, home, []);
  assert.equal(d.decision, "BET");
  assert.equal(d.decision === "BET" && d.side, "home");
  assert.equal(d.decision === "BET" && d.spreadHome, 3.5);
  // Away side: CHI favoured by 12 is far above the implied 9.6, so bet NYJ +12 and use the away prices.
  const home12: BookQuote[] = ["draftkings", "fanduel", "betmgm"].map(book => ({ book, line: -12, price: -110 }));
  const away12: BookQuote[] = [{ book: "draftkings", line: 12, price: -105 }, { book: "fanduel", line: 12, price: -108 }, { book: "betmgm", line: 12, price: -112 }];
  const a = nflDecide(base, home12, away12);
  assert.equal(a.decision === "BET" && a.side, "away");
  assert.equal(a.decision === "BET" && a.price, -108);
});

test("NFL from books: a tie between lines that changes the decision is a PASS", () => {
  // Equal win totals -> implied 2.0. Home -0 gives gap +2 (bet home); home -0.5 gives 1.5 (no bet).
  const base = { season: 2026, week: 2, gameType: "REG", awayWinTotal: 8.5, homeWinTotal: 8.5 };
  const q: BookQuote[] = [{ book: "draftkings", line: 0, price: -110 }, { book: "fanduel", line: 0, price: -110 },
    { book: "betmgm", line: -0.5, price: -110 }, { book: "williamhill_us", line: -0.5, price: -110 }];
  assert.deepEqual(nflDecide(base, q, []).decision, "PASS");
});

test("NFL CLV: points gained against the close for each side", () => {
  assert.equal(nflClv("home", 3, 4), 1);
  assert.equal(nflClv("away", 3, 2), 1);
  assert.equal(nflClv("away", 3, 4), -1);
});

// ── Records and stop rules ──────────────────────────────────────────────────

test("summarize leaves pushes and voids out of the return", () => {
  const s = summarize([{ outcome: "WIN", units: 0.9091 }, { outcome: "LOSS", units: -1 }, { outcome: "PUSH", units: 0 }, { outcome: "VOID", units: 0 }]);
  assert.deepEqual([s.w, s.l, s.p, s.v, s.decided], [1, 1, 1, 1, 2]);
  assert.ok(Math.abs(s.roi! - (-0.0909 / 2)) < 1e-4);
});

const W: Grade = { outcome: "WIN", units: 0.9091 }, L: Grade = { outcome: "LOSS", units: -1 };
const run = (n: number, season: number, winEvery: number, clv: number): TrackedBet[] =>
  Array.from({ length: n }, (_, i) => ({ season, grade: i % winEvery === 0 ? W : L, clv, clvPp: clv * 9 }));

test("stop rule: no return check before 200 decided MLB bets", () => {
  const s = stopStatus(MLB_L03.id, run(199, 2027, 3, 0.1), [2027]);
  assert.equal(s.pause, false);
  assert.equal(s.betsToNextCheck, 1);
});

test("stop rule: MLB pauses below -5% at 200 bets, and again judged at each season end", () => {
  const losing = stopStatus(MLB_L03.id, run(200, 2027, 3, 0.1), []);
  assert.equal(losing.pause, true);
  assert.match(losing.reasons[0], /at 200 decided bets/);
  // A good 2028 after a bad first 200 is judged at the end of 2028.
  const bets = [...run(200, 2027, 3, 0.1), ...run(400, 2028, 1, 0.1)];
  const later = stopStatus(MLB_L03.id, bets, [2027, 2028]);
  assert.equal(later.pause, false);
  assert.equal(later.checks[later.checks.length - 1].at, "end of 2028");
});

test("stop rule: CLV at or below zero over the window pauses; NFL uses 150 bets and a 100-bet window", () => {
  assert.equal(stopStatus(MLB_L03.id, run(150, 2027, 2, 0), []).pause, true);
  assert.equal(stopStatus(MLB_L03.id, run(149, 2027, 2, 0), []).pause, false);
  assert.equal(stopStatus(NFL_R3.id, run(100, 2027, 2, -0.5), []).pause, true);
  const nfl = stopStatus(NFL_R3.id, run(150, 2027, 3, 0.5), []);
  assert.equal(nfl.pause, true);
  assert.match(nfl.reasons[0], /150 decided bets/);
});

test("frozen constants cannot be changed at runtime", () => {
  assert.throws(() => { (MLB_L03 as any).priceCap = -130; });
  assert.throws(() => { (NFL_R3 as any).hfa = 0; });
});
