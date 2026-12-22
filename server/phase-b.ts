import type { BestBet } from "../shared/best-bets-board";
import { americanOf, PASS_MARGIN, STRONG_MIN_PCT, unitsFor, recOf } from "../shared/best-bets-v2";
import { originalPick } from "./pick-evidence";
import { PROP_HELD_TRACKING } from "../shared/nfl-prop-rules";
import type { EdgeStudy } from "./edge-study";

// A parallel paper decision, never a selection input. No assumed prices.
export const MIN_SAMPLE = 100;
type Row = Pick<BestBet, "id" | "permanentId" | "sport" | "source" | "pick" | "grade" | "gameTime" | "odds" | "privateTracking"> & {
  loggedAt?: string; gradedAt?: string; result?: string; dropped?: boolean; boardStatus?: string;
};
const priceOf = (v: unknown) => /^[+−-]?\d+$/.test(String(v ?? "").trim()) ? americanOf(v) : null;
const required = (a: number) => a < 0 ? 100 * -a / (100 - a) : 10000 / (100 + a);
const round = (n: number) => Math.round(n * 100) / 100;

// Group only after resolving the price, including prices supplied by the line feed.
export function groupFor(b: Row, price: number) {
  const g = b.grade;
  const band = price < -200 ? "below -200" : price < 0 ? "-200 to -100" : "plus money";
  const strategy = b.source === "Verified Strategy" && g?.gameId
    ? b.id.replace(`vs-${g.gameId}-`, "") : b.source;
  const market = g?.kind === "bts" ? "1+ hit" : g?.market;
  const side = g?.kind === "prop" ? g.pickSide : market === "total" ? g?.side :
    market === "spread" ? (g?.line > 0 ? "+" : "") + g?.line : "";
  return [b.sport, strategy, market, side, band].filter(Boolean).join(" · ");
}

export function history(rows: Row[], now: number) {
  const groups = new Map<string, { wins: number; losses: number; units: number; cost: number }>();
  const seen = new Set<string>();
  for (const r of rows) {
    const id = r.permanentId, price = priceOf(r.odds);
    const start = Date.parse(r.gameTime ?? ""), graded = Date.parse(r.gradedAt ?? "");
    if (!id || seen.has(id) || r.dropped || r.privateTracking || !price || !r.grade ||
      r.boardStatus !== "recommended" || !["won","lost"].includes(r.result ?? "") ||
      !(Date.parse(r.loggedAt ?? "") < start && start <= graded && graded < now)) continue;
    seen.add(id);
    const key = groupFor(r, price);
    const s = groups.get(key) ?? { wins: 0, losses: 0, units: 0, cost: 0 };
    if (r.result === "won") s.wins++; else s.losses++;
    s.units += unitsFor(price, r.result!);
    s.cost += required(price);
    groups.set(key, s);
  }
  return groups;
}

export function compare(bets: BestBet[], candidates: BestBet[], data: Record<string, any>, rows: Row[], now: number) {
  const groups = history(rows, now);
  const quotes = new Map<string, ReturnType<typeof originalPick>>();
  for (const c of candidates) {
    if (c.privateTracking) continue;
    const q = originalPick(c, data, now);
    if (q) quotes.set(q.id, quotes.has(q.id) ? null : q);
  }
  const decisions = [];
  for (const b of bets) {
    const id = b.permanentId;
    if (!id || b.privateTracking || b.status?.state === "started" || !(Date.parse(b.gameTime ?? "") > now)) continue;
    const q = quotes.get(id);
    const same = q && q.gameTime === new Date(b.gameTime!).toISOString() &&
      q.line === (b.grade?.kind === "bts" ? 0.5 : b.grade?.line ?? null) && q.source === b.source;
    const price = same ? priceOf(q.priceAmerican) : null;
    const original = priceOf(b.odds);
    // Even a withdrawn card can show its saved-price cohort, never a new entry.
    const basis = price ?? original;
    const group = basis ? groupFor(b, basis) : null;
    const s = group ? groups.get(group) : undefined;
    const n = s ? s.wins + s.losses : 0;
    const hit = s ? 100 * s.wins / n : 0;
    const average = s ? s.cost / n : 0;
    const cost = price ? required(price) : null;
    const active = b.status?.state === "recommended";
    const reasons: string[] = [];
    if (!active) reasons.push(b.status?.state === "switched" ? "Side switched" : "Signal inactive");
    if (!original) reasons.push("Missing original price");
    if (!price) reasons.push(q && !same ? "Terms changed" : "No matching current quote");
    if (b.grade?.kind !== "bts" && !b.grade?.market) reasons.push("Unknown market");
    if (b.grade?.kind === "prop" && !b.grade.pickSide) reasons.push("Unknown prop side");
    if (b.grade?.kind === "prop" && PROP_HELD_TRACKING.includes(b.grade.market + "|" + b.grade.pickSide))
      reasons.push("Prop held in Tracking");
    if (b.priceGate === "PASS" || b.priceCheck?.verdict === "PASS" || /\bPASS\b/i.test(b.status?.text ?? ""))
      reasons.push("Existing PASS");
    if (["NBA","NFL"].includes(b.sport) && !b.reviewPR) reasons.push("Unreviewed price");
    if (b.source === "Verified Strategy" && !b.pregameVerified) reasons.push("Unverified strategy");
    if (b.tier === "Unverified" || b.source === "Daily Minimum") reasons.push("Not eligible");
    if (n < MIN_SAMPLE) reasons.push(`${n}/${MIN_SAMPLE} decisions`);
    if (s && hit < STRONG_MIN_PCT) reasons.push("Below 70%");
    if (s && hit <= average) reasons.push("Below historical break-even or tied");
    if (s && s.units <= 1e-9) reasons.push("No positive return");
    if (s && cost != null && hit < cost + PASS_MARGIN) reasons.push("Under 2 points above current cost");
    decisions.push({
      id, pick:b.pick, sport:b.sport, gameTime:b.gameTime!, at:new Date(now).toISOString(),
      line:b.grade?.kind === "bts" ? 0.5 : b.grade?.line ?? null,
      original, price, priceSource:price ? q?.priceSource : null, group, active,
      verdict:reasons.length ? "PASS" : "PAPER BET", reasons,
      live:s ? { w:s.wins, l:s.losses, hit:round(hit), units:round(s.units), breakEven:round(average) } : null,
      breakEven:cost == null ? null : round(cost),
      archive:b.record?.startsWith("Archive ") ? b.record.slice(8) : null,
    });
  }
  return decisions;
}

type Snapshot = ReturnType<typeof compare>[number];
type Query = (sql:string, args:any[]) => Promise<{rows:any[]}>;
const file = "best_bets_phase_b_v1.json";

// First pregame comparison per permanent ID wins across retries, restarts and
// concurrent workers. Existing data wins on duplicate JSON keys (right operand).
export class PhaseB {
  private first = new Map<string, Snapshot>();
  private loaded = false;
  private busy = false;
  private delayed = false;
  private current: Snapshot[] = [];
  private at = 0;
  constructor(private rows:()=>Row[], private query:Query, private capture:boolean,private study?:EdgeStudy) {}

  async observe(bets:BestBet[], candidates:BestBet[], data:Record<string,any>, now:number) {
    try {
      const log=this.rows();
      this.current = compare(bets,candidates,data,log,now);
      if(this.capture&&this.study)void this.study.observe(bets,candidates,data,log,now);
      this.at = now;
      if (!this.capture || this.busy) return;
      this.busy = true;
      try {
        if (!this.loaded) {
          const r = await this.query("SELECT content FROM ml_data_store WHERE filename=$1",[file]);
          this.first = new Map(Object.entries(JSON.parse(r.rows[0]?.content ?? "{}")));
          this.loaded = true;
        }
        const fresh = this.current.filter(c => !this.first.has(c.id) && Date.parse(c.gameTime) > Date.now());
        if (fresh.length) {
          const r = await this.query(`INSERT INTO ml_data_store (filename,content,updated_at)
            SELECT $1, jsonb_object_agg(key,value)::text, NOW() FROM jsonb_each($2::jsonb)
            WHERE (value->>'gameTime')::timestamptz > clock_timestamp() HAVING count(*) > 0
            ON CONFLICT (filename) DO UPDATE SET
              content=(EXCLUDED.content::jsonb || ml_data_store.content::jsonb)::text, updated_at=NOW()
            RETURNING content`, [file, JSON.stringify(Object.fromEntries(fresh.map(c=>[c.id,c])))]);
          if (r.rows.length) this.first = new Map(Object.entries(JSON.parse(r.rows[0].content)));
        }
        this.delayed = false;
      } finally { this.busy = false; }
    } catch { this.delayed = true; }
  }

  preview(now=Date.now()) {
    const log = new Map(this.rows().map(r=>[r.permanentId,r]));
    const settled = Array.from(this.first.values()).flatMap(c=>{
      const r = log.get(c.id);
      if (!r || r.privateTracking || r.dropped || !["won","lost","push"].includes(r.result ?? "") ||
          r.gameTime !== c.gameTime || r.pick !== c.pick || Date.parse(c.gameTime) > now ||
          (r.grade?.kind === "bts" ? 0.5 : r.grade?.line ?? null) !== c.line) return [];
      return [{ ...c, result:r.result! }];
    });
    const stale = !this.at || now - this.at > 180_000;
    return { capture:this.capture, delayed:this.delayed, stale, at:this.at, saved:this.first.size,study:this.study?.preview(now),
      current:stale ? [] : this.current.filter(c=>Date.parse(c.gameTime)>now),
      baseline:recOf(settled.filter(c=>c.active && c.original).map(c=>({odds:c.original,result:c.result}))),
      paper:recOf(settled.filter(c=>c.verdict==="PAPER BET" && c.price).map(c=>({odds:c.price,result:c.result}))) };
  }
}
