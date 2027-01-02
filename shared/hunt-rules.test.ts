import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {evaluate,matches,ruleText,validateIdeas,type Idea,type Reading} from "./hunt-rules";

const raw=JSON.parse(readFileSync(new URL("../server/data/hunt-ideas.json",import.meta.url),"utf8"));
const seeds=validateIdeas(raw);
const nba:Idea={...seeds.ideas.find(i=>i.id==="NBA_SHARP_GAP_T6")!,status:"forward_study"};
const hour=3600000,start=Date.parse("2027-07-05T02:00:00Z"),at=start-6*hour;
const shop=["draftkings","fanduel","betmgm","williamhill_us","betrivers"];
const ml=(key:string,h:number,a=-h)=>({key,markets:[{key:"h2h",outcomes:[
  {name:"H",price:h},{name:"A",price:a}
]}]});
const retail=(h:number)=>shop.slice(0,3).map(k=>ml(k,h));
const standard=[...retail(100),ml("pinnacle",-150),ml("lowvig",100)];
const reading=(changes:Partial<Reading>={}):Reading=>({
  home_team:"H",away_team:"A",event_id:"event",sport:"nba",checkpoint:"t6",
  captured_at:new Date(at),commence_time:new Date(start),bookmakers:standard,...changes
});
const idea=(changes:Partial<Idea>={}):Idea=>({...nba,pick:"home",when:[],...changes});
const near=(actual:number|null,expected:number)=>{
  assert.ok(actual!==null&&Math.abs(actual-expected)<1e-9,`expected ${expected}, received ${actual}`);
};

test("shipped NBA, NHL and NFL seeds are valid, frozen forward-only sharp ideas",()=>{
  assert.deepEqual(seeds.invalid,[]);
  for(const [sport,entry,hours] of [["nba","t6",6],["nhl","t1",1],["nfl","t24",24]] as const){
    const i=seeds.ideas.find(x=>x.id===sport.toUpperCase()+"_SHARP_GAP_"+entry.toUpperCase());
    assert.ok(i);
    assert.deepEqual([i.sport,i.entry,i.pick,i.market,i.status,i.lane,i.evidence],
      [sport,entry,"sharp_side","moneyline",sport==="nhl"?"forward_study":"rejected","forward",null]);
    assert.match(i.evidenceLine!,/^Backtest, .+ units.*\. (Failed|Did not pass)\./);
    assert.deepEqual(i.settings,{minGap:1,minBooks:5,checkpoint:hours});
    assert.ok(Number.isFinite(Date.parse(i.premortem.savedAt)));
    assert.deepEqual(i.premortem.warnings.map(w=>"check" in w?w.check:null),["clv40","clusters60","volume30"]);
    const r=reading({sport,checkpoint:entry,captured_at:new Date(start-hours*hour)});
    assert.equal(evaluate(i,r,[])?.side??null,sport==="nhl"?"home":null);
    const open:Idea={...i,status:"forward_study"};
    assert.equal(evaluate(open,r,[])?.side,"home");
    assert.equal(evaluate(open,{...r,bookmakers:standard.slice(0,4)},[]),null);
    assert.match(ruleText(i),/sharp minus retail chance \(points\) >= 1 and books >= 5/);
  }
});

test("seed backtest rows match the verified results, none passed, and an empty record is refused",()=>{
  const nhl=seeds.ideas.find(i=>i.id==="NHL_SHARP_GAP_T1")!;
  assert.deepEqual(nhl.backtests,[
    {rule:"1-point gap",live:true,seasons:"2022-23 to 2024-25",w:190,l:113,needed:60.5,units:12.6,worseUnits:2.1,result:"Did not pass"},
    {rule:"1-point gap",live:true,seasons:"2025-26",w:38,l:34,needed:56.6,units:-3.6,worseUnits:-6.1,result:"Lost money"},
    {rule:"1.2-point gap",live:false,seasons:"2022-23 to 2024-25",w:116,l:57,needed:60.2,units:18.9,worseUnits:12.5,result:"Did not pass"},
    {rule:"1.2-point gap",live:false,seasons:"2025-26",w:20,l:18,needed:56.4,units:-0.7,worseUnits:-2.1,result:"Failed"}
  ]);
  for(const i of seeds.ideas)assert.ok(i.backtests?.length&&i.backtests.every(b=>b.result!=="Passed"),i.id);
  const empty=validateIdeas([{...nhl,backtests:[{...nhl.backtests![0],w:0,l:0}]}]);
  assert.equal(empty.ideas.length,0);
  assert.equal(empty.invalid.length,1);
});

test("invalid definitions fail individually, duplicates reject both versions, unknown keys are not stripped",()=>{
  assert.equal(validateIdeas({}).invalid.length,1);
  assert.equal(validateIdeas([nba,{...nba,version:2}]).invalid.length,2);
  for(const bad of [
    {id:"NBA_VS_B2B"},{id:"NFL_LATE_MOVE"},{id:"1 odd"},{version:0},{version:2147483648},
    {name:" "},{settings:{a:1,b:2,c:3,d:4}},{settings:{a:Infinity}},{market:"spread"},
    {sport:"other"},{pick:"tie"},{entry:"live"},{typo:true},{status:"ticket_ready"},{lane:"backtest"},
    {when:[{feature:"unknown",op:"==",value:1}]},{pause:[{feature:"books",op:"=",value:5}]},
    {when:[{feature:"books",op:">",value:NaN}]},{premortem:{...nba.premortem,savedAt:"tomorrow"}},
    {premortem:{...nba.premortem,warnings:[{text:"only"}]}}
  ]){
    const result=validateIdeas([{...nba,...bad},{...nba,id:"other"}]);
    assert.equal(result.invalid.length,1,JSON.stringify(bad));
    assert.deepEqual(result.ideas.map(i=>i.id),["other"]);
  }
});

test("ticket-ready requires backtest evidence, nonempty passing gates and coherent samples",()=>{
  const sample={bets:20,w:10,l:9,pf:1.2,maxDrawdown:3,returnPct:2};
  const evidence={research:sample,hidden:sample,attempts:1,source:"fixture",range:"2020-25",gates:[{name:"hidden",pass:true}]};
  const ticket={...nba,lane:"backtest",status:"ticket_ready",evidence};
  assert.deepEqual(validateIdeas([ticket]).invalid,[]);
  for(const e of [null,{...evidence,attempts:0},{...evidence,gates:[]},{...evidence,hidden:{...sample,l:11}},
    {...evidence,gates:[...evidence.gates,{name:"validation",pass:false}]}]){
    assert.equal(validateIdeas([{...ticket,evidence:e}]).ideas.length,0);
  }
});

test("all numeric operators respect equality; missing and non-finite inputs never match, even !=",()=>{
  for(const [op,expected] of [[">=",[false,true,true]],[">",[false,false,true]],["<=",[true,true,false]],
    ["<",[true,false,false]],["==",[false,true,false]],["!=",[true,false,true]]] as const){
    const c={feature:"sharpGap",op,value:1} as const;
    assert.deepEqual([0.99,1,1.01].map(sharpGap=>matches({sharpGap},c)),expected);
    for(const sharpGap of [null,undefined,NaN,Infinity,-Infinity])assert.equal(matches({sharpGap},c),false);
    assert.equal(matches({sharpGap:2},{...c,value:Infinity}),false);
  }
});

test("sharp-side entry requires Pinnacle plus three distinct paired retail books; Circa alone is insufficient",()=>{
  const pin=ml("pinnacle",-150),circa=ml("circasports",-150),shops=retail(100);
  const tryBooks=(bookmakers:unknown[])=>evaluate(nba,reading({bookmakers}),[]);
  for(const books of [
    [...shops,circa,ml("lowvig",100)],[...shops.slice(0,2),pin,circa,ml("lowvig",100),shops[0]],
    [...shops.slice(0,2),pin,circa,ml("lowvig",100),ml(shop[2],100,0)],
    [...shops,ml("pinnacle",100),ml("lowvig",100)],
    [...shops,ml("pinnacle",-104),ml("lowvig",100)]
  ])assert.equal(tryBooks(books),null);
  assert.equal(tryBooks([...shops,ml("pinnacle",-105),ml("lowvig",100)])?.side,"home");
  assert.equal(tryBooks([pin,circa,ml("lowvig",100)]),null);
  assert.equal(evaluate(idea(),reading({bookmakers:[pin,circa]}),[]),null);
});

test("sharpGap averages sharp fair chances against the retail median, oriented to the selected side",()=>{
  // Retail home chances 40, 50, 60, 80. Sharp chances 20 and 40. Median 55, mean 30.
  const bookmakers=[ml(shop[0],150),ml(shop[1],100),ml(shop[2],-150),ml(shop[3],-400),
    ml("pinnacle",400),ml("circasports",150),ml("lowvig",900),ml(shop[4],-500,0),ml(shop[0],-800)];
  const r=reading({bookmakers});
  const result=evaluate(nba,r,[])!;
  assert.equal(result.side,"away");
  assert.equal(result.price,-100); // Lower-paying middle retail quote, not the all-book median.
  assert.equal(result.books,7);
  near(result.features.sharpGap,25);
  near(result.features.dispersion,70);
  near(result.features.homePct,40);
  near(result.features.pickPct,60);
  near(result.features.favPct,60);
  near(evaluate(idea(),r,[])!.features.sharpGap,-25);
  const withoutCirca=reading({bookmakers:bookmakers.filter(x=>x.key!=="circasports")});
  near(evaluate(nba,withoutCirca,[])!.features.sharpGap,35);
});

test("de-vig paired prices, choose favorite or dog, and abstain on ties or unpriced sides",()=>{
  const r=reading({bookmakers:shop.map(k=>ml(k,-150,120))});
  const fav=evaluate(idea({pick:"favorite"}),r,[])!;
  assert.equal(fav.side,"home");
  near(fav.features.homePct,100*0.6/(0.6+100/220));
  const dog=evaluate(idea({pick:"underdog"}),r,[])!;
  assert.equal(dog.side,"away");
  assert.equal(dog.price,120);
  near(dog.features.pickPct,100-fav.features.homePct!);
  near(dog.features.favPct,fav.features.homePct!);
  for(const pick of ["favorite","underdog"] as const){
    assert.equal(evaluate(idea({pick}),reading({bookmakers:retail(100)}),[]),null);
    assert.equal(evaluate(idea({pick}),reading({bookmakers:retail(150)}),[])?.side,pick==="favorite"?"away":"home");
  }
  assert.equal(evaluate(idea(),reading({bookmakers:retail(99)}),[]),null);
});

test("a malformed timezone offset cannot bypass the premortem cutoff",()=>{
  for(const offset of ["+29:99","+24:01"]){
    const savedAt="2027-01-03T00:00:00"+offset;
    const i=idea({premortem:{...nba.premortem,savedAt}});
    assert.equal(validateIdeas([i]).ideas.length,0);
  }
});

test("only eligible pregame readings at or after the saved premortem time can trigger",()=>{
  const i=idea({premortem:{...nba.premortem,savedAt:new Date(at).toISOString()}});
  assert.ok(evaluate(i,reading(),[]));
  for(const r of [reading({captured_at:new Date(at-1)}),reading({captured_at:new Date(start)}),
    reading({captured_at:new Date(start+1)}),reading({checkpoint:"t1"}),reading({sport:"mlb"})]){
    assert.equal(evaluate(i,r,[]),null);
  }
  assert.equal(evaluate({...i,status:"rejected"},reading(),[]),null);
});

test("checkpoint moves take the newest strictly earlier matching game, orient to pick, tolerate 3h drift",()=>{
  const earlier=(h:number,hours:number,checkpoint="t24")=>reading({bookmakers:retail(h),checkpoint,captured_at:new Date(at-hours*hour)});
  const history=[earlier(-400,20),earlier(-150,18),earlier(400,0),earlier(400,-1),
    {...earlier(400,2),home_team:"other"},{...earlier(400,1),away_team:"other"},
    {...earlier(400,2),event_id:"doubleheader"},{...earlier(400,2),sport:"nhl"},
    {...earlier(400,3),commence_time:new Date(start+3*hour+1)},
    {...earlier(150,1,"morning"),commence_time:new Date(start-3*hour)},earlier(400,1,"t6")];
  const f=evaluate(idea({pick:"away"}),reading(),history,{home:true,away:false})!.features;
  near(f.move_t24,10);
  near(f.move_morning,-10);
  near(f.move_t6,-30);
  assert.deepEqual([f.hoursToStart,f.startHourET,f.dow,f.selfPlayedYesterday,f.oppPlayedYesterday],[6,22,0,0,1]);
  near(evaluate(idea(),reading(),history)!.features.move_t24,-10);
});

test("missing features remain null, while matching pause and premortem conditions warn without suppressing entry",()=>{
  const r=reading({bookmakers:[ml(shop[0],100)]});
  const f=evaluate(idea(),r,[])!.features;
  for(const key of ["dispersion","sharpGap","move_t24","move_t6","move_morning","spreadHome",
    "selfPlayedYesterday","oppPlayedYesterday"] as const)assert.equal(f[key],null);
  const missing={feature:"move_t24",op:"!=",value:0} as const;
  const enough={feature:"books",op:">=",value:5} as const;
  const i=idea({when:[enough],pause:[missing,enough],premortem:{...nba.premortem,
    warnings:[...nba.premortem.warnings,{...enough,text:"crowded"},{...missing,text:"no evidence"}]}});
  assert.equal(evaluate(i,r,[]),null);
  assert.equal(evaluate({...i,when:[enough,missing]},reading(),[]),null);
  assert.deepEqual(evaluate(i,reading(),[])!.warnings,["books >= 5","crowded"]);
  assert.match(ruleText(i),/Pause if change since 24h != 0 or books >= 5/);
});

test("NFL spreads use selected-side consensus, original signed line and retail prices on that line only",()=>{
  const spread=(key:string,line:number,price:number)=>({key,markets:[{key:"spreads",outcomes:[
    {name:"H",point:line,price:-105},{name:"A",point:-line,price}
  ]}]});
  const books=[spread(shop[0],-3,-115),spread(shop[1],-3,-110),spread(shop[2],-3.5,140),spread("pinnacle",-3.5,150)];
  const r=reading({sport:"nfl",bookmakers:books});
  const i=idea({sport:"nfl",market:"spread",pick:"away"});
  assert.deepEqual(validateIdeas([i]).invalid,[]);
  const x=evaluate(i,r,[])!;
  assert.deepEqual([x.line,x.price,x.books,x.features.spreadHome,x.features.pickPct],[3,-115,2,-3,null]);
  const h=evaluate({...i,pick:"home"},r,[])!;
  assert.deepEqual([h.line,h.price],[-3,-105]);
  for(const bookmakers of [books.slice(0,2),[books[0],books[1],books[1],books[3]],
    [books[0],books[2],spread(shop[3],-4,-110)]]){
    assert.equal(evaluate(i,{...r,bookmakers},[]),null);
  }
});
