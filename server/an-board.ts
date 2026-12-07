/**
 * Action Network v2 board — shared data layer for Line Movement, Sharp Money,
 * the scanner and End Zone.
 *
 * Why: Action Network retired /web/v1/scoreboard/{league} (404 "No Content found")
 * and /web/v1/scoreboard/publicbetting/{league} no longer carries public-ticket or
 * money percentages (every *_public / *_money field is null). That silently killed
 * every sharp-money signal and recommended line in the app. The v2 scoreboard still
 * returns per-book markets with bet_info (tickets % / money %), opening lines
 * (book 30) and a full per-book line history endpoint.
 *
 * This module:
 *  - fetches v2 boards (by date, or by NFL week)
 *  - resolves a reliable "market" line: Action Network's consensus book (15)
 *    occasionally lists both sides of a near-pick'em spread with the same sign,
 *    so the consensus is cross-checked against DraftKings / FanDuel / BetMGM /
 *    Caesars / BetRivers / bet365 and replaced by the book median when it disagrees
 *  - converts v2 games to the legacy v1 shape (game.odds[] with spread_away,
 *    *_public, *_money …) so existing consumers keep working unchanged
 *  - exposes line history and one shared sharp-money read used by every tab
 */
import axios from "axios";
import { db } from "./db";
import { captureCloses } from "./pregame-close";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const AN_HEADERS = { "User-Agent": UA, Accept: "application/json", Referer: "https://www.actionnetwork.com/" };

/** Real sportsbooks used to sanity-check the consensus line. */
export const AN_BOOKS: Record<string, string> = {
  "68": "DraftKings", "69": "FanDuel", "75": "BetMGM", "123": "Caesars", "71": "BetRivers", "79": "bet365",
};
const BOOK_IDS = ["15", "30", ...Object.keys(AN_BOOKS)];

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : +((s[m - 1] + s[m]) / 2).toFixed(1);
};
const medianOdds = (xs: number[]): number | null => {
  const m = median(xs);
  return m == null ? null : Math.round(m);
};

// ── Raw fetch ────────────────────────────────────────────────────────────────
const _raw = new Map<string, { ts: number; data: any[] }>();
export async function anV2Games(league: string, opts: { date?: string; week?: number; periods?: string } = {}): Promise<any[]> {
  const periods = opts.periods ?? "event";
  const key = `${league}|${opts.date ?? ""}|${opts.week ?? ""}|${periods}`;
  const c = _raw.get(key);
  if (c && Date.now() - c.ts < 3 * 60 * 1000) return c.data;
  const qs = [`bookIds=${BOOK_IDS.join(",")}`, `periods=${periods}`];
  if (opts.date) qs.push(`date=${opts.date}`);
  if (opts.week != null) qs.push(`week=${opts.week}`);
  const url = `https://api.actionnetwork.com/web/v2/scoreboard/${league}?${qs.join("&")}`;
  const { data } = await axios.get(url, { timeout: 12000, headers: AN_HEADERS });
  const games: any[] = Array.isArray(data?.games) ? data.games : [];
  const received = Date.now();
  _raw.set(key, { ts: received, data: games });
  // Only fresh responses, not cache hits. No extra upstream requests or board latency.
  if (process.env.AN_PREGAME_CAPTURE_AUTHORIZED === "true" && process.env.DATABASE_URL) {
    void captureCloses(db.query, league, games, received).catch(() =>
      console.warn("[pregame-close] snapshot unavailable"));
  }
  return games;
}

// ── Market reading ───────────────────────────────────────────────────────────
interface BookRead {
  awaySpread: number | null; homeSpread: number | null; awaySpreadOdds: number | null; homeSpreadOdds: number | null;
  total: number | null; overOdds: number | null; underOdds: number | null;
  mlAway: number | null; mlHome: number | null;
  bet: Record<string, number | null>; // tickets/money % by outcome
  spreadConsistent: boolean;
}
function pickOutcome(m: any, typ: string, side: string): any | null {
  const xs = (m?.[typ] ?? []).filter((o: any) => o.side === side && !o.is_alt_market);
  return xs.find((o: any) => !o.is_live) ?? null;
}
// Action Network reports 0/0 on both sides when it has no split for a market yet —
// treat that as "not available" rather than a real 0% reading.
function cleanSplits(b: Record<string, number | null>): Record<string, number | null> {
  for (const [a, h] of [["spreadAway", "spreadHome"], ["over", "under"], ["mlAway", "mlHome"]]) {
    const ks = [a + "T", a + "M", h + "T", h + "M"];
    if (ks.every(k => !b[k])) for (const k of ks) b[k] = null;
  }
  return b;
}
const pct = (o: any, k: "tickets" | "money") => { const v = o?.bet_info?.[k]?.percent; return typeof v === "number" ? v : null; };

export function readBook(markets: any, book: string, period = "event"): BookRead | null {
  const m = markets?.[book]?.[period];
  if (!m) return null;
  const sa = pickOutcome(m, "spread", "away"), sh = pickOutcome(m, "spread", "home");
  const to = pickOutcome(m, "total", "over"), tu = pickOutcome(m, "total", "under");
  const ma = pickOutcome(m, "moneyline", "away"), mh = pickOutcome(m, "moneyline", "home");
  let awaySpread: number | null = sa?.value ?? null;
  let homeSpread: number | null = sh?.value ?? null;
  const spreadConsistent = awaySpread != null && homeSpread != null ? Math.abs(awaySpread + homeSpread) < 0.01 : true;
  if (awaySpread == null && homeSpread != null) awaySpread = -homeSpread;
  if (homeSpread == null && awaySpread != null) homeSpread = -awaySpread;
  return {
    awaySpread, homeSpread, awaySpreadOdds: sa?.odds ?? null, homeSpreadOdds: sh?.odds ?? null,
    total: to?.value ?? tu?.value ?? null, overOdds: to?.odds ?? null, underOdds: tu?.odds ?? null,
    mlAway: ma?.odds ?? null, mlHome: mh?.odds ?? null,
    bet: cleanSplits({
      spreadAwayT: pct(sa, "tickets"), spreadAwayM: pct(sa, "money"), spreadHomeT: pct(sh, "tickets"), spreadHomeM: pct(sh, "money"),
      overT: pct(to, "tickets"), overM: pct(to, "money"), underT: pct(tu, "tickets"), underM: pct(tu, "money"),
      mlAwayT: pct(ma, "tickets"), mlAwayM: pct(ma, "money"), mlHomeT: pct(mh, "tickets"), mlHomeM: pct(mh, "money"),
    }),
    spreadConsistent,
  };
}

export interface ResolvedLine {
  awaySpread: number | null; homeSpread: number | null; awaySpreadOdds: number | null; homeSpreadOdds: number | null;
  total: number | null; overOdds: number | null; underOdds: number | null; mlAway: number | null; mlHome: number | null;
  bet: Record<string, number | null>;
  spreadSource: string; booksUsed: number;
  books: { book: string; awaySpread: number | null; total: number | null; mlAway: number | null; mlHome: number | null }[];
  notes: string[];
}

/** Consensus line, cross-checked against real books. */
export function resolveMarket(markets: any, period = "event"): ResolvedLine | null {
  const cons = readBook(markets, "15", period);
  const books = Object.keys(AN_BOOKS).map(id => ({ id, r: readBook(markets, id, period) })).filter(b => b.r);
  if (!cons && !books.length) return null;
  const notes: string[] = [];
  const validSpreads = books.filter(b => b.r!.spreadConsistent && b.r!.awaySpread != null).map(b => b.r!.awaySpread!);
  const medSpread = median(validSpreads);
  let awaySpread: number | null = null; let spreadSource = "consensus";
  if (cons && cons.spreadConsistent && cons.awaySpread != null && (medSpread == null || Math.abs(cons.awaySpread - medSpread) <= 1)) {
    awaySpread = cons.awaySpread;
  } else if (medSpread != null) {
    awaySpread = medSpread; spreadSource = `median of ${validSpreads.length} books`;
    if (cons?.awaySpread != null) notes.push(cons.spreadConsistent
      ? `Consensus spread ${cons.awaySpread} disagreed with books (${medSpread}) — using book median`
      : `Consensus spread listed both sides at the same number — using book median ${medSpread}`);
  } else if (cons?.awaySpread != null) {
    awaySpread = cons.awaySpread;
  }
  const medTotal = median(books.map(b => b.r!.total).filter((x): x is number => x != null));
  const total = cons?.total != null && (medTotal == null || Math.abs(cons.total - medTotal) <= 1.5) ? cons.total : (medTotal ?? cons?.total ?? null);
  const mlAway = cons?.mlAway ?? medianOdds(books.map(b => b.r!.mlAway).filter((x): x is number => x != null));
  const mlHome = cons?.mlHome ?? medianOdds(books.map(b => b.r!.mlHome).filter((x): x is number => x != null));
  // Sanity: spread favourite should match the moneyline favourite
  if (awaySpread != null && mlAway != null && mlHome != null && Math.abs(awaySpread) >= 1.5) {
    const mlAwayFav = mlAway < mlHome;
    if (mlAwayFav !== (awaySpread < 0)) notes.push("Spread favourite and moneyline favourite disagree");
  }
  // Bet % (Action Network's aggregate — identical across books): consensus first, else any book
  const anyBet = [cons, ...books.map(b => b.r)].find(r => r && Object.values(r.bet).some(v => v != null));
  const bet = anyBet?.bet ?? {};
  return {
    awaySpread, homeSpread: awaySpread != null ? -awaySpread : null,
    awaySpreadOdds: cons?.awaySpreadOdds ?? null, homeSpreadOdds: cons?.homeSpreadOdds ?? null,
    total, overOdds: cons?.overOdds ?? null, underOdds: cons?.underOdds ?? null, mlAway, mlHome, bet,
    spreadSource, booksUsed: validSpreads.length,
    books: books.map(({ id, r }) => ({ book: AN_BOOKS[id], awaySpread: r!.spreadConsistent ? r!.awaySpread : null, total: r!.total, mlAway: r!.mlAway, mlHome: r!.mlHome,
      awaySpreadOdds: r!.awaySpreadOdds, homeSpreadOdds: r!.homeSpreadOdds, overOdds: r!.overOdds,
      underOdds: pickOutcome(markets?.[id]?.[period], "total", "under")?.value === r!.total ? r!.underOdds : null })),
    notes,
  };
}

// ── Legacy (v1) shape ────────────────────────────────────────────────────────
const FINAL = new Set(["complete", "closed", "final"]);
export const anIsFinal = (g: any) => FINAL.has(String(g?.status ?? "").toLowerCase());

/** Build v1-style game.odds[] = [opening, current] from v2 markets. */
export function legacyOdds(g: any): any[] {
  const out: any[] = [];
  const startMs = g.start_time ? new Date(g.start_time).getTime() : null;
  const open = readBook(g.markets, "30");
  if (open && (open.awaySpread != null || open.total != null || open.mlAway != null)) {
    out.push({
      book_id: 30, type: "game", inserted: null,
      spread_away: open.awaySpread, spread_home: open.homeSpread, spread_away_line: open.awaySpreadOdds, spread_home_line: open.homeSpreadOdds,
      total: open.total, over: open.overOdds, under: open.underOdds, ml_away: open.mlAway, ml_home: open.mlHome,
    });
  }
  const cur = resolveMarket(g.markets);
  if (cur) {
    const started = startMs != null && Date.now() >= startMs;
    const b = cur.bet;
    out.push({
      book_id: 15, type: "game",
      inserted: started && startMs ? new Date(startMs - 60_000).toISOString() : new Date().toISOString(),
      spread_away: cur.awaySpread, spread_home: cur.homeSpread, spread_away_line: cur.awaySpreadOdds, spread_home_line: cur.homeSpreadOdds,
      total: cur.total, over: cur.overOdds, under: cur.underOdds, ml_away: cur.mlAway, ml_home: cur.mlHome,
      spread_away_public: b.spreadAwayT ?? null, spread_away_money: b.spreadAwayM ?? null,
      spread_home_public: b.spreadHomeT ?? null, spread_home_money: b.spreadHomeM ?? null,
      total_over_public: b.overT ?? null, total_over_money: b.overM ?? null,
      total_under_public: b.underT ?? null, total_under_money: b.underM ?? null,
      ml_away_public: b.mlAwayT ?? null, ml_away_money: b.mlAwayM ?? null,
      ml_home_public: b.mlHomeT ?? null, ml_home_money: b.mlHomeM ?? null,
      num_bets: g.num_bets ?? null,
      _resolved: { spreadSource: cur.spreadSource, booksUsed: cur.booksUsed, books: cur.books, notes: cur.notes },
    });
  }
  return out;
}

// ── NFL week-open line ───────────────────────────────────────────────────────
// Action Network's "opening" book (30) for NFL is the summer look-ahead line, posted
// months before kickoff (e.g. July 22 for a Week 13 game). Comparing today's number to
// that makes every injury, QB change and team-form swing since the summer look like a
// 5–10 point "sharp move" and floods the board with false reverse-line-movement reads.
// The meaningful opener is the line once the market re-opens for the game week. We
// use the consensus (book 15) line in effect at 6 AM ET on the Monday of the game week
// (after the prior Sunday's games) — or, if the consensus had not been updated since
// the look-ahead, the first line posted after that Monday.
export interface NflWeekOpen {
  awaySpread: number | null; homeSpread: number | null; total: number | null; mlAway: number | null; mlHome: number | null;
  at: string; lookahead: { awaySpread: number | null; total: number | null; mlAway: number | null; mlHome: number | null } | null;
  basis?: "week-open" | "lookahead";
}
// Action Network clears a game's line history a few days after it goes final, so the week open
// is saved (Postgres app_settings key/value) while the game is upcoming and read back for grading.
const WO_KEY = (id: string) => `nfl_week_open:${id}`;
const _woSaved = new Map<string, string>();
async function saveWeekOpen(id: string, wo: NflWeekOpen) {
  const v = JSON.stringify(wo);
  if (_woSaved.get(id) === v) return;
  try {
    await db.query(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value=$2`, [WO_KEY(id), v]);
    _woSaved.set(id, v);
  } catch { /* DB optional — fall back to in-memory only */ }
}
async function loadWeekOpen(id: string): Promise<NflWeekOpen | null> {
  try {
    const row = await db.queryOne(`SELECT value FROM app_settings WHERE key=$1`, [WO_KEY(id)]);
    if (!row?.value) return null;
    _woSaved.set(id, row.value);
    return JSON.parse(row.value);
  } catch { return null; }
}
const _weekOpen = new Map<string, { ts: number; data: NflWeekOpen | null; final: boolean }>();

/** 6 AM ET (11:00 UTC) on the Monday that starts the NFL game week for a kickoff. */
export function nflWeekOpenCutoff(startIso: string): number {
  const ref = new Date(new Date(startIso).getTime() - 24 * 3600 * 1000); // Monday-night kickoffs belong to the prior Monday
  const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate(), 11, 0, 0));
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  let ms = d.getTime() - back * 86400000;
  if (ms > ref.getTime()) ms -= 7 * 86400000;
  return ms;
}

export async function anNflWeekOpen(gameId: string | number, startIso: string | null | undefined, isFinal = false): Promise<NflWeekOpen | null> {
  if (!startIso) return null;
  const key = String(gameId);
  const c = _weekOpen.get(key);
  if (c && (c.final || Date.now() - c.ts < 10 * 60 * 1000)) return c.data;
  const url = `https://api.actionnetwork.com/web/v2/markets/event/${encodeURIComponent(key)}/history?bookIds=${BOOK_IDS.join(",")}`;
  const { data } = await axios.get(url, { timeout: 12000, headers: AN_HEADERS });
  const cutoff = nflWeekOpenCutoff(startIso);
  const startMs = new Date(startIso).getTime();
  const STALE_MS = 14 * 86400000;
  type P = { t: number; v: number };
  const pts = (book: string, typ: string, side: string): P[] => {
    const o = (data?.[book]?.event?.[typ] ?? []).find((x: any) => x.side === side && !x.is_alt_market && !x.is_live);
    const h: any[] = Array.isArray(o?.history) ? o.history : [];
    const out: P[] = h.filter(p => p.line_status !== "suspended")
      .map(p => ({ t: new Date(p.updated_at).getTime(), v: typ === "moneyline" ? p.odds : p.value }))
      .filter(p => Number.isFinite(p.t) && p.t < startMs && typeof p.v === "number");
    return out.sort((a, b) => a.t - b.t);
  };
  // Line in effect at the cutoff; if that point is the stale look-ahead, the first line after the cutoff.
  const at = (xs: P[]): P | null => {
    if (!xs.length) return null;
    let inEffect: P | null = null;
    for (const p of xs) { if (p.t <= cutoff) inEffect = p; else break; }
    const after = xs.find(p => p.t > cutoff) ?? null;
    if (inEffect && cutoff - inEffect.t <= STALE_MS) return inEffect;
    return after ?? inEffect;
  };
  // Read each real book (and consensus as a fallback). A book's spread is only trusted when its
  // away/home numbers are opposite signs and agree with its own moneyline favorite.
  const reads = ["15", ...Object.keys(AN_BOOKS)].filter(b => data?.[b]).map(b => {
    const sa = at(pts(b, "spread", "away")), sh = at(pts(b, "spread", "home"));
    const tot = at(pts(b, "total", "over")), ma = at(pts(b, "moneyline", "away")), mh = at(pts(b, "moneyline", "home"));
    let away: number | null = sa?.v ?? (sh ? -sh.v : null);
    if (sa && sh && sa.v !== 0 && Math.sign(sa.v) === Math.sign(sh.v)) away = null;
    if (away != null && away !== 0 && ma && mh && ma.v !== mh.v) {
      const awayFavML = ma.v < mh.v;
      if (awayFavML !== away < 0 && Math.abs(away) >= 1.5) away = null;
    }
    return { book: b, away, t: Math.max(sa?.t ?? 0, tot?.t ?? 0), total: tot?.v ?? null, mlAway: ma?.v ?? null, mlHome: mh?.v ?? null };
  });
  const real = reads.filter(r => r.book !== "15");
  const cons = reads.find(r => r.book === "15");
  const pick = (k: "away" | "total" | "mlAway" | "mlHome", odds = false): number | null => {
    const xs = real.map(r => r[k]).filter((v): v is number => v != null);
    if (xs.length) { const m = odds ? medianOdds(xs) : median(xs); return m == null || odds ? m : Math.round(m * 2) / 2; }
    return cons?.[k] ?? null;
  };
  const awaySpread = pick("away"), total = pick("total"), mlAway = pick("mlAway", true), mlHome = pick("mlHome", true);
  const la = readBook(data, "30");
  const tMax = Math.max(cutoff, ...reads.map(r => r.t));
  const res: NflWeekOpen | null = awaySpread != null || total != null || mlAway != null ? {
    awaySpread, homeSpread: awaySpread != null ? -awaySpread : null, total, mlAway, mlHome,
    at: new Date(Math.min(startMs - 2 * 60 * 1000, Math.min(tMax, cutoff + 7 * 86400000))).toISOString(),
    lookahead: la ? { awaySpread: la.awaySpread, total: la.total, mlAway: la.mlAway, mlHome: la.mlHome } : null,
  } : null;
  let out = res;
  const hasHistory = reads.some(r => r.t > 0);
  if (res && hasHistory && Date.now() > cutoff) {
    out = { ...res, basis: "week-open" };
    void saveWeekOpen(key, out);
  } else if (!hasHistory) {
    // History already cleared (completed game) or not posted yet — use the saved week open if we have one,
    // otherwise label the summer look-ahead honestly.
    const saved = await loadWeekOpen(key);
    out = saved ? { ...saved, basis: "week-open" } : la && (la.awaySpread != null || la.total != null) ? {
      awaySpread: la.awaySpread, homeSpread: la.awaySpread != null ? -la.awaySpread : null, total: la.total, mlAway: la.mlAway, mlHome: la.mlHome,
      at: "", lookahead: { awaySpread: la.awaySpread, total: la.total, mlAway: la.mlAway, mlHome: la.mlHome }, basis: "lookahead",
    } : null;
  } else if (res) {
    out = { ...res, basis: "week-open" };
  }
  _weekOpen.set(key, { ts: Date.now(), data: out, final: isFinal && (hasHistory || !!out) });
  return out;
}

/** Bounded-concurrency map so a full NFL week doesn't fire 16 history calls at once. */
async function mapLimit<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await fn(xs[k]); } }));
  return out;
}
export async function nflWeekOpens(games: { id: any; start_time?: string; status?: string }[]): Promise<Map<string, NflWeekOpen>> {
  const m = new Map<string, NflWeekOpen>();
  await mapLimit(games, 6, async g => {
    const wo = await anNflWeekOpen(g.id, g.start_time, anIsFinal(g)).catch(() => null);
    if (wo) m.set(String(g.id), wo);
  });
  return m;
}

/** Drop-in replacement for the retired v1 scoreboard: v2 games with a legacy odds[] array. */
export async function anScoreboardLegacy(league: string, opts: { date?: string; week?: number } = {}): Promise<any[]> {
  const games = await anV2Games(league, opts);
  const out = games.map(g => ({ ...g, odds: legacyOdds(g) }));
  if (league === "nfl") {
    const opens = await nflWeekOpens(games);
    for (const g of out) {
      const wo = opens.get(String(g.id));
      if (!wo) continue;
      const o = g.odds.find((x: any) => x.book_id === 30);
      const row = o ?? { book_id: 30, type: "game" };
      Object.assign(row, {
        inserted: wo.at || row.inserted || null, spread_away: wo.awaySpread ?? row.spread_away ?? null, spread_home: wo.homeSpread ?? row.spread_home ?? null,
        total: wo.total ?? row.total ?? null, ml_away: wo.mlAway ?? row.ml_away ?? null, ml_home: wo.mlHome ?? row.ml_home ?? null,
        open_basis: wo.basis ?? "week-open", lookahead: wo.lookahead,
      });
      if (!o) g.odds.unshift(row);
    }
  }
  return out;
}

// ── Line history ─────────────────────────────────────────────────────────────
export interface HistPoint { t: string; v: number | null; odds: number | null }
const _hist = new Map<string, { ts: number; data: any }>();
export async function anLineHistory(gameId: string | number): Promise<any> {
  const key = String(gameId);
  const c = _hist.get(key);
  if (c && Date.now() - c.ts < 5 * 60 * 1000) return c.data;
  const url = `https://api.actionnetwork.com/web/v2/markets/event/${encodeURIComponent(key)}/history?bookIds=15,30,68,69`;
  const { data } = await axios.get(url, { timeout: 12000, headers: AN_HEADERS });
  const thin = (h: HistPoint[], max = 160) => {
    if (h.length <= max) return h;
    const step = (h.length - 1) / (max - 1);
    return Array.from({ length: max }, (_, i) => h[Math.round(i * step)]);
  };
  const series = (book: string, typ: string, side: string): HistPoint[] => {
    const o = (data?.[book]?.event?.[typ] ?? []).find((x: any) => x.side === side && !x.is_alt_market);
    const h: any[] = Array.isArray(o?.history) ? o.history : [];
    const pts = h.filter(p => p.line_status !== "suspended").map(p => ({ t: p.updated_at, v: typ === "moneyline" ? p.odds : p.value, odds: p.odds ?? null }));
    if (!pts.length && o) pts.push({ t: new Date().toISOString(), v: typ === "moneyline" ? o.odds : o.value, odds: o.odds ?? null });
    return thin(pts.sort((a, b) => String(a.t).localeCompare(String(b.t))));
  };
  // Consensus sometimes lists both sides of a pick'em at the same number (e.g. -1 / -1),
  // which makes its away-spread history flip sign. Drop those ambiguous points.
  const consensusSpread = (): HistPoint[] => {
    const away = series("15", "spread", "away");
    const home = series("15", "spread", "home");
    const homeAt = (t: string) => { let v: number | null = null; for (const p of home) { if (p.t <= t) v = p.v; else break; } return v; };
    return away.filter(p => { const h = homeAt(p.t); return !(p.v != null && h != null && p.v !== 0 && Math.sign(p.v) === Math.sign(h)); });
  };
  const open = readBook(data, "30");
  const out = {
    gameId: key,
    opening: open ? { awaySpread: open.awaySpread, total: open.total, mlAway: open.mlAway, mlHome: open.mlHome } : null,
    books: ["68", "69", "15"].filter(b => data?.[b]).map(b => ({
      book: b === "15" ? "Consensus" : AN_BOOKS[b],
      spreadAway: b === "15" ? consensusSpread() : series(b, "spread", "away"),
      total: series(b, "total", "over"),
      mlAway: series(b, "moneyline", "away"),
      mlHome: series(b, "moneyline", "home"),
    })),
    fetchedAt: new Date().toISOString(),
  };
  _hist.set(key, { ts: Date.now(), data: out });
  return out;
}

// ── Shared sharp-money read ──────────────────────────────────────────────────
// One rule set for Line Movement, Sharp Money and End Zone so tabs never disagree.
//  • Money split: side whose money % exceeds its ticket % by ≥10 pts with ≥50% of the money
//    (lean); ≥20 pts with ≥60% of the money = sharp.
//  • Reverse line movement: ≥60% of tickets on one side while the line moved ≥0.5 the other way.
export const SHARP_RULES = { leanDiv: 10, leanMoney: 50, sharpDiv: 20, sharpMoney: 60, rlmTickets: 60, rlmMove: 0.5 };
export type SharpSide<S extends string> = { side: S | null; strength: "sharp" | "lean" | null; divergence: number | null; rlm: boolean; reason: string | null; mixed?: string | null };

function splitRead<S extends string>(aM: number | null | undefined, aT: number | null | undefined, bM: number | null | undefined, bT: number | null | undefined, a: S, b: S): SharpSide<S> {
  const R = SHARP_RULES;
  const dA = aM != null && aT != null ? aM - aT : null;
  const dB = bM != null && bT != null ? bM - bT : null;
  const cand: [S, number, number][] = [];
  if (dA != null && aM != null) cand.push([a, dA, aM]);
  if (dB != null && bM != null) cand.push([b, dB, bM]);
  cand.sort((x, y) => y[1] - x[1]);
  const top = cand[0];
  if (top && top[1] >= R.leanDiv && top[2] >= R.leanMoney) {
    const strength = top[1] >= R.sharpDiv && top[2] >= R.sharpMoney ? "sharp" : "lean";
    return { side: top[0], strength, divergence: top[1], rlm: false, reason: null };
  }
  return { side: null, strength: null, divergence: null, rlm: false, reason: null };
}

export interface SharpReadInput {
  awayTeam: string; homeTeam: string;
  spreadAwayOpen: number | null; spreadAwayCur: number | null; totalOpen: number | null; totalCur: number | null;
  spreadAwayT?: number | null; spreadAwayM?: number | null; spreadHomeT?: number | null; spreadHomeM?: number | null;
  overT?: number | null; overM?: number | null; underT?: number | null; underM?: number | null;
  mlAwayT?: number | null; mlAwayM?: number | null; mlHomeT?: number | null; mlHomeM?: number | null;
}
export interface SharpRead {
  spread: SharpSide<"away" | "home">; total: SharpSide<"over" | "under">; moneyline: SharpSide<"away" | "home">;
  hasSplits: boolean; headline: string | null;
}
export function sharpRead(x: SharpReadInput): SharpRead {
  const R = SHARP_RULES;
  const spread = splitRead(x.spreadAwayM, x.spreadAwayT, x.spreadHomeM, x.spreadHomeT, "away" as const, "home" as const);
  const total = splitRead(x.overM, x.overT, x.underM, x.underT, "over" as const, "under" as const);
  const moneyline = splitRead(x.mlAwayM, x.mlAwayT, x.mlHomeM, x.mlHomeT, "away" as const, "home" as const);
  const team = (s: "away" | "home") => (s === "away" ? x.awayTeam : x.homeTeam);

  // Spread RLM — spread is the away number; move < 0 = toward away
  const sMove = x.spreadAwayOpen != null && x.spreadAwayCur != null ? +(x.spreadAwayCur - x.spreadAwayOpen).toFixed(1) : null;
  if (sMove != null && Math.abs(sMove) >= R.rlmMove) {
    const toward: "away" | "home" = sMove < 0 ? "away" : "home";
    const against = toward === "away" ? "home" : "away";
    const tAgainst = against === "away" ? x.spreadAwayT : x.spreadHomeT;
    if (tAgainst != null && tAgainst >= R.rlmTickets) {
      if (spread.side == null || spread.side === toward) {
        spread.side = toward; spread.rlm = true; spread.strength = "sharp";
        spread.reason = `${tAgainst}% of spread bets on ${team(against)}, but the line moved ${Math.abs(sMove)} toward ${team(toward)} (reverse line movement)`;
      } else {
        // Money split says one side, the line moved the other way against the tickets — conflicting reads, pass.
        const m = against === "away" ? x.spreadAwayM : x.spreadHomeM;
        spread.mixed = `Mixed: ${m}% of spread money on ${team(against)}, but the line moved ${Math.abs(sMove)} toward ${team(toward)} — pass`;
        spread.side = null; spread.strength = null; spread.divergence = null;
      }
    }
  }
  if (spread.side && !spread.reason) {
    const m = spread.side === "away" ? x.spreadAwayM : x.spreadHomeM; const t = spread.side === "away" ? x.spreadAwayT : x.spreadHomeT;
    spread.reason = `${m}% of spread money on ${team(spread.side)} from only ${t}% of bets`;
  }
  const tMove = x.totalOpen != null && x.totalCur != null ? +(x.totalCur - x.totalOpen).toFixed(1) : null;
  if (tMove != null && Math.abs(tMove) >= R.rlmMove) {
    const toward: "over" | "under" = tMove > 0 ? "over" : "under";
    const tAgainst = toward === "over" ? x.underT : x.overT;
    if (tAgainst != null && tAgainst >= R.rlmTickets && (total.side == null || total.side === toward)) {
      total.side = toward; total.rlm = true; total.strength = "sharp";
      total.reason = `${tAgainst}% of total bets on the ${toward === "over" ? "Under" : "Over"}, but the total moved ${toward === "over" ? "up" : "down"} ${Math.abs(tMove)} (reverse line movement)`;
    } else if (tAgainst != null && tAgainst >= R.rlmTickets && total.side != null && total.side !== toward) {
      const m = total.side === "over" ? x.overM : x.underM;
      total.mixed = `Mixed: ${m}% of total money on the ${total.side === "over" ? "Over" : "Under"}, but the total moved ${toward === "over" ? "up" : "down"} ${Math.abs(tMove)} — pass`;
      total.side = null; total.strength = null; total.divergence = null;
    }
  }
  if (total.side && !total.reason) {
    const m = total.side === "over" ? x.overM : x.underM; const t = total.side === "over" ? x.overT : x.underT;
    total.reason = `${m}% of total money on the ${total.side === "over" ? "Over" : "Under"} from only ${t}% of bets`;
  }
  if (moneyline.side) {
    const m = moneyline.side === "away" ? x.mlAwayM : x.mlHomeM; const t = moneyline.side === "away" ? x.mlAwayT : x.mlHomeT;
    moneyline.reason = `${m}% of moneyline money on ${team(moneyline.side)} from only ${t}% of bets`;
  }
  const hasSplits = [x.spreadAwayT, x.overT, x.mlAwayT].some(v => v != null);
  const fmt = (n: number | null) => (n == null ? "" : n > 0 ? `+${n}` : `${n}`);
  let headline: string | null = null;
  if (spread.side) {
    const line = spread.side === "away" ? x.spreadAwayCur : (x.spreadAwayCur != null ? -x.spreadAwayCur : null);
    headline = `${spread.strength === "sharp" ? "Sharp" : "Lean"}: ${team(spread.side)} ${fmt(line)}`.trim();
  } else if (total.side) {
    headline = `${total.strength === "sharp" ? "Sharp" : "Lean"}: ${total.side === "over" ? "Over" : "Under"} ${x.totalCur ?? ""}`.trim();
  } else if (moneyline.side) {
    headline = `${moneyline.strength === "sharp" ? "Sharp" : "Lean"}: ${team(moneyline.side)} ML`;
  }
  return { spread, total, moneyline, hasSplits, headline };
}
