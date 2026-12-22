import test from "node:test";
import assert from "node:assert/strict";
import { originalPick } from "./pick-evidence";
import { reading, registerPhaseC, summarize, terms, windows } from "./phase-c";
import { requireOwner } from "./middleware";

const now = Date.now();
const iso = (minutes:number)=>new Date(now+minutes*60000).toISOString();
const card:any = {sport:"NHL",source:"Strategy",pick:"Away +1.5",matchup:"Away @ Home",
  gameTime:iso(90),odds:"-150",grade:{kind:"team",gameId:"game",market:"spread",line:1.5,side:"away"}};
const o = originalPick(card,{},now)!;
const input = {target:terms(o),confirmed:true,contract:"NHL-1",outcome:"Yes",venue:"Rothera",ask:55,bid:54,fee:1.25};
const quote = reading(o,o,input,now)!;

test("buy side uses ask plus explicit fees, never the bid or saved American price",()=>{
  assert.equal(quote.cost,56.25);
  assert.equal(quote.savings,3.75);
  assert.equal(reading(o,{...o,priceAmerican:null},input,now)?.savings,null);
  assert.equal(reading(o,o,{...input,fee:0},now)?.cost,55);
});
test("no guessed inputs, changed terms, future, stale or post-start readings",()=>{
  for (const edit of [{bid:60},{ask:100},{fee:null},{fee:-1},{fee:undefined},{fee:0.001},
    {bid:"53"},{confirmed:false},{venue:"unknown"},{outcome:""},{contract:""}])
    assert.equal(reading(o,o,{...input,...edit},now),null);
  for (const key of Object.keys(input.target))
    assert.equal(reading(o,o,{...input,target:{...input.target,[key]:"other"}},now),null);
  for (const edit of [{line:2.5},{id:"other"},{capturedAt:iso(-2)},{capturedAt:iso(1)},{gameTime:iso(89)}])
    assert.equal(reading(o,{...o,...edit},input,now),null);
  assert.equal(reading(o,{...o,capturedAt:iso(90)},input,Date.parse(iso(90))),null);
});
test("only actual receipt windows count; latest quote wins even when more expensive",()=>{
  const marks = (m:number)=>windows(input.target,Date.parse(iso(m)));
  assert.deepEqual(marks(0),["Issue"]);
  assert.deepEqual(marks(30),["60m"]);
  assert.deepEqual(marks(33),[]);
  assert.deepEqual(marks(85),["5m"]);
  assert.deepEqual(marks(90),[]);
  const rows = [{reading:{...quote,cost:71},received:iso(85)},{reading:quote,received:iso(0)}];
  assert.equal(summarize(rows,"won").net,29);
  assert.equal(summarize(rows,"lost").net,-71);
  assert.equal(summarize(rows,"push").net,null);
  assert.equal(summarize([],"won").net,null);
});
test("owner route only accepts unique active matches; history survives disappearing cards",async()=>{
  let handler:any;
  const app:any={all:(_:string,guard:any,fn:any)=>{assert.equal(guard,requireOwner); handler=fn;}};
  const rows:any[]=[];
  const observe=registerPhaseC(app,{get:async()=>o} as any,async(sql,args)=>{
    if (sql.includes("INSERT INTO")) rows.push({pick_id:o.id,reading:JSON.parse(args[1]),received:iso(0)});
    return {rows};
  },()=>undefined);
  const res:any={status(n:number){this.code=n;return this;},set(){},json(data:any){this.body=data;}};
  const post=()=>handler({method:"POST",body:input},res);
  const active={...card,permanentId:o.id};
  for (const candidates of [[],[card,card],[{...card,privateTracking:true}]]) {
    observe([active],candidates,{},now);
    await post();
    assert.equal(res.code,409);
  }
  observe([active],[card],{},now);
  await post();
  assert.equal(res.code,201);
  observe([{...active,status:{state:"started"}}],[card],{},now);
  await post();
  assert.equal(res.code,409);
  await handler({method:"GET"},res);
  assert.equal(res.body.cards[0].open,false);
  assert.equal(res.body.cards[0].history.length,1);
});
