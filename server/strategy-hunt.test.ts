import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {captureHunt,ownerEvent,registerHunt} from "./strategy-hunt";
import {huntDDL,huntReport,ledger,seed} from "./hunt-ledger";
import {pregameDDL,gradePaper,paperReport} from "./pregame-paper";
import {snapshotDDL} from "./odds-snapshots";
import {requireOwner} from "./middleware";
import type {Idea} from "../shared/hunt-rules";
import type {Query} from "./price-tape";

test("owner guard precedes every hunt action; public report and official paths stay separate",()=>{
  const calls:string[]=[];
  registerHunt({get:(path:string)=>calls.push(path),post:(path:string,auth:unknown)=>{
    calls.push(path);assert.equal(auth,requireOwner);
  }} as any);
  assert.deepEqual(calls,["/api/hunt","/api/hunt/event"]);
  for(const path of ["./official-board.ts","../shared/best-bets-track.ts","./lead-records.ts","./lead-grading.ts","./routes.ts"])
    assert.doesNotMatch(readFileSync(new URL(path,import.meta.url),"utf8"),/hunt[_-](rules|events|ledger)|strategy-hunt|pregame_paper/);
  assert.deepEqual(seed.invalid,[]);
  assert.deepEqual(seed.ideas.map(x=>x.id),["NBA_SHARP_GAP_T6","NHL_SHARP_GAP_T1","NFL_SHARP_GAP_T24"]);
});
const min=60000;
function books(price:number){
  return ["pinnacle","draftkings","fanduel","betmgm","betrivers"].map((key,i)=>{
    const home=i===0?-155:price;
    return {key,markets:[{key:"h2h",outcomes:[{name:"Home",price:home},{name:"Away",price:-home}]}]};
  });
}
const final=(start:Date,h:number,a:number)=>({id:"score",date:start.toISOString(),
  status:{type:{state:"post",completed:true,name:"STATUS_FINAL_OT"}},competitions:[{competitors:[
    {team:{displayName:"Home"},score:String(h),homeAway:"home"},{team:{displayName:"Away"},score:String(a),homeAway:"away"}
  ]}]});
test("insert-only PostgreSQL: newest tape to pending entry to ESPN overtime final to report; no duplicates or official rows",{
  skip:!process.env.COVERAGE_TEST_PGLITE},async t=>{
  const {PGlite}=await import(process.env.COVERAGE_TEST_PGLITE!);
  const db=new PGlite(),q:Query=db.query.bind(db);
  t.after(()=>db.close());
  for(const sql of [...snapshotDDL,...pregameDDL,...huntDDL,...huntDDL])await q(sql);
  const now=Date.now(),start=new Date(now+60*min);
  const nhl:Idea={...seed.ideas[1],premortem:{...seed.ideas[1].premortem,savedAt:new Date(now-86400000).toISOString()}};
  const paused:Idea={...nhl,id:"paused",pause:[{feature:"books",op:">=",value:4}]};
  const ideas=[nhl,paused];
  const insert=async(plan:string,event:string,age:number,close=false)=>{
    await q("INSERT INTO odds_api_calls(plan_key,sport,kind,month) VALUES($1,'nhl','tape','test')",[plan]);
    await q(`INSERT INTO ${close?"odds_api_snapshots":"price_tape"}
      (plan_key,sport,event_id,commence_time,away_team,home_team,captured_at,minutes_to_start,bookmakers,${close?"is_close":"checkpoint"})
      VALUES($1,'nhl',$2,$3,'Away','Home',$4,$5,$6,$7)`,
      [plan,event,start,new Date(now-age*min),60+age,JSON.stringify(books(close?-125:-110)),close?true:"t1"]);
  };
  await insert("old","a",2);await insert("new","a",1);
  await captureHunt(q,["old","absent"],ideas);
  assert.equal((await q("SELECT * FROM pregame_paper")).rows.length,0);
  for(let i=0;i<2;i++)await captureHunt(q,["new"],ideas);
  const saved=(await q("SELECT * FROM pregame_paper")).rows;
  assert.equal(saved.length,1);
  assert.equal(saved[0].price,-110);assert.equal(saved[0].inputs.paperStake,20);
  assert.equal(saved[0].inputs.accountBefore,10000);assert.equal(saved[0].inputs.stake,0);
  assert.equal(saved[0].inputs.riskPct,0.2);assert.equal(saved[0].inputs.features.books,5);
  assert.equal((await q("SELECT * FROM hunt_blocked")).rows.length,1);
  const report=await huntReport(q,now,ideas);
  assert.equal(report.ideas[0].stage,"Collecting");
  assert.equal(report.ideas[0].entries[0].result,null);assert.equal(report.ideas[1].blocked,1);
  assert.ok((await paperReport(q)).rules.every(r=>r.entries.length===0));
  await insert("close","a",-52,true);
  // Advance only the due predicate, never alter a stored start or saved entry.
  const due:Query=(sql,params)=>q(sql.replace("p.start_at<=clock_timestamp()","p.start_at<=clock_timestamp()+interval '2 hours'"),params);
  await gradePaper(due,async()=>{throw Error("regular grading must not select hunt rows")});
  await gradePaper(due,async()=>({events:[final(start,2,2)]}),true);
  await gradePaper(due,async()=>({events:[final(start,3,2),final(start,2,3)]}),true);
  assert.equal((await q("SELECT * FROM pregame_paper_grades")).rows.length,0);
  for(let i=0;i<2;i++)await gradePaper(due,async()=>({events:[final(start,3,2)]}),true);
  const graded=(await huntReport(q,now,ideas)).ideas[0];
  assert.equal(graded.saved.bets,1);assert.equal(graded.entries[0].result,"WIN");
  assert.ok(graded.account>10000&&graded.worse.units<graded.saved.units&&graded.saved.averageClv!>0);
  assert.equal(await ownerEvent(q,{action:"approve_ticket",id:nhl.id,version:1},now,ideas),false);
  assert.equal(await ownerEvent(q,{action:"stop"},now,ideas),true);
  await insert("stopped","b",1);await captureHunt(q,["stopped"],ideas);
  assert.equal((await q("SELECT * FROM pregame_paper")).rows.length,1);
  assert.equal((await q("SELECT * FROM hunt_blocked WHERE reason='Engine stopped'")).rows.length,2);
  assert.equal(await ownerEvent(q,{action:"resume"},now,ideas),true);
  const tickets:Idea[]=ideas.map(i=>({...i,id:"test_"+i.id,lane:"backtest",status:"ticket_ready"}));
  for(const i of tickets){
    const action={action:"approve_ticket",id:i.id,version:1};
    assert.equal(await ownerEvent(q,action,now,tickets),true);
    assert.equal(await ownerEvent(q,action,now,tickets),false);
  }
  assert.equal(await ownerEvent(q,{action:"start_tournament"},now,tickets),true);
  assert.equal(await ownerEvent(q,{action:"start_tournament"},now,tickets),false);
  assert.equal(await ownerEvent(q,{action:"fund",id:tickets[0].id,version:1},now,tickets),false);
  assert.equal((await ledger(q,now,tickets)).bracket?.day,0);
  // Synthetic round results: ten winning grades per entrant per round.
  for(const i of tickets){
    await q(`WITH rounds AS (
      SELECT n,($2::timestamptz + (CASE WHEN n<=10 THEN 2 ELSE 16 END)*interval '1 day') AS at
      FROM generate_series(1,20) n
    ), entrants AS (
      INSERT INTO pregame_paper(id,rule,version,sport,event_id,away,home,start_at,side,price,books,
        entry_captured_at,checkpoint,inputs,created_at)
      SELECT $1||n,$1,1,'nhl',n::text,'Away','Home',at+interval '1 hour','home',100,5,at,'t1',
        '{"hunt":true,"paperStake":20,"riskPct":0.2}',at FROM rounds RETURNING id,start_at
    ) INSERT INTO pregame_paper_grades(id,outcome,units,clv,graded_at)
        SELECT id,'WIN',1,1,start_at+interval '2 hours' FROM entrants`,[i.id,new Date(now)]);
  }
  const finish=now+30*86400000;
  const finalists=await huntReport(q,finish,tickets);
  assert.equal(finalists.bracket?.finalists.length,2);
  assert.ok(finalists.ideas.every(i=>i.canFund&&i.stage==="Finalist"));
  const fund={action:"fund",id:tickets[0].id,version:1};
  assert.equal(await ownerEvent(q,fund,finish,tickets),true);
  assert.equal(await ownerEvent(q,fund,finish,tickets),false);
  assert.deepEqual((await huntReport(q,finish,tickets)).ideas.map(i=>i.stage),["Funded on paper","Finalist"]);
  // A rejection is authoritative even if the seed later claims ticket readiness.
  await q("INSERT INTO hunt_verdicts(idea,passed,reason) VALUES($1,false,'Failed the first split')",
    [nhl.id+":1"]);
  const attempted:Idea={...nhl,lane:"backtest",status:"ticket_ready"};
  const frozen=await huntReport(q,now,[attempted]);
  assert.equal(frozen.ideas[0].stage,"Rejected");
  assert.equal(frozen.ideas[0].canApprove,false);
  const fresh=await huntReport(q,now,[{...nhl,version:2}]);
  assert.equal(fresh.ideas[0].stage,"Collecting");
  assert.equal(fresh.ideas[0].saved.bets,0);
  assert.equal(fresh.ideas[0].account,10000);
  for(const table of ["hunt_blocked","hunt_events","hunt_brackets","hunt_verdicts","hunt_surprises","hunt_night_runs"]){
    for(const stmt of ["UPDATE "+table+" SET "+(table==="hunt_events"?"note=note":table==="hunt_verdicts"?"idea=idea":
      table==="hunt_brackets"?"slots=slots":table==="hunt_blocked"?"reason=reason":"day=day"),"DELETE FROM "+table,"TRUNCATE "+table+" CASCADE"])
      await assert.rejects(q(stmt),/insert-only/);
  }
});
