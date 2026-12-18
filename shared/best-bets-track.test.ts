import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTierRecords } from "./best-bets-track";

const units = (_o: any, r: string) => (r === "won" ? 1 : r === "lost" ? -1 : 0);
const now = new Date("2026-12-18T18:00:00Z").getTime();
const e = (tier: string, rawTier: string, result: string, date = "2026-12-15") => ({ tier, rawTier, result, date, odds: "-110" });
const TIERS = ["Verified", "Strong", "Lean", "Unverified"];

test("a demoted pick counts in the tier it was shown under", () => {
  const graded = [e("Strong", "Verified", "won"), e("Strong", "Verified", "lost"), e("Strong", "Verified", "won"), e("Verified", "Verified", "won")];
  const r = buildTierRecords(graded, TIERS, now, units);
  assert.deepEqual([r.shownByTier.Strong.season.w, r.shownByTier.Strong.season.l], [2, 1]);
  assert.equal(r.shownFromOtherTier.Strong, 3);
  assert.deepEqual([r.shownByTier.Verified.season.w, r.shownByTier.Verified.season.l], [1, 0]);
});

test("demotion still measures the original tier", () => {
  const graded = [e("Strong", "Verified", "won"), e("Strong", "Verified", "lost"), e("Verified", "Verified", "won")];
  const r = buildTierRecords(graded, TIERS, now, units);
  assert.deepEqual([r.byTier.Verified.season.w, r.byTier.Verified.season.l], [2, 1]);
  assert.equal(r.byTier.Strong.season.w + r.byTier.Strong.season.l, 0);
});

test("windows split by date and pushes are kept", () => {
  const graded = [e("Strong", "Strong", "won", "2026-12-17"), e("Strong", "Strong", "push", "2026-12-01"), e("Strong", "Strong", "lost", "2026-10-01")];
  const r = buildTierRecords(graded, TIERS, now, units).shownByTier.Strong;
  assert.deepEqual([r.d7.w, r.d7.l, r.d7.p], [1, 0, 0]);
  assert.deepEqual([r.d30.w, r.d30.l, r.d30.p], [1, 0, 1]);
  assert.deepEqual([r.season.w, r.season.l, r.season.p, r.season.pct, r.season.units], [1, 1, 1, 50, 0]);
  assert.equal(r.season.pct, 50);
});

test("old log rows without rawTier use their shown tier", () => {
  const r = buildTierRecords([{ tier: "Strong", result: "won", date: "2026-12-15" }], TIERS, now, units);
  assert.equal(r.byTier.Strong.season.w, 1);
  assert.equal(r.shownFromOtherTier.Strong, 0);
});
