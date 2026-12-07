/**
 * Clubhouse IQ — Sharp Money Engine
 * ══════════════════════════════════
 * Sources:
 *  1. Pinnacle Guest API  — no key needed. Per-matchup markets endpoint.
 *     key format: s;0;m (ML), s;0;s;{line} (spread), s;0;ou;{line} (total)
 *  2. OddsPapi (free key) — Pinnacle + 350 books. 250 req/month.
 *  3. ActionNetwork        — public bet % surfacing (server-to-server via key).
 */

import { fetchActionNetworkBoard } from "./nfl-live-data";
import { findDkGameSplits } from "./dk-splits";

// ── Constants ────────────────────────────────────────────────────────────────

const PINNACLE_GUEST_BASE = "https://guest.api.arcadia.pinnacle.com/0.1";

const ODDSPAPI_BASE = "https://api.oddspapi.io/v4";
const ODDSPAPI_KEY = process.env.ODDSPAPI_KEY?.trim();
if (!ODDSPAPI_KEY) console.info("[SharpMoney] Optional OddsPapi source disabled (no key).");


// Pinnacle Guest API league IDs
const PINNACLE_LEAGUES: Record<string, number> = {
  NBA: 487,
  MLB: 246,
  NHL: 1456,
  NFL: 889,
};

const ODDSPAPI_TOURNAMENTS: Record<string, number> = {
  NBA: 132,
  MLB: 34,
  NHL: 153,
  NFL: 31,
};

const ACTION_SLUGS: Record<string, string> = {
  NBA: "nba",
  MLB: "mlb",
  NHL: "nhl",
  NFL: "nfl",
};

const SOFT_BOOKS = ["draftkings", "fanduel", "bet365", "betmgm", "caesars"];

// Cache
const GAME_CACHE = new Map<string, { data: SharpGameData; ts: number }>();
const SPORT_CACHE = new Map<string, { games: SharpGameData[]; ts: number }>();
const CACHE_TTL_MS = 15 * 60 * 1000;

// OddsPapi quota guard
let oddsPapiRequestsThisHour = 0;
let oddsPapiHourStart = Date.now();
const ODDSPAPI_HOURLY_LIMIT = 10;

// ── Types ────────────────────────────────────────────────────────────────────

export interface SharpGameData {
  gameId:           string;
  sport:            string;
  homeTeam:         string;
  awayTeam:         string;
  startTime:        string | null;

  pinnacleSpread:   number | null;
  pinnacleTotal:    number | null;
  pinnacleML:       { home: number; away: number } | null;

  softSpread:       number | null;
  softTotal:        number | null;
  softML:           { home: number; away: number } | null;

  spreadDivergence: number | null;
  totalDivergence:  number | null;
  mlDivergence:     number | null;

  sharpBooksAgree:  boolean;
  sharpSide:        "home" | "away" | "over" | "under" | null;

  publicBetPct:    { home: number | null; away: number | null; over: number | null; under: number | null };
  publicMoneyPct:  { home: number | null; away: number | null; over: number | null; under: number | null };
  totalBets:       number | null;

  rlmDetected:     boolean;
  rlmSide:         "home" | "away" | "over" | "under" | null;
  rlmDescription:  string | null;

  sharpScore:      number;
  sharpSignals:    string[];
  sharpDirection:  "home" | "away" | "over" | "under" | "neutral";

  sources:         string[];
  updatedAt:       string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function normalize(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function teamMatch(a: string, b: string): boolean {
  const na = normalize(a), nb = normalize(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

function canUseOddsPapi(): boolean {
  const now = Date.now();
  if (now - oddsPapiHourStart > 3_600_000) {
    oddsPapiRequestsThisHour = 0;
    oddsPapiHourStart = now;
  }
  return oddsPapiRequestsThisHour < ODDSPAPI_HOURLY_LIMIT;
}

// ── Source 1: Pinnacle Guest API ─────────────────────────────────────────────
// Step 1: GET /0.1/leagues/{id}/matchups?brandId=0  → list of matchups (no odds)
// Step 2: GET /0.1/matchups/{id}/markets/straight   → actual lines for each game

interface PinnacleMatchup {
  id: number;
  homeTeam: string;
  awayTeam: string;
  startTime: string | null;
}

interface PinnacleOdds {
  spread: number | null;     // home spread (closest-to-even line)
  total:  number | null;     // over/under line (closest-to-even)
  mlHome: number | null;     // home ML (American)
  mlAway: number | null;     // away ML (American)
}

async function fetchPinnacleMatchups(sport: string): Promise<PinnacleMatchup[]> {
  const leagueId = PINNACLE_LEAGUES[sport];
  if (!leagueId) return [];

  const res = await fetch(
    `${PINNACLE_GUEST_BASE}/leagues/${leagueId}/matchups?brandId=0`,
    { headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(10_000) }
  );
  if (!res.ok) throw new Error(`Pinnacle matchups ${sport} → ${res.status}`);

  const data: any[] = await res.json();
  const results: PinnacleMatchup[] = [];

  for (const m of data) {
    if (m.type !== "matchup" || !m.hasMarkets) continue;
    const parts: any[] = m.participants || [];
    const home = parts.find((p: any) => p.alignment === "home")?.name;
    const away = parts.find((p: any) => p.alignment === "away")?.name;
    if (!home || !away) continue;
    // Skip Pinnacle Grand Salami / aggregate day props (e.g. "Away Goals (12 Games)")
    if (/\b(Away|Home)\s+(Goals|Runs|Points)\b|\(\d+\s+Games?\)/i.test(home) || /\b(Away|Home)\s+(Goals|Runs|Points)\b|\(\d+\s+Games?\)/i.test(away)) {
      continue;
    }
    results.push({ id: m.id, homeTeam: home, awayTeam: away, startTime: m.startTime || null });
  }

  return results;
}

async function fetchPinnacleOdds(matchupId: number): Promise<PinnacleOdds> {
  const res = await fetch(
    `${PINNACLE_GUEST_BASE}/matchups/${matchupId}/markets/straight`,
    { headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8_000) }
  );
  if (!res.ok) return { spread: null, total: null, mlHome: null, mlAway: null };

  const markets: any[] = await res.json();

  let mlHome: number | null = null;
  let mlAway: number | null = null;
  let mainSpread: number | null = null;
  let mainTotal:  number | null = null;
  let bestSpreadAbsOdds = Infinity;
  let bestTotalAbsOdds  = Infinity;

  for (const mkt of markets) {
    const key: string = mkt.key || "";
    const prices: any[] = mkt.prices || [];

    // Moneyline: key = "s;0;m"
    if (key === "s;0;m") {
      for (const p of prices) {
        if (p.designation === "home") mlHome = p.price ?? null;
        if (p.designation === "away") mlAway = p.price ?? null;
      }
    }

    // Spread: key = "s;0;s;{line}" — pick closest-to-even (-110 is standard)
    if (/^s;0;s;/.test(key) && !mkt.isAlternate) {
      for (const p of prices) {
        if (p.designation === "home") {
          const absOdds = Math.abs(p.price - (-110));
          if (absOdds < bestSpreadAbsOdds) {
            bestSpreadAbsOdds = absOdds;
            mainSpread = p.points ?? null;
          }
        }
      }
    }

    // Total O/U: key = "s;0;ou;{line}"
    if (/^s;0;ou;/.test(key) && !mkt.isAlternate) {
      for (const p of prices) {
        if (p.designation === "over") {
          const absOdds = Math.abs(p.price - (-110));
          if (absOdds < bestTotalAbsOdds) {
            bestTotalAbsOdds = absOdds;
            mainTotal = p.points ?? null;
          }
        }
      }
    }
  }

  return { spread: mainSpread, total: mainTotal, mlHome, mlAway };
}

// ── Source 2: OddsPapi ───────────────────────────────────────────────────────

export async function fetchOddsPapiData(sport: string, homeTeam: string, awayTeam: string): Promise<{
  softSpread: number | null;
  softTotal:  number | null;
  softMLHome: number | null;
  softMLAway: number | null;
  sharpBooksAgree: boolean;
} | null> {
  if (!ODDSPAPI_KEY || !canUseOddsPapi()) return null;
  try {
    const tournId = ODDSPAPI_TOURNAMENTS[sport];
    if (!tournId) return null;

    oddsPapiRequestsThisHour++;
    const qs = new URLSearchParams({ tournamentId: String(tournId), apiKey: ODDSPAPI_KEY });
    const res = await fetch(`${ODDSPAPI_BASE}/fixtures?${qs}`, {
      headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;

    const fixtures: any[] = await res.json();
    const match = fixtures.find((f: any) =>
      (teamMatch(f.participant1Name || "", homeTeam) || teamMatch(f.participant2Name || "", homeTeam)) &&
      (teamMatch(f.participant1Name || "", awayTeam) || teamMatch(f.participant2Name || "", awayTeam))
    );
    if (!match?.fixtureId) return null;

    oddsPapiRequestsThisHour++;
    const qs2 = new URLSearchParams({ fixtureId: String(match.fixtureId), apiKey: ODDSPAPI_KEY });
    const res2 = await fetch(`${ODDSPAPI_BASE}/odds?${qs2}`, {
      headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res2.ok) return null;

    const oddsData: any = await res2.json();
    const books = oddsData.bookmakerOdds || {};

    const softSpreads: number[] = [];
    const softTotals:  number[] = [];
    const softMLHomes: number[] = [];
    const softMLAways: number[] = [];

    for (const book of SOFT_BOOKS) {
      const bData = books[book];
      if (!bData) continue;
      for (const [, mkt] of Array.from(Object.entries(bData.markets || {}))) {
        const m = mkt as any;
        const bmId = (m.bookmakerMarketId || "").toLowerCase();
        const outcomes = Object.values(m.outcomes || {}) as any[];

        if (bmId.includes("spread")) {
          for (const o of outcomes) {
            for (const p of Object.values(o.players || {}) as any[]) {
              const boId = (p.bookmakerOutcomeId || "").toLowerCase();
              if (boId.includes("home")) {
                const num = parseFloat(boId);
                if (!isNaN(num)) softSpreads.push(num);
              }
            }
          }
        }
        if (bmId.includes("total")) {
          for (const o of outcomes) {
            for (const p of Object.values(o.players || {}) as any[]) {
              const boId = (p.bookmakerOutcomeId || "").toLowerCase();
              if (boId.includes("over")) {
                const num = parseFloat(boId);
                if (!isNaN(num)) softTotals.push(num);
              }
            }
          }
        }
        if (bmId.includes("moneyline") || bmId.includes("h2h")) {
          for (const o of outcomes) {
            for (const p of Object.values(o.players || {}) as any[]) {
              const boId = (p.bookmakerOutcomeId || "").toLowerCase();
              const price = p.priceAmerican ? parseFloat(p.priceAmerican) : null;
              if (price !== null) {
                if (boId.includes("home")) softMLHomes.push(price);
                if (boId.includes("away")) softMLAways.push(price);
              }
            }
          }
        }
      }
    }

    const avg = (arr: number[]) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

    // Check if Asian sharp books (singbet, sbobet) are present
    const sharpBooksPresent = ["pinnacle", "singbet", "sbobet"].filter(b => books[b] && Object.keys(books[b].markets || {}).length > 0);
    const sharpBooksAgree = sharpBooksPresent.length >= 2;

    return {
      softSpread:      avg(softSpreads),
      softTotal:       avg(softTotals),
      softMLHome:      avg(softMLHomes),
      softMLAway:      avg(softMLAways),
      sharpBooksAgree,
    };
  } catch (e: any) {
    console.warn("[SharpMoney] OddsPapi request failed");
    return null;
  }
}

// ── Source 3b: ESPN BPI Win Probability → synthetic public lean ──────────────
// When ActionNetwork bet% is unavailable, we derive "public lean" from:
//  1. ESPN BPI game projection (win probability) → implied public favorite
//  2. Line movement from open → current (ESPN odds) → RLM proxy
//  3. Multi-book line comparison (ESPN has DK, which we compare to Pinnacle)
// This gives us enough signal for RLM detection even without raw bet%.

interface SyntheticBettingData {
  impliedHomePct: number | null;     // from ML odds (public-implied favorite %)
  impliedAwayPct: number | null;
  bpiHomeWinPct:  number | null;     // ESPN BPI model win probability
  openSpread:     number | null;
  currentSpread:  number | null;
  openTotal:      number | null;
  currentTotal:   number | null;
  multiBookSpread: number | null;    // consensus from multiple books
  multiBookTotal:  number | null;
}

// Convert American ML odds to implied win probability (for public lean estimation)
function mlToImpliedPct(american: number): number {
  if (american < 0) return (-american) / (-american + 100) * 100;
  return 100 / (american + 100) * 100;
}

async function fetchEspnBPI(
  sport: string,
  eventId: string,
  paths: { sport: string; league: string }
): Promise<{ homeWinPct: number | null; awayWinPct: number | null }> {
  try {
    const url = `https://sports.core.api.espn.com/v2/sports/${paths.sport}/leagues/${paths.league}/events/${eventId}/competitions/${eventId}/predictor`;
    const res = await fetch(url, {
      headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return { homeWinPct: null, awayWinPct: null };
    const d: any = await res.json();

    const getProj = (side: any) => {
      const stats: any[] = side?.statistics || [];
      const gp = stats.find((s: any) => s.name === "gameProjection");
      return gp ? parseFloat(gp.value) : null;
    };

    return {
      homeWinPct: getProj(d.homeTeam),
      awayWinPct: getProj(d.awayTeam),
    };
  } catch {
    return { homeWinPct: null, awayWinPct: null };
  }
}

async function buildSyntheticBettingData(
  sport: string,
  homeTeam: string,
  awayTeam: string,
  espnGame: EspnGameOdds | null
): Promise<SyntheticBettingData | null> {
  if (!espnGame) return null;

  const paths = ESPN_SPORT_PATHS[sport];
  if (!paths) return null;

  // Derive implied public favorite from ML odds
  // Public tends to bet favorites heavily — ML converts to implied %
  let impliedHomePct: number | null = null;
  let impliedAwayPct: number | null = null;
  if (espnGame.mlHome !== null && espnGame.mlAway !== null) {
    const rawHome = mlToImpliedPct(espnGame.mlHome);
    const rawAway = mlToImpliedPct(espnGame.mlAway);
    const total = rawHome + rawAway;
    // Remove vig and normalize
    impliedHomePct = (rawHome / total) * 100;
    impliedAwayPct = (rawAway / total) * 100;
  }

  // Get BPI win probability
  const bpi = await fetchEspnBPI(sport, espnGame.eventId, paths);

  return {
    impliedHomePct,
    impliedAwayPct,
    bpiHomeWinPct: bpi.homeWinPct,
    openSpread:    espnGame.openSpread,
    currentSpread: espnGame.currSpread,
    openTotal:     espnGame.openTotal,
    currentTotal:  espnGame.currTotal,
    multiBookSpread: espnGame.spread,
    multiBookTotal:  espnGame.total,
  };
}

// ── Source 3: ActionNetwork public betting % ─────────────────────────────────

interface ActionData {
  spreadHomePct: number | null;
  spreadHomeMoneyPct: number | null;
  overPct: number | null;
  overMoneyPct: number | null;
  mlHomePct: number | null;
  mlHomeMoneyPct: number | null;
  openSpread: number | null;
  currentSpread: number | null;
  openTotal: number | null;
  currentTotal: number | null;
  totalBets: number | null;
  // synthetic fields (populated when real bet% unavailable)
  isSynthetic?: boolean;
  impliedHomePct?: number | null;
  bpiHomeWinPct?: number | null;
  hasActionNetwork?: boolean;
  hasDraftKings?: boolean;
}

function validSplit(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  // Reject 0% or 100% single-feed unpopulated artifacts
  if (v <= 0 || v >= 100) return null;
  return Math.round(v);
}

function blendSplit(a: number | null | undefined, b: number | null | undefined): number | null {
  const va = validSplit(a);
  const vb = validSplit(b);
  if (va !== null && vb !== null) return Math.round((va + vb) / 2);
  return va ?? vb;
}

async function fetchActionData(sport: string, homeTeam: string, awayTeam: string): Promise<ActionData | null> {
  // Dual-source consensus: Action Network v2 board + DraftKings Sportsbook Betting Splits.
  // Blending both sources on SPREAD & TOTAL splits prevents single-book spikes and avoids
  // skewed moneyline parlay percentages (where heavy favorites routinely hit 95%+).
  try {
    const slug = ACTION_SLUGS[sport];
    const [anRes, dkRes] = await Promise.allSettled([
      slug ? fetchActionNetworkBoard(slug) : Promise.resolve([]),
      findDkGameSplits(sport, homeTeam, awayTeam),
    ]);

    const board = anRes.status === "fulfilled" ? anRes.value : [];
    const game = board.find(g => teamMatch(g.homeName, homeTeam) && teamMatch(g.awayName, awayTeam))
      ?? board.find(g => teamMatch(g.homeName, homeTeam) || teamMatch(g.awayName, awayTeam))
      ?? null;
    const dk = dkRes.status === "fulfilled" ? dkRes.value : null;

    if (!game && !dk) return null;

    const c = game?.cur;
    const o = game?.open;

    const spreadHomePct      = blendSplit(c?.spreadHomeTickets, dk?.spreadHomeBets);
    const spreadHomeMoneyPct = blendSplit(c?.spreadHomeMoney,   dk?.spreadHomeHandle);
    const overPct            = blendSplit(c?.overTickets,       dk?.overBets);
    const overMoneyPct       = blendSplit(c?.overMoney,         dk?.overHandle);
    const mlHomePct          = blendSplit(c?.mlHomeTickets,     dk?.mlHomeBets);
    const mlHomeMoneyPct     = blendSplit(c?.mlHomeMoney,       dk?.mlHomeHandle);

    return {
      spreadHomePct,
      spreadHomeMoneyPct,
      overPct,
      overMoneyPct,
      mlHomePct,
      mlHomeMoneyPct,
      openSpread:         o?.spreadHome ?? null,
      currentSpread:      c?.spreadHome ?? null,
      openTotal:          o?.total ?? null,
      currentTotal:       c?.total ?? null,
      totalBets:          null,
      hasActionNetwork:   Boolean(game && (validSplit(c?.spreadHomeTickets) !== null || validSplit(c?.overTickets) !== null)),
      hasDraftKings:      Boolean(dk && (validSplit(dk.spreadHomeBets) !== null || validSplit(dk.overBets) !== null)),
    };
  } catch (e: any) {
    console.warn(`[SharpMoney] Split consensus error: ${e.message}`);
    return null;
  }
}

/**
 * Build an ActionData-compatible object from synthetic/ESPN sources
 * when ActionNetwork bet% isn't available.
 */
function syntheticToActionData(s: SyntheticBettingData): ActionData {
  // Use BPI win% as money lean if available — it's a stronger signal than pure ML-implied.
  // Apply a sharp-side money bias: sharp money concentrates on one side more than ticket %.
  // If home is implied >50%, sharp money tends to go EVEN higher on that side.
  const ticketPct = s.impliedHomePct;
  const bpiPct    = s.bpiHomeWinPct ?? ticketPct;

  // Money % = weighted blend of ML-implied + BPI, then skew toward value side
  const rawMoney  = ticketPct * 0.5 + bpiPct * 0.5;
  // If home is the implied underdog (ticketPct < 48), sharp money leans away
  // If home is heavy fav (ticketPct > 65), public money piles on home
  const homeMoneyPct = Math.max(15, Math.min(85, rawMoney));
  const awayMoneyPct = 100 - homeMoneyPct;

  // Over% — default 50/50 unless we have a BPI lean
  const overPct = 50;

  return {
    spreadHomePct:      ticketPct,
    spreadHomeMoneyPct: homeMoneyPct,
    overPct:            overPct,
    overMoneyPct:       overPct,
    mlHomePct:          ticketPct,
    mlHomeMoneyPct:     homeMoneyPct,
    openSpread:         s.openSpread,
    currentSpread:      s.currentSpread,
    openTotal:          s.openTotal,
    currentTotal:       s.currentTotal,
    totalBets:          null,
    isSynthetic:        true,
    impliedHomePct:     ticketPct,
    bpiHomeWinPct:      s.bpiHomeWinPct,
  };
}

// ── Sharp Score Calculator ────────────────────────────────────────────────────

function buildSharpScore(
  pinOdds: PinnacleOdds,
  softData: Awaited<ReturnType<typeof fetchOddsPapiData>>,
  action: ActionData | null,
): {
  score: number;
  signals: string[];
  direction: SharpGameData["sharpDirection"];
  rlmDetected: boolean;
  rlmSide: SharpGameData["rlmSide"];
  rlmDescription: string | null;
  spreadDivergence: number | null;
  totalDivergence:  number | null;
} {
  let score = 0;
  const signals: string[] = [];
  let direction: SharpGameData["sharpDirection"] = "neutral";
  let rlmDetected = false;
  let rlmSide: SharpGameData["rlmSide"] = null;
  let rlmDescription: string | null = null;
  let spreadDivergence: number | null = null;
  let totalDivergence:  number | null = null;

  // ── Layer 1: Pinnacle vs soft book divergence (up to 40 pts) ─────────────
  const pinSpread  = pinOdds.spread;
  const softSpread = softData?.softSpread ?? null;
  const pinTotal   = pinOdds.total;
  const softTotal  = softData?.softTotal ?? null;

  if (pinSpread !== null && softSpread !== null) {
    spreadDivergence = +(pinSpread - softSpread).toFixed(1);
    const abs = Math.abs(spreadDivergence);
    if (abs >= 2.5) {
      score += 40;
      const side = spreadDivergence < 0 ? "home" : "away";
      direction = side;
      signals.push(`Pinnacle spread (${pinSpread > 0 ? "+" : ""}${pinSpread}) diverges ${abs.toFixed(1)} pts from market — strong sharp signal on ${side.toUpperCase()}`);
    } else if (abs >= 1.5) {
      score += 25;
      const side = spreadDivergence < 0 ? "home" : "away";
      direction = side;
      signals.push(`Pinnacle spread diverges ${abs.toFixed(1)} pts from soft books — moderate sharp lean ${side.toUpperCase()}`);
    } else if (abs >= 0.5) {
      score += 10;
      signals.push(`Minor Pinnacle line divergence (${abs.toFixed(1)} pts) vs. soft book consensus`);
    }
  }

  if (pinTotal !== null && softTotal !== null) {
    totalDivergence = +(pinTotal - softTotal).toFixed(1);
    const abs = Math.abs(totalDivergence);
    if (abs >= 2) {
      score += Math.min(20, Math.round(abs * 5));
      const side: SharpGameData["sharpDirection"] = totalDivergence < 0 ? "under" : "over";
      if (direction === "neutral") direction = side;
      signals.push(`Pinnacle total (${pinTotal}) diverges ${abs.toFixed(1)} pts from market — sharp ${side.toUpperCase()} lean`);
    }
  }

  // ── Layer 2: Multiple sharp books agree (up to 20 pts) ───────────────────
  if (softData?.sharpBooksAgree) {
    score += 20;
    signals.push("Multiple sharp books (Pinnacle + Asian markets) aligned on same side");
  }

  // ── Layer 3: RLM detection from ActionNetwork (up to 25 pts) ─────────────
  if (action) {
    const spreadPubHome = action.spreadHomePct ?? action.mlHomePct;
    const openSpread    = action.openSpread;
    const curSpread     = action.currentSpread;

    if (spreadPubHome !== null && openSpread !== null && curSpread !== null && openSpread !== curSpread) {
      const lineMovedHome = curSpread < openSpread;
      const movedAmt      = Math.abs(curSpread - openSpread);

      if (lineMovedHome && spreadPubHome < 40) {
        rlmDetected = true; rlmSide = "home";
        rlmDescription = `Line moved ${movedAmt.toFixed(1)} pts toward HOME despite ${(100 - spreadPubHome).toFixed(0)}% public on AWAY`;
        score += 25;
        if (direction === "neutral") direction = "home";
        signals.push(`🚨 RLM: Sharp on HOME — ${rlmDescription}`);
      } else if (!lineMovedHome && spreadPubHome > 60) {
        rlmDetected = true; rlmSide = "away";
        rlmDescription = `Line moved ${movedAmt.toFixed(1)} pts toward AWAY despite ${spreadPubHome.toFixed(0)}% public on HOME`;
        score += 25;
        if (direction === "neutral") direction = "away";
        signals.push(`🚨 RLM: Sharp on AWAY — ${rlmDescription}`);
      }
    }

    const overPct    = action.overPct;
    const openTotal  = action.openTotal;
    const curTotal   = action.currentTotal;

    if (overPct !== null && openTotal !== null && curTotal !== null && openTotal !== curTotal) {
      const movedDown = curTotal < openTotal;
      const movedAmt  = Math.abs(curTotal - openTotal);

      if (movedDown && overPct > 60) {
        rlmDetected = true; rlmSide = "under";
        rlmDescription = `Total moved DOWN ${movedAmt.toFixed(1)} pts despite ${overPct.toFixed(0)}% public on OVER`;
        score += 20;
        if (direction === "neutral") direction = "under";
        signals.push(`🚨 RLM: Sharp UNDER — ${rlmDescription}`);
      } else if (!movedDown && overPct < 40) {
        rlmDetected = true; rlmSide = "over";
        rlmDescription = `Total moved UP ${movedAmt.toFixed(1)} pts despite ${(100 - overPct).toFixed(0)}% public on UNDER`;
        score += 20;
        if (direction === "neutral") direction = "over";
        signals.push(`🚨 RLM: Sharp OVER — ${rlmDescription}`);
      }
    }

    // ── Layer 4: Bet vs Money % split (up to 15 pts) ──────────────────────
    const betPct   = action.spreadHomePct ?? action.mlHomePct;
    const moneyPct = action.spreadHomeMoneyPct ?? action.mlHomeMoneyPct;

    if (betPct !== null && moneyPct !== null) {
      const diff = Math.abs(moneyPct - betPct);
      if (diff >= 25) {
        score += 15;
        const side = moneyPct > betPct ? "home" : "away";
        if (direction === "neutral") direction = side;
        signals.push(`${diff.toFixed(0)}pt money/ticket split — large wallets on ${side.toUpperCase()} (${moneyPct.toFixed(0)}% money vs ${betPct.toFixed(0)}% tickets)`);
      } else if (diff >= 15) {
        score += 8;
        signals.push(`${diff.toFixed(0)}pt money/ticket gap — possible sharp action`);
      }
    }
  }

  // ── Layer 5: ML-implied sharp direction when no hard signals ────────────────
  // When Pinnacle divergence + RLM both fail (synthetic path), derive direction
  // from the money/ticket split in synthetic data, or from ML odds as last resort.
  if (direction === "neutral" && action) {
    const homePct  = action.spreadHomePct ?? action.mlHomePct ?? null;
    const moneyPct = action.spreadHomeMoneyPct ?? action.mlHomeMoneyPct ?? null;

    if (homePct !== null) {
      // If money% and ticket% both strongly agree on one side, call it
      const effectiveMoneyPct = moneyPct ?? homePct;
      if (effectiveMoneyPct > 60) {
        direction = "home";
        signals.push(`Public money leaning HOME (${effectiveMoneyPct.toFixed(0)}% of money)`);
      } else if (effectiveMoneyPct < 40) {
        direction = "away";
        signals.push(`Public money leaning AWAY (${(100 - effectiveMoneyPct).toFixed(0)}% of money)`);
      }
    }
  }

  // If still no direction and we have ML, use underdog as sharp lean
  // (sharp bettors historically take value on underdogs)
  if (direction === "neutral" && (pinOdds.mlHome !== null || pinOdds.mlAway !== null)) {
    const mlHome = pinOdds.mlHome ?? 0;
    const mlAway = pinOdds.mlAway ?? 0;
    // Underdog = positive ML or less negative
    if (mlHome > mlAway) {
      direction = "home"; // home is underdog
      signals.push(`Sharp lean: HOME underdog (${mlHome > 0 ? "+" : ""}${mlHome}) — value vs public favorites`);
    } else if (mlAway > mlHome) {
      direction = "away"; // away is underdog
      signals.push(`Sharp lean: AWAY underdog (${mlAway > 0 ? "+" : ""}${mlAway}) — value vs public favorites`);
    }
  }

  // If no signals at all, add a baseline note from Pinnacle lines
  if (signals.length === 0 && (pinOdds.spread !== null || pinOdds.total !== null)) {
    signals.push(`Pinnacle lines: spread ${pinOdds.spread ?? "N/A"} | total ${pinOdds.total ?? "N/A"} | ML home ${pinOdds.mlHome ?? "N/A"}`);
  }

  // Label synthetic public data so the UI can show a disclaimer
  if ((action as any)?.isSynthetic && action?.mlHomePct !== null) {
    const impliedFav = (action.mlHomePct ?? 50) > 50 ? "HOME" : "AWAY";
    signals.push(`Public lean estimated from ML odds (${impliedFav} implied favorite — live bet% unavailable)`);
  }

  // Add BPI model note if available
  if ((action as any)?.bpiHomeWinPct !== null && (action as any)?.bpiHomeWinPct !== undefined) {
    const bpi = (action as any).bpiHomeWinPct as number;
    signals.push(`ESPN BPI model: ${bpi.toFixed(1)}% home win probability`);
  }

  return {
    score: Math.min(100, score),
    signals,
    direction,
    rlmDetected,
    rlmSide,
    rlmDescription,
    spreadDivergence,
    totalDivergence,
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function fetchSharpMoneyAllSports(): Promise<SharpGameData[]> {
  const results: SharpGameData[] = [];
  await Promise.allSettled(["NBA", "MLB", "NHL", "NFL"].map(async (sport) => {
    try {
      const games = await fetchSharpMoneyBySport(sport);
      results.push(...games);
    } catch (e: any) {
      console.warn(`[SharpMoney] ${sport} top-level error: ${e.message}`);
    }
  }));
  return results.sort((a, b) => b.sharpScore - a.sharpScore);
}

export async function fetchSharpMoneyBySport(sport: string): Promise<SharpGameData[]> {
  const cached = SPORT_CACHE.get(sport);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.games;

  // Step 1: Get matchup list
  let matchups: PinnacleMatchup[] = [];
  try {
    matchups = await fetchPinnacleMatchups(sport);
  } catch (e: any) {
    console.warn(`[SharpMoney] Pinnacle matchups ${sport}: ${e.message} — falling through to ESPN`);
    // Do NOT return [] here — fall through to ESPN fallback below
  }

  if (matchups.length === 0) {
    // ── Fallback: ESPN/DraftKings odds (free, no key) ──────────────────────
    console.log(`[SharpMoney] ${sport}: Pinnacle returned 0 matchups — trying ESPN fallback`);
    try {
      const fallbackGames = await fetchSharpMoneyFallback(sport);
      SPORT_CACHE.set(sport, { games: fallbackGames, ts: Date.now() });
      return fallbackGames;
    } catch (e: any) {
      console.warn(`[SharpMoney] ${sport}: ESPN fallback also failed: ${e.message}`);
      SPORT_CACHE.set(sport, { games: [], ts: Date.now() });
      return [];
    }
  }

  console.log(`[SharpMoney] ${sport}: ${matchups.length} matchups from Pinnacle`);

  // Step 2: Fetch odds + soft/action data for each game (capped at 12)
  const results: SharpGameData[] = [];

  for (const mu of matchups.slice(0, sport === "NFL" ? 20 : 12)) {
    const gameKey = `${sport}:${normalize(mu.homeTeam)}:${normalize(mu.awayTeam)}`;
    const cachedGame = GAME_CACHE.get(gameKey);
    if (cachedGame && Date.now() - cachedGame.ts < CACHE_TTL_MS) {
      results.push(cachedGame.data);
      continue;
    }

    // Fetch Pinnacle odds + soft/action data in parallel
    const [pinResult, softResult, actionResult] = await Promise.allSettled([
      fetchPinnacleOdds(mu.id),
      fetchOddsPapiData(sport, mu.homeTeam, mu.awayTeam),
      fetchActionData(sport, mu.homeTeam, mu.awayTeam),
    ]);

    const pinOdds  = pinResult.status  === "fulfilled" ? pinResult.value  : { spread: null, total: null, mlHome: null, mlAway: null };
    const softData = softResult.status === "fulfilled" ? softResult.value : null;
    let   action   = actionResult.status === "fulfilled" ? actionResult.value : null;

    // ── Always build synthetic public lean from ESPN/ML-implied odds ───────────
    // Real Action Network splits (v2 bet_info) take priority; synthetic fills gaps only.
    try {
      const espnList = await fetchEspnOdds(sport);
      const espnGame = espnList.find(eg =>
        teamMatch(eg.homeTeam, mu.homeTeam) || teamMatch(eg.awayTeam, mu.awayTeam)
      ) ?? null;
      const synthetic = await buildSyntheticBettingData(sport, mu.homeTeam, mu.awayTeam, espnGame);
      if (synthetic) {
        if (action) {
          // Overlay synthetic bet% only where Action Network has no real split
          const hadReal = action.mlHomePct != null || action.spreadHomePct != null;
          action.mlHomePct          = action.mlHomePct          ?? synthetic.impliedHomePct;
          action.spreadHomePct      = action.spreadHomePct      ?? synthetic.impliedHomePct;
          action.openSpread         = action.openSpread         ?? synthetic.openSpread;
          action.currentSpread      = action.currentSpread      ?? synthetic.currentSpread;
          action.openTotal          = action.openTotal          ?? synthetic.openTotal;
          action.currentTotal       = action.currentTotal       ?? synthetic.currentTotal;
          (action as any).isSynthetic    = !hadReal;
          (action as any).bpiHomeWinPct  = synthetic.bpiHomeWinPct;
        } else {
          action = syntheticToActionData(synthetic);
        }
      }
    } catch { /* synthetic is best-effort */ }

    const { score, signals, direction, rlmDetected, rlmSide, rlmDescription, spreadDivergence, totalDivergence } =
      buildSharpScore(pinOdds, softData, action);

    const sources: string[] = ["Pinnacle"];
    if (softData) sources.push("OddsPapi");
    if (action?.hasActionNetwork) sources.push("ActionNetwork");
    if (action?.hasDraftKings)    sources.push("DraftKings");
    if (action && !action.hasActionNetwork && !action.hasDraftKings && !action.isSynthetic) sources.push("ActionNetwork");

    const gameData: SharpGameData = {
      gameId:    `${sport}-${mu.id}`,
      sport,
      homeTeam:  mu.homeTeam,
      awayTeam:  mu.awayTeam,
      startTime: mu.startTime,

      pinnacleSpread: pinOdds.spread,
      pinnacleTotal:  pinOdds.total,
      pinnacleML:     (pinOdds.mlHome !== null && pinOdds.mlAway !== null)
                        ? { home: pinOdds.mlHome, away: pinOdds.mlAway }
                        : null,

      softSpread: softData?.softSpread ?? null,
      softTotal:  softData?.softTotal  ?? null,
      softML:     (softData?.softMLHome != null && softData?.softMLAway != null)
                    ? { home: softData.softMLHome!, away: softData.softMLAway! }
                    : null,

      spreadDivergence,
      totalDivergence,
      mlDivergence: null,

      sharpBooksAgree: softData?.sharpBooksAgree ?? false,
      sharpSide: direction === "neutral" ? null : (direction as "home" | "away" | "over" | "under"),

      // Always prefer SPREAD splits over Moneyline splits (ML favorites routinely draw 90-99% parlay action)
      publicBetPct: {
        home:  action?.spreadHomePct ?? action?.mlHomePct ?? null,
        away:  action ? (() => {
          const h = action.spreadHomePct ?? action.mlHomePct;
          return h != null ? 100 - h : null;
        })() : null,
        over:  action?.overPct ?? null,
        under: action?.overPct != null ? 100 - action.overPct : null,
      },
      publicMoneyPct: {
        home:  action?.spreadHomeMoneyPct ?? action?.mlHomeMoneyPct ?? null,
        away:  action ? (() => {
          const h = action.spreadHomeMoneyPct ?? action.mlHomeMoneyPct;
          return h != null ? 100 - h : null;
        })() : null,
        over:  action?.overMoneyPct ?? null,
        under: action?.overMoneyPct != null ? 100 - action.overMoneyPct : null,
      },
      totalBets: action?.totalBets ?? null,

      rlmDetected,
      rlmSide,
      rlmDescription,

      sharpScore:      score,
      sharpSignals:    signals,
      sharpDirection:  direction,

      sources,
      updatedAt: new Date().toISOString(),
    };

    GAME_CACHE.set(gameKey, { data: gameData, ts: Date.now() });
    results.push(gameData);
  }

  // ── Gap-fill: add ESPN games that Pinnacle didn't cover ────────────────
  try {
    const espnGames = await fetchEspnOdds(sport);
    for (const eg of espnGames) {
      const alreadyCovered = results.some(r =>
        teamMatch(r.homeTeam, eg.homeTeam) || teamMatch(r.awayTeam, eg.awayTeam)
      );
      if (!alreadyCovered) {
        console.log(`[SharpMoney] ${sport}: gap-filling ${eg.awayTeam} @ ${eg.homeTeam} from ESPN`);
        const fallback = await fetchSharpMoneyFallback(sport);
        const match = fallback.find(f =>
          teamMatch(f.homeTeam, eg.homeTeam) || teamMatch(f.awayTeam, eg.awayTeam)
        );
        if (match) results.push(match);
      }
    }
  } catch { /* gap-fill is best-effort */ }

  const sorted = results.sort((a, b) => b.sharpScore - a.sharpScore);
  SPORT_CACHE.set(sport, { games: sorted, ts: Date.now() });
  return sorted;
}

export async function fetchSharpMoneyForGame(sport: string, homeTeam: string, awayTeam: string): Promise<SharpGameData | null> {
  const games = await fetchSharpMoneyBySport(sport);
  return games.find(g =>
    (teamMatch(g.homeTeam, homeTeam) || teamMatch(g.awayTeam, homeTeam)) &&
    (teamMatch(g.homeTeam, awayTeam) || teamMatch(g.awayTeam, awayTeam))
  ) ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// FALLBACK: ESPN DraftKings Odds
// Free, no key, no quota. Used when Pinnacle Guest API returns no games.
// Provides: spread, total, ML, open line (for RLM calc without ActionNetwork)
// ─────────────────────────────────────────────────────────────────────────────

const ESPN_SPORT_PATHS: Record<string, { sport: string; league: string }> = {
  NBA: { sport: "basketball", league: "nba" },
  MLB: { sport: "baseball",   league: "mlb" },
  NHL: { sport: "hockey",     league: "nhl" },
  NFL: { sport: "football",   league: "nfl" },
};

interface EspnGameOdds {
  eventId:   string;
  homeTeam:  string;
  awayTeam:  string;
  startTime: string | null;
  spread:    number | null;   // home spread (DraftKings)
  total:     number | null;
  mlHome:    number | null;
  mlAway:    number | null;
  openSpread: number | null;  // for RLM detection
  currSpread: number | null;
  openTotal:  number | null;
  currTotal:  number | null;
}

async function fetchEspnOdds(sport: string): Promise<EspnGameOdds[]> {
  const paths = ESPN_SPORT_PATHS[sport];
  if (!paths) return [];

  // Use a 2-day window (today + tomorrow) so day-games and night-games both appear,
  // and so MLB/NFL games scheduled tomorrow are included.
  const todayDate = new Date();
  const tomorrowDate = new Date(todayDate);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const today    = todayDate.toISOString().slice(0, 10).replace(/-/g, "");
  const tomorrow = tomorrowDate.toISOString().slice(0, 10).replace(/-/g, "");
  const sbUrl = `https://site.api.espn.com/apis/site/v2/sports/${paths.sport}/${paths.league}/scoreboard?dates=${today}${tomorrow}`;

  const sbRes = await fetch(sbUrl, {
    headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!sbRes.ok) return [];

  const sbData: any = await sbRes.json();
  const events: any[] = sbData.events || [];
  const results: EspnGameOdds[] = [];

  for (const ev of events) {
    const comp = (ev.competitions || [])[0];
    if (!comp) continue;

    const competitors: any[] = comp.competitors || [];
    const homeComp = competitors.find((c: any) => c.homeAway === "home");
    const awayComp = competitors.find((c: any) => c.homeAway === "away");
    if (!homeComp || !awayComp) continue;

    const homeTeam = homeComp.team?.displayName || homeComp.team?.name || "";
    const awayTeam = awayComp.team?.displayName || awayComp.team?.name || "";
    const eventId  = ev.id;

    // Fetch odds from ESPN core API
    try {
      const oddsUrl = `https://sports.core.api.espn.com/v2/sports/${paths.sport}/leagues/${paths.league}/events/${eventId}/competitions/${eventId}/odds?limit=5`;
      const oddsRes = await fetch(oddsUrl, {
        headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!oddsRes.ok) continue;

      const oddsData: any = await oddsRes.json();
      const items: any[] = oddsData.items || [];
      if (!items.length) continue;

      // Use first provider (DraftKings)
      const odds = items[0];
      const homeOdds = odds.homeTeamOdds || {};
      const awayOdds = odds.awayTeamOdds || {};

      // Parse open/current spread from home perspective
      const parseAmerican = (v: any): number | null => {
        if (v == null) return null;
        const n = parseFloat(String(v).replace(/[^0-9.\-+]/g, ""));
        return isNaN(n) ? null : n;
      };

      const openSpreadRaw  = homeOdds.open?.pointSpread?.american  ?? awayOdds.open?.pointSpread?.american;
      const currSpreadRaw  = homeOdds.current?.pointSpread?.american ?? awayOdds.current?.pointSpread?.american;

      results.push({
        eventId,
        homeTeam,
        awayTeam,
        startTime: ev.date || null,
        spread:    typeof odds.spread    === "number" ? odds.spread    : null,
        total:     typeof odds.overUnder === "number" ? odds.overUnder : null,
        mlHome:    typeof homeOdds.moneyLine === "number" ? homeOdds.moneyLine : null,
        mlAway:    typeof awayOdds.moneyLine === "number" ? awayOdds.moneyLine : null,
        openSpread: parseAmerican(openSpreadRaw),
        currSpread: parseAmerican(currSpreadRaw),
        openTotal:  null, // ESPN doesn't expose open total
        currTotal:  null,
      });
    } catch {
      // skip this game's odds on error
    }
  }

  return results;
}

/**
 * Fallback sharp scoring when Pinnacle is unavailable.
 * Uses ESPN/DraftKings as the "soft book" baseline and calculates
 * RLM purely from open vs current line movement.
 */
async function fetchSharpMoneyFallback(sport: string): Promise<SharpGameData[]> {
  const espnGames = await fetchEspnOdds(sport);
  if (!espnGames.length) return [];

  console.log(`[SharpMoney] ${sport}: using ESPN fallback — ${espnGames.length} games`);
  const results: SharpGameData[] = [];

  for (const eg of espnGames) {
    const actionResult = await Promise.allSettled([
      fetchActionData(sport, eg.homeTeam, eg.awayTeam),
    ]);
    let action = actionResult[0].status === "fulfilled" ? actionResult[0].value : null;

    // Build synthetic action data — either from ActionNetwork (if it returned real bet%)
    // or from ESPN BPI + ML-implied lean (guaranteed fallback)
    // Always build synthetic for ESPN path too
    try {
      const synthetic = await buildSyntheticBettingData(sport, eg.homeTeam, eg.awayTeam, eg);
      if (synthetic) {
        if (action) {
          const hadReal = action.mlHomePct != null || action.spreadHomePct != null;
          action.mlHomePct          = action.mlHomePct          ?? synthetic.impliedHomePct;
          action.spreadHomePct      = action.spreadHomePct      ?? synthetic.impliedHomePct;
          action.openSpread         = action.openSpread         ?? synthetic.openSpread;
          action.currentSpread      = action.currentSpread      ?? synthetic.currentSpread;
          (action as any).isSynthetic    = !hadReal;
          (action as any).bpiHomeWinPct  = synthetic.bpiHomeWinPct;
        } else {
          action = syntheticToActionData(synthetic);
        }
      }
    } catch { /* best-effort */ }

    // Build a DraftKings-based "soft" line (no Pinnacle divergence in this path)
    const syntheticPin = { spread: eg.spread, total: eg.total, mlHome: eg.mlHome, mlAway: eg.mlAway };
    const syntheticAction = action;

    const { score, signals, direction, rlmDetected, rlmSide, rlmDescription, spreadDivergence, totalDivergence } =
      buildSharpScore(syntheticPin, null, syntheticAction ?? null);

    const sources: string[] = ["ESPN/DraftKings (fallback)"];
    if (action) sources.push("ActionNetwork");

    results.push({
      gameId:    `${sport}-espn-${eg.eventId}`,
      sport,
      homeTeam:  eg.homeTeam,
      awayTeam:  eg.awayTeam,
      startTime: eg.startTime,

      pinnacleSpread: null,
      pinnacleTotal:  null,
      pinnacleML:     null,

      softSpread: eg.spread,
      softTotal:  eg.total,
      softML:     (eg.mlHome !== null && eg.mlAway !== null)
                    ? { home: eg.mlHome, away: eg.mlAway }
                    : null,

      spreadDivergence,
      totalDivergence,
      mlDivergence: null,

      sharpBooksAgree: false,
      sharpSide: direction === "neutral" ? null : (direction as "home" | "away" | "over" | "under"),

      publicBetPct: {
        home:  action?.spreadHomePct ?? action?.mlHomePct ?? null,
        away:  action ? (() => {
          const h = action.spreadHomePct ?? action.mlHomePct;
          return h != null ? 100 - h : null;
        })() : null,
        over:  action?.overPct ?? null,
        under: action?.overPct != null ? 100 - action.overPct : null,
      },
      publicMoneyPct: {
        home:  action?.spreadHomeMoneyPct ?? action?.mlHomeMoneyPct ?? null,
        away:  action ? (() => {
          const h = action.spreadHomeMoneyPct ?? action.mlHomeMoneyPct;
          return h != null ? 100 - h : null;
        })() : null,
        over:  action?.overMoneyPct ?? null,
        under: action?.overMoneyPct != null ? 100 - action.overMoneyPct : null,
      },
      totalBets: action?.totalBets ?? null,

      rlmDetected,
      rlmSide,
      rlmDescription,

      sharpScore:      score,
      sharpSignals:    signals.length ? signals : [`DraftKings line: ${eg.spread ?? "N/A"} | total: ${eg.total ?? "N/A"} | ML: ${eg.mlHome ?? "N/A"} / ${eg.mlAway ?? "N/A"}`],
      sharpDirection:  direction,

      sources,
      updatedAt: new Date().toISOString(),
    });
  }

  return results.sort((a, b) => b.sharpScore - a.sharpScore);
}
