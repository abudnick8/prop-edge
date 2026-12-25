import test from "node:test";
import assert from "node:assert/strict";
import {evidenceDay, pickTier, savedTierFields, withEvidence} from "./pickTier";

test("the four displayed tiers are independent of the ticket action and raw tier", () => {
  for (const tier of ["Verified","Strong","Lean","Tracking"]) {
    const row = {tier, displayTier:tier, rawTier:"Verified", boardStatus:"not_recommended"};
    assert.equal(pickTier(savedTierFields(row)), tier);
    assert.equal(pickTier(row), tier);
  }
  const demoted = {tier:"Lean", rawTier:"Strong", displayTier:"Verified", score:99};
  assert.equal(pickTier(demoted), "Lean");
  for (const tier of ["Unverified","A+","unknown",undefined]) {
    assert.equal(pickTier({tier,displayTier:"Verified"}), null);
  }
});

test("a Verified slot needs the same display evidence as the published card", () => {
  assert.equal(pickTier({tier:"Verified"}), "Tracking");
  assert.equal(pickTier({tier:"Verified",displayTier:"Tracking – not verified"}), "Tracking");
  assert.equal(pickTier({tier:"Verified",displayTier:"Verified",pregameVerified:false}), "Tracking");
  assert.equal(pickTier({tier:"Tracking",displayTier:"Verified"}), "Tracking");
});

test("only an exact immutable snapshot restores missing log evidence", () => {
  const log = {tier:"Verified",date:"2026-12-18",permanentId:"ticket"};
  const verified = {tier:"Verified",displayTier:"Verified",pregameVerified:true};
  const originals = [{id:"ticket",card:verified}];
  assert.equal(evidenceDay(log),log.date);
  assert.equal(pickTier(withEvidence(log,originals)), "Verified");
  assert.equal(pickTier(withEvidence(log,[{id:"other",card:verified}])), "Tracking");
  assert.equal(pickTier(withEvidence(log,[{id:"ticket",card:{tier:"Strong"}}])), "Tracking");
  assert.equal(pickTier(withEvidence(log,[])), "Tracking");
  for (const item of [{...log,tier:"Strong"},{...log,displayTier:"Tracking"},{...log,permanentId:""},{...log,date:"bad"}]) {
    assert.equal(evidenceDay(item),null);
    assert.equal(withEvidence(item,originals),item);
  }
});
