import type { Express } from "express";
import { db } from "./db";
import { requireOwner } from "./middleware";
import { enabled, fixtureKey, iso, minute, type MLQuery } from "./ml-evidence";
import { etDay, splitSchedule } from "./odds-snapshots";
import { officialGame, quoteAt, sameTeams, sports, validateSlate, type Game, type League, type Official, type Price } from "./ml-propline-match";

const leagues = Object.keys(sports) as League[];
const cap = 100;
const version = "propline-capture-v1";
const stamp = (t: Date|string) => +new Date(t);
const key = (g: Game, window: string) => ["propline",g.sport,g.event,window].join("|");

// The only mutable row is request accounting. Observations and gaps are
// insert-only and separate from the Playbook input and every grading query.
export const propLineDDL = [
  `CREATE TABLE IF NOT EXISTS ml_propline_calls (
    slot text PRIMARY KEY, sport text NOT NULL, windows text[] NOT NULL,
    day date NOT NULL, ordinal int NOT NULL CHECK (ordinal BETWEEN 1 AND 100),
    requested timestamptz NOT NULL DEFAULT clock_timestamp(), status text NOT NULL DEFAULT 'requested',
    stopped boolean NOT NULL DEFAULT false, UNIQUE(day,ordinal))`,
  `CREATE INDEX IF NOT EXISTS ml_propline_windows ON ml_propline_calls USING gin(windows)`,
  `CREATE TABLE IF NOT EXISTS ml_propline_checks (
    id text PRIMARY KEY, sport text NOT NULL, fixture text NOT NULL, odds_event text NOT NULL,
    capture_window text NOT NULL CHECK (capture_window IN ('early','close')), cutoff timestamptz NOT NULL,
    checked timestamptz NOT NULL, stored timestamptz NOT NULL DEFAULT clock_timestamp(),
    reason text NOT NULL, original_ids text[] NOT NULL, evidence jsonb NOT NULL,
    CHECK(checked<cutoff AND stored<cutoff), UNIQUE(sport,odds_event,capture_window))`,
  `CREATE INDEX IF NOT EXISTS ml_propline_times ON ml_propline_checks (sport,stored DESC)`,
  `CREATE INDEX IF NOT EXISTS ml_propline_originals ON ml_propline_checks USING gin(original_ids)`,
  `CREATE OR REPLACE FUNCTION ml_propline_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN RAISE EXCEPTION 'ml_propline_checks is insert-only'; END $$`,
  `CREATE OR REPLACE TRIGGER ml_propline_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
     ON ml_propline_checks FOR EACH STATEMENT EXECUTE FUNCTION ml_propline_immutable()`
];

// Claim the whole slate before the request, including failed attempts. A
// concurrent loser retries unclaimed windows on the next tick, not this tick.
export async function claimSlate(q: MLQuery, sport: League, ids: string[]) {
  const result = await q(`WITH pending AS (
      SELECT array_agg(DISTINCT id ORDER BY id) AS ids FROM unnest($2::text[]) AS w(id)
      WHERE NOT EXISTS (SELECT 1 FROM ml_propline_calls c WHERE c.windows @> ARRAY[w.id])
        AND NOT EXISTS (SELECT 1 FROM ml_propline_checks c WHERE c.id=w.id)
    ), budget AS (
      SELECT COALESCE(max(ordinal),0)+1 AS n, bool_or(stopped) AS stop
      FROM ml_propline_calls WHERE day=(now() AT TIME ZONE 'UTC')::date
    )
    INSERT INTO ml_propline_calls(slot,sport,windows,day,ordinal)
    SELECT ids[1],$1,ids,(now() AT TIME ZONE 'UTC')::date,n FROM pending,budget
    WHERE ids IS NOT NULL AND n<=$3 AND stop IS NOT TRUE
    ON CONFLICT DO NOTHING RETURNING slot,windows`,[sport,ids,cap]);
  return result.rows[0] as {slot:string;windows:string[]}|undefined;
}

type Reply = {status:number; exhausted?:boolean; data?:any};
type Reads = { slate:(sport:League)=>Promise<Reply>; schedule:(date:string)=>Promise<any> };
const live: Reads = {
  async slate(sport) {
    const r = await fetch("https://api.prop-line.com/v1/sports/"+sports[sport]+"/splits?market=moneyline", {
      headers:{"X-API-Key":process.env.PROPLINE_API_KEY!}, redirect:"error", signal:AbortSignal.timeout(9000)
    });
    const exhausted = ["x-daily-remaining","ratelimit-remaining"].some(k=>r.headers.get(k)==="0");
    return {status:r.status,exhausted,data:r.ok ? await r.json().catch(()=>null) : null};
  },
  async schedule(date) {
    const r = await fetch("https://statsapi.mlb.com/api/v1/schedule?sportId=1&date="+date, {
      redirect:"error",signal:AbortSignal.timeout(6500)
    });
    return r.ok ? r.json() : null;
  }
};

type Target = {g:Game; id:string; window:string; cutoff:number; originals:any[]; official?:Official};
type Quoted = Target & {price:Price};
const identity = (t:Target) => t.official ? "mlb:gamePk:"+t.official.gamePk : fixtureKey({...t.g,start:iso(t.cutoff)});
async function save(q: MLQuery, t: Target, reason: string, at: number, details?:object) {
  if (at >= t.cutoff) return;
  const {g,originals} = t;
  const evidence = {version, game:g, reason, originals, official:t.official, ...details};
  await q(`INSERT INTO ml_propline_checks(id,sport,fixture,odds_event,capture_window,cutoff,checked,reason,original_ids,evidence)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb WHERE clock_timestamp()<$6::timestamptz
    ON CONFLICT DO NOTHING`,[t.id,g.sport,identity(t),g.event,t.window,iso(t.cutoff),iso(at),reason,
    originals.map(o=>o.id),JSON.stringify(evidence)]);
}

function gameOf(r:any):Game {
  return {sport:r.sport, event:r.event_id, start:iso(stamp(r.commence_time)), home:r.home_team, away:r.away_team};
}
function sameDay(a: Game,b: Game) {
  return sameTeams(a,b) && etDay(Date.parse(a.start)) === etDay(Date.parse(b.start));
}
function boardFor(g:Game, boards:any[]) {
  const start = Date.parse(g.start);
  const related = boards.filter(b=>sameDay(g,b.evidence.game) &&
    (g.sport!=="mlb" || Date.parse(b.evidence.game.start)===start));
  const times = Array.from(new Set<number>(related.map(b=>Date.parse(b.evidence.game.start))));
  const cutoff = Math.min(start,...times);
  const conflict = times.length>1 || (times.length===1 && times[0]!==start &&
    !(g.sport==="nba" && start-times[0]===10*minute));
  // Preserve the first logged version of each permanent card, not the latest price.
  const originals = new Map<string,any>();
  for (const b of related) for (const c of b.evidence.data.cards) {
    if (c.id && !originals.has(c.id)) originals.set(c.id,{...c,boardId:b.id,observed:iso(stamp(b.observed))});
  }
  return {cutoff,conflict,originals:Array.from(originals.values())};
}

async function collect(q:MLQuery,now:number,schedule:Game[]) {
  const args = [iso(now), iso(now+245*minute)];
  const {rows} = await q(`SELECT s.* FROM odds_api_snapshots s JOIN odds_api_calls a USING(plan_key)
    WHERE s.sport IN ('nba','nfl','mlb') AND a.status='ok' AND a.sport=s.sport
      AND s.commence_time>$1 AND s.commence_time<=$2
      AND s.captured_at BETWEEN $1::timestamptz-interval '10 minutes' AND $1
    ORDER BY s.captured_at DESC`,args);
  const upcoming = schedule.filter(g=>Date.parse(g.start)>now && Date.parse(g.start)-now<=245*minute);
  if (!rows.length && !upcoming.some(g=>Date.parse(g.start)-now<30*minute)) return [];
  const [history,boards,done] = await Promise.all([
    q(`SELECT DISTINCT sport,event_id,commence_time,home_team,away_team FROM odds_api_snapshots
      WHERE commence_time BETWEEN $1::timestamptz-interval '24 hours' AND $2::timestamptz+interval '24 hours'
        AND captured_at<=$1 AND sport IN ('nba','nfl','mlb')`,args),
    q(`SELECT id,evidence,observed FROM ml_trial_events WHERE kind='board' AND observed<=$1
      AND kickoff BETWEEN $1::timestamptz-interval '24 hours' AND $2::timestamptz+interval '24 hours'
      ORDER BY observed,id`,args),
    q(`SELECT id FROM ml_propline_checks WHERE cutoff>$1::timestamptz-interval '1 day'
      UNION SELECT unnest(windows) FROM ml_propline_calls WHERE requested>$1::timestamptz-interval '1 day'`,[args[0]])
  ]);
  const seen = new Set<string>(done.rows.map(r=>r.id));
  const known:Game[] = [...history.rows.map(gameOf),...schedule];
  const candidates:Quoted[] = [];
  for (const r of rows) {
    const g = gameOf(r), price = quoteAt(g,r,now);
    if (!price) continue;
    const id = key(g,price.window);
    if (seen.has(id)) continue;
    seen.add(id);
    const board = boardFor(g,boards.rows);
    const t = {id,g,window:price.window,price,...board};
    if (now>=t.cutoff) continue;
    const conflict = known.some(b=>b.sport===g.sport && (b.event===g.event ?
      !sameTeams(b,g) || Date.parse(b.start)!==Date.parse(g.start) :
      sameDay(g,b) && (g.sport!=="mlb" || Date.parse(b.start)===Date.parse(g.start))));
    if (conflict || board.conflict) await save(q,t,"schedule conflict",now);
    else candidates.push(t);
  }
  // Explicitly record a missed window even when the odds budget funded
  // nothing. This never makes a call and cannot synthesize a closing quote.
  for (const g of [...upcoming,...rows.map(gameOf)]) {
    const until = (Date.parse(g.start)-now)/minute;
    const window = until>=25 && until<30 ? "early" : until>0 && until<4 ? "close" : null;
    if (!window || !g.event) continue;
    const id = key(g,window);
    if (seen.has(id)) continue;
    seen.add(id);
    await save(q,{id,g,window,...boardFor(g,boards.rows)},"no fresh DraftKings moneyline",now);
  }
  return candidates;
}

export async function capturePropLine(q:MLQuery,now:number,read:Reads=live,schedule:Game[]=splitSchedule(now)) {
  const targets = await collect(q,now,schedule);
  const dates = new Map<string,any>();
  for (const sport of leagues) {
    const batch:Quoted[] = [];
    for (const t of targets.filter(t=>t.g.sport===sport)) {
      if (sport==="mlb") {
        const date = etDay(Date.parse(t.g.start));
        if (!dates.has(date)) dates.set(date,await read.schedule(date).catch(()=>null));
        const official = officialGame(t.g,dates.get(date));
        if (!official) { await save(q,t,"unverified MLB game",Date.now()); continue; }
        t.official = official;
      }
      if (Date.now()<t.cutoff) batch.push(t);
    }
    if (!batch.length) continue;
    const claim = await claimSlate(q,sport,batch.map(t=>t.id));
    if (!claim) {
      const blocked = await q(`SELECT id FROM unnest($2::text[]) w(id)
        WHERE NOT EXISTS (SELECT 1 FROM ml_propline_calls c WHERE c.windows @> ARRAY[w.id])
        AND (SELECT max(ordinal)>=$1 OR bool_or(stopped) FROM ml_propline_calls
          WHERE day=(now() AT TIME ZONE 'UTC')::date)`,[cap,batch.map(t=>t.id)]);
      for (const t of batch) if (blocked.rows.some(r=>r.id===t.id)) await save(q,t,"daily stop",Date.now());
      continue;
    }
    const response:Reply = await read.slate(sport).catch(()=>({status:0}));
    const received = Date.now(), ok = response.status===200;
    const stop = !!response.exhausted || [401,402,403,429].includes(response.status);
    const status = ok ? "received" : stop ? "provider stop" : "unavailable";
    await q("UPDATE ml_propline_calls SET status=$2,stopped=$3 WHERE slot=$1",[claim.slot,status,stop]);
    for (const t of batch.filter(t=>claim.windows.includes(t.id))) {
      const at = Date.now();
      if (!ok) { await save(q,t,status,at); continue; }
      const result = validateSlate(t.g,t.price,t.official??null,response.data,received,at,t.cutoff);
      if (result.reason!=="captured") { await save(q,t,result.reason,at); continue; }
      const data = result.evidence;
      // Do not silently re-map a vendor, book or odds ID on a later check.
      const prior = await q(`SELECT 1 FROM ml_propline_checks WHERE sport=$1 AND reason='captured'
        AND (odds_event=$2 OR evidence->>'eventId'=$3 OR evidence->>'bookEventId'=$4)
        AND (odds_event<>$2 OR evidence->>'eventId'<>$3 OR evidence->>'bookEventId'<>$4
          OR fixture<>$5 OR cutoff<>$6 OR evidence->>'providerStart'<>$7
          OR evidence#>>'{official,gameNumber}' IS DISTINCT FROM $8) LIMIT 1`,
        [sport,t.g.event,String(data.eventId),data.bookEventId,identity(t),
          iso(t.cutoff),data.providerStart,t.official ? String(t.official.gameNumber) : null]);
      if (prior.rows.length) await save(q,t,"previous identity conflict",at);
      else await save(q,t,result.reason,at,data);
    }
  }
}

type LeagueReport = {sport:League;captured:number;gaps:number;recent:number;last:string|null;reason:string|null};
export type PropLineReport = {used:number;cap:number;stopped:boolean;leagues:LeagueReport[]};
export async function propLineReport(q:MLQuery):Promise<PropLineReport> {
  const [calls,checks] = await Promise.all([
    q(`SELECT count(*)::int AS used, COALESCE(bool_or(stopped),false) AS stopped FROM ml_propline_calls
      WHERE day=(now() AT TIME ZONE 'UTC')::date`),
    q(`SELECT sport, count(*) FILTER (WHERE reason='captured')::int AS captured,
        count(*) FILTER (WHERE reason<>'captured')::int AS gaps,
        count(*) FILTER (WHERE evidence->>'bothRecentlyChanged'='true')::int AS recent,
        max(stored) AS last, (array_agg(reason ORDER BY stored DESC))[1] AS reason
      FROM ml_propline_checks WHERE stored>now()-interval '30 days' GROUP BY sport`)
  ]);
  const {used,stopped} = calls.rows[0];
  return {used,cap,stopped:stopped||used>=cap,leagues:leagues.map(sport=>
    checks.rows.find(r=>r.sport===sport)??{sport,captured:0,gaps:0,recent:0,last:null,reason:null})};
}

export function startPropLine(app:Express,q:MLQuery=db.query) {
  const active = enabled() && !!process.env.PROPLINE_API_KEY?.trim();
  let ready=false, busy=false, delayed=false, lastRun:string|null=null;
  app.get("/api/owner/moneyline/propline",requireOwner,async(_req,res)=>{
    res.set("Cache-Control","private, no-store");
    try {
      res.json({active,ready,delayed,lastRun,report:ready ? await propLineReport(q) : null});
    } catch { res.status(503).json({error:"Split diagnostics unavailable"}); }
  });
  // Separate loop: an unavailable provider cannot hold up a decision,
  // consume the Playbook budget or prevent an original from being saved.
  async function run() {
    if (busy) return;
    busy=true;
    try {
      if (!ready) { for (const ddl of propLineDDL) await q(ddl); ready=true; }
      await capturePropLine(q,Date.now());
      lastRun=iso(Date.now()); delayed=false;
    } catch { delayed=true; } finally { busy=false; }
  }
  if (active) { void run(); setInterval(run,minute).unref(); }
}
