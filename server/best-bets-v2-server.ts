/**
 * Best Bets Today improvement plan, server pieces (shared rules live in shared/best-bets-v2.ts).
 *
 * - applyV2: Phase 3 rules for NEW cards only, used when BEST_BETS_V2 is on (off by default).
 *   PASS gate, private Tracking for the item 4 groups, shadow promotion, stake guidance.
 * - ShadowLog: Phase 2 item 5. Logs the Parlay Check model's side on the same game and market as
 *   the NBA strategy picks (and MLB run line and total when its season is on). Owner-only.
 * - pullCompare: Phase 2 item 2. Old pull rule vs new pull rule for each held card. Owner-only.
 */
import type { BestBet } from "../shared/best-bets-board";
import {
  TRACKING_CATEGORIES, americanOf, breakEvenPct, capPerGame, cardCategory, hitRateFor, passText, priceCheckFor,
  pullDecision, returnsFromTracking, shadowSummary, stakeFor, SHADOW_DAYS,
  type PullDecision, type Rec, type ShadowRow, type ShadowSummary,
} from "../shared/best-bets-v2";
import { gradeLeg, type Market, type Side, type Sport } from "../shared/parlay-check";

const ctDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

export interface V2Context {
  byCategory?: Record<string, Rec>;
  shadow?: Record<string, ShadowSummary>;
  /** Parlay Check model cards for today's games (only used when a shadow summary beats the strategy picks). */
  shadowCards?: BestBet[];
}

export function trackingStatus(byCategory: Record<string, Rec> = {}) {
  return TRACKING_CATEGORIES.map(key => {
    const rec = byCategory[key] ?? { w: 0, l: 0, p: 0, pct: null, units: 0 };
    return { key, rec, returned: returnsFromTracking(rec) };
  });
}

function toTracking(b: BestBet, note?: string): BestBet {
  return { ...b, tier: "Tracking", rawTier: "Tracking", displayTier: b.displayTier && /Tracking/.test(b.displayTier) ? b.displayTier : "Tracking", ...(note ? { reasons: [note, ...b.reasons] } : {}) };
}

/** Phase 3. Applies only to cards being built now; held originals keep their saved terms (board-lock). */
export function applyV2(cards: BestBet[], ctx: V2Context = {}): BestBet[] {
  const by = ctx.byCategory ?? {};
  const nbaShadowWins = !!ctx.shadow?.NBA?.beats;
  const mlbShadowWins = !!ctx.shadow?.MLB?.beats;
  let out = cards.map(b => {
    let c: BestBet = { ...b, category: b.category ?? cardCategory(b).key };
    // Item 4 going public: these groups stay private until they earn their way back.
    if ((TRACKING_CATEGORIES as readonly string[]).includes(c.category!) && !returnsFromTracking(by[c.category!]))
      c = { ...toTracking(c), privateTracking: true };
    // Item 5: the NBA strategy picks give way to the model once the shadow beats them on win rate and units.
    if (nbaShadowWins && /^nba-strategy-/.test(c.category!)) c = { ...toTracking(c), privateTracking: true };
    return c;
  });
  for (const s of ctx.shadowCards ?? []) {
    const sport = s.sport.toUpperCase();
    if ((sport === "NBA" && nbaShadowWins) || (sport === "MLB" && mlbShadowWins)) out.push(s);
  }
  out = out.map(c => {
    // Item 3 PASS gate: BET only when the expected hit rate beats break-even by 2 points or more.
    const pc = c.priceCheck ?? priceCheckFor(c.odds, c.grade?.market, hitRateFor(c, { byCategory: by }));
    let next: BestBet = { ...c, priceCheck: pc };
    if (pc.verdict === "PASS") {
      const t = passText(pc);
      next = { ...toTracking(next, t), priceGate: "PASS", howTo: t };
    }
    const stake = stakeFor(next, true);
    return { ...next, stakeUnits: stake.units, stakeNote: stake.note ?? next.stakeNote ?? undefined };
  });
  // Item 6: max 1u per game across the cards that are shown.
  const shown = capPerGame(out.filter(c => !c.privateTracking && c.priceGate !== "PASS"));
  const capped = new Map(shown.map(c => [c.id, c]));
  return out.map(c => capped.get(c.id) ?? c);
}

// ─── Shadow log (item 5) ───────────────────────────────────────────────────

type ModelLike = { leg(l: { sport: Sport; gameKey: string; kind: "ml" | "spread" | "total"; side: Side; line?: number | null; market: Market }): { chance: number } | null };
type FinalLookup = (sport: string, kick: string, away: string, home: string) => Promise<{ away: number; home: number } | null>;

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : null;
function marketOf(g: any): Market {
  const away = num(g.spread?.current);
  return { mlHome: num(g.moneyline?.homeCurrent), mlAway: num(g.moneyline?.awayCurrent), spreadHome: away == null ? null : -away, total: num(g.total?.current) };
}
function sideLine(g: any, market: "ml" | "spread" | "total", side: string): number | null {
  if (market === "ml") return null;
  if (market === "total") return num(g.total?.current);
  const away = num(g.spread?.current);
  return away == null ? null : side === "away" ? away : -away;
}
function sidePrice(g: any, market: string, side: string): number | null {
  if (market !== "ml") return null;
  return num(side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent);
}
const fmtLine = (n: number) => (n > 0 ? "+" : "") + n;
function pickText(g: any, market: string, side: string, line: number | null) {
  if (market === "total") return `${side === "over" ? "Over" : "Under"} ${line}`;
  const team = side === "away" ? g.awayTeam : g.homeTeam;
  return market === "ml" ? `${team} ML` : `${team} ${fmtLine(line ?? 0)}`;
}

export function mlbSeasonOn(games: any[]): boolean {
  return games.some(g => String(g.sport).toUpperCase() === "MLB" && g.moneyline && (num(g.moneyline.homeCurrent) != null));
}

export class ShadowLog {
  rows: ShadowRow[] = [];
  constructor(private save: (rows: ShadowRow[]) => void, private model: (s: Sport) => ModelLike, public final?: FinalLookup) {}
  load(rows: ShadowRow[] | null | undefined) { if (Array.isArray(rows)) this.rows = rows; }

  /** Logs once per game and market (the first capture is kept). Returns rows added. */
  observe(data: Record<string, any>, cands: BestBet[], now = Date.now()): number {
    const games: any[] = Array.isArray(data.lm) ? data.lm : data.lm?.games ?? [];
    const have = new Set(this.rows.map(r => r.key));
    const added: ShadowRow[] = [];
    const starts = (sport: string) => this.rows.filter(r => r.sport === sport).map(r => r.date).sort()[0];
    const open = (sport: string) => { const s = starts(sport); return !s || (Date.parse(ctDay(now) + "T12:00:00Z") - Date.parse(s + "T12:00:00Z")) / 86_400_000 < SHADOW_DAYS; };
    for (const g of games) {
      const sport = String(g.sport ?? "").toUpperCase();
      if (sport !== "NBA" && sport !== "MLB") continue;
      if (g.finalScore || !g.gameTime || Date.parse(g.gameTime) <= now || !open(sport)) continue;
      const strat = cands.filter(c => c.source === "Verified Strategy" && c.grade?.gameId === g.id);
      const markets: ("ml" | "spread" | "total")[] = sport === "NBA"
        ? Array.from(new Set(strat.map(c => c.grade?.market).filter((m): m is "ml" | "spread" | "total" => m === "ml" || m === "spread" || m === "total")))
        : mlbSeasonOn(games) ? ["spread", "total"] : [];
      const m = this.model(sport.toLowerCase() as Sport);
      const market = marketOf(g);
      for (const mk of markets) {
        const key = `${g.id}|${mk}`;
        if (have.has(key)) continue;
        const sides: Side[] = mk === "total" ? ["over", "under"] : ["home", "away"];
        const est = sides.map(side => {
          const line = sideLine(g, mk, side);
          if (mk !== "ml" && line == null) return null;
          const e = m.leg({ sport: sport.toLowerCase() as Sport, gameKey: String(g.id), kind: mk, side, line, market });
          return e ? { side, line, pct: Math.round(e.chance * 1000) / 10 } : null;
        }).filter(Boolean) as { side: Side; line: number | null; pct: number }[];
        if (!est.length) continue;
        const best = est.sort((a, b) => b.pct - a.pct)[0];
        const price = sidePrice(g, mk, best.side);
        const be = breakEvenPct(price ?? -110);
        const s = strat.find(c => c.grade?.market === mk);
        const row: ShadowRow = {
          key, date: ctDay(Date.parse(g.gameTime)), sport, gameId: String(g.id), matchup: `${g.awayTeam} @ ${g.homeTeam}`, gameTime: g.gameTime,
          market: mk, side: best.side, line: best.line, price, modelPct: best.pct, breakEven: Math.round(be * 10) / 10, margin: Math.round((best.pct - be) * 10) / 10,
          strategy: s ? { pick: s.pick, side: String(s.grade?.side), line: num(s.grade?.line), price: americanOf(s.odds) } : null,
          pick: pickText(g, mk, best.side, best.line), capturedAt: new Date(now).toISOString(), result: "pending",
        };
        added.push(row); have.add(key);
      }
    }
    if (added.length) { this.rows.push(...added); this.save(this.rows); }
    return added.length;
  }

  /** Grades pending rows from today's feed finals, then from the final-score lookup. */
  async grade(data: Record<string, any>, final: FinalLookup | undefined = this.final, now = Date.now()): Promise<number> {
    const games: any[] = Array.isArray(data.lm) ? data.lm : data.lm?.games ?? [];
    const byId = new Map(games.map(g => [String(g.id), g]));
    let n = 0;
    for (const r of this.rows) {
      if (r.result !== "pending" || Date.parse(r.gameTime) + 3 * 3_600_000 > now) continue;
      const g = byId.get(r.gameId);
      let score: { away: number; home: number } | null = g?.finalScore && num(g.finalScore.away) != null ? { away: g.finalScore.away, home: g.finalScore.home } : null;
      if (!score && final) {
        const [away, home] = r.matchup.split(" @ ");
        try { score = await final(r.sport, r.gameTime, away, home); } catch { score = null; }
      }
      if (!score) { if (Date.parse(r.gameTime) + 4 * 86_400_000 < now) { r.result = "void"; r.detail = "no final score found"; n++; } continue; }
      const res = (side: string, line: number | null) => {
        const o = gradeLeg(r.market, side as Side, line, score!.home, score!.away);
        return o === "win" ? "won" : o === "loss" ? "lost" : "push";
      };
      r.result = res(r.side, r.line) as ShadowRow["result"];
      r.detail = `${score.away}-${score.home}`;
      if (r.strategy && (r.strategy.side === "home" || r.strategy.side === "away" || r.strategy.side === "over" || r.strategy.side === "under"))
        r.strategy.result = res(r.strategy.side, r.market === "ml" ? null : r.strategy.line ?? r.line);
      n++;
    }
    if (n) this.save(this.rows);
    return n;
  }

  summary(now = Date.now()): Record<string, ShadowSummary> {
    const today = ctDay(now);
    return { NBA: shadowSummary(this.rows, "NBA", today), MLB: shadowSummary(this.rows, "MLB", today) };
  }

  /** Model cards for games that have not started (only shown under BEST_BETS_V2 after the shadow wins). */
  cards(now = Date.now()): BestBet[] {
    return this.rows.filter(r => r.result === "pending" && Date.parse(r.gameTime) > now).map(r => ({
      id: `pcm-${r.gameId}-${r.market}`, tier: "Lean", rawTier: "Lean", sport: r.sport as BestBet["sport"], source: "Parlay Check Model",
      pick: r.pick, odds: r.price == null ? undefined : (r.price > 0 ? "+" : "") + r.price, matchup: r.matchup, gameTime: r.gameTime,
      reasons: [`Parlay Check model: ${r.modelPct}% vs ${r.breakEven}% break-even`, "Promoted after its 14-day shadow beat the strategy picks on win rate and units"],
      link: "/best-bets?view=parlay", score: r.margin ?? 0,
      edge: { model: r.modelPct },
      grade: { kind: "team", gameId: r.gameId, market: r.market, side: r.side, line: r.line },
    } as BestBet));
  }
}

// ─── Pull rules (item 2) ───────────────────────────────────────────────────

export interface PullRow {
  permanentId: string | null; sport: string; source: string; pick: string; odds: string | null;
  old: { state: string; text: string | null; reason: string | null };
  next: PullDecision;
}

/** Old vs new pull decision for each held card on the board right now. */
export function pullCompare(board: BestBet[], cands: BestBet[], data: Record<string, any>): PullRow[] {
  const games: any[] = Array.isArray(data.lm) ? data.lm : data.lm?.games ?? [];
  const byId = new Map(games.map(g => [String(g.id), g]));
  return board.filter(b => b.status && b.permanentId).map(b => {
    const st: any = b.status;
    const reason: string | null = st.reason ?? null;
    const injury = reason && /no longer posted|ruled out|dropped from today's Beat the Streak/.test(reason) ? reason : null;
    const g = b.grade?.gameId != null ? byId.get(String(b.grade.gameId)) : undefined;
    const currentPrice = g && b.grade?.market === "ml" ? sidePrice(g, "ml", String(b.grade.side)) : null;
    const hitPct = b.priceCheck?.hit ?? null;
    let flip: { pick: string; marginPct: number | null } | null = null;
    if (st.state === "switched" && st.switchTo) {
      const to = cands.find(c => c.pick === st.switchTo);
      flip = { pick: String(st.switchTo), marginPct: to?.priceCheck?.margin ?? null };
    }
    return {
      permanentId: b.permanentId ?? null, sport: b.sport, source: b.source, pick: b.pick, odds: b.odds ?? null,
      old: { state: st.state, text: st.text ?? null, reason },
      next: st.state === "recommended" ? pullDecision({}) : pullDecision({ injury, currentPrice, hitPct, flip, oldReason: reason }),
    };
  });
}
