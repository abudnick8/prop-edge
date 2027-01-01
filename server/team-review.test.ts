import test from "node:test";
import assert from "node:assert/strict";
import {unavailableMatchup} from "../shared/matchup";
import {optionalReview,savedBaseballSlate} from "./team-review";
import {battingOps,teamBatting,fixtureMoneylines,scoringContribution,verifiedPosition,positionalContribution,opposingStaff} from "./team-review";

test("baseball uses OBP plus SLG and a stronger opposing staff lowers run expectancy",()=>{
  assert.equal(battingOps({avg:".280",obp:".310",slg:".440"}),.75);
  assert.equal(battingOps({avg:".280",slg:".440"}),null);
  assert.equal(battingOps({obp:"",slg:".440"}),null);
  const row=(name:string,displayValue:string)=>({name,displayValue});
  assert.equal(teamBatting([row("OPS",".999"),row("onBasePct",".310"),row("slugAvg",".440")]).ops,"0.750");
  assert.equal(teamBatting([row("OPS",".999")]).ops,"—");
  assert.ok(opposingStaff(3,4.5)<0&&opposingStaff(6,4.5)>0);
});
test("book prices are tied to the same MLB fixture and fail closed for ambiguous games",()=>{
  const teams={home:{team:{name:"Home"}},away:{team:{name:"Away"}}};
  const first={teams,gamePk:123,gameDate:"2027-07-01T18:00:00Z"};
  const second={teams,gamePk:124,gameDate:"2027-07-01T22:00:00Z"};
  const line=(commence_time:string,price:number)=>({commence_time,home_team:"Home",away_team:"Away",
    bookmakers:[{markets:[{key:"h2h",outcomes:[{name:"Home",price},{name:"Away",price:140}]}]}]});
  const slate=[first,second],a=line(first.gameDate,-145),b=line(second.gameDate,-160);
  assert.equal(fixtureMoneylines(first,slate,[b,a])?.home.ml,-145);
  assert.equal(fixtureMoneylines(second,slate,[a,b])?.home.ml,-160);
  for(const offers of [[b],[a,a],[{...a,gamePk:124}],[line("2027-07-02T18:00:00Z",-155)]])
    assert.equal(fixtureMoneylines(first,slate,offers),null);
  assert.equal(fixtureMoneylines(first,[first,{...second,gameDate:first.gameDate}],[a]),null);
});
test("missing, previous season, stale and incomplete position ranks do not score",()=>{
  const now=Date.parse("2027-01-01T18:00Z");
  const rank={rank:4,ydsPg:20,observedGames:10,games:10};
  const dvp:any={computedAt:new Date(now).toISOString(),season:2026,teams:{DEN:{QB:rank}}};
  assert.equal(verifiedPosition(dvp,"DEN","QB",now),null);
  for(let i=1;i<=32;i++)if(i!==4)dvp.teams["T"+i]={QB:{...rank,rank:i}};
  assert.equal(verifiedPosition(dvp,"DEN","QB",now),rank);
  dvp.teams.T1.QB.observedGames=5;
  assert.equal(verifiedPosition(dvp,"DEN","QB",now),null);
  dvp.teams.T1.QB.observedGames=10;
  assert.equal(verifiedPosition(dvp,"DEN","RB",now),null);
  assert.equal(verifiedPosition(dvp,"DEN","QB",now+10800000),null);
  assert.equal(verifiedPosition({...dvp,season:2025},"DEN","QB",now),null);
  rank.observedGames=8;
  assert.equal(verifiedPosition(dvp,"DEN","QB",now),null);
  const good={QB:1,WR:1,RB:1},bad={QB:32,WR:32,RB:32};
  assert.equal(positionalContribution(null,bad),0);
  assert.equal(positionalContribution(good,good),0);
  assert.equal(positionalContribution(good,bad),10);
  assert.equal(positionalContribution(bad,good),-9);
});
test("optional review deadlines limit hung reads and handle synchronous errors",async()=>{
  assert.equal(await optionalReview(()=>new Promise(()=>{}),10),undefined);
  assert.equal(await optionalReview(()=>{throw Error("down")}),undefined);
  assert.equal(await optionalReview(async()=>42),42);
});
test("both locked baseball formats retain projections, sample and fetch time",()=>{
  for(const key of ["primary","pick1"]){
    const input={gamesAnalyzed:12,fetchedAt:"2027-05-10T16:00:00Z",[key]:{predictedScore:{pick:4,opp:3}}};
    const saved=savedBaseballSlate(input,[key]);
    assert.deepEqual(saved,{...input,[key]:{predictedScore:{pick:4,opp:3},result:"pending"}});
    assert.notEqual(saved[key],input[key]);
  }
});
test("two-sided scoring replaces the old term inside the original caps",()=>{
  for(const sport of ["MLB","NFL"] as const){
    const m=unavailableMatchup(sport,"A","B","missing");
    assert.equal(scoringContribution(m,"home"),0);
    m.status="ok";m.projected={margin:12,home:20,away:8,total:28};
    assert.equal(scoringContribution(m,"home"),sport==="NFL"?10:8);
    assert.equal(scoringContribution(m,"away"),sport==="NFL"?-8:-6);
  }
});
