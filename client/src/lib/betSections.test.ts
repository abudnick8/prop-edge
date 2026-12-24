import test from "node:test";
import assert from "node:assert/strict";
import {sections,recent,displayGroup} from "./betSections";
const now=Date.now(),start=new Date(now+3600000).toISOString();
const ticket:any={id:"original",permanentId:"one",sport:"NHL",source:"Verified Strategy",pick:"Jets +1.5",
  gameTime:start,grade:{gameId:"fx"},pregameVerified:true,odds:"-150",status:{state:"recommended"},
  priceCheck:{price:-150,verdict:"BET",assumedPrice:false}};
const signal={id:"fx",sport:"NHL",start,pick:"Jets +1.5",status:"SIGNAL",reason:"Tracking",
  matches:["Save-rate advantage","GSAx advantage"],price:"-155",book:"Book",matchup:"Away @ Home"};
test("Lean Plays changes visibility, not ticket decisions, across all four leagues",()=>{
  for(const sport of ["NFL","NBA","NHL","MLB"]){
    const price={...ticket.priceCheck,verdict:"PASS",margin:-3};
    const lean={...ticket,sport,tier:"Lean",pregameVerified:false,priceCheck:price};
    const run=(patch:any={},fresh=true,action="PASS")=>sections([{...lean,...patch}],[],now,fresh,true,()=>action)[0];
    assert.equal(run().bucket,"pass");
    assert.equal(displayGroup(run()),"lean");
    const positive=run({priceCheck:{...price,verdict:"BET",margin:3}});
    assert.equal(positive.bucket,"emerging");
    assert.equal(displayGroup(positive),"lean");
    assert.equal(displayGroup(run({},false)),"pass");
    assert.equal(displayGroup(run({status:{state:"switched",switchTo:"Other"}} ,true,"SWITCH")),"pass");
    for(const patch of [{status:{state:"not_recommended"}},{status:{state:"recommended",now:"New terms"}},
      {permanentId:null},{priceGate:"PASS"},{priceCheck:{...price,assumedPrice:true}},
      {priceCheck:{...price,price:-190}},{tier:"Tracking"},{source:"Daily Minimum"}])
      assert.equal(displayGroup(run(patch)),"pass");
    for(const patch of [{privateTracking:true},{status:{state:"started"}},{gameTime:new Date(now).toISOString()}])
      assert.equal(run(patch),undefined);
    assert.equal(displayGroup(run({...ticket,tier:"Lean"},true,"BET")),"recommended");
    const rows=sections([lean,lean],[{...signal,sport}],now,true,true,()=>"PASS");
    assert.deepEqual(rows.map(displayGroup),["lean"]);
    assert.equal(rows[0].check?.price,"-155");
    assert.equal(rows[0].bet?.odds,"-150");
  }
  assert.deepEqual(sections([],[signal],now,true,true,()=>"PASS").map(displayGroup),["emerging"]);
});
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
  assert.equal(run([ticket],[{...signal,status:"PASS"}])[0].bucket,"recommended");
  assert.equal(run([ticket],[signal],false)[0].bucket,"recommended");
  assert.deepEqual(run([ticket],[signal,signal]).map(x=>x.bucket),["recommended","emerging"]);
  const withdrawn={...ticket,status:{state:"not_recommended"}};
  const rows=run([withdrawn,withdrawn]);
  assert.equal(rows.length,1);assert.equal(rows[0].bucket,"pass");
  assert.equal(rows[0].bet?.odds,"-150");assert.equal(rows[0].check?.price,"-155");
  assert.equal(run([ticket],[{...signal,pick:"Jets ML"}]).length,2);
  assert.equal(run([],[{...signal,start:new Date(now).toISOString()}]).length,0);
});
test("a positive price without validation is research across all four leagues, never a new ticket",()=>{
  for(const sport of ["NFL","NBA","NHL","MLB"]){
    const b={...ticket,sport,tier:"Lean",pregameVerified:false,
      priceCheck:{...ticket.priceCheck,hitBasis:"model",margin:3.9}};
    const run=(patch:any={})=>sections([{...b,...patch}],[],now,true,true,()=>"PASS")[0];
    assert.equal(run().bucket,"emerging");
    assert.match(run().reason,/3.9 pts/);
    assert.equal(run({status:{state:"not_recommended"}}).bucket,"pass");
    assert.equal(run({priceCheck:{...b.priceCheck,verdict:"PASS"}}).bucket,"pass");
    assert.equal(run({priceGate:"PASS"}).bucket,"pass");
    assert.equal(run({status:{state:"recommended",now:"Changed line"}}).bucket,"pass");
    assert.equal(run({priceCheck:{...b.priceCheck,margin:-1}}).bucket,"pass");
    assert.equal(run({tier:"Unverified"}).bucket,"pass");
  }
});
test("only current, otherwise qualified matches with a pending check are watchable",()=>{
  const pending={...signal,status:"PASS",pendingVerification:true};
  const view=(patch:any={},fresh=true)=>sections([],[{...pending,...patch}],now,true,fresh,()=>"PASS")[0];
  assert.equal(view().bucket,"emerging");assert.match(view().reason,/pending/);
  assert.equal(view({pendingVerification:false}).bucket,"pass");
  assert.equal(view({matches:[]}).bucket,"pass");
  assert.equal(view({},false).bucket,"pass");
});
test("validated moneyline offers require a current quote inside the reviewed limit",()=>{
  const q={id:"quote",price:-130,limit:-145,book:"Book",updated:new Date(now-2000).toISOString(),checked:new Date(now-1000).toISOString()};
  const b={...ticket,sport:"NBA",reviewPR:1,howTo:"BET at -130",priceCheck:undefined,grade:{market:"ml"}};
  const run=(changes:any)=>sections([{...b,mlQuote:{...q,...changes}}],[],now,true,true,()=>"BET")[0].bucket;
  assert.equal(run({}),"recommended");assert.equal(run({price:-165}),"pass");
  assert.equal(run({checked:new Date(now-601000).toISOString()}),"pass");
});
