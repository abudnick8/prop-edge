/**
 * Sharp Score (Tracking – not verified).
 *
 * Score = 25G + 20R + 20P + 20V + 15S for one side of one market, each component in [-1, 1]:
 *   G  money vs. tickets gap          clamp((Money% − Ticket%) / 20)            Action Network splits
 *   R  reverse line movement          +1 if ≥60% of tickets are on the other side and the retail
 *                                     line moved ≥0.5 pt (≥2 pts of probability on moneylines)
 *                                     toward this side since the first stored snapshot
 *   P  sharp-book move                Pinnacle/Circa movement toward this side, first → latest snapshot
 *   V  sharp vs. retail               where Pinnacle/Circa price this side compared with retail books now
 *   S  steam                          not measured yet (needs more frequent snapshots) → 0
 * Price check: EV = sharp fair probability × best retail decimal price − 1 (same line only).
 *
 * Weights, scales and cutoffs are starting assumptions, not tested results. Nothing here is a pick.
 */

export type MarketKey = "h2h" | "spreads" | "totals";
export type Sport = "nfl" | "nba" | "nhl" | "mlb";
export const SHARP_KEYS = ["pinnacle", "circasports"];
export const RETAIL_KEYS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "betrivers"];
export const WEIGHTS = { G: 25, R: 20, P: 20, V: 20, S: 15 };
export const TRACKING = "Tracking – not verified";

export interface Outcome { name: string; price: number; point?: number }
export interface StoredBook { key: string; markets: { key: string; outcomes: Outcome[] }[] }
export interface Snap { capturedAt: string; isClose: boolean; bookmakers: StoredBook[] }
/** Ticket and money % for each side, keyed by outcome name (team name, "Over", "Under"). */
export type Splits = Partial<Record<MarketKey, Record<string, { tickets: number | null; money: number | null }>>>;

export const clamp = (x: number) => Math.max(-1, Math.min(1, x));
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
export function americanToProb(a: number): number { return a > 0 ? 100 / (a + 100) : -a / (-a + 100); }
export function americanToDecimal(a: number): number { return a > 0 ? 1 + a / 100 : 1 + 100 / -a; }
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Points of line that count as a full-scale (±1) difference. Provisional. */
export function pointScale(sport: Sport, market: MarketKey): number {
  if (market === "totals" && (sport === "nhl" || sport === "mlb")) return 0.5;
  return 1;
}

interface Quote { point: number | null; price: number; fair: number }
/** No-vig quote for `side` at one book, or null if the market is incomplete. */
export function quote(book: StoredBook | undefined, market: MarketKey, side: string): Quote | null {
  const m = book?.markets.find(x => x.key === market);
  if (!m || m.outcomes.length !== 2) return null;
  const me = m.outcomes.find(o => o.name === side), other = m.outcomes.find(o => o.name !== side);
  if (!me || !other) return null;
  const a = americanToProb(me.price), b = americanToProb(other.price);
  return { point: me.point ?? null, price: me.price, fair: a / (a + b) };
}

/** Higher = better number for someone betting `side`. */
function bettorValue(market: MarketKey, side: string, point: number): number {
  return market === "totals" && side === "Over" ? -point : point;
}

interface Consensus { point: number | null; fair: number; books: string[] }
/**
 * Consensus for a group of books. For spreads/totals the point is the median point, and the
 * probability uses only books at that point.
 */
export function consensus(snap: Snap | undefined, keys: string[], market: MarketKey, side: string): Consensus | null {
  if (!snap) return null;
  const qs = keys.map(k => ({ k, q: quote(snap.bookmakers.find(b => b.key === k), market, side) })).filter(x => x.q) as { k: string; q: Quote }[];
  if (!qs.length) return null;
  if (market === "h2h") return { point: null, fair: mean(qs.map(x => x.q.fair)), books: qs.map(x => x.k) };
  const pts = qs.map(x => x.q.point).filter((p): p is number => p != null);
  if (!pts.length) return null;
  let point = median(pts);
  const at = qs.filter(x => x.q.point === point);
  if (!at.length) { point = pts[0]; } // even split between two numbers: take the first listed book's
  const use = qs.filter(x => x.q.point === point);
  return { point, fair: mean(use.map(x => x.q.fair)), books: use.map(x => x.k) };
}

/** Signed difference "toward side": positive when `a` rates `side` higher than `b`. */
function lean(market: MarketKey, side: string, a: Consensus, b: Consensus, sport: Sport, probFull: number, pointFull: number): number {
  if (market === "h2h" || a.point === b.point) return clamp((a.fair - b.fair) * 100 / probFull);
  // A worse number for the bettor at `a` means `a` rates the side higher.
  const diff = bettorValue(market, side, b.point!) - bettorValue(market, side, a.point!);
  return clamp(diff / (pointFull * pointScale(sport, market)));
}

export interface SideScore {
  side: string; score: number; components: { G: number | null; R: number | null; P: number | null; V: number | null; S: number | null };
  ev: number | null; bestRetail: { book: string; price: number; point: number | null } | null;
  sharpFair: number | null; missing: string[];
}

export function scoreSide(sport: Sport, market: MarketKey, side: string, snaps: Snap[], splits?: Splits): SideScore {
  const first = snaps[0], last = snaps[snaps.length - 1];
  const missing: string[] = [];
  const sharpNow = consensus(last, SHARP_KEYS, market, side);
  const retailNow = consensus(last, RETAIL_KEYS, market, side);
  const sharpFirst = consensus(first, SHARP_KEYS, market, side);
  const retailFirst = consensus(first, RETAIL_KEYS, market, side);

  // G: money vs tickets
  const sp = splits?.[market]?.[side];
  let G: number | null = null;
  if (sp && sp.tickets != null && sp.money != null) G = clamp((sp.money - sp.tickets) / 20);
  else missing.push("G: no Action Network money and ticket split");

  // V: sharp vs retail now (2 probability points or 1 line point = full scale)
  let V: number | null = null;
  if (sharpNow && retailNow) V = lean(market, side, sharpNow, retailNow, sport, 2, 1);
  else missing.push("V: Pinnacle/Circa or retail price missing");

  // P: sharp movement first → latest (3 probability points or 1.5 line points = full scale)
  let P: number | null = null;
  if (snaps.length < 2) missing.push("P: only one snapshot so far");
  else if (sharpNow && sharpFirst) P = lean(market, side, sharpNow, sharpFirst, sport, 3, 1.5);
  else missing.push("P: Pinnacle/Circa missing in a snapshot");

  // R: reverse line movement on the retail line, against ≥60% of tickets
  let R: number | null = null;
  if (snaps.length < 2) missing.push("R: only one snapshot so far");
  else if (!sp || sp.tickets == null) missing.push("R: no ticket split");
  else if (retailNow && retailFirst) {
    let moved: number;
    if (market === "h2h" || retailNow.point === retailFirst.point) moved = (retailNow.fair - retailFirst.fair) * 100 / 2; // ≥2 pts of probability = 1
    else moved = (bettorValue(market, side, retailFirst.point!) - bettorValue(market, side, retailNow.point!)) / 0.5; // ≥0.5 pt = 1
    R = sp.tickets <= 40 && moved >= 1 ? 1 : 0;
  } else missing.push("R: retail price missing in a snapshot");

  missing.push("S: steam not measured yet (needs more frequent snapshots)");
  const c = { G, R, P, V, S: null as number | null };
  const score = round(WEIGHTS.G * (G ?? 0) + WEIGHTS.R * (R ?? 0) + WEIGHTS.P * (P ?? 0) + WEIGHTS.V * (V ?? 0), 1);

  // Price check at the sharp line only.
  let ev: number | null = null, bestRetail: SideScore["bestRetail"] = null;
  if (sharpNow) {
    for (const k of RETAIL_KEYS) {
      const q = quote(last.bookmakers.find(b => b.key === k), market, side);
      if (!q || (market !== "h2h" && q.point !== sharpNow.point)) continue;
      if (!bestRetail || americanToDecimal(q.price) > americanToDecimal(bestRetail.price)) bestRetail = { book: k, price: q.price, point: q.point };
    }
    if (bestRetail) ev = round((sharpNow.fair * americanToDecimal(bestRetail.price) - 1) * 100, 2);
  }
  return { side, score, components: { G: G == null ? null : round(G), R, P: P == null ? null : round(P), V: V == null ? null : round(V), S: null },
    ev, bestRetail, sharpFair: sharpNow ? round(sharpNow.fair * 100, 2) : null, missing };
}

export function labelFor(score: number, ev: number | null): string {
  if (score >= 50 && ev != null && ev >= 1) return "Sharp";
  if (score >= 30 && ev != null && ev < 0) return "Pass – price gone";
  if (score >= 30 && ev == null) return "Lean – price not checked";
  if (score >= 30) return "Lean";
  return "No sharp play";
}

export interface MarketScore { market: MarketKey; best: SideScore; other: SideScore; label: string }

function sidesFor(market: MarketKey, away: string, home: string): [string, string] {
  return market === "totals" ? ["Over", "Under"] : [away, home];
}

export interface GameScore { status: string; markets: MarketScore[]; arbitrage: Arb[]; snapshotsUsed: number; firstCaptured: string | null; lastCaptured: string | null; note: string | null }

export function scoreGame(sport: Sport, away: string, home: string, snapsIn: Snap[], splits?: Splits): GameScore {
  const snaps = [...snapsIn].sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const markets: MarketScore[] = [];
  for (const market of ["spreads", "h2h", "totals"] as MarketKey[]) {
    if (!snaps.some(s => s.bookmakers.some(b => b.markets.some(m => m.key === market)))) continue;
    const [a, b] = sidesFor(market, away, home).map(side => scoreSide(sport, market, side, snaps, splits));
    const [best, other] = a.score >= b.score ? [a, b] : [b, a];
    markets.push({ market, best, other, label: labelFor(best.score, best.ev) });
  }
  // Mixed signals: spread and moneyline both at least Lean, but on different teams.
  const sp = markets.find(m => m.market === "spreads"), ml = markets.find(m => m.market === "h2h");
  let note: string | null = null;
  if (sp && ml && sp.best.score >= 30 && ml.best.score >= 30 && sp.best.side !== ml.best.side) {
    sp.label = ml.label = "Pass – mixed signals";
    note = `Spread leans ${sp.best.side}, moneyline leans ${ml.best.side}`;
  }
  return { status: TRACKING, markets, arbitrage: findArbs(snaps[snaps.length - 1], away, home), snapshotsUsed: snaps.length,
    firstCaptured: snaps[0]?.capturedAt ?? null, lastCaptured: snaps[snaps.length - 1]?.capturedAt ?? null, note };
}

// ── Action Network split matching ────────────────────────────────────────────
const nick = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim().split(/\s+/).pop() ?? "";

/** Find the Action Network game for an Odds API game: same nicknames, start within 3 hours. */
export function matchAnGame(anGames: any[], away: string, home: string, commence: string): any | null {
  const t = Date.parse(commence);
  const nameOf = (g: any, id: any) => (g.teams ?? []).find((x: any) => x.id === id)?.full_name ?? "";
  return anGames.find(g => nick(nameOf(g, g.away_team_id)) === nick(away) && nick(nameOf(g, g.home_team_id)) === nick(home)
    && Math.abs(Date.parse(g.start_time) - t) <= 3 * 3600_000) ?? null;
}

/** Splits from Action Network's consensus book (15), mapped to Odds API outcome names. */
export function anSplits(g: any, away: string, home: string): Splits | undefined {
  const m = g?.markets?.["15"]?.event;
  if (!m) return undefined;
  const pick = (typ: string, side: string) => (m[typ] ?? []).find((o: any) => o.side === side && !o.is_alt_market && !o.is_live);
  const read = (o: any) => {
    const t = o?.bet_info?.tickets?.percent, mo = o?.bet_info?.money?.percent;
    return { tickets: typeof t === "number" ? t : null, money: typeof mo === "number" ? mo : null };
  };
  return {
    spreads: { [away]: read(pick("spread", "away")), [home]: read(pick("spread", "home")) },
    h2h: { [away]: read(pick("moneyline", "away")), [home]: read(pick("moneyline", "home")) },
    totals: { Over: read(pick("total", "over")), Under: read(pick("total", "under")) },
  };
}

// ── Backup check for Action Network ──────────────────────────────────────────
// No free source licenses betting splits for automated app use (DraftKings Network terms
// forbid it; ScoresAndOdds and Sports Betting Dime are personal/non-commercial). So:
//  1. Action Network's consensus LINE is checked against our own Odds API retail snapshot.
//  2. Action Network's SPLITS get a sanity check (both sides present, each pair sums to ~100)
//     and links for a manual check on free sites. Nothing is collected from those sites.
export const MANUAL_SPLIT_CHECKS: Record<Sport, { name: string; url: string }[]> = {
  nfl: [{ name: "VSiN (DraftKings and Circa)", url: "https://data.vsin.com/betting-splits/" },
    { name: "ScoresAndOdds", url: "https://www.scoresandodds.com/nfl/consensus-picks" },
    { name: "Sports Betting Dime", url: "https://www.sportsbettingdime.com/nfl/public-betting-trends/" }],
  nba: [{ name: "VSiN (DraftKings and Circa)", url: "https://data.vsin.com/betting-splits/" },
    { name: "ScoresAndOdds", url: "https://www.scoresandodds.com/nba/consensus-picks" },
    { name: "Sports Betting Dime", url: "https://www.sportsbettingdime.com/nba/public-betting-trends/" }],
  nhl: [{ name: "VSiN (DraftKings and Circa)", url: "https://data.vsin.com/betting-splits/" },
    { name: "ScoresAndOdds", url: "https://www.scoresandodds.com/nhl/consensus-picks" },
    { name: "Sports Betting Dime", url: "https://www.sportsbettingdime.com/nhl/public-betting-trends/" }],
  mlb: [{ name: "VSiN (DraftKings and Circa)", url: "https://data.vsin.com/betting-splits/" },
    { name: "ScoresAndOdds", url: "https://www.scoresandodds.com/mlb/consensus-picks" },
    { name: "Sports Betting Dime", url: "https://www.sportsbettingdime.com/mlb/public-betting-trends/" }],
};
/** Allowed gap between Action Network and our retail consensus before flagging. */
export const CHECK_TOLERANCE = { spreadPts: 0.5, totalPts: 1, mlProbPts: 3 };

export interface AnCheck {
  status: "agrees" | "disagrees" | "not checked";
  lines: { market: string; actionNetwork: number | null; oddsApiRetail: number | null; gap: number | null; ok: boolean | null }[];
  splits: { market: string; ok: boolean; reason: string | null }[];
  comparedTo: string | null; manualChecks: { name: string; url: string }[];
}

export function crossCheckAn(sport: Sport, anGame: any | null, away: string, home: string, snaps: Snap[]): AnCheck {
  const manualChecks = MANUAL_SPLIT_CHECKS[sport] ?? [];
  const last = [...snaps].sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt)).pop();
  const m = anGame?.markets?.["15"]?.event;
  if (!m || !last) return { status: "not checked", lines: [], splits: [], comparedTo: null, manualChecks };
  const pick = (typ: string, side: string) => (m[typ] ?? []).find((o: any) => o.side === side && !o.is_alt_market && !o.is_live);
  const lines: AnCheck["lines"] = [];
  const add = (market: string, a: number | null, b: number | null, tol: number, digits = 1) => {
    const gap = a != null && b != null ? Math.round(Math.abs(a - b) * 10 ** digits) / 10 ** digits : null;
    lines.push({ market, actionNetwork: a, oddsApiRetail: b, gap, ok: gap == null ? null : gap <= tol });
  };
  const anSpread = pick("spread", "away")?.value; const ret = consensus(last, RETAIL_KEYS, "spreads", away);
  add("spread (away)", typeof anSpread === "number" ? anSpread : null, ret?.point ?? null, CHECK_TOLERANCE.spreadPts);
  const anTotal = pick("total", "over")?.value; const rt = consensus(last, RETAIL_KEYS, "totals", "Over");
  add("total", typeof anTotal === "number" ? anTotal : null, rt?.point ?? null, CHECK_TOLERANCE.totalPts);
  const ma = pick("moneyline", "away")?.odds, mh = pick("moneyline", "home")?.odds; const rm = consensus(last, RETAIL_KEYS, "h2h", away);
  let anFair: number | null = null;
  if (typeof ma === "number" && typeof mh === "number") { const x = americanToProb(ma), y = americanToProb(mh); anFair = Math.round(x / (x + y) * 1000) / 10; }
  add("moneyline (away win %)", anFair, rm ? Math.round(rm.fair * 1000) / 10 : null, CHECK_TOLERANCE.mlProbPts);

  const splits: AnCheck["splits"] = [];
  for (const [market, typ, s1, s2] of [["spread", "spread", "away", "home"], ["total", "total", "over", "under"], ["moneyline", "moneyline", "away", "home"]]) {
    const a = pick(typ, s1)?.bet_info, b = pick(typ, s2)?.bet_info;
    const t = [a?.tickets?.percent, b?.tickets?.percent], mo = [a?.money?.percent, b?.money?.percent];
    const ok = (p: any[]) => p.every(v => typeof v === "number" && v >= 0 && v <= 100) && Math.abs(p[0] + p[1] - 100) <= 2;
    if (t.every(v => v == null) && mo.every(v => v == null)) splits.push({ market, ok: false, reason: "no split posted" });
    else if (!ok(t)) splits.push({ market, ok: false, reason: "ticket % missing or does not add to 100" });
    else if (!ok(mo)) splits.push({ market, ok: false, reason: "money % missing or does not add to 100" });
    else splits.push({ market, ok: true, reason: null });
  }
  const checked = lines.filter(l => l.ok != null);
  const status = !checked.length ? "not checked" : checked.every(l => l.ok) ? "agrees" : "disagrees";
  return { status, lines, splits, comparedTo: `Odds API retail consensus at ${last.capturedAt}`, manualChecks };
}

// ── Arbitrage ────────────────────────────────────────────────────────────────
// Two-way arbitrage: back both sides at different books when the best prices satisfy
//   1/d_a + 1/d_b < 1   →   locked return = 1 / (1/d_a + 1/d_b) − 1 on the total stake.
// Stakes split in proportion to 1/d so both outcomes pay the same.
// Checked separately for US retail books only (DraftKings, FanDuel, BetMGM, Caesars,
// BetRivers) and for all stored books (adds Pinnacle, Circa, LowVig, BetOnline, which are
// not legal in every state). Snapshots are minutes to hours old, so an arb seen here may
// already be gone: it is information, never a pick.
export const ARB_SCOPES: Record<string, string[]> = {
  usRetail: RETAIL_KEYS,
  allBooks: [...RETAIL_KEYS, ...SHARP_KEYS, "lowvig", "betonlineag"],
};
export interface ArbLeg { side: string; book: string; price: number; point: number | null; stake: number }
export interface Arb { market: MarketKey; scope: string; line: string; marginPct: number; legs: ArbLeg[]; capturedAt: string; note: string }

export function findArbs(snap: Snap | undefined, away: string, home: string, totalStake = 100): Arb[] {
  if (!snap) return [];
  const out: Arb[] = [];
  for (const [scope, keys] of Object.entries(ARB_SCOPES)) {
    for (const market of ["h2h", "spreads", "totals"] as MarketKey[]) {
      const [s1, s2] = sidesFor(market, away, home);
      // Group offers by line so both legs settle on the same number (no middles).
      const best = new Map<string, { a?: ArbLeg; b?: ArbLeg }>();
      for (const k of keys) {
        const m = snap.bookmakers.find(b => b.key === k)?.markets.find(x => x.key === market);
        if (!m || m.outcomes.length !== 2) continue;
        for (const o of m.outcomes) {
          const isA = o.name === s1, isB = o.name === s2;
          if (!isA && !isB) continue;
          const pt = o.point ?? null;
          // Line key from side A's point: spreads A +7 pairs with B −7; totals share the number.
          const lineKey = market === "h2h" ? "ml" : String(isA || market === "totals" ? pt : -(pt as number));
          const slot = best.get(lineKey) ?? {};
          const leg: ArbLeg = { side: o.name, book: k, price: o.price, point: pt, stake: 0 };
          const cur = isA ? slot.a : slot.b;
          if (!cur || americanToDecimal(o.price) > americanToDecimal(cur.price)) { if (isA) slot.a = leg; else slot.b = leg; }
          best.set(lineKey, slot);
        }
      }
      for (const [lineKey, { a, b }] of Array.from(best.entries())) {
        if (!a || !b || a.book === b.book) continue;
        const ia = 1 / americanToDecimal(a.price), ib = 1 / americanToDecimal(b.price);
        const sum = ia + ib;
        if (sum >= 1) continue;
        a.stake = round(totalStake * ia / sum); b.stake = round(totalStake * ib / sum);
        const line = market === "h2h" ? "moneyline" : market === "totals" ? `total ${lineKey}` : `${s1} ${Number(lineKey) > 0 ? "+" : ""}${lineKey}`;
        out.push({ market, scope, line, marginPct: round((1 / sum - 1) * 100), legs: [a, b], capturedAt: snap.capturedAt,
          note: "Seen in a stored snapshot; prices may have moved. Information only, not a pick." });
      }
    }
  }
  return out.sort((x, y) => y.marginPct - x.marginPct);
}
