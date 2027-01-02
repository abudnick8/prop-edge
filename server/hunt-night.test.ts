import test from "node:test";
import assert from "node:assert/strict";
import {Client} from "pg";
import {nightDDL,nightReport,runNight} from "./hunt-night";
import type {Query} from "./price-tape";

const start="2027-01-03T01:00:00Z",at=Date.parse("2027-01-03T07:00:00Z");
const hour=3600000;
function point(price:number,minutes=8,n=3){
  return {commence_time:start,home_team:"Home",away_team:"Away",checkpoint:minutes===8?"close":"t6",
    captured_at:new Date(Date.parse(start)-minutes*60000).toISOString(),
    bookmakers:Array.from({length:n},(_,i)=>({key:"book"+i,markets:[{key:"h2h",outcomes:[
      {name:"Home",price},{name:"Away",price:-price}
    ]}]}))};
}
const pick={rule:"test",side:"away",entry_captured_at:point(100,360).captured_at,entry_pct:53,
  home:"Home",away:"Away",start_at:start,line:null};
const game=(event_id:string,points:ReturnType<typeof point>[],picks:(typeof pick)[]=[])=>({
  sport:"nba",event_id,points,picks
});
const final={id:"score",date:start,status:{type:{name:"STATUS_FINAL",completed:true,state:"post"}},
  competitions:[{competitors:[{homeAway:"home",score:"90",team:{displayName:"Home"}},
    {homeAway:"away",score:"95",team:{displayName:"Away"}}]}]};
function capture(games:ReturnType<typeof game>[]){
  const saved:any[]=[];
  const q:Query=async(sql,args)=>{
    if(sql.includes("INSERT INTO hunt_surprises"))saved.push(...JSON.parse(args![1]));
    return {rows:sql.includes("FROM price_tape")?games:[]};
  };
  return {saved,q};
}

test("one observation per game, max three, includes 3-point away drop, 80% upset and non-adjacent move",async()=>{
  const {saved,q}=capture([
    game("a",[point(100)],[pick,pick]),
    game("b",[point(-400)]),
    game("c",[point(-130),point(-115,60),point(100,360)]),
    game("d",[point(100)],[{...pick,entry_pct:52.99}]),
    game("e",[point(-125),point(100,360)]),
  ]);
  let calls=0;
  await runNight(q,at,async(sport,day)=>{
    calls++;
    assert.deepEqual([sport,day],["NBA","2027-01-02"]);
    return {events:[final]};
  });
  assert.equal(calls,1);
  assert.deepEqual(saved.map(s=>s.type),["Favorite upset","Unpicked move","Adverse close"]);
  assert.match(saved[0].evidence,/ESPN final score/);
  assert.match(saved[1].evidence,/NBA:c.*t6.*close/);
  assert.match(saved[2].expected,/Away.*53.0%/);
  assert.match(saved[2].actual,/50.0%/);
});

test("no fabricated close, thin consensus, stale fixture, picked move or ambiguous/live upset",async()=>{
  for(const events of [[],[final,final],[{...final,date:"2027-01-03T02:00Z"}],
    [{...final,status:{type:{name:"STATUS_IN_PROGRESS",completed:false,state:"in"}}}]]){
    const {q,saved}=capture([
      game("unconfirmed",[point(-400)]),
      game("picked",[point(-160),point(100,360)],[{...pick,entry_pct:30}]),
      game("thin",[point(-160,8,2),point(100,360)]),
      game("old", [point(-160),{...point(100,360),commence_time:"2027-01-04T01:00Z"}]),
      game("noClose",[point(-160,60)],[pick]),
      game("borderline",[point(100)],[{...pick,entry_pct:52.99}]),
      game("late",[point(100)],[{...pick,entry_captured_at:point(100).captured_at}]),
    ]);
    await runNight(q,at,async()=>({events}));
    assert.deepEqual(saved,[]);
  }
});

test("Central schedule survives DST, missing a minute, an empty review and a restart",async()=>{
  const runs:string[]=[];
  const query:Query=async(sql)=>{
    if(sql.includes("SELECT kind"))return {rows:runs.map(kind=>({kind}))};
    if(sql.includes("INSERT INTO hunt_surprises"))runs.push("daily");
    if(sql.includes("'weekly',coalesce"))runs.push("weekly");
    return {rows:[]};
  };
  const tick=(time:string)=>runNight((sql,args)=>query(sql,args),Date.parse("2027-11-07T"+time+"Z"));
  await tick("05:59");
  assert.deepEqual(runs,[]);
  await tick("06:01");
  await tick("07:00");
  await tick("08:59");
  assert.deepEqual(runs,["daily"]);
  await tick("09:00");
  await tick("10:00");
  assert.deepEqual(runs,["daily","weekly"]);
});

test("Postgres: atomic claims, immutable nightly evidence, four-week window and saved Sunday patterns",
  {skip:!process.env.TEST_DATABASE_URL&&!process.env.COVERAGE_TEST_PGLITE},async()=>{
    const local=process.env.COVERAGE_TEST_PGLITE;
    const db=local?new (await import(local)).PGlite():new Client({connectionString:process.env.TEST_DATABASE_URL});
    if(!local)await db.connect();
    const q:Query=(sql,args)=>db.query(sql,args);
    try{
      await q("BEGIN");
      await q("CREATE SCHEMA night_test");
      await q("SET LOCAL search_path TO night_test");
      await q(`CREATE FUNCTION pregame_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'insert-only'; END $$`);
      await q(`CREATE TABLE price_tape(sport text,event_id text,commence_time timestamptz,captured_at timestamptz,
        home_team text,away_team text,bookmakers jsonb,checkpoint text)`);
      await q(`CREATE TABLE odds_api_snapshots(sport text,event_id text,commence_time timestamptz,captured_at timestamptz,
        home_team text,away_team text,bookmakers jsonb,is_close boolean)`);
      await q(`CREATE TABLE pregame_paper(id text,sport text,event_id text,rule text,home text,away text,
        start_at timestamptz,entry_captured_at timestamptz,side text,line float8,inputs jsonb)`);
      for(const sql of [...nightDDL,...nightDDL])await q(sql);
      for(const id of ["a","b"]){
        const close=point(-150),early=point(100,360);
        await q(`INSERT INTO odds_api_snapshots VALUES('nba',$1,$2,$3,'Home','Away',$4,true)`,
          [id,start,close.captured_at,JSON.stringify(close.bookmakers)]);
        await q(`INSERT INTO price_tape VALUES('nba',$1,$2,$3,'Home','Away',$4,'t6')`,
          [id,start,early.captured_at,JSON.stringify(early.bookmakers)]);
        await q(`INSERT INTO pregame_paper VALUES($1,'nba',$1,'test','Home','Away',$2,$3,'away',null,$4)`,
          [id,start,early.captured_at,JSON.stringify({hunt:id==="a",entryPct:50})]);
      }
      await q(`INSERT INTO hunt_surprises VALUES
        ('2026-12-06',1,'Adverse close','a','b','c'),('2026-12-07',1,'Adverse close','a','b','c'),
        ('2026-12-08',1,'Adverse close','a','b','c'),('2026-12-07',2,'Unpicked move','a','b','c')`);
      await runNight(q,at);
      await runNight((sql,args)=>q(sql,args),at+1);
      const first=await nightReport(q,at);
      assert.deepEqual(first.lastNight.map(x=>x.type).sort(),["Adverse close","Unpicked move"]);
      assert.equal(first.lastNight[0].day,"2027-01-03");
      assert.deepEqual(first.patterns,[]);
      await runNight(q,at+2*hour);
      assert.deepEqual((await nightReport(q,at+2*hour)).patterns,[{type:"Adverse close",count:3}]);
      await runNight(q,at+24*hour);
      const next=await nightReport(q,at+24*hour);
      assert.deepEqual(next.lastNight,[]);
      assert.equal(next.surprises.length,6);
      assert.deepEqual(next.patterns,[{type:"Adverse close",count:3}]);
      assert.equal((await q("SELECT * FROM hunt_night_runs")).rows.length,3);
      for(const sql of ["UPDATE hunt_surprises SET slot=slot","DELETE FROM hunt_surprises","TRUNCATE hunt_night_runs"]){
        await q("SAVEPOINT check_immutable");
        await assert.rejects(q(sql),/insert-only/);
        await q("ROLLBACK TO SAVEPOINT check_immutable");
      }
    }finally{
      await q("ROLLBACK");
      if(local)await db.close();else await db.end();
    }
  });
