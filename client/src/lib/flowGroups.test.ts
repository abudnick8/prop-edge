import {test} from "node:test";
import assert from "node:assert/strict";
import {flowGroups} from "./flowGroups";
import type {Entry} from "./betSections";

test("Flow counts actions, never paper rows or a lean as a new bet",()=>{
  const lean={bet:{tier:"Lean"},bucket:"pass",key:"price",priceOnly:true};
  const rows=[lean,{...lean,key:"watch",bucket:"emerging"},{...lean,key:"switch",replacement:"Other"},
    {bucket:"emerging",check:{},key:"paper"},{bet:{},bucket:"recommended",key:"bet"}] as Entry[];
  const {all,groups}=flowGroups(rows);
  assert.deepEqual(all.map(r=>r.key),["bet","switch","watch","price"]);
  assert.equal(groups.PASS[0].key,"price");
  assert.equal(rows[0].key,"price");
});
test("an empty board still has zero counts for every filter",()=>{
  assert.deepEqual(Object.values(flowGroups([]).groups).map(list=>list.length),[0,0,0,0]);
});
