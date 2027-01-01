import type {Express} from "express";
import type {Server} from "node:http";
import type {Coverage,Feed,Learning} from "../shared/coverage";
import {scan,grade} from "./coverage";
import {observedFeed} from "./brain-board";
import type {MatchupBoard} from "../shared/matchup";
import {optionalReview} from "./team-review";

type Query=(sql:string,args?:any[])=>Promise<{rows:any[]}>;
type Batch=ReturnType<typeof scan>;
const interval=180_000;
const table=`CREATE TABLE IF NOT EXISTS brain_paper (
  id text PRIMARY KEY, fixture text NOT NULL, sport text NOT NULL,
  first_at timestamptz NOT NULL, original jsonb NOT NULL, latest jsonb NOT NULL,
  priced jsonb, priced_at timestamptz, changes jsonb NOT NULL DEFAULT '[]',
  revisions integer NOT NULL DEFAULT 0, result text, units double precision, final jsonb, graded_at timestamptz
)`;

// Freeze the first observation and the first payable observation separately.
// A missing quote may arrive later. Never backfill it onto an earlier decision.
export async function journal(query:Query,batch:Batch,at:string):Promise<Learning[]>{
  await query(table);
  const pending=batch.rows.filter(r=>r.action!=="LOCKED"&&Date.parse(r.start)>Date.parse(at));
  if(pending.length)await query(`
    INSERT INTO brain_paper AS p (id,fixture,sport,first_at,original,latest,priced,priced_at)
    SELECT r->>'id',r->>'fixture',r->>'sport',$1::timestamptz,r,r,
      CASE WHEN r->>'price' IS NOT NULL THEN r END,
      CASE WHEN r->>'price' IS NOT NULL THEN $1::timestamptz END
    FROM jsonb_array_elements($2::jsonb) AS items(r)
    WHERE (r->>'start')::timestamptz > clock_timestamp()
    ON CONFLICT(id) DO UPDATE SET latest=excluded.latest,
      priced=coalesce(p.priced,excluded.priced),priced_at=coalesce(p.priced_at,excluded.priced_at),
      revisions=p.revisions+1,
      changes=(CASE WHEN jsonb_array_length(p.changes)>=48 THEN p.changes-0 ELSE p.changes END)
        || jsonb_build_array(jsonb_build_object('at',excluded.first_at,'row',excluded.latest))
    WHERE p.latest<>excluded.latest AND p.result IS NULL AND excluded.first_at>p.first_at
      AND (p.latest->>'start')::timestamptz > clock_timestamp()
  `,[at,JSON.stringify(pending)]);
  if(batch.finals.size){
    const open=await query(`SELECT id,fixture,priced FROM brain_paper
      WHERE result IS NULL AND priced IS NOT NULL AND fixture=ANY($1::text[])`,[Array.from(batch.finals.keys())]);
    const results=open.rows.flatMap(r=>{
      const score=batch.finals.get(r.fixture);
      const outcome=score&&grade(r.priced,score);
      return outcome?[{id:r.id,score,...outcome}]:[];
    });
    if(results.length)await query(`UPDATE brain_paper p SET result=g.result,units=g.units,
      final=g.score,graded_at=clock_timestamp() FROM jsonb_to_recordset($1::jsonb)
      AS g(id text,result text,units double precision,score jsonb)
      WHERE p.id=g.id AND p.result IS NULL`,[JSON.stringify(results)]);
  }
  return (await query(`SELECT sport,count(*)::int AS saved,
    count(*) FILTER(WHERE coalesce(priced,original)->>'action'='PASS')::int AS passed,
    count(*) FILTER(WHERE result='won')::int AS won,count(*) FILTER(WHERE result='lost')::int AS lost,
    count(*) FILTER(WHERE result='push')::int AS push,coalesce(sum(units),0)::float8 AS units,
    count(*) FILTER(WHERE result='won' AND priced->>'action'='PASS')::int AS pass_won,
    count(*) FILTER(WHERE result='lost' AND priced->>'action'='PASS')::int AS pass_lost,
    count(*) FILTER(WHERE result='push' AND priced->>'action'='PASS')::int AS pass_push,
    coalesce(sum(units) FILTER(WHERE priced->>'action'='PASS'),0)::float8 AS pass_units,
    sum(revisions)::int AS revisions FROM brain_paper GROUP BY sport ORDER BY sport`)).rows;
}

const feeds=[
  ["today","line_movement","line-movement?day=today","games"],
  ["next","line_movement","line-movement?day=next","games"],
  ["week","line_movement","line-movement?day=week","games"],
  ["previous","line_movement","line-movement?day=previous","games"],
  ["live","live_scores","live-scores","sports"],
  ["nfl","all_picks","nfl/pick-of-week","games"],
  ["props","all_picks","nfl/props","props"],
  ["bts","bts","bts-picks","picks"],
  ["open","all_picks","",""]
] as const;

export async function readCoverage(get:(path:string)=>Promise<any>,bets:()=>Promise<any[]>,query?:Query,
  observe:(path:string)=>unknown=observedFeed,lookup?:()=>any[],profiles?:()=>Promise<MatchupBoard>):Promise<Coverage>{
  const flags=await get("feature-flags");
  if(!flags||typeof flags!=="object"||Array.isArray(flags)||flags.error)throw Error("Flags unavailable");
  const data:Record<string,any[]>={};
  const status:Feed[]=await Promise.all(feeds.map(async ([name,flag,path,key]):Promise<Feed>=>{
    if(flags[flag]?.enabled!==true||flags[flag]?.kill_switch)return {name,state:"disabled",count:0};
    try{
      const payload:any=["today","nfl","bts","props"].includes(name)?observe(path):path?await get(path):null;
      let list=path?(key==="games"&&Array.isArray(payload)?payload:payload?.[key]):
        (await bets()).filter(r=>r.status==="open"&&/^(nfl|nba|nhl|mlb)$/i.test(r.sport));
      if(key==="sports"&&list&&typeof list==="object"&&!Array.isArray(list)){
        list=Object.entries(list).flatMap(([sport,items])=>{
          if(!Array.isArray(items))throw Error();
          return items.map(item=>({...item,sport}));
        });
      }
      const emptySlate=name==="bts"&&payload?.error==="No MLB games scheduled"&&list?.length===0;
      if((payload?.error&&!emptySlate)||!Array.isArray(list))throw Error();
      if(name==="props"&&payload?.cachedAt&&Date.now()-Date.parse(payload.cachedAt)>18*60000)throw Error();
      const frozen=name==="nfl"&&(payload?.locked||Date.now()-Date.parse(payload?.fetchedAt)>3600000);
      // The frozen weekly forecast is evidence, not a current book offer.
      const visible=list.filter(r=>r&&!r.privateTracking);
      data[name]=frozen?visible.map(r=>({...r,pickML:null,spread:null,total:null,publicBetPct:null})):visible;
      return {name,state:"ok",count:visible.length};
    }catch{return {name,state:"failed",count:0}}
  }));
  const comparison=profiles&&Object.values(data).some(list=>list.length)?await optionalReview(profiles):undefined;
  const now=Date.now(),at=new Date(now).toISOString();
  const batch=scan(data,now,lookup,comparison);
  const learning=query?await journal(query,batch,at).catch(()=>null):null;
  return {at,rows:batch.rows,unmatched:batch.unmatched,learning,feeds:status,
    partial:status.some(f=>f.state==="failed")||learning===null,stale:false};
}

export function registerCoverage(app:Express,server:Server,bets:()=>Promise<any[]>,query:Query,lookup?:()=>any[],profiles?:()=>Promise<MatchupBoard>){
  let current:Coverage={at:null,partial:true,stale:true,rows:[],unmatched:{},feeds:[],learning:null};
  let busy=false;
  async function tick(){
    if(busy)return;
    busy=true;
    try{
      const address=server.address();
      if(!address||typeof address==="string")return;
      current=await readCoverage(async path=>{
        const response=await fetch("http://127.0.0.1:"+address.port+"/api/"+path,{signal:AbortSignal.timeout(90000)});
        if(!response.ok)throw Error();
        return response.json();
      },bets,process.env.DATABASE_URL?query:undefined,observedFeed,lookup,profiles);
    }catch{
      current={...current,rows:[],learning:null,feeds:[{name:"feature flags",count:0,state:"failed"}],partial:true,stale:true};
    }finally{busy=false}
  }
  server.once("listening",()=>{
    void tick();
    // Revisit the cold-start scan once the publisher has had a chance to read.
    const warm=setTimeout(tick,30_000).unref();
    const timer=setInterval(tick,interval);
    timer.unref();
    server.once("close",()=>{clearTimeout(warm);clearInterval(timer)});
  });
  app.get("/api/brain/coverage",(_req,res)=>{
    res.set("Cache-Control","no-store").json({...current,stale:current.stale||!current.at||
      Date.now()-Date.parse(current.at)>interval*2});
  });
}
