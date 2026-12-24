import { countedPick } from "@shared/best-bets-track";
import type { HeadlineSplit } from "@shared/best-bets-track";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useFadePublicData } from "@/components/PublicFadeTracker";

export * from "@shared/best-bets-board";
import { type BestBet, type BetTier, fmtLine, short, displayCard } from "@shared/best-bets-board";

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

  const official = useJson<{bets: BestBet[];asOf?:string;strictMoneylines?:boolean;v2?:boolean}>(["/api/best-bets/board"], "/api/best-bets/board", 60_000);
  const bets = useMemo(()=>(official.data?.bets ?? []).map(displayCard),[official.data]);

  const portfolio = fade.data?.verifiedStrategies?.portfolio;
  const isLoading = official.isLoading;
  const counts = {
    Verified: bets.filter(b => b.tier === "Verified").length,
    Strong: bets.filter(b => b.tier === "Strong").length,
    Lean: bets.filter(b => b.tier === "Lean").length,
    Tracking: bets.filter(b => b.tier === "Tracking").length,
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
  return { bets, counts, portfolio, isLoading, asOf:official.data?.asOf, captureError: official.isError, fmtLine, short, btsInfo, strictMoneylines:official.data?.strictMoneylines===true, v2:official.data?.v2===true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Results come only from the pregame log. Never reconstruct picks from final lines.
// ─────────────────────────────────────────────────────────────────────────────
export type PickResult = "won" | "lost" | "push" | "pending";
export interface ResultPick {
  trackingOnly?:boolean;
  historyOnly?: boolean;
  strategyId?:string;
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
export interface ResultDay { date: string; label: string; picks: ResultPick[]; w: number; l: number; p: number; pending: number; basis: "logged" }


export function useBestBetsResults(daysBack = 5) {
  const log = useJson<any>(["/api/best-bets/log", daysBack + 1], `/api/best-bets/log?days=${daysBack + 1}`, 60_000);

  const days = useMemo(() => {
    const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const allowed: string[] = [];
    for (let i = 0; i <= daysBack; i++) {
      allowed.push(new Date(Date.now() - i * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }));
    }
    const fmtLabel = (ds: string) => {
      if (ds === todayStr) return "Today";
      const dt = new Date(`${ds}T12:00:00`);
      return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    };
    // Do not synthesize a card on a zero-bet day.
    const logged = new Map<string, ResultPick[]>();
    for (const e of (log.data?.rows ?? []) as any[]) {
      if (!e?.date || e.dropped || e.result === "void") continue;
      const r: PickResult = e.result === "won" || e.result === "lost" || e.result === "push" ? e.result : "pending";
      (logged.get(e.date) ?? logged.set(e.date, []).get(e.date)!).push({
        id: `log-${e.key}`, strategyId:e.id, permanentId:e.permanentId, date: e.date, sport: e.sport, source: e.source, pick: e.pick,
        odds: e.odds ?? undefined, matchup: e.matchup ?? undefined, gameTime: e.gameTime, score: e.detail, result: r,
        historyOnly: !countedPick(e),
        trackingOnly: e.tier==="Tracking",
        noLongerRecommended: e.boardStatus === "not_recommended" || e.boardStatus === "switched",
      });
    }
    return allowed.map(ds => {
      const saved = logged.get(ds);
      const picks = (saved ?? []).sort((a, b) => String(a.gameTime ?? "").localeCompare(String(b.gameTime ?? "")));
      const list=picks.filter(p=>!p.historyOnly);
      return {
        date: ds, label: fmtLabel(ds), picks, basis: "logged" as const,
        w: list.filter(p => p.result === "won").length,
        l: list.filter(p => p.result === "lost").length,
        p: list.filter(p => p.result === "push").length,
        pending: list.filter(p => p.result === "pending").length,
      };
    });
  }, [log.data, daysBack]);

  const loading = log.isLoading;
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
  /** Per-source goal tracker (plan item 7): every logged card, including private Tracking ones. */
  goals?: Array<Omit<TierRec, "units"> & { units: number | null; unitsEstimated?: boolean; priced?: number; group?: string; key: string; label: string; minimum: number; goal: number; enough: boolean; tracking: boolean }>;
  goal?: number;
  /** BEST_BETS_V2 is on (units shown before win rate). */
  v2?: boolean;
  pending: number;
  /** Headline: bets still recommended at game start with a real saved price. */
  total: TierRec;
  /** The headline and the bets left out of it, each on its own line (display only). */
  split?: HeadlineSplit;
}
export function useBestBetsTrackRecord() {
  return useJson<TrackRecord>(["/api/best-bets/track-record"], "/api/best-bets/track-record", 60_000);
}
