import {tournament} from "../shared/hunt-bracket";
import {accountState,assessWarnings,forwardGate,results,worseUnits,type Settlement} from "../shared/risk-wall";
import {ruleText,validateIdeas,type Idea} from "../shared/hunt-rules";
import type {HuntIdeaView,HuntReport} from "../shared/hunt-api";
import {etDay} from "./odds-snapshots";
import type {Query} from "./price-tape";
import {nightDDL,nightReport} from "./hunt-night";
import seeds from "./data/hunt-ideas.json";

export const seed=validateIdeas(seeds);
for(const issue of seed.invalid)console.warn("[hunt] skipped",issue);
export const huntDDL=[
  `CREATE TABLE IF NOT EXISTS hunt_blocked(
    id text PRIMARY KEY,idea text NOT NULL,event_id text NOT NULL,reason text NOT NULL,
    breach boolean NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp())`,
  `CREATE TABLE IF NOT EXISTS hunt_events(
    id bigserial PRIMARY KEY,action text NOT NULL CHECK(action IN ('approve_ticket','start_tournament','fund','raise_risk','stop','resume')),
    idea text,note text NOT NULL,risk_pct float8,graded_count int,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK(action<>'raise_risk' OR (idea IS NOT NULL AND risk_pct IS NOT NULL AND risk_pct IN (0.4,0.5) AND graded_count IS NOT NULL)),
    UNIQUE(idea,risk_pct,graded_count))`,
  `CREATE TABLE IF NOT EXISTS hunt_brackets(
    id bigint PRIMARY KEY REFERENCES hunt_events(id),start_day text UNIQUE NOT NULL,slots jsonb NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS hunt_verdicts(
    idea text PRIMARY KEY,passed boolean NOT NULL,reason text NOT NULL,gates jsonb,created_at timestamptz NOT NULL DEFAULT clock_timestamp())`,
  ...["hunt_blocked","hunt_events","hunt_brackets","hunt_verdicts"].map(table=>`DO $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='${table}'::regclass AND tgname='${table}_immutable') THEN
      CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION pregame_no_change();
    END IF;
  END $$`),...nightDDL
];
export const rejectedFamilies=[
  "Following or fading open-to-close line moves","Late line moves and reverse line movement",
  "Ticket and money splits, public fades","Juice moves, trap lines and steam","Prediction-market order flow",
  "Price timing and limit orders","Rest and back-to-back at the morning price","NFL unit matchup and quarterback change",
  "NBA efficiency and NHL shot quality models","MLB starter and bullpen models","Luck regression and combined models",
  "NBA and NFL prop thresholds","Favorite and underdog price bands","Moneyline against spread and total mismatch (NFL)",
  "National-TV underdog against a popular favorite (MLB, NHL)","NBA underdog when books disagree at the close",
  "NBA early-tip underdog","NBA home team against a road team on its third game in four nights",
  "Best retail price above Pinnacle's fair price","Best retail price above the all-book fair price",
  "Offshore books rating a team above retail","Favorites at 70% or higher","Underdogs at 35% or lower","Home underdogs",
  "Following or fading Pinnacle's same-day move","Rested team against a back-to-back opponent, hours before the start (NBA, NHL)"
];
export const ideaKey=(a:{id:string;version:number})=>a.id+":"+a.version;
export const hardStop=()=>process.env.HUNT_ENABLED==="false"||process.env.HUNT_STOP==="true";
const sign=(x:number)=>x>0?"+"+x:String(x);
const day=(date:Date)=>etDay(date.getTime());
const game=(r:any)=>r.sport+":"+r.event_id;
export async function ledger(q:Query,now:number,ideas=seed.ideas,freeze=false){
  const today=etDay(now);
  const {rows}=await q(`SELECT p.*,g.outcome,g.units,g.clv,g.final_score,g.graded_at,p.rule||':'||p.version AS idea
    FROM pregame_paper p LEFT JOIN pregame_paper_grades g USING(id) WHERE p.inputs->>'hunt'='true'
    ORDER BY g.graded_at,p.created_at,p.id`);
  const bets=rows.filter(r=>r.outcome&&r.outcome!=="VOID").map((r):Settlement&{key:string;entered:string}=>({
    key:r.idea,entered:day(r.created_at),day:day(r.start_at),gradedDay:day(r.graded_at),price:r.price,
    units:r.units,clv:r.clv,stake:r.inputs.paperStake,sharpGap:r.inputs.features?.sharpGap}));
  const open=rows.filter(r=>!r.outcome).map(r=>({key:r.idea,game:game(r),stake:r.inputs.paperStake,riskPct:r.inputs.riskPct}));
  const events=(await q("SELECT action,idea,risk_pct,graded_count FROM hunt_events ORDER BY id DESC")).rows;
  const stopped=hardStop()||events.find(e=>e.action==="stop"||e.action==="resume")?.action==="stop";
  const blocked=(await q("SELECT * FROM hunt_blocked ORDER BY created_at DESC")).rows;
  const verdicts=(await q("SELECT * FROM hunt_verdicts")).rows;
  const draws=(await q("SELECT * FROM hunt_brackets ORDER BY id DESC")).rows;
  const brackets=draws.map(d=>tournament(d.slots,d.start_day,today,
    bets.map(b=>({...b,day:b.entered,worseUnits:worseUnits(b)})),
    blocked.filter(b=>b.breach).map(b=>({key:b.idea,day:day(b.created_at)}))));
  const bracket=brackets[0]??null;
  const states=[];
  for(const idea of ideas){
    const key=ideaKey(idea),list=rows.filter(r=>r.idea===key),graded=bets.filter(b=>b.key===key);
    const prior=verdicts.find(v=>v.idea===key),failed=idea.status==="rejected";
    const observed=idea.premortem.warnings.some(w=>"check" in w&&w.check==="volume30")?
      (await q(`SELECT DISTINCT to_char(commence_time AT TIME ZONE 'America/New_York','YYYY-MM-DD') AS day
        FROM (SELECT commence_time FROM price_tape WHERE sport=$1 AND captured_at>=$2
          UNION ALL SELECT commence_time FROM odds_api_snapshots WHERE sport=$1 AND captured_at>=$2) games
        WHERE (commence_time AT TIME ZONE 'America/New_York')::date<$3::date ORDER BY day LIMIT 30`,
      [idea.sport,idea.premortem.savedAt,today])).rows.map(r=>String(r.day)):[];
    const warnings=assessWarnings(idea,graded,observed,list.map(r=>day(r.start_at)));
    const warning=warnings.find(w=>"assessment" in w&&w.assessment==="Rejected");
    const cutoff=list.filter(r=>!r.outcome).reduce((limit,r)=>day(r.start_at)<limit?day(r.start_at):limit,today);
    const minGap=idea.when.find(c=>c.feature==="sharpGap"&&(c.op===">="||c.op===">"))?.value;
    const gate=idea.lane==="forward"&&!prior?forwardGate(graded.filter(b=>b.day<cutoff),minGap):null;
    const evaluated=prior?.gates??gate;
    const rejected=failed||(prior?!prior.passed:!!warning||gate?.pass===false);
    const passed=!rejected&&(idea.status==="ticket_ready"||prior?.passed===true||gate?.pass===true);
    const reason=prior?.reason??warning?.text??gate?.gates.find(g=>!g.pass)?.name??
      (gate?.pass?"Passed both forward periods at the worse price.":idea.reason);
    if(freeze&&!prior&&(warning||gate))await q(`INSERT INTO hunt_verdicts(idea,passed,reason,gates)
      VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING`,[key,passed,reason,JSON.stringify(gate)]);
    const entered=draws.findIndex(d=>d.slots.includes(key));
    const active=entered===0&&bracket.day<=28;
    const lost=entered>=0&&brackets[entered].day>14&&!brackets[entered].matches.some(m=>m.round==="quarterfinals"&&m.winner===key);
    const finalist=entered>=0&&brackets[entered].finalists.includes(key);
    const funded=finalist&&events.some(e=>e.idea===key&&e.action==="fund");
    const approved=passed&&events.some(e=>e.idea===key&&e.action==="approve_ticket");
    const raises=events.filter(e=>e.idea===key&&e.action==="raise_risk").map(e=>({level:e.risk_pct,after:e.graded_count}));
    const state=accountState(graded,today,funded,raises);
    const stage=rejected?"Rejected":state.permanent?"Stopped":funded?"Funded on paper":finalist?"Finalist":
      lost||entered>=0&&!active?"Eliminated":active?"Tournament":approved?"Approved ticket":passed?"Ticket ready, needs owner approval":"Collecting";
    const blocks=blocked.filter(r=>r.idea===key);
    const paused=state.permanent?"Permanent drawdown stop":state.dayLocked?"Daily loss limit":
      blocks.find(r=>day(r.created_at)===today)?.reason;
    const view:HuntIdeaView={
      ...idea,stage,reason,ruleText:ruleText(idea),premortem:{...idea.premortem,warnings},
      evidence:idea.evidence??(evaluated?{source:"Forward paper ledger, two cents worse",range:"First complete ET game days",
        research:evaluated.research,hidden:evaluated.hidden,attempts:1,gates:evaluated.gates}:null),
      account:state.account,riskPct:state.riskPct,blocked:blocks.length,approved,
      canApprove:passed&&!approved&&!stopped&&!state.permanent,canFund:passed&&finalist&&!funded&&!stopped&&!state.permanent,
      canRaise:passed&&funded&&!stopped&&state.nextRiskPct!=null,nextRiskPct:state.nextRiskPct,
      saved:results(graded),worse:results(graded,true),
      entries:list.sort((a,b)=>+b.created_at- +a.created_at).slice(0,20).map(r=>({
        id:r.id,play:r[r.side]+" "+(r.line==null?"ML":sign(r.line))+" at "+sign(r.price),
        start:r.start_at.toISOString(),result:r.outcome,tier:"Tracking",stake:0,clvNote:r.final_score?.clvNote}))
    };
    states.push({key,idea,state,view,paused,waiting:approved&&entered<0&&!state.permanent,
      running:!rejected&&!lost&&(entered<0||active||funded)});
  }
  const waiting=states.filter(s=>s.waiting).map(s=>s.key);
  if(states.filter(s=>s.view.stage==="Funded on paper").length>=2)for(const s of states)s.view.canFund=false;
  if(waiting.length>=8)for(const s of states)s.view.canApprove=false;
  const canStart=!stopped&&waiting.length>=2&&waiting.length<=8&&(!bracket||bracket.day>28);
  return {open,states,stopped,bracket,waiting,canStart};
}

export async function huntReport(q:Query,now:number,ideas:Idea[]=seed.ideas):Promise<HuntReport>{
  const {states,stopped,bracket,canStart}=await ledger(q,now,ideas);
  const {surprises,patterns,lastNight}=await nightReport(q,now);
  const views=states.map(s=>s.view);
  const decisions=views.flatMap(v=>v.canApprove?["Approve ticket: "+v.name]:v.canFund?["Fund on paper: "+v.name]:
    v.canRaise&&v.nextRiskPct?["Raise paper risk to "+v.nextRiskPct.toFixed(2)+"%: "+v.name]:[]);
  if(canStart)decisions.unshift("Start tournament");
  const paused=states.filter(s=>s.paused).map(s=>s.view.name+": "+s.paused);
  const name=(k:string)=>states.find(s=>s.key===k)?.view.name??"Archived idea";
  const news=bracket?["Day "+bracket.day+": "+bracket.round,...bracket.finalists.map(k=>"Finalist: "+name(k))]:[];
  const count=(stage:string)=>views.filter(v=>v.stage===stage).length;
  return {ideas:views,stopped,hardStop:hardStop(),canStart,bracket,surprises,patterns,rejectedFamilies,invalid:seed.invalid,
    morning:{surprises:lastNight,decisions:decisions.slice(0,3),paused,news},
    funnel:{Inbox:views.length,Collecting:count("Collecting"),Test:views.filter(v=>v.saved.bets>0||v.evidence).length,
      Ticket:count("Ticket ready, needs owner approval")+count("Approved ticket"),Tournament:count("Tournament")+count("Finalist"),
      Funded:count("Funded on paper")}};
}
