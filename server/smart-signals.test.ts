import {test} from "node:test";
import assert from "node:assert/strict";
import {snapshot} from "./smart-history";
import {timeline,confirmation} from "./smart-signals";
import {iso,minute} from "./ml-pricing";
const t=Date.now();
function frame(n:number,h=60,moved=false){
  return snapshot({sport:"NBA",id:"g",homeTeam:"H",awayTeam:"A",status:"pre",gameTime:iso(t+55*minute),
    moneyline:{awayPublic:35,homePublic:65,awayMoney:h,homeMoney:100-h},
    sourceCheck:{books:["DraftKings","FanDuel","BetMGM"].map(book=>({book,
      awaySpread:moved?-4:-3.5,total:moved?223:222,mlAway:moved?-160:-125,mlHome:moved?140:112}))}
  },t+n*minute)!;
}
test("three matched books, correct spread and total direction, reverse moneyline",()=>{
  const s=timeline([frame(0),frame(3,70,true)],[])[1].signals;
  assert.ok(s[0].reverse&&s[0].lateIncrease);
  assert.deepEqual(s.map(x=>x.steamProxy),[true,false,true,false,true,false]);
});
test("unknown timing or duplicate books cannot trigger steam",()=>{
  assert.equal(timeline([frame(0),frame(6,70,true)],[])[1].signals[0].steamProxy,null);
  const b=frame(3,70,true);b.books.push(b.books[0]);
  assert.equal(timeline([frame(0),b],[])[1].signals[0].steamProxy,null);
});
test("repeat values alone do not confirm persistent pressure; detect reversal",()=>{
  const s=timeline([frame(0),frame(4),frame(8),frame(12),frame(15,61),frame(18,20)],[]);
  assert.equal(s[3].signals[0].persistent,false);
  assert.ok(s[4].signals[0].persistent&&s[5].signals[0].reversal);
});
test("moneyline cross-check rejects future, overlapping, conflicting and stale samples",()=>{
  const f=frame(0);
  const point={at:f.at,awayMoney:65,awayTickets:40};
  const row={fixture:["nba","a","h",f.start,"ml"].join("|"),observed:f.at,stored:f.at,
    data:{prop:{point},play:{point:{...point}}},upstream:["FanDuel"]};
  assert.equal(confirmation(f,0,[row]).status,"split confirmed");
  assert.equal(confirmation(f,0,[{...row,stored:iso(t+1)}]).status,"insufficient sources");
  assert.equal(confirmation(f,0,[{...row,upstream:["DraftKings"]}]).status,"independence unknown");
  row.data.play.point.awayMoney=25;
  assert.equal(confirmation(f,0,[row]).status,"conflicting");
  row.data.play.point.at=iso(t-31*minute);
  assert.equal(confirmation(f,0,[row]).status,"insufficient sources");
});
