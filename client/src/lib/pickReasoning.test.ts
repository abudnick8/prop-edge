import { test } from "node:test";
import assert from "node:assert/strict";
import { splitRows, splitSentence, lineMove, parseLastGames, parseRecord, breakEven, pickTarget, type SplitGame } from "./pickReasoning";

const game: SplitGame = {
  id: "lm-nfl-1", awayTeam: "Chicago Bears", homeTeam: "Buffalo Bills",
  spread: { open: 3, current: 3.5, awayPublic: 40, awayMoney: 70, homePublic: 60, homeMoney: 30 },
  total: { open: 44, current: 42.5, overPublic: 55, overMoney: 50, underPublic: 45, underMoney: 50 },
  moneyline: { awayOpen: 140, awayCurrent: 149, homeOpen: -160, homeCurrent: -175, awayPublic: 35, awayMoney: 93, homePublic: 65, homeMoney: 7 },
};

test("splits read both sides of the chosen market and explain the gap", () => {
  const ml = splitRows(game, "ml")!;
  assert.deepEqual(ml.map(r => [r.label, r.tickets, r.money]), [["Bears", 35, 93], ["Bills", 65, 7]]);
  assert.match(splitSentence(ml), /Bears has 93% of the money from 35% of the bets/);
  assert.match(splitSentence(splitRows(game, "total")!), /roughly agree/);
  assert.equal(splitRows({ ...game, total: { open: 1, current: 1 } }, "total"), null);
});

test("line move uses the picked side's number", () => {
  assert.deepEqual(lineMove(game, "spread", "home")!.now, -3.5);
  assert.equal(lineMove(game, "spread", "away")!.text, "Opened at +3, now +3.5.");
  assert.equal(lineMove(game, "ml", "away")!.text, "Opened at +140, now +149.");
  assert.equal(lineMove(game, "total", "under")!.text, "Opened at 44, now 42.5.");
});

test("parsers and break-even", () => {
  assert.deepEqual(parseLastGames(["x", "Last 5: 56, 12, 0, 24, 0"]), [56, 12, 0, 24, 0]);
  assert.equal(parseLastGames(["no numbers"]), null);
  assert.deepEqual(parseRecord("Archive 88-84 · +24.1u"), { w: 88, l: 84, pct: 51.2 });
  assert.equal(parseRecord("none"), null);
  assert.equal(breakEven("+149"), 40.2);
  assert.equal(breakEven("-218"), 68.6);
  assert.equal(breakEven(undefined), null);
});

test("pick target only for team grades with a known market and side", () => {
  assert.deepEqual(pickTarget({ kind: "team", gameId: "g", market: "ml", side: "away" }), { gameId: "g", market: "ml", side: "away" });
  assert.equal(pickTarget({ kind: "prop" }), null);
  assert.equal(pickTarget({ kind: "team", gameId: "g", market: "alt", side: "away" }), null);
});
