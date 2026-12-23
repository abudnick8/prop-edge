import test from "node:test";
import assert from "node:assert/strict";
import {EdgeStudy,gate,markets,prop,robinhood,value} from "./edge-study";
import {originalPick} from "./pick-evidence";
import {matchFinal} from "./final-settlement";
const now=Date.now(),iso=(mins:number)=>new Date(now+mins*60000).toISOString();
const books=[{book:"A",mlHome:-135,mlAway:120,awaySpread:3.5,awaySpreadOdds:-160,homeSpreadOdds:140},
  {book:"B",mlHome:-210,mlAway:180},{book:"C",mlHome:-210,mlAway:180}];
const game={id:"fx",sport:"NFL",awayTeam:"Away",homeTeam:"Home",gameTime:iso(30),currentInserted:iso(-1),
  status:"scheduled",spread:{current:2.5},sourceCheck:{books}};
test("all four sports capture, restart, retain original terms and grade without opening a page",async()=>{
  const db=new Map<string,any>();
  const query=async(sql:string,args:any[])=>{
    if(sql.startsWith("INSERT")){
      const rows=JSON.parse(args[0]).filter((r:any)=>!db.has(r.id)).map((evidence:any)=>({id:evidence.id,evidence,result:null}));
      for(const row of rows)db.set(row.id,row);
      return {rows:structuredClone(rows)};
    }
    if(sql.startsWith("SELECT id,evidence,result"))return {rows:structuredClone([...db.values()])};
    if(sql.startsWith("UPDATE")){
      const row=db.get(args[0]);assert.equal(row.result,null);row.result=args[1];return {rows:[row]};
    }
    return {rows:[]};
  };
  const games=["NFL","NBA","NHL","MLB"].map(sport=>({...game,sport,id:"game-"+sport,
    sourceCheck:{books:books.map(b=>({...b,awaySpread:undefined}))}}));
  await new EdgeStudy(query,false).observe([],[],{lm:games},[],now);
  assert.equal(db.size,4);
  const restarted=new EdgeStudy(query,false);
  await restarted.observe([],[],{lm:games.map(g=>({...g,sourceCheck:{books:g.sourceCheck.books.map(b=>({...b,mlHome:-145}))}}))},[],now+1000);
  await restarted.observe([],[],{lm:games.map(g=>({...g,status:"final",finalScore:{home:4,away:2}}))},[],now+3600000);
  assert.equal(db.size,4);
  for(const {evidence:d,result} of db.values()){
    assert.equal(d.price,"-135");assert.equal(d.rule,"E favorite");assert.equal(d.action,"PAPER");
    assert.equal(d.at,new Date(now).toISOString());assert.equal(result,"won");
  }
  assert.equal(restarted.preview(now+3600000).groups.filter(g=>g.w===1).length,4);
});
test("strict paper settlement cannot borrow a later game between the same teams",()=>{
  const event={date:iso(210),competitions:[{status:{type:{name:"STATUS_FINAL",state:"post",completed:true}},
    competitors:[{homeAway:"away",team:{name:"Away"},score:"3"},{homeAway:"home",team:{name:"Home"},score:"2"}]}]};
  assert.equal(matchFinal([event],iso(30),"Away","Home",true,true),null);
  assert.equal(matchFinal([event],iso(210),"Away","Home",true,true)?.away,3);
});
test("E: remove hold and exclude offered book, no duplicate or stale markets",()=>{
  const [d,f]=markets(game,now);
  assert.equal(d.action,"PAPER");assert.equal(d.book,"A");
  assert.ok(Math.abs(d.p!-(210/310)/(210/310+100/280))<1e-9);
  assert.equal(f.side,"away");assert.equal(f.rule,"F +3.5 different");assert.equal(f.split,null);
  for(const change of [{currentInserted:iso(-31)},{currentInserted:iso(1)},{gameTime:iso(0)},{status:"live"}])
    assert.equal(markets({...game,...change},now).length,0);
  assert.equal(markets({...game,sourceCheck:{books:[...books,books[0]]}},now).length,0);
  assert.equal(value(.65,.60),null);assert.ok(value(.9,.7));assert.ok(value(.76,.71));
  const m={homeOpen:-210,awayOpen:180,homeCurrent:-135,awayCurrent:120};
  assert.equal(markets({...game,moneyline:m,openingInserted:iso(-60)},now)[0].rule,"E opening anchor");
  assert.equal(markets({...game,moneyline:m},now)[0].rule,"E favorite");
});
test("F: no synthetic spread and no substituting unconfirmed prop price",()=>{
  assert.equal(markets({...game,sport:"NHL"},now).length,1);
  const b:any={sport:"NFL",source:"NFL Prop",id:"prop-x",gameTime:iso(30),pick:"Test Over",status:{state:"recommended"},
    grade:{kind:"prop",fixtureId:"fixture",line:3.5,playerName:"Test",pickSide:"Over",market:"Receptions O/U"},
    edge:{model:62,book:52}};
  const r={...b.grade,id:"x",onDraftKings:true,priceAmerican:-125};
  const data={props:{rows:[r]}};
  b.permanentId=originalPick(b,data,now)!.id;
  assert.equal(prop(b,[b],data,now)?.action,"PAPER");
  assert.equal(prop(b,[b],{props:{rows:[{...r,line:4.5}]}},now),null);
  assert.equal(prop(b,[b],{props:{rows:[{...r,onDraftKings:false}]}},now),null);
  assert.equal(prop(b,[b,b],data,now),null);
  assert.equal(prop(b,[{...b,edge:{model:62,book:49}}],data,now)?.action,"PASS");
});
test("G: exact frame and side, fresh news, money gap, sharp and sensitivity floor",()=>{
  const split={source:"Playbook",money:66,tickets:42,providerTime:iso(-2),received:iso(-1)};
  const data={split,sharp:.65,at:iso(-1),signals:{checked:iso(-2)},side:"home",
    rows:[{strategy:"form",p:.66,action:"BET"},{strategy:"agreement",eligible:true,p:.66,action:"BET",range:[.64,.68]}]};
  const run=(x:any)=>markets(game,now,{id:"a",fixture:"nfl|away|home|"+iso(30)+"|ml",
    evidence:{data:{...data,...x}}}).find(d=>d.rule==="G agreement");
  assert.equal(run({})?.action,"PAPER");
  assert.equal(run({rows:[data.rows[0],{...data.rows[1],range:[.59,.68]}]})?.action,"PASS");
  for(const change of [{side:"away"},{at:iso(-11)},{split:{...split,money:41}},{signals:{checked:iso(0),stop:"injury"}}])
    assert.equal(run(change),undefined);
});
test("RH quote cannot drift to another side, fixture or price; fees count",()=>{
  const d=markets(game,now)[0];
  const target={event:"fx",id:"p",sport:"NFL",market:"ml",gameTime:d.start,matchup:"Away @ Home",side:"home",line:null};
  const reading={target,venue:"Kalshi",cost:56,ask:55,fee:1};
  const row={received:iso(-1),pick_id:"p",reading};
  assert.equal(robinhood(d,row,now)?.action,"PAPER");
  assert.equal(robinhood(d,{...row,reading:{...reading,fee:4,cost:59}},now)?.action,"PASS");
  for(const change of [{line:0},{event:"wrong"},{side:"away"},{gameTime:iso(60)}])
    assert.equal(robinhood(d,{...row,reading:{...reading,target:{...target,...change}}},now),null);
  assert.equal(robinhood(d,{...row,received:iso(-3)},now),null);
});
test("H: no promotion from short, clustered, losing or unprofitable periods",()=>{
  const wins=Array.from({length:300},(_,i)=>({day:String(i),win:true,cost:.55,net:.8,stress:.75}));
  assert.equal(gate(wins).label,"Elite review only");
  assert.equal(gate(wins.slice(1)).label,"Tracking");
  assert.equal(gate(wins.map(x=>({...x,day:"one"}))).label,"Tracking");
  assert.equal(gate(wins.map((x,i)=>i<100?{...x,stress:-1}:x)).label,"Tracking");
});
test("first observations survive price changes, restart and original line grading",async()=>{
  const saved=new Map<string,any>();
  const query=async(sql:string,args:any[])=>{
    if(sql.startsWith("INSERT")){
      assert.match(sql,/ON CONFLICT DO NOTHING/);
      for(const d of JSON.parse(args[0]))if(!saved.has(d.id))saved.set(d.id,{id:d.id,evidence:d});
    }
    if(sql.startsWith("UPDATE"))saved.get(args[0]).result=args[1];
    return {rows:Array.from(saved.values())};
  };
  const study=new EdgeStudy(query,true);
  await study.observe([],[],{lm:[game]},[],now);
  const retry=new EdgeStudy(query,true);
  await retry.observe([],[],{lm:[{...game,sourceCheck:{books:[]}}]},[],now+1);
  assert.equal(retry.preview(now).saved,2);
  await retry.observe([],[],{lm:[{...game,status:"final",finalScore:{away:10,home:13}}]},[],now+3600000);
  assert.equal(retry.preview(now+3600000).groups.filter(x=>x.w===1).length,2);
});
