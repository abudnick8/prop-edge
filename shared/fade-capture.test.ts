import { test } from "node:test";
import assert from "node:assert/strict";
import { fadeCaptureStatus, formatFadeDay } from "./fade-capture";

test("frozen tracker reports the newest graded game date", () => {
  const s = fadeCaptureStatus(["20261130", "20261206", "20261201"], false);
  assert.equal(s.enabled, false);
  assert.equal(s.lastGameDate, "2026-12-06");
  assert.match(s.note!, /^Frozen since Dec 6, 2026\./);
  assert.match(s.note!, /Action Network's terms/);
});

test("authorized capture shows no frozen note", () => {
  const s = fadeCaptureStatus(["20261206"], true);
  assert.deepEqual(s, { enabled: true, lastGameDate: "2026-12-06", note: null });
});

test("no games still explains the freeze without a date", () => {
  const s = fadeCaptureStatus([], false);
  assert.equal(s.lastGameDate, null);
  assert.match(s.note!, /^Frozen\. No new games/);
});

test("formats dates for the page", () => {
  assert.equal(formatFadeDay("2027-03-24"), "Mar 24, 2027");
});
