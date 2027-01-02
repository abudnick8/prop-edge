import type {Express} from "express";
import {randomInt} from "node:crypto";
import {z} from "zod";
import {db,huntTransaction} from "./db";
import {requireOwner} from "./middleware";
import {etDay} from "./odds-snapshots";
import {espnScoreboard} from "./final-settlement";
import {gradePaper,key,playedYesterday,paperId} from "./pregame-paper";
import type {Query} from "./price-tape";
import {draw} from "../shared/hunt-bracket";
import {evaluate,type Reading} from "../shared/hunt-rules";
import {riskBlock} from "../shared/risk-wall";
import {hardStop,huntDDL,huntReport,ideaKey,ledger,seed} from "./hunt-ledger";
import {runNight} from "./hunt-night";

// No replay on boot. Only keys successfully saved by this tick are candidates.
async function readings(q:Query,plans:string[]):Promise<Reading[]>{
  const cols="sport,event_id,home_team,away_team,commence_time,captured_at,bookmakers";
  const {rows}=await q(`WITH candidates AS (
    SELECT ${cols},checkpoint FROM price_tape WHERE plan_key=ANY($1::text[])
    UNION ALL SELECT ${cols},'close' FROM odds_api_snapshots WHERE plan_key=ANY($1::text[]) AND is_close
  ) SELECT * FROM candidates c WHERE c.commence_time>clock_timestamp()
    AND c.captured_at<=clock_timestamp() AND c.captured_at>=clock_timestamp()-interval '10 minutes'
    AND NOT EXISTS(SELECT 1 FROM price_tape t WHERE t.sport=c.sport AND t.event_id=c.event_id AND t.captured_at>c.captured_at)
    AND NOT EXISTS(SELECT 1 FROM odds_api_snapshots s WHERE s.sport=c.sport AND s.event_id=c.event_id AND s.captured_at>c.captured_at)
    ORDER BY c.captured_at,c.sport,c.event_id`,[plans]);
  return rows;
}
async function yesterday(r:Reading,read:typeof espnScoreboard){
  if(!["nba","nhl"].includes(r.sport))return;
  const prior=new Date(Date.parse(etDay(+r.commence_time))-86400000).toISOString().slice(0,10);
  const events=(await read(r.sport.toUpperCase(),prior))?.events;
  if(!Array.isArray(events)||events.some(e=>Date.parse(e.date)>=+r.captured_at))return;
  const played=playedYesterday(events,prior);
  if(played)return {home:played.has(key(r.home_team)),away:played.has(key(r.away_team))};
}
export async function captureHunt(q:Query,plans:string[],ideas=seed.ideas,read=espnScoreboard){
  if(!plans.length||!ideas.length)return;
  const candidates=(await readings(q,plans)).filter(r=>ideas.some(i=>i.sport===r.sport&&i.entry===r.checkpoint));
  if(!candidates.length)return;
  const {states,open,stopped}=await ledger(q,Date.now(),ideas,true);
  for(const r of candidates){
    const active=states.filter(x=>x.running&&x.idea.sport===r.sport&&x.idea.entry===r.checkpoint);
    if(!active.length)continue;
    const history=(await q(`SELECT * FROM price_tape WHERE sport=$1 AND event_id=$2 AND captured_at<$3`,
      [r.sport,r.event_id,r.captured_at])).rows;
    const needRest=active.some(({idea:i})=>[...i.when,...i.pause,...i.premortem.warnings]
      .some(c=>"feature" in c&&c.feature.endsWith("PlayedYesterday")));
    const rest=needRest?await yesterday(r,read):undefined;
    for(const {idea,state,key:k} of active){
      const pick=evaluate(idea,r,history,rest);
      if(!pick)continue;
      const id=paperId(idea.id,r.sport,r.event_id,idea.version);
      if((await q("SELECT id FROM pregame_paper WHERE id=$1 UNION ALL SELECT id FROM hunt_blocked WHERE id=$1",[id])).rows.length)continue;
      const game=r.sport+":"+r.event_id;
      const wall=riskBlock(state,open.filter(o=>o.key===k),open.filter(o=>o.game===game),stopped);
      const reason=wall||pick.warnings.join("; ");
      if(reason){
        await q(`INSERT INTO hunt_blocked(id,idea,event_id,reason,breach) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
          [id,k,r.event_id,reason,!!wall&&!stopped]);
        continue;
      }
      const inputs={hunt:true,features:pick.features,entryPct:pick.line==null?pick.features.pickPct:null,
        warnings:pick.warnings,paperStake:state.stake,riskPct:state.riskPct,accountBefore:state.account,
        tier:"Tracking",stake:0,stage:idea.status==="forward_study"?"Premortem":"Ticket"};
      const saved=await q(`INSERT INTO pregame_paper
        (id,rule,version,sport,event_id,away,home,start_at,side,line,price,books,entry_captured_at,checkpoint,inputs)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9,$10,$11,$12,$13,$14,$15::jsonb
        WHERE $8::timestamptz>clock_timestamp() ON CONFLICT DO NOTHING RETURNING id`,
        [id,idea.id,idea.version,r.sport,r.event_id,r.away_team,r.home_team,r.commence_time,pick.side,pick.line,
          pick.price,pick.books,r.captured_at,r.checkpoint,JSON.stringify(inputs)]);
      if(saved.rows.length)open.push({key:k,game,stake:state.stake,riskPct:state.riskPct});
    }
  }
}

const request=z.object({action:z.enum(["approve_ticket","start_tournament","fund","raise_risk","stop","resume"]),
  riskPct:z.union([z.literal(0.4),z.literal(0.5)]).optional(),
  id:z.string().max(64).optional(),version:z.number().int().positive().optional(),note:z.string().trim().max(500).default("")}).strict();
export async function ownerEvent(q:Query,input:unknown,now=Date.now(),ideas=seed.ideas){
  const body=request.safeParse(input);
  if(!body.success||hardStop())return false;
  const {action,note,id,version,riskPct}=body.data;
  const {waiting,states,canStart,stopped}=await ledger(q,now,ideas,true);
  const idea=states.find(s=>s.idea.id===id&&s.idea.version===version);
  const targeted=action==="approve_ticket"||action==="fund"||action==="raise_risk";
  if(!targeted&&(id!=null||version!=null)||action!=="raise_risk"&&riskPct!=null)return false;
  const allowed={stop:!stopped,resume:stopped,start_tournament:canStart,approve_ticket:idea?.view.canApprove,
    fund:idea?.view.canFund,raise_risk:idea?.view.canRaise&&riskPct===idea.view.nextRiskPct};
  if(!allowed[action])return false;
  const {rows}=await q(`INSERT INTO hunt_events(action,idea,note,risk_pct,graded_count)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
    [action,idea?ideaKey(idea.idea):null,note,riskPct??null,riskPct?idea?.view.saved.bets:null]);
  if(!rows.length)return false;
  if(action==="start_tournament"){
    const slots=draw(waiting,()=>randomInt(2**32)/2**32);
    // Begin on a full ET day. Never score games entered before the draw.
    const tomorrow=new Date(Date.parse(etDay(now))+86400000).toISOString().slice(0,10);
    await q(`INSERT INTO hunt_brackets(id,start_day,slots) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING`,
      [rows[0].id,tomorrow,JSON.stringify(slots)]);
  }
  return true;
}
let ready=false;
export async function onHuntPlans(q:Query,plans:string[]){
  if(ready&&q===db.query&&process.env.HUNT_ENABLED!=="false")await huntTransaction(tx=>captureHunt(tx,plans));
}
export async function setupHunt(q:Query){
  for(const statement of huntDDL)await q(statement);
  if(ready||process.env.HUNT_ENABLED==="false")return;
  ready=true;
  const night=()=>runNight(q,Date.now()).catch(()=>console.warn("[hunt] night shift delayed"));
  const grade=async()=>{
    try{
      await gradePaper(q,espnScoreboard,true);
      await huntTransaction(tx=>ledger(tx,Date.now(),seed.ideas,true));
    }catch{console.warn("[hunt] grading delayed")}
  };
  setTimeout(grade,60000).unref();
  setInterval(grade,15*60000).unref();
  setInterval(night,60000).unref();
  void night();
}
export function registerHunt(app:Express){
  app.get("/api/hunt",async(_req,res)=>{
    res.set("Cache-Control","no-store");
    try{res.json(await huntReport(db.query,Date.now()))}
    catch{res.status(503).json({error:"Strategy hunt unavailable"})}
  });
  app.post("/api/hunt/event",requireOwner,async(req,res)=>{
    try{
      const ok=await huntTransaction(tx=>ownerEvent(tx,req.body));
      if(!ok)return res.status(409).json({error:"That action is not available. Refresh the report."});
      res.json({ok:true});
    }catch{res.status(503).json({error:"Hunt action not saved"})}
  });
}
