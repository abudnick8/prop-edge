import test from "node:test";
import assert from "node:assert/strict";
import { dayBoard, type SavedLog, type ScoreFeed } from "../client/src/lib/gameDay";
import type { BestBet } from "../shared/best-bets-board";

const time = "2026-12-23T01:00:00Z"; // Dec 22, 7 pm CT
const start = Date.parse(time);
const bet: BestBet = {
  id: "a", permanentId: "saved", sport: "NHL", source: "Favorite", gameTime: time,
  matchup: "Winnipeg Jets @ Nashville Predators", pick: "Jets +1.5", odds: "-205",
  tier: "Lean", reasons: [], score: 0, link: "/", howTo: "Buy now",
};
const row: SavedLog["rows"][number] = { ...bet, result: "pending" };
const game = {
  id: "1", date: time, status: { state: "in" },
  teams: [
    { homeAway: "home", displayName: "Nashville Predators", abbr: "NSH", score: "0" },
    { homeAway: "away", displayName: "Winnipeg Jets", abbr: "WPG", score: "2" },
  ],
};
const scores: ScoreFeed = { sports: { nhl: [game] } };

test("kickoff moves a stale offer to one locked card with its saved terms", () => {
  assert.deepEqual(dayBoard([bet], [row], undefined, start - 1), { upcoming: [bet], cards: [] });
  const view = dayBoard([{ ...bet, odds: "-250" }], [row, row], scores, start);
  assert.equal(view.upcoming.length, 0);
  assert.equal(view.cards.length, 1);
  assert.equal(view.cards[0].label, "LIVE · LOCKED");
  assert.equal(view.cards[0].score, "WPG 2 · NSH 0");
  assert.equal(view.cards[0].p.odds, "-205");
});

test("the clock alone never invents a live score or a final", () => {
  assert.equal(dayBoard([bet], [], undefined, start).cards[0].label, "LOCKED");
  assert.equal(dayBoard([], [row], undefined, start + 4 * 3600000).cards[0].label, "LOCKED");
  assert.equal(dayBoard([], [row], { sports: { nhl: [{ ...game, status: { state: "pre" } }] } }, start).cards[0].score, undefined);
});

test("a final can await grading after the ranked card leaves; no synthetic grade", () => {
  const final = { ...game, status: { state: "post", completed: true } };
  const [c] = dayBoard([], [row], { sports: { nhl: [final] } }, start).cards;
  assert.equal(c.label, "FINAL");
  assert.equal(c.graded, false);
  assert.equal(c.score, "WPG 2 · NSH 0");
});

test("all saved outcomes survive until exactly midnight Central, including summer time", () => {
  for (const [gameTime, midnight] of [[time, "2026-12-23T06:00:00Z"], ["2026-07-02T00:00:00Z", "2026-07-02T05:00:00Z"]]) {
    for (const result of ["won", "lost", "push", "void"] as const) {
      const saved = Object.freeze({ ...row, gameTime, result, detail: "2-0" });
      assert.equal(dayBoard([], [saved], undefined, Date.parse(midnight)-1).cards[0].p.result, result);
      assert.deepEqual(dayBoard([{ ...bet, gameTime }], [saved], undefined, Date.parse(midnight)), { cards: [], upcoming: [] });
    }
  }
});

test("never expose owner tracking, dropped or unsaved games; retain weekly pregame picks", () => {
  const future = { ...bet, gameTime: "2026-12-27T20:00:00Z", permanentId: "next" };
  const rows = [{ ...row, privateTracking: true }, { ...row, permanentId: "b", dropped: true }];
  assert.deepEqual(dayBoard([future, { ...bet, permanentId: undefined }], rows, scores, start), { upcoming: [future], cards: [] });
});

test("reject another date, wrong opponent and ambiguous doubleheaders", () => {
  for (const games of [[{ ...game, date: "2026-12-22T01:00:00Z" }], [{ ...game, teams: game.teams.slice(1) }], [game, game]]) {
    assert.equal(dayBoard([], [row], { sports: { nhl: games } }, start).cards[0].score, undefined);
  }
});

test("prop matchups can be reversed and multiple picks per game stay distinct", () => {
  const prop = { ...row, matchup: "NSH vs WPG", permanentId: "prop", pick: "Player over" };
  const { cards } = dayBoard([], [row, prop], scores, start);
  assert.equal(cards.length, 2);
  assert.equal(cards[1].score, "WPG 2 · NSH 0");
});
