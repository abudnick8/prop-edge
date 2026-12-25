import test from "node:test";
import assert from "node:assert/strict";
import {changed,motionState,segments,motionPath,readingValue,highlightDue} from "./signalMotion";

test("unknown scores never masquerade as a transition from zero",()=>{
  for(const value of ["", " ", undefined, null, NaN, Infinity, false, "pending"]) {
    assert.equal(readingValue(value),"");
    assert.equal(changed({id:"g1",value:readingValue(value)},"g1","1"),false);
  }
  assert.equal(readingValue(0),"0");
  assert.equal(readingValue("+110"),"110");
  assert.equal(readingValue(-2.5),"-2.5");
  assert.equal(changed({id:"g1",value:"0"},"g1","1"),true);
});

test("rapid readings get at most one highlight in six seconds",()=>{
  assert.equal(highlightDue(-Infinity,0),true);
  assert.equal(highlightDue(500,6499),false);
  assert.equal(highlightDue(500,6500),true);
});

test("only path navigation can replay the shell accent",()=>{
  assert.equal(motionPath("/best-bets?view=results"),motionPath("/best-bets?view=today"));
  assert.equal(motionPath("?sport=mlb"),"/");
  assert.notEqual(motionPath("/brain"),motionPath("/brain/tool/bts"));
});

test("device preference, manual pause and hidden documents override ambient motion",()=>{
  assert.equal(motionState(false,false,false),"on");
  assert.equal(motionState(true,false,false),"paused");
  assert.equal(motionState(false,false,true),"hidden");
  assert.equal(motionState(false,true,false),"reduced");
  assert.equal(motionState(true,true,true),"reduced");
});

test("only changed readings for the same subject are highlighted",()=>{
  const first={id:"home:123",value:"0"};
  assert.equal(changed(undefined,first.id,"0"),false);
  assert.equal(changed(first,first.id,"0"),false);
  assert.equal(changed(first,"away:123","2"),false);
  assert.equal(changed(first,"home:456","2"),false);
  assert.equal(changed(first,first.id,""),false);
  assert.equal(changed(first,first.id,"2"),true);
});

test("decision segments are proportional, ordered and empty when nothing is known",()=>{
  const items=[{label:"A",count:1,color:"teal"},{label:"B",count:3,color:"blue"},{label:"C",count:0,color:"red"}];
  assert.deepEqual(segments(items).map(s=>s.share),[.25,.75,0]);
  assert.deepEqual(segments(items.slice(-1)).map(s=>s.share),[0]);
  assert.deepEqual(segments([]),[]);
});
