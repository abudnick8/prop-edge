import {budgetAllows,callOddsApi,etDay,monthKey,monthlyCap,reportedRemaining,usedThisMonth,
  type ApiEvent,type SnapshotRow,type SnapSport} from "./odds-snapshots";
import {homeSpread,moneyline,type TapeGame} from "../shared/pregame-paper";

export type Query=(sql:string,args?:any[])=>Promise<{rows:any[]}>;
type Schedule=Partial<Record<SnapSport,ApiEvent[]>>;
type Checkpoint="t1"|"t6"|"morning"|"t24";
type Plan={sport:SnapSport;kind:"tape";checkpoint:Checkpoint;targetStart:string;planKey:string;markets:string[]};
const minute=60000;
const priority:Checkpoint[]=["t1","t6","morning","t24"];
const required=["nhl:t1","nba:t6","nba:morning","nfl:t24"];
const optional=(p:Plan)=>!required.includes(p.sport+":"+p.checkpoint);
export function tapeDue(schedule:Schedule,now:number,taken:Set<string>):Plan|null{
  const due:Plan[]=[];
  const clock=new Date(now).toLocaleTimeString("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit"});
  for(const sport of Object.keys(schedule) as SnapSport[]){
    const days=new Map<string,Map<number,number>>();
    for(const e of schedule[sport]??[]){
      const start=Date.parse(e.commence_time);
      if(!Number.isFinite(start))continue;
      const day=etDay(start),times=days.get(day)??new Map<number,number>();
      times.set(start,(times.get(start)??0)+1);
      days.set(day,times);
    }
    for(const [day,times] of Array.from(days)){
      const add=(checkpoint:Checkpoint,start:number)=>{
        const targetStart=new Date(start).toISOString();
        const planKey=[sport,"tape",checkpoint,sport==="nfl"?targetStart:day].join(":");
        if(!taken.has(planKey))due.push({planKey,checkpoint,targetStart,sport,kind:"tape",
          markets:sport==="nfl"?["h2h","spreads"]:["h2h"]});
      };
      if(sport==="nfl"){
        for(const t of Array.from(times.keys()))if(t-now>=1380*minute&&t-now<=1500*minute)add("t24",t);
        continue;
      }
      // Same main start as dueSnapshots: most games, then earliest.
      const starts=Array.from(times).sort(([a,x],[b,y])=>y-x||a-b);
      const main=starts[0][0],left=(main-now)/minute;
      if(sport==="nba"&&day===etDay(now)&&clock>="10:00"&&clock<="10:10"&&starts.some(([s])=>s>now))
        add("morning",main);
      for(const [key,m] of [["t1",60],["t6",360],["t24",1440]] as const)
        if(left>=m&&left<=m+10)add(key,main);
    }
  }
  return due.sort((a,b)=>Number(optional(a))-Number(optional(b))||
    priority.indexOf(a.checkpoint)-priority.indexOf(b.checkpoint)||
    a.targetStart.localeCompare(b.targetStart))[0]??null;
}
export function tapeBudget(now:number,cost:number,used:number,remaining:number|null,cap=monthlyCap(),isOptional=false){
  const d=new Date(now),days=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()-d.getUTCDate()+1;
  // One extra day of NBA morning + t6, NHL t1 and a two-credit NFL t24.
  return remaining!=null&&budgetAllows(cost+days*12+24+(isOptional?5:0),used,Math.min(cap,450),remaining);
}
export const tapeDDL=`CREATE TABLE IF NOT EXISTS price_tape (
  id bigserial PRIMARY KEY, plan_key text NOT NULL REFERENCES odds_api_calls(plan_key),
  sport text NOT NULL,event_id text NOT NULL,commence_time timestamptz NOT NULL,
  home_team text NOT NULL,away_team text NOT NULL,captured_at timestamptz NOT NULL,
  minutes_to_start numeric NOT NULL,checkpoint text NOT NULL,bookmakers jsonb NOT NULL,
  UNIQUE(plan_key,event_id),CHECK(captured_at<commence_time))`;

// Tape only: never seed the shared in-memory value from storage. The first
// successful request refreshes it normally from the live response header.
export async function tapeRemaining(q:Query,now:number):Promise<number|null>{
  const live=reportedRemaining();
  if(live!==null)return live;
  const {rows}=await q(`SELECT requests_remaining FROM odds_api_calls
    WHERE month=$1 AND status='ok' ORDER BY claimed_at DESC,plan_key DESC LIMIT 1`,[monthKey(now)]);
  const saved=rows[0]?.requests_remaining;
  return Number.isInteger(saved)&&saved>=0?saved:null;
}
export async function runTape(q:Query,schedule:Schedule,now:number,taken:Set<string>){
  if(process.env.PREGAME_TAPE_ENABLED==="false")return;
  const due=tapeDue(schedule,now,taken);
  if(!due)return;
  const save=async(r:SnapshotRow,received:number)=>{
    const start=Date.parse(r.commenceTime),target=Date.parse(due.targetStart);
    if(due.sport==="nfl"?start!==target:etDay(start)!==etDay(target))return false;
    const {rows}=await q(`INSERT INTO price_tape
      (plan_key,sport,event_id,commence_time,home_team,away_team,captured_at,minutes_to_start,checkpoint,bookmakers)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) ON CONFLICT DO NOTHING RETURNING id`,
      [due.planKey,due.sport,r.eventId,r.commenceTime,r.homeTeam,r.awayTeam,new Date(received).toISOString(),
        r.minutesToStart,due.checkpoint,JSON.stringify(r.bookmakers)]);
    return !!rows.length;
  };
  const status=await callOddsApi(q,due,now,async cost=>
    tapeBudget(now,cost,await usedThisMonth(q,now),await tapeRemaining(q,now),monthlyCap(),optional(due)),save);
  if(status==="ok")return due;
}

const fixedLabels:Record<string,string>={t24:"24h",t6:"6h",t1:"1h",morning:"Morning",close:"Close"};
export function tapeLabel(checkpoint:string,minutes:number){
  return fixedLabels[checkpoint]??(minutes>=2880?Math.floor(minutes/1440)+"d":
    minutes>=60?Math.floor(minutes/60)+"h":Math.floor(minutes)+"m");
}

export async function tapeGames(q:Query,sport:string,day:string){
  const filter="(commence_time AT TIME ZONE 'America/New_York')::date=$1::date AND ($2='all' OR sport=$2)";
  const cols="sport,event_id,commence_time,away_team,home_team,captured_at,bookmakers";
  // Fetch all readings for candidate events, including drift across ET midnight.
  // The last capture determines the game's day even if kickoff moved earlier.
  const {rows}=await q(`WITH candidates AS (
    SELECT sport,event_id FROM price_tape WHERE ${filter}
    UNION SELECT sport,event_id FROM odds_api_snapshots WHERE ${filter}
  ) SELECT ${cols},checkpoint FROM price_tape JOIN candidates USING(sport,event_id)
    UNION ALL SELECT ${cols},CASE WHEN is_close THEN 'close' ELSE 'early' END
    FROM odds_api_snapshots JOIN candidates USING(sport,event_id)
    ORDER BY captured_at DESC,commence_time DESC`,[day,sport]);
  const games=new Map<string,TapeGame>();
  for(const r of rows){
    const key=[r.sport,r.event_id].join(":");
    const game:TapeGame=games.get(key)??{sport:r.sport,eventId:r.event_id,start:new Date(r.commence_time).toISOString(),
      away:r.away_team,home:r.home_team,points:[]};
    const ml=moneyline(r),line=homeSpread(r);
    const minutesToStart=(Date.parse(game.start)-new Date(r.captured_at).getTime())/minute;
    game.points.push({...ml,books:new Set(r.bookmakers.map((b:any)=>b.key)).size,
      checkpoint:r.checkpoint,label:tapeLabel(r.checkpoint,minutesToStart),
      capturedAt:new Date(r.captured_at).toISOString(),minutesToStart:Math.round(minutesToStart*10)/10,
      homeSpread:line?.line??null});
    games.set(key,game);
  }
  const result=Array.from(games.values()).filter(g=>etDay(Date.parse(g.start))===day);
  for(const g of result)g.points.reverse();
  return result.sort((a,b)=>a.start.localeCompare(b.start)||a.eventId.localeCompare(b.eventId));
}
