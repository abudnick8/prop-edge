import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import axios from "axios";
import {etDay,snapshotDDL,monthKey,reportedRemaining} from "./odds-snapshots";
import {tapeDue,tapeBudget,tapeGames,tapeLabel,runTape,tapeRemaining} from "./price-tape";
import {pregameDDL,capturePaper,gradePaper,paperReport,paperId,playedYesterday} from "./pregame-paper";
import {lateMove,moneyline,paperGrade,paperStats,restedTeam} from "../shared/pregame-paper";
import {countedPick} from "../shared/best-bets-track";

const min=60000,iso=(t:number)=>new Date(t).toISOString(),at=Date.parse("2027-01-25T15:00:00Z");
const event=(m:number,now=at)=>({id:"abc",home_team:"Boston Celtics",away_team:"LA Clippers",commence_time:iso(now+m*min)});
const keys=new Set<string>();
test("early prices use whole elapsed units; named checkpoints keep their labels",()=>{
  assert.deepEqual([9*1440+59,2880,2879,44*60+12,60,59.9,40].map(m=>tapeLabel("early",m)),
    ["9d","2d","47h","44h","1h","59m","40m"]);
  assert.deepEqual(["t24","t6","t1","morning","close"].map(c=>tapeLabel(c,12)),
    ["24h","6h","1h","Morning","Close"]);
});
test("checkpoint bounds, main-start ties, ET mornings and one call per tick across sports",()=>{
  for(const [sport,from,to,point] of [["nfl",1380,1500,"t24"],["mlb",1440,1450,"t24"],
    ["nba",360,370,"t6"],["nhl",60,70,"t1"]] as const){
    const t=at+2*3600000;
    const plan=(m:number)=>tapeDue({[sport]:[event(m,t)]},t,keys);
    assert.equal(plan(from)?.checkpoint,point);
    assert.equal(plan(to)?.checkpoint,point);
    assert.equal(plan(from-1),null);
    assert.equal(plan(to+1),null);
  }
  const s={nfl:[event(1440),event(1440)],nba:[event(360)],mlb:[event(60)],nhl:[event(60)]};
  const seen=new Set<string>();
  for(const key of ["nhl:tape:t1:2027-01-25","nba:tape:t6:2027-01-25","nba:tape:morning:2027-01-25",
    "nfl:tape:t24:"+iso(at+1440*min),"mlb:tape:t1:2027-01-25"]){
    assert.equal(tapeDue(s,at,seen)?.planKey,key);
    seen.add(key);
  }
  assert.equal(tapeDue(s,at,seen),null);
  assert.equal(tapeDue({nba:[event(400)]},at+10*min,keys)?.checkpoint,"morning");
  assert.equal(tapeDue({nba:[event(400)]},at+11*min,keys),null);
  assert.equal(tapeDue({nhl:[event(90),event(60)]},at,keys)?.checkpoint,"t1");
  assert.equal(tapeDue({nhl:[event(90),event(90),event(60)]},at,keys),null);
});
test("optional tape yields the next five credits without changing the common cap or floor",()=>{
  for(const extra of [0,1,2,3,4,5,100]){
    assert.equal(tapeBudget(at,1,341-extra,159+extra,450,false),true);
    assert.equal(tapeBudget(at,1,341-extra,159+extra,450,true),extra>=5);
  }
  assert.equal(tapeBudget(at,1,337,500,450,true),false);
  assert.equal(tapeBudget(at,1,0,163,450,true),false);
  assert.equal(tapeBudget(at,2,341,159,450,false),false);
});
test("reserve includes today and 24 extra credits, capped at 450 and never uses unknown quota",()=>{
  assert.equal(tapeBudget(at,1,341,159,500),true);
  assert.equal(tapeBudget(at,2,341,159,500),false);
  assert.equal(tapeBudget(at,1,342,300,500),false);
  assert.equal(tapeBudget(at,1,0,158,450),false);
  assert.equal(tapeBudget(at,1,0,null,450),false);
});
const quotes=(line:number,home=-120,away=110)=>({...event(300),bookmakers:["draftkings","fanduel","betmgm"].map(key=>({
  key,markets:[{key:"h2h",outcomes:[{name:"Boston Celtics",price:home},{name:"LA Clippers",price:away}]},
    {key:"spreads",outcomes:[{name:"Boston Celtics",point:line,price:-108},{name:"LA Clippers",point:-line,price:-112}]}]
}))});
const espn=(date:string,home:string,away:string,name="STATUS_FINAL")=>({date,id:"espn",status:{type:{name,completed:true,state:"post"}},
  competitions:[{competitors:[{homeAway:"home",team:{displayName:home},score:"101"},{homeAway:"away",team:{displayName:away},score:"99"}]}]});
test("late spread uses the chosen side's handicap, median retail price, and signed margin",()=>{
  const home=lateMove(quotes(-2),quotes(-2.5),1320,5)!;
  const away=lateMove(quotes(-3),quotes(-2),1560,10)!;
  assert.deepEqual([home.side,home.line,home.price],["home",-2.5,-108]);
  assert.deepEqual([away.side,away.line,away.price],["away",2,-112]);
  assert.equal(paperGrade(home,{home:23,away:21}).outcome,"LOSS");
  assert.equal(paperGrade(away,{home:23,away:21}).outcome,"PUSH");
  assert.equal(paperGrade(away,{home:22,away:21}).units,0.8929);
  for(const [e,c] of [[1319,7],[1561,7],[1440,4],[1440,11]])assert.equal(lateMove(quotes(3),quotes(2),e,c),null);
  assert.equal(lateMove(quotes(-2),quotes(-2),1440,6),null);
  assert.equal(lateMove({...quotes(2),bookmakers:[]},quotes(3),1440,6),null);
});
test("NBA needs exactly one prior team, three distinct paired books and a final ESPN slate",()=>{
  const x=quotes(-1),p=restedTeam(x,true,false)!;
  assert.deepEqual([p.side,p.price],["away",110]);
  assert.equal(paperGrade(p,{home:111,away:115}).units,1.1);
  assert.equal(paperGrade(p,"void").outcome,"VOID");
  assert.equal(restedTeam(x,false,true)?.side,"home");
  for(const both of [false,true])assert.equal(restedTeam(x,both,both),null);
  x.bookmakers[0].key="betmgm";
  assert.equal(restedTeam(x,false,true),null);
  assert.equal(playedYesterday([],"2027-01-24"),null);
  assert.equal(playedYesterday([espn(iso(at-86400000),"A","B","STATUS_IN_PROGRESS")],"2027-01-24"),null);
});
test("IDs depend only on frozen identity, never prices; thresholds use decisions and ignore missing CLV",()=>{
  const id=paperId("NBA_VS_B2B","nba","one");
  assert.match(id,/^pp_[a-f0-9]{64}$/);
  assert.equal(id,paperId("NBA_VS_B2B","nba","one",1));
  assert.notEqual(id,paperId("NBA_VS_B2B","nba","one",2));
  assert.notEqual(id,paperId("NBA_VS_B2B","nba","two"));
  const losses=Array(200).fill({outcome:"LOSS",units:-1,clv:null});
  assert.equal(paperStats(losses.slice(1)).status,"Collecting");
  assert.equal(paperStats(losses).status,"Retire");
  const pass=paperStats([...Array(299).fill({outcome:"WIN",units:1,clv:null}),{outcome:"LOSS",units:-1,clv:2}]);
  assert.equal(pass.status,"Review");assert.equal(pass.averageClv,2);
});
test("NBA morning uses the previous Eastern calendar day and fails closed on missing results",async()=>{
  const saved:any[][]=[];
  const morning="nba:tape:morning:2027-03-14",start="2027-03-15T00:00:00Z";
  const q=async(sql:string,args?:any[])=>{
    if(sql.includes("INSERT INTO pregame_paper")){saved.push(args!);return {rows:[]}}
    return {rows:[{...quotes(-2),sport:"nba",event_id:"a",commence_time:start,captured_at:"2027-03-14T14:00Z"}]};
  };
  await capturePaper(q,morning,async()=>null);
  assert.equal(saved.length,0);
  await capturePaper(q,morning,async(s,d)=>{
    assert.deepEqual([s,d],["NBA","2027-03-13"]);
    return {events:[espn("2027-03-14T02:00Z","Los Angeles Clippers","Miami Heat")]};
  });
  assert.equal(saved.length,1);assert.equal(saved[0][8],"home");
});
test("postponement is void and missing close never fabricates a price or CLV",async()=>{
  const saved:any[][]=[],start_at="2026-12-20T19:00Z";
  const q=async(sql:string,args?:any[])=>{
    if(sql.includes("INSERT INTO pregame_paper_grades")){saved.push(args!);return {rows:[]}}
    return {rows:[{id:"x",sport:"nba",start_at,home:"H",away:"A",rule:"NBA_VS_B2B",price:130,side:"home",line:null}]};
  };
  for(const status of ["STATUS_IN_PROGRESS","STATUS_POSTPONED","STATUS_CANCELED","STATUS_FINAL"])
    await gradePaper(q,async()=>({events:[espn(start_at,"H","A",status)]}));
  assert.deepEqual(saved.map(r=>[r[1],r[2],r[5]??null,r[6]]),
    [["VOID",0,null,null],["VOID",0,null,null],["WIN",1.3,null,null]]);
});
test("paper research is not imported by official records, publisher, lead tracker or parlay paths",()=>{
  for(const p of ["./official-board.ts","../shared/best-bets-track.ts","./lead-records.ts","./lead-grading.ts","./routes.ts"])
    assert.doesNotMatch(readFileSync(new URL(p,import.meta.url),"utf8"),/pregame[_-]paper|price[_-]tape/);
  assert.equal(countedPick({tier:"Tracking",odds:110,boardStatus:"recommended"}),false);
});
test("Postgres: restart claims, isolated tape, live-only entry, permanent grading and CLV",{
  skip:!process.env.COVERAGE_TEST_PGLITE},async t=>{
  const {PGlite}=await import(process.env.COVERAGE_TEST_PGLITE!);
  const db=new PGlite(),q=db.query.bind(db);
  t.after(()=>db.close());
  for(const sql of [...snapshotDDL,...pregameDDL,...pregameDDL])await q(sql);
  const now=Date.now(),start=now+1440*min;
  let calls=0;
  t.mock.method(axios,"get",async()=>{calls++;return {status:200,headers:{"x-requests-remaining":480},
    data:[{...quotes(-3),commence_time:iso(start)}]}});
  const saved=async(key:string,month:string,status:string,remaining:number|null,age:number)=>
    q(`INSERT INTO odds_api_calls(plan_key,sport,kind,month,status,requests_remaining,claimed_at)
      VALUES($1,'nba','early',$2,$3,$4,$5)`,[key,month,status,remaining,iso(now-age*min)]);
  const attempt=()=>runTape(q,{nfl:[event(1440,now)]},now,new Set());
  assert.equal(reportedRemaining(),null);
  assert.equal(await attempt(),undefined);
  await saved("stale",monthKey(Date.parse(monthKey(now)+"-01T00:00Z")-1),"ok",499,1);
  await saved("failed",monthKey(now),"error",499,1);
  assert.equal(await attempt(),undefined);
  await saved("low",monthKey(now),"ok",50,5);
  assert.equal(await attempt(),undefined);
  assert.equal(calls,0);
  await saved("current",monthKey(now),"ok",482,3);
  assert.equal(await tapeRemaining(q,now),482);
  assert.equal(reportedRemaining(),null);
  for(let n=0;n<2;n++)await runTape(q,{nfl:[event(1440,now)]},now,new Set());
  assert.equal(calls,1);
  assert.equal(await tapeRemaining(async()=>{throw Error("live value must win")},now),480);
  assert.equal((await q("SELECT * FROM odds_api_snapshots")).rows.length,0);
  assert.equal((await q("SELECT credits FROM odds_api_calls WHERE kind='tape'")).rows[0].credits,2);
  assert.equal((await tapeGames(q,"nfl",etDay(start)))[0].points[0].homeSpread,-3);
  const future=now+8*min,close="nfl:close:"+iso(future);
  for(const key of [close,"test-t24","nba-close","nba-stale","drift","outside","early","late"])await q("INSERT INTO odds_api_calls(plan_key,sport,kind,month) VALUES($1,'nfl','close','test')",[key]);
  const insert=async(tape:boolean,plan:string,sport:string,kick:number,left:number,books:any,checkpoint:string)=>{
    await q(`INSERT INTO ${tape?"price_tape":"odds_api_snapshots"}(plan_key,sport,event_id,commence_time,home_team,away_team,captured_at,
      minutes_to_start,bookmakers,${tape?"checkpoint":"is_close"}) VALUES($1,$2,'game',$3,'Boston Celtics','LA Clippers',$4,$5,$6,$7)`,
      [plan,sport,iso(kick),iso(kick-left*min),left,JSON.stringify(books.bookmakers),tape?checkpoint:checkpoint==="close"]);
  };
  // Earlier kickoff revision crosses midnight ET. Keep the full history on one day.
  const midnight=Date.parse("2027-01-26T05:00Z");
  await insert(false,"early","mlb",midnight,9*1440+1,quotes(0),"early");
  await insert(false,"late","mlb",midnight-min,40,quotes(0),"early");
  assert.deepEqual(await tapeGames(q,"mlb","2027-01-26"),[]);
  const history=await tapeGames(q,"mlb","2027-01-25");
  assert.equal(history.length,1);
  assert.equal(history[0].start,iso(midnight-min));
  assert.deepEqual(history[0].points.map(p=>[p.label,p.minutesToStart]),[["9d",12960],["40m",40]]);
  await insert(false,close,"nfl",future,9,quotes(-4),"close");
  // A stale kickoff with a plausible capture time and a close-relative 26h+1m
  // reading must both be rejected before the valid one-minute drift is added.
  await insert(true,"drift","nfl",future+181*min,1440+181,quotes(-3),"t24");
  await insert(true,"outside","nfl",future-min,1560,quotes(-3),"t24");
  await capturePaper(q,close);
  assert.equal((await q("SELECT * FROM pregame_paper")).rows.length,0);
  await insert(true,"test-t24","nfl",future+min,1440,quotes(-3),"t24");
  await capturePaper(q,close);await capturePaper(q,close);
  assert.equal((await q("SELECT * FROM pregame_paper")).rows.length,1);
  const games=(await tapeGames(q,"nfl",etDay(future))).filter(g=>g.eventId==="game");
  assert.equal(games.length,1);
  assert.equal(games[0].start,iso(future));
  assert.deepEqual(games[0].points.map(x=>[x.label,x.minutesToStart]),[["24h",1561],["24h",1440],["24h",1439],["Close",9]]);
  const past=now-3600000,day=etDay(past),morning="nba:tape:morning:"+day;
  await q("INSERT INTO odds_api_calls(plan_key,sport,kind,month) VALUES($1,'nba','tape','test')",[morning]);
  await insert(true,morning,"nba",past,100,quotes(0),"morning");
  await capturePaper(q,morning,async()=>{throw Error("no backfill")});
  await insert(false,"nba-close","nba",past+min,8,quotes(0,-160,140),"close");
  await insert(false,"nba-stale","nba",past+181*min,8,quotes(0,140,-160),"close");
  const pct=moneyline(quotes(0)).homePct!;
  await q(`INSERT INTO pregame_paper VALUES ('past','NBA_VS_B2B',1,'nba','game','LA Clippers','Boston Celtics',$1,'home',null,-120,3,$2,'morning',$3,$2)`,
    [iso(past),iso(past-100*min),JSON.stringify({entryPct:pct})]);
  for(let i=0;i<2;i++)await gradePaper(q,async()=>({events:[espn(iso(past),"Boston Celtics","LA Clippers")]}));
  const report=await paperReport(q),nba=report.rules.find(r=>r.rule==="NBA_VS_B2B")!;
  assert.equal(nba.n,1);assert.equal(nba.record.w,1);assert.ok(nba.averageClv!>0);
  assert.equal(nba.entries[0].stake,0);assert.equal(nba.entries[0].tier,"Tracking");
  for(const table of ["price_tape","pregame_paper","pregame_paper_grades"]){
    await assert.rejects(q("DELETE FROM "+table),/insert-only/);
    await assert.rejects(q("UPDATE "+table+" SET id=id"),/insert-only/);
    await assert.rejects(q("TRUNCATE "+table+" CASCADE"),/insert-only/);
  }
});
