import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useFadePublicData, matchVerifiedStrategies } from "@/components/PublicFadeTracker";

/**
 * Best Bets — one ranked list of today's bets to take, pulled from every
 * signal source in the app. Ranking is "proven record first":
 *   Verified  → backtested strategy with an out-of-sample record
 *   Strong    → 2+ signals agree, or a high-grade model pick
 *   Lean      → single signal
 *   Unverified→ model edge too large to trust (e.g. 98% vs 50%) — shown last
 * All sources refresh on their own intervals, so the board stays live.
 */

export type BetTier = "Verified" | "Strong" | "Lean" | "Unverified";
export const TIER_ORDER: Record<BetTier, number> = { Verified: 0, Strong: 1, Lean: 2, Unverified: 3 };

export interface BestBet {
  id: string;
  tier: BetTier;
  sport: string;
  source: "Verified Strategy" | "Favorite" | "Sharp Money" | "NFL Pick of the Week" | "NFL Prop" | "Beat the Streak" | "Top Play" | "Daily Minimum";
  pick: string;
  odds?: string;
  matchup?: string;
  gameTime?: string | null;
  edge?: { model?: number | null; book?: number | null; pct?: number | null; label?: string };
  record?: string;
  reasons: string[];
  /** Plain-English instruction: what to bet, at what price, and when it wins. */
  howTo?: string;
  link: string;
  score: number; // secondary sort within tier (higher = better)
  rawTier?: BetTier; // tier before auto-demotion (what the track record measures)
  grade?: Record<string, any>; // how the server grades this card after the game
}

/** Edges above this are almost always a calibration problem, not a real bet. */
export const MAX_CREDIBLE_EDGE = 10;
/** Max props promoted to Strong so one source can't flood the board. */
const MAX_STRONG_PROPS = 5;

const fmtOdds = (n: number | null | undefined) => (n == null ? undefined : n > 0 ? `+${n}` : `${n}`);
const fmtLine = (n: number | null | undefined) => (n == null ? "" : n === 0 ? "PK" : n > 0 ? `+${n}` : `${n}`);
const short = (t: string) => t.split(" ").pop() || t;

/**
 * Turn a strategy label like "Commanders ML (95% tix)" into the actual bet to place,
 * e.g. { pick: "Washington Commanders ML", odds: "-210", note: "95% tix" }.
 */
export function cleanTeamBet(g: any, label: string): { pick: string; odds?: string; note?: string } {
  const note = (label.match(/\(([^)]*)\)/)?.[1] ?? "").trim() || undefined;
  const base = label.replace(/\s*\([^)]*\)/g, "").trim();
  const away = String(g.awayTeam ?? ""), home = String(g.homeTeam ?? "");
  const total = g.total?.current;
  if (/^over\b/i.test(base)) return { pick: `Over ${total ?? ""}`.trim(), note };
  if (/^under\b/i.test(base)) return { pick: `Under ${total ?? ""}`.trim(), note };
  const isAway = away && base.startsWith(short(away)) ? true : home && base.startsWith(short(home)) ? false : null;
  if (isAway == null) return { pick: base, note };
  const team = isAway ? away : home;
  if (/\bML\b/.test(base)) return { pick: `${team} ML`, odds: fmtOdds(isAway ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent), note };
  // Spread / puck line — line API reports the away side's spread
  const cur = g.spread?.current;
  if (typeof cur === "number") return { pick: `${team} ${fmtLine(isAway ? cur : -cur)}`, note };
  return { pick: base, note };
}


/** "−210" → "risk $210 to win $100"; "+114" → "risk $100 to win $114". */
function payoutText(odds: number | null | undefined): string {
  if (typeof odds !== "number" || odds === 0) return "";
  return odds < 0 ? `risk $${Math.abs(odds)} to win $100` : `risk $100 to win $${odds}`;
}

/** Plain-English "how to bet" line for a team card. */
export function betInstruction(g: any, market: "ml" | "spread" | "total", side: string): string {
  const team = side === "away" ? g.awayTeam : side === "home" ? g.homeTeam : "";
  const sp = String(g.sport ?? "").toLowerCase();
  const unit = sp === "nhl" ? "goals" : sp === "mlb" ? "runs" : "points";
  if (market === "total") {
    const t = g.total?.current;
    const dir = side === "over" ? "Over" : "Under";
    const win = typeof t === "number" ? (side === "over" ? `the teams combine for more than ${t} ${unit}` : `the teams combine for fewer than ${t} ${unit}`) : "";
    return `Bet the ${dir}${typeof t === "number" ? ` ${t}` : ""} on the game total.${win ? ` Wins if ${win}.` : ""}`;
  }
  if (market === "spread") {
    const cur = g.spread?.current;
    const line = typeof cur === "number" ? (side === "away" ? cur : -cur) : null;
    const lineTxt = sp === "nhl" ? "puck line" : sp === "mlb" ? "run line" : "spread";
    if (line != null && line > 0) {
      const lose = Number.isInteger(line) ? `${line - 1}` : `${Math.floor(line)}`;
      return `Bet ${team} +${line} on the ${lineTxt}. Wins if they win the game or lose by ${lose === "1" ? "1" : `${lose} or fewer`} ${lose === "1" ? unit.replace(/s$/, "") : unit}.`;
    }
    return `Bet ${team} ${line ?? ""} on the ${lineTxt}.`;
  }
  const ml = side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent;
  const pay = payoutText(ml);
  const heavy = typeof ml === "number" && ml <= -400 ? " Heavy price, so it works best as a parlay leg or a small stake." : "";
  return `Bet ${team} to win the game (moneyline)${typeof ml === "number" ? ` at ${fmtOdds(ml)}` : ""}${pay ? `: ${pay}` : ""}.${heavy}`;
}

/** Plain-English reason for a Verified Strategy hit, using the game's betting splits. */
function strategyReason(id: string, g: any, side: string, fromSpread: boolean): string {
  const team = side === "away" ? g.awayTeam : side === "home" ? g.homeTeam : "";
  const other = side === "away" ? g.homeTeam : g.awayTeam;
  const mlTix = side === "away" ? g.moneyline?.awayPublic : g.moneyline?.homePublic;
  const mlMoney = side === "away" ? g.moneyline?.awayMoney : g.moneyline?.homeMoney;
  const spTix = side === "away" ? g.spread?.awayPublic : g.spread?.homePublic;
  const spOtherTix = side === "away" ? g.spread?.homePublic : g.spread?.awayPublic;
  switch (id) {
    case "nfl-ml-fav80":
      return `${mlTix ?? "80+"}% of moneyline bets are on ${team}, a moderate favorite. NFL favorites at −105 to −220 with this much public support have won at a high rate.`;
    case "nfl-ml-sharp15":
    case "nba-ml-sharp15":
      return `Sharp money: ${team} has ${mlMoney ?? "?"}% of the moneyline dollars from only ${mlTix ?? "?"}% of the bets, so bigger bettors are on them.`;
    case "nba-sp-fade-dog70":
      return `${spOtherTix ?? "65+"}% of spread bets are on the underdog ${other}. Betting against a heavily backed NBA underdog when the favorite is −200 or shorter has paid off.`;
    case "nhl-puck-follow75":
      return fromSpread
        ? `${spTix ?? "75+"}% of puck-line bets are on ${team} −1.5. Recommended as the moneyline instead, so they only need to win, not win by 2.`
        : `${spTix ?? "70+"}% of puck-line bets are on ${team} +1.5. Following the public on the NHL +1.5 side has hit at a high rate.`;
    case "all-tot-contrarian-sharp20": {
      const o = side === "over";
      const t = o ? g.total?.overPublic : g.total?.underPublic, m = o ? g.total?.overMoney : g.total?.underMoney;
      return `Sharp money on the ${o ? "Over" : "Under"}: only ${t ?? "?"}% of bets but ${m ?? "?"}% of the money.`;
    }
    case "nfl-tot-fade-under80":
      return `${g.total?.underPublic ?? "80+"}% of bets are on the Under. Going against the public to the Over has paid off in the NFL.`;
    default:
      return "";
  }
}

/** Only a sharp-money note for the SAME market as the pick: agrees → support, opposes → caution. */
function sharpNote(g: any, market: "ml" | "spread" | "total", side: string): string | null {
  const sh = g?.sharp;
  if (!sh) return null;
  const mk = market === "total" ? ["total"] : ["moneyline", "spread"];
  for (const k of mk) {
    const sig = sh[k];
    if (!sig?.side || !sig?.reason) continue;
    return sig.side === side ? `Sharp money agrees: ${sig.reason}.` : `Heads up, sharp money leans the other way: ${sig.reason}.`;
  }
  return null;
}


/** Daily-minimum fill candidates from a day's games, best first:
 *  NHL/MLB +1.5 underdog with ≥50% of tickets (dog ML +150 or shorter), then the heaviest ML favorite (−150 or shorter). */
export type MinCand = { g: any; market: "ml" | "spread"; side: "away" | "home"; rank: number; why: string };
export function dailyMinimumCands(games: any[]): MinCand[] {
  const dogs: MinCand[] = [], favs: MinCand[] = [];
  for (const g of games) {
    const sp = String(g.sport ?? "").toLowerCase();
    for (const side of ["away", "home"] as const) {
      const ml = side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent;
      const tix = side === "away" ? g.spread?.awayPublic : g.spread?.homePublic;
      if (typeof ml !== "number") continue;
      if ((sp === "nhl" || sp === "mlb") && isPlusSpread(g, side) && typeof tix === "number" && tix >= 50 && ml <= 150)
        dogs.push({ g, market: "spread", side, rank: tix, why: `${tix}% of tickets on the +1.5 underdog, ML ${fmtOdds(ml)}` });
      if (ml <= -150) favs.push({ g, market: "ml", side, rank: -ml, why: `Heaviest favorite on the board (${fmtOdds(ml)})` });
    }
  }
  dogs.sort((a, b) => b.rank - a.rank); favs.sort((a, b) => b.rank - a.rank);
  return [...dogs, ...favs];
}

/** True when the team is getting points (e.g. +3.5, puck line +1.5). Line API reports the away side's spread. */
function isPlusSpread(g: any, side: string): boolean {
  const cur = g?.spread?.current;
  if (typeof cur !== "number") return false;
  return (side === "away" ? cur : -cur) > 0;
}

/**
 * One-year backtest filters (Dec 2025–Dec 2026, 5,036 games): 451-240 (65%) → 294-113 (72%), +51u → +57u.
 * Returns false when a Verified Strategy hit should be skipped on Best Bets.
 */
export function passesBestBetFilter(stratId: string, g: any, side: string): boolean {
  const mlOdds = side === "away" ? g?.moneyline?.awayCurrent : side === "home" ? g?.moneyline?.homeCurrent : null;
  const sport = String(g?.sport ?? "").toLowerCase();
  switch (stratId) {
    case "nhl-puck-follow75": return isPlusSpread(g, side) || (typeof mlOdds === "number" && mlOdds <= -250); // +1.5 side, or −1.5 favorite at ML −250 or shorter (bet as ML)
    case "nba-ml-sharp15": return typeof mlOdds === "number" && mlOdds <= 120; // favorites + short dogs (≤ +120)
    case "nba-sp-fade-dog70": return typeof mlOdds === "number" && mlOdds <= -200; // favorite −200 or shorter
    case "nfl-ml-sharp15": return typeof mlOdds === "number" && mlOdds <= 150;     // no dogs above +150
    case "all-tot-contrarian-sharp20": return sport !== "nhl";           // no NHL totals
    default: return true;
  }
}

/**
 * Slightly wider Best Bets entry points (backtest: days with a game pick in the NBA/NHL
 * season 103 → 133 of 159, win rate 72.2% → 71.3%, +56.7u → +57.5u). Best Bets only; the
 * Verified Strategy badges elsewhere keep their original thresholds.
 *   • NHL puck line: +1.5 side at ≥70% of tickets (was ≥75%)
 *   • NHL ≥75% on the −1.5 favorite: bet the favorite ML when it is −250 or shorter
 *   • NBA fade public dog: ≥65% of tickets on the dog (was ≥70%)
 */
export function widenedHits(g: any, existing: Array<{ id: string }>): Array<{ id: string; label: string; detail: string }> {
  const out: Array<{ id: string; label: string; detail: string }> = [];
  const sport = String(g?.sport ?? "").toLowerCase();
  const awayShort = String(g?.awayTeam ?? "").split(" ").pop() || g?.awayTeam;
  const homeShort = String(g?.homeTeam ?? "").split(" ").pop() || g?.homeTeam;
  const at = g?.spread?.awayPublic, ht = g?.spread?.homePublic, cur = g?.spread?.current;
  const has = (id: string) => existing.some(h => h.id === id);
  if (sport === "nhl" && !has("nhl-puck-follow75") && typeof cur === "number") {
    if (typeof at === "number" && at >= 70 && cur > 0) out.push({ id: "nhl-puck-follow75", label: `${awayShort} Puck Line (${at}% tix)`, detail: "NHL Follow ≥70% public on +1.5" });
    else if (typeof ht === "number" && ht >= 70 && cur < 0) out.push({ id: "nhl-puck-follow75", label: `${homeShort} Puck Line (${ht}% tix)`, detail: "NHL Follow ≥70% public on +1.5" });
  }
  if (sport === "nba" && !has("nba-sp-fade-dog70") && typeof cur === "number") {
    if (typeof at === "number" && at >= 65 && cur > 0) out.push({ id: "nba-sp-fade-dog70", label: `${homeShort} ATS (fade ${at}% dog)`, detail: "NBA Fade ≥65% Public Dog" });
    else if (typeof ht === "number" && ht >= 65 && cur < 0) out.push({ id: "nba-sp-fade-dog70", label: `${awayShort} ATS (fade ${ht}% dog)`, detail: "NBA Fade ≥65% Public Dog" });
  }
  return out;
}

/** Moneyline version of a spread / puck-line pick on the same team. */
function spreadToMl(g: any, side: string): { pick: string; odds?: string; note?: string } {
  const team = side === "away" ? g.awayTeam : g.homeTeam;
  const odds = side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent;
  return { pick: `${team} ML`, odds: fmtOdds(typeof odds === "number" ? odds : null) };
}

function useJson<T = any>(key: unknown[], url: string, refetchMs: number, enabled = true) {
  return useQuery<T>({
    queryKey: key,
    queryFn: () => apiRequest("GET", url).then(r => r.json()),
    refetchInterval: refetchMs,
    staleTime: Math.min(refetchMs, 4 * 60 * 1000),
    enabled,
    retry: 1,
  });
}

export function useBestBets() {
  const fade = useFadePublicData("all");
  const lm = useJson<any>(["/api/line-movement", "today", ""], "/api/line-movement?day=today", 5 * 60 * 1000);
  const pow = useJson<any>(["/api/nfl/pick-of-week"], "/api/nfl/pick-of-week", 60 * 60 * 1000);
  const props = useJson<any>(["/api/nfl/props", "dashboard-highlights"], "/api/nfl/props", 15 * 60 * 1000);
  const bts = useJson<any>(["/api/bts-picks"], "/api/bts-picks", 10 * 60 * 1000);
  const btsStreak = useJson<any>(["/api/bts/ciq-streak"], "/api/bts/ciq-streak", 15 * 60 * 1000);
  const btsAnalytics = useJson<any>(["/api/bts-analytics"], "/api/bts-analytics", 30 * 60 * 1000);
  const track = useBestBetsTrackRecord();
  const propsGraded = useJson<any>(["/api/nfl/props/graded"], "/api/nfl/props/graded", 30 * 60 * 1000);

  const bets = useMemo<BestBet[]>(() => {
    // Highest-confidence picks only:
    //   • every Verified Strategy hit (team bets)
    //   • NFL: Pick of the Week + Runner-Up (top 2)
    //   • NFL props: top 1–2 credible edges
    //   • BTS: top 1–2 (2nd only if it is also a Lock)
    // Favorites and Top Plays no longer appear as bets.
    const out: BestBet[] = [];
    const strategies = fade.data?.verifiedStrategies?.strategies ?? [];
    const games: any[] = Array.isArray(lm.data) ? lm.data : (lm.data?.games ?? []);

    // 1. Verified Strategy alerts (Line Movement)
    for (const g of games) {
      if (g.finalScore) continue;
      const sport = String(g.sport ?? "").toUpperCase();
      const matchup = `${g.awayTeam} @ ${g.homeTeam}`;
      const awayShort = String(g.awayTeam).split(" ").pop() || g.awayTeam;
      const hits = matchVerifiedStrategies({
        sport: g.sport ?? "", awayTeam: g.awayTeam, homeTeam: g.homeTeam,
        spreadCurrent: g.spread?.current, spreadAwayTix: g.spread?.awayPublic, spreadHomeTix: g.spread?.homePublic,
        mlAwayOdds: g.moneyline?.awayCurrent, mlHomeOdds: g.moneyline?.homeCurrent,
        mlAwayTix: g.moneyline?.awayPublic, mlHomeTix: g.moneyline?.homePublic,
        mlAwayMoney: g.moneyline?.awayMoney, mlHomeMoney: g.moneyline?.homeMoney,
        overTix: g.total?.overPublic, underTix: g.total?.underPublic,
        overMoney: g.total?.overMoney, underMoney: g.total?.underMoney,
      }, strategies).concat([]);
      hits.push(...widenedHits(g, hits));
      for (const h of hits) {
        const s = strategies.find(x => x.id === h.id);
        const reasons: string[] = [];
        let market: "ml" | "spread" | "total" = "ml";
        let side = h.label.startsWith(awayShort) ? "away" : "home";
        if (/^Over/.test(h.label)) { market = "total"; side = "over"; }
        else if (/^Under/.test(h.label)) { market = "total"; side = "under"; }
        else if (/Puck Line|ATS|Spread|Run Line/i.test(h.label)) market = "spread";
        if (!passesBestBetFilter(h.id, g, side)) continue;
        // Best Bets: moneylines, totals, and + spreads only — a minus spread / puck-line signal becomes a ML bet on the same team.
        const fromSpread = market === "spread" && !isPlusSpread(g, side);
        const cb = fromSpread ? spreadToMl(g, side) : cleanTeamBet(g, h.label);
        if (fromSpread) market = "ml";
        const why = strategyReason(h.id, g, side, fromSpread);
        if (why) reasons.push(why);
        else reasons.push(h.detail.replace(/\s*\(\+?[\d.]+% ROI\)/, ""));
        if (fromSpread && h.id !== "nhl-puck-follow75") reasons.push(`The signal is on the spread; recommended as a moneyline so ${side === "away" ? g.awayTeam : g.homeTeam} only needs to win.`);
        const sn = sharpNote(g, market, side);
        if (sn) reasons.push(sn);
        const howTo = betInstruction(g, market, side);
        const record = s ? `${s.w}-${s.l} · ${s.units >= 0 ? "+" : ""}${s.units.toFixed(1)}u · ${s.roi >= 0 ? "+" : ""}${s.roi.toFixed(1)}% ROI` : undefined;
        const dup = out.find(o => o.source === "Verified Strategy" && o.matchup === matchup && o.pick === cb.pick);
        if (dup) { dup.reasons = Array.from(new Set([...dup.reasons, ...reasons])); dup.score = Math.max(dup.score, s?.roi ?? 0); continue; }
        out.push({
          id: `vs-${g.id}-${h.id}`, tier: "Verified", sport, source: "Verified Strategy",
          pick: cb.pick, odds: cb.odds, matchup, gameTime: g.gameTime,
          record, reasons, howTo, link: "/line-movement", score: s?.roi ?? 0,
          grade: { kind: "team", gameId: g.id, market, side, line: market === "total" ? g.total?.current : market === "spread" && typeof g.spread?.current === "number" ? g.spread.current * (side === "home" ? -1 : 1) : null },
        });
      }
    }

    // 2. NFL Pick of the Week + Runner-Up (top 2 NFL game picks)
    const cr = pow.data?.chalkReport;
    const powPicks: Array<[any, "primary" | "runnerUp"]> = [[pow.data?.primary, "primary"], [pow.data?.runnerUp, "runnerUp"]];
    for (const [p, which] of powPicks) {
      if (!p?.pickTeam) continue;
      const gradeTop = /^A|^B\+/.test(p.grade ?? "");
      const heavyChalk = typeof p.pickML === "number" && p.pickML <= -400;
      const powReasons = (p.reasons ?? []).slice(0, 2);
      const alt: { text: string; spread: number } | null = null; // Best Bets: moneylines and totals only
      if (heavyChalk) powReasons.unshift(`Heavy price (${p.pickML}): risk $${Math.abs(p.pickML)} to win $100, best used as a parlay leg`);
      out.push({
        id: `pow-${pow.data?.week}-${which}`, tier: gradeTop && !heavyChalk && which === "primary" ? "Strong" : "Lean", sport: "NFL",
        source: "NFL Pick of the Week",
        pick: alt ? alt.text : `${p.pickTeam} ML`, odds: alt ? "-110" : fmtOdds(p.pickML), matchup: `${p.awayTeam} @ ${p.homeTeam}`,
        gameTime: p.gameTime ?? p.commenceTime ?? null,
        record: which === "primary" && cr ? `ML record ${cr.ml.w}-${cr.ml.l} (${cr.ml.units >= 0 ? "+" : ""}${cr.ml.units}u)` : undefined,
        edge: { model: p.modelWinPct ?? null, label: `${which === "primary" ? "Pick of the Week" : "Runner-Up"}${p.grade ? ` · Grade ${p.grade}` : ""}` },
        reasons: powReasons.slice(0, 2), link: "/endzone", score: p.score ?? 0,
        howTo: `Bet ${p.pickTeam} to win the game (moneyline)${typeof p.pickML === "number" ? ` at ${fmtOdds(p.pickML)}: ${payoutText(p.pickML)}` : ""}.${typeof p.pickML === "number" && p.pickML <= -400 ? " Heavy price, so it works best as a parlay leg or a small stake." : ""}`,
        grade: { kind: "pow", week: pow.data?.week, which, side: p.pickSide, market: alt ? "spread" : "ml", line: alt ? alt.spread : null },
      });
    }

    // 3. NFL props — top 1–2 credible edges (2nd only if it also clears Strong)
    const propRows = ((props.data?.rows ?? []) as any[])
      .filter(r => { const e = Number(r.edge ?? 0); return e >= 5 && e <= MAX_CREDIBLE_EDGE; })
      .sort((a, b) => (b.confidence === "Strong" ? 1 : 0) - (a.confidence === "Strong" ? 1 : 0) || Number(b.edge ?? 0) - Number(a.edge ?? 0));
    const topProps = propRows.slice(0, 1).concat(propRows.slice(1, 2).filter(r => r.confidence === "Strong"));
    // Props stay Lean until the graded record proves them: 30+ graded at 55%+.
    const pg = propsGraded.data?.total;
    const propsProven = !!pg && pg.w + pg.l >= 30 && (pg.pct ?? 0) >= 55;
    const propsRec = pg && pg.w + pg.l > 0 ? `Props graded ${pg.w}-${pg.l} (${pg.pct}%)` : "Props graded 0-0 so far";
    for (const r of topProps) {
      const e = Number(r.edge ?? 0);
      out.push({
        id: `prop-${r.id}`, tier: propsProven && r.confidence === "Strong" ? "Strong" : "Lean", sport: "NFL", source: "NFL Prop",
        record: propsProven ? propsRec : `${propsRec} — Lean until 30+ graded at 55%+`,
        pick: `${r.playerName} ${r.pickSide} ${r.line} ${String(r.market ?? "").replace(/\s*O\/U$/, "")}`,
        matchup: `${r.team} vs ${r.opponent}`, gameTime: r.gameTime,
        edge: { model: r.modelPct, book: r.bookPct, pct: e },
        reasons: [
          Array.isArray(r.lastNGames) && r.lastNGames.length ? `Last ${r.lastNGames.length}: ${r.lastNGames.join(", ")}` : null,
          r.defRank ? `Opp. defense rank ${r.defRank}` : null,
          r.weather ? String(r.weather) : null,
        ].filter(Boolean) as string[],
        link: "/endzone", score: e,
        grade: { kind: "prop", playerName: r.playerName, market: r.market, line: r.line, pickSide: r.pickSide },
      });
    }

    // 4. Beat the Streak — top 1–2 (2nd only if it is also a Lock)
    const st = btsStreak.data;
    const btsRec = st && (st.totalWins ?? 0) + (st.totalLosses ?? 0) > 0
      ? `${st.totalWins}-${st.totalLosses} (${Math.round((st.totalWins / (st.totalWins + st.totalLosses)) * 100)}%)` : undefined;
    const lk = (btsAnalytics.data?.byLock ?? []).find((x: any) => String(x.label).startsWith("Lock"));
    const lockRec = lk && lk.total ? `${lk.wins}-${lk.total - lk.wins} (${lk.pct}%)` : undefined;
    const btsSorted = [...((bts.data?.picks ?? []) as any[])].sort((a, b) => (b.hitProbability ?? 0) - (a.hitProbability ?? 0));
    const btsTop = btsSorted.slice(0, 1).concat(btsSorted.slice(1, 2).filter(b => Math.round(b.hitProbability ?? 0) >= 75));
    for (const b of btsTop) {
      const hp = Math.round(b.hitProbability ?? 0);
      const isLock = hp >= 75;
      out.push({
        id: `bts-${b.playerId ?? b.name}`, tier: isLock ? "Strong" : "Lean", sport: "MLB", source: "Beat the Streak",
        pick: `${b.name} 1+ Hit`, matchup: b.team, edge: { model: hp, label: isLock ? "🔒 BTS Lock" : undefined },
        record: isLock && lockRec ? `Lock picks ${lockRec}` : btsRec ? `BTS record ${btsRec}` : undefined, reasons: [], link: "/bts", score: hp,
        grade: { kind: "bts", playerId: b.playerId ?? null, name: b.name },
      });
    }

    // 5. Daily minimum — never fewer than 2 plays on a day with games.
    //    Backtest (Dec 2025–Dec 2026) fill order on short days:
    //      a) next Beat the Streak pick (slot 2 hits 66%)
    //      b) +1.5 puck / run line underdog with ≥50% of tickets, dog ML +150 or shorter
    //      c) heaviest moneyline favorite (−150 or shorter)
    //    Non-MLB short days: b→c went 61-18 (77%), +0.6u. Always shown as Lean.
    const MIN_PLAYS = 2;
    if (out.length < MIN_PLAYS) {
      const used = new Set(out.map(b => b.matchup));
      const nowMs = Date.now();
      const open = games.filter(g => !g.finalScore && g.status !== "final" && (!g.gameTime || new Date(g.gameTime).getTime() > nowMs));
      const btsNext = btsSorted.filter(b => !btsTop.includes(b));
      for (const b of btsNext) {
        if (out.length >= MIN_PLAYS) break;
        const hp = Math.round(b.hitProbability ?? 0);
        out.push({
          id: `bts-${b.playerId ?? b.name}`, tier: "Lean", sport: "MLB", source: "Daily Minimum",
          pick: `${b.name} 1+ Hit`, matchup: b.team, edge: { model: hp, label: "Next BTS pick" },
          record: btsRec ? `BTS record ${btsRec}` : undefined,
          reasons: ["Added so the board has at least 2 plays today. Next-best Beat the Streak pick (slot 2 has hit 66%)."],
          link: "/bts", score: hp,
          grade: { kind: "bts", playerId: b.playerId ?? null, name: b.name },
        });
      }
      for (const c of dailyMinimumCands(open)) {
        if (out.length >= MIN_PLAYS) break;
        const g = c.g; const matchup = `${g.awayTeam} @ ${g.homeTeam}`;
        if (used.has(matchup)) continue;
        used.add(matchup);
        const team = c.side === "away" ? g.awayTeam : g.homeTeam;
        const isSpread = c.market === "spread";
        const line = c.side === "away" ? g.spread?.current : (typeof g.spread?.current === "number" ? -g.spread.current : null);
        const odds = isSpread ? (c.side === "away" ? g.spread?.awayOdds : g.spread?.homeOdds) : (c.side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent);
        const lineTxt = String(g.sport ?? "").toLowerCase() === "mlb" ? "Run Line" : "Puck Line";
        out.push({
          id: `min-${g.id}-${c.market}-${c.side}`, tier: "Lean", sport: String(g.sport ?? "").toUpperCase(), source: "Daily Minimum",
          pick: isSpread ? `${team} +${Math.abs(Number(line ?? 1.5))} ${lineTxt}` : `${team} ML`,
          odds: typeof odds === "number" ? fmtOdds(odds) : undefined, matchup, gameTime: g.gameTime,
          reasons: [c.why, "Added so the board has at least 2 plays today. Lower confidence than Verified picks."],
          howTo: betInstruction(g, c.market, c.side),
          link: "/line-movement", score: c.rank,
          grade: { kind: "team", gameId: g.id, market: c.market, side: c.side, line: isSpread ? line : null },
        });
      }
    }

    // Auto-demotion: a tier running under the 70% target (and losing units) over 30 days drops one level.
    const tr = track.data;
    for (const b of out) {
      b.rawTier = b.tier;
      if (tr?.demote?.[b.tier]) {
        const d30 = tr.byTier?.[b.tier]?.d30;
        const next: BetTier = b.tier === "Verified" ? "Strong" : "Lean";
        b.reasons = [`${b.tier} tier is ${d30 ? `${d30.w}-${d30.l} (${d30.pct}%)` : "below target"} over 30 days, under the ${tr.target}% target. Shown as ${next} until it recovers.`, ...b.reasons];
        b.tier = next;
      }
    }

    return out.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.score - a.score);
  }, [fade.data, lm.data, pow.data, props.data, bts.data, btsStreak.data, btsAnalytics.data, track.data, propsGraded.data]);

  // Only log a fully loaded board, so a half-loaded one can't mark cards as dropped.
  const allLoaded = [fade, lm, pow, props, bts, btsStreak, btsAnalytics, track, propsGraded].every((q: any) => !q.isLoading);
  useLogBestBets(bets, allLoaded);
  const portfolio = fade.data?.verifiedStrategies?.portfolio;
  const isLoading = lm.isLoading || fade.isLoading;
  const counts = {
    Verified: bets.filter(b => b.tier === "Verified").length,
    Strong: bets.filter(b => b.tier === "Strong").length,
    Lean: bets.filter(b => b.tier === "Lean").length,
    Unverified: bets.filter(b => b.tier === "Unverified").length,
  };
  const btsInfo = {
    picks: (() => {
      const srt = [...((bts.data?.picks ?? []) as any[])].sort((a, b) => (b.hitProbability ?? 0) - (a.hitProbability ?? 0));
      return srt.slice(0, 1).concat(srt.slice(1, 2).filter(b => Math.round(b.hitProbability ?? 0) >= 75));
    })(),
    note: bts.data?.error as string | undefined,
    streak: btsStreak.data as any,
    lock: ((btsAnalytics.data?.byLock ?? []) as any[]).find((x: any) => String(x.label).startsWith("Lock")) as { wins: number; total: number; pct: number } | undefined,
    isLoading: bts.isLoading,
  };
  return { bets, counts, portfolio, isLoading, fmtLine, short, btsInfo };
}

// ─────────────────────────────────────────────────────────────────────────────
// Results: today's team bets + up to 5 previous days, graded automatically.
// Picks are rebuilt with the same rules the board uses (Verified Strategy hits,
// then a favorite in a winning price band) from each day's graded line data,
// plus graded BTS Lock picks. Everything refreshes on its own.
// ─────────────────────────────────────────────────────────────────────────────
export type PickResult = "won" | "lost" | "push" | "pending";
export interface ResultPick {
  id: string;
  date: string;          // YYYY-MM-DD (Central)
  sport: string;
  source: string;         // "Verified Strategy" | "Favorite" | "Beat the Streak" | "Daily Minimum" | logged card source
  pick: string;
  odds?: string;
  matchup?: string;
  gameTime?: string | null;
  score?: string;
  result: PickResult;
}
/** logged = picks saved from the live board before kickoff; rebuilt = recomputed from closing lines (no saved board for that day). */
export interface ResultDay { date: string; label: string; picks: ResultPick[]; w: number; l: number; p: number; pending: number; basis: "logged" | "rebuilt" }

const ctDate = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
};

function gradeSide(g: any, market: "ml" | "spread" | "total", side: string): PickResult {
  const gr = g?.grading;
  const final = g?.finalScore || g?.status === "final";
  if (!final || !gr) return "pending";
  const res = market === "ml" ? gr.mlResult : market === "spread" ? gr.atsResult : gr.totalResult;
  if (res == null) return "pending";
  if (res === "push") return "push";
  return res === side ? "won" : "lost";
}

function teamResultPicks(g: any, strategies: any[]): ResultPick[] {
  const out: ResultPick[] = [];
  const sport = String(g.sport ?? "").toUpperCase();
  const date = ctDate(g.gameTime);
  const matchup = `${g.awayTeam} @ ${g.homeTeam}`;
  const score = g.finalScore ? `${g.finalScore.away}-${g.finalScore.home}` : undefined;
  const awayShort = String(g.awayTeam).split(" ").pop() || g.awayTeam;
  const hits0 = matchVerifiedStrategies({
    sport: g.sport ?? "", awayTeam: g.awayTeam, homeTeam: g.homeTeam,
    spreadCurrent: g.spread?.current, spreadAwayTix: g.spread?.awayPublic, spreadHomeTix: g.spread?.homePublic,
    mlAwayOdds: g.moneyline?.awayCurrent, mlHomeOdds: g.moneyline?.homeCurrent,
    mlAwayTix: g.moneyline?.awayPublic, mlHomeTix: g.moneyline?.homePublic,
    mlAwayMoney: g.moneyline?.awayMoney, mlHomeMoney: g.moneyline?.homeMoney,
    overTix: g.total?.overPublic, underTix: g.total?.underPublic,
    overMoney: g.total?.overMoney, underMoney: g.total?.underMoney,
  }, strategies);
  const hits = [...hits0, ...widenedHits(g, hits0)];
  const seen = new Set<string>();
  for (const h of hits) {
    let market: "ml" | "spread" | "total" = "ml";
    let side = h.label.startsWith(awayShort) ? "away" : "home";
    if (/^Over/.test(h.label)) { market = "total"; side = "over"; }
    else if (/^Under/.test(h.label)) { market = "total"; side = "under"; }
    else if (/Puck Line|ATS|Spread|Run Line/i.test(h.label)) market = "spread";
    // moneylines, totals and + spreads only — minus-spread signals are graded as a ML bet on the same team
    if (!passesBestBetFilter(h.id, g, side)) continue;
    const toMl = market === "spread" && !isPlusSpread(g, side);
    const cb = toMl ? spreadToMl(g, side) : cleanTeamBet(g, h.label);
    if (toMl) market = "ml";
    if (seen.has(cb.pick)) continue;
    seen.add(cb.pick);
    out.push({ id: `r-vs-${g.id}-${h.id}`, date, sport, source: "Verified Strategy", pick: cb.pick, odds: cb.odds, matchup, gameTime: g.gameTime, score, result: gradeSide(g, market, side) });
  }
  return out;
}

export function useBestBetsResults(daysBack = 5) {
  const fade = useFadePublicData("all");
  const today = useJson<any>(["/api/line-movement", "today", ""], "/api/line-movement?day=today", 5 * 60 * 1000);
  const past = useJson<any>(["/api/line-movement/analytics", daysBack + 1], `/api/line-movement/analytics?days=${daysBack + 1}`, 20 * 60 * 1000);
  const btsHist = useJson<any>(["/api/bts-history"], "/api/bts-history", 30 * 60 * 1000);
  const log = useJson<any>(["/api/best-bets/log", daysBack + 1], `/api/best-bets/log?days=${daysBack + 1}`, 60_000);

  const days = useMemo<ResultDay[]>(() => {
    const strategies = fade.data?.verifiedStrategies?.strategies ?? [];
    const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const allowed: string[] = [];
    for (let i = 0; i <= daysBack; i++) {
      allowed.push(new Date(Date.now() - i * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }));
    }
    const byId = new Map<string, any>();
    for (const g of past.data?.games ?? []) byId.set(g.id, g);
    const todayGames: any[] = Array.isArray(today.data) ? today.data : (today.data?.games ?? []);
    for (const g of todayGames) byId.set(g.id, g);
    const picks: ResultPick[] = [];
    for (const g of Array.from(byId.values())) picks.push(...teamResultPicks(g, strategies));
    const btsSpare = new Map<string, any[]>();
    for (const d of btsHist.data?.days ?? []) {
      if (!allowed.includes(d.date)) continue;
      const hpOf = (p: any) => { const hp = Number(p.hitProbability); return hp > 0 && hp <= 1 ? hp * 100 : hp; };
      const sorted = [...(d.picks ?? [])].sort((a: any, b: any) => (hpOf(b) || 0) - (hpOf(a) || 0));
      sorted.forEach((p: any, i: number) => {
        if (!(hpOf(p) >= 75) && i > 0) { (btsSpare.get(d.date) ?? btsSpare.set(d.date, []).get(d.date)!).push(p); return; }
        picks.push({
          id: `r-bts-${d.date}-${p.playerId}`, date: d.date, sport: "MLB", source: "Beat the Streak",
          pick: `${p.name} 1+ Hit`, matchup: p.team, score: p.ab != null ? `${p.hits ?? 0}-for-${p.ab}` : undefined,
          result: p.result === "win" ? "won" : p.result === "loss" ? "lost" : "pending",
        });
      });
    }
    // Daily minimum: at least 2 plays per day with games — next BTS pick, then +1.5 public dog, then heaviest favorite.
    const MIN_PLAYS = 2;
    const gamesByDay = new Map<string, any[]>();
    for (const g of Array.from(byId.values())) { const d = ctDate(g.gameTime); if (d) (gamesByDay.get(d) ?? gamesByDay.set(d, []).get(d)!).push(g); }
    for (const ds of allowed) {
      const dayPicks = () => picks.filter(p => p.date === ds);
      for (const p of btsSpare.get(ds) ?? []) {
        if (dayPicks().length >= MIN_PLAYS) break;
        picks.push({
          id: `r-min-bts-${ds}-${p.playerId}`, date: ds, sport: "MLB", source: "Daily Minimum",
          pick: `${p.name} 1+ Hit`, matchup: p.team, score: p.ab != null ? `${p.hits ?? 0}-for-${p.ab}` : undefined,
          result: p.result === "win" ? "won" : p.result === "loss" ? "lost" : "pending",
        });
      }
      if (dayPicks().length >= MIN_PLAYS) continue;
      const used = new Set(dayPicks().map(p => p.matchup));
      for (const c of dailyMinimumCands(gamesByDay.get(ds) ?? [])) {
        if (dayPicks().length >= MIN_PLAYS) break;
        const g = c.g; const matchup = `${g.awayTeam} @ ${g.homeTeam}`;
        if (used.has(matchup)) continue;
        used.add(matchup);
        const team = c.side === "away" ? g.awayTeam : g.homeTeam;
        const cur = g.spread?.current;
        const line = typeof cur === "number" ? Math.abs(cur) : 1.5;
        const lineTxt = String(g.sport ?? "").toLowerCase() === "mlb" ? "Run Line" : "Puck Line";
        const ml = c.side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent;
        picks.push({
          id: `r-min-${g.id}-${c.market}-${c.side}`, date: ds, sport: String(g.sport ?? "").toUpperCase(), source: "Daily Minimum",
          pick: c.market === "spread" ? `${team} +${line} ${lineTxt}` : `${team} ML`,
          odds: c.market === "ml" ? fmtOdds(ml) : undefined, matchup, gameTime: g.gameTime,
          score: g.finalScore ? `${g.finalScore.away}-${g.finalScore.home}` : undefined,
          result: gradeSide(g, c.market, c.side),
        });
      }
    }
    const fmtLabel = (ds: string) => {
      if (ds === todayStr) return "Today";
      const dt = new Date(`${ds}T12:00:00`);
      return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    };
    // Saved board wins: any day with picks logged before kickoff shows exactly those picks
    // (minus cards pulled before game time). Only days without a saved board are rebuilt.
    const logged = new Map<string, ResultPick[]>();
    for (const e of (log.data?.rows ?? []) as any[]) {
      if (!e?.date || e.dropped || e.result === "void") continue;
      const r: PickResult = e.result === "won" || e.result === "lost" || e.result === "push" ? e.result : "pending";
      (logged.get(e.date) ?? logged.set(e.date, []).get(e.date)!).push({
        id: `log-${e.key}`, date: e.date, sport: e.sport, source: e.source, pick: e.pick,
        odds: e.odds ?? undefined, matchup: e.matchup ?? undefined, gameTime: e.gameTime, score: e.detail, result: r,
      });
    }
    return allowed.map(ds => {
      const saved = logged.get(ds);
      const list = (saved ?? picks.filter(p => p.date === ds)).sort((a, b) => String(a.gameTime ?? "").localeCompare(String(b.gameTime ?? "")));
      return {
        date: ds, label: fmtLabel(ds), picks: list, basis: saved ? "logged" as const : "rebuilt" as const,
        w: list.filter(p => p.result === "won").length,
        l: list.filter(p => p.result === "lost").length,
        p: list.filter(p => p.result === "push").length,
        pending: list.filter(p => p.result === "pending").length,
      };
    });
  }, [fade.data, today.data, past.data, btsHist.data, log.data, daysBack]);

  const loading = today.isLoading || past.isLoading || log.isLoading;
  const total = days.reduce((acc, d) => ({ w: acc.w + d.w, l: acc.l + d.l }), { w: 0, l: 0 });
  return { days, loading, total };
}

// ─────────────────────────────────────────────────────────────────────────────
// Track record by tier (Phase D) + daily card logging.
// ─────────────────────────────────────────────────────────────────────────────
export interface TierRec { w: number; l: number; p: number; pct: number | null; units: number }
export interface TrackRecord {
  target: number;
  byTier: Record<BetTier, { d7: TierRec; d30: TierRec; season: TierRec }>;
  demote: Partial<Record<BetTier, boolean>>;
  bySource: Array<TierRec & { label: string }>;
  pending: number;
  total: TierRec;
}
export function useBestBetsTrackRecord() {
  return useJson<TrackRecord>(["/api/best-bets/track-record"], "/api/best-bets/track-record", 60_000);
}
/** Post the current board so every card is logged before kickoff and graded server-side. */
export function useLogBestBets(bets: BestBet[], ready = true) {
  const sig = bets.map(b => `${b.id}:${b.tier}`).join("|");
  useEffect(() => {
    if (!ready) return;
    const cards = bets.filter(b => b.grade).map(b => ({
      id: b.id, tier: b.tier, rawTier: b.rawTier ?? b.tier, sport: b.sport, source: b.source, pick: b.pick,
      odds: b.odds, matchup: b.matchup, gameTime: b.gameTime ?? null, grade: b.grade,
    }));
    if (!cards.length) return;
    const k = `bb-log:${sig}`;
    try {
      const last = Number(sessionStorage.getItem(k) ?? 0);
      if (Date.now() - last < 10 * 60 * 1000) return;
      sessionStorage.setItem(k, String(Date.now()));
    } catch { /* ignore */ }
    fetch("/api/best-bets/log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cards }) }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, ready]);
}
