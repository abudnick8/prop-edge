import test from "node:test";
import assert from "node:assert/strict";
import {decideBoard,previewAction,showTimingNote} from "./brainDecision";
import {classify} from "../../../shared/bet-entry";
const now=Date.parse("2026-12-24T20:00:00Z"),asOf=new Date(now).toISOString();
const start=new Date(now+60000).toISOString();
const b:any={id:"x",permanentId:"fixed",gameTime:start,sport:"NHL",pick:"Jets",grade:{gameId:"fx"},
  source:"Verified Strategy",tier:"Strong",pregameVerified:true,status:{state:"recommended"},
  odds:"-150",priceCheck:{verdict:"BET",price:-150,margin:5},reasons:[]};
const check={id:"fx",sport:"NHL",start,pick:"Jets",status:"SIGNAL",matches:["goalies"],
  reason:"Tracked",price:"-140",book:"Book",matchup:"Jets @ Stars"};
const project=(bet=b,rows:any[]=[],time=now,at=asOf)=>decideBoard({bets:[bet],asOf:at},{rows},{sports:{}},{games:[check],at:asOf},time);
test("timing advice is only for upcoming, active non-prop BET cards",()=>{
  assert.equal(showTimingNote(b,"BET",false,now),true);
  for(const action of ["PASS","AVOID","WATCH ONLY","SWITCH","PAPER ONLY"])
    assert.equal(showTimingNote(b,action,false,now),false);
  assert.equal(showTimingNote(b,"BET",true,now),false);
  assert.equal(showTimingNote(b,"BET",false,Date.parse(start)),false);
  for(const changes of [{gameTime:null},{grade:{kind:"prop"}},{status:{state:"started"}}])
    assert.equal(showTimingNote({...b,...changes},"BET",false,now),false);
});
test("capture matches the Brain's BET, WATCH and PASS decisions without a price cap",()=>{
  for(const [changes,bucket] of [[{},"recommended"],[{tier:"Lean"},"emerging"],
    [{source:"Daily Minimum"},"pass"],[{sport:"NBA"},"emerging"],[{sport:"NFL"},"emerging"],
    [{priceCheck:{...b.priceCheck,verdict:"PASS"}},"pass"],
    [{odds:"-1000",priceCheck:{...b.priceCheck,price:-1000}},"recommended"]] as const){
    const bet={...b,...changes};
    assert.equal(classify(bet,now,true).bucket,bucket);
    assert.equal(project(bet).issued[0].bucket,bucket);
  }
});
test("one official action across previews, with separate paper evidence",()=>{
  const p=project();
  assert.equal(p.actionFor(p.bets[0]),"BET");
  assert.deepEqual(p.rows.map(previewAction),["BET","PAPER ONLY"]);
  assert.equal(p.actionFor({...b}),"PASS");
  assert.equal(project({...b,tier:"Lean"}).rows[0].bucket,"emerging");
});
test("a matching paper signal never overrides a stale, changed or withdrawn original",()=>{
  for(const p of [project(b,[],now,new Date(now-180001).toISOString()),project({...b,status:{state:"not_recommended"}}),
    project({...b,odds:"-175"}),decideBoard({bets:[b],asOf},undefined,undefined,undefined,now)]){
    assert.equal(p.actionFor(p.bets[0]),"PASS");
    assert.equal(p.rows.length,1);
  }
  assert.equal(b.odds,"-150");
});
test("private and dropped originals stay hidden, and kickoff moves the ticket to memory",()=>{
  for(const flag of ["privateTracking","dropped"]){
    const p=project(b,[{...b,[flag]:true}]);
    assert.equal(p.bets.length+p.cards.length,0);
  }
  const p=project(b,[],now+60000);
  assert.equal(p.rows.length,0);
  assert.equal(p.cards[0].p.permanentId,"fixed");
});
