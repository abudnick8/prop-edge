/**
 * MLB Inning-by-Inning Breakdown & Matchup Analytics
 *
 * Single cached MLB Stats API pipeline powering:
 *  1. Data Breakdown tab (league radial, 30-team grid, home/road half-inning split)
 *  2. Today's Slate Inning Matrix (9-inning matchup heat strips + BTS cross-link)
 *  3. Beat the Streak (BTS) PA & inning-window overlay on pick cards
 *  4. YRFI / NRFI & 1st-inning edge scoring
 *  5. Stadium Intel & Bet Detail F5 vs. bullpen inning profiles
 *  6. Live in-game fatigue & bullpen transition triggers
 */

import axios from "axios";

const MLB_API = "https://statsapi.mlb.com/api/v1";
const HEADERS = { "User-Agent": "Mozilla/5.0 (ClubhouseIQ/1.0)" };

export interface MlbTeamMeta {
  id: number;
  name: string;
  abbr: string;
  division: "AL East" | "AL Central" | "AL West" | "NL East" | "NL Central" | "NL West";
  color: string;
  color2: string;
  aliases: string[];
}

export const MLB_TEAMS: MlbTeamMeta[] = [
  { id: 110, name: "Baltimore Orioles", abbr: "BAL", division: "AL East", color: "#DF4601", color2: "#27251F", aliases: ["Orioles", "Baltimore"] },
  { id: 111, name: "Boston Red Sox", abbr: "BOS", division: "AL East", color: "#BD3039", color2: "#0C2340", aliases: ["Red Sox", "Boston"] },
  { id: 147, name: "New York Yankees", abbr: "NYY", division: "AL East", color: "#132448", color2: "#C4CED4", aliases: ["Yankees", "NY Yankees"] },
  { id: 139, name: "Tampa Bay Rays", abbr: "TB", division: "AL East", color: "#092C5C", color2: "#8FBCE6", aliases: ["Rays", "Tampa Bay", "TBR"] },
  { id: 141, name: "Toronto Blue Jays", abbr: "TOR", division: "AL East", color: "#134A8E", color2: "#E8291C", aliases: ["Blue Jays", "Toronto"] },
  { id: 145, name: "Chicago White Sox", abbr: "CWS", division: "AL Central", color: "#27251F", color2: "#C4CED4", aliases: ["White Sox", "CHW"] },
  { id: 114, name: "Cleveland Guardians", abbr: "CLE", division: "AL Central", color: "#E31937", color2: "#00385D", aliases: ["Guardians", "Cleveland"] },
  { id: 116, name: "Detroit Tigers", abbr: "DET", division: "AL Central", color: "#0C2340", color2: "#FA4616", aliases: ["Tigers", "Detroit"] },
  { id: 118, name: "Kansas City Royals", abbr: "KC", division: "AL Central", color: "#004687", color2: "#BD9B60", aliases: ["Royals", "Kansas City", "KCR"] },
  { id: 142, name: "Minnesota Twins", abbr: "MIN", division: "AL Central", color: "#002B5C", color2: "#D31145", aliases: ["Twins", "Minnesota"] },
  { id: 133, name: "Athletics", abbr: "ATH", division: "AL West", color: "#003831", color2: "#EFB21E", aliases: ["Oakland Athletics", "A's", "OAK", "Sacramento Athletics"] },
  { id: 117, name: "Houston Astros", abbr: "HOU", division: "AL West", color: "#EB6E1F", color2: "#002D62", aliases: ["Astros", "Houston"] },
  { id: 108, name: "Los Angeles Angels", abbr: "LAA", division: "AL West", color: "#BA0021", color2: "#003263", aliases: ["Angels", "LA Angels"] },
  { id: 136, name: "Seattle Mariners", abbr: "SEA", division: "AL West", color: "#005C5C", color2: "#0C2C56", aliases: ["Mariners", "Seattle"] },
  { id: 140, name: "Texas Rangers", abbr: "TEX", division: "AL West", color: "#003278", color2: "#C0111F", aliases: ["Rangers", "Texas"] },
  { id: 144, name: "Atlanta Braves", abbr: "ATL", division: "NL East", color: "#CE1141", color2: "#13274F", aliases: ["Braves", "Atlanta"] },
  { id: 146, name: "Miami Marlins", abbr: "MIA", division: "NL East", color: "#00A3E0", color2: "#EF3340", aliases: ["Marlins", "Miami"] },
  { id: 121, name: "New York Mets", abbr: "NYM", division: "NL East", color: "#002D72", color2: "#FF5910", aliases: ["Mets", "NY Mets"] },
  { id: 143, name: "Philadelphia Phillies", abbr: "PHI", division: "NL East", color: "#E81828", color2: "#002D72", aliases: ["Phillies", "Philadelphia"] },
  { id: 120, name: "Washington Nationals", abbr: "WSH", division: "NL East", color: "#AB0003", color2: "#14225A", aliases: ["Nationals", "Washington", "WAS"] },
  { id: 112, name: "Chicago Cubs", abbr: "CHC", division: "NL Central", color: "#0E3386", color2: "#CC3433", aliases: ["Cubs"] },
  { id: 113, name: "Cincinnati Reds", abbr: "CIN", division: "NL Central", color: "#C6011F", color2: "#000000", aliases: ["Reds", "Cincinnati"] },
  { id: 158, name: "Milwaukee Brewers", abbr: "MIL", division: "NL Central", color: "#12284B", color2: "#FFC52F", aliases: ["Brewers", "Milwaukee"] },
  { id: 134, name: "Pittsburgh Pirates", abbr: "PIT", division: "NL Central", color: "#FDB827", color2: "#27251F", aliases: ["Pirates", "Pittsburgh"] },
  { id: 138, name: "St. Louis Cardinals", abbr: "STL", division: "NL Central", color: "#C41E3A", color2: "#0C2340", aliases: ["Cardinals", "St. Louis"] },
  { id: 109, name: "Arizona Diamondbacks", abbr: "ARI", division: "NL West", color: "#A71930", color2: "#E3D4AD", aliases: ["Diamondbacks", "Arizona", "AZ", "D-backs"] },
  { id: 115, name: "Colorado Rockies", abbr: "COL", division: "NL West", color: "#333366", color2: "#C4CED4", aliases: ["Rockies", "Colorado"] },
  { id: 119, name: "Los Angeles Dodgers", abbr: "LAD", division: "NL West", color: "#005A9C", color2: "#EF3E42", aliases: ["Dodgers", "LA Dodgers"] },
  { id: 135, name: "San Diego Padres", abbr: "SD", division: "NL West", color: "#2F241D", color2: "#FFC425", aliases: ["Padres", "San Diego", "SDP"] },
  { id: 137, name: "San Francisco Giants", abbr: "SF", division: "NL West", color: "#FD5A1E", color2: "#27251F", aliases: ["Giants", "San Francisco", "SFG"] },
];

const TEAM_BY_ID = new Map<number, MlbTeamMeta>(MLB_TEAMS.map(t => [t.id, t]));

export function findMlbTeam(query: string | number | null | undefined): MlbTeamMeta | null {
  if (query == null) return null;
  if (typeof query === "number") return TEAM_BY_ID.get(query) ?? null;
  const q = String(query).trim().toLowerCase();
  if (!q) return null;
  for (const t of MLB_TEAMS) {
    if (t.abbr.toLowerCase() === q || t.name.toLowerCase() === q) return t;
    if (t.aliases.some(a => a.toLowerCase() === q)) return t;
  }
  for (const t of MLB_TEAMS) {
    if (q.includes(t.name.toLowerCase()) || t.name.toLowerCase().includes(q)) return t;
    if (t.aliases.some(a => q.includes(a.toLowerCase()))) return t;
  }
  return null;
}

export interface CompactInningHalf {
  num: number; // 1..9 or 10 for extras bucket
  ar: number;
  hr: number;
  ah: number;
  hh: number;
  al: number;
  hl: number;
}

interface CachedGame {
  pk: number;
  date: string; // YYYY-MM-DD
  gameType: "R" | "P";
  awayId: number;
  homeId: number;
  awayName: string;
  homeName: string;
  venue: string;
  innings: CompactInningHalf[];
}

const _seasonCache = new Map<number, { ts: number; games: CachedGame[] }>();
const _inflight = new Map<number, Promise<CachedGame[]>>();
let _activeSeasonCache: { ts: number; season: number; isLiveSeason: boolean } | null = null;
let _autoRefreshTimer: ReturnType<typeof setInterval> | null = null;

export function isMlbInSeasonWindow(now = new Date()): boolean {
  const m = now.getMonth() + 1;
  const d = now.getDate();
  // MLB regular season + postseason runs late March through early November
  if (m > 3 && m < 11) return true;
  if (m === 3 && d >= 15) return true;
  if (m === 11 && d <= 10) return true;
  return false;
}

export function defaultMlbSeason(): number {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  // Sync fallback: before late March, default to previous completed season; from late March onward, current year
  if (m < 3 || (m === 3 && now.getDate() < 20)) return y - 1;
  return y;
}

export function getAvailableMlbSeasons(activeSeason: number): number[] {
  const minYear = Math.min(2024, activeSeason - 2);
  const years: number[] = [];
  for (let y = activeSeason; y >= minYear; y--) years.push(y);
  return years;
}

/**
 * Dynamically resolves the active MLB season by checking whether the current
 * calendar year has any completed regular/postseason games. During the
 * offseason (before Opening Day), automatically falls back to the most recent
 * completed season; the moment Opening Day games finish, flips to the new year.
 */
export async function resolveActiveMlbSeason(forceRefresh = false): Promise<{
  season: number;
  isLiveSeason: boolean;
  autoRefreshMinutes: number;
}> {
  const now = new Date();
  const currentYear = now.getFullYear();
  const inWindow = isMlbInSeasonWindow(now);
  const autoRefreshMinutes = inWindow ? 30 : 360;
  const checkTtl = autoRefreshMinutes * 60_000;

  if (!forceRefresh && _activeSeasonCache && Date.now() - _activeSeasonCache.ts < checkTtl) {
    return {
      season: _activeSeasonCache.season,
      isLiveSeason: _activeSeasonCache.isLiveSeason,
      autoRefreshMinutes,
    };
  }

  try {
    const currentGames = await loadSeasonGames(currentYear, forceRefresh);
    if (currentGames.length > 0) {
      _activeSeasonCache = { ts: Date.now(), season: currentYear, isLiveSeason: inWindow };
      return { season: currentYear, isLiveSeason: inWindow, autoRefreshMinutes };
    }
  } catch {
    // Fall back to previous season if current year schedule is unavailable
  }

  const fallbackSeason = currentYear - 1;
  _activeSeasonCache = { ts: Date.now(), season: fallbackSeason, isLiveSeason: false };
  return { season: fallbackSeason, isLiveSeason: false, autoRefreshMinutes };
}

/**
 * Starts a lightweight background refresh loop that keeps the active MLB
 * season cache updated automatically every 30 minutes during MLB months.
 */
export function startMlbBreakdownAutoRefresh(): void {
  if (_autoRefreshTimer) return;
  _autoRefreshTimer = setInterval(async () => {
    try {
      if (!isMlbInSeasonWindow()) return;
      const { season } = await resolveActiveMlbSeason(true);
      await loadSeasonGames(season, true);
    } catch {
      // Non-fatal background refresh; next cycle or request will retry
    }
  }, 30 * 60_000);
  if (typeof _autoRefreshTimer.unref === "function") {
    _autoRefreshTimer.unref();
  }
}

export async function loadSeasonGames(season = defaultMlbSeason(), forceRefresh = false): Promise<CachedGame[]> {
  const cached = _seasonCache.get(season);
  const currentYear = new Date().getFullYear();
  const ttl =
    season < currentYear
      ? 24 * 3600_000
      : isMlbInSeasonWindow()
      ? 30 * 60_000
      : 6 * 3600_000;
  if (!forceRefresh && cached && Date.now() - cached.ts < ttl) return cached.games;
  if (!forceRefresh) {
    const existing = _inflight.get(season);
    if (existing) return existing;
  }

  const p = (async () => {
    const url = `${MLB_API}/schedule?sportId=1&season=${season}&gameTypes=R,F,D,L,W&hydrate=linescore`;
    const { data } = await axios.get(url, { timeout: 30000, headers: HEADERS });
    // Keep latest date entry per gamePk so suspended/resumed games are not double-counted
    const latest = new Map<number, { date: string; g: any }>();
    for (const d of data?.dates ?? []) {
      for (const g of d.games ?? []) {
        latest.set(g.gamePk, { date: d.date, g });
      }
    }
    const games: CachedGame[] = [];
    latest.forEach(({ date, g }) => {
      const st = g?.status?.detailedState;
      if (st !== "Final" && st !== "Completed Early" && st !== "Game Over") return;
      const innings: CompactInningHalf[] = [];
      for (const inn of g?.linescore?.innings ?? []) {
        const num = inn.num <= 9 ? inn.num : 10;
        innings.push({
          num,
          ar: inn.away?.runs ?? 0,
          hr: inn.home?.runs ?? 0,
          ah: inn.away?.hits ?? 0,
          hh: inn.home?.hits ?? 0,
          al: inn.away?.leftOnBase ?? 0,
          hl: inn.home?.leftOnBase ?? 0,
        });
      }
      games.push({
        pk: g.gamePk,
        date,
        gameType: g.gameType === "R" ? "R" : "P",
        awayId: g.teams?.away?.team?.id,
        homeId: g.teams?.home?.team?.id,
        awayName: g.teams?.away?.team?.name ?? "",
        homeName: g.teams?.home?.team?.name ?? "",
        venue: g.venue?.name ?? "",
        innings,
      });
    });
    games.sort((a, b) => a.date.localeCompare(b.date));
    _seasonCache.set(season, { ts: Date.now(), games });
    return games;
  })().finally(() => {
    _inflight.delete(season);
  });

  _inflight.set(season, p);
  return p;
}

export interface InningBreakdownQuery {
  season?: number;
  gameType?: "all" | "regular" | "postseason";
  window?: "full" | "30d" | "14d";
  split?: "all" | "home" | "away";
  team?: string;
  division?: string;
  forceRefresh?: boolean;
}

export interface InningBucketStat {
  inning: number; // 1..9, 10 = extras
  label: string;
  runs: number;
  hits: number;
  lob: number;
  topRuns: number;
  botRuns: number;
  topHits: number;
  botHits: number;
  scoringFreq: number; // % of games with >=1 run in this inning (filtered by split)
  topScoringFreq: number;
  botScoringFreq: number;
  hitFreq: number;
  topHitFreq: number;
  botHitFreq: number;
  gamesCount: number;
}

export interface TeamInningRow {
  id: number;
  name: string;
  abbr: string;
  division: string;
  color: string;
  color2: string;
  games: number;
  homeGames: number;
  awayGames: number;
  totalRuns: number;
  totalHits: number;
  totalLob: number;
  f5Runs: number;
  bpRuns: number;
  f5Allowed: number;
  bpAllowed: number;
  f5RunsPerG: number;
  bpRunsPerG: number;
  f5AllowedPerG: number;
  bpAllowedPerG: number;
  yrfiTopPct: number;
  yrfiBotPct: number;
  yrfiOverallPct: number;
  lineupTrafficScore: number; // 1st + 5th inning runs/G + LOB/G composite
  lineupTrafficTier: "High" | "Avg" | "Low";
  peakInning: number;
  peakInningRuns: number;
  weakestPitchInning: number;
  innings: Record<string, {
    runs: number;
    hits: number;
    lob: number;
    allowedRuns: number;
    allowedHits: number;
    scoringFreq: number;
    hitFreq: number;
    topRuns: number;
    botRuns: number;
    topHits: number;
    botHits: number;
  }>;
}

const INNING_LABELS: Record<number, string> = {
  1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th",
  6: "6th", 7: "7th", 8: "8th", 9: "9th", 10: "Extras",
};

function subtractDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function getInningBreakdown(q: InningBreakdownQuery = {}) {
  const activeInfo = await resolveActiveMlbSeason(Boolean(q.forceRefresh));
  const season = q.season || activeInfo.season;
  const gameType = q.gameType || "all";
  const window = q.window || "full";
  const split = q.split || "all";
  const filterTeam = q.team ? findMlbTeam(q.team) : null;
  const filterDiv = q.division && q.division !== "All" ? q.division : null;

  const allGames = await loadSeasonGames(season, Boolean(q.forceRefresh));
  const cacheEntry = _seasonCache.get(season);
  const lastUpdated = new Date(cacheEntry?.ts ?? Date.now()).toISOString();
  let games = allGames.filter(g => {
    if (gameType === "regular" && g.gameType !== "R") return false;
    if (gameType === "postseason" && g.gameType !== "P") return false;
    return true;
  });

  const latestDate = games.length ? games[games.length - 1].date : `${season}-10-28`;
  const earliestAll = games.length ? games[0].date : `${season}-03-25`;
  if (window === "30d" && games.length) {
    const cutoff = subtractDays(latestDate, 30);
    games = games.filter(g => g.date >= cutoff);
  } else if (window === "14d" && games.length) {
    const cutoff = subtractDays(latestDate, 14);
    games = games.filter(g => g.date >= cutoff);
  }

  // Filter by team/division if requested (for league-level radial aggregation)
  const matchingGames = games.filter(g => {
    if (filterTeam) return g.awayId === filterTeam.id || g.homeId === filterTeam.id;
    if (filterDiv) {
      const at = TEAM_BY_ID.get(g.awayId);
      const ht = TEAM_BY_ID.get(g.homeId);
      return at?.division === filterDiv || ht?.division === filterDiv;
    }
    return true;
  });

  // Initialize league inning buckets
  const bucketMap = new Map<number, {
    runs: number; hits: number; lob: number;
    topRuns: number; botRuns: number; topHits: number; botHits: number;
    scoredGames: number; topScoredGames: number; botScoredGames: number;
    hitGames: number; topHitGames: number; botHitGames: number;
    gamesCount: number;
  }>();
  for (let i = 1; i <= 10; i++) {
    bucketMap.set(i, {
      runs: 0, hits: 0, lob: 0,
      topRuns: 0, botRuns: 0, topHits: 0, botHits: 0,
      scoredGames: 0, topScoredGames: 0, botScoredGames: 0,
      hitGames: 0, topHitGames: 0, botHitGames: 0,
      gamesCount: 0,
    });
  }

  // Per-team accumulators (computed over all games in the time/gameType window so 30-team grid is always populated)
  type TeamAcc = {
    games: number; homeGames: number; awayGames: number;
    totalRuns: number; totalHits: number; totalLob: number;
    f5Runs: number; bpRuns: number; f5Allowed: number; bpAllowed: number;
    yrfiTopScored: number; yrfiBotScored: number;
    inn: Record<number, {
      runs: number; hits: number; lob: number; allowedRuns: number; allowedHits: number;
      scoredG: number; hitG: number; topRuns: number; botRuns: number; topHits: number; botHits: number;
    }>;
  };
  const teamAcc = new Map<number, TeamAcc>();
  for (const t of MLB_TEAMS) {
    const inn: TeamAcc["inn"] = {};
    for (let i = 1; i <= 10; i++) {
      inn[i] = { runs: 0, hits: 0, lob: 0, allowedRuns: 0, allowedHits: 0, scoredG: 0, hitG: 0, topRuns: 0, botRuns: 0, topHits: 0, botHits: 0 };
    }
    teamAcc.set(t.id, {
      games: 0, homeGames: 0, awayGames: 0,
      totalRuns: 0, totalHits: 0, totalLob: 0,
      f5Runs: 0, bpRuns: 0, f5Allowed: 0, bpAllowed: 0,
      yrfiTopScored: 0, yrfiBotScored: 0, inn,
    });
  }

  // Helper: combine multiple extra innings (10, 11, 12...) per game into bucket 10
  const collapseInnings = (inns: CompactInningHalf[]) => {
    const m = new Map<number, CompactInningHalf>();
    for (const x of inns) {
      const cur = m.get(x.num);
      if (!cur) m.set(x.num, { ...x });
      else {
        cur.ar += x.ar; cur.hr += x.hr;
        cur.ah += x.ah; cur.hh += x.hh;
        cur.al += x.al; cur.hl += x.hl;
      }
    }
    return m;
  };

  for (const g of games) {
    const at = teamAcc.get(g.awayId);
    const ht = teamAcc.get(g.homeId);
    if (at) { at.games++; at.awayGames++; }
    if (ht) { ht.games++; ht.homeGames++; }
    const collapsed = collapseInnings(g.innings);
    collapsed.forEach((x, num) => {
      if (at) {
        const ti = at.inn[num];
        ti.runs += x.ar; ti.hits += x.ah; ti.lob += x.al;
        ti.allowedRuns += x.hr; ti.allowedHits += x.hh;
        ti.topRuns += x.ar; ti.topHits += x.ah;
        if (x.ar > 0) ti.scoredG++;
        if (x.ah > 0) ti.hitG++;
        at.totalRuns += x.ar; at.totalHits += x.ah; at.totalLob += x.al;
        if (num <= 5) { at.f5Runs += x.ar; at.f5Allowed += x.hr; }
        else if (num <= 9) { at.bpRuns += x.ar; at.bpAllowed += x.hr; }
        if (num === 1 && x.ar > 0) at.yrfiTopScored++;
      }
      if (ht) {
        const ti = ht.inn[num];
        ti.runs += x.hr; ti.hits += x.hh; ti.lob += x.hl;
        ti.allowedRuns += x.ar; ti.allowedHits += x.ah;
        ti.botRuns += x.hr; ti.botHits += x.hh;
        if (x.hr > 0) ti.scoredG++;
        if (x.hh > 0) ti.hitG++;
        ht.totalRuns += x.hr; ht.totalHits += x.hh; ht.totalLob += x.hl;
        if (num <= 5) { ht.f5Runs += x.hr; ht.f5Allowed += x.ar; }
        else if (num <= 9) { ht.bpRuns += x.hr; ht.bpAllowed += x.ar; }
        if (num === 1 && x.hr > 0) ht.yrfiBotScored++;
      }
    });
  }

  // Aggregate league radial buckets over matchingGames
  for (const g of matchingGames) {
    const collapsed = collapseInnings(g.innings);
    const includeAway = !filterTeam || g.awayId === filterTeam.id;
    const includeHome = !filterTeam || g.homeId === filterTeam.id;
    collapsed.forEach((x, num) => {
      const b = bucketMap.get(num)!;
      const ar = includeAway ? x.ar : 0;
      const hr = includeHome ? x.hr : 0;
      const ah = includeAway ? x.ah : 0;
      const hh = includeHome ? x.hh : 0;
      const al = includeAway ? x.al : 0;
      const hl = includeHome ? x.hl : 0;

      b.gamesCount++;
      b.topRuns += ar; b.botRuns += hr;
      b.topHits += ah; b.botHits += hh;
      if (ar > 0) b.topScoredGames++;
      if (hr > 0) b.botScoredGames++;
      if (ah > 0) b.topHitGames++;
      if (hh > 0) b.botHitGames++;

      if (split === "away") {
        b.runs += ar; b.hits += ah; b.lob += al;
        if (ar > 0) b.scoredGames++;
        if (ah > 0) b.hitGames++;
      } else if (split === "home") {
        b.runs += hr; b.hits += hh; b.lob += hl;
        if (hr > 0) b.scoredGames++;
        if (hh > 0) b.hitGames++;
      } else {
        b.runs += ar + hr; b.hits += ah + hh; b.lob += al + hl;
        if (ar + hr > 0) b.scoredGames++;
        if (ah + hh > 0) b.hitGames++;
      }
    });
  }

  const totalMatchGames = matchingGames.length || 1;
  const innings: InningBucketStat[] = [];
  for (let i = 1; i <= 10; i++) {
    const b = bucketMap.get(i)!;
    const denom = i === 10 ? (b.gamesCount || 1) : totalMatchGames;
    innings.push({
      inning: i,
      label: INNING_LABELS[i],
      runs: b.runs,
      hits: b.hits,
      lob: b.lob,
      topRuns: b.topRuns,
      botRuns: b.botRuns,
      topHits: b.topHits,
      botHits: b.botHits,
      scoringFreq: Math.round((b.scoredGames / denom) * 1000) / 10,
      topScoringFreq: Math.round((b.topScoredGames / denom) * 1000) / 10,
      botScoringFreq: Math.round((b.botScoredGames / denom) * 1000) / 10,
      hitFreq: Math.round((b.hitGames / denom) * 1000) / 10,
      topHitFreq: Math.round((b.topHitGames / denom) * 1000) / 10,
      botHitFreq: Math.round((b.botHitGames / denom) * 1000) / 10,
      gamesCount: b.gamesCount,
    });
  }

  // Build 30-team rows
  const rawTeams: TeamInningRow[] = MLB_TEAMS.map(t => {
    const a = teamAcc.get(t.id)!;
    const g = Math.max(a.games, 1);
    const hg = Math.max(a.homeGames, 1);
    const ag = Math.max(a.awayGames, 1);
    const innOut: TeamInningRow["innings"] = {};
    let peakInning = 1, peakInningRuns = -1;
    let weakestPitchInning = 1, weakestPitchRuns = -1;
    for (let i = 1; i <= 10; i++) {
      const x = a.inn[i];
      innOut[String(i)] = {
        runs: x.runs,
        hits: x.hits,
        lob: x.lob,
        allowedRuns: x.allowedRuns,
        allowedHits: x.allowedHits,
        scoringFreq: Math.round((x.scoredG / g) * 1000) / 10,
        hitFreq: Math.round((x.hitG / g) * 1000) / 10,
        topRuns: x.topRuns,
        botRuns: x.botRuns,
        topHits: x.topHits,
        botHits: x.botHits,
      };
      if (i <= 9 && x.runs > peakInningRuns) { peakInningRuns = x.runs; peakInning = i; }
      if (i <= 9 && x.allowedRuns > weakestPitchRuns) { weakestPitchRuns = x.allowedRuns; weakestPitchInning = i; }
    }
    const i1i5RunsPerG = ((a.inn[1].runs + a.inn[5].runs) / g);
    const lobPerG = a.totalLob / g;
    const lineupTrafficScore = Math.round((i1i5RunsPerG * 45 + (a.totalHits / g) * 4 + lobPerG * 2) * 10) / 10;
    return {
      id: t.id,
      name: t.name,
      abbr: t.abbr,
      division: t.division,
      color: t.color,
      color2: t.color2,
      games: a.games,
      homeGames: a.homeGames,
      awayGames: a.awayGames,
      totalRuns: a.totalRuns,
      totalHits: a.totalHits,
      totalLob: a.totalLob,
      f5Runs: a.f5Runs,
      bpRuns: a.bpRuns,
      f5Allowed: a.f5Allowed,
      bpAllowed: a.bpAllowed,
      f5RunsPerG: Math.round((a.f5Runs / g) * 100) / 100,
      bpRunsPerG: Math.round((a.bpRuns / g) * 100) / 100,
      f5AllowedPerG: Math.round((a.f5Allowed / g) * 100) / 100,
      bpAllowedPerG: Math.round((a.bpAllowed / g) * 100) / 100,
      yrfiTopPct: Math.round((a.yrfiTopScored / ag) * 1000) / 10,
      yrfiBotPct: Math.round((a.yrfiBotScored / hg) * 1000) / 10,
      yrfiOverallPct: Math.round(((a.yrfiTopScored + a.yrfiBotScored) / g) * 1000) / 10,
      lineupTrafficScore,
      lineupTrafficTier: "Avg",
      peakInning,
      peakInningRuns,
      weakestPitchInning,
      innings: innOut,
    };
  });

  // Assign lineup traffic tiers by tertile
  const sortedTraffic = [...rawTeams].sort((a, b) => b.lineupTrafficScore - a.lineupTrafficScore);
  const hiCut = sortedTraffic[9]?.lineupTrafficScore ?? 100;
  const loCut = sortedTraffic[19]?.lineupTrafficScore ?? 0;
  for (const t of rawTeams) {
    t.lineupTrafficTier = t.lineupTrafficScore >= hiCut ? "High" : t.lineupTrafficScore <= loCut ? "Low" : "Avg";
  }

  const teams = filterDiv ? rawTeams.filter(t => t.division === filterDiv) : rawTeams;

  // Compute highlights
  const topInning = [...innings].filter(i => i.inning <= 9).sort((a, b) => b.runs - a.runs)[0];
  const firstInning = innings[0];
  const ninthInning = innings[8];
  const topTeamSpike = [...rawTeams].sort((a, b) => b.peakInningRuns - a.peakInningRuns)[0];

  const regGames = matchingGames.filter(g => g.gameType === "R").length;
  const postGames = matchingGames.filter(g => g.gameType === "P").length;

  return {
    meta: {
      season,
      activeSeason: activeInfo.season,
      availableSeasons: getAvailableMlbSeasons(activeInfo.season),
      isLiveSeason: activeInfo.isLiveSeason && season === activeInfo.season,
      autoRefreshMinutes: activeInfo.autoRefreshMinutes,
      lastUpdated,
      gameType,
      window,
      split,
      team: filterTeam?.abbr ?? null,
      division: filterDiv,
      totalGames: matchingGames.length,
      regGames,
      postGames,
      dateRange: matchingGames.length ? `${matchingGames[0].date} to ${matchingGames[matchingGames.length - 1].date}` : `${earliestAll} to ${latestDate}`,
      totalRuns: innings.reduce((s, i) => s + i.runs, 0),
      totalHits: innings.reduce((s, i) => s + i.hits, 0),
      totalLob: innings.reduce((s, i) => s + i.lob, 0),
      source: "MLB Stats API (official schedule & linescores)",
    },
    innings,
    teams,
    highlights: {
      topInning: topInning ? { label: topInning.label, runs: topInning.runs, hits: topInning.hits } : null,
      firstInning: firstInning ? {
        runs: firstInning.runs,
        topRuns: firstInning.topRuns,
        botRuns: firstInning.botRuns,
        yrfiPct: firstInning.scoringFreq,
        topYrfiPct: firstInning.topScoringFreq,
        botYrfiPct: firstInning.botScoringFreq,
      } : null,
      ninthInning: ninthInning ? {
        topRuns: ninthInning.topRuns,
        botRuns: ninthInning.botRuns,
        homeRatioPct: ninthInning.topRuns > 0 ? Math.round((ninthInning.botRuns / ninthInning.topRuns) * 100) : 0,
      } : null,
      topTeamSpike: topTeamSpike ? {
        team: topTeamSpike.name,
        abbr: topTeamSpike.abbr,
        inning: INNING_LABELS[topTeamSpike.peakInning],
        runs: topTeamSpike.peakInningRuns,
      } : null,
    },
  };
}

// ── Matchup Inning Profile & YRFI/NRFI Edge ──────────────────────────────────
export interface MatchupInningProfile {
  away: { abbr: string; name: string; color: string; f5RunsPerG: number; bpRunsPerG: number; f5AllowedPerG: number; bpAllowedPerG: number; yrfiTopPct: number; lineupTrafficTier: "High" | "Avg" | "Low"; peakInning: number };
  home: { abbr: string; name: string; color: string; f5RunsPerG: number; bpRunsPerG: number; f5AllowedPerG: number; bpAllowedPerG: number; yrfiBotPct: number; lineupTrafficTier: "High" | "Avg" | "Low"; peakInning: number };
  yrfi: {
    top1stPct: number;
    bot1stPct: number;
    combinedProb: number; // % chance >=1 run in 1st inning
    lean: "YRFI" | "NRFI" | "PASS";
    reason: string;
  };
  f5VsFull: {
    projectedF5Total: number;
    projectedLateTotal: number; // innings 6-9
    lean: string;
  };
  innings: Array<{
    inning: number;
    label: string;
    awayRunRate: number; // runs/G
    homeRunRate: number;
    awayHitRate: number; // hits/G
    homeHitRate: number;
    awayAllowedByHome: number;
    homeAllowedByAway: number;
    combinedHeat: number; // 0-100 normalized heat
  }>;
  tags: string[];
  season: number;
}

export async function getMatchupInningProfile(awayQuery: string, homeQuery: string, season?: number): Promise<MatchupInningProfile | null> {
  const awayMeta = findMlbTeam(awayQuery);
  const homeMeta = findMlbTeam(homeQuery);
  if (!awayMeta || !homeMeta) return null;

  const resolvedSeason = season || (await resolveActiveMlbSeason()).season;
  const bd = await getInningBreakdown({ season: resolvedSeason, gameType: "all", window: "full" });
  const a = bd.teams.find(t => t.id === awayMeta.id);
  const h = bd.teams.find(t => t.id === homeMeta.id);
  if (!a || !h) return null;

  const ag = Math.max(a.games, 1);
  const hg = Math.max(h.games, 1);

  // 1st-inning YRFI probability: combine road team's Top-1st scoring % with home team's Bottom-1st scoring %
  // adjusted lightly by opponent 1st-inning runs allowed vs league avg (~0.52 runs/G)
  const homeAllow1 = h.innings["1"].allowedRuns / hg;
  const awayAllow1 = a.innings["1"].allowedRuns / ag;
  const top1stAdj = Math.min(55, Math.max(12, a.yrfiTopPct * (0.75 + 0.5 * (homeAllow1 / 0.52))));
  const bot1stAdj = Math.min(60, Math.max(14, h.yrfiBotPct * (0.75 + 0.5 * (awayAllow1 / 0.52))));
  const pNone = (1 - top1stAdj / 100) * (1 - bot1stAdj / 100);
  const combinedProb = Math.round((1 - pNone) * 1000) / 10;

  let yrfiLean: "YRFI" | "NRFI" | "PASS" = "PASS";
  let yrfiReason = `Projected 1st-inning run probability ${combinedProb}% (Top ${top1stAdj.toFixed(1)}% · Bot ${bot1stAdj.toFixed(1)}%) — close to MLB average (50.5%).`;
  if (combinedProb >= 55) {
    yrfiLean = "YRFI";
    yrfiReason = `Strong 1st-inning scoring profile (${combinedProb}%): ${a.abbr} scores in ${a.yrfiTopPct}% of road 1sts and ${h.abbr} in ${h.yrfiBotPct}% of home 1sts.`;
  } else if (combinedProb <= 45) {
    yrfiLean = "NRFI";
    yrfiReason = `Quiet 1st-inning profile (${combinedProb}% YRFI): both lineups and 1st-inning pitching suppress early runs.`;
  }

  // F5 vs Late (innings 6-9)
  const projectedF5Total = Math.round((((a.f5RunsPerG + h.f5AllowedPerG) / 2) + ((h.f5RunsPerG + a.f5AllowedPerG) / 2)) * 100) / 100;
  const projectedLateTotal = Math.round((((a.bpRunsPerG + h.bpAllowedPerG) / 2) + ((h.bpRunsPerG + a.bpAllowedPerG) / 2)) * 100) / 100;
  const f5Lean = projectedF5Total - projectedLateTotal >= 1.3
    ? `Early-heavy matchup (F5 proj ${projectedF5Total} vs late ${projectedLateTotal}) — look to F5 Over / starter fatigue`
    : projectedLateTotal >= 3.8
    ? `Bullpen-heavy scoring profile (6th–9th proj ${projectedLateTotal}) — full-game Over or late live spots`
    : `Balanced scoring curve (F5 ${projectedF5Total} · 6th–9th ${projectedLateTotal})`;

  const innings: MatchupInningProfile["innings"] = [];
  for (let i = 1; i <= 9; i++) {
    const k = String(i);
    const awayRunRate = Math.round((a.innings[k].runs / ag) * 100) / 100;
    const homeRunRate = Math.round((h.innings[k].runs / hg) * 100) / 100;
    const awayHitRate = Math.round((a.innings[k].hits / ag) * 100) / 100;
    const homeHitRate = Math.round((h.innings[k].hits / hg) * 100) / 100;
    const awayAllowedByHome = Math.round((h.innings[k].allowedRuns / hg) * 100) / 100;
    const homeAllowedByAway = Math.round((a.innings[k].allowedRuns / ag) * 100) / 100;
    const expectedRuns = ((awayRunRate + awayAllowedByHome) / 2) + ((homeRunRate + homeAllowedByAway) / 2);
    const combinedHeat = Math.min(100, Math.round((expectedRuns / 1.45) * 100));
    innings.push({
      inning: i,
      label: INNING_LABELS[i],
      awayRunRate,
      homeRunRate,
      awayHitRate,
      homeHitRate,
      awayAllowedByHome,
      homeAllowedByAway,
      combinedHeat,
    });
  }

  const tags: string[] = [];
  if (combinedProb >= 54) tags.push("top_1st");
  const inn5Heat = innings[4]?.combinedHeat ?? 0;
  if (inn5Heat >= 72) tags.push("5th_fatigue");
  if (projectedLateTotal >= 3.6 || h.bpAllowedPerG >= 1.85 || a.bpAllowedPerG >= 1.85) tags.push("weak_bullpen");
  if (a.lineupTrafficTier === "High" || h.lineupTrafficTier === "High") tags.push("high_traffic");

  return {
    away: { abbr: a.abbr, name: a.name, color: a.color, f5RunsPerG: a.f5RunsPerG, bpRunsPerG: a.bpRunsPerG, f5AllowedPerG: a.f5AllowedPerG, bpAllowedPerG: a.bpAllowedPerG, yrfiTopPct: a.yrfiTopPct, lineupTrafficTier: a.lineupTrafficTier, peakInning: a.peakInning },
    home: { abbr: h.abbr, name: h.name, color: h.color, f5RunsPerG: h.f5RunsPerG, bpRunsPerG: h.bpRunsPerG, f5AllowedPerG: h.f5AllowedPerG, bpAllowedPerG: h.bpAllowedPerG, yrfiBotPct: h.yrfiBotPct, lineupTrafficTier: h.lineupTrafficTier, peakInning: h.peakInning },
    yrfi: {
      top1stPct: Math.round(top1stAdj * 10) / 10,
      bot1stPct: Math.round(bot1stAdj * 10) / 10,
      combinedProb,
      lean: yrfiLean,
      reason: yrfiReason,
    },
    f5VsFull: { projectedF5Total, projectedLateTotal, lean: f5Lean },
    innings,
    tags,
    season: resolvedSeason,
  };
}

// ── Today's Slate Inning Matrix ──────────────────────────────────────────────
function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function gameTypeStageLabel(gameType: string, isFirstRegDate = false): string {
  if (gameType === "S") return "Spring Training";
  if (["F", "D", "L", "W"].includes(gameType)) return "Postseason";
  if (isFirstRegDate) return "Opening Day";
  return "Regular Season";
}

export async function getInningSlate(opts: { date?: string; season?: number } = {}) {
  const season = opts.season || (await resolveActiveMlbSeason()).season;
  const today = opts.date || new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  let slateDate = today;
  let slateKind: "today" | "next_game" | "offseason_upcoming" = "today";
  let slateLabel = `Today's MLB Slate (${today})`;
  let isOffseasonFallback = false;

  interface ScheduledSlateGame {
    gamePk: number;
    gameDate: string;
    dateOnly: string;
    gameType: string;
    stageLabel: string;
    venue: string;
    awayName: string;
    homeName: string;
    awayPitcher: string | null;
    homePitcher: string | null;
  }

  let scheduleGames: ScheduledSlateGame[] = [];

  const mapApiGame = (g: any, dateStr: string, isFirstReg = false): ScheduledSlateGame => ({
    gamePk: g.gamePk,
    gameDate: g.gameDate,
    dateOnly: dateStr,
    gameType: g.gameType || "R",
    stageLabel: gameTypeStageLabel(g.gameType || "R", isFirstReg),
    venue: g.venue?.name ?? "",
    awayName: g.teams?.away?.team?.name ?? "",
    homeName: g.teams?.home?.team?.name ?? "",
    awayPitcher: g.teams?.away?.probablePitcher?.fullName ?? null,
    homePitcher: g.teams?.home?.probablePitcher?.fullName ?? null,
  });

  // 1. Check today's scheduled games (Spring Training, Regular Season, or Postseason)
  try {
    const url = `${MLB_API}/schedule?sportId=1&date=${today}&gameTypes=S,R,F,D,L,W&hydrate=probablePitcher`;
    const { data } = await axios.get(url, { timeout: 10000, headers: HEADERS });
    for (const d of data?.dates ?? []) {
      for (const g of d.games ?? []) {
        scheduleGames.push(mapApiGame(g, d.date));
      }
    }
  } catch {
    // ignore and check upcoming schedule
  }

  // 2. If no games today, fetch the next upcoming games (next regular/playoff game, or offseason Spring Training + Opening Day)
  if (!scheduleGames.length) {
    try {
      const tomorrow = addDaysIso(today, 1);
      const currentYear = Number(today.slice(0, 4));
      const targetEnd = `${currentYear + 1}-04-15`;
      const url = `${MLB_API}/schedule?sportId=1&startDate=${tomorrow}&endDate=${targetEnd}&gameTypes=S,R,F,D,L,W&hydrate=probablePitcher`;
      const { data } = await axios.get(url, { timeout: 15000, headers: HEADERS });
      const dates: Array<{ date: string; games: any[] }> = (data?.dates ?? []).filter((d: any) => (d.games ?? []).length > 0);

      if (dates.length > 0) {
        const firstUpcomingDate = dates[0].date;
        const daysAway = Math.round(
          (new Date(firstUpcomingDate + "T12:00:00Z").getTime() - new Date(today + "T12:00:00Z").getTime()) / 86400_000,
        );
        const firstDateHasRegOrPost = dates[0].games.some((g: any) => ["R", "F", "D", "L", "W"].includes(g.gameType));

        if (daysAway <= 10 && firstDateHasRegOrPost) {
          // In-season off-day or between playoff rounds: show the very next game date
          slateKind = "next_game";
          slateDate = firstUpcomingDate;
          const isPost = dates[0].games.some((g: any) => ["F", "D", "L", "W"].includes(g.gameType));
          slateLabel = isPost
            ? `Next Postseason Slate (${firstUpcomingDate})`
            : `Next MLB Slate (${firstUpcomingDate})`;
          scheduleGames = dates[0].games.map((g: any) => mapApiGame(g, firstUpcomingDate));
        } else {
          // Offseason / pre-Spring Training: show Spring Training Opener + First Game(s) of the Next Regular Season
          isOffseasonFallback = true;
          slateKind = "offseason_upcoming";
          const nextSeasonYear = Number(firstUpcomingDate.slice(0, 4));

          const firstSpringDate = dates.find(d => d.games.some((g: any) => g.gameType === "S"));
          const firstRegDate = dates.find(d => d.games.some((g: any) => g.gameType === "R"));

          const picked: ScheduledSlateGame[] = [];
          if (firstRegDate) {
            const regGames = firstRegDate.games.filter((g: any) => g.gameType === "R");
            for (const g of regGames) picked.push(mapApiGame(g, firstRegDate.date, true));
          }
          if (firstSpringDate) {
            const springGames = firstSpringDate.games.filter((g: any) => g.gameType === "S");
            for (const g of springGames) picked.push(mapApiGame(g, firstSpringDate.date, false));
          }

          if (picked.length > 0) {
            scheduleGames = picked;
            slateDate = firstSpringDate?.date || firstRegDate?.date || firstUpcomingDate;
            const parts: string[] = [];
            if (firstRegDate) parts.push(`${nextSeasonYear} Opening Game (${firstRegDate.date})`);
            if (firstSpringDate) parts.push(`Spring Training Opener (${firstSpringDate.date})`);
            slateLabel = `Upcoming ${parts.join(" & ")}`;
          }
        }
      }
    } catch {
      // ignore upcoming fetch error
    }
  }

  const matchups = [];
  for (const g of scheduleGames) {
    const profile = await getMatchupInningProfile(g.awayName, g.homeName, season);
    if (!profile) continue;
    matchups.push({
      gamePk: g.gamePk,
      gameDate: g.gameDate,
      dateOnly: g.dateOnly,
      gameType: g.gameType,
      stageLabel: g.stageLabel,
      venue: g.venue,
      awayPitcher: g.awayPitcher,
      homePitcher: g.homePitcher,
      ...profile,
    });
  }

  return {
    season,
    slateDate,
    slateKind,
    slateLabel,
    isOffseasonFallback,
    count: matchups.length,
    matchups,
  };
}

// ── BTS Pick Card Inning Context ─────────────────────────────────────────────
export interface BtsInningContext {
  teamAbbr: string;
  oppAbbr: string;
  isHome: boolean;
  paEdge: "road_9th_bonus" | "home_skip_risk" | "neutral";
  paEdgeLabel: string;
  lineupTrafficTier: "High" | "Avg" | "Low";
  lineupTrafficScore: number;
  peakInning: number;
  oppWeakInning: number;
  projectedAtBatInnings: number[];
  innings: Array<{
    inning: number;
    label: string;
    teamRunRate: number;
    teamHitRate: number;
    oppAllowedRate: number;
    isProjectedAb: boolean;
  }>;
}

function projectedInningsForSlot(slot: number | null | undefined, expectedPA: number | null | undefined, isHome: boolean): number[] {
  const s = slot && slot >= 1 && slot <= 9 ? slot : 2;
  const pa = expectedPA && expectedPA >= 3 ? Math.round(expectedPA) : 4;
  // Approximate inning of each plate appearance by batting order slot
  const first = s <= 4 ? 1 : 2;
  const step = 2.05;
  const out: number[] = [];
  for (let k = 0; k < pa; k++) {
    const inn = Math.min(9, Math.max(1, Math.round(first + k * step)));
    if (isHome && inn === 9 && pa <= 4) continue;
    if (!out.includes(inn)) out.push(inn);
  }
  return out;
}

export async function getBtsInningContext(
  teamQuery: string | null | undefined,
  oppQuery: string | null | undefined,
  isHome: boolean,
  lineupSlot?: number | null,
  expectedPA?: number | null,
  season = defaultMlbSeason(),
): Promise<BtsInningContext | null> {
  const tm = findMlbTeam(teamQuery);
  const om = findMlbTeam(oppQuery);
  if (!tm) return null;

  const bd = await getInningBreakdown({ season, gameType: "all", window: "full" });
  const t = bd.teams.find(x => x.id === tm.id);
  const o = om ? bd.teams.find(x => x.id === om.id) : null;
  if (!t) return null;

  const tg = Math.max(t.games, 1);
  const og = o ? Math.max(o.games, 1) : 1;
  const projAb = projectedInningsForSlot(lineupSlot, expectedPA, isHome);

  const paEdge: BtsInningContext["paEdge"] = !isHome ? "road_9th_bonus" : "home_skip_risk";
  const paEdgeLabel = !isHome
    ? "Road 9th PA guaranteed"
    : "Home team (may skip bot 9th)";

  const innings = [];
  for (let i = 1; i <= 9; i++) {
    const k = String(i);
    innings.push({
      inning: i,
      label: INNING_LABELS[i],
      teamRunRate: Math.round((t.innings[k].runs / tg) * 100) / 100,
      teamHitRate: Math.round((t.innings[k].hits / tg) * 100) / 100,
      oppAllowedRate: o ? Math.round((o.innings[k].allowedRuns / og) * 100) / 100 : 0.5,
      isProjectedAb: projAb.includes(i),
    });
  }

  return {
    teamAbbr: t.abbr,
    oppAbbr: o?.abbr ?? (oppQuery ?? "OPP"),
    isHome,
    paEdge,
    paEdgeLabel,
    lineupTrafficTier: t.lineupTrafficTier,
    lineupTrafficScore: t.lineupTrafficScore,
    peakInning: t.peakInning,
    oppWeakInning: o?.weakestPitchInning ?? 5,
    projectedAtBatInnings: projAb,
    innings,
  };
}

// ── Live Trigger Engine Helper (Idea #6) ─────────────────────────────────────
export interface LiveInningTriggerCheck {
  type: "MIDDLE_INNING_FATIGUE" | "BULLPEN_TRANSITION";
  headline: string;
  detail: string;
  offenseRate: number;
  defenseAllowedRate: number;
}

export async function checkLiveInningTrigger(
  offenseTeam: string,
  defenseTeam: string,
  inning: number,
  pitchCount?: number,
  season = defaultMlbSeason(),
): Promise<LiveInningTriggerCheck | null> {
  const offMeta = findMlbTeam(offenseTeam);
  const defMeta = findMlbTeam(defenseTeam);
  if (!offMeta || !defMeta) return null;
  if (inning < 5 || inning > 8) return null;

  const bd = await getInningBreakdown({ season, gameType: "all", window: "full" });
  const off = bd.teams.find(t => t.id === offMeta.id);
  const def = bd.teams.find(t => t.id === defMeta.id);
  if (!off || !def) return null;

  const og = Math.max(off.games, 1);
  const dg = Math.max(def.games, 1);

  // Rank offenses in this inning (top 10 = top third)
  const offSorted = [...bd.teams].sort((a, b) => (b.innings[String(inning)].runs / Math.max(b.games, 1)) - (a.innings[String(inning)].runs / Math.max(a.games, 1)));
  const offRank = offSorted.findIndex(t => t.id === off.id) + 1;

  // Rank defenses in this inning (bottom 10 = most runs allowed)
  const defSorted = [...bd.teams].sort((a, b) => (b.innings[String(inning)].allowedRuns / Math.max(b.games, 1)) - (a.innings[String(inning)].allowedRuns / Math.max(a.games, 1)));
  const defWeakRank = defSorted.findIndex(t => t.id === def.id) + 1;

  const offRate = Math.round((off.innings[String(inning)].runs / og) * 100) / 100;
  const defRate = Math.round((def.innings[String(inning)].allowedRuns / dg) * 100) / 100;

  if ((inning === 5 || inning === 6) && offRank <= 10 && (pitchCount == null || pitchCount >= 72)) {
    return {
      type: "MIDDLE_INNING_FATIGUE",
      headline: `${off.abbr} Middle-Inning Surge (${INNING_LABELS[inning]})`,
      detail: `${off.abbr} ranks #${offRank} in ${INNING_LABELS[inning]}-inning scoring (${offRate} R/G) against ${def.abbr} (${defRate} R/G allowed)${pitchCount ? ` with starter at ${pitchCount} pitches` : ""}.`,
      offenseRate: offRate,
      defenseAllowedRate: defRate,
    };
  }

  if ((inning === 7 || inning === 8) && offRank <= 10 && defWeakRank <= 10) {
    return {
      type: "BULLPEN_TRANSITION",
      headline: `${off.abbr} vs ${def.abbr} Late Bullpen Spot (${INNING_LABELS[inning]})`,
      detail: `${off.abbr} ranks #${offRank} in ${INNING_LABELS[inning]}-inning runs (${offRate} R/G) facing ${def.abbr}'s #${31 - defWeakRank} ${INNING_LABELS[inning]}-inning bullpen (${defRate} R/G allowed).`,
      offenseRate: offRate,
      defenseAllowedRate: defRate,
    };
  }

  return null;
}
