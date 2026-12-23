import test from "node:test";
import assert from "node:assert/strict";
import {sections,recent} from "./betSections";
const now=Date.now(),start=new Date(now+3600000).toISOString();
const ticket:any={id:"original",permanentId:"one",sport:"NHL",source:"Verified Strategy",pick:"Jets +1.5",
  gameTime:start,grade:{gameId:"fx"},pregameVerified:true,odds:"-150",status:{state:"recommended"},
  priceCheck:{price:-150,verdict:"BET",assumedPrice:false}};
const signal={id:"fx",sport:"NHL",start,pick:"Jets +1.5",status:"SIGNAL",reason:"Tracking",
  matches:["Save-rate advantage","GSAx advantage"],price:"-155",book:"Book",matchup:"Away @ Home"};
test("recommended requires actual saved, reviewed and fresh terms",()=>{
  const bucket=(b:any,ok=true)=>sections([b],[],now,ok,true,()=>"BET")[0]?.bucket;
  assert.equal(bucket(ticket),"recommended");
  assert.equal(bucket(ticket,false),"pass");
  for(const changed of [{permanentId:null},{pregameVerified:false},{odds:"-170"},{status:{state:"not_recommended"}},
    {priceGate:"PASS"},{priceCheck:{...ticket.priceCheck,assumedPrice:true}},{status:{state:"recommended",now:"New price"}}])
    assert.equal(bucket({...ticket,...changed}),"pass");
  assert.equal(bucket({...ticket,privateTracking:true}),undefined);
  assert.equal(bucket({...ticket,gameTime:new Date(now).toISOString()}),undefined);
  assert.equal(recent(new Date(now-181000).toISOString(),now),false);
  assert.equal(recent(undefined,now),false);
});
test("paper checks never promote a ticket, repeat an overlap or override a withdrawal",()=>{
  const run=(bets:any[],checks=[signal],ok=true)=>sections(bets,checks,now,true,ok,()=>"BET");
  assert.deepEqual(run([],[signal,signal]).map(r=>r.bucket),["emerging"]);
  assert.equal(run([],undefined,false)[0].bucket,"pass");
  assert.equal(run([ticket],[{...signal,status:"PASS"}])[0].bucket,"pass");
  const withdrawn={...ticket,status:{state:"not_recommended"}};
  const rows=run([withdrawn,withdrawn]);
  assert.equal(rows.length,1);assert.equal(rows[0].bucket,"pass");
  assert.equal(rows[0].bet?.odds,"-150");assert.equal(rows[0].check?.price,"-155");
  assert.equal(run([ticket],[{...signal,pick:"Jets ML"}]).length,2);
  assert.equal(run([],[{...signal,start:new Date(now).toISOString()}]).length,0);
});
