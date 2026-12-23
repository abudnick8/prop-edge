import {test} from "node:test";
import assert from "node:assert/strict";
import {snapshot,history,smartDDL,save} from "./smart-history";
import {Pool} from "pg";
import {comparePrice,priceHistory} from "./smart-pricing";
import {iso,minute} from "./ml-pricing";
import {originalPick} from "./pick-evidence";
import {reading} from "./phase-c";

const now=Date.now(),gameTime=iso(now+10*minute);
const g={id:"game",sport:"MLB",awayTeam:"A",homeTeam:"H",status:"pre",gameTime,
  spread:{current:1.5},total:{current:7.5},sourceCheck:{books:["DraftKings","FanDuel","Caesars"].map(book=>
    ({book,mlAway:-200,mlHome:175,awaySpread:1.5,awaySpreadOdds:-200,homeSpreadOdds:175,
      total:7.5,overOdds:175,underOdds:-200}))}};
const f=snapshot(g,now)!;
const o={id:"bp_1",event:g.id,sport:g.sport,gameTime,matchup:"A @ H",athlete:null,
  side:"away",market:"ml",line:null,capturedAt:iso(now-1000)};
function row(ask=57,fee=1,target:any=o){
  return {pick_id:target.id,received:iso(now),reading:{target,source:"Robinhood · owner reported",
    ask,fee,bid:40,cost:ask+fee,contract:"MLB01",outcome:"Yes"}};
}
test("actual Phase C quote, fee deducted from whole-cent maximum, no sportsbook fallback",()=>{
  const original=originalPick({sport:"MLB",source:"Test",odds:"-200",pick:"A ML",matchup:"A @ H",gameTime,
    grade:{kind:"team",market:"ml",gameId:g.id,side:"away"}} as any,{lm:[g]},now)!;
  const r=reading(original,original,{...row(57,1.25,original).reading,venue:"Kalshi",confirmed:true},now)!;
  const check=comparePrice(original as any,f,{pick_id:original.id,received:iso(now),reading:r},now);
  assert.equal(check.action,"PAPER ONLY");
  assert.ok("maxAsk" in check&&check.maxAsk===58&&check.cost===58.25);
  assert.equal(comparePrice(o,f,undefined,now).action,"WATCH ONLY");
});
test("stale, mismatched, outlier, closed and insufficient value cases",()=>{
  assert.equal(comparePrice(o,f,row(),now+5*minute).action,"WATCH ONLY");
  assert.equal(comparePrice(o,f,row(),Date.parse(gameTime)).action,"PASS");
  assert.equal(comparePrice(o,f,row(57,1,{...o,event:"other"}),now).action,"PASS");
  for(const ask of [45,60,71])assert.equal(comparePrice(o,f,row(ask),now).action,"PASS");
  const conflict=structuredClone(f);conflict.books[0].ml=[175,-200];
  assert.equal(comparePrice(o,conflict,row(),now).action,"PASS");
});
test("line and side must match three two-way books, no push assumptions",()=>{
  for(const target of [{...o,market:"spread",line:1.5},{...o,market:"total",side:"under",line:7.5}]){
    const r=row(57,1,target);
    assert.equal(comparePrice(target,f,r,now).action,"PAPER ONLY");
    const other=structuredClone(f);other.books[0].totalLine=8;other.books[0].awayLine=-1.5;
    assert.equal(comparePrice(target,other,r,now).action,"WATCH ONLY");
    const integer={...target,line:2};
    assert.equal(comparePrice(integer,f,row(57,1,integer),now).action,"PASS");
  }
});
test("receipt replay excludes later writes, current uses newest quote even if worse",()=>{
  const next={...row(61),received:iso(now+2000)};
  const h=priceHistory(o,[f],new Map([[f,now+1000]]),[next,row()],now+3000);
  assert.equal(h.entries[1].decision.action,"WATCH ONLY");
  assert.equal(h.current.action,"PASS");
  assert.equal(h.entries[0].decision.action,"PASS");
});
test("postgres: owner history joins saved quote and independent audit without future evidence",
  {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  const c=await pool.connect();
  const q=(s:string,a:any[])=>c.query(s,a);
  try{
    await c.query("BEGIN");
    await c.query(smartDDL.replace("CREATE TABLE","CREATE TEMP TABLE"));
    await c.query(`CREATE TEMP TABLE best_bet_originals(game_day date,evidence jsonb);
      CREATE TEMP TABLE best_bet_rh_quotes(seq serial,pick_id text,received timestamptz,reading jsonb);
      CREATE TEMP TABLE ml_split_audits(id text,version text,fixture text,stored timestamptz,observed timestamptz,evidence jsonb);
      CREATE TEMP TABLE ml_trial_events(id text,fixture text,kind text,evidence jsonb)`);
    await save(q,[f]);
    await q("INSERT INTO best_bet_originals VALUES($1,$2)",[f.day,o]);
    await q("INSERT INTO best_bet_rh_quotes(pick_id,received,reading) VALUES($1,clock_timestamp(),$2)",[o.id,row().reading]);
    const fixture="mlb|a|h|"+f.start+"|ml";
    const point={at:f.at,awayTickets:35,awayMoney:60};
    await q("INSERT INTO ml_trial_events VALUES('play',$1,'split',$2)",[fixture,{data:{books:["Circa"]}}]);
    await q("INSERT INTO ml_split_audits VALUES('audit','split-audit-v1',$1,$2,$2,$3)",[fixture,f.at,
      {prop:{point},play:{point:{...point,id:"play"}}}]);
    const [out]=await history(q,f.day);
    assert.equal(out.pricing[0].entries[0].decision.action,"PAPER ONLY");
    assert.equal(out.timeline[0].signals[0].confirmation?.status,"split confirmed");
  }finally{await c.query("ROLLBACK");c.release();await pool.end();}
});
