import type { Express } from "express";
import { requireOwner } from "./middleware";
import { originalPick, type OriginalPick, type EvidenceStore } from "./pick-evidence";
import type { BestBet } from "../shared/best-bets-board";

type Query = (sql:string, args:any[])=>Promise<{rows:any[]}>;
const url = "/api/best-bets/owner/robinhood";
const minute = 60000;
export const ddl = `CREATE TABLE IF NOT EXISTS best_bet_rh_quotes (
  seq BIGSERIAL PRIMARY KEY, pick_id TEXT NOT NULL REFERENCES best_bet_originals(id),
  received TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), reading JSONB NOT NULL,
  UNIQUE(pick_id,received))`;

// Echo the exact original terms, including the line (not part of the permanent ID).
export function terms(o:OriginalPick) {
  const {id,event,sport,matchup,pick,market,side,athlete,line,gameTime,capturedAt} = o;
  return {id,event,sport,matchup:matchup??null,pick,market,side,athlete,line,gameTime,capturedAt};
}
export function windows(o:ReturnType<typeof terms>, at:number) {
  const left = (Date.parse(o.gameTime)-at)/minute;
  const age = (at-Date.parse(o.capturedAt))/minute;
  if (!(left>0 && age>=0)) return [];
  return [age<=2 && "Issue", left<=60 && left>58 && "60m", left<=5 && left>3 && "5m"].filter(Boolean);
}
const cents = (x:unknown) => typeof x==="number" && x>=0 && x<100 &&
  Math.abs(x*100-Math.round(x*100))<1e-8;

export function reading(o:OriginalPick, book:OriginalPick, input:any, now:number) {
  const target = terms(o);
  if (!input || input.confirmed!==true || !o.matchup || !o.side ||
      (o.line==null && o.market!=="ml") ||
      Object.entries(target).some(([k,v])=>input.target?.[k]!==v) ||
      book.id!==o.id || book.gameTime!==o.gameTime || book.line!==o.line ||
      book.source!==o.source || book.matchup!==o.matchup ||
      !(Date.parse(o.capturedAt)<=now && now<Date.parse(o.gameTime)) ||
      !(Date.parse(book.capturedAt)<=now && now-Date.parse(book.capturedAt)<2*minute)) return null;
  const {bid,ask,fee,venue,contract,outcome} = input;
  if (![bid,ask,fee].every(cents) || bid>ask || ask<=0 ||
      !["Rothera","CDNA","Kalshi"].includes(venue) || !["Yes","No"].includes(outcome) ||
      typeof contract!=="string" || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,119}$/.test(contract)) return null;
  const cost = (Math.round(ask*100)+Math.round(fee*100))/100;
  const a = book.priceAmerican;
  const bookPct = a ? (a<0 ? -100*a/(100-a) : 10000/(100+a)) : null;
  return {target,source:"Robinhood · owner reported",venue,contract,outcome,bid,ask,fee,cost,
    originalAmerican:o.priceAmerican,bookAmerican:a,bookSource:book.priceSource,bookAt:book.capturedAt,
    bookPct, savings:bookPct===null ? null : bookPct-cost};
}

export async function append(query:Query, r:NonNullable<ReturnType<typeof reading>>) {
  const result = await query(`WITH stamp AS (SELECT clock_timestamp() AS t)
    INSERT INTO best_bet_rh_quotes(pick_id,reading,received)
    SELECT $1,$2::jsonb,t FROM stamp WHERE t < $3::timestamptz
      AND t >= $4::timestamptz
      AND t < $5::timestamptz + interval '2 minutes'
    RETURNING received`,[r.target.id,JSON.stringify(r),r.target.gameTime,r.target.capturedAt,r.bookAt]);
  return result.rows.length===1;
}

// Latest receipt, never best retrospective ask. One $1 binary contract, held to
// settlement. No projection for a push, missing result or ambiguous settlement.
export function summarize(rows:any[], result?:string) {
  const history = rows.map(({reading,received})=>({...reading,received,
    checkpoints:windows(reading.target,new Date(received).getTime())}));
  const last = history[0];
  const net = last && (result==="won" || result==="lost")
    ? Math.round(((result==="won"?100:0)-last.cost)*100)/100 : null;
  return {history,net};
}

export function registerPhaseC(app:Express, store:EvidenceStore, query:Query,
  lookup:(id:string)=>Record<string,any>|undefined) {
  let live = new Map<string,OriginalPick>();
  let ready = false;
  app.all(url,requireOwner,async(req,res)=>{
    res.set("Cache-Control","private, no-store");
    try {
      if (!ready) { await query(ddl,[]); ready=true; }
      if (req.method==="POST") {
        const id = req.body?.target?.id;
        const o = typeof id==="string" && live.has(id) ? await store.get(id) : null;
        const b = live.get(id);
        const r = o && b && reading(o,b,req.body,Date.now());
        if (!r || !await append(query,r)) return void res.status(409).json({error:"Invalid or closed quote"});
        return void res.status(201).json({saved:true});
      }
      if (req.method!=="GET") return void res.sendStatus(405);
      const rows = (await query(`SELECT pick_id,received,reading FROM best_bet_rh_quotes
        WHERE received >= now()-interval '30 days' ORDER BY received DESC,seq DESC`,[])).rows;
      const groups = new Map<string,any[]>();
      for (const row of rows) {
        if (!groups.has(row.pick_id)) groups.set(row.pick_id,[]);
        groups.get(row.pick_id)!.push(row);
      }
      const snapshot = live;
      const originals = new Map<string,OriginalPick>();
      if (snapshot.size) {
        const saved = await query("SELECT evidence FROM best_bet_originals WHERE id=ANY($1::text[])",[Array.from(snapshot.keys())]);
        for (const row of saved.rows) originals.set(row.evidence.id,row.evidence);
      }
      const now = Date.now();
      const ids = Array.from(new Set(Array.from(originals.keys()).concat(Array.from(groups.keys()))));
      const cards = ids.map(id=>{
        const past = groups.get(id)??[];
        const saved = originals.get(id);
        const o = saved ? terms(saved) : past[0].reading.target;
        const b = snapshot.get(id);
        const open = !!b && b.source===saved?.source && b.line===o.line && b.gameTime===o.gameTime && b.matchup===o.matchup &&
          !!o.matchup && (o.line!=null || o.market==="ml") &&
          now-Date.parse(b.capturedAt)<2*minute && now<Date.parse(o.gameTime);
        const result = now>=Date.parse(o.gameTime) ? lookup(id)?.result : undefined;
        return {target:o,open,due:open?windows(o,now):[],...summarize(past,result)};
      });
      res.json({cards});
    } catch { res.status(503).json({error:"Robinhood journal unavailable"}); }
  });
  return (bets:BestBet[], candidates:BestBet[], data:Record<string,any>, now:number)=>{
    live = new Map();
    try {
      const ids = new Set(bets.filter(b=>!b.privateTracking && b.status?.state!=="started").map(b=>b.permanentId));
      const next = new Map<string,OriginalPick>(), seen = new Set<string>();
      for (const c of candidates) {
        if (c.privateTracking) continue;
        const b = originalPick(c,data,now);
        if (!b || !ids.has(b.id)) continue;
        if (seen.has(b.id)) next.delete(b.id);
        else next.set(b.id,b);
        seen.add(b.id);
      }
      live=next;
    } catch { /* Fail closed without interrupting publication. */ }
  };
}
