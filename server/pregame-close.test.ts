import {test} from "node:test";
import assert from "node:assert/strict";
import {captureCloses,settleFrozen} from "./pregame-close";

const now = Date.parse("2026-10-10T20:00:00Z");
function game() {
  const market = (side:string) => ({side,value:215.5,odds:-108,is_live:false,is_alt_market:false,
    line_status:"normal",bet_info:{tickets:{percent:side==="over"?57:43},money:{percent:side==="over"?65:35}}});
  return {id:1234,away_team_id:101,home_team_id:202,start_time:new Date(now+7*60_000).toISOString(),
    status:"scheduled",markets:{"15":{event:{total:[market("over"),market("under")]}}}};
}
async function observations(g:any,at=now,sport="nba") {
  const writes:any[][]=[];
  await captureCloses(async (_sql,args) => {writes.push(args);return {rows:[]};},sport,[g],at);
  return writes;
}
test("all four sports capture the actual paired odds and both splits only in the window", async () => {
  for (const sport of ["nfl","nba","nhl","mlb"]) {
    const [args] = await observations(game(),now,sport);
    assert.deepEqual(JSON.parse(args[6]),{tot:[215.5,215.5,-108,-108,57,43,null,65,35]});
  }
  for (const at of [now-4*60_000, now+3*60_000, now+7*60_000]) assert.deepEqual(await observations(game(),at),[]);
});
test("reject non-pregame, ambiguous, missing or inconsistent markets", async () => {
  for (const mutate of [
    (g:any) => {g.status="complete";}, (g:any) => {g.status="in_progress";},
    (g:any) => {g.boxscore={total_home_points:2};}, (g:any)=>{g.start_time="invalid";},
    (g:any) => {g.markets["68"]=g.markets["15"];delete g.markets["15"];},
    ...["odds","is_live","line_status"].map(k=>(g:any)=>{delete g.markets["15"].event.total[0][k];}),
    (g:any)=>{g.markets["15"].event.total[1].value=216.5;},
    (g:any)=>{g.markets["15"].event.total[0].is_alt_market=true;},
    (g:any)=>{g.markets["15"].event.total[0].line_status="suspended";},
    (g:any)=>{g.markets["15"].event.total[0].is_live=true;},
    (g:any)=>{g.markets["15"].event.total.push(g.markets["15"].event.total[0]);},
    (g:any)=>{g.markets["15"].event.total.forEach((v:any)=>v.bet_info.tickets.percent=0);},
  ]) {
    const g=game(); mutate(g); assert.deepEqual(await observations(g),[]);
  }
});
test("spread and moneyline stay distinct; a missing market never inherits another market's price",async()=>{
  const g=game(), e:any=g.markets["15"].event;
  const pair=e.total.map((v:any,i:number)=>({...v,side:i?"home":"away",value:i?2.5:-2.5,odds:i?-103:-117}));
  e.spread=pair;
  e.moneyline=pair.map((v:any,i:number)=>({...v,value:null,odds:i?123:-142,bet_info:{tickets:v.bet_info.tickets}}));
  const [args]=await observations(g);
  const m=JSON.parse(args[6]);
  assert.deepEqual(m.sp,[-2.5,2.5,-117,-103,57,43,null,65,35]);
  assert.deepEqual(m.ml,[0,0,-142,123,57,43,null,null,null]);
  e.spread[0].odds=null;
  assert.equal(JSON.parse((await observations(g))[0][6]).sp,undefined);
});
test("settlement reads final scores only, never final odds, and requires exact fixture identity", async () => {
  const g=game(), [args]=await observations(g);
  const stored={event_id:g.id,start_at:g.start_time,away_id:101,home_id:202,markets:JSON.parse(args[6]),
    captured_at:new Date(now),observed_at:new Date(now)};
  const final={...g,status:"complete",boxscore:{total_away_points:110,total_home_points:109},
    get markets(){ throw new Error("never access final-market data"); }};
  const read=async()=>({rows:[stored]});
  const settle=(row:any)=>settleFrozen(read,"nba",[row],2026,"20261010");
  const [grade]=await settle(final);
  assert.equal(grade.tot[0],215.5);
  assert.equal(grade.hp,109);
  for (const patch of [{id:987},{away_team_id:202,home_team_id:101},{status:"postponed"},
    {start_time:new Date(now+9*60_000).toISOString()},{boxscore:{total_away_points:null,total_home_points:109}}]) {
    assert.deepEqual(await settle(Object.assign(Object.create(final),patch)),[]);
  }
  assert.deepEqual(await settleFrozen(async()=>({rows:[]}),"nba",[final],2026,"20261010"),[]);
});
