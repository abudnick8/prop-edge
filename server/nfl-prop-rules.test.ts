import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBestBets } from "../shared/best-bets-board";
import { pregameGate, PREGAME_MIN_BETS } from "../shared/strategy-evidence";
import { PULL_TEXT } from "../shared/best-bets-v2";
import {
  PROP_EDGE_PASS, PROP_HELD_PASS, PROP_MODEL_VERSION, PROP_TD_PASS, PROP_TRACKING_PASS, byMarketSide, propEV, propLogEntry,
  propEstUnits, propRowVerdict, propShownUnits, propSideEarnedBySample, propSideEligible, propUnits, seasonAverage, selectBoardProps,
} from "../shared/nfl-prop-rules";
import { EvidenceStore } from "./pick-evidence";
import { firstLineRows, propResultKey, propSideFailed, PROP_HELD_TRACKING, PROP_RULE_REASONS } from "../shared/nfl-prop-rules";
import { stillQualifies, statusText } from "../shared/board-lock";
import { createReplayJob, REPLAY_COUNT_BASIS } from "./nfl-prop-replay";
import { publishBoard } from "./official-board";

const HOUR = 3600_000;
const KICK = new Date(Date.now() + 6 * HOUR).toISOString();
const row = (over: Record<string, any> = {}) => ({
  id: "r1", playerName: "Adams", team: "GB", opponent: "CHI", market: "Receptions O/U", line: 5.5, pickSide: "Over",
  bookPct: 52, modelPct: 59, edge: 7, confidence: "Medium", lastNGames: [6, 4, 7, 5, 8], gameTime: KICK, homeAway: "home",
  onDraftKings: true, priceAmerican: -115, notes: "", ...over,
});
const graded = (market: string, side: string, w: number, l: number, price: number | null = -110) => [
  ...Array.from({ length: w }, () => ({ market, pickSide: side, result: "win", priceAmerican: price })),
  ...Array.from({ length: l }, () => ({ market, pickSide: side, result: "loss", priceAmerican: price })),
];
const propCards = (bets: any[]) => bets.filter(b => b.source === "NFL Prop");
const feed = (rows: any[], sides: any[] | null = null) => ({ props: { rows }, propsGraded: { total: { w: 0, l: 0, pct: null }, byMarketSide: sides } });

test("log: new entries save price, last N games, season average, DraftKings flag and model version", () => {
  const e = propLogEntry(row(), undefined, { key: "r1|2026-12-21", espnId: "123", seasonAvg: 5.26, now: "2026-12-20T12:00:00.000Z" });
  assert.equal(e.priceAmerican, -115);
  assert.deepEqual(e.lastNGames, [6, 4, 7, 5, 8]);
  assert.equal(e.seasonAvg, 5.3);
  assert.equal(e.onDraftKings, true);
  assert.equal(e.modelVersion, PROP_MODEL_VERSION);
  assert.equal(PROP_MODEL_VERSION, "v1-l5");
  assert.equal(e.result, "pending");
  assert.equal(e.tier, "Lean");
  // Unpriced row and no season average: null, not a guess.
  const u = propLogEntry(row({ priceAmerican: undefined }), undefined, { key: "k", seasonAvg: null });
  assert.equal(u.priceAmerican, null);
  assert.equal(u.seasonAvg, null);
  // Season average uses only the current NFL season.
  const log = [{ date: "2026-12-14T18:00Z", stats: { receptions: 6 } }, { date: "2026-10-01T18:00Z", stats: { receptions: 4 } }, { date: "2025-12-01T18:00Z", stats: { receptions: 12 } }];
  assert.equal(seasonAverage(log, st => st.receptions ?? null, Date.parse("2026-12-20T12:00Z")), 5);
  assert.equal(seasonAverage(log, st => st.receptions ?? null, Date.parse("2027-01-04T12:00Z")), 5, "January is still the 2026 season");
  assert.equal(seasonAverage(undefined, st => st.receptions ?? null), null);
});

test("log: existing entries stay byte-identical; pending ones only gain missing new fields", () => {
  const graded = { key: "k", playerName: "Adams", market: "Receptions O/U", line: 5.5, pickSide: "Over", edge: 6, result: "win", actual: 7 };
  const before = JSON.stringify(graded);
  assert.equal(propLogEntry(row({ edge: 9 }), graded, { key: "k" }), null, "graded entries are never touched");
  assert.equal(JSON.stringify(graded), before);
  // An old pending entry: logged values stay, new fields are filled once.
  const pending = { key: "k", playerName: "Adams", market: "Receptions O/U", line: 5.5, pickSide: "Over", modelPct: 57, edge: 6, tier: "Lean", espnId: "9", loggedAt: "2026-12-19T00:00:00.000Z", result: "pending", actual: null };
  const pBefore = JSON.stringify(pending);
  const filled = propLogEntry(row({ edge: 9, modelPct: 61, line: 6.5 }), pending, { key: "k", seasonAvg: 5 });
  assert.equal(JSON.stringify(pending), pBefore, "the input is not mutated");
  for (const k of Object.keys(pending)) assert.deepEqual(filled[k], (pending as any)[k], `${k} unchanged`);
  assert.equal(filled.priceAmerican, -115);
  assert.equal(filled.modelVersion, "v1-l5");
  assert.equal(filled.seasonAvg, 5);
  // Second pass: nothing missing, so nothing is rewritten.
  assert.equal(propLogEntry(row({ edge: 9 }), filled, { key: "k" }), null);
  // An entry logged with all fields keeps its first price even if the price moves.
  const fresh = propLogEntry(row(), undefined, { key: "k" });
  assert.equal(propLogEntry(row({ priceAmerican: -140 }), fresh, { key: "k" }), null);
});

test("grading units only when a price exists; graded summary by market and side", () => {
  assert.equal(propUnits({ result: "win", priceAmerican: -115 }), 0.87);
  assert.equal(propUnits({ result: "win", priceAmerican: 250 }), 2.5);
  assert.equal(propUnits({ result: "loss", priceAmerican: -115 }), -1);
  assert.equal(propUnits({ result: "push", priceAmerican: -115 }), 0);
  assert.equal(propUnits({ result: "win" }), undefined, "unpriced: no units added");
  const s = byMarketSide([...graded("Receptions O/U", "Over", 3, 1), ...graded("Receptions O/U", "Over", 2, 0, null), ...graded("Rec Yds O/U", "Under", 1, 1)]);
  const rec = s.find(x => x.key === "Receptions O/U|Over")!;
  assert.deepEqual([rec.w, rec.l, rec.pct, rec.priced, rec.units], [5, 1, 83.3, 4, 1.73]);
  assert.equal(rec.label, "Receptions Over");
  assert.equal(byMarketSide(graded("Rush Yds O/U", "Over", 2, 0, null))[0].units, null, "no prices yet: units unknown");
});

test("edge over 10 is a PASS: model too far from the market", () => {
  assert.deepEqual(propRowVerdict(row({ edge: 11.5 })), { ok: false, reason: PROP_EDGE_PASS, key: "Receptions O/U|Over" });
  assert.equal(PROP_EDGE_PASS, "model too far from the market, likely missing info");
  assert.equal(propRowVerdict(row({ edge: 10 })).ok, true);
  const bets = buildBestBets(feed([row({ id: "big", edge: 14, modelPct: 70 }), row({ id: "ok", playerName: "Brown", team: "DAL", opponent: "NYG", edge: 6 })]) as any);
  assert.deepEqual(propCards(bets).map(b => b.pick), ["Brown Over 5.5 Receptions"]);
});

test("market+side eligibility: defaults, Tracking sides, earned and lost", () => {
  assert.equal(propSideEligible("Receptions O/U|Over", null), true);
  assert.equal(propSideEligible("Receptions O/U|Under", null), true);
  assert.equal(propSideEligible("Rec Yds O/U|Under", null), true);
  for (const k of ["Pass Yds O/U|Over", "Rush Yds O/U|Over", "Rec Yds O/U|Over"]) assert.equal(propSideEligible(k, null), false, `${k} is Tracking`);
  assert.equal(propRowVerdict(row({ market: "Rush Yds O/U", pickSide: "Over" })).reason, PROP_TRACKING_PASS);
  assert.equal(propRowVerdict(row({ market: "Rec Yds O/U", pickSide: "Over" })).reason, PROP_HELD_PASS, "Rec Yds Over is held");
  // Earned: 30+ graded at 55%+ with positive units on 30+ priced picks.
  assert.equal(propSideEligible("Rush Yds O/U|Over", byMarketSide(graded("Rush Yds O/U", "Over", 20, 12))), true);
  assert.equal(propSideEligible("Rush Yds O/U|Over", byMarketSide(graded("Rush Yds O/U", "Over", 20, 12, null))), false, "unpriced: units unknown");
  assert.equal(propSideEligible("Rush Yds O/U|Over", byMarketSide(graded("Rush Yds O/U", "Over", 17, 12))), false, "29 graded is not enough");
  assert.equal(propSideEligible("Rush Yds O/U|Over", byMarketSide(graded("Rush Yds O/U", "Over", 17, 14, -200))), false, "55% at -200 loses units");
  // A default side drops to Tracking once its record falls short.
  assert.equal(propSideEligible("Receptions O/U|Over", byMarketSide(graded("Receptions O/U", "Over", 15, 15, null))), false);
  assert.equal(propSideEligible("Receptions O/U|Over", byMarketSide(graded("Receptions O/U", "Over", 15, 10, null))), true, "under 30 graded keeps the default");
  // Tracking sides are logged but kept off the board.
  const bets = buildBestBets(feed([row({ id: "py", playerName: "Allen", team: "BUF", opponent: "MIA", market: "Pass Yds O/U", line: 250.5, edge: 9 })]) as any);
  assert.equal(propCards(bets).length, 0);
});

test("Anytime TD longer than +300 never shows as a single bet", () => {
  const td = (price: number) => row({ id: `td${price}`, market: "Anytime TD", line: 0.5, pickSide: "Over", priceAmerican: price, edge: 7 });
  const earnedTD = byMarketSide(graded("Anytime TD", "Over", 25, 10, 200));
  assert.equal(propRowVerdict(td(550), earnedTD).reason, PROP_TD_PASS);
  assert.equal(propRowVerdict(td(301), earnedTD).reason, PROP_TD_PASS);
  assert.equal(propRowVerdict(td(300), earnedTD).ok, false);
  assert.match(propRowVerdict(td(250), null).reason!,/Anytime TD.*Tracking/);
  assert.equal(propCards(buildBestBets(feed([td(250)], earnedTD) as any)).length,0);
  assert.equal(stillQualifies({market:"Anytime TD",side:"over",source:"NFL Prop",athlete:td(250).playerName} as any,
    feed([td(250)],earnedTD)).ok,true);
  assert.equal(propCards(buildBestBets(feed([td(550)], earnedTD) as any)).length, 0);
});

test("ranking uses price-aware expected value, and one prop per game", () => {
  // Same model chance, better price ranks first even with a smaller edge.
  assert.ok(propEV({ modelPct: 58, priceAmerican: 105 })! > propEV({ modelPct: 58, priceAmerican: -140 })!);
  assert.equal(propEV({ modelPct: 58 }), propEV({ modelPct: 58, priceAmerican: -110 }), "no price: -110 assumed");
  const a = row({ id: "a", playerName: "Adams", edge: 9, modelPct: 60, priceAmerican: -160, confidence: "Medium" });
  const b = row({ id: "b", playerName: "Brown", edge: 6, modelPct: 58, priceAmerican: 110, pickSide: "Under", confidence: "Strong" });
  const c = row({ id: "c", playerName: "Cole", team: "DAL", opponent: "NYG", edge: 6, modelPct: 57, priceAmerican: -105, confidence: "Strong" });
  const pick = selectBoardProps([a, b, c]);
  assert.deepEqual(pick.chosen.map(r => r.id), ["b", "c"], "Brown (better EV) wins the GB game; Adams is the second prop in that game");
  assert.equal(pick.held.find(h => h.row.id === "a")!.reason, "one prop per game");
  // The opponent's player is the same game too.
  const d = row({ id: "d", playerName: "Moore", team: "CHI", opponent: "GB", edge: 6, modelPct: 57, priceAmerican: -105 });
  assert.deepEqual(selectBoardProps([b, d]).chosen.map(r => r.id), ["b"]);
  const bets = buildBestBets(feed([a, b, c]) as any);
  assert.deepEqual(propCards(bets).map(x => x.pick), ["Brown Under 5.5 Receptions", "Cole Over 5.5 Receptions"]);
  assert.match(propCards(bets)[0].reasons.join(" | "), /Expected value \+/);
  assert.equal(propCards(bets)[0].odds, "+110");
});

test("same-game rule: no prop in a game that already has a team card", () => {
  const kick = new Date(Date.now() + 3 * HOUR).toISOString();
  const g = {
    id: "lm-nfl-1", sport: "nfl", awayTeam: "Denver Broncos", homeTeam: "Las Vegas Raiders", gameTime: kick, status: "scheduled",
    moneyline: { awayCurrent: -150, homeCurrent: 130, awayPublic: 85, homePublic: 15 },
    spread: { current: -3, awayPublic: 60, homePublic: 40 }, total: { current: 44.5, overPublic: 50, underPublic: 50 },
  };
  const data = {
    fade: { verifiedStrategies: { strategies: [{ id: "nfl-ml-fav80", w: 120, l: 80, n: 200, units: 18.4, roi: 9.2, pregame: pregameGate(Array.from({ length: PREGAME_MIN_BETS }, () => ({ result: 1 as const, units: 0.9 }))) }] } },
    lm: [g],
    ...feed([
      row({ id: "lv", playerName: "Bowers", team: "LV", opponent: "DEN", gameTime: kick, edge: 8, modelPct: 62, pickSide: "Under" }),
      row({ id: "gb", playerName: "Adams", team: "GB", opponent: "CHI", edge: 6, modelPct: 57 }),
    ]),
  };
  const bets = buildBestBets(data as any);
  assert.ok(bets.some(b => b.source === "Verified Strategy" && b.matchup === "Denver Broncos @ Las Vegas Raiders"), "team card is on the board");
  assert.deepEqual(propCards(bets).map(b => b.pick), ["Adams Over 5.5 Receptions"], "the Raiders prop is left off");
});

test("same-game rule also covers team cards already held on the board, even after they go red", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ciq-prop-same-"));
  try {
    const kick = new Date(Date.now() + 3 * HOUR).toISOString();
    const g = {
      id: "lm-nfl-1", sport: "nfl", awayTeam: "Denver Broncos", homeTeam: "Las Vegas Raiders", gameTime: kick, status: "scheduled",
      moneyline: { awayCurrent: -150, homeCurrent: 130, awayPublic: 85, homePublic: 15 },
      spread: { current: -3, awayPublic: 60, homePublic: 40 }, total: { current: 44.5, overPublic: 50, underPublic: 50 },
    };
    const strat = { id: "nfl-ml-fav80", w: 120, l: 80, n: 200, units: 18.4, roi: 9.2, pregame: pregameGate(Array.from({ length: PREGAME_MIN_BETS }, () => ({ result: 1 as const, units: 0.9 }))) };
    const store = new EvidenceStore(dir), states = new Map(), t0 = Date.now();
    const first = await publishBoard({ fade: { verifiedStrategies: { strategies: [strat] } }, lm: [g], ...feed([]) }, store, states, t0);
    assert.ok(first.bets.some(b => b.source === "Verified Strategy"));
    // The strategy stops firing (its card is held, red). A prop in that game would otherwise rank first.
    const lvProp = row({ id: "lv", playerName: "Bowers", team: "LV", opponent: "DEN", gameTime: kick, edge: 8, modelPct: 62, pickSide: "Under" });
    const g2 = { ...g, moneyline: { ...g.moneyline, awayPublic: 50, homePublic: 50 } };
    const later = await publishBoard({ fade: { verifiedStrategies: { strategies: [strat] } }, lm: [g2], ...feed([lvProp]) }, store, states, t0 + 60_000);
    assert.ok(later.bets.some(b => b.source !== "NFL Prop" && b.matchup === "Denver Broncos @ Las Vegas Raiders"), "team card still on the board");
    assert.equal(propCards(later.bets).length, 0, "no prop added to the held team card's game");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("held prop that breaks a rule turns red with the pull wording; the original stays byte-identical", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ciq-prop-rules-"));
  try {
    const store = new EvidenceStore(dir), states = new Map();
    const t0 = Date.now();
    const first = await publishBoard(feed([row({ id: "a", edge: 8 })]), store, states, t0);
    const saved = first.bets.find(b => b.source === "NFL Prop")!;
    assert.equal(saved.status?.state, "recommended");
    const before = JSON.stringify(await store.get(saved.permanentId!));
    // Edge jumps past 10 and another prop qualifies in a different game.
    const later = await publishBoard(feed([row({ id: "a", edge: 12.5 }), row({ id: "z", playerName: "Lamb", team: "DAL", opponent: "NYG", edge: 7 })]), store, states, t0 + 60_000);
    const held = later.bets.find(b => b.permanentId === saved.permanentId)!;
    assert.equal(held.status?.state, "not_recommended");
    assert.equal(held.status!.text, `Not recommended anymore: ${PROP_EDGE_PASS}. ${PULL_TEXT}. Switching to Lamb Over 5.5 Receptions.`);
    assert.equal(held.pick, saved.pick);
    assert.equal(held.odds, saved.odds);
    assert.equal(held.tier, saved.tier);
    assert.equal(JSON.stringify(await store.get(saved.permanentId!)), before, "saved original is byte-identical");
    // A held prop that only loses on a game-level rule (now one of two in its game) stays recommended.
    const third = await publishBoard(feed([row({ id: "a", edge: 8 }), row({ id: "b2", playerName: "Watson", edge: 9.5, modelPct: 63 })]), store, new Map(), t0 + 120_000);
    assert.equal(third.bets.find(b => b.permanentId === saved.permanentId)!.status?.state, "recommended");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("large-sample path: 100+ graded at 55%+ with units estimated at -110, until 30 picks are priced", () => {
  assert.equal(propEstUnits({ w: 175, l: 128 }), 31.08, "175 x 0.909 - 128");
  assert.equal(propEstUnits({ w: 55, l: 45 }), 5, "55% at -110 is positive");
  // Live numbers: Rec Yds Over 175-128 (57.8%), no prices yet: it clears the sample rule but is held in Tracking.
  const live = [
    ...graded("Rec Yds O/U", "Over", 175, 128, null), ...graded("Receptions O/U", "Over", 27, 16, null),
    ...graded("Rec Yds O/U", "Under", 41, 77, null), ...graded("Receptions O/U", "Under", 45, 45, null),
    ...graded("Pass Yds O/U", "Over", 60, 100, null), ...graded("Rush Yds O/U", "Over", 40, 50, null),
  ];
  const sides = byMarketSide(live);
  assert.equal(propSideEarnedBySample(sides.find(s => s.key === "Rec Yds O/U|Over")), true, "the sample rule alone would pass it");
  assert.equal(propSideEligible("Rec Yds O/U|Over", sides), false, "held in Tracking while the record is recounted");
  assert.equal(propSideEligible("Receptions O/U|Over", sides), true, "Receptions Over keeps its default (43 graded, 62.8%)");
  assert.equal(propSideEligible("Rec Yds O/U|Under", sides), false, "Rec Yds Under 41-77 stays out");
  assert.equal(propSideEligible("Receptions O/U|Under", sides), false, "Receptions Under 45-45 stays out");
  assert.equal(propSideEligible("Pass Yds O/U|Over", sides), false);
  assert.equal(propSideEligible("Rush Yds O/U|Over", sides), false);
  const rec = sides.find(s => s.key === "Rec Yds O/U|Over")!;
  assert.equal(rec.pct, 57.8);
  assert.deepEqual(propShownUnits(rec), { units: 31.08, estimated: true });
  // Sample rule boundaries: 99 graded is not enough; under 55% fails.
  assert.equal(propSideEarnedBySample(byMarketSide(graded("Rec Yds O/U", "Over", 55, 44, null))[0]), false, "99 graded");
  assert.equal(propSideEarnedBySample(byMarketSide(graded("Rec Yds O/U", "Over", 56, 44, null))[0]), true, "100 graded at 56%");
  assert.equal(propSideEarnedBySample(byMarketSide(graded("Rec Yds O/U", "Over", 54, 46, null))[0]), false, "54%");
  // A few priced picks (under 30) do not end the sample path.
  const few = byMarketSide([...graded("Rush Yds O/U", "Over", 160, 120, null), ...graded("Rush Yds O/U", "Over", 15, 8, -110)]);
  assert.equal(propSideEligible("Rush Yds O/U|Over", few), true);
  // A Rush Yds Over side that earns the sample rule reaches the board when no team card shares its game.
  const rushSides = byMarketSide(graded("Rush Yds O/U", "Over", 60, 40, null));
  const bets = buildBestBets(feed([row({ id: "ry", playerName: "Pacheco", team: "KC", opponent: "NE", market: "Rush Yds O/U", line: 54.5, edge: 8.7, modelPct: 59.2, priceAmerican: -114 })], rushSides) as any);
  assert.deepEqual(propCards(bets).map(b => b.pick), ["Pacheco Over 54.5 Rush Yds"]);
});

test("at 30 priced picks the real-units rule takes over from the -110 estimate", () => {
  // 175-128 overall, but the 30 priced picks lose money at -200: no longer eligible.
  const losing = byMarketSide([...graded("Rush Yds O/U", "Over", 155, 118, null), ...graded("Rush Yds O/U", "Over", 20, 10, -250)]);
  const r = losing[0];
  assert.equal(r.priced, 30);
  assert.equal(propSideEarnedBySample(r), false, "sample path closes at 30 priced");
  assert.equal(propSideEligible("Rush Yds O/U|Over", losing), false, "real units negative: Tracking");
  assert.deepEqual(propShownUnits(r), { units: r.units, estimated: false });
  assert.ok(r.units! < 0);
  // Same record with priced picks that win money: eligible on real units.
  const winning = byMarketSide([...graded("Rush Yds O/U", "Over", 155, 118, null), ...graded("Rush Yds O/U", "Over", 20, 10, -110)]);
  assert.equal(propSideEligible("Rush Yds O/U|Over", winning), true);
  assert.equal(propShownUnits(winning[0]).estimated, false);
  // 29 priced still uses the estimate.
  const almost = byMarketSide([...graded("Rush Yds O/U", "Over", 155, 119, null), ...graded("Rush Yds O/U", "Over", 19, 10, -250)]);
  assert.equal(almost[0].priced, 29);
  assert.equal(propSideEligible("Rush Yds O/U|Over", almost), true);
  assert.equal(propShownUnits(almost[0]).estimated, true);
});

// ── Records: each prop once per game, at the first logged line ──
const SUN = "2026-12-21T01:20:00.000Z"; // Sunday night kickoff
const line = (player: string, team: string, market: string, side: string, ln: number, actual: number, minute: number, gameTime = SUN) => {
  const over = side === "Over";
  const result = actual === ln ? "push" : (over ? actual > ln : actual < ln) ? "win" : "loss";
  return { playerName: player, team, market, pickSide: side, line: ln, actual, result, gameTime, priceAmerican: null,
    loggedAt: new Date(Date.parse("2026-12-20T12:00:00.000Z") + minute * 60_000).toISOString() };
};

test("records: line moves count once per game at the first logged line; inputs are not changed", () => {
  // Mahomes: 12 lines, all losses. Doubs: 6 lines, 27 yds; the first line 27.5 loses though 26.5 and 25.5 win.
  const mahomes = [245.5, 246.5, 247.5, 248.5, 249.5, 250.5, 251.5, 252.5, 253.5, 254.5, 255.5, 256.5].map((ln, i) => line("Patrick Mahomes", "KC", "Pass Yds O/U", "Over", ln, 210, i * 10));
  const doubs = [27.5, 26.5, 25.5, 28.5, 29.5, 30.5].map((ln, i) => line("Romeo Doubs", "GB", "Rec Yds O/U", "Over", ln, 27, i * 10 + 5));
  const rows = [...mahomes, ...doubs];
  const snapshot = JSON.stringify(rows);
  for (const order of [rows, [...rows].reverse(), [...doubs.slice(3), ...mahomes.slice(6), ...doubs.slice(0, 3), ...mahomes.slice(0, 6)]]) {
    const counted = firstLineRows(order);
    assert.equal(counted.length, 2);
    assert.deepEqual(counted.map(r => r.line).sort((a, b) => a - b), [27.5, 245.5]);
    const s = byMarketSide(order);
    const pass = s.find(x => x.key === "Pass Yds O/U|Over")!, rec = s.find(x => x.key === "Rec Yds O/U|Over")!;
    assert.deepEqual([pass.w, pass.l, pass.allLines], [0, 1, { w: 0, l: 12 }]);
    assert.deepEqual([rec.w, rec.l, rec.allLines], [0, 1, { w: 2, l: 4 }]);
  }
  assert.equal(JSON.stringify(rows), snapshot, "no logged row changed");
  assert.equal(rows.length, 18, "no logged row deleted");
});

test("records: a different week, side, market or player counts separately; a Sunday to Monday flex counts once", () => {
  const a = line("Rashee Rice", "KC", "Rec Yds O/U", "Under", 50.5, 40, 0);
  const nextWeek = line("Rashee Rice", "KC", "Rec Yds O/U", "Under", 50.5, 40, 1, "2026-12-28T01:20:00.000Z");
  const side = line("Rashee Rice", "KC", "Rec Yds O/U", "Over", 50.5, 40, 2);
  const market = line("Rashee Rice", "KC", "Receptions O/U", "Under", 5.5, 4, 3);
  const player = line("Travis Kelce", "KC", "Rec Yds O/U", "Under", 50.5, 40, 4);
  assert.equal(firstLineRows([a, nextWeek, side, market, player]).length, 5);
  const flexed = line("Rashee Rice", "KC", "Rec Yds O/U", "Under", 49.5, 40, 5, "2026-12-22T01:15:00.000Z"); // moved to Monday night
  assert.equal(propResultKey(a), propResultKey(flexed));
  assert.deepEqual(firstLineRows([flexed, a]), [a]);
  // Rows with no player (or no game time) can't be matched and count on their own.
  const anon = [{ market: "Rec Yds O/U", pickSide: "Under", result: "win" }, { market: "Rec Yds O/U", pickSide: "Under", result: "win" }];
  assert.equal(propResultKey(anon[0]), null);
  assert.equal(firstLineRows(anon).length, 2);
});

test("records: the recount can't put a losing default side back on the board through a small sample", () => {
  // Rec Yds Under was 41-77 over every line; if the first-line record drops under 30 graded, it stays failed.
  assert.equal(propSideFailed({ w: 10, l: 12, pct: 45.5, units: null, priced: 0, allLines: { w: 41, l: 77 } }), true);
  assert.equal(propSideFailed({ w: 15, l: 9, pct: 62.5, units: null, priced: 0, allLines: { w: 41, l: 77 } }), true);
  assert.equal(propSideFailed({ w: 10, l: 8, pct: 55.6, units: null, priced: 0, allLines: { w: 18, l: 10 } }), false, "under 30 over all lines keeps the default");
  assert.equal(propSideFailed({ w: 10, l: 8, pct: 55.6, units: null, priced: 0, allLines: { w: 40, l: 30 } }), false, "57% over all lines is fine");
  assert.equal(propSideFailed({ w: 10, l: 8, pct: 55.6, units: null, priced: 0 }), false, "no allLines: old behavior");
  const sides = [{ key: "Rec Yds O/U|Under", market: "Rec Yds O/U", side: "Under", label: "Rec Yds Under", w: 12, l: 14, p: 0, pct: 46.2, units: null, priced: 0, allLines: { w: 41, l: 77 } }];
  assert.equal(propSideEligible("Rec Yds O/U|Under", sides), false);
});

test("hold: Rec Yds Over makes no new card, and a held one is pulled with the hold reason", () => {
  assert.deepEqual(PROP_HELD_TRACKING, ["Rec Yds O/U|Over","Anytime TD|Over","Anytime TD|Under"]);
  assert.ok(PROP_RULE_REASONS.has(PROP_HELD_PASS));
  const great = byMarketSide(graded("Rec Yds O/U", "Over", 60, 20, -110)); // 75% with real units: still held
  assert.equal(propSideEligible("Rec Yds O/U|Over", great), false);
  const r = row({ id: "ry", playerName: "Rice", team: "KC", opponent: "NE", market: "Rec Yds O/U", line: 34.5, edge: 8.7, modelPct: 59.2, priceAmerican: -114 });
  assert.equal(propCards(buildBestBets(feed([r], great) as any)).length, 0);
  const held: any = { id: "h1", event: "NE @ KC", sport: "NFL", source: "NFL Prop", pick: "Rice Over 34.5 Rec Yds", market: "Rec Yds O/U", side: "over",
    athlete: "Rice", line: 34.5, priceAmerican: -114, gameTime: KICK, capturedAt: new Date().toISOString(), day: "2026-12-21" };
  const v = stillQualifies(held, feed([r], great));
  assert.equal(v.ok, false);
  assert.equal(v.reason, PROP_HELD_PASS);
  const text = statusText({ state: "not_recommended", since: new Date().toISOString(), reason: v.reason } as any);
  assert.ok(text.startsWith(`Not recommended anymore: ${PROP_HELD_PASS}. ${PULL_TEXT}.`), text);
});

test("replay: a saved summary from before the recount is ignored", () => {
  const job = (saved: any) => createReplayJob({ fetchFn: (async () => { throw new Error("no network"); }) as any, entries: () => [], save: () => {}, load: () => saved });
  assert.equal(job({ runAt: "2026-12-20T00:00:00.000Z", counts: { graded: 1119 } }).latest(), null);
  const ok = { runAt: "2026-12-21T00:00:00.000Z", countBasis: REPLAY_COUNT_BASIS, counts: { graded: 400 } };
  assert.deepEqual(job(ok).latest(), ok);
  assert.equal(REPLAY_COUNT_BASIS, "first-line");
});
