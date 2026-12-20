import { test } from "node:test";
import assert from "node:assert/strict";
import { activeDestination, isCurrentPath } from "./navigation";
import { marketRow } from "./marketRow";
import { boardPreview } from "./boardPreview";
import type { BestBet } from "@shared/best-bets-board";

test("Bets stays selected on all list and detail routes", () => {
  for (const url of ["/best-bets", "/bets?type=player_prop", "/picks/example", "/lotto/slug", "/conviction", "/linemate"]) {
    assert.equal(activeDestination(url), "/best-bets");
  }
  for (const url of ["/", "/scores", "/line-movement"]) assert.equal(activeDestination(url), url);
  assert.equal(activeDestination("/markets/top-traders"), "more");
  assert.equal(isCurrentPath("/markets/top-traders", "/markets"), true);
  assert.equal(isCurrentPath("/bets-extra", "/bets"), false);
});

const base = { title: "[TAKE UNDER 0.5 @ -155] Example Goals", line: 0.5,
  betType: "player_prop", teamStats: null, overOdds: 130, underOdds: -155 };

test("price and line stay paired with the selected side including zero lines", () => {
  assert.deepEqual(marketRow(base), { title: "Example Goals", selection: "UNDER 0.5", price: "-155", warning: "" });
  assert.equal(marketRow({ ...base, title: "Goals", teamStats: { pickSide: "over" } }).price, "+130");
  assert.equal(marketRow({ ...base, title: "Goals", teamStats: { pickSide: "under" }, line: 0 }).selection, "UNDER 0");
});

test("never invent a prop direction or use the opposing price", () => {
  assert.equal(marketRow({ ...base, title: "Goals" }).selection, "");
  const missing = marketRow({ ...base, title: "Goals", teamStats: { pickSide: "under" }, underOdds: null });
  assert.equal(missing.price, "");
  assert.match(missing.warning, /unavailable/);
});

test("conflicting lines, sides and prices prompt review", () => {
  for (const change of [{line: 1.5}, {teamStats: {pickSide: "over"}}, {teamStats: {pickedOdds: -145}}]) {
    const row = marketRow({ ...base, ...change });
    assert.equal(row.price, "");
    assert.match(row.warning, /Conflicting/);
  }
});

test("team markets preserve title and only extract explicit odds", () => {
  const bet = { ...base, betType: "moneyline", title: "Visitors @ Home: Visitors ML" };
  assert.equal(marketRow(bet).price, "");
  assert.equal(marketRow({ ...bet, title: bet.title + " (+120)" }).price, "+120");
});

test("Home excludes withdrawn, unlogged, started, expired and lower-tier cards without changing board order", () => {
  const card = { id: "A", tier: "Strong", permanentId: "original", gameTime: "2030-01-01T20:00Z",
    status: {state: "recommended"} } as BestBet;
  const bets = [card, { ...card, tier: "Lean" }, { ...card, tier: "Verified" }, { ...card, permanentId: undefined },
    { ...card, gameTime: null }, { ...card, status: { state: "switched" } }, { ...card, status: { state: "not_recommended" } },
    { ...card, status: { state: "started" } }, { ...card, id: "B" }] as BestBet[];
  const original = structuredClone(bets);
  const preview = boardPreview(bets, Date.parse("2030-01-01T19:59Z"));
  assert.deepEqual(preview.active.map(b => b.id), ["A", "B"]);
  assert.deepEqual(preview.changes.map(b => b.status?.state), ["switched", "not_recommended"]);
  assert.deepEqual(boardPreview(bets, Date.parse(card.gameTime!)).active, []);
  assert.deepEqual(boardPreview(bets, Date.parse(card.gameTime!)).changes, []);
  const stale=[{...card,sport:"NBA"},{...card,sport:"NFL"},{...card,sport:"NFL",reviewPR:1}];
  assert.deepEqual(boardPreview(stale, Date.parse(card.gameTime!)-1).active,[stale[2]]);
  assert.deepEqual(bets, original);
});
