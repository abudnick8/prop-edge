import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { BestBet } from "../shared/best-bets-board";

const finite = (n: unknown) => typeof n === "number" && Number.isFinite(n) ? n : null;
const pct = (n: unknown) => finite(n) !== null && Number(n) >= 0 && Number(n) <= 100 ? Number(n) : null;
const price = (n: unknown) => n != null && Number.isInteger(Number(n)) && Math.abs(Number(n)) >= 100 ? Number(n) : null;

/** Source fields are trusted server feed data, never a visitor-submitted card. */
export function originalPick(b: BestBet, data: Record<string, any>, now: number, opts: { allowStarted?: boolean } = {}) {
  const q = b.grade;
  if (!q) return null;
  const games: any[] = Array.isArray(data.lm) ? data.lm : data.lm?.games ?? [];
  const game = q.kind === "team" ? games.find(g => g.id === q.gameId)
    : q.kind === "pow" ? games.find(g => b.matchup === g.awayTeam+" @ "+g.homeTeam && Date.parse(g.gameTime) === Date.parse(b.gameTime ?? "")) : undefined;
  const hitter = q.kind === "bts" ? data.bts?.picks?.find((p:any) => (p.playerId ?? p.name) === (q.playerId ?? q.name)) : null;
  const kickoff = hitter ? finite(hitter.game?.gameStartMs) : Date.parse(b.gameTime ?? "");
  if (!kickoff || !Number.isFinite(kickoff)) return null;
  if (!opts.allowStarted && (kickoff <= now || game?.finalScore || game && !["scheduled","pregame","pre","not_started"].includes(String(game.status).toLowerCase()))) return null;
  const gameTime = new Date(kickoff).toISOString();
  const day = new Date(kickoff).toLocaleDateString("en-CA", { timeZone:"America/Chicago" });
  const market = q.kind === "bts" ? "hits" : q.market;
  const side = q.kind === "bts" ? "over" : q.side ?? q.pickSide?.toLowerCase();
  const athlete = q.playerId ?? q.playerName ?? q.name ?? null;
  // Weekly slot, strategy rank, quote, and changing line are not identity.
  const event = q.gameId ?? q.fixtureId ?? hitter?.game?.gamePk ?? (hitter ? hitter.game?.matchup && hitter.game.matchup+"|"+gameTime : b.matchup && (q.week??day)+"|"+b.matchup);
  if (!event || !market || !side) return null;
  const id = "bp_"+createHash("sha256").update(JSON.stringify([b.sport,q.kind,event,market,side,athlete])).digest("hex");
  const line = q.kind === "bts" ? 0.5 : finite(q.line);
  // A reviewed trial quote references the private, timestamped split event by
  // decision ID. Do not attribute a split from another source to this offer.
  const mk = b.mlQuote ? null : game?.[market === "ml" ? "moneyline" : market];
  const keys = market === "total" ? ["over","under"] : ["away","home"];
  const ticketSplit = mk ? Object.fromEntries(keys.map(k => [k,pct(mk[k+"Public"])])) : null;
  const row = q.kind === "prop" ? data.props?.rows?.find((r:any) => "prop-"+r.id === b.id && r.pickSide === q.pickSide) : null;
  let american = price(b.odds);
  let priceSource:string|null = american === null ? null : q.kind==="team" ? "Line Movement board" : b.source;
  if (b.mlQuote && american===b.mlQuote.price) priceSource=b.mlQuote.book;
  if (row && row.onDraftKings) { american = price(row.priceAmerican); priceSource = american === null ? null : "DraftKings"; }
  if (american === null && game && (market === "spread" || market === "total")) {
    for (const book of game.sourceCheck?.books ?? []) {
      const points = market === "total" ? finite(book.total) : finite(book.awaySpread) === null ? null : book.awaySpread*(side==="away"?1:-1);
      if (points === null || points !== line) continue;
      american = price(book[side+(market==="total"?"Odds":"SpreadOdds")]);
      if (american !== null) { priceSource = book.book; break; }
    }
  }
  return { id, event, sport:b.sport, source:b.source, pick:b.pick, matchup:b.matchup, market, side, athlete,
    line, priceAmerican:american, priceSource, ticketSplit:ticketSplit && Object.values(ticketSplit).some(v=>v!==null) ? ticketSplit : null,
    splitSource:ticketSplit && Object.values(ticketSplit).some(v=>v!==null) ? "Action Network" : null,
    spreadContext:!b.mlQuote && game?.spread ? { open:finite(game.spread.open), current:finite(game.spread.current), awayTicketPct:pct(game.spread.awayPublic), homeTicketPct:pct(game.spread.homePublic) } : null,
    capturedAt:new Date(now).toISOString(), gameTime, day };
}
export type OriginalPick = NonNullable<ReturnType<typeof originalPick>> & { card?: BestBet };
type Query = (sql:string, params:any[])=>Promise<{rows:any[]}>;

/** One unique key per immutable observation. No UPDATE path, including across replicas. */
export class EvidenceStore {
  constructor(private dir:string, private query?:Query) {}
  async put(row:OriginalPick) {
    if(Date.parse(row.gameTime)<=Date.now()) return null;
    if(this.query) {
      const r=await this.query("INSERT INTO best_bet_originals (id,game_day,evidence) SELECT $1,$2::date,$3::jsonb WHERE clock_timestamp() < $4::timestamptz ON CONFLICT (id) DO NOTHING RETURNING id",[row.id,row.day,JSON.stringify(row),row.gameTime]);
      return r.rows.length ? row : this.get(row.id);
    }
    await fs.mkdir(this.dir,{recursive:true});
    const tmp=path.join(this.dir,randomUUID()+".tmp");
    try {
      await fs.writeFile(tmp,JSON.stringify(row),{flag:"wx",flush:true});
      if(Date.parse(row.gameTime)<=Date.now()) return null;
      await fs.link(tmp,path.join(this.dir,row.id+".json"));
      return row;
    } catch(e:any) { if(e.code==="EEXIST") return this.get(row.id); throw e; }
    finally { await fs.rm(tmp,{force:true}); }
  }
  async get(id:string):Promise<OriginalPick|null> {
    if(!/^bp_[a-f0-9]{64}$/.test(id)) return null;
    if(this.query) { const r=await this.query("SELECT evidence FROM best_bet_originals WHERE id=$1",[id]); return r.rows[0]?.evidence ?? null; }
    try { return JSON.parse(await fs.readFile(path.join(this.dir,id+".json"),"utf8")); } catch(e:any) { if(e.code==="ENOENT") return null; throw e; }
  }
  /** Originals whose game day is between from and to (inclusive, YYYY-MM-DD). */
  async range(from:string,to:string):Promise<OriginalPick[]> {
    if(this.query) { const r=await this.query("SELECT evidence FROM best_bet_originals WHERE game_day BETWEEN $1::date AND $2::date ORDER BY id",[from,to]); return r.rows.map(x=>x.evidence); }
    const files=await fs.readdir(this.dir).catch((e:any)=>{if(e.code==="ENOENT")return [];throw e;});
    const rows=await Promise.all(files.filter(x=>x.endsWith(".json")).map(x=>this.get(x.slice(0,-5))));
    return rows.filter((x):x is OriginalPick=>!!x && x.day>=from && x.day<=to);
  }
  async day(day:string):Promise<OriginalPick[]> {
    if(this.query) { const r=await this.query("SELECT evidence FROM best_bet_originals WHERE game_day=$1::date ORDER BY id",[day]); return r.rows.map(x=>x.evidence); }
    const files=await fs.readdir(this.dir).catch((e:any)=>{if(e.code==="ENOENT")return [];throw e;});
    const rows=await Promise.all(files.filter(x=>x.endsWith(".json")).map(x=>this.get(x.slice(0,-5))));
    return rows.filter((x):x is OriginalPick=>x?.day===day);
  }
}
