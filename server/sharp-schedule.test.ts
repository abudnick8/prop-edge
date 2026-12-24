import test from "node:test";
import assert from "node:assert/strict";
import { sharpSchedule } from "../shared/sharp-schedule";
import { lineDay } from "../shared/line-day";

const now = Date.parse("2026-12-24T05:56:00Z");
const day = lineDay(now);
const game = {id:"1", sport:"NBA", homeTeam:"LA Lakers", awayTeam:"Denver Nuggets",
  gameTime:"2026-12-24T05:58:00Z", status:"scheduled"};
const quote = {...game, startTime:game.gameTime};

test("11:56 PM Central: 14 finals and a live game remain without open markets", () => {
  const games = Array.from({length:15}, (_,i) => ({...game, id:String(i), awayTeam:"Away "+i,
    status:i===14?"in_progress":"final",finalScore:i===14?null:{away:100,home:101}}));
  for (const feed of [[], [{...quote, sport:"NFL",startTime:"2026-12-25T01:15:00Z"}], [{...quote,awayTeam:"Away 14"}]]) {
    const rows = sharpSchedule(games,feed,day,now);
    assert.deepEqual(rows.map(r=>r.game.id),games.map(g=>g.id));
    assert.ok(rows.every(r=>!r.market));
    assert.equal(rows[0].label,"Final · 100–101");
    assert.equal(rows[14].label,"Started");
  }
});

test("a quote cannot cross midnight Central or survive kickoff", () => {
  for (const sport of ["NFL","NBA","MLB","NHL"]) {
    const scheduled = {...game,sport};
    const m = {...quote,sport};
    assert.equal(sharpSchedule([scheduled],[m],day,now)[0].market,m);
    assert.equal(sharpSchedule([scheduled],[{...m,startTime:"2026-12-24T06:01:00Z"}],day,now)[0].market,undefined);
    assert.equal(sharpSchedule([scheduled],[m],day,Date.parse(game.gameTime))[0].market,undefined);
    assert.equal(sharpSchedule([scheduled],[],day,now).length,1);
  }
});

test("doubleheaders retain both IDs and only the matching game gets the quote", () => {
  const second = {...game,sport:"MLB"};
  const first = {...second,id:"2",gameTime:"2026-12-24T02:58:00Z"};
  const m = {...quote,sport:"MLB"};
  const rows = sharpSchedule([first,second],[m],day,now-6*3600000);
  assert.deepEqual(rows.map(r=>r.market),[undefined,m]);
  assert.equal(sharpSchedule([second],[m,m],day,now)[0].market,undefined);
});
