import test from "node:test";
import assert from "node:assert/strict";
import { history, prices, signals, grade, replay, stats, passed } from "./phase-d2-nhl.mjs";

const day=i=>"2025-10-"+String(i).padStart(2,"0");
function game(i,h=1,a=2) {
  const base={gameDate:day(i),gameId:2025020000+i,gamesStarted:1,shotsAgainst:30};
  return [{...base,homeRoad:"H",teamAbbrev:"A",opponentTeamAbbrev:"B",playerId:h,saves:28},
    {...base,homeRoad:"R",teamAbbrev:"B",opponentTeamAbbrev:"A",playerId:a,saves:26}];
}
const past=Array.from({length:10},(_,i)=>game(i+1)).flat();
const row={date:day(12),home:"A",away:"B",home_score:"2",away_score:"3",
  spread_close_home:"1.5",spread_close_price_home:"-190",spread_close_price_away:"165",
  ml_close_home:"122",ml_close_away:"-140",ml_close_suspect:"False"};

test("actual starters, saves and future games cannot select or remove a forecast bet",()=>{
  const a=replay([row],[...past,...game(12)]);
  const late=game(12,3,4).map(r=>({...r,saves:0}));
  const b=replay([row],[...game(13),...late,...past]);
  assert.equal(a.audit.correct,2);
  assert.equal(b.audit.correct,0);
  assert.equal(a.favorites[0].flags[8],true);
  assert.deepEqual(a.favorites,b.favorites);
  const c=replay([{...row,away_score:"5"}],[...past,...late]);
  assert.deepEqual(c.favorites[0].flags,b.favorites[0].flags);
  assert.equal(c.favorites[0].win,false);
});
test("forecast uses last five team starts, prior personal samples and shot-weighted saves",()=>{
  const rows=[...past,...game(11,3),...game(12,3),...game(13,3)];
  const idx=history(rows);
  assert.equal(idx.features("A",day(13)).id,1);
  assert.equal(idx.features("A",day(14)).id,3);
  assert.equal(idx.features("A",day(14)).goalie,null);
  assert.equal(idx.features("A",day(10)).team,null);
  assert.equal(idx.features("A",day(11)).rest,false);
  assert.equal(idx.features("A",day(16)).rest,true);
  const weighted=history(past.map((r,i)=>i===0?{...r,saves:0,shotsAgainst:3}:r));
  assert.equal(weighted.features("A",day(11)).team,252/273);
  assert.equal(weighted.features("A",day(11)).goalie,252/273);
  assert.equal(history([]).features("A",day(11)).rest,null);
});
test("thin samples, unidentifiable rotations and playoff starts are not filled in",()=>{
  const thin=history(past.map(r=>({...r,shotsAgainst:9,saves:8})));
  assert.equal(thin.features("A",day(12)).team,null);
  assert.equal(thin.features("A",day(12)).goalie,null);
  const mixed=history([...past,...game(11,3),...game(12,4),...game(13,5)]);
  assert.equal(mixed.features("A",day(14)).id,null);
  assert.equal(history(game(1).map(r=>({...r,gameId:2025030001}))).games.size,0);
  assert.throws(()=>history([...past,...game(1)]));
});
test("puck and moneyline favorites differ; +1.5 covers a one-goal loss but not two",()=>{
  const m=prices(row);
  assert.equal(m.side,"home");
  assert.equal(m.ml,"away");
  assert.equal(grade(row,m,"home").win,true);
  assert.equal(grade(row,m,"away").win,false);
  assert.equal(grade({...row,home_score:"1"},m,"home").win,false);
  const flipped=prices({...row,spread_close_home:"-1.5",spread_close_price_home:"165",spread_close_price_away:"-190"});
  assert.equal(flipped.plus,"away");
  assert.equal(grade(row,flipped,"away").win,true);
});
test("exclude duplicate games, ties, unmatched teams, missing prices and alternate lines",()=>{
  for (const lines of [[row,row],[{...row,home_score:"3"}],[{...row,home:"C"}],
    [{...row,spread_close_price_home:""}],[{...row,spread_close_home:"2.5"}],
    [{...row,spread_close_price_away:"-190"}]])
    assert.equal(replay(lines,game(12)).all.length,0);
  assert.equal(prices({...row,spread_close_price_home:"-110",spread_close_price_away:"-110"}).side,null);
});
test("rest and price limit are mandatory; unavailable is distinct from a failed comparison",()=>{
  const ours={rest:true,goalie:.910,team:.910},other={rest:false,goalie:.900,team:.900};
  assert.deepEqual(signals(ours,other,.70),Array(9).fill(true));
  assert.equal(signals(ours,other,.701)[8],null);
  assert.equal(signals({...ours,rest:false},other,.67)[8],null);
  assert.equal(signals(ours,{...other,goalie:null},.67)[6],null);
  assert.equal(signals(ours,{...other,goalie:.930},.67)[6],false);
});
test("one profitable period or many plays on one date cannot pass",()=>{
  const make=(n,sameDay=false)=>stats(Array.from({length:n},(_,i)=>grade(
    {...row,date:sameDay?"one":String(i)},prices(row),"home")));
  const good=make(250);
  assert.ok(passed([good,good,good]));
  assert.equal(passed([make(99),good,good]),false);
  assert.equal(passed([good,good,make(250,true)]),false);
  assert.equal(passed([good,stats([]),good]),false);
  assert.ok(good.stress<good.units);
});
