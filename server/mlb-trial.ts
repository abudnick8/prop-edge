import { createHash } from "node:crypto";
import {evaluate,savedInput} from "./ml-favorite-edge";
import { db } from "./db";
import { enabled, fixtureKey, iso, minute, type MLQuery } from "./ml-evidence";
import { quotes, retailMarket, type Quote } from "./ml-model";
import { officialGame, sameTeams, type Game } from "./ml-propline-match";
import { etDay, splitSchedule } from "./odds-snapshots";
import { windowAt } from "./ml-runner";
import { baseballComparison, linkedSplit, mlbVersion, settlement, sharpHome } from "./mlb-trial-model";
import { baseballInputs, cached, feedUrl, gamePlayers, scheduleUrl, type Read } from "./mlb-trial-feeds";

// Separate ledger: no MLB data can enter pregame-v1 grading or promotion.
export const baseballDDL=[
  `CREATE TABLE IF NOT EXISTS mlb_trial_frames (
    id text PRIMARY KEY, game_pk int NOT NULL, fixture text NOT NULL, event text NOT NULL, version text NOT NULL,
    observed timestamptz NOT NULL, kickoff timestamptz NOT NULL, evidence jsonb NOT NULL,
    stored timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK(observed<kickoff AND stored<kickoff))`,
  `CREATE INDEX IF NOT EXISTS mlb_trial_game ON mlb_trial_frames(game_pk,observed)`,
  `CREATE TABLE IF NOT EXISTS mlb_trial_grades (
    game_pk int PRIMARY KEY, status text NOT NULL CHECK(status IN ('final','review')),
    evidence jsonb NOT NULL, graded timestamptz NOT NULL DEFAULT clock_timestamp())`,
  `CREATE OR REPLACE FUNCTION mlb_trial_lock() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'MLB trial is insert-only'; END $$`,
  ...["mlb_trial_frames","mlb_trial_grades"].map(table=>
    `CREATE OR REPLACE TRIGGER mlb_trial_lock BEFORE UPDATE OR DELETE OR TRUNCATE ON `+table+
    " FOR EACH STATEMENT EXECUTE FUNCTION mlb_trial_lock()")
];
const time=(t:string|Date)=>+new Date(t);
const asGame=(r:any):Game=>({sport:"mlb",event:r.event_id,away:r.away_team,home:r.home_team,start:iso(time(r.commence_time))});
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const match=(schedule:any,pk:number)=>{
  const rows=Array.isArray(schedule?.dates)?schedule.dates.flatMap((d:any)=>d.games??[]).filter((g:any)=>g.gamePk===pk):[];
  return rows.length===1?rows[0]:null;
};
const same=(a:any,b:any)=>JSON.stringify(a)===JSON.stringify(b);
export function afterChange(books:Quote[],changedAt:number|null){
  return changedAt==null?books:books.filter(b=>time(b.updated)>changedAt);
}
export async function baseballWindows(q:MLQuery,now:number,read:Read=cached,schedule:Game[]=splitSchedule(now)){
  const args=[iso(now),iso(now+245*minute)];
  const snaps=(await q(`SELECT s.* FROM odds_api_snapshots s JOIN odds_api_calls a USING(plan_key)
    WHERE s.sport='mlb' AND a.status='ok' AND a.sport='mlb' AND s.commence_time>$1 AND s.commence_time<=$2
      AND s.captured_at<=$1 ORDER BY s.captured_at DESC,s.id DESC`,args)).rows;
  const games=new Map<string,Game>();
  const index=[...schedule.filter(g=>g.sport==="mlb"),...snaps.map(asGame)];
  for(const g of index)if(g.event&&Date.parse(g.start)>now&&Date.parse(g.start)<=now+245*minute)games.set(fixtureKey(g),g);
  if(!games.size)return;
  const frames=(await q("SELECT * FROM mlb_trial_frames WHERE kickoff>$1 AND kickoff<=$2 ORDER BY observed DESC,id",args)).rows;
  const hasSplits=(await q("SELECT to_regclass('ml_propline_checks') IS NOT NULL AS ready")).rows[0]?.ready;
  const splits=hasSplits?(await q(`SELECT id,reason,evidence,odds_event FROM ml_propline_checks WHERE sport='mlb'
    AND cutoff>$1 AND cutoff<=$2 AND checked<=$1 AND reason='captured'`,args)).rows:[];
  const boards=(await q(`SELECT id,fixture,evidence FROM ml_trial_events WHERE sport='mlb' AND kind='board'
    AND kickoff>$1 AND kickoff<=$2 AND observed<=$1 ORDER BY observed DESC,id`,args)).rows;
  const slates=new Map<string,any>();
  for(const [fixture,g] of Array.from(games.entries())){
    const start=Date.parse(g.start),day=etDay(start);
    const prior=frames.find(r=>r.fixture===fixture&&r.version===mlbVersion);
    const odds=snaps.filter(r=>r.event_id===g.event&&fixtureKey(asGame(r))===fixture&&
      r.bookmakers?.some((b:any)=>b?.markets?.some((m:any)=>m?.key==="h2h")));
    const snap=odds[0],captured=snap?time(snap.captured_at):undefined;
    const slot=windowAt(start,now,captured);
    if(!slot&&!prior)continue;
    if(!slates.has(day))slates.set(day,await read(scheduleUrl(day),.5).catch(()=>null));
    const slate=slates.get(day);
    const official=officialGame(g,slate);
    if(!official||official.gameType!=="R")continue;
    const game=match(slate,official.gamePk);
    if(!game||game.scheduledInnings!==9)continue;
    const players=gamePlayers(game),last=prior?.evidence?.data;
    const changed=!!last&&!same(players.starters,last.players.starters);
    const lineupChange=!!last&&!same(players.lineups,last.players.lineups);
    const live=slot==="early"||slot==="close";
    const part=slot?.startsWith("early")?"early":slot?"late":last?.window;
    if(!live&&!changed&&!lineupChange&&(!slot||part===last?.window))continue;
    const board=boards.find(b=>b.fixture===fixture);
    const split=live?splits.find(r=>r.odds_event===g.event&&r.evidence.odds?.snapshot===String(snap.id)):null;
    const token=hash([mlbVersion,official.gamePk,part,live?String(snap.id):"missing",players,split?.id??null]);
    // Always compare to the latest check. A -> B -> A is a new starter
    // change, while parallel workers seeing the same transition share an ID.
    const retry=last?.token===token;
    if(retry&&(!last.retryable||last.retry>=2||now-time(prior.observed)<2*minute))continue;
    const id="mlb:"+official.gamePk+":"+hash([token,prior?.id??null]);
    const conflict=!!board?.evidence.data.conflict||index.some(o=>o.event===g.event?fixtureKey(o)!==fixture:fixtureKey(o)===fixture)||
      frames.some(r=>(r.game_pk===official.gamePk||r.event===g.event||r.fixture===fixture)&&
        (r.game_pk!==official.gamePk||r.event!==g.event||r.fixture!==fixture));
    if(conflict)continue;
    // A changed starter invalidates the prior quote even when it is young.
    // Do not reuse the old price on a later tick with a newer split.
    const changedAt=changed?Date.now():last?.changedAt??null;
    const preliminary=live?afterChange(quotes(g,snap.bookmakers,captured!,now),changedAt):[];
    const block=changedAt!=null&&(!captured||captured<=changedAt||!retailMarket(preliminary))?"Starter changed. Wait for a new price and player check":
      !live?"No fresh full-game moneyline in this window":null;
    const info=!block&&retailMarket(preliminary)?await baseballInputs(game,now,read).catch(()=>null):null;
    const at=Date.now();
    if(at>=start)continue;
    const books=live?afterChange(quotes(g,snap.bookmakers,captured!,at),changedAt):[];
    const source=split?linkedSplit(split,official,g,String(snap.id),books,at):null;
    const c=baseballComparison(books,info,source,at,block);
    const retryable=!!(!block&&retailMarket(books)&&(!info||info.reason)&&players.lineups.every(l=>l.length===9));
    const delta=(k:"market"|"sharp")=>last?.[k]!=null&&c[k]!=null?c[k]!-(last.side===c.side?last[k]:1-last[k]):null;
    const early=frames.find(r=>r.fixture===fixture&&r.game_pk===official.gamePk&&r.version===mlbVersion&&
      r.evidence.data.window==="early"&&r.evidence.data.edge?.read);
    const form=c.rows.find(r=>r.strategy==="form")!;
    const prop=source&&split?.evidence.eventId&&split.evidence.bookEventId?{
      event:String(split.evidence.eventId),bookEvent:split.evidence.bookEventId,at:source.providerTime,
      homeTickets:source.tickets,homeMoney:source.money,awayTickets:source.awayTickets,awayMoney:source.awayMoney}:null;
    const edge=evaluate({fixture,event:g.event,snapshot:live?String(snap.id):null,at:c.at,
      captured:live?iso(captured!):null,cutoff:g.start,window:part,books,side:c.side,price:c.price,
      market:c.market,p:form.p,eligible:form.eligible,screen:form.screen,why:form.reason,prop,play:null,
      news:{checked:info?.checked??null,status:[],starters:JSON.stringify(players.starters),
        lineups:JSON.stringify(players.lineups)}},savedInput(early?.evidence.data.edge),savedInput(last?.edge));
    const data={...c,edge,players,changedAt,token,retryable,retry:retry?last.retry+1:0,
      window:part,slot,prior:prior?.id??null,captured:live?iso(captured!):null,
      snapshot:live?String(snap.id):null,boardId:board?.id??null,originals:board?.evidence.data.cards??[],
      marketMove:delta("market"),sharpMove:delta("sharp")};
    await q(`INSERT INTO mlb_trial_frames(id,game_pk,fixture,event,version,observed,kickoff,evidence)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8::jsonb WHERE clock_timestamp()<$7::timestamptz
      ON CONFLICT DO NOTHING`,[id,official.gamePk,fixture,g.event,mlbVersion,iso(at),g.start,JSON.stringify({game:g,official,data})]);
  }
}

export async function gradeBaseball(q:MLQuery,now:number,read:Read=cached){
  const pending=(await q(`SELECT DISTINCT ON(f.game_pk) f.* FROM mlb_trial_frames f
    LEFT JOIN mlb_trial_grades r ON r.game_pk=f.game_pk WHERE r.game_pk IS NULL
    AND f.kickoff BETWEEN $1 AND $2 ORDER BY f.game_pk,f.observed`,[iso(now-30*1440*minute),iso(now-90*minute)])).rows;
  for(const row of pending){
    const ref=row.evidence,day=etDay(time(row.kickoff));
    const g=match(await read(scheduleUrl(day),1),row.game_pk);
    if(!g)continue;
    const feed=g.status?.detailedState==="Final"?await read(feedUrl(row.game_pk),10):null;
    const outcome=settlement(g,ref,feed);
    if(outcome==="wait")continue;
    let evidence:any={reason:"Official status or identity requires review"};
    if(outcome!=="review"){
      const limit=Math.min(time(row.kickoff),time(outcome.first));
      const candidates=(await q(`SELECT s.* FROM odds_api_snapshots s JOIN odds_api_calls a USING(plan_key)
        WHERE s.sport='mlb' AND a.sport='mlb' AND a.status='ok' AND s.commence_time=$1 AND s.is_close AND s.captured_at<$2
        ORDER BY s.captured_at DESC`,[row.kickoff,iso(limit)])).rows.filter(s=>sameTeams(asGame(s),ref.game));
      const close=candidates[0];
      const unique=close?.event_id===row.event&&new Set(candidates.map(c=>c.event_id)).size===1;
      const t=unique?time(close.captured_at):0;
      const books=unique?quotes(ref.game,close.bookmakers,t,t):[];
      const sharp=sharpHome(books);
      const oldest=sharp==null?null:Math.min(...books.filter(b=>["pinnacle","circasports"].includes(b.book)).map(b=>time(b.updated)));
      evidence={...outcome,closeHome:sharp,closeAt:oldest==null?null:iso(oldest)};
    }
    await q(`INSERT INTO mlb_trial_grades(game_pk,status,evidence) VALUES($1,$2,$3::jsonb)
      ON CONFLICT DO NOTHING`,[row.game_pk,outcome==="review"?"review":"final",JSON.stringify(evidence)]);
  }
}

// Independent from Playbook and both existing league runners. The odds
// scheduler is still the only component that can fund a price snapshot.
export function startBaseballTrial(){
  if(!enabled())return;
  let busy=false,ready=false,lastGrade=0;
  async function run(){
    if(busy)return;
    busy=true;
    try{
      if(!ready){for(const ddl of baseballDDL)await db.query(ddl);ready=true;}
      await baseballWindows(db.query,Date.now());
    }catch{console.warn("[MLB trial] Pregame verification delayed");}
    finally{
      if(ready&&Date.now()-lastGrade>=15*minute){
        lastGrade=Date.now();
        try{await gradeBaseball(db.query,Date.now());}catch{console.warn("[MLB trial] Settlement delayed");}
      }
      busy=false;
    }
  }
  setTimeout(run,15000).unref();
  setInterval(run,minute).unref();
}
