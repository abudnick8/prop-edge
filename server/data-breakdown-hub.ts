/**
 * server/data-breakdown-hub.ts
 *
 * Live, auto-updating backend engines for the 6 Data Breakdown modules:
 *  1. NFL — QB Betrayal Index (nflverse live play-by-play)
 *  2. NFL — Punter Field Position & EPA (nflverse live play-by-play)
 *  3. MLB — Hitter Swing Profiles (Baseball Savant Bat Tracking CSV)
 *  4. MLB — Pitcher Movement Fingerprints (Baseball Savant Pitch Movement CSV)
 *  5. MLB — October Shifts: Regular vs. Postseason (MLB Stats API)
 *  6. MLB — Postseason Bonus Pool & Roster Pay Leverage (MLB Stats API + CBA Pool Shares)
 */

import type { Express } from "express";
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import * as readline from "node:readline";

const UA = "ClubhouseIQ/1.0 (https://clubhouse-iq.up.railway.app)";
const CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

interface CacheEntry<T> {
  ts: number;
  data: T;
}

const cache = new Map<string, CacheEntry<any>>();

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data as T;
  return null;
}

function setCached<T>(key: string, data: T): T {
  cache.set(key, { ts: Date.now(), data });
  return data;
}

function currentYearET(): number {
  const now = new Date();
  return Number(
    new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/New_York" }).format(now),
  );
}

function parseRequestedSeason(raw: unknown): number | "auto" {
  const s = String(raw ?? "auto").trim().toLowerCase();
  if (!s || s === "auto") return "auto";
  const n = parseInt(s, 10);
  if (!Number.isFinite(n) || n < 2018 || n > currentYearET() + 1) return "auto";
  return n;
}

/** Minimal RFC-4180 CSV line parser (handles quoted fields with commas). */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseCsvRecords(csvText: string): Record<string, string>[] {
  const lines = csvText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map(h => h.replace(/^\uFEFF/, "").trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 2) continue;
    const rec: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      rec[headers[j]] = (cols[j] ?? "").trim();
    }
    rows.push(rec);
  }
  return rows;
}

function num(v: string | number | null | undefined): number | null {
  if (v == null || v === "" || v === "NA" || v === "null") return null;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function round(v: number, digits = 2): number {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

// ============================================================================
// 1 & 2. NFLVERSE PLAY-BY-PLAY ENGINE (QB Betrayal Index + Punter EPA)
// ============================================================================

interface NflPbpBundle {
  season: number;
  resolvedAutomatically: boolean;
  gamesAnalyzed: number;
  maxWeek: number;
  updatedAt: string;
  qbBetrayal: {
    summary: {
      totalQbs: number;
      mostBetrayed: { player: string; team: string; betrayalIndex: number } | null;
      mostSupported: { player: string; team: string; betrayalIndex: number } | null;
      avgPassEpaPerPlay: number;
    };
    rows: Array<{
      playerId: string;
      player: string;
      team: string;
      games: number;
      wins: number;
      losses: number;
      ties: number;
      dropbacks: number;
      passTds: number;
      ints: number;
      qbEpaTotal: number;
      qbEpaPerDropback: number;
      defEpaAllowedTotal: number;
      defEpaPerGame: number;
      stEpaTotal: number;
      ptsAllowedPerGame: number;
      betrayalIndex: number;
      tier: "Severely Betrayed" | "Under-Supported" | "Balanced" | "Well-Supported" | "Carried by Defense";
    }>;
  };
  punterEpa: {
    summary: {
      totalPunters: number;
      totalPunts: number;
      topEpaPunter: { player: string; team: string; totalEpa: number } | null;
      avgOppStartYardline: number;
    };
    rows: Array<{
      playerId: string;
      player: string;
      team: string;
      games: number;
      punts: number;
      avgKickYards: number;
      avgNetFieldPos: number;
      inside20: number;
      inside20Pct: number;
      touchbacks: number;
      touchbackPct: number;
      puntEpaTotal: number;
      puntEpaPerPunt: number;
      avgOppStartYardline: number;
      oppTdRateAfterPunt: number;
      tier: "Elite Weapon" | "Above Average" | "Steady" | "Liability";
    }>;
  };
}

async function fetchNflPbpBundle(requested: number | "auto"): Promise<NflPbpBundle> {
  const cy = currentYearET();
  const candidates = requested === "auto" ? [cy, cy - 1] : [requested];

  for (const season of candidates) {
    const ck = `nfl-pbp-bundle:${season}`;
    const cached = getCached<NflPbpBundle>(ck);
    if (cached) return cached;

    const url = `https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_${season}.csv.gz`;
    const resp = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
    if (!resp.ok || !resp.body) continue;

    // Stream gunzip + readline so memory stays tiny
    const nodeReadable = Readable.fromWeb(resp.body as any);
    const gunzip = createGunzip();
    const rl = readline.createInterface({ input: nodeReadable.pipe(gunzip), crlfDelay: Infinity });

    let idx: Record<string, number> | null = null;
    const gameMeta = new Map<string, {
      home: string;
      away: string;
      homeScore: number;
      awayScore: number;
      week: number;
      defEpaAllowedByTeam: Map<string, number>;
      stEpaByTeam: Map<string, number>;
    }>();

    // QB aggregation
    const qbMap = new Map<string, {
      playerId: string;
      player: string;
      team: string;
      games: Set<string>;
      dropbacks: number;
      passTds: number;
      ints: number;
      qbEpaTotal: number;
    }>();

    // Punter aggregation
    const punterMap = new Map<string, {
      playerId: string;
      player: string;
      team: string;
      games: Set<string>;
      punts: number;
      kickYardsSum: number;
      inside20: number;
      touchbacks: number;
      puntEpaTotal: number;
      oppStartSum: number;
      oppStartCount: number;
      oppDriveIds: Array<{ gameId: string; nextDrive: number }>;
    }>();

    // Track drive outcomes for opponent TD rate after punt
    const driveResultMap = new Map<string, string>(); // `${gameId}:${drive}` -> fixed_drive_result
    let maxWeek = 0;

    for await (const line of rl) {
      if (!line) continue;
      if (!idx) {
        const headers = parseCsvLine(line);
        idx = {};
        for (let i = 0; i < headers.length; i++) idx[headers[i]] = i;
        continue;
      }

      const cols = parseCsvLine(line);
      const get = (k: string): string => {
        const i = idx![k];
        return i !== undefined ? (cols[i] ?? "") : "";
      };

      const seasonType = get("season_type");
      if (seasonType !== "REG") continue;

      const gameId = get("game_id");
      const home = get("home_team");
      const away = get("away_team");
      const week = parseInt(get("week"), 10) || 0;
      if (week > maxWeek) maxWeek = week;
      const homeScore = num(get("home_score")) ?? 0;
      const awayScore = num(get("away_score")) ?? 0;

      if (gameId && home && away && !gameMeta.has(gameId)) {
        gameMeta.set(gameId, {
          home,
          away,
          homeScore,
          awayScore,
          week,
          defEpaAllowedByTeam: new Map([[home, 0], [away, 0]]),
          stEpaByTeam: new Map([[home, 0], [away, 0]]),
        });
      }
      const gm = gameMeta.get(gameId);

      const driveNum = parseInt(get("fixed_drive"), 10);
      const driveRes = get("fixed_drive_result");
      if (gameId && Number.isFinite(driveNum) && driveRes) {
        driveResultMap.set(`${gameId}:${driveNum}`, driveRes);
      }

      const playType = get("play_type");
      const posteam = get("posteam");
      const defteam = get("defteam");
      const epa = num(get("epa"));

      // Defense EPA allowed (positive offensive EPA allowed = bad for defense)
      if (gm && defteam && epa != null && (playType === "pass" || playType === "run")) {
        gm.defEpaAllowedByTeam.set(defteam, (gm.defEpaAllowedByTeam.get(defteam) ?? 0) + epa);
      }
      // Special teams EPA (for kicking/punting/returning team)
      if (gm && posteam && epa != null && (playType === "punt" || playType === "kickoff" || playType === "field_goal" || playType === "extra_point")) {
        gm.stEpaByTeam.set(posteam, (gm.stEpaByTeam.get(posteam) ?? 0) + epa);
      }

      // QB dropbacks (pass + sack + qb_scramble)
      const qbDropback = get("qb_dropback") === "1";
      const passerId = get("passer_player_id") || (get("qb_scramble") === "1" ? get("rusher_player_id") : "");
      const passerName = get("passer_player_name") || (get("qb_scramble") === "1" ? get("rusher_player_name") : "");
      if (qbDropback && passerId && passerName && posteam && epa != null) {
        const key = `${passerId}:${posteam}`;
        let q = qbMap.get(key);
        if (!q) {
          q = {
            playerId: passerId,
            player: passerName,
            team: posteam,
            games: new Set(),
            dropbacks: 0,
            passTds: 0,
            ints: 0,
            qbEpaTotal: 0,
          };
          qbMap.set(key, q);
        }
        q.games.add(gameId);
        q.dropbacks++;
        q.qbEpaTotal += epa;
        if (get("pass_touchdown") === "1") q.passTds++;
        if (get("interception") === "1") q.ints++;
      }

      // Punts
      if (playType === "punt" && get("punt_blocked") !== "1") {
        const punterId = get("punter_player_id");
        const punterName = get("punter_player_name");
        if (punterId && punterName && posteam) {
          const key = `${punterId}:${posteam}`;
          let p = punterMap.get(key);
          if (!p) {
            p = {
              playerId: punterId,
              player: punterName,
              team: posteam,
              games: new Set(),
              punts: 0,
              kickYardsSum: 0,
              inside20: 0,
              touchbacks: 0,
              puntEpaTotal: 0,
              oppStartSum: 0,
              oppStartCount: 0,
              oppDriveIds: [],
            };
            punterMap.set(key, p);
          }
          p.games.add(gameId);
          p.punts++;
          const kickDist = num(get("kick_distance")) ?? 0;
          p.kickYardsSum += kickDist;
          if (get("punt_inside_twenty") === "1") p.inside20++;
          if (get("touchback") === "1") p.touchbacks++;
          if (epa != null) p.puntEpaTotal += epa;

          // Estimate opponent starting yardline from own goal (1..99):
          // yardline_100 is yards from opponent's goal line for punting team.
          // After kickDist - returnYards, opponent's distance from THEIR own goal line:
          const yl100 = num(get("yardline_100"));
          const retYds = num(get("return_yards")) ?? 0;
          if (get("touchback") === "1") {
            p.oppStartSum += 20;
            p.oppStartCount++;
          } else if (yl100 != null && kickDist > 0) {
            const oppOwnYl = Math.max(1, Math.min(99, yl100 - kickDist + retYds));
            p.oppStartSum += oppOwnYl;
            p.oppStartCount++;
          }
          if (Number.isFinite(driveNum)) {
            p.oppDriveIds.push({ gameId, nextDrive: driveNum + 1 });
          }
        }
      }
    }

    if (gameMeta.size === 0) continue;

    // Build QB Betrayal rows (min 60 dropbacks so starters/meaningful QBs show)
    const qbRows: NflPbpBundle["qbBetrayal"]["rows"] = [];
    for (const q of Array.from(qbMap.values())) {
      if (q.dropbacks < 60) continue;
      let wins = 0;
      let losses = 0;
      let ties = 0;
      let defEpaAllowedTotal = 0;
      let stEpaTotal = 0;
      let ptsAllowedTotal = 0;

      for (const gid of Array.from(q.games)) {
        const gm = gameMeta.get(gid);
        if (!gm) continue;
        const isHome = gm.home === q.team;
        const teamPts = isHome ? gm.homeScore : gm.awayScore;
        const oppPts = isHome ? gm.awayScore : gm.homeScore;
        ptsAllowedTotal += oppPts;
        if (teamPts > oppPts) wins++;
        else if (teamPts < oppPts) losses++;
        else ties++;
        defEpaAllowedTotal += gm.defEpaAllowedByTeam.get(q.team) ?? 0;
        stEpaTotal += gm.stEpaByTeam.get(q.team) ?? 0;
      }

      const gCount = Math.max(1, q.games.size);
      const qbEpaPerDb = q.qbEpaTotal / q.dropbacks;
      const defEpaPerGame = defEpaAllowedTotal / gCount;
      const ptsAllowedPerGame = ptsAllowedTotal / gCount;
      // Betrayal Index: positive = QB generates strong EPA while defense/ST bleeds EPA & games are lost
      // Formula: (QB EPA/game) + (Def EPA allowed/game) - (ST EPA/game)
      const qbEpaPerGame = q.qbEpaTotal / gCount;
      const stEpaPerGame = stEpaTotal / gCount;
      const betrayalIndex = round(qbEpaPerGame + defEpaPerGame - stEpaPerGame, 2);

      const tier =
        betrayalIndex >= 6
          ? "Severely Betrayed"
          : betrayalIndex >= 2
            ? "Under-Supported"
            : betrayalIndex > -2
              ? "Balanced"
              : betrayalIndex > -6
                ? "Well-Supported"
                : "Carried by Defense";

      qbRows.push({
        playerId: q.playerId,
        player: q.player,
        team: q.team,
        games: gCount,
        wins,
        losses,
        ties,
        dropbacks: q.dropbacks,
        passTds: q.passTds,
        ints: q.ints,
        qbEpaTotal: round(q.qbEpaTotal, 1),
        qbEpaPerDropback: round(qbEpaPerDb, 3),
        defEpaAllowedTotal: round(defEpaAllowedTotal, 1),
        defEpaPerGame: round(defEpaPerGame, 2),
        stEpaTotal: round(stEpaTotal, 1),
        ptsAllowedPerGame: round(ptsAllowedPerGame, 1),
        betrayalIndex,
        tier,
      });
    }
    qbRows.sort((a, b) => b.betrayalIndex - a.betrayalIndex);

    // Build Punter EPA rows (min 15 punts)
    const punterRows: NflPbpBundle["punterEpa"]["rows"] = [];
    for (const p of Array.from(punterMap.values())) {
      if (p.punts < 15) continue;
      let oppTds = 0;
      let oppTracked = 0;
      for (const ref of p.oppDriveIds) {
        const res = driveResultMap.get(`${ref.gameId}:${ref.nextDrive}`);
        if (res) {
          oppTracked++;
          if (res === "Touchdown") oppTds++;
        }
      }
      const avgKick = p.kickYardsSum / p.punts;
      const avgOppStart = p.oppStartCount > 0 ? p.oppStartSum / p.oppStartCount : 25;
      const epaPerPunt = p.puntEpaTotal / p.punts;
      const tier =
        epaPerPunt >= 0.12
          ? "Elite Weapon"
          : epaPerPunt >= 0.02
            ? "Above Average"
            : epaPerPunt >= -0.08
              ? "Steady"
              : "Liability";

      punterRows.push({
        playerId: p.playerId,
        player: p.player,
        team: p.team,
        games: p.games.size,
        punts: p.punts,
        avgKickYards: round(avgKick, 1),
        avgNetFieldPos: round(100 - avgOppStart, 1),
        inside20: p.inside20,
        inside20Pct: round((p.inside20 / p.punts) * 100, 1),
        touchbacks: p.touchbacks,
        touchbackPct: round((p.touchbacks / p.punts) * 100, 1),
        puntEpaTotal: round(p.puntEpaTotal, 2),
        puntEpaPerPunt: round(epaPerPunt, 3),
        avgOppStartYardline: round(avgOppStart, 1),
        oppTdRateAfterPunt: oppTracked > 0 ? round((oppTds / oppTracked) * 100, 1) : 0,
        tier,
      });
    }
    punterRows.sort((a, b) => b.puntEpaTotal - a.puntEpaTotal);

    const avgPassEpa =
      qbRows.length > 0
        ? round(qbRows.reduce((s, r) => s + r.qbEpaPerDropback, 0) / qbRows.length, 3)
        : 0;
    const totalPunts = punterRows.reduce((s, r) => s + r.punts, 0);
    const avgOppStartAll =
      punterRows.length > 0
        ? round(punterRows.reduce((s, r) => s + r.avgOppStartYardline, 0) / punterRows.length, 1)
        : 0;

    const bundle: NflPbpBundle = {
      season,
      resolvedAutomatically: requested === "auto",
      gamesAnalyzed: gameMeta.size,
      maxWeek,
      updatedAt: new Date().toISOString(),
      qbBetrayal: {
        summary: {
          totalQbs: qbRows.length,
          mostBetrayed: qbRows[0] ? { player: qbRows[0].player, team: qbRows[0].team, betrayalIndex: qbRows[0].betrayalIndex } : null,
          mostSupported: qbRows.length > 0 ? { player: qbRows[qbRows.length - 1].player, team: qbRows[qbRows.length - 1].team, betrayalIndex: qbRows[qbRows.length - 1].betrayalIndex } : null,
          avgPassEpaPerPlay: avgPassEpa,
        },
        rows: qbRows,
      },
      punterEpa: {
        summary: {
          totalPunters: punterRows.length,
          totalPunts,
          topEpaPunter: punterRows[0] ? { player: punterRows[0].player, team: punterRows[0].team, totalEpa: punterRows[0].puntEpaTotal } : null,
          avgOppStartYardline: avgOppStartAll,
        },
        rows: punterRows,
      },
    };

    return setCached(ck, bundle);
  }

  throw new Error("Unable to load nflverse play-by-play data for requested season");
}

// ============================================================================
// 3. MLB — HITTER SWING PROFILES (Baseball Savant Bat Tracking)
// ============================================================================

async function fetchMlbSwingProfiles(requested: number | "auto") {
  const cy = currentYearET();
  const candidates = requested === "auto" ? [cy, cy - 1] : [requested];

  for (const season of candidates) {
    const ck = `mlb-swing-profiles:${season}`;
    const cached = getCached<any>(ck);
    if (cached) return cached;

    const url = `https://baseballsavant.mlb.com/leaderboard/bat-tracking?type=batter&year=${season}&min=100&csv=true`;
    const resp = await fetch(url, { headers: { "User-Agent": UA } });
    if (!resp.ok) continue;
    const text = await resp.text();
    const records = parseCsvRecords(text);
    if (records.length < 10) continue;

    const rows = records
      .map(r => {
        const batSpeed = num(r["avg_bat_speed"]);
        const swingLen = num(r["swing_length"]);
        const fastSwing = num(r["hard_swing_rate"]);
        const sqUp = num(r["squared_up_per_swing"]);
        const blast = num(r["blast_per_swing"]);
        const whiff = num(r["whiff_per_swing"]);
        const runVal = num(r["batter_run_value"]);
        const swords = num(r["swords"]) ?? 0;
        const swings = num(r["swings_competitive"]) ?? 0;
        if (batSpeed == null || swingLen == null) return null;

        // Classify swing archetype based on bat speed & swing length
        const archetype =
          batSpeed >= 73.5 && swingLen <= 7.2
            ? "Compact Whip"
            : batSpeed >= 73.5
              ? "Power Lever"
              : swingLen <= 7.0
                ? "Contact Precision"
                : "Balanced Path";

        return {
          playerId: r["id"] ?? "",
          name: r["name"] ?? "Unknown",
          swings,
          batSpeed: round(batSpeed, 1),
          swingLength: round(swingLen, 2),
          fastSwingRate: fastSwing != null ? round(fastSwing * 100, 1) : 0,
          squaredUpPct: sqUp != null ? round(sqUp * 100, 1) : 0,
          blastPct: blast != null ? round(blast * 100, 1) : 0,
          whiffPct: whiff != null ? round(whiff * 100, 1) : 0,
          swords,
          runValue: runVal != null ? round(runVal, 1) : 0,
          archetype,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    rows.sort((a, b) => b.batSpeed - a.batSpeed);

    const avgBatSpeed = round(rows.reduce((s, r) => s + r.batSpeed, 0) / rows.length, 1);
    const avgSwingLength = round(rows.reduce((s, r) => s + r.swingLength, 0) / rows.length, 2);
    const topBlast = [...rows].sort((a, b) => b.blastPct - a.blastPct)[0] ?? null;
    const mostCompact = [...rows].sort((a, b) => a.swingLength - b.swingLength)[0] ?? null;

    return setCached(ck, {
      season,
      resolvedAutomatically: requested === "auto",
      updatedAt: new Date().toISOString(),
      summary: {
        totalHitters: rows.length,
        avgBatSpeed,
        avgSwingLength,
        fastestSwing: rows[0] ? { name: rows[0].name, batSpeed: rows[0].batSpeed } : null,
        topBlast: topBlast ? { name: topBlast.name, blastPct: topBlast.blastPct } : null,
        mostCompact: mostCompact ? { name: mostCompact.name, swingLength: mostCompact.swingLength } : null,
      },
      rows,
    });
  }

  throw new Error("Unable to load Baseball Savant bat-tracking data");
}

// ============================================================================
// 4. MLB — PITCHER MOVEMENT FINGERPRINTS (Baseball Savant Pitch Movement)
// ============================================================================

async function fetchMlbPitchMovement(requested: number | "auto") {
  const cy = currentYearET();
  const candidates = requested === "auto" ? [cy, cy - 1] : [requested];

  for (const season of candidates) {
    const ck = `mlb-pitch-movement:${season}`;
    const cached = getCached<any>(ck);
    if (cached) return cached;

    const url = `https://baseballsavant.mlb.com/leaderboard/pitch-movement?year=${season}&team=&min=q&pitch_type=ALL&hand=&x=diff_x_hidden&z=diff_z_hidden&csv=true`;
    const resp = await fetch(url, { headers: { "User-Agent": UA } });
    if (!resp.ok) continue;
    const text = await resp.text();
    const records = parseCsvRecords(text);
    if (records.length < 20) continue;

    interface PitchItem {
      pitchType: string;
      pitchName: string;
      avgSpeed: number;
      pitchesThrown: number;
      usagePct: number;
      ivb: number; // pitcher_break_z_induced (inches)
      horizBreak: number; // pitcher_break_x (inches)
      diffZ: number;
      diffX: number;
      pctRankZ: number;
      pctRankX: number;
      totalBreak: number;
    }

    const pitcherMap = new Map<string, {
      pitcherId: string;
      name: string;
      team: string;
      hand: string;
      totalPitches: number;
      pitches: PitchItem[];
    }>();

    const allPitches: Array<PitchItem & { pitcherId: string; name: string; team: string; hand: string }> = [];

    for (const r of records) {
      const pitcherId = r["pitcher_id"] ?? "";
      const rawName = r["last_name, first_name"] ?? "";
      const parts = rawName.split(",").map(s => s.trim());
      const name = parts.length === 2 ? `${parts[1]} ${parts[0]}` : rawName;
      const team = r["team_name_abbrev"] || r["team_name"] || "";
      const hand = r["pitch_hand"] || "R";
      const avgSpeed = num(r["avg_speed"]);
      const ivb = num(r["pitcher_break_z_induced"]);
      const horizBreak = num(r["pitcher_break_x"]);
      const pitchesThrown = num(r["pitches_thrown"]) ?? 0;
      const usagePct = num(r["pitch_per"]);
      const diffZ = num(r["diff_z"]) ?? 0;
      const diffX = num(r["diff_x"]) ?? 0;
      const pctRankZ = num(r["percent_rank_diff_z"]) ?? 50;
      const pctRankX = num(r["percent_rank_diff_x"]) ?? 50;
      const pitchType = r["pitch_type"] ?? "";
      const pitchName = r["pitch_type_name"] ?? pitchType;

      if (!pitcherId || avgSpeed == null || ivb == null || horizBreak == null) continue;

      const totalBreak = round(Math.sqrt(ivb * ivb + horizBreak * horizBreak), 1);
      const item: PitchItem = {
        pitchType,
        pitchName,
        avgSpeed: round(avgSpeed, 1),
        pitchesThrown,
        usagePct: usagePct != null ? round(usagePct * 100, 1) : 0,
        ivb: round(ivb, 1),
        horizBreak: round(horizBreak, 1),
        diffZ: round(diffZ, 1),
        diffX: round(diffX, 1),
        pctRankZ: round(pctRankZ * 100, 0),
        pctRankX: round(pctRankX * 100, 0),
        totalBreak,
      };

      allPitches.push({ ...item, pitcherId, name, team, hand });

      let pm = pitcherMap.get(pitcherId);
      if (!pm) {
        pm = { pitcherId, name, team, hand, totalPitches: 0, pitches: [] };
        pitcherMap.set(pitcherId, pm);
      }
      pm.totalPitches += pitchesThrown;
      pm.pitches.push(item);
    }

    const pitchers = Array.from(pitcherMap.values())
      .map(p => {
        p.pitches.sort((a, b) => b.usagePct - a.usagePct);
        const maxBreak = Math.max(...p.pitches.map(x => x.totalBreak));
        const maxVelo = Math.max(...p.pitches.map(x => x.avgSpeed));
        const ivbSpread = round(
          Math.max(...p.pitches.map(x => x.ivb)) - Math.min(...p.pitches.map(x => x.ivb)),
          1,
        );
        const hbSpread = round(
          Math.max(...p.pitches.map(x => x.horizBreak)) - Math.min(...p.pitches.map(x => x.horizBreak)),
          1,
        );
        return {
          ...p,
          pitchCount: p.pitches.length,
          maxBreak,
          maxVelo,
          ivbSpread,
          hbSpread,
          arsenalScore: round(ivbSpread + hbSpread, 1),
        };
      })
      .sort((a, b) => b.totalPitches - a.totalPitches);

    const topMovementPitches = [...allPitches]
      .sort((a, b) => Math.abs(b.diffX) + Math.abs(b.diffZ) - (Math.abs(a.diffX) + Math.abs(a.diffZ)))
      .slice(0, 40);

    return setCached(ck, {
      season,
      resolvedAutomatically: requested === "auto",
      updatedAt: new Date().toISOString(),
      summary: {
        totalPitchers: pitchers.length,
        totalPitchOfferings: allPitches.length,
        widestArsenal: [...pitchers].sort((a, b) => b.arsenalScore - a.arsenalScore)[0]
          ? {
              name: [...pitchers].sort((a, b) => b.arsenalScore - a.arsenalScore)[0].name,
              team: [...pitchers].sort((a, b) => b.arsenalScore - a.arsenalScore)[0].team,
              arsenalScore: [...pitchers].sort((a, b) => b.arsenalScore - a.arsenalScore)[0].arsenalScore,
            }
          : null,
        hardestPitch: [...allPitches].sort((a, b) => b.avgSpeed - a.avgSpeed)[0]
          ? {
              name: [...allPitches].sort((a, b) => b.avgSpeed - a.avgSpeed)[0].name,
              pitchName: [...allPitches].sort((a, b) => b.avgSpeed - a.avgSpeed)[0].pitchName,
              avgSpeed: [...allPitches].sort((a, b) => b.avgSpeed - a.avgSpeed)[0].avgSpeed,
            }
          : null,
      },
      pitchers: pitchers.slice(0, 200),
      topMovementPitches,
    });
  }

  throw new Error("Unable to load Baseball Savant pitch-movement data");
}

// ============================================================================
// 5. MLB — OCTOBER SHIFTS (Regular Season vs. Postseason Deltas)
// ============================================================================

async function fetchMlbOctoberShifts(requested: number | "auto") {
  const cy = currentYearET();
  const candidates = requested === "auto" ? [cy, cy - 1] : [requested];

  for (const season of candidates) {
    const ck = `mlb-october-shifts:${season}`;
    const cached = getCached<any>(ck);
    if (cached) return cached;

    const [regHitRes, postHitRes, regPitRes, postPitRes] = await Promise.all([
      fetch(`https://statsapi.mlb.com/api/v1/stats?stats=season&group=hitting&season=${season}&gameType=R&sportId=1&playerPool=ALL&limit=600`, { headers: { "User-Agent": UA } }).then(r => r.ok ? r.json() : null),
      fetch(`https://statsapi.mlb.com/api/v1/stats?stats=season&group=hitting&season=${season}&gameType=P&sportId=1&playerPool=ALL&limit=400`, { headers: { "User-Agent": UA } }).then(r => r.ok ? r.json() : null),
      fetch(`https://statsapi.mlb.com/api/v1/stats?stats=season&group=pitching&season=${season}&gameType=R&sportId=1&playerPool=ALL&limit=600`, { headers: { "User-Agent": UA } }).then(r => r.ok ? r.json() : null),
      fetch(`https://statsapi.mlb.com/api/v1/stats?stats=season&group=pitching&season=${season}&gameType=P&sportId=1&playerPool=ALL&limit=400`, { headers: { "User-Agent": UA } }).then(r => r.ok ? r.json() : null),
    ]);

    const postHitSplits: any[] = postHitRes?.stats?.[0]?.splits ?? [];
    const regHitSplits: any[] = regHitRes?.stats?.[0]?.splits ?? [];
    const postPitSplits: any[] = postPitRes?.stats?.[0]?.splits ?? [];
    const regPitSplits: any[] = regPitRes?.stats?.[0]?.splits ?? [];

    if (postHitSplits.length === 0 && postPitSplits.length === 0) continue;

    const regHitById = new Map<number, any>();
    for (const sp of regHitSplits) {
      if (sp.player?.id) regHitById.set(sp.player.id, sp);
    }

    const hitters = postHitSplits
      .filter(sp => (sp.stat?.plateAppearances ?? 0) >= 12 && regHitById.has(sp.player?.id))
      .map(sp => {
        const reg = regHitById.get(sp.player.id);
        const rOps = parseFloat(reg.stat?.ops ?? "0") || 0;
        const pOps = parseFloat(sp.stat?.ops ?? "0") || 0;
        const rAvg = parseFloat(reg.stat?.avg ?? "0") || 0;
        const pAvg = parseFloat(sp.stat?.avg ?? "0") || 0;
        const rPa = reg.stat?.plateAppearances ?? 1;
        const pPa = sp.stat?.plateAppearances ?? 1;
        const rKPct = round(((reg.stat?.strikeOuts ?? 0) / Math.max(1, rPa)) * 100, 1);
        const pKPct = round(((sp.stat?.strikeOuts ?? 0) / Math.max(1, pPa)) * 100, 1);
        return {
          playerId: sp.player.id,
          name: sp.player.fullName,
          team: sp.team?.name ?? reg.team?.name ?? "",
          postPa: pPa,
          postHr: sp.stat?.homeRuns ?? 0,
          regAvg: round(rAvg, 3),
          postAvg: round(pAvg, 3),
          regOps: round(rOps, 3),
          postOps: round(pOps, 3),
          opsDelta: round(pOps - rOps, 3),
          regKPct: rKPct,
          postKPct: pKPct,
          kPctDelta: round(pKPct - rKPct, 1),
        };
      })
      .sort((a, b) => b.opsDelta - a.opsDelta);

    const regPitById = new Map<number, any>();
    for (const sp of regPitSplits) {
      if (sp.player?.id) regPitById.set(sp.player.id, sp);
    }

    const pitchers = postPitSplits
      .filter(sp => (parseFloat(sp.stat?.inningsPitched ?? "0") || 0) >= 4 && regPitById.has(sp.player?.id))
      .map(sp => {
        const reg = regPitById.get(sp.player.id);
        const rEra = parseFloat(reg.stat?.era ?? "0") || 0;
        const pEra = parseFloat(sp.stat?.era ?? "0") || 0;
        const rWhip = parseFloat(reg.stat?.whip ?? "0") || 0;
        const pWhip = parseFloat(sp.stat?.whip ?? "0") || 0;
        const rK9 = parseFloat(reg.stat?.strikeoutsPer9Inn ?? "0") || 0;
        const pK9 = parseFloat(sp.stat?.strikeoutsPer9Inn ?? "0") || 0;
        return {
          playerId: sp.player.id,
          name: sp.player.fullName,
          team: sp.team?.name ?? reg.team?.name ?? "",
          postIp: sp.stat?.inningsPitched ?? "0.0",
          regEra: round(rEra, 2),
          postEra: round(pEra, 2),
          eraDelta: round(pEra - rEra, 2), // negative = better in October
          regWhip: round(rWhip, 2),
          postWhip: round(pWhip, 2),
          regK9: round(rK9, 1),
          postK9: round(pK9, 1),
          k9Delta: round(pK9 - rK9, 1),
        };
      })
      .sort((a, b) => a.eraDelta - b.eraDelta);

    const avgRegOps = hitters.length > 0 ? round(hitters.reduce((s, h) => s + h.regOps, 0) / hitters.length, 3) : 0;
    const avgPostOps = hitters.length > 0 ? round(hitters.reduce((s, h) => s + h.postOps, 0) / hitters.length, 3) : 0;
    const avgRegEra = pitchers.length > 0 ? round(pitchers.reduce((s, p) => s + p.regEra, 0) / pitchers.length, 2) : 0;
    const avgPostEra = pitchers.length > 0 ? round(pitchers.reduce((s, p) => s + p.postEra, 0) / pitchers.length, 2) : 0;

    return setCached(ck, {
      season,
      resolvedAutomatically: requested === "auto",
      updatedAt: new Date().toISOString(),
      summary: {
        qualifiedHitters: hitters.length,
        qualifiedPitchers: pitchers.length,
        avgRegOps,
        avgPostOps,
        leagueOpsShift: round(avgPostOps - avgRegOps, 3),
        avgRegEra,
        avgPostEra,
        leagueEraShift: round(avgPostEra - avgRegEra, 2),
        biggestRiser: hitters[0] ? { name: hitters[0].name, opsDelta: hitters[0].opsDelta, postOps: hitters[0].postOps } : null,
        biggestFaller: hitters.length > 0 ? { name: hitters[hitters.length - 1].name, opsDelta: hitters[hitters.length - 1].opsDelta, postOps: hitters[hitters.length - 1].postOps } : null,
      },
      hitters,
      pitchers,
    });
  }

  throw new Error("Unable to load MLB regular vs. postseason stats");
}

// ============================================================================
// 6. MLB — POSTSEASON BONUS POOL & ROSTER PAY LEVERAGE
// ============================================================================

// Official MLB CBA Postseason Players' Pool allocation shares:
// WS Winner: 36%, WS Loser: 24%, LCS Losers (2): 12% each (24%),
// LDS Losers (4): 3.25% each (13%), Wild Card Losers (4): 0.75% each (3%) = 100%
const MLB_CBA_POOL_SHARES = [
  { round: "World Series Champion", pct: 36.0, teams: 1, perTeamPct: 36.0, estFullSharesPerTeam: 79 },
  { round: "World Series Runner-Up", pct: 24.0, teams: 1, perTeamPct: 24.0, estFullSharesPerTeam: 75 },
  { round: "LCS Losers (2 teams)", pct: 24.0, teams: 2, perTeamPct: 12.0, estFullSharesPerTeam: 72 },
  { round: "LDS Losers (4 teams)", pct: 13.0, teams: 4, perTeamPct: 3.25, estFullSharesPerTeam: 69 },
  { round: "Wild Card Losers (4 teams)", pct: 3.0, teams: 4, perTeamPct: 0.75, estFullSharesPerTeam: 66 },
];

// Historical MLB total players' pool figures (public MLB press releases)
const HISTORICAL_POOL_TOTALS: Record<number, number> = {
  2022: 107504995,
  2023: 107800000,
  2024: 129100000,
  2025: 131500000,
  2026: 134000000,
};

async function fetchMlbPostseasonPool(requested: number | "auto") {
  const cy = currentYearET();
  const candidates = requested === "auto" ? [cy, cy - 1] : [requested];

  for (const season of candidates) {
    const ck = `mlb-postseason-pool:${season}`;
    const cached = getCached<any>(ck);
    if (cached) return cached;

    const url = `https://statsapi.mlb.com/api/v1/schedule/postseason/series?season=${season}&sportId=1`;
    const resp = await fetch(url, { headers: { "User-Agent": UA } });
    if (!resp.ok) continue;
    const json: any = await resp.json();
    const seriesList: any[] = json?.series ?? [];
    if (seriesList.length === 0) continue;

    // Extract actual playoff teams and their deepest round reached
    const teamFinish = new Map<number, { id: number; name: string; round: string; rank: number; wins: number; losses: number }>();

    const rankForSeriesId = (sid: string): { winRound: string; loseRound: string; rank: number } => {
      if (sid.startsWith("W")) return { winRound: "World Series Champion", loseRound: "World Series Runner-Up", rank: 5 };
      if (sid.startsWith("L")) return { winRound: "World Series", loseRound: "LCS Loser", rank: 4 };
      if (sid.startsWith("D")) return { winRound: "LCS", loseRound: "LDS Loser", rank: 3 };
      return { winRound: "LDS", loseRound: "Wild Card Loser", rank: 2 };
    };

    for (const s of seriesList) {
      const sid: string = s.series?.id ?? "";
      const games: any[] = s.games ?? [];
      if (games.length === 0) continue;

      const winCounts = new Map<number, { name: string; w: number; l: number }>();
      for (const g of games) {
        const away = g.teams?.away;
        const home = g.teams?.home;
        if (!away?.team?.id || !home?.team?.id) continue;
        if (!winCounts.has(away.team.id)) winCounts.set(away.team.id, { name: away.team.name, w: 0, l: 0 });
        if (!winCounts.has(home.team.id)) winCounts.set(home.team.id, { name: home.team.name, w: 0, l: 0 });
        if (away.isWinner) {
          winCounts.get(away.team.id)!.w++;
          winCounts.get(home.team.id)!.l++;
        } else if (home.isWinner) {
          winCounts.get(home.team.id)!.w++;
          winCounts.get(away.team.id)!.l++;
        }
      }

      const entries = Array.from(winCounts.entries());
      if (entries.length !== 2) continue;
      entries.sort((a, b) => b[1].w - a[1].w);
      const [winnerId, winnerData] = entries[0];
      const [loserId, loserData] = entries[1];
      const meta = rankForSeriesId(sid);

      // Update winner if WS champion, or update highest reached
      const prevW = teamFinish.get(winnerId);
      if (!prevW || meta.rank + 0.5 > prevW.rank) {
        teamFinish.set(winnerId, {
          id: winnerId,
          name: winnerData.name,
          round: sid.startsWith("W") ? "World Series Champion" : meta.winRound,
          rank: sid.startsWith("W") ? 6 : meta.rank + 0.5,
          wins: (prevW?.wins ?? 0) + winnerData.w,
          losses: (prevW?.losses ?? 0) + winnerData.l,
        });
      }
      const prevL = teamFinish.get(loserId);
      if (!prevL || meta.rank > prevL.rank) {
        teamFinish.set(loserId, {
          id: loserId,
          name: loserData.name,
          round: meta.loseRound,
          rank: meta.rank,
          wins: (prevL?.wins ?? 0) + loserData.w,
          losses: (prevL?.losses ?? 0) + loserData.l,
        });
      }
    }

    const totalPool = HISTORICAL_POOL_TOTALS[season] ?? 134000000;
    const mlbMinSalary = season >= 2026 ? 780000 : season >= 2025 ? 760000 : 740000;

    const poolForRound = (roundLabel: string): { teamPct: number; estShares: number } => {
      if (roundLabel === "World Series Champion") return { teamPct: 36.0, estShares: 79 };
      if (roundLabel === "World Series Runner-Up") return { teamPct: 24.0, estShares: 75 };
      if (roundLabel === "LCS Loser") return { teamPct: 12.0, estShares: 72 };
      if (roundLabel === "LDS Loser") return { teamPct: 3.25, estShares: 69 };
      return { teamPct: 0.75, estShares: 66 };
    };

    const teams = Array.from(teamFinish.values())
      .sort((a, b) => b.rank - a.rank)
      .map(t => {
        const { teamPct, estShares } = poolForRound(t.round);
        const teamPool = Math.round((totalPool * teamPct) / 100);
        const fullShare = Math.round(teamPool / estShares);
        const minSalaryBoostPct = round((fullShare / mlbMinSalary) * 100, 1);
        return {
          ...t,
          poolPct: teamPct,
          teamPool,
          estFullShares: estShares,
          estFullSharePayout: fullShare,
          minSalaryBoostPct,
        };
      });

    const wsChamp = teams.find(t => t.round === "World Series Champion") ?? teams[0] ?? null;

    return setCached(ck, {
      season,
      resolvedAutomatically: requested === "auto",
      updatedAt: new Date().toISOString(),
      totalPool,
      mlbMinSalary,
      cbaTiers: MLB_CBA_POOL_SHARES.map(tier => {
        const teamPool = Math.round((totalPool * tier.perTeamPct) / 100);
        const fullShare = Math.round(teamPool / tier.estFullSharesPerTeam);
        return {
          ...tier,
          teamPool,
          fullShare,
          minSalaryBoostPct: round((fullShare / mlbMinSalary) * 100, 1),
        };
      }),
      summary: {
        champion: wsChamp?.name ?? "TBD",
        championFullShare: wsChamp?.estFullSharePayout ?? Math.round((totalPool * 0.36) / 79),
        minSalaryBoostPct: wsChamp?.minSalaryBoostPct ?? round(((totalPool * 0.36) / 79 / mlbMinSalary) * 100, 1),
        playoffTeams: teams.length,
      },
      teams,
    });
  }

  throw new Error("Unable to load MLB postseason series data");
}

// ============================================================================
// ROUTE REGISTRATION
// ============================================================================

export function registerDataBreakdownHubRoutes(app: Express): void {
  app.get("/api/data-breakdown/nfl-qb-betrayal", async (req, res) => {
    try {
      const season = parseRequestedSeason(req.query.season);
      const bundle = await fetchNflPbpBundle(season);
      res.json({
        season: bundle.season,
        resolvedAutomatically: bundle.resolvedAutomatically,
        gamesAnalyzed: bundle.gamesAnalyzed,
        maxWeek: bundle.maxWeek,
        updatedAt: bundle.updatedAt,
        ...bundle.qbBetrayal,
      });
    } catch (err: any) {
      console.error("[DataBreakdown] nfl-qb-betrayal error:", err);
      res.status(500).json({ error: err?.message ?? "Failed to load NFL QB Betrayal Index" });
    }
  });

  app.get("/api/data-breakdown/nfl-punter-epa", async (req, res) => {
    try {
      const season = parseRequestedSeason(req.query.season);
      const bundle = await fetchNflPbpBundle(season);
      res.json({
        season: bundle.season,
        resolvedAutomatically: bundle.resolvedAutomatically,
        gamesAnalyzed: bundle.gamesAnalyzed,
        maxWeek: bundle.maxWeek,
        updatedAt: bundle.updatedAt,
        ...bundle.punterEpa,
      });
    } catch (err: any) {
      console.error("[DataBreakdown] nfl-punter-epa error:", err);
      res.status(500).json({ error: err?.message ?? "Failed to load NFL Punter EPA data" });
    }
  });

  app.get("/api/data-breakdown/mlb-swing-profiles", async (req, res) => {
    try {
      const season = parseRequestedSeason(req.query.season);
      const data = await fetchMlbSwingProfiles(season);
      res.json(data);
    } catch (err: any) {
      console.error("[DataBreakdown] mlb-swing-profiles error:", err);
      res.status(500).json({ error: err?.message ?? "Failed to load MLB Swing Profiles" });
    }
  });

  app.get("/api/data-breakdown/mlb-pitch-movement", async (req, res) => {
    try {
      const season = parseRequestedSeason(req.query.season);
      const data = await fetchMlbPitchMovement(season);
      res.json(data);
    } catch (err: any) {
      console.error("[DataBreakdown] mlb-pitch-movement error:", err);
      res.status(500).json({ error: err?.message ?? "Failed to load MLB Pitch Movement Fingerprints" });
    }
  });

  app.get("/api/data-breakdown/mlb-october-shifts", async (req, res) => {
    try {
      const season = parseRequestedSeason(req.query.season);
      const data = await fetchMlbOctoberShifts(season);
      res.json(data);
    } catch (err: any) {
      console.error("[DataBreakdown] mlb-october-shifts error:", err);
      res.status(500).json({ error: err?.message ?? "Failed to load MLB October Shifts" });
    }
  });

  app.get("/api/data-breakdown/mlb-postseason-pool", async (req, res) => {
    try {
      const season = parseRequestedSeason(req.query.season);
      const data = await fetchMlbPostseasonPool(season);
      res.json(data);
    } catch (err: any) {
      console.error("[DataBreakdown] mlb-postseason-pool error:", err);
      res.status(500).json({ error: err?.message ?? "Failed to load MLB Postseason Pool" });
    }
  });
}
