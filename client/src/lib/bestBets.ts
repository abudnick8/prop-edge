import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useFadePublicData, matchVerifiedStrategies } from "@/components/PublicFadeTracker";

export * from "@shared/best-bets-board";
import { type BestBet, type BetTier, fmtLine, fmtOdds, short, widenedHits, dailyMinimumCands, passesBestBetFilter, isPlusSpread, spreadToMl, cleanTeamBet } from "@shared/best-bets-board";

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
  const bts = useJson<any>(["/api/bts-picks"], "/api/bts-picks", 10 * 60 * 1000);
  const btsStreak = useJson<any>(["/api/bts/ciq-streak"], "/api/bts/ciq-streak", 15 * 60 * 1000);
  const btsAnalytics = useJson<any>(["/api/bts-analytics"], "/api/bts-analytics", 30 * 60 * 1000);

  const official = useJson<{bets: BestBet[];strictMoneylines?:boolean}>(["/api/best-bets/board"], "/api/best-bets/board", 60_000);
  const bets = official.data?.bets ?? [];

  const portfolio = fade.data?.verifiedStrategies?.portfolio;
  const isLoading = official.isLoading;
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
  return { bets, counts, portfolio, isLoading, captureError: official.isError, fmtLine, short, btsInfo, strictMoneylines:official.data?.strictMoneylines===true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Results: today's team bets + up to 5 previous days, graded automatically.
// Picks are rebuilt with the same rules the board uses (Verified Strategy hits,
// then a favorite in a winning price band) from each day's graded line data,
// plus graded BTS Lock picks. Everything refreshes on its own.
// ─────────────────────────────────────────────────────────────────────────────
export type PickResult = "won" | "lost" | "push" | "pending";
export interface ResultPick {
  permanentId?: string;
  id: string;
  date: string;          // YYYY-MM-DD (Central)
  /** The board marked it "Not recommended anymore" before the game started. Still graded at the original terms. */
  noLongerRecommended?: boolean;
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
        id: `log-${e.key}`, permanentId:e.permanentId, date: e.date, sport: e.sport, source: e.source, pick: e.pick,
        odds: e.odds ?? undefined, matchup: e.matchup ?? undefined, gameTime: e.gameTime, score: e.detail, result: r,
        noLongerRecommended: e.boardStatus === "not_recommended" || e.boardStatus === "switched",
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
  /** Record by the tier each card was shown under on the board (what the table displays). */
  shownByTier?: Record<BetTier, { d7: TierRec; d30: TierRec; season: TierRec }>;
  /** Graded cards shown under this tier that started in another tier (auto-demotion). */
  shownFromOtherTier?: Partial<Record<BetTier, number>>;
  demote: Partial<Record<BetTier, boolean>>;
  bySource: Array<TierRec & { label: string }>;
  pending: number;
  total: TierRec;
}
export function useBestBetsTrackRecord() {
  return useJson<TrackRecord>(["/api/best-bets/track-record"], "/api/best-bets/track-record", 60_000);
}
