import {moneyline, type QuoteRow} from "../shared/pregame-paper";
import {espnScoreboard, matchFinal} from "./final-settlement";
import type {Query} from "./price-tape";

type Surprise = {day:string;type:string;expected:string;actual:string;evidence:string};
type Pattern = {type:string;count:number};
type Report = {surprises:Surprise[];patterns:Pattern[];lastNight:Surprise[]};
type Point = QuoteRow & {checkpoint:string;captured_at:string;commence_time:string};
type Pick = {rule:string;side:"home"|"away";line:number|null;entry_captured_at:string;entry_pct:number|null;
  home:string;away:string;start_at:string};
type Game = {sport:string;event_id:string;points:Point[];picks:Pick[]};

export const nightDDL:string[]=[
  `CREATE TABLE IF NOT EXISTS hunt_night_runs (
    day date NOT NULL, kind text NOT NULL CHECK(kind IN ('daily','weekly')),
    patterns jsonb NOT NULL DEFAULT '[]', PRIMARY KEY(day,kind))`,
  `CREATE TABLE IF NOT EXISTS hunt_surprises (
    day date NOT NULL, slot int NOT NULL CHECK(slot BETWEEN 1 AND 3),
    type text NOT NULL,expected text NOT NULL,actual text NOT NULL,evidence text NOT NULL,
    PRIMARY KEY(day,slot))`,
  ...["hunt_night_runs","hunt_surprises"].map(table=>`DO $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='${table}'::regclass AND tgname='${table}_immutable') THEN
      CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION pregame_no_change();
    END IF;
  END $$`)
];

const zone="America/Chicago";
function clock(now:number) {
  const date=new Date(now);
  const day=date.toLocaleDateString("en-CA",{timeZone:zone});
  const hour=Number(date.toLocaleTimeString("en-GB",{timeZone:zone,hour:"2-digit",hourCycle:"h23"}));
  return {day,hour,sunday:new Date(day).getUTCDay()===0};
}

// Pull all checkpoints for candidate IDs, even if a kickoff revision crossed midnight.
// Only the most recent schedule determines which Central day the game belongs to.
const cols="sport,event_id,home_team,away_team,commence_time,captured_at,bookmakers";
const yesterday="(commence_time AT TIME ZONE 'America/Chicago')::date=$1::date-1";
const gamesSQL=`WITH ids AS (
    SELECT sport,event_id FROM price_tape WHERE ${yesterday}
    UNION SELECT sport,event_id FROM odds_api_snapshots WHERE ${yesterday}
  ), readings AS (
    SELECT ${cols},checkpoint FROM price_tape JOIN ids USING(sport,event_id)
    UNION ALL SELECT ${cols},CASE WHEN is_close THEN 'close' ELSE 'early' END
      FROM odds_api_snapshots JOIN ids USING(sport,event_id)
  ), games AS (
    SELECT sport,event_id,jsonb_agg(r ORDER BY captured_at DESC,commence_time DESC) AS points,
      (array_agg(commence_time ORDER BY captured_at DESC,commence_time DESC))[1] AS commence_time
    FROM readings r GROUP BY sport,event_id
  )
  SELECT sport,event_id,points,coalesce((
    SELECT jsonb_agg(jsonb_build_object('rule',p.rule,'side',p.side,'line',p.line,
      'entry_captured_at',p.entry_captured_at,'entry_pct',p.inputs->'entryPct',
      'home',p.home,'away',p.away,'start_at',p.start_at) ORDER BY p.id)
    FROM pregame_paper p WHERE p.sport=g.sport AND p.event_id=g.event_id AND p.inputs->>'hunt'='true'
  ),'[]') AS picks FROM games g WHERE ${yesterday} ORDER BY sport,event_id`;

const pct=(n:number)=>n.toFixed(1)+"%";
const iso=(s:string)=>new Date(s).toISOString();
async function surprises(games:Game[], day:string, read:typeof espnScoreboard) {
  const candidates:{event:string;size:number;item:Surprise}[]=[];
  const boards=new Map<string,ReturnType<typeof espnScoreboard>>();
  for(const g of games){
    const latest=g.points[0],home=latest.home_team,away=latest.away_team,start=Date.parse(latest.commence_time);
    const sport=g.sport.toUpperCase(),event=sport+":"+g.event_id;
    const add=(type:string,size:number,expected:string,actual:string,source:string)=>
      candidates.push({event,size,item:{day,type,expected,actual,evidence:`${event} · ${away} at ${home} · ${source}`}});
    const points=g.points.flatMap(p=>{
      const time=Date.parse(p.captured_at);
      if(p.home_team!==home||p.away_team!==away||!(time<start)||
        Math.abs(Date.parse(p.commence_time)-start)>3*3600000)return [];
      const ml=moneyline(p);
      if(ml.homePct===null||ml.books<3)return [];
      return [{time,homePct:ml.homePct,checkpoint:p.checkpoint,
        label:`${p.checkpoint} ${iso(p.captured_at)} (${ml.books} books)`}];
    });
    if(!g.picks.length){
      for(const a of points) for(const b of points){
        const move=Math.abs(b.homePct-a.homePct);
        if(a.time<b.time&&move>=5-1e-9)add("Unpicked move",move,
          `${home} at ${pct(a.homePct)}`,`${pct(b.homePct)} with no hunt pick`,a.label+" to "+b.label);
      }
    }
    const close=points.find(p=>p.checkpoint==="close"&&start-p.time>=5*60000&&start-p.time<=10*60000);
    if(!close)continue;
    for(const pick of g.picks){
      const entry=pick.entry_pct;
      if(pick.line!==null||entry===null||!Number.isFinite(entry)||entry<=0||entry>=100||
        pick.home!==home||pick.away!==away||Math.abs(Date.parse(pick.start_at)-start)>3*3600000||
        !(Date.parse(pick.entry_captured_at)<close.time))continue;
      const selected=pick.side==="home"?home:away;
      const end=pick.side==="home"?close.homePct:100-close.homePct;
      if(entry-end>=3-1e-9)add("Adverse close",entry-end,`${selected} entered at ${pct(entry)}`,
        `Closed at ${pct(end)}`,`${pick.rule} ${iso(pick.entry_captured_at)} to ${close.label}`);
    }
    const favorite=Math.max(close.homePct,100-close.homePct);
    if(favorite<80-1e-9)continue;
    const et=new Date(start).toLocaleDateString("en-CA",{timeZone:"America/New_York"});
    const key=sport+":"+et;
    if(!boards.has(key))boards.set(key,read(sport,et));
    const events=(await boards.get(key))?.events;
    if(!Array.isArray(events))continue;
    const final=matchFinal(events,iso(latest.commence_time),away,home,true,true);
    if(!final||![final.home,final.away].every(n=>Number.isSafeInteger(n)&&n>=0)||final.home===final.away)continue;
    const homeFav=close.homePct>50;
    if(homeFav!==(final.home>final.away))add("Favorite upset",favorite,
      `${homeFav?home:away} closed at ${pct(favorite)}`,`${away} ${final.away}, ${home} ${final.home}`,
      `${close.label} · ESPN final ${final.id}`);
  }
  // Represent different types first, never count multiple ideas on one game as independent surprises.
  candidates.sort((a,b)=>b.size-a.size||a.event.localeCompare(b.event));
  const used=new Set<string>(),out:Surprise[]=[];
  for(const distinct of [true,false])for(const c of candidates){
    if(used.has(c.event)||distinct&&out.some(x=>x.type===c.item.type))continue;
    used.add(c.event);
    out.push(c.item);
    if(out.length===3)return out;
  }
  return out;
}

// The claim and the results commit together, including on zero-result nights.
// Restarting after the scheduled minute catches up only the current CT day.
const completed=new WeakMap<Query,string>();
export async function runNight(q:Query,now:number,read=espnScoreboard):Promise<void>{
  const {day,hour,sunday}=clock(now),weekly=sunday&&hour>=3;
  const key=day+":"+weekly;
  if(hour<1||completed.get(q)===key)return;
  const done=(await q("SELECT kind FROM hunt_night_runs WHERE day=$1",[day])).rows.map(r=>r.kind);
  if(!done.includes("daily")){
    const items=await surprises((await q(gamesSQL,[day])).rows,day,read);
    await q(`WITH claim AS (
      INSERT INTO hunt_night_runs(day,kind) VALUES($1,'daily') ON CONFLICT DO NOTHING RETURNING day
    ) INSERT INTO hunt_surprises(day,slot,type,expected,actual,evidence)
      SELECT day,n,item->>'type',item->>'expected',item->>'actual',item->>'evidence'
      FROM claim CROSS JOIN jsonb_array_elements($2::jsonb) WITH ORDINALITY AS s(item,n)
      ON CONFLICT DO NOTHING`,[day,JSON.stringify(items)]);
  }
  if(weekly&&!done.includes("weekly")){
    await q(`INSERT INTO hunt_night_runs(day,kind,patterns)
      SELECT $1,'weekly',coalesce(jsonb_agg(p ORDER BY p.count DESC,p.type),'[]') FROM (
        SELECT type,count(*)::int AS count FROM hunt_surprises
        WHERE day BETWEEN $1::date-27 AND $1::date GROUP BY type HAVING count(*)>=3
      ) p ON CONFLICT DO NOTHING`,[day]);
  }
  completed.set(q,key);
}

export async function nightReport(q:Query,now:number):Promise<Report>{
  const {day,hour,sunday}=clock(now);
  const review=hour>=1?day:new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
  const {rows}=await q(`SELECT to_char(day,'YYYY-MM-DD') AS day,type,expected,actual,evidence
    FROM hunt_surprises WHERE day<=$1 ORDER BY day DESC,slot LIMIT 84`,[review]);
  const weekly=await q(`SELECT patterns FROM hunt_night_runs WHERE kind='weekly'
    AND day<=$1::date-$2::int ORDER BY day DESC LIMIT 1`,[day,sunday&&hour<3?1:0]);
  return {surprises:rows,patterns:weekly.rows[0]?.patterns??[],lastNight:rows.filter(r=>r.day===review)};
}
