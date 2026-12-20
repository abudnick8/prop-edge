import {createHash} from "node:crypto";
import {enabled, fixtureKey, iso, minute, type MLQuery, type Side} from "./ml-evidence";
import {compare, fresh, quotes, version, modelVersion, type Quote} from "./ml-model";
import {quoteAt, sameTeams, team, type Game as VendorGame} from "./ml-propline-match";
import {etDay} from "./odds-snapshots";
import {db} from "./db";
import type {Express} from "express";
import {requireOwner} from "./middleware";
import {evaluate,edgeView,playerNews,savedInput,type Edge} from "./ml-favorite-edge";
type Game=VendorGame|(Omit<VendorGame,"sport">&{sport:"nhl"});

export const auditVersion="split-audit-v1";
export const auditDDL=[
  `CREATE TABLE IF NOT EXISTS ml_split_audits (
    id text PRIMARY KEY, version text NOT NULL, sport text NOT NULL CHECK(sport IN ('nba','nfl','nhl')),
    fixture text NOT NULL, decision text NOT NULL REFERENCES ml_trial_events(id),
    observed timestamptz NOT NULL, cutoff timestamptz NOT NULL, evidence jsonb NOT NULL,
    stored timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK(observed<cutoff AND stored<cutoff))`,
  `DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='ml_split_audits'::regclass
      AND conname='ml_split_audits_sport_check' AND pg_get_constraintdef(oid) NOT LIKE '%nhl%') THEN
      ALTER TABLE ml_split_audits DROP CONSTRAINT ml_split_audits_sport_check,
        ADD CONSTRAINT ml_split_audits_sport_check CHECK(sport IN ('nba','nfl','nhl'));
    END IF;
  END $$`,
  "CREATE INDEX IF NOT EXISTS ml_split_league ON ml_split_audits(sport,version,cutoff,observed)",
  `CREATE OR REPLACE FUNCTION lock_split_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Split comparison is insert-only'; END $$`,
  `CREATE OR REPLACE TRIGGER lock_split_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON ml_split_audits
    FOR EACH STATEMENT EXECUTE FUNCTION lock_split_audit()`
];
const ms=(v:string|Date)=>+new Date(v);
const pair=(a:number,b:number)=>[a,b].every(x=>Number.isFinite(x)&&x>=0&&x<=100)&&Math.abs(a+b-100)<=1;
const stamp=(v:unknown)=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v)?Date.parse(v):NaN;
const sameGame=(a:Game,b:Game)=>!!a&&sameTeams(a,b)&&ms(a.start)===ms(b.start);
type Point={id:string;at:string;received:string;homeTickets:number;homeMoney:number;awayTickets:number;awayMoney:number;
  changes?:[string,string];price?:[number,number];event:string;bookEvent?:string;fetched?:string};
export type Feed={point:Point|null;reason:string|null};
const unavailable=(reason:string):Feed=>({point:null,reason});

// Playbook is an independent sentiment sample, not a DraftKings price feed.
export function playbookPoint(row:any,g:Game,now:number):Feed{
  const s=row?.evidence?.data;
  if(!s)return unavailable("No Playbook sample");
  const at=stamp(s.providerTime),received=ms(row.observed);
  if(s.source!=="Playbook"||!s.event||!sameGame(row.evidence.game,g)||row.fixture!==fixtureKey(g)||
    !(at<=received&&received<=now&&now-at<=30*minute&&now<ms(g.start))||
    !pair(s.tickets,s.awayTickets)||!pair(s.money,s.awayMoney))
    return unavailable("Playbook time, matchup or percentages unverified");
  return {reason:null,point:{id:row.id,event:s.event,at:s.providerTime,received:iso(received),
    homeTickets:s.tickets,homeMoney:s.money,awayTickets:s.awayTickets,awayMoney:s.awayMoney}};
}

export function propPoint(row:any,g:VendorGame,snap:any,cutoff:number,now:number):Feed{
  if(!row)return unavailable("No matching PropLine check");
  if(row.reason!=="captured")return unavailable(row.reason);
  const d=row.evidence,price=quoteAt(g,snap,now);
  if(!price||!d||d.provider!=="PropLine"||d.version!=="propline-capture-v1"||d.market!=="moneyline"||
    d.book!=="draftkings"||row.sport!==g.sport||!sameGame(d.game,g)||d.game.event!==g.event||
    row.odds_event!==g.event||row.capture_window!==price.window||row.fixture!==fixtureKey({...g,start:iso(cutoff)})||
    ms(row.cutoff)!==cutoff||d.odds?.snapshot!==price.snapshot||d.odds.plan!==price.plan||
    d.odds.captured!==price.captured||d.odds.window!==price.window||
    d.odds.quote?.updated!==price.quote.updated||!Number.isSafeInteger(d.eventId)||d.eventId<=0||
    !/^[1-9]\d*$/.test(d.bookEventId)||!team(g.sport,g.home)||!team(g.sport,g.away)||
    d.home?.teamId!==team(g.sport,g.home)||d.away?.teamId!==team(g.sport,g.away))
    return unavailable("PropLine game or snapshot mismatch");
  const start=ms(g.start),provider=stamp(d.providerStart),source=stamp(d.sourceUpdated),fetched=stamp(d.fetched),
    received=stamp(d.received),checked=stamp(d.checked);
  if(!(now<cutoff&&cutoff<=start&&provider>=start&&provider-cutoff<=(g.sport==="nba"?10*minute:0)&&
    (provider===start||provider===start+10*minute)&&etDay(provider)===etDay(start)&&
    source<=fetched&&fetched<=received&&received>=ms(price.captured)&&received<=checked&&checked<=now&&
    checked===ms(row.checked)&&now-source<=30*minute&&[d.home,d.away].every(s=>stamp(s.lastChange)>0&&stamp(s.lastChange)<=fetched)))
    return unavailable("PropLine time or cutoff unverified");
  if(d.home.price!==price.quote.home||d.away.price!==price.quote.away||d.odds.quote.home!==d.home.price||
    d.odds.quote.away!==d.away.price||d.home.price===d.away.price||
    !pair(d.home.tickets,d.away.tickets)||!pair(d.home.handle,d.away.handle))
    return unavailable("DraftKings price or split mismatch");
  return {reason:null,point:{id:row.id,event:String(d.eventId),bookEvent:d.bookEventId,at:d.sourceUpdated,
    fetched:d.fetched,received:d.received,changes:[d.home.lastChange,d.away.lastChange],price:[d.home.price,d.away.price],
    homeTickets:d.home.tickets,homeMoney:d.home.handle,awayTickets:d.away.tickets,awayMoney:d.away.handle}};
}

export function selection(point:Point|null,side:Side|null){
  if(!point||!side)return null;
  const home=side==="home",tickets=home?point.homeTickets:point.awayTickets,money=home?point.homeMoney:point.awayMoney;
  return {tickets,money,gap:money-tickets,at:point.at,changed:point.changes?.[home?0:1]??null,dk:point.price?.[home?0:1]??null};
}
export function paperTest(eligible:boolean,qualifies:boolean,reason:string,feed:Feed,side:Side|null){
  const signal=selection(feed.point,side);
  const missing=!eligible||!signal;
  const screen=!missing&&qualifies&&signal.gap>0;
  return {missing,screen,why:!eligible?reason:!signal?feed.reason??"No verified split":!qualifies?reason:
    !screen?"Handle does not exceed tickets":"Clears the paper test"};
}
function originalCards(boards:any[]):Array<{id:string;price:number|null;side:Side;forecast:number|null;at:string;state:string}>{
  const seen=new Set<string>();
  return boards.flatMap(b=>b.evidence.data.cards.flatMap((c:any)=>{
    if(!c.id||seen.has(c.id))return [];
    seen.add(c.id);return [{id:c.id as string,price:c.price as number|null,side:c.side as Side,
      forecast:c.forecast as number|null,at:iso(ms(b.observed)),state:c.state as string}];
  }));
}

// Use the saved news forecast and a fixed gap test. Neither provider's
// percentages enter the other model's coefficients or manufacture a probability.
function frame(g:Game,d:any,books:Quote[],pl:Feed,pb:Feed,boards:any[],now:number,conflict:boolean){
  const c=compare(g,books,d.signals,null,conflict,now);
  const base=c.rows.find(r=>r.strategy==="news")!;
  const original=d.rows.find((r:any)=>r.strategy==="combined");
  const test=(f:Feed)=>paperTest(base.eligible,base.action==="BET",base.reason,f,c.side);
  return {game:g,at:iso(now),snapshot:d.snapshot as string|null,window:d.window as string,
    captured:d.captured as string|null,side:c.side,price:c.price,book:c.book,p:base.p,ev:base.ev,market:c.market,
    baseline:{missing:!base.eligible,screen:base.action==="BET",why:base.reason},
    original:{at:d.at as string,p:(original?.p??null) as number|null,action:original?.action==="BET"?"BET":"PASS"},
    cards:originalCards(boards),prop:{...pl,...test(pl)},play:{...pb,...test(pb)}};
}
export type SplitFrame=ReturnType<typeof frame>&{edge?:Edge};

export async function captureComparisons(q:MLQuery,now:number){
  const args=[iso(now),iso(now+245*minute)];
  const decisions=(await q(`SELECT e.*,to_jsonb(s) AS snap,a.status AS funding
    FROM ml_trial_events e LEFT JOIN odds_api_snapshots s ON s.id=(e.evidence#>>'{data,snapshot}')::bigint
      AND s.sport=e.sport AND s.commence_time=e.kickoff
    LEFT JOIN odds_api_calls a ON a.plan_key=s.plan_key AND a.sport=e.sport
    WHERE e.sport IN ('nba','nfl','nhl') AND e.kind='decision' AND e.kickoff>$1 AND e.kickoff<=$2
      AND e.observed BETWEEN $1::timestamptz-interval '10 minutes' AND $1 AND e.stored<=$1
      AND e.evidence#>>'{data,version}'=CASE WHEN e.sport='nhl' THEN $4 ELSE $3 END
      ORDER BY e.observed,e.id`,[...args,version,modelVersion("nhl")])).rows;
  if(!decisions.length)return;
  const history=(await q(`SELECT DISTINCT sport,event_id,commence_time,home_team,away_team FROM odds_api_snapshots
    WHERE sport IN ('nba','nfl','nhl') AND captured_at<=$1 AND commence_time BETWEEN
    $1::timestamptz-interval '24 hours' AND $2::timestamptz+interval '24 hours'`,args)).rows;
  const sources=(await q(`SELECT * FROM ml_trial_events WHERE sport IN ('nba','nfl','nhl') AND kind IN ('board','split')
    AND kickoff BETWEEN $1::timestamptz-interval '24 hours' AND $2::timestamptz+interval '24 hours'
    AND observed<=$1 AND stored<=$1 ORDER BY observed,id`,args)).rows;
  const available=(await q("SELECT to_regclass('ml_propline_checks') IS NOT NULL AS ready")).rows[0]?.ready;
  const checks=available?(await q(`SELECT * FROM ml_propline_checks WHERE sport IN ('nba','nfl')
    AND cutoff BETWEEN $1::timestamptz-interval '10 minutes' AND $2 AND checked<=$1 AND stored<=$1`,args)).rows:[];
  for(const e of decisions){
    const d=e.evidence.data,s=e.snap,g:Game={...e.evidence.game,event:d.event};
    if(g.sport==="nhl"&&!d.signals?.hockey?.id)continue;
    if(!g.event||!s||!d.captured||e.funding!=="ok"||!["early","close"].includes(d.slot)||
      g.sport!==e.sport||e.fixture!==fixtureKey(g)||s.event_id!==g.event||ms(s.captured_at)!==ms(d.captured)||
      ms(d.captured)>ms(e.observed)||!fresh(d.captured,now,10)||
      !sameTeams(g,{sport:s.sport,home:s.home_team,away:s.away_team,start:g.start}))continue;
    if(history.some(h=>{
      const other={sport:h.sport,home:h.home_team,away:h.away_team,start:iso(ms(h.commence_time)),event:h.event_id};
      return other.sport===g.sport&&(other.event===g.event?!sameGame(other,g):
        sameTeams(other,g)&&etDay(ms(other.start))===etDay(ms(g.start)));
    }))continue;
    const siblings=sources.filter(r=>sameTeams(g,r.evidence.game)&&etDay(ms(g.start))===etDay(ms(r.kickoff)));
    const boards=siblings.filter(r=>r.kind==="board");
    const starts=new Set(boards.map(b=>ms(b.kickoff)));
    const cutoff=Math.min(ms(g.start),...Array.from(starts),d.cutoff?ms(d.cutoff):Infinity);
    // An earlier verified kickoff applies to every copy of the game. An
    // exact provider match cannot override an already frozen identity veto.
    if(!Number.isFinite(cutoff)||d.hardConflict===true||ms(d.captured)>=cutoff)continue;
    const offset=ms(g.start)-cutoff;
    if(now>=cutoff||starts.size>1||boards.some(b=>ms(b.kickoff)>ms(g.start))||
      (offset!==0&&!(g.sport==="nba"&&offset===10*minute)))continue;
    const row=checks.find(r=>r.sport===g.sport&&r.odds_event===g.event&&r.capture_window===d.slot);
    let pl=g.sport==="nhl"?unavailable("NHL uses Playbook only"):propPoint(row,g as VendorGame,s,cutoff,now);
    // An NBA board ten minutes earlier must be verified by a matching capture.
    if(offset&&!pl.point)continue;
    if(pl.point&&checks.some(r=>r!==row&&r.sport===g.sport&&r.odds_event===g.event&&r.reason==="captured"&&
      (r.evidence.eventId!==row.evidence.eventId||r.evidence.bookEventId!==row.evidence.bookEventId||
       r.evidence.providerStart!==row.evidence.providerStart)))pl=unavailable("PropLine event changed");
    const playRows=siblings.filter(r=>r.kind==="split"&&r.fixture===e.fixture);
    const pb=new Set(playRows.map(r=>r.evidence.data.event)).size>1?unavailable("Playbook event changed"):
      playbookPoint(playRows.at(-1),g,now);
    const books=quotes(g,s.bookmakers,ms(d.captured),now);
    const conflict=boards.some(b=>b.evidence.data.conflict)||
      d.rows.some((r:any)=>r.reason==="Conflicting sides or game identities")&&(!offset||!pl.point);
    const data:SplitFrame=frame(g,d,books,pl,pb,boards,now,conflict);
    if(data.side!==d.side||data.book!==d.book||data.price!==d.price)continue;
    const id=createHash("sha256").update(JSON.stringify([auditVersion,e.id,row?.id,playRows.at(-1)?.id,
      boards.at(-1)?.id])).digest("hex");
    const past=(await q(`SELECT id,evidence FROM ml_split_audits WHERE sport=$1 AND version=$2
      AND fixture=$3 AND observed<=$4 ORDER BY observed DESC,stored DESC,id`,
      [g.sport,auditVersion,e.fixture,iso(now)])).rows;
    if(past.some(r=>r.id===id))continue;
    const early=past.find(r=>r.evidence.window==="early");
    data.edge=evaluate({fixture:e.fixture,event:g.event,snapshot:data.snapshot,at:data.at,captured:data.captured,
      cutoff:iso(cutoff),window:data.window,books,side:data.side,price:data.price,market:data.market,p:data.p,
      eligible:!data.baseline.missing,screen:data.baseline.screen,why:data.baseline.why,
      news:playerNews(d.signals),prop:pl.point,play:pb.point},
      savedInput(early?.evidence.edge),savedInput(past[0]?.evidence.edge));
    await q(`INSERT INTO ml_split_audits(id,version,sport,fixture,decision,observed,cutoff,evidence)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8::jsonb WHERE clock_timestamp()<$7::timestamptz
      AND clock_timestamp()<=$9::timestamptz+interval '10 minutes' ON CONFLICT DO NOTHING`,
      [id,auditVersion,g.sport,e.fixture,e.id,iso(now),iso(cutoff),JSON.stringify(data),d.captured]);
  }
}

// This job never requests prices, news or provider data and never writes
// to the original events, results, public policy or either provider's ledger.
export function reportFrames(rows:SplitFrame[]){
  const games=new Map<string,SplitFrame[]>();
  for(const r of rows){
    const key=fixtureKey(r.game);
    if(!games.has(key))games.set(key,[]);
    games.get(key)!.push(r);
  }
  return Array.from(games.values(),frames=>{
    const first=frames[0],last=frames[frames.length-1];
    function feed(key:"prop"|"play"){
      const f=last[key],current=selection(f.point,last.side);
      const prior=frames.find(x=>x.window==="early"&&x[key].point);
      const p=prior?.[key].point;
      const early=selection(p??null,last.side);
      const delta=last.window==="late"&&prior?.game.event===last.game.event&&p&&current&&early&&
        p.event===f.point?.event&&p.bookEvent===f.point?.bookEvent&&ms(early.at)<ms(current.at)?
        {tickets:current.tickets-early.tickets,money:current.money-early.money}:null;
      return {current,delta,screen:f.screen,why:f.why,missing:f.missing};
    }
    return {game:last.game,first:{side:first.side,price:first.price,...first.original},
      checks:frames.length,at:last.at,window:last.window,side:last.side,price:last.price,book:last.book,
      cards:last.cards,p:last.p,baseline:last.baseline,prop:feed("prop"),play:feed("play"),edge:edgeView(last.edge)};
  }).reverse();
}
export function registerAudit(app:Express,q:MLQuery,ready:()=>boolean){
  app.get("/api/owner/moneyline/split-audit",requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    const sport=req.query.sport;
    if(sport!=="nba"&&sport!=="nfl"&&sport!=="nhl")return res.sendStatus(400);
    if(!ready())return res.sendStatus(503);
    try{
      const {rows}=await q(`SELECT evidence FROM ml_split_audits WHERE sport=$1 AND version=$2
        AND cutoff>now()-interval '7 days' ORDER BY observed,stored,id`,[sport,auditVersion]);
      return res.json(reportFrames(rows.map(r=>r.evidence)));
    }catch{return res.sendStatus(503);}
  });
}
export function startSplitAudit(app:Express){
  let busy=false,ready=false;
  registerAudit(app,db.query,()=>ready);
  if(!enabled())return;
  async function run(){
    if(busy)return;
    busy=true;
    try{
      if(!ready){for(const ddl of auditDDL)await db.query(ddl);ready=true;}
      await captureComparisons(db.query,Date.now());
    }catch{console.warn("[Split audit] Comparison delayed");}
    finally{busy=false;}
  }
  setTimeout(run,25000).unref();
  setInterval(run,minute).unref();
}
