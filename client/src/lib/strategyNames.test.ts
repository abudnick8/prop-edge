import {test} from "node:test";
import assert from "node:assert/strict";
import {strategyGroups,strategyName,ruleName} from "./strategyNames";

const jets={id:"vs-lm-nhl-293896-nhl-puck-follow75",sport:"NHL",source:"Verified Strategy",permanentId:"one"};
test("originals, log and result keys share a display label, not a verification claim",()=>{
  assert.equal(strategyName(jets),"Public puck line");
  assert.equal(strategyName({...jets,id:"log-abc",strategyId:jets.id}),strategyName(jets));
  assert.equal(strategyName({...jets,id:"other"}),"Line movement");
  assert.equal(strategyName({...jets,id:"vs-lm-nba-123-nba-ml-sharp15"}),"Sharp moneyline");
});
test("grouping removes duplicate permanent IDs only and preserves different tickets",()=>{
  const other={...jets,permanentId:"two"};
  const groups=strategyGroups([jets,{...jets},other,{...jets,source:"NFL Prop",sport:"NFL",id:"prop",permanentId:"p"}]);
  assert.deepEqual(groups,[["NHL · Public puck line",[jets,other]],["NFL · Player props",[{...jets,source:"NFL Prop",sport:"NFL",id:"prop",permanentId:"p"}]]]);
  assert.equal(jets.source,"Verified Strategy");
});
test("owner and public strategy labels agree without merging venues",()=>{
  assert.equal(ruleName("NHL · Goalie both · Sportsbook"),"NHL · Save rate and GSAx agree · Sportsbook");
  assert.equal(ruleName("NFL · E opening anchor · Robinhood"),"NFL · Favorite price drop · Robinhood");
  assert.equal(ruleName("Favorite ML"),ruleName("E favorite"));
});
