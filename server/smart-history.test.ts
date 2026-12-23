import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { snapshot,save,history,smartDDL,registerSmartHistory } from "./smart-history";
import { requireOwner } from "./middleware";
const now=Date.now();
const game={id:"lm-nhl-2",sport:"NHL",gameTime:new Date(now+300000).toISOString(),
  homeTeam:"H",awayTeam:"A",status:"scheduled",moneyline:{awayMoney:64,awayPublic:39},
  spread:{current:1.5},total:{current:6,overPublic:25},sourceCheck:{books:[
    {book:"FanDuel",awaySpread:1.5,awaySpreadOdds:-155,mlHome:-140}]}};
test("four sports, missing data, checkpoint and immutable source values",()=>{
  for(const sport of ["NHL","MLB","NFL","NBA"]){
    const g=structuredClone({...game,sport});
    const f=snapshot(g,now)!;
    g.moneyline.awayPublic=99;
    assert.equal(f.ml.sides[0].gap,25);
    assert.equal(f.total.sides[0].gap,null);
    assert.equal(f.books[0].spread[0],-155);
    assert.deepEqual(f.checkpoints,[5]);
    assert.equal(f.providerUpdated,null);
  }
});
test("no started, final or late row and no unguarded route",()=>{
  assert.equal(snapshot(game,now+300000),null);
  for(const status of ["in_progress","final","postponed"])assert.equal(snapshot({...game,status},now),null);
  let registered=false;
  registerSmartHistory({get:(path:string,guard:unknown)=>{
    if(path==="/api/health/smart-money")return;
    assert.equal(guard,requireOwner);registered=true;}} as any,
    async()=>({rows:[]}));
  assert.ok(registered);
});
test("postgres: insert once, reject delayed writes, link original without changing it",
 {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  const c=await pool.connect();
  const q=(s:string,a:any[])=>c.query(s,a);
  try{
    await c.query("BEGIN");
    await c.query(smartDDL.replace("CREATE TABLE","CREATE TEMP TABLE"));
    await c.query("CREATE TEMP TABLE best_bet_originals(game_day date,evidence jsonb)");
    const f=snapshot(game,now)!;
    await save(q,[f]);
    await save(q,[{...f,sample:999},{...f,at:new Date(now-60000).toISOString(),start:new Date(now-1000).toISOString()}]);
    await q("INSERT INTO best_bet_originals VALUES($1,$2)",[f.day,{event:f.game,id:"original",sport:f.sport,
      gameTime:f.start,capturedAt:f.at,priceAmerican:-120}]);
    const rows=await history(q,f.day);
    assert.equal(rows.length,1);
    assert.equal(rows[0].frames.length,1);
    assert.equal(rows[0].frames[0].sample,null);
    assert.equal(rows[0].picks[0].id,"original");
    let check:any;
    registerSmartHistory({get:(path:string,fn:any)=>{if(path==="/api/health/smart-money")check=fn;}} as any,q);
    let seen:any;
    await check({}, {set:()=>{},json:(x:any)=>{seen=x;}});
    assert.deepEqual(Object.keys(seen).sort(),["first","games","latest","minutes","snapshots"]);
    assert.equal(seen.snapshots,f.day===new Date().toLocaleDateString("en-CA",{timeZone:"America/Chicago"})?1:0);
  }finally{await c.query("ROLLBACK");c.release();await pool.end();}
});
