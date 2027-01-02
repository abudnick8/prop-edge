import test from "node:test";
import assert from "node:assert/strict";
import { draw, tournament } from "./hunt-bracket";

const keys = Array.from({ length: 8 }, (_, i) => "H" + (i + 1) + ":1");
const [a,b] = keys;
const date = (n: number) => "2027-03-" + String(n).padStart(2, "0");
function series(key: string, values: number[] = Array(10).fill(1), day = date(1)) {
  return values.map(units => ({ key, day, gradedDay: day, units, worseUnits: units - 0.01 }));
}
const first = (bets: ReturnType<typeof series>, breaches: { key:string; day:string }[] = []) =>
  tournament(keys, date(1), date(15), bets, breaches).matches[0];

test("draw preserves frozen keys, balances halves, and rejects invalid counts and duplicates", () => {
  for (let n = 2; n <= 8; n++) {
    const input = keys.slice(0,n), slots = draw(input, () => 0.25);
    assert.equal(slots.length, 8);
    assert.deepEqual(slots.filter(Boolean).sort(), keys.slice(0,n));
    assert.deepEqual(input, keys.slice(0,n));
    assert.equal(slots.slice(0,4).filter(Boolean).length, Math.ceil(n/2));
    assert.equal(slots.slice(4).filter(Boolean).length, Math.floor(n/2));
  }
  for (const xs of [[],[a],[a,a],[...keys,"H9:1"]]) assert.throws(() => draw(xs, Math.random));
});

test("only closed rounds advance, and risk or nonpositive worse-price return disqualifies", () => {
  const bets = [...series(a), ...series(b,Array(10).fill(0.5))];
  assert.equal(tournament(keys,date(1),date(14),bets,[]).matches[0].winner,null);
  assert.equal(first(bets).winner,a);
  assert.equal(first(bets,[{ key:a, day:date(14) }]).winner,b);
  assert.equal(first(bets,[{ key:a, day:date(15) }]).winner,a);
  assert.equal(first(bets.map(x => x.key === a ? {...x,worseUnits:0} : x)).winner,b);
});

test("score is net less peak-to-trough drawdown; ties prefer the smaller drawdown", () => {
  const x = series(a,[1,1,-1,-1,1,1,1,1,1,1]);
  const y = series(b,Array(10).fill(0.4));
  const m = first([...x,...y]);
  assert.equal(m.leftScore,4);
  assert.equal(m.rightScore,4);
  assert.equal(m.winner,b);
  assert.equal(first([...series(a),...series(b)]).winner,null);
});

test("two negative scores eliminate both even with profitable worse-price results", () => {
  const values = [-1,-1,-1,-1,1,1,1,1,1,1];
  const m = first([...series(a,values),...series(b,values.map(v => v/2))]);
  assert.equal(m.leftScore,-2);
  assert.equal(m.rightScore,-1);
  assert.equal(m.winner,null);
});

test("a bye still needs ten in-round grades; late settlements never leak into either round", () => {
  const slots = draw([a,b],() => 0.9);
  const q = series(a);
  const bets = [...q,...series(b).slice(1),...series(a,Array(10).fill(5),date(14)).map(x => ({...x,gradedDay:date(15)}))];
  const result = tournament(slots,date(1),date(29),bets,[]);
  assert.deepEqual(result.matches.slice(0,4).map(x => x.winner),[a,null,null,null]);
  assert.equal(result.matches[0].leftScore,10);
  assert.equal(result.matches[4].leftScore,0);
  assert.deepEqual(result.finalists,[]);
});

test("two finalists at most, no future grades, resets each round across DST, stops after day 28", () => {
  const bets = keys.flatMap((key,i) => [1,15,29].flatMap(d => series(key,Array(10).fill(8-i),date(d))));
  const run = (n:number) => tournament(keys,date(1),date(n),bets,[]);
  assert.equal(run(15).matches[4].leftScore,80);
  assert.deepEqual(run(28).finalists,[]);
  assert.deepEqual(run(29).finalists,[keys[0],keys[4]]);
  assert.equal(run(29).matches.length,6);
  assert.deepEqual(run(31),run(29));
  const future = series(a).map(x => ({...x,gradedDay:date(7)}));
  assert.equal(tournament(keys,date(1),date(6),future,[]).matches[0].leftScore,0);
});
