/**
 * Draft Lab D2 + D3 backend:
 * - GET /api/data-breakdown/nfl-adp-history   (2010-2025 ADP vs Finish, cliffs, VOR, Sleeper vs ESPN)
 * - GET /api/draft-lab/simulator              (16-year 2010-2025 strategy simulator)
 * - GET /api/draft-lab/player-history         (Player Intel NFL Advanced draft-history chip)
 * - GET /api/draft-lab/my-league              (Sleeper & ESPN My League Draft Report)
 */
import type { Express } from "express";
import axios from "axios";
import adpData from "./data/adp-history.json";
import strategyData from "./data/draft-strategy.json";
import { buildsOf } from "./draft-strategy";

const ADP: any = adpData;
const STRAT: any = strategyData;
const BUILDS: string[] = ADP.builds;
const ALL_BUILDS = ["All teams", ...BUILDS];
const SLOTS = ["1-4", "5-8", "9-12"];
const SLEEPER = "https://api.sleeper.app/v1";
const ESPN_BASE = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";
const POS_FROM_ESPN: Record<number, string> = { 1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "DEF" };

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

// Historical PPR title rate lookup from D1 (real Sleeper leagues)
function historicalBuildRates(): Record<string, { title: number | null; playoff: number | null; n: number }> {
  const out: Record<string, { title: number | null; playoff: number | null; n: number }> = {};
  const cells: Record<string, number[]> = STRAT.cells ?? {};
  for (const b of BUILDS) {
    let n = 0, ti = 0, po = 0;
    for (const [k, v] of Object.entries(cells)) {
      const [fmt, , , bb] = k.split("|");
      if (fmt === "ppr" && bb === b) {
        n += v[0]; ti += v[1]; po += v[2];
      }
    }
    out[b] = { n, title: n ? r2((100 * ti) / n) : null, playoff: n ? r1((100 * po) / n) : null };
  }
  return out;
}
const HIST_RATES = historicalBuildRates();

// Simple 1-hour in-memory cache for My League & ESPN player lookup
const leagueCache = new Map<string, { ts: number; data: any }>();
const CACHE_TTL = 60 * 60 * 1000;

let espnNameCache: { ts: number; season: number; map: Map<number, { name: string; pos: string; adp: number | null }> } | null = null;
async function getEspnPlayers(season: number) {
  if (espnNameCache && espnNameCache.season === season && Date.now() - espnNameCache.ts < 12 * 60 * 60 * 1000) {
    return espnNameCache.map;
  }
  const map = new Map<number, { name: string; pos: string; adp: number | null }>();
  try {
    const { data } = await axios.get(
      `${ESPN_BASE}/seasons/${season}/segments/0/leaguedefaults/3?view=kona_player_info`,
      {
        timeout: 15000,
        headers: {
          "User-Agent": "Mozilla/5.0",
          "X-Fantasy-Filter": JSON.stringify({ players: { limit: 600, sortDraftRanks: { sortPriority: 100, sortAsc: true, value: "PPR" } } }),
        },
      },
    );
    for (const item of data?.players ?? []) {
      const p = item?.player;
      if (!p?.id) continue;
      const adp = p.ownership?.averageDraftPosition;
      map.set(p.id, {
        name: p.fullName ?? `Player ${p.id}`,
        pos: POS_FROM_ESPN[p.defaultPositionId] ?? "FLEX",
        adp: adp && adp < 170 ? r1(Number(adp)) : null,
      });
    }
  } catch { /* fallback to IDs */ }
  espnNameCache = { ts: Date.now(), season, map };
  return map;
}

// ── Simulator aggregation ────────────────────────────────────────────────────
function querySimulator(fmt: string, slot: string, era: string) {
  const f = ["ppr", "half", "std"].includes(fmt) ? fmt : "ppr";
  const sl = ["all", ...SLOTS].includes(slot) ? slot : "all";
  const seasons: number[] = ADP.seasons;
  const inRange =
    era === "all" ? seasons :
    era === "2021-2025" ? seasons.filter(s => s >= 2021) :
    era === "2010-2020" ? seasons.filter(s => s <= 2020) :
    seasons.filter(s => String(s) === era);
  const activeSeasons = inRange.length ? inRange : seasons;
  const cells: Record<string, number[]> = ADP.sim?.[f] ?? {};

  const sumCell = (yrs: number[], slots: string[], b: string) => {
    let n = 0, ti = 0, po = 0, rk = 0, pi = 0;
    for (const y of yrs) {
      for (const s of slots) {
        const c = cells[`${y}|${s}|${b}`];
        if (!c) continue;
        n += c[0]; ti += c[1]; po += c[2]; rk += c[3]; pi += c[4];
      }
    }
    if (!n) return { n: 0, title: null, playoff: null, finish: null, ptsIdx: null };
    return { n, title: r2((100 * ti) / n), playoff: r1((100 * po) / n), finish: r2(rk / n), ptsIdx: r1(pi / n) };
  };

  const slotList = sl === "all" ? SLOTS : [sl];
  const builds = ALL_BUILDS.map(b => {
    const tot = sumCell(activeSeasons, slotList, b);
    const bySeason: Record<string, any> = {};
    for (const y of seasons) bySeason[y] = sumCell([y], slotList, b);
    const bySlot: Record<string, any> = {};
    for (const s of SLOTS) bySlot[s] = sumCell(activeSeasons, [s], b);
    return {
      build: b,
      def: STRAT.definitions?.[b] ?? "Every simulated team",
      ...tot,
      realLeagueTitle: HIST_RATES[b]?.title ?? null,
      bySeason,
      bySlot,
    };
  });

  return {
    fmt: f,
    slot: sl,
    era,
    seasons,
    inRange: activeSeasons,
    baseline: ADP.baseline ?? 8.33,
    draftsPerSeason: ADP.draftsPerSeason ?? 250,
    totalTeams: sumCell(activeSeasons, slotList, "All teams").n,
    builds,
    sources: ADP.sources,
  };
}

// ── Sleeper My League Draft Report ───────────────────────────────────────────
async function buildSleeperReport(idOrUser: string, season: number) {
  const clean = idOrUser.trim();
  const isNumericId = /^\d{8,}$/.test(clean);

  // If username provided, list their leagues for the season
  if (!isNumericId) {
    const uRes = await axios.get(`${SLEEPER}/user/${encodeURIComponent(clean)}`, { timeout: 12000 }).catch(() => null);
    const uid = uRes?.data?.user_id;
    if (!uid) return { error: `Sleeper user "${clean}" not found. Check the username or paste a Sleeper league ID.` };
    const lsRes = await axios.get(`${SLEEPER}/user/${uid}/leagues/nfl/${season}`, { timeout: 12000 }).catch(() => null);
    const leagues = Array.isArray(lsRes?.data) ? lsRes.data : [];
    if (!leagues.length) {
      return { error: `No ${season} NFL leagues found for Sleeper user "${clean}". Try switching the season.` };
    }
    if (leagues.length > 1) {
      return {
        chooseLeague: true,
        username: uRes.data.display_name || clean,
        season,
        leagues: leagues.map((l: any) => ({
          id: l.league_id,
          name: l.name || `League ${l.league_id}`,
          teams: l.total_rosters,
          status: l.status,
          ppr: l.scoring_settings?.rec ?? 0,
        })),
      };
    }
    return buildSleeperReport(leagues[0].league_id, season);
  }

  const cacheKey = `sleeper:${clean}`;
  const hit = leagueCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL) return hit.data;

  const [leagueRes, rostersRes, usersRes, bracketRes] = await Promise.all([
    axios.get(`${SLEEPER}/league/${clean}`, { timeout: 12000 }).catch(() => null),
    axios.get(`${SLEEPER}/league/${clean}/rosters`, { timeout: 12000 }).catch(() => null),
    axios.get(`${SLEEPER}/league/${clean}/users`, { timeout: 12000 }).catch(() => null),
    axios.get(`${SLEEPER}/league/${clean}/winners_bracket`, { timeout: 12000 }).catch(() => null),
  ]);
  const league = leagueRes?.data;
  if (!league?.league_id) return { error: `Sleeper league "${clean}" not found.` };
  if (!league.draft_id) return { error: `League "${league.name}" has no draft attached yet.` };

  const [draftRes, picksRes] = await Promise.all([
    axios.get(`${SLEEPER}/draft/${league.draft_id}`, { timeout: 12000 }).catch(() => null),
    axios.get(`${SLEEPER}/draft/${league.draft_id}/picks`, { timeout: 12000 }).catch(() => null),
  ]);
  const picks: any[] = Array.isArray(picksRes?.data) ? picksRes.data : [];
  if (!picks.length) return { error: `Draft for "${league.name}" has no completed picks yet.` };

  const rosters: any[] = Array.isArray(rostersRes?.data) ? rostersRes.data : [];
  const users: any[] = Array.isArray(usersRes?.data) ? usersRes.data : [];
  const bracket: any[] = Array.isArray(bracketRes?.data) ? bracketRes.data : [];
  const userMap = new Map(users.map((u: any) => [u.user_id, u.display_name || u.username || "Manager"]));

  const champRid = bracket.find((m: any) => m.p === 1)?.w ?? null;
  const playoffSet = new Set<number>();
  for (const m of bracket) {
    if (typeof m.t1 === "number") playoffSet.add(m.t1);
    if (typeof m.t2 === "number") playoffSet.add(m.t2);
  }

  const numTeams = league.total_rosters || rosters.length || 12;
  const maxRounds = Math.min(draftRes?.data?.settings?.rounds || 15, 15);
  const grid: any[][] = Array.from({ length: maxRounds }, () => Array(numTeams).fill(null));
  const picksByRoster = new Map<number, any[]>();
  const slotByRoster = new Map<number, number>();

  for (const p of picks) {
    const rid = p.roster_id;
    const slot = p.draft_slot;
    const pos = p.metadata?.position || "FLEX";
    const name = `${p.metadata?.first_name ?? ""} ${p.metadata?.last_name ?? ""}`.trim() || p.player_id;
    if (!picksByRoster.has(rid)) picksByRoster.set(rid, []);
    picksByRoster.get(rid)!.push({ pickNo: p.pick_no, round: p.round, pos, name });
    if (slot) slotByRoster.set(rid, slot);
    if (p.round >= 1 && p.round <= maxRounds && slot >= 1 && slot <= numTeams) {
      grid[p.round - 1][slot - 1] = { pos, name, pickNo: p.pick_no };
    }
  }

  // Standings & grades
  const scoredRosters = rosters.map((r: any) => ({
    rid: r.roster_id,
    owner: userMap.get(r.owner_id) ?? `Team ${r.roster_id}`,
    w: r.settings?.wins ?? 0,
    l: r.settings?.losses ?? 0,
    pts: r1((r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100),
  }));
  const sorted = [...scoredRosters].sort((a, b) => b.w - a.w || b.pts - a.pts);
  const rankMap = new Map(sorted.map((r, i) => [r.rid, i + 1]));
  const avgPts = scoredRosters.reduce((s, r) => s + r.pts, 0) / Math.max(scoredRosters.length, 1);

  const gradeLetter = (ptsIdx: number) =>
    ptsIdx >= 112 ? "A+" : ptsIdx >= 107 ? "A" : ptsIdx >= 103 ? "B+" : ptsIdx >= 98 ? "B" : ptsIdx >= 93 ? "C" : ptsIdx >= 88 ? "D" : "F";

  const managers = scoredRosters
    .map(r => {
      const myPicks = (picksByRoster.get(r.rid) ?? []).sort((a, b) => a.round - b.round);
      const pos6 = [1, 2, 3, 4, 5, 6].map(rd => myPicks.find(p => p.round === rd)?.pos ?? null);
      const builds = buildsOf(pos6);
      const primaryBuild = builds[0] ?? "Balanced";
      const hist = HIST_RATES[primaryBuild] ?? null;
      const ptsIdx = avgPts > 0 ? r1((100 * r.pts) / avgPts) : 100;
      return {
        slot: slotByRoster.get(r.rid) ?? 99,
        rid: r.rid,
        name: r.owner,
        w: r.w,
        l: r.l,
        pts: r.pts,
        ptsIdx,
        rank: rankMap.get(r.rid) ?? 6,
        champ: r.rid === champRid,
        playoff: playoffSet.has(r.rid),
        builds,
        primaryBuild,
        histTitleRate: hist?.title ?? null,
        grade: gradeLetter(ptsIdx),
        earlyPicks: myPicks.slice(0, 6),
      };
    })
    .sort((a, b) => a.slot - b.slot);

  const champMgr = managers.find(m => m.champ) ?? managers.find(m => m.rank === 1) ?? managers[0];
  const worstMgr = [...managers].sort((a, b) => b.rank - a.rank || a.pts - b.pts)[0];

  const result = {
    platform: "sleeper",
    leagueId: league.league_id,
    leagueName: league.name || `Sleeper League ${league.league_id}`,
    season: Number(league.season) || season,
    teams: numTeams,
    scoring: (league.scoring_settings?.rec ?? 0) >= 1 ? "PPR" : (league.scoring_settings?.rec ?? 0) >= 0.5 ? "Half-PPR" : "Standard",
    status: league.status,
    rounds: maxRounds,
    grid,
    managers,
    champSlot: champMgr?.slot ?? null,
    worstSlot: worstMgr?.slot ?? null,
    comparison: champMgr && worstMgr ? { champ: champMgr, worst: worstMgr } : null,
  };
  leagueCache.set(cacheKey, { ts: Date.now(), data: result });
  return result;
}

// ── ESPN Public League Draft Report ──────────────────────────────────────────
async function buildEspnReport(leagueId: string, season: number) {
  const clean = leagueId.replace(/\D/g, "");
  if (!clean) return { error: "Enter a numeric ESPN league ID (found in your ESPN league URL after leagueId=)." };

  const cacheKey = `espn:${season}:${clean}`;
  const hit = leagueCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL) return hit.data;

  try {
    const { data } = await axios.get(
      `${ESPN_BASE}/seasons/${season}/segments/0/leagues/${clean}?view=mSettings&view=mTeam&view=mDraftDetail`,
      { timeout: 15000, headers: { "User-Agent": "Mozilla/5.0" } },
    );
    const teams: any[] = data?.teams ?? [];
    const picks: any[] = data?.draftDetail?.picks ?? [];
    if (!teams.length) return { error: `No teams found for ESPN league ${clean} in ${season}.` };
    if (!picks.length) return { error: `No completed draft picks found for ESPN league ${clean} in ${season}.` };

    const playerMap = await getEspnPlayers(season);
    const numTeams = teams.length;
    const maxRounds = Math.min(Math.max(...picks.map((p: any) => p.roundId || 0), 12), 15);
    const grid: any[][] = Array.from({ length: maxRounds }, () => Array(numTeams).fill(null));
    const slotByTeam = new Map<number, number>();
    const picksByTeam = new Map<number, any[]>();

    for (const p of picks) {
      if (p.roundId === 1) slotByTeam.set(p.teamId, p.roundPickNumber);
    }
    for (const p of picks) {
      const slot = slotByTeam.get(p.teamId) ?? p.roundPickNumber;
      const meta = playerMap.get(p.playerId);
      const pos = meta?.pos ?? "FLEX";
      const name = meta?.name ?? `ESPN #${p.playerId}`;
      const valueDiff = meta?.adp != null ? r1(meta.adp - p.overallPickNumber) : null;
      if (!picksByTeam.has(p.teamId)) picksByTeam.set(p.teamId, []);
      picksByTeam.get(p.teamId)!.push({ pickNo: p.overallPickNumber, round: p.roundId, pos, name, valueDiff });
      if (p.roundId >= 1 && p.roundId <= maxRounds && slot >= 1 && slot <= numTeams) {
        grid[p.roundId - 1][slot - 1] = { pos, name, pickNo: p.overallPickNumber, valueDiff };
      }
    }

    const avgPts = teams.reduce((s, t) => s + (t.points ?? 0), 0) / Math.max(teams.length, 1);
    const gradeLetter = (ptsIdx: number) =>
      ptsIdx >= 112 ? "A+" : ptsIdx >= 107 ? "A" : ptsIdx >= 103 ? "B+" : ptsIdx >= 98 ? "B" : ptsIdx >= 93 ? "C" : ptsIdx >= 88 ? "D" : "F";

    const managers = teams
      .map((t: any) => {
        const myPicks = (picksByTeam.get(t.id) ?? []).sort((a, b) => a.round - b.round);
        const pos6 = [1, 2, 3, 4, 5, 6].map(rd => myPicks.find(p => p.round === rd)?.pos ?? null);
        const builds = buildsOf(pos6);
        const primaryBuild = builds[0] ?? "Balanced";
        const hist = HIST_RATES[primaryBuild] ?? null;
        const pts = r1(t.points ?? t.record?.overall?.pointsFor ?? 0);
        const ptsIdx = avgPts > 0 ? r1((100 * pts) / avgPts) : 100;
        const rank = t.rankCalculatedFinal || t.playoffSeed || 6;
        return {
          slot: slotByTeam.get(t.id) ?? t.id,
          rid: t.id,
          name: t.name || `${t.location ?? ""} ${t.nickname ?? ""}`.trim() || `Team ${t.id}`,
          w: t.record?.overall?.wins ?? 0,
          l: t.record?.overall?.losses ?? 0,
          pts,
          ptsIdx,
          rank,
          champ: rank === 1,
          playoff: (t.playoffSeed ?? 99) <= (data.settings?.scheduleSettings?.playoffTeamCount ?? 6),
          builds,
          primaryBuild,
          histTitleRate: hist?.title ?? null,
          grade: gradeLetter(ptsIdx),
          earlyPicks: myPicks.slice(0, 6),
        };
      })
      .sort((a, b) => a.slot - b.slot);

    const champMgr = managers.find(m => m.champ) ?? managers[0];
    const worstMgr = [...managers].sort((a, b) => b.rank - a.rank || a.pts - b.pts)[0];
    const recPts = data.settings?.scoringSettings?.scoringItems?.["53"] ?? 1;

    const result = {
      platform: "espn",
      leagueId: clean,
      leagueName: data.settings?.name || `ESPN League ${clean}`,
      season,
      teams: numTeams,
      scoring: recPts >= 1 ? "PPR" : recPts >= 0.5 ? "Half-PPR" : "Standard",
      status: data.status?.isActive ? "active" : "complete",
      rounds: maxRounds,
      grid,
      managers,
      champSlot: champMgr?.slot ?? null,
      worstSlot: worstMgr?.slot ?? null,
      comparison: champMgr && worstMgr ? { champ: champMgr, worst: worstMgr } : null,
    };
    leagueCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
  } catch (e: any) {
    const status = e?.response?.status;
    if (status === 401 || status === 403) {
      return {
        privateLeague: true,
        error: `ESPN league ${clean} is set to private.`,
        instructions: [
          "Clubhouse IQ never asks for your ESPN password or login cookies.",
          "To load this league, ask your League Manager to open ESPN Fantasy → League → Settings → Basic Settings → set 'Make League Viewable to Public' to Yes.",
          "Once public, paste the league ID again and your full draft board and grades will load directly.",
        ],
      };
    }
    return { error: `Could not load ESPN league ${clean} for ${season}. Check the league ID and season.` };
  }
}

export function registerDraftLabRoutes(app: Express) {
  // D2: Data Breakdown — NFL ADP vs. Finish History
  app.get("/api/data-breakdown/nfl-adp-history", (req, res) => {
    const fmt = ["ppr", "half", "std"].includes(String(req.query.fmt)) ? String(req.query.fmt) : "ppr";
    const era = ["all", "recent", "early"].includes(String(req.query.era)) ? String(req.query.era) : "all";
    res.set("Cache-Control", "public, max-age=1800");
    res.json({
      fmt,
      era,
      seasons: ADP.seasons,
      hitRates: ADP.hitRates?.[fmt] ?? {},
      vorByRound: ADP.vorByRound?.[fmt] ?? [],
      cliffs: ADP.cliffs?.[fmt]?.[era] ?? {},
      platformGaps2025: ADP.platformGaps2025 ?? [],
      espnLiveGaps: ADP.espnLiveGaps ?? [],
      espn2026Count: ADP.espn2026Count ?? 0,
      sleeper2025Count: ADP.sleeper2025Count ?? 0,
      sources: ADP.sources,
      source: "Fantasy Football Calculator ADP + nflverse (2010–2025) + Sleeper & ESPN",
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
  });

  // D2: 16-Year Strategy Simulator
  app.get("/api/draft-lab/simulator", (req, res) => {
    const fmt = String(req.query.fmt ?? "ppr");
    const slot = String(req.query.slot ?? "all");
    const era = String(req.query.era ?? "all");
    res.set("Cache-Control", "public, max-age=1800");
    res.json(querySimulator(fmt, slot, era));
  });

  // D3: Player Intel — NFL Advanced draft-history chip
  app.get("/api/draft-lab/player-history", (req, res) => {
    const pos = String(req.query.pos ?? "").toUpperCase();
    const fmt = ["ppr", "half", "std"].includes(String(req.query.fmt)) ? String(req.query.fmt) : "ppr";
    const nameQ = String(req.query.name ?? "").toLowerCase().trim();
    if (!["RB", "WR", "QB", "TE"].includes(pos)) {
      return res.json({ available: false });
    }
    // Check if player appears in ESPN 2026 or Sleeper 2025 gaps for exact ADP, otherwise use supplied round/ADP or default Round 1-3 summary
    let adp: number | null = req.query.adp ? Number(req.query.adp) : null;
    if (!adp && nameQ) {
      const eHit = (ADP.espnLiveGaps ?? []).find((x: any) => x.name.toLowerCase() === nameQ);
      const sHit = (ADP.platformGaps2025 ?? []).find((x: any) => x.name.toLowerCase() === nameQ);
      adp = eHit?.espnAdp ?? sHit?.sleeperAdp ?? null;
    }
    const round = adp && adp > 0 ? Math.min(12, Math.max(1, Math.floor((adp - 1) / 12) + 1)) : 1;
    const rows: any[] = ADP.hitRates?.[fmt]?.[pos] ?? [];
    const row = rows.find(r => r.round === round) ?? rows[0];
    if (!row) return res.json({ available: false });
    res.set("Cache-Control", "public, max-age=3600");
    res.json({
      available: true,
      pos,
      fmt,
      adp,
      round,
      adpMatched: adp != null,
      top12: row.top12,
      top24: row.top24,
      bust: row.bust,
      avgPts: row.avgPts,
      avgVor: row.avgVor,
      n: row.n,
      span: "2010–2025",
    });
  });

  // D3: My League Draft Report (Sleeper + ESPN)
  app.get("/api/draft-lab/my-league", async (req, res) => {
    const platform = String(req.query.platform ?? "sleeper").toLowerCase();
    const id = String(req.query.id ?? "").trim();
    const season = Number(req.query.season) || 2025;
    if (!id) return res.status(400).json({ error: "Enter a league ID or Sleeper username." });
    try {
      const data = platform === "espn" ? await buildEspnReport(id, season) : await buildSleeperReport(id, season);
      res.json(data);
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to load league draft report." });
    }
  });
}
