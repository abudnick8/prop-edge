/**
 * All-sports Parlay Check (Data Breakdown card "parlay-check"). Information only, never a Best Bet.
 *
 * Behind the PARLAY_CHECK_ALL_SPORTS flag (off by default). When the flag is off every endpoint answers
 * { enabled: false } and the card stays hidden.
 *
 * Free, keyless sources only:
 * - History: committed seeds server/data/parlay-history-{nfl,nba,mlb,nhl}.json (script/parlay-history-backfill.py),
 *   plus finished games added in memory from the Action Network public scoreboard (NBA, MLB, NHL) and
 *   nflverse games.csv (NFL). No database writes, no new settings.
 * - Tonight: Action Network public scoreboard (consensus, DraftKings fallback), ESPN scoreboard as backup.
 * - Props: Kalshi public markets API (no key).
 * - Per sport and leg type status comes from server/data/parlay-check-status.json, written by
 *   script/parlay-check-validate.ts. Nothing is turned on by hand.
 */
import type { Express } from "express";
import axios from "axios";
import nflSeed from "./data/parlay-history-nfl.json";
import nbaSeed from "./data/parlay-history-nba.json";
import mlbSeed from "./data/parlay-history-mlb.json";
import nhlSeed from "./data/parlay-history-nhl.json";
import statusJson from "./data/parlay-check-status.json";
import {
  SPORTS, SportModel, backtest, evaluateTicket, gameFromRow, isAmerican, MAX_LEGS,
  type BacktestKind, type HistRow, type Leg, type Market, type Sport, type StatusMap, type TicketInput,
} from "../shared/parlay-check";

export const HEADERS = { "User-Agent": "Mozilla/5.0", Accept: "application/json" };
const MIN = 60_000;
const HISTORY_TTL = 6 * 60 * MIN;
const TONIGHT_TTL = 10 * MIN;
const MAX_SYNC_DAYS = 45;

type Seed = { sport: Sport; source: string; from: string; through: string; games: HistRow[] };
const SEEDS: Record<Sport, Seed> = {
  nfl: nflSeed as unknown as Seed, nba: nbaSeed as unknown as Seed, mlb: mlbSeed as unknown as Seed, nhl: nhlSeed as unknown as Seed,
};
export const STATUS = statusJson as unknown as { generatedAt: string; testSeasons: Record<Sport, number>; status: StatusMap };

export function parlayCheckEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|on|yes)$/i.test(String(env.PARLAY_CHECK_ALL_SPORTS ?? "").trim());
}

export function etDay(ms: number): string {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ─── History state ─────────────────────────────────────────────────────────

const extra: Record<Sport, HistRow[]> = { nfl: [], nba: [], mlb: [], nhl: [] };
const synced: Record<Sport, string> = { nfl: SEEDS.nfl.through, nba: SEEDS.nba.through, mlb: SEEDS.mlb.through, nhl: SEEDS.nhl.through };
let models: Partial<Record<Sport, SportModel>> = {};
let historyAt = 0;
let syncError: string | null = null;
let tonightCache = new Map<string, { at: number; data: any }>();
let propsCache = new Map<string, { at: number; data: any }>();
const btCache = new Map<string, any>();

export function resetParlayCheckAllState() {
  for (const s of SPORTS) { extra[s] = []; synced[s] = SEEDS[s].through; }
  models = {}; historyAt = 0; syncError = null; tonightCache = new Map(); propsCache = new Map(); btCache.clear();
}

export function rowsFor(s: Sport): HistRow[] { return [...SEEDS[s].games, ...extra[s]]; }
export function modelFor(s: Sport): SportModel {
  if (!models[s]) models[s] = new SportModel(s, rowsFor(s).map(gameFromRow));
  return models[s]!;
}

export interface Fetchers {
  anBoard(league: Sport, date?: string): Promise<any[]>;
  espnBoard(league: Sport, date?: string): Promise<any[]>;
  nflverse(): Promise<string>;
  kalshiEvents(series: string): Promise<any[]>;
}

const ESPN_PATH: Record<Sport, string> = { nfl: "football/nfl", nba: "basketball/nba", mlb: "baseball/mlb", nhl: "hockey/nhl" };

export const defaultFetchers: Fetchers = {
  async anBoard(league, date) {
    const url = `https://api.actionnetwork.com/web/v2/scoreboard/${league}?bookIds=15,68&periods=event${date ? `&date=${date.replace(/-/g, "")}` : ""}`;
    const { data } = await axios.get(url, { timeout: 12000, headers: { ...HEADERS, Referer: "https://www.actionnetwork.com/" } });
    return Array.isArray(data?.games) ? data.games : [];
  },
  async espnBoard(league, date) {
    const url = `https://site.api.espn.com/apis/site/v2/sports/${ESPN_PATH[league]}/scoreboard${date ? `?dates=${date.replace(/-/g, "")}` : ""}`;
    const { data } = await axios.get(url, { timeout: 12000, headers: HEADERS });
    return Array.isArray(data?.events) ? data.events : [];
  },
  async nflverse() {
    const { data } = await axios.get("https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv", { timeout: 20000, headers: { "User-Agent": "Mozilla/5.0" }, responseType: "text" });
    return String(data);
  },
  async kalshiEvents(series) {
    const { data } = await axios.get("https://api.elections.kalshi.com/trade-api/v2/events", {
      params: { status: "open", series_ticker: series, with_nested_markets: true, limit: 40 }, timeout: 10000, headers: HEADERS,
    });
    return Array.isArray(data?.events) ? data.events : [];
  },
};

function mainLine(list: any[] | undefined, side: string): any | null {
  const xs = (list ?? []).filter((o: any) => o?.side === side && !o.is_alt_market && !o.is_live);
  return xs[0] ?? null;
}

/** Market from an Action Network game: consensus (15), then DraftKings (68). */
export function anMarket(g: any): Market & { book: string | null } {
  for (const b of ["15", "68"]) {
    const ev = g?.markets?.[b]?.event;
    if (!ev) continue;
    const mh = mainLine(ev.moneyline, "home"), ma = mainLine(ev.moneyline, "away");
    const sh = mainLine(ev.spread, "home"), sa = mainLine(ev.spread, "away");
    const ov = mainLine(ev.total, "over"), un = mainLine(ev.total, "under");
    if (!mh && !sh && !ov) continue;
    return {
      book: b === "15" ? "Consensus" : "DraftKings",
      mlHome: mh?.odds ?? null, mlAway: ma?.odds ?? null,
      spreadHome: sh?.value ?? null, spreadHomeOdds: sh?.odds ?? null, spreadAwayOdds: sa?.odds ?? null,
      total: ov?.value ?? null, overOdds: ov?.odds ?? null, underOdds: un?.odds ?? null,
    };
  }
  return { book: null };
}

export function anFinalRow(g: any, season: number): HistRow | null {
  if (String(g?.status) !== "complete" || !["reg", "post"].includes(String(g?.type))) return null;
  const b = g.boxscore ?? {};
  let hs = b.total_home_points, as = b.total_away_points;
  if (hs == null || as == null) { hs = b.stats?.home?.runs; as = b.stats?.away?.runs; }
  if (hs == null || as == null) return null;
  const teams: Record<number, string> = {};
  for (const t of g.teams ?? []) teams[t.id] = t.abbr;
  const home = teams[g.home_team_id], away = teams[g.away_team_id];
  if (!home || !away) return null;
  const m = anMarket(g);
  if (!m.book) return null;
  const day = etDay(Date.parse(g.start_time));
  return [day, season, g.type === "post" ? 1 : 0, home, away, Number(hs), Number(as),
    m.mlHome ?? null, m.mlAway ?? null, m.spreadHome ?? null, m.spreadHomeOdds ?? null, m.spreadAwayOdds ?? null,
    m.total ?? null, m.overOdds ?? null, m.underOdds ?? null];
}

function seasonOf(s: Sport, day: string): number {
  const y = Number(day.slice(0, 4)), mo = Number(day.slice(5, 7));
  if (s === "mlb") return y;
  if (s === "nfl") return mo <= 3 ? y - 1 : y;
  return mo <= 7 ? y - 1 : y;
}

export function nflRowsFromCsv(csv: string, after: string): HistRow[] {
  const lines = csv.trim().split(/\r?\n/);
  const head = lines[0].split(",");
  const ix = (k: string) => head.indexOf(k);
  const num = (v: string) => (v === "" || v === "NA" || v == null ? null : Number(v));
  const out: HistRow[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    const day = c[ix("gameday")];
    if (!(day > after) || c[ix("home_score")] === "NA" || c[ix("home_score")] === "") continue;
    const sl = num(c[ix("spread_line")]);
    out.push([day, Number(c[ix("season")]), c[ix("game_type")] === "REG" ? 0 : 1, c[ix("home_team")], c[ix("away_team")],
      Number(c[ix("home_score")]), Number(c[ix("away_score")]), num(c[ix("home_moneyline")]), num(c[ix("away_moneyline")]),
      sl == null ? null : -sl, num(c[ix("home_spread_odds")]), num(c[ix("away_spread_odds")]),
      num(c[ix("total_line")]), num(c[ix("over_odds")]), num(c[ix("under_odds")])]);
  }
  return out;
}

/** Adds finished games after each seed, up to yesterday (ET). Stops a sport at the first unfinished day. */
export async function syncAll(now: number, f: Fetchers = defaultFetchers): Promise<Record<Sport, number>> {
  const yesterday = addDays(etDay(now), -1);
  const added: Record<Sport, number> = { nfl: 0, nba: 0, mlb: 0, nhl: 0 };
  // NFL: one file refresh.
  if (synced.nfl < yesterday) {
    const rows = nflRowsFromCsv(await f.nflverse(), SEEDS.nfl.through).filter(r => r[0] <= yesterday);
    extra.nfl = rows; added.nfl = rows.length; synced.nfl = yesterday;
  }
  for (const s of ["nba", "mlb", "nhl"] as Sport[]) {
    let day = addDays(synced[s], 1), n = 0;
    while (day <= yesterday && n < MAX_SYNC_DAYS) {
      const games = await f.anBoard(s, day);
      const live = games.filter((g: any) => ["reg", "post"].includes(String(g.type)) && !["complete", "postponed", "cancelled", "closed"].includes(String(g.status)));
      if (live.length) break;
      for (const g of games) {
        const r = anFinalRow(g, seasonOf(s, day));
        if (r && r[0] === day) { extra[s].push(r); added[s]++; }
      }
      synced[s] = day; day = addDays(day, 1); n++;
    }
  }
  if (Object.values(added).some(x => x > 0)) { models = {}; btCache.clear(); }
  return added;
}

// ─── Tonight ───────────────────────────────────────────────────────────────

export interface TonightGame { key: string; sport: Sport; start: string; home: string; away: string; homeName: string; awayName: string; market: Market; book: string | null }

function espnMarket(c: any): Market & { book: string | null } {
  const o = (c?.odds ?? [])[0];
  if (!o) return { book: null };
  const n = (v: any) => { const x = Number(String(v ?? "").replace("+", "")); return Number.isFinite(x) && x !== 0 ? x : null; };
  const lineNum = (v: any) => { const x = Number(String(v ?? "").replace(/^[ou]/i, "").replace("+", "")); return Number.isFinite(x) ? x : null; };
  return {
    book: o.provider?.name ?? "ESPN",
    mlHome: n(o.moneyline?.home?.close?.odds), mlAway: n(o.moneyline?.away?.close?.odds),
    spreadHome: o.spread ?? lineNum(o.pointSpread?.home?.close?.line), spreadHomeOdds: n(o.pointSpread?.home?.close?.odds), spreadAwayOdds: n(o.pointSpread?.away?.close?.odds),
    total: o.overUnder ?? lineNum(o.total?.over?.close?.line), overOdds: n(o.total?.over?.close?.odds), underOdds: n(o.total?.under?.close?.odds),
  };
}

export async function buildTonight(sport: Sport, now: number, f: Fetchers = defaultFetchers): Promise<{ games: TonightGame[]; source: string }> {
  const day = etDay(now);
  const out: TonightGame[] = [];
  let source = "Action Network public scoreboard";
  let anOk = false;
  try {
    const games = await f.anBoard(sport, sport === "nfl" ? undefined : day);
    anOk = true;
    for (const g of games) {
      if (String(g.status) !== "scheduled") continue;
      if (sport !== "nfl" && etDay(Date.parse(g.start_time)) !== day) continue;
      const t: Record<number, any> = {};
      for (const x of g.teams ?? []) t[x.id] = x;
      const h = t[g.home_team_id], a = t[g.away_team_id];
      if (!h || !a) continue;
      const m = anMarket(g);
      if (!m.book) continue;
      const { book, ...market } = m;
      out.push({ key: `an-${g.id}`, sport, start: g.start_time, home: h.abbr, away: a.abbr, homeName: h.full_name, awayName: a.full_name, market, book });
    }
  } catch (e: any) { console.error("[ParlayCheckAll] Action Network tonight:", e?.message); }
  if (!out.length) {
    source = "ESPN scoreboard (DraftKings)";
    let evs: any[];
    try { evs = await f.espnBoard(sport, sport === "nfl" ? undefined : day); }
    catch (e: any) {
      // Action Network answered but had no open games (for example MLB in the offseason): that is a
      // quiet day, not an error, even if ESPN refuses the request.
      if (!anOk) throw e;
      console.error("[ParlayCheckAll] ESPN tonight:", e?.message);
      return { games: [], source: "Action Network public scoreboard" };
    }
    for (const e of evs) {
      const c = e?.competitions?.[0];
      if (c?.status?.type?.state !== "pre") continue;
      const h = c.competitors?.find((x: any) => x.homeAway === "home"), a = c.competitors?.find((x: any) => x.homeAway === "away");
      if (!h || !a) continue;
      const m = espnMarket(c);
      if (!m.book) continue;
      const { book, ...market } = m;
      out.push({ key: `espn-${e.id}`, sport, start: e.date, home: h.team?.abbreviation, away: a.team?.abbreviation, homeName: h.team?.displayName, awayName: a.team?.displayName, market, book });
    }
  }
  out.sort((x, y) => x.start.localeCompare(y.start) || x.home.localeCompare(y.home));
  return { games: out, source };
}

// ─── Kalshi props ──────────────────────────────────────────────────────────

export const KALSHI_PROP_SERIES: Record<Sport, { series: string; stat: string }[]> = {
  nba: [{ series: "KXNBAPTS", stat: "Points" }, { series: "KXNBAREB", stat: "Rebounds" }, { series: "KXNBAAST", stat: "Assists" }, { series: "KXNBA3PT", stat: "3-pointers" }],
  nhl: [{ series: "KXNHLGLS", stat: "Goals" }, { series: "KXNHLPTS", stat: "Points" }, { series: "KXNHLSOG", stat: "Shots on goal" }, { series: "KXNHLAST", stat: "Assists" }],
  mlb: [{ series: "KXMLBHITS", stat: "Hits" }, { series: "KXMLBHR", stat: "Home runs" }, { series: "KXMLBSO", stat: "Strikeouts" }],
  nfl: [{ series: "KXNFLPAYDS", stat: "Passing yards" }, { series: "KXNFLRUYDS", stat: "Rushing yards" }, { series: "KXNFLRECYDS", stat: "Receiving yards" }, { series: "KXNFLREC", stat: "Receptions" }, { series: "KXNFLTD", stat: "Touchdowns" }],
};

export interface KalshiProp { ticker: string; event: string; eventTitle: string; stat: string; label: string; yesBid: number | null; yesAsk: number | null; mid: number | null }

export function kalshiPropsFromEvents(events: any[], stat: string): KalshiProp[] {
  const out: KalshiProp[] = [];
  const d = (v: any) => { const x = Number(v); return Number.isFinite(x) && x > 0 && x < 1 ? x : null; };
  for (const e of events) {
    for (const m of e?.markets ?? []) {
      if (m.status && !["active", "open"].includes(String(m.status))) continue;
      const bid = d(m.yes_bid_dollars), ask = d(m.yes_ask_dollars);
      const mid = bid != null && ask != null ? (bid + ask) / 2 : ask ?? bid;
      const label = String(m.yes_sub_title ?? m.subtitle ?? m.title ?? "").trim();
      if (!label || mid == null) continue;
      out.push({ ticker: m.ticker, event: e.event_ticker, eventTitle: String(e.title ?? ""), stat, label: `${label} ${stat.toLowerCase()}`, yesBid: bid, yesAsk: ask, mid: Math.round(mid * 1000) / 1000 });
    }
  }
  return out;
}

export async function buildProps(sport: Sport, f: Fetchers = defaultFetchers): Promise<KalshiProp[]> {
  const out: KalshiProp[] = [];
  for (const { series, stat } of KALSHI_PROP_SERIES[sport]) {
    try { out.push(...kalshiPropsFromEvents(await f.kalshiEvents(series), stat).slice(0, 600)); }
    catch (e: any) { console.error(`[ParlayCheckAll] Kalshi ${series}:`, e?.message); }
  }
  return out.slice(0, 2500);
}

// ─── Payloads ──────────────────────────────────────────────────────────────

export function historySummary() {
  const out: Record<string, any> = {};
  for (const s of SPORTS) {
    const rows = rowsFor(s);
    out[s] = { games: rows.length, from: rows[0]?.[0] ?? null, through: synced[s], source: SEEDS[s].source, testSeason: STATUS.testSeasons?.[s] ?? null };
  }
  return out;
}

export function backtestPayload(sport: Sport, kind: BacktestKind, legs: number, now: number) {
  const key = `${sport}|${kind}|${legs}|${etDay(now)}`;
  if (btCache.has(key)) return btCache.get(key);
  const m = modelFor(sport);
  const from = addDays(etDay(now), -365);
  const r = backtest(m, kind, legs, from);
  const thin = (pts: any[], max = 60) => { if (pts.length <= max) return pts; const step = Math.ceil(pts.length / max); const o = pts.filter((_, i) => i % step === 0); if (o[o.length - 1] !== pts[pts.length - 1]) o.push(pts[pts.length - 1]); return o; };
  const out = { ...r, points: thin(r.points), from };
  btCache.set(key, out);
  return out;
}

function cleanLeg(x: any): Leg | null {
  if (!x || !SPORTS.includes(x.sport) || !["ml", "spread", "total", "prop"].includes(x.kind)) return null;
  const num = (v: any) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const m = x.market ?? {};
  return {
    sport: x.sport, gameKey: String(x.gameKey ?? "").slice(0, 80), kind: x.kind, side: x.side, line: num(x.line),
    market: {
      mlHome: num(m.mlHome), mlAway: num(m.mlAway), spreadHome: num(m.spreadHome), spreadHomeOdds: num(m.spreadHomeOdds),
      spreadAwayOdds: num(m.spreadAwayOdds), total: num(m.total), overOdds: num(m.overOdds), underOdds: num(m.underOdds),
    },
    propChance: num(x.propChance), propLabel: x.propLabel ? String(x.propLabel).slice(0, 120) : undefined,
    priceText: x.priceText ? String(x.priceText).slice(0, 16) : undefined, priceFormat: x.priceFormat,
    label: x.label ? String(x.label).slice(0, 120) : undefined,
  };
}

export function evaluatePayload(body: any) {
  const legs = (Array.isArray(body?.legs) ? body.legs : []).slice(0, MAX_LEGS + 1).map(cleanLeg);
  if (legs.some((l: Leg | null) => l === null)) return { ok: false, errors: ["One of the legs is incomplete."] };
  const sports = Array.from(new Set((legs as Leg[]).map(l => l.sport)));
  const ms: Partial<Record<Sport, SportModel>> = {};
  for (const s of sports) ms[s] = modelFor(s);
  const v = body?.setup?.venue;
  const input: TicketInput = {
    legs: legs as Leg[], priceText: body?.priceText ? String(body.priceText).slice(0, 16) : undefined, priceFormat: body?.priceFormat,
    setup: {
      venue: ["sportsbook", "kalshi", "polymarket", "polymarket_us"].includes(v) ? v : "kalshi",
      contracts: Math.min(1_000_000, Math.max(1, Number(body?.setup?.contracts) || 100)), maker: !!body?.setup?.maker,
      polymarketUsRate: Number.isFinite(Number(body?.setup?.polymarketUsRate)) ? Math.min(0.2, Math.max(0, Number(body.setup.polymarketUsRate))) : undefined,
    },
  };
  return evaluateTicket(input, ms, STATUS.status);
}

async function ensureHistory(now: number, f: Fetchers) {
  if (now - historyAt <= HISTORY_TTL) return;
  try { await syncAll(now, f); syncError = null; }
  catch (e: any) { syncError = "Could not add the newest games yet"; console.error("[ParlayCheckAll] sync:", e?.message); }
  historyAt = now;
}

export function registerParlayCheckRoutes(app: Express, f: Fetchers = defaultFetchers, env: NodeJS.ProcessEnv = process.env) {
  const off = (res: any) => res.json({ enabled: false });
  app.get("/api/data-breakdown/parlay-check", async (_req, res) => {
    if (!parlayCheckEnabled(env)) return off(res);
    const now = Date.now();
    try {
      await ensureHistory(now, f);
      res.json({ enabled: true, history: historySummary(), status: STATUS.status, statusGeneratedAt: STATUS.generatedAt, syncError, maxLegs: MAX_LEGS, updatedAt: new Date(now).toISOString() });
    } catch (e: any) { console.error("[ParlayCheckAll]", e?.message); res.status(500).json({ error: "Failed to load the parlay check" }); }
  });
  app.get("/api/data-breakdown/parlay-check/tonight", async (req, res) => {
    if (!parlayCheckEnabled(env)) return off(res);
    const sport = String(req.query.sport ?? "") as Sport;
    if (!SPORTS.includes(sport)) return res.status(400).json({ error: "Unknown sport" });
    const now = Date.now(), key = `${sport}|${etDay(now)}`;
    try {
      const c = tonightCache.get(key);
      if (!c || now - c.at > TONIGHT_TTL) tonightCache.set(key, { at: now, data: await buildTonight(sport, now, f) });
      res.json({ enabled: true, ...tonightCache.get(key)!.data });
    } catch (e: any) { console.error("[ParlayCheckAll] tonight:", e?.message); res.json({ enabled: true, games: [], error: "Tonight's games could not be loaded" }); }
  });
  app.get("/api/data-breakdown/parlay-check/props", async (req, res) => {
    if (!parlayCheckEnabled(env)) return off(res);
    const sport = String(req.query.sport ?? "") as Sport;
    if (!SPORTS.includes(sport)) return res.status(400).json({ error: "Unknown sport" });
    const now = Date.now();
    try {
      const c = propsCache.get(sport);
      if (!c || now - c.at > TONIGHT_TTL) propsCache.set(sport, { at: now, data: await buildProps(sport, f) });
      res.json({ enabled: true, props: propsCache.get(sport)!.data, source: "Kalshi public markets API" });
    } catch (e: any) { res.json({ enabled: true, props: [], error: "Kalshi props could not be loaded" }); }
  });
  app.get("/api/data-breakdown/parlay-check/backtest", async (req, res) => {
    if (!parlayCheckEnabled(env)) return off(res);
    const sport = String(req.query.sport ?? "") as Sport;
    const kind = (req.query.kind === "spread" ? "spread" : "ml") as BacktestKind;
    const legs = Math.min(MAX_LEGS, Math.max(1, Math.floor(Number(req.query.legs) || 3)));
    if (!SPORTS.includes(sport)) return res.status(400).json({ error: "Unknown sport" });
    const now = Date.now();
    await ensureHistory(now, f);
    res.json({ enabled: true, ...backtestPayload(sport, kind, legs, now) });
  });
  app.post("/api/data-breakdown/parlay-check/evaluate", (req, res) => {
    if (!parlayCheckEnabled(env)) return off(res);
    try { res.json({ enabled: true, ...evaluatePayload(req.body) }); }
    catch (e: any) { console.error("[ParlayCheckAll] evaluate:", e?.message); res.status(500).json({ error: "Could not check this ticket" }); }
  });
}

export { isAmerican };
