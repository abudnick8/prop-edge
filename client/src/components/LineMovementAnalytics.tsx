import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { BarChart2, TrendingUp, Activity, CheckCircle, XCircle, ChevronDown, ChevronUp, Bell, Flame, AlertTriangle, Clock } from "lucide-react";
import { useFadePublicData } from "@/components/PublicFadeTracker";

interface AnalyticsGame {
  id: string;
  sport: string;
  awayTeam: string;
  homeTeam: string;
  gameTime?: string | null;
  status?: string;
  openingInserted?: string | null;
  currentInserted?: string | null;
  finalScore?: { away: number; home: number } | null;
  spread: { open: number | null; current: number | null; move: number | null };
  total: { open: number | null; current: number | null; move: number | null };
  moneyline: {
    awayOpen: number | null;
    awayCurrent: number | null;
    homeOpen: number | null;
    homeCurrent: number | null;
  };
  pre15m?: {
    verified: boolean;
    cutoffIso?: string;
    spread: number | null;
    spreadMove: number | null;
    spreadMinsBefore: number | null;
    spreadTimestamp?: string | null;
    total: number | null;
    totalMove: number | null;
    totalMinsBefore: number | null;
    totalTimestamp?: string | null;
  } | null;
  grading?: {
    openAtsResult?: "away" | "home" | "push" | null;
    openTotalResult?: "over" | "under" | "push" | null;
    atsResult: "away" | "home" | "push" | null;
    totalResult: "over" | "under" | "push" | null;
    mlResult: "away" | "home" | "tie";
  } | null;
}

const SPORT_TABS = ["All", "NBA", "MLB", "NHL", "NFL"] as const;
const SPORT_EMOJI: Record<string, string> = { NBA: "🏀", MLB: "⚾", NHL: "🏒", NFL: "🏈" };

function fmtMinsBefore(mins: number | null | undefined): string | null {
  if (mins == null || !Number.isFinite(mins)) return null;
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m pre-game` : `${h}h pre-game`;
  }
  return `${mins}m pre-game`;
}

function fmtDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function fmtRelativeAge(iso: string | null | undefined, nowMs: number): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const diffMins = Math.round((nowMs - ms) / 60000);
  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  const h = Math.floor(diffMins / 60);
  const m = diffMins % 60;
  if (h < 24) return m > 0 ? `${h}h ${m}m ago` : `${h}h ago`;
  const days = Math.floor(h / 24);
  return `${days}d ago`;
}

function americanToImpliedProb(odds: number): number {
  if (odds < 0) return -odds / (-odds + 100);
  return 100 / (odds + 100);
}

function gradeSpreadAt(awayScore: number, homeScore: number, awaySpread: number): "away" | "home" | "push" {
  const diff = awayScore + awaySpread - homeScore;
  if (Math.abs(diff) < 1e-6) return "push";
  return diff > 0 ? "away" : "home";
}

function gradeTotalAt(awayScore: number, homeScore: number, totalLine: number): "over" | "under" | "push" {
  const sum = awayScore + homeScore;
  if (Math.abs(sum - totalLine) < 1e-6) return "push";
  return sum > totalLine ? "over" : "under";
}

function pct(wins: number, losses: number): number | null {
  const denom = wins + losses;
  if (denom === 0) return null;
  return Math.round((wins / denom) * 1000) / 10;
}

function fmtPct(v: number | null): string {
  return v == null ? "—" : `${v.toFixed(1)}%`;
}

function isFinalGame(g: AnalyticsGame): boolean {
  const s = (g.status ?? "").toLowerCase();
  return (s === "final" || s === "complete" || s === "closed" || g.finalScore != null) && g.grading != null;
}

export function LineMovementAnalytics({
  currentViewGames,
  currentSport,
}: {
  currentViewGames: AnalyticsGame[];
  currentSport: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [scope, setScope] = useState<"7d" | "view">("7d");
  const [sportFilter, setSportFilter] = useState<string>(currentSport || "All");

  const { data: rollupData, isLoading } = useQuery<{ days: number; totalGames: number; games: AnalyticsGame[] }>({
    queryKey: ["/api/line-movement/analytics", 7],
    queryFn: () => apiRequest("GET", "/api/line-movement/analytics?days=7").then(r => r.json()),
    staleTime: 15 * 60 * 1000,
    enabled: scope === "7d",
  });

  // Merge current view completed games into 7d pool if any finished today
  const poolGames = useMemo(() => {
    const viewFinal = currentViewGames.filter(isFinalGame);
    if (scope === "view") return viewFinal;
    const map = new Map<string, AnalyticsGame>();
    for (const g of viewFinal) map.set(g.id, g);
    for (const g of rollupData?.games ?? []) {
      if (isFinalGame(g) && !map.has(g.id)) map.set(g.id, g);
    }
    return Array.from(map.values());
  }, [scope, currentViewGames, rollupData]);

  const sportCounts = useMemo(() => {
    const counts: Record<string, number> = { All: poolGames.length, NBA: 0, MLB: 0, NHL: 0, NFL: 0 };
    for (const g of poolGames) {
      if (counts[g.sport] != null) counts[g.sport]++;
    }
    return counts;
  }, [poolGames]);

  const filteredGames = useMemo(
    () => (sportFilter === "All" ? poolGames : poolGames.filter(g => g.sport === sportFilter)),
    [poolGames, sportFilter],
  );

  const stats = useMemo(() => {
    // 1. Opening Favorite / Over-Under Hit Rates
    const mlFav = { w: 0, l: 0, t: 0 };
    const spreadFav = { w: 0, l: 0, p: 0 };
    const totalOu = { over: 0, under: 0, p: 0 };

    // 2. Pre-Game Line Movement & Follow-the-Movement Analytics
    let spreadEligible = 0;
    let spreadMoved = 0;
    const followSpreadOpen = { w: 0, l: 0, p: 0 };
    const followSpreadClose = { w: 0, l: 0, p: 0 };
    const followSpreadBig = { w: 0, l: 0, p: 0 }; // >= 1.5 pts

    let totalEligible = 0;
    let totalMoved = 0;
    const followTotalOpen = { w: 0, l: 0, p: 0 };
    const followTotalClose = { w: 0, l: 0, p: 0 };
    const followTotalBig = { w: 0, l: 0, p: 0 }; // >= 1.5 pts

    let mlEligible = 0;
    let mlMoved = 0;
    const followMl = { w: 0, l: 0 };
    const followMlBig = { w: 0, l: 0 };

    // Directional winning-movement themes (at closing line, what a bettor taking the moved line gets)
    const totalDropUnder = { w: 0, l: 0, p: 0 };
    const totalRiseOver = { w: 0, l: 0, p: 0 };
    const spreadTowardFav = { w: 0, l: 0, p: 0 };
    const spreadTowardDog = { w: 0, l: 0, p: 0 };

    // Concrete completed examples where pre-game line moved ≥15 min before start (BOTH wins AND losses)
    const flaggedMoves: Array<{
      id: string;
      sport: string;
      matchup: string;
      market: "Total" | "Spread" | "Moneyline";
      moveLabel: string;
      betLabel: string;
      result: "win" | "loss";
      magnitude: number;
      minsBefore: number | null;
      verified15m: boolean;
    }> = [];
    let excludedLateMoves = 0;

    for (const g of filteredGames) {
      const gr = g.grading;
      if (!gr) continue;

      const openSpread = g.spread.open ?? g.spread.current;
      const closeSpread = g.spread.current;
      const openAts = gr.openAtsResult ?? gr.atsResult;
      const closeAts = gr.atsResult;

      const openTotal = g.total.open ?? g.total.current;
      const closeTotal = g.total.current;
      const openTot = gr.openTotalResult ?? gr.totalResult;
      const closeTot = gr.totalResult;

      const awayMlOpen = g.moneyline.awayOpen ?? g.moneyline.awayCurrent;
      const homeMlOpen = g.moneyline.homeOpen ?? g.moneyline.homeCurrent;

      // Moneyline Opening Favorite
      const mlFavSide: "away" | "home" | null =
        awayMlOpen != null && homeMlOpen != null
          ? awayMlOpen <= homeMlOpen ? "away" : "home"
          : openSpread != null && openSpread !== 0
            ? openSpread < 0 ? "away" : "home"
            : null;
      if (mlFavSide) {
        if (gr.mlResult === "tie") mlFav.t++;
        else if (gr.mlResult === mlFavSide) mlFav.w++;
        else mlFav.l++;
      }

      // Spread Opening Favorite
      const spreadFavSide: "away" | "home" | null =
        openSpread != null
          ? openSpread < 0 ? "away" : openSpread > 0 ? "home" : mlFavSide
          : null;
      if (spreadFavSide && openAts) {
        if (openAts === "push") spreadFav.p++;
        else if (openAts === spreadFavSide) spreadFav.w++;
        else spreadFav.l++;
      }

      // Over / Under Opening Total
      if (openTotal != null && openTot) {
        if (openTot === "over") totalOu.over++;
        else if (openTot === "under") totalOu.under++;
        else totalOu.p++;
      }

      // ── Spread Pre-Game Movement ──
      // spread.open / spread.current are Away team's spread:
      // close < open => line moved toward AWAY (e.g. -2.5 -> -4.0 or +4.5 -> +3.0)
      // close > open => line moved toward HOME
      if (g.spread.open != null && closeSpread != null) {
        spreadEligible++;
        const delta = +(closeSpread - g.spread.open).toFixed(1);
        if (delta !== 0) {
          spreadMoved++;
          const moveDir: "away" | "home" = delta < 0 ? "away" : "home";
          const isBig = Math.abs(delta) >= 1.5;

          if (openAts) {
            if (openAts === "push") followSpreadOpen.p++;
            else if (openAts === moveDir) followSpreadOpen.w++;
            else followSpreadOpen.l++;
          }
          if (closeAts) {
            if (closeAts === "push") {
              followSpreadClose.p++;
              if (isBig) followSpreadBig.p++;
            } else if (closeAts === moveDir) {
              followSpreadClose.w++;
              if (isBig) followSpreadBig.w++;
            } else {
              followSpreadClose.l++;
              if (isBig) followSpreadBig.l++;
            }

            // Flagged Spread move: verify ≥15 min before start when timestamped history is available
            if (Math.abs(delta) >= 1.0) {
              const hasPre = g.pre15m?.verified && g.pre15m.spread != null && g.pre15m.spreadMove != null;
              if (hasPre && Math.abs(g.pre15m!.spreadMove!) < 1.0) {
                excludedLateMoves++;
              } else {
                const effSpread = hasPre ? g.pre15m!.spread! : closeSpread;
                const effDelta = hasPre ? g.pre15m!.spreadMove! : delta;
                const effDir: "away" | "home" = effDelta < 0 ? "away" : "home";
                const effAts =
                  hasPre && g.finalScore
                    ? gradeSpreadAt(g.finalScore.away, g.finalScore.home, effSpread)
                    : closeAts;
                if (effAts && effAts !== "push") {
                  const betTeam = effDir === "away" ? g.awayTeam : g.homeTeam;
                  const openTeamSpread = effDir === "away" ? g.spread.open : -g.spread.open;
                  const effTeamSpread = effDir === "away" ? effSpread : -effSpread;
                  flaggedMoves.push({
                    id: `${g.id}-sp`,
                    sport: g.sport,
                    matchup: `${g.awayTeam} @ ${g.homeTeam}`,
                    market: "Spread",
                    moveLabel: `${betTeam} ${openTeamSpread > 0 ? `+${openTeamSpread}` : openTeamSpread} → ${effTeamSpread > 0 ? `+${effTeamSpread}` : effTeamSpread}`,
                    betLabel: `${betTeam} ATS`,
                    result: effAts === effDir ? "win" : "loss",
                    magnitude: Math.abs(effDelta),
                    minsBefore: hasPre ? g.pre15m!.spreadMinsBefore : null,
                    verified15m: Boolean(hasPre),
                  });
                }
              }
            }

            if (spreadFavSide) {
              const bucket = moveDir === spreadFavSide ? spreadTowardFav : spreadTowardDog;
              if (closeAts === "push") bucket.p++;
              else if (closeAts === moveDir) bucket.w++;
              else bucket.l++;
            }
          }
        }
      }

      // ── Total Pre-Game Movement ──
      // close > open => line moved toward OVER; close < open => moved toward UNDER
      if (g.total.open != null && closeTotal != null) {
        totalEligible++;
        const delta = +(closeTotal - g.total.open).toFixed(1);
        if (delta !== 0) {
          totalMoved++;
          const moveDir: "over" | "under" = delta > 0 ? "over" : "under";
          const isBig = Math.abs(delta) >= 1.5;

          if (openTot) {
            if (openTot === "push") followTotalOpen.p++;
            else if (openTot === moveDir) followTotalOpen.w++;
            else followTotalOpen.l++;
          }
          if (closeTot) {
            if (closeTot === "push") {
              followTotalClose.p++;
              if (isBig) followTotalBig.p++;
            } else if (closeTot === moveDir) {
              followTotalClose.w++;
              if (isBig) followTotalBig.w++;
            } else {
              followTotalClose.l++;
              if (isBig) followTotalBig.l++;
            }

            // Flagged Total move: verify ≥15 min before start when timestamped history is available
            if (Math.abs(delta) >= 1.0) {
              const hasPre = g.pre15m?.verified && g.pre15m.total != null && g.pre15m.totalMove != null;
              if (hasPre && Math.abs(g.pre15m!.totalMove!) < 1.0) {
                excludedLateMoves++;
              } else {
                const effTotal = hasPre ? g.pre15m!.total! : closeTotal;
                const effDelta = hasPre ? g.pre15m!.totalMove! : delta;
                const effDir: "over" | "under" = effDelta > 0 ? "over" : "under";
                const effTot =
                  hasPre && g.finalScore
                    ? gradeTotalAt(g.finalScore.away, g.finalScore.home, effTotal)
                    : closeTot;
                if (effTot && effTot !== "push") {
                  flaggedMoves.push({
                    id: `${g.id}-tot`,
                    sport: g.sport,
                    matchup: `${g.awayTeam} @ ${g.homeTeam}`,
                    market: "Total",
                    moveLabel: `${g.total.open} → ${effTotal} (${effDelta > 0 ? `+${effDelta}` : effDelta})`,
                    betLabel: effDir.toUpperCase(),
                    result: effTot === effDir ? "win" : "loss",
                    magnitude: Math.abs(effDelta) + 0.5,
                    minsBefore: hasPre ? g.pre15m!.totalMinsBefore : null,
                    verified15m: Boolean(hasPre),
                  });
                }
              }
            }

            const tBucket = moveDir === "under" ? totalDropUnder : totalRiseOver;
            if (closeTot === "push") tBucket.p++;
            else if (closeTot === moveDir) tBucket.w++;
            else tBucket.l++;
          }
        }
      }

      // ── Moneyline Pre-Game Movement ──
      // Odds shortening (more negative / smaller positive) indicates money coming in on that team.
      if (g.moneyline.awayOpen != null && g.moneyline.awayCurrent != null && gr.mlResult !== "tie") {
        mlEligible++;
        const awayShift = g.moneyline.awayCurrent - g.moneyline.awayOpen; // negative => moved toward away
        if (Math.abs(awayShift) >= 10) {
          mlMoved++;
          const moveDir: "away" | "home" = awayShift < 0 ? "away" : "home";
          const isBig = Math.abs(awayShift) >= 20;
          if (gr.mlResult === moveDir) {
            followMl.w++;
            if (isBig) followMlBig.w++;
          } else {
            followMl.l++;
            if (isBig) followMlBig.l++;
          }
        }
      }
    }

    const combinedFollowW = followSpreadOpen.w + followTotalOpen.w + followMl.w;
    const combinedFollowL = followSpreadOpen.l + followTotalOpen.l + followMl.l;
    const combinedFollowCloseW = followSpreadClose.w + followTotalClose.w + followMl.w;
    const combinedFollowCloseL = followSpreadClose.l + followTotalClose.l + followMl.l;

    return {
      totalGames: filteredGames.length,
      mlFav,
      spreadFav,
      totalOu,
      spreadEligible,
      spreadMoved,
      followSpreadOpen,
      followSpreadClose,
      followSpreadBig,
      totalEligible,
      totalMoved,
      followTotalOpen,
      followTotalClose,
      followTotalBig,
      mlEligible,
      mlMoved,
      followMl,
      followMlBig,
      totalDropUnder,
      totalRiseOver,
      spreadTowardFav,
      spreadTowardDog,
      flaggedMoves: flaggedMoves.sort((a, b) => b.magnitude - a.magnitude),
      excludedLateMoves,
      combinedFollowW,
      combinedFollowL,
      combinedFollowPct: pct(combinedFollowW, combinedFollowL),
      combinedFollowCloseW,
      combinedFollowCloseL,
      combinedFollowClosePct: pct(combinedFollowCloseW, combinedFollowCloseL),
    };
  }, [filteredGames]);

  const mlFavPct = pct(stats.mlFav.w, stats.mlFav.l);
  const spreadFavPct = pct(stats.spreadFav.w, stats.spreadFav.l);
  const overPct = pct(stats.totalOu.over, stats.totalOu.under);
  const underPct = pct(stats.totalOu.under, stats.totalOu.over);

  const followSpreadOpenPct = pct(stats.followSpreadOpen.w, stats.followSpreadOpen.l);
  const followSpreadClosePct = pct(stats.followSpreadClose.w, stats.followSpreadClose.l);
  const followTotalOpenPct = pct(stats.followTotalOpen.w, stats.followTotalOpen.l);
  const followTotalClosePct = pct(stats.followTotalClose.w, stats.followTotalClose.l);
  const followMlPct = pct(stats.followMl.w, stats.followMl.l);

  const totalDropPct = pct(stats.totalDropUnder.w, stats.totalDropUnder.l);
  const totalRisePct = pct(stats.totalRiseOver.w, stats.totalRiseOver.l);
  const spreadFavMovePct = pct(stats.spreadTowardFav.w, stats.spreadTowardFav.l);
  const spreadDogMovePct = pct(stats.spreadTowardDog.w, stats.spreadTowardDog.l);

  // Scan games in currentViewGames for flagged line moves:
  // - Upcoming games appear at the top, sorted chronologically by game start time
  // - Started (live) and completed (final) games automatically move to the bottom while remaining viewable
  // - Completed games are graded Win (green), Loss (red), or Push (neutral)
  const [alertStatusFilter, setAlertStatusFilter] = useState<"all" | "upcoming" | "live" | "final">("all");
  const [showAllAlerts, setShowAllAlerts] = useState(false);

  const { data: fadeData } = useFadePublicData();

  const liveAlerts = useMemo(() => {
    const nowMs = Date.now();
    const out: Array<{
      id: string;
      sport: string;
      matchup: string;
      market: "Total" | "Spread" | "Moneyline";
      moveDetail: string;
      recommendedBet: string;
      patternLabel: string;
      patternPct: number | null;
      patternRecord: string;
      hotPattern: boolean;
      severity: number;
      minsUntilStart: number | null;
      phase: "upcoming" | "live" | "final";
      outcome: "win" | "loss" | "push" | null;
      gameTimeIso: string | null;
      startMs: number;
      updatedAtIso: string | null;
      updatedAtMs: number;
      finalScoreText: string | null;
      isPre15mEligible: boolean;
      significantMove: boolean;
      movePct: number | null;
      heavyPublicPct: number | null;
      fadeBooster: string | null;
    }> = [];

    const checkFadeBooster = (sport: string, mktKey: "spread" | "total" | "moneyline", oppPublic: number | null | undefined): string | null => {
      if ((sport ?? "").toUpperCase() !== "NFL" || oppPublic == null || !fadeData?.guardrail?.active) return null;
      const hit = fadeData.guardrail.passingTiers
        .filter(t => t.market === mktKey && oppPublic >= t.threshold)
        .sort((a, b) => b.threshold - a.threshold)[0];
      return hit ? `Fade ${hit.threshold}%+ (${hit.allWinPct ?? "—"}%)` : null;
    };

    for (const g of currentViewGames || []) {
      if (sportFilter !== "All" && (g.sport ?? "").toUpperCase() !== sportFilter) continue;

      const st = (g.status ?? "").toLowerCase();
      const startMs = g.gameTime ? new Date(g.gameTime).getTime() : NaN;
      const minsUntilStart = Number.isFinite(startMs) ? Math.floor((startMs - nowMs) / 60000) : null;

      const isFinal =
        isFinalGame(g) ||
        st === "final" ||
        st === "complete" ||
        st === "closed";
      const isLive =
        !isFinal &&
        (st === "live" ||
          st === "inprogress" ||
          st === "in_progress" ||
          st === "active" ||
          (Number.isFinite(startMs) && startMs <= nowMs));
      const phase: "upcoming" | "live" | "final" = isFinal ? "final" : isLive ? "live" : "upcoming";
      const isPre15mEligible = phase === "upcoming" && (minsUntilStart === null || minsUntilStart >= 15);
      const finalScoreText =
        g.finalScore != null ? `${g.awayTeam} ${g.finalScore.away} – ${g.homeTeam} ${g.finalScore.home}` : null;

      // 1. Pre-game Total movement >= 1.0 pt
      const evalTotal =
        (isFinal || isLive) && g.pre15m?.verified && g.pre15m.total != null
          ? g.pre15m.total
          : g.total?.current;
      if (g.total?.open != null && evalTotal != null) {
        const delta = +(evalTotal - g.total.open).toFixed(1);
        if (Math.abs(delta) >= 1.0) {
          const isDrop = delta < 0;
          const pRec = isDrop ? stats.totalDropUnder : stats.totalRiseOver;
          const pPct = pct(pRec.w, pRec.l);
          const movePct =
            g.total.open !== 0
              ? Math.round((Math.abs(delta) / Math.abs(g.total.open)) * 1000) / 10
              : null;
          const significantMove = movePct != null && movePct > 5;
          const meetsHitRate = pPct != null && pPct >= 55;
          if (meetsHitRate || significantMove) {
            let outcome: "win" | "loss" | "push" | null = null;
            if (isFinal && g.finalScore != null) {
              const res = gradeTotalAt(g.finalScore.away, g.finalScore.home, evalTotal);
              const recSide = isDrop ? "under" : "over";
              outcome = res === "push" ? "push" : res === recSide ? "win" : "loss";
            }
            const updatedAtIso = g.pre15m?.totalTimestamp ?? g.currentInserted ?? g.openingInserted ?? null;
            const recTotPub = isDrop ? (g.total as any)?.underPublic : (g.total as any)?.overPublic;
            const oppTotPub = isDrop ? (g.total as any)?.overPublic : (g.total as any)?.underPublic;
            out.push({
              id: `${g.id}-live-tot`,
              sport: g.sport,
              matchup: `${g.awayTeam} @ ${g.homeTeam}`,
              market: "Total",
              moveDetail: `Total ${g.total.open} → ${evalTotal} (${delta > 0 ? `+${delta}` : delta} pts)`,
              recommendedBet: isDrop ? `BET UNDER ${evalTotal}` : `BET OVER ${evalTotal}`,
              patternLabel: isDrop ? "Total Drops → Under" : "Total Rises → Over",
              patternPct: pPct,
              patternRecord: `${pRec.w}-${pRec.l}`,
              hotPattern: (pPct ?? 0) >= 55 && pRec.w + pRec.l >= 3,
              severity: Math.abs(delta) + ((pPct ?? 0) >= 55 ? 2 : 0),
              minsUntilStart,
              phase,
              outcome,
              gameTimeIso: g.gameTime ?? null,
              startMs: Number.isFinite(startMs) ? startMs : Number.MAX_SAFE_INTEGER,
              updatedAtIso,
              updatedAtMs: updatedAtIso ? new Date(updatedAtIso).getTime() || 0 : 0,
              finalScoreText,
              isPre15mEligible,
              significantMove,
              movePct,
              heavyPublicPct: recTotPub != null && recTotPub >= 75 ? recTotPub : null,
              fadeBooster: checkFadeBooster(g.sport, "total", oppTotPub),
            });
          }
        }
      }

      // 2. Pre-game Spread movement >= 1.0 pt
      const evalSpread =
        (isFinal || isLive) && g.pre15m?.verified && g.pre15m.spread != null
          ? g.pre15m.spread
          : g.spread?.current;
      if (g.spread?.open != null && evalSpread != null) {
        const delta = +(evalSpread - g.spread.open).toFixed(1);
        if (Math.abs(delta) >= 1.0) {
          const moveDir: "away" | "home" = delta < 0 ? "away" : "home";
          const betTeam = moveDir === "away" ? g.awayTeam : g.homeTeam;
          const openTeamSp = moveDir === "away" ? g.spread.open : -g.spread.open;
          const curTeamSp = moveDir === "away" ? evalSpread : -evalSpread;
          const openFavSide: "away" | "home" = g.spread.open < 0 ? "away" : "home";
          const towardFav = moveDir === openFavSide;
          const pRec = towardFav ? stats.spreadTowardFav : stats.spreadTowardDog;
          const pPct = pct(pRec.w, pRec.l);
          const movePct =
            g.spread.open !== 0
              ? Math.round((Math.abs(delta) / Math.abs(g.spread.open)) * 1000) / 10
              : Math.abs(delta) >= 2.5
                ? 100
                : null;
          const significantMove = Math.abs(delta) >= 2.5 && (movePct == null || movePct > 5);
          const meetsHitRate = pPct != null && pPct >= 55;
          if (meetsHitRate || significantMove) {
            let outcome: "win" | "loss" | "push" | null = null;
            if (isFinal && g.finalScore != null) {
              const res = gradeSpreadAt(g.finalScore.away, g.finalScore.home, evalSpread);
              outcome = res === "push" ? "push" : res === moveDir ? "win" : "loss";
            }
            const updatedAtIso = g.pre15m?.spreadTimestamp ?? g.currentInserted ?? g.openingInserted ?? null;
            const recSpPub = moveDir === "away" ? (g.spread as any)?.awayPublic : (g.spread as any)?.homePublic;
            const oppSpPub = moveDir === "away" ? (g.spread as any)?.homePublic : (g.spread as any)?.awayPublic;
            out.push({
              id: `${g.id}-live-sp`,
              sport: g.sport,
              matchup: `${g.awayTeam} @ ${g.homeTeam}`,
              market: "Spread",
              moveDetail: `${betTeam} ${openTeamSp > 0 ? `+${openTeamSp}` : openTeamSp} → ${curTeamSp > 0 ? `+${curTeamSp}` : curTeamSp}`,
              recommendedBet: `BET ${betTeam} ${curTeamSp > 0 ? `+${curTeamSp}` : curTeamSp}`,
              patternLabel: towardFav ? "Spread Steam → Favorite" : "Spread Move → Underdog",
              patternPct: pPct,
              patternRecord: `${pRec.w}-${pRec.l}`,
              hotPattern: (pPct ?? 0) >= 55 && pRec.w + pRec.l >= 3,
              severity: Math.abs(delta) + ((pPct ?? 0) >= 55 ? 2 : 0),
              minsUntilStart,
              phase,
              outcome,
              gameTimeIso: g.gameTime ?? null,
              startMs: Number.isFinite(startMs) ? startMs : Number.MAX_SAFE_INTEGER,
              updatedAtIso,
              updatedAtMs: updatedAtIso ? new Date(updatedAtIso).getTime() || 0 : 0,
              finalScoreText,
              isPre15mEligible,
              significantMove,
              movePct,
              heavyPublicPct: recSpPub != null && recSpPub >= 75 ? recSpPub : null,
              fadeBooster: checkFadeBooster(g.sport, "spread", oppSpPub),
            });
          }
        }
      }

      // 3. Pre-game Moneyline steam >= 15 cents
      if (g.moneyline?.awayOpen != null && g.moneyline?.awayCurrent != null) {
        const shift = g.moneyline.awayCurrent - g.moneyline.awayOpen;
        if (Math.abs(shift) >= 15) {
          const towardAway = shift < 0;
          const moveDir: "away" | "home" = towardAway ? "away" : "home";
          const betTeam = towardAway ? g.awayTeam : g.homeTeam;
          const openMl = towardAway ? g.moneyline.awayOpen : g.moneyline.homeOpen;
          const curMl = towardAway ? g.moneyline.awayCurrent : g.moneyline.homeCurrent;
          const pPct = pct(stats.followMl.w, stats.followMl.l);
          const openProb = openMl != null ? americanToImpliedProb(openMl) : null;
          const curProb = curMl != null ? americanToImpliedProb(curMl) : null;
          const movePct =
            openProb != null && curProb != null
              ? Math.round(Math.abs(curProb - openProb) * 1000) / 10
              : null;
          const significantMove = movePct != null && movePct > 5;
          const meetsHitRate = pPct != null && pPct >= 55;
          if (meetsHitRate || significantMove) {
            let outcome: "win" | "loss" | "push" | null = null;
            if (isFinal && g.finalScore != null) {
              const res =
                g.grading?.mlResult ??
                (g.finalScore.away > g.finalScore.home
                  ? "away"
                  : g.finalScore.home > g.finalScore.away
                    ? "home"
                    : "tie");
              outcome = res === "tie" ? "push" : res === moveDir ? "win" : "loss";
            }
            const updatedAtIso = g.currentInserted ?? g.openingInserted ?? null;
            const recMlPub = moveDir === "away" ? (g.moneyline as any)?.awayPublic : (g.moneyline as any)?.homePublic;
            const oppMlPub = moveDir === "away" ? (g.moneyline as any)?.homePublic : (g.moneyline as any)?.awayPublic;
            out.push({
              id: `${g.id}-live-ml`,
              sport: g.sport,
              matchup: `${g.awayTeam} @ ${g.homeTeam}`,
              market: "Moneyline",
              moveDetail: `${betTeam} ML ${openMl != null && openMl > 0 ? `+${openMl}` : openMl} → ${curMl != null && curMl > 0 ? `+${curMl}` : curMl}`,
              recommendedBet: `BET ${betTeam} ML (${curMl != null && curMl > 0 ? `+${curMl}` : curMl})`,
              patternLabel: "Sharp Moneyline Steam",
              patternPct: pPct,
              patternRecord: `${stats.followMl.w}-${stats.followMl.l}`,
              hotPattern: (pPct ?? 0) >= 55 && stats.followMl.w + stats.followMl.l >= 3,
              severity: Math.abs(shift) / 15 + ((pPct ?? 0) >= 55 ? 1.5 : 0),
              minsUntilStart,
              phase,
              outcome,
              gameTimeIso: g.gameTime ?? null,
              startMs: Number.isFinite(startMs) ? startMs : Number.MAX_SAFE_INTEGER,
              updatedAtIso,
              updatedAtMs: updatedAtIso ? new Date(updatedAtIso).getTime() || 0 : 0,
              finalScoreText,
              isPre15mEligible,
              significantMove,
              movePct,
              heavyPublicPct: recMlPub != null && recMlPub >= 75 ? recMlPub : null,
              fadeBooster: checkFadeBooster(g.sport, "moneyline", oppMlPub),
            });
          }
        }
      }
    }

    const phaseRank: Record<"upcoming" | "live" | "final", number> = {
      upcoming: 0,
      live: 1,
      final: 2,
    };

    return out.sort((a, b) => {
      if (phaseRank[a.phase] !== phaseRank[b.phase]) {
        return phaseRank[a.phase] - phaseRank[b.phase];
      }
      if (a.phase === "final") {
        // Most recently finished games first at the bottom, ties by newest move
        if (b.startMs !== a.startMs) return b.startMs - a.startMs;
        return b.updatedAtMs - a.updatedAtMs;
      }
      // Upcoming & Live: soonest game start time first, ties by newest move
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      return b.updatedAtMs - a.updatedAtMs;
    });
  }, [currentViewGames, sportFilter, stats, fadeData]);

  // Combine alerts for the same game (Moneyline + Spread + Total) into one card per game.
  // liveAlerts is already sorted by phase/start time, so first-seen order preserves card ordering.
  const gameAlerts = useMemo(() => {
    const MARKET_ORDER: Record<string, number> = { Moneyline: 0, Spread: 1, Total: 2 };
    const groups = new Map<string, {
      id: string;
      sport: string;
      matchup: string;
      phase: "upcoming" | "live" | "final";
      startMs: number;
      gameTimeIso: string | null;
      minsUntilStart: number | null;
      finalScoreText: string | null;
      isPre15mEligible: boolean;
      updatedAtIso: string | null;
      updatedAtMs: number;
      bets: (typeof liveAlerts)[number][];
    }>();
    for (const a of liveAlerts) {
      const gameId = a.id.replace(/-live-(tot|sp|ml)$/, "");
      const existing = groups.get(gameId);
      if (!existing) {
        groups.set(gameId, {
          id: gameId,
          sport: a.sport,
          matchup: a.matchup,
          phase: a.phase,
          startMs: a.startMs,
          gameTimeIso: a.gameTimeIso,
          minsUntilStart: a.minsUntilStart,
          finalScoreText: a.finalScoreText,
          isPre15mEligible: a.isPre15mEligible,
          updatedAtIso: a.updatedAtIso,
          updatedAtMs: a.updatedAtMs,
          bets: [a],
        });
      } else {
        existing.bets.push(a);
        if (a.updatedAtMs > existing.updatedAtMs) {
          existing.updatedAtMs = a.updatedAtMs;
          existing.updatedAtIso = a.updatedAtIso;
        }
      }
    }
    return Array.from(groups.values()).map(g => {
      const bets = [...g.bets].sort((x, y) => (MARKET_ORDER[x.market] ?? 9) - (MARKET_ORDER[y.market] ?? 9));
      const w = bets.filter(b => b.outcome === "win").length;
      const l = bets.filter(b => b.outcome === "loss").length;
      const p = bets.filter(b => b.outcome === "push").length;
      let outcome: "win" | "loss" | "push" | "split" | null = null;
      if (g.phase === "final" && w + l + p > 0) {
        if (w > 0 && l === 0) outcome = "win";
        else if (l > 0 && w === 0) outcome = "loss";
        else if (w === 0 && l === 0) outcome = "push";
        else outcome = "split";
      }
      return {
        ...g,
        bets,
        record: { w, l, p },
        outcome,
        hotPattern: bets.some(b => b.hotPattern),
        significantMove: bets.some(b => b.significantMove),
      };
    });
  }, [liveAlerts]);

  const alertCounts = useMemo(() => {
    let upcoming = 0;
    let live = 0;
    let final = 0;
    for (const g of gameAlerts) {
      if (g.phase === "upcoming") upcoming++;
      else if (g.phase === "live") live++;
      else final++;
    }
    return { all: gameAlerts.length, upcoming, live, final, bets: liveAlerts.length };
  }, [gameAlerts, liveAlerts]);

  const filteredGameAlerts = useMemo(() => {
    const base =
      alertStatusFilter === "all"
        ? gameAlerts
        : gameAlerts.filter(g => g.phase === alertStatusFilter);
    return showAllAlerts ? base : base.slice(0, 12);
  }, [gameAlerts, alertStatusFilter, showAllAlerts]);

  const totalFilteredAlertsCount = useMemo(() => {
    return alertStatusFilter === "all"
      ? gameAlerts.length
      : gameAlerts.filter(g => g.phase === alertStatusFilter).length;
  }, [gameAlerts, alertStatusFilter]);

  const upcomingPre15mGames = useMemo(
    () => gameAlerts.filter(g => g.isPre15mEligible),
    [gameAlerts],
  );

  const MARKET_SHORT: Record<string, string> = { Moneyline: "ML", Spread: "Spread", Total: "Total" };
  const fmtBetForNotify = (b: (typeof liveAlerts)[number]) =>
    `${MARKET_SHORT[b.market] ?? b.market} (${b.recommendedBet.replace(/^BET\s+/, "")})`;

  const [flaggedFilter, setFlaggedFilter] = useState<"all" | "win" | "loss">("all");
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("ciq_line_move_alerts") === "1";
    } catch {
      return false;
    }
  });
  const [alertStatusNote, setAlertStatusNote] = useState<string>("");

  const isIosDevice = useMemo(() => {
    if (typeof navigator === "undefined") return false;
    return /iPhone|iPad|iPod/i.test(navigator.userAgent);
  }, []);

  const isStandalonePwa = useMemo(() => {
    if (typeof window === "undefined") return false;
    return (
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as any)?.standalone === true
    );
  }, []);

  // Register Service Worker so iPhone Home Screen PWA & desktop notifications work reliably
  useEffect(() => {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  const dispatchNativeNotification = async (title: string, body: string) => {
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && "showNotification" in reg) {
          await reg.showNotification(title, {
            body,
            tag: "ciq-line-move-alert",
            data: { url: "/#/line-movement" },
          });
          return true;
        }
      }
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification(title, { body });
        return true;
      }
    } catch {
      // Fallback handled by UI banner
    }
    return false;
  };

  const toggleBrowserAlerts = async () => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      setAlertStatusNote("");
      try { localStorage.removeItem("ciq_line_move_alerts"); } catch {}
      return;
    }

    // iPhone Safari (not yet added to Home Screen) requires PWA install for iOS lock-screen push
    if (isIosDevice && !isStandalonePwa) {
      setAlertsEnabled(true);
      try { localStorage.setItem("ciq_line_move_alerts", "1"); } catch {}
      setAlertStatusNote(
        "In-app alerts enabled. For iPhone lock-screen notifications, tap Share → Add to Home Screen in Safari, open Clubhouse IQ from your Home Screen, and tap Notify Me again."
      );
      return;
    }

    if (typeof window !== "undefined" && "Notification" in window) {
      try {
        const perm = await Notification.requestPermission();
        if (perm === "granted") {
          setAlertsEnabled(true);
          try { localStorage.setItem("ciq_line_move_alerts", "1"); } catch {}
          setAlertStatusNote(
            isIosDevice
              ? "iPhone Home Screen notifications active — you will be alerted when flagged pre-game moves appear."
              : "Browser notifications active — you will be alerted when flagged pre-game moves appear."
          );
          if (upcomingPre15mGames.length > 0) {
            const top = upcomingPre15mGames[0];
            const topBets =
              top.bets.length > 1
                ? `${top.bets.length} bets: ${top.bets.map(fmtBetForNotify).join(", ")}`
                : top.bets[0].recommendedBet;
            await dispatchNativeNotification(
              "Clubhouse IQ — Pre-Game Line Move Alert",
              `${upcomingPre15mGames.length} game(s) flagged. Top: ${top.matchup} — ${topBets}`
            );
          }
          return;
        } else if (perm === "denied") {
          setAlertStatusNote("Notifications are blocked in browser/iPhone Settings. Enable notifications for Clubhouse IQ to receive push alerts.");
          return;
        }
      } catch {
        // Fallback below
      }
    }

    setAlertsEnabled(true);
    try { localStorage.setItem("ciq_line_move_alerts", "1"); } catch {}
    setAlertStatusNote("In-app move alerts enabled.");
  };

  const flaggedWinsCount = stats.flaggedMoves.filter(m => m.result === "win").length;
  const flaggedLossesCount = stats.flaggedMoves.filter(m => m.result === "loss").length;
  const visibleFlaggedMoves = stats.flaggedMoves
    .filter(m => flaggedFilter === "all" || m.result === flaggedFilter)
    .slice(0, 12);

  return (
    <section
      className="bg-card border border-border rounded-xl overflow-hidden"
      data-testid="line-movement-analytics"
    >
      {/* Header Bar */}
      <div className={`px-4 py-3 ${expanded ? "border-b border-border/70" : ""} flex items-center justify-between gap-2 flex-wrap`}>
        <div
          className="flex items-center gap-2 cursor-pointer select-none flex-1 min-w-0"
          onClick={() => setExpanded(e => !e)}
          data-testid="analytics-drawer-toggle"
        >
          <BarChart2 size={16} className="text-primary" />
          <div>
            <h2 className="text-sm font-extrabold text-foreground">
              Bet Hit Rates &amp; Follow-the-Movement Analytics
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Tracks favorite hit rates across ML, Spread &amp; O/U plus whether following pre-game line movement won.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {expanded && (
          <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
            <button
              onClick={() => setScope("7d")}
              data-testid="analytics-scope-7d"
              className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                scope === "7d" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              7-Day Rollup
            </button>
            <button
              onClick={() => setScope("view")}
              data-testid="analytics-scope-view"
              className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                scope === "view" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Current View
            </button>
          </div>
          )}
          <button
            onClick={() => setExpanded(e => !e)}
            className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            aria-label="Toggle analytics panel"
            data-testid="analytics-drawer-chevron"
          >
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-4">
          {/* Sport Filter Pills inside Analytics */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap" data-testid="analytics-sport-filter">
              {SPORT_TABS.map(s => (
                <button
                  key={s}
                  onClick={() => setSportFilter(s)}
                  data-testid={`analytics-sport-${s.toLowerCase()}`}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    sportFilter === s
                      ? "bg-primary/15 text-primary border-primary/40"
                      : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
                  }`}
                >
                  {s === "All" ? "All Sports" : `${SPORT_EMOJI[s]} ${s}`}
                  <span className="ml-1 text-[10px] font-mono opacity-75">({sportCounts[s] ?? 0})</span>
                </button>
              ))}
            </div>
            <span className="text-[11px] font-mono text-muted-foreground">
              {scope === "7d" && isLoading
                ? "Loading 7-day sample..."
                : `${stats.totalGames} graded game${stats.totalGames !== 1 ? "s" : ""} analyzed`}
            </span>
          </div>

                {/* Live Move Alerts (top of section) — Upcoming by Start Time + Started/Final at Bottom */}
                <div
                  className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2.5"
                  data-testid="live-move-alerts"
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center flex-wrap gap-2">
                      <Bell size={14} className={alertCounts.upcoming > 0 ? "text-amber-400" : "text-muted-foreground"} />
                      <p className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                        Live Move Alerts ({alertCounts.upcoming} Upcoming{alertCounts.live > 0 ? ` · ${alertCounts.live} Live` : ""}{alertCounts.final > 0 ? ` · ${alertCounts.final} Final` : ""}{alertCounts.bets > alertCounts.all ? ` · ${alertCounts.bets} Bets` : ""})
                      </p>
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-sky-500/35 bg-sky-500/10 text-sky-300">
                        ≥55% bet-type hit rate or &gt;5% move
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={toggleBrowserAlerts}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1.5 transition-colors ${
                        alertsEnabled
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/40"
                          : "bg-card text-foreground border-border hover:bg-accent"
                      }`}
                      data-testid="btn-toggle-move-alerts"
                    >
                      <Bell size={12} />
                      {alertsEnabled ? "Move Alerts Active" : "Notify Me on Flagged Moves"}
                    </button>
                  </div>

                  {/* Status filter pills by game start lifecycle */}
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center flex-wrap gap-1.5" data-testid="alert-status-filters">
                      {(
                        [
                          { id: "all", label: `All (${alertCounts.all})` },
                          { id: "upcoming", label: `Upcoming (${alertCounts.upcoming})` },
                          { id: "live", label: `Live (${alertCounts.live})` },
                          { id: "final", label: `Final (${alertCounts.final})` },
                        ] as const
                      ).map(tab => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setAlertStatusFilter(tab.id);
                            setShowAllAlerts(false);
                          }}
                          data-testid={`alert-filter-${tab.id}`}
                          className={`px-2.5 py-1 rounded-md text-[10px] font-bold border transition-colors ${
                            alertStatusFilter === tab.id
                              ? "bg-primary/20 text-primary border-primary/50"
                              : "bg-card/70 text-muted-foreground border-border/70 hover:text-foreground"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Color legend explaining Hot Pattern, Significant Move, Won, Lost */}
                  <div
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground"
                    data-testid="alert-color-legend"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm border border-amber-500/70 bg-amber-500/25 inline-block" />
                      <strong className="text-amber-300">Yellow:</strong> Hot Pattern (≥55%, 3+ games)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm border border-violet-500/70 bg-violet-500/25 inline-block" />
                      <strong className="text-violet-400">Purple:</strong> Significant Move (&gt;5% override)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm border border-emerald-500/70 bg-emerald-500/25 inline-block" />
                      <strong className="text-emerald-400">Green:</strong> Final — Bet Won
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm border border-rose-500/70 bg-rose-500/25 inline-block" />
                      <strong className="text-rose-400">Red:</strong> Final — Bet Lost
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm border border-slate-400/70 bg-slate-500/25 inline-block" />
                      <strong className="text-slate-600">Gray:</strong> Split — multi-bet game with wins &amp; losses
                    </span>
                  </div>

                  {alertStatusNote && (
                    <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-300 leading-relaxed">
                      {alertStatusNote}
                    </div>
                  )}

                  {filteredGameAlerts.length === 0 ? (
                    <div className="rounded-lg border border-border/60 bg-card/50 px-3 py-2.5 text-[11px] text-muted-foreground flex items-center gap-2">
                      <AlertTriangle size={13} className="shrink-0" />
                      {alertStatusFilter === "all"
                        ? "No games in this slate currently meet the ≥55% bet-type hit-rate cutoff or the >5% significant-movement override. Switch slates or check back as lines move."
                        : `No ${alertStatusFilter} move alerts meet the ≥55% hit-rate or >5% move threshold in this slate.`}
                    </div>
                  ) : (() => {
                    const nowRenderMs = Date.now();
                    const MARKET_LABEL: Record<string, string> = { Moneyline: "ML", Spread: "Spread", Total: "Total" };

                    const renderBetRow = (b: (typeof liveAlerts)[number], multi: boolean) => {
                      const isWin = b.phase === "final" && b.outcome === "win";
                      const isLoss = b.phase === "final" && b.outcome === "loss";
                      const isPush = b.phase === "final" && b.outcome === "push";
                      const isSigOverride = b.significantMove && (b.patternPct == null || b.patternPct < 55);
                      const rowStyle = !multi
                        ? ""
                        : isWin
                          ? "border-emerald-500/50 bg-emerald-500/10"
                          : isLoss
                            ? "border-rose-500/50 bg-rose-500/10"
                            : isPush
                              ? "border-slate-500/40 bg-slate-500/10"
                              : "border-border/60 bg-background/40";
                      const betPillStyle = isWin
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/50"
                        : isLoss
                          ? "bg-rose-500/20 text-rose-300 border border-rose-500/50"
                          : isPush
                            ? "bg-slate-500/20 text-slate-300 border border-slate-500/40"
                            : isSigOverride
                              ? "bg-violet-500/20 text-violet-300 border border-violet-500/45"
                              : b.hotPattern
                                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                                : "bg-primary/15 text-primary border border-primary/30";
                      return (
                        <div
                          key={b.id}
                          data-testid="alert-bet-row"
                          data-market={b.market}
                          data-outcome={b.outcome ?? "pending"}
                          className={multi ? `rounded-md border px-2.5 py-2 space-y-1 ${rowStyle}` : "space-y-1.5"}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <span
                                data-testid="alert-bet-type"
                                className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-foreground/10 text-foreground border border-border shrink-0"
                              >
                                {MARKET_LABEL[b.market] ?? b.market}
                              </span>
                              {isWin && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 inline-flex items-center gap-0.5 shrink-0">
                                  <CheckCircle size={10} /> Won
                                </span>
                              )}
                              {isLoss && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-300 border border-rose-500/50 inline-flex items-center gap-0.5 shrink-0">
                                  <XCircle size={10} /> Lost
                                </span>
                              )}
                              {isPush && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-slate-500/25 text-slate-300 border border-slate-500/40 shrink-0">
                                  Push
                                </span>
                              )}
                              {b.significantMove && (
                                <span
                                  data-testid="badge-significant-move"
                                  className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/45 shrink-0"
                                >
                                  Significant Move{b.movePct != null ? ` (${b.movePct.toFixed(1)}%)` : ""}
                                </span>
                              )}
                              {b.phase === "upcoming" && b.hotPattern && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0">
                                  Hot Pattern
                                </span>
                              )}
                              {b.heavyPublicPct != null && (
                                <span
                                  data-testid="badge-heavy-public"
                                  className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 border border-amber-500/45 shrink-0"
                                  title="75%+ of public tickets are on this side (warning flag only — not downgraded)"
                                >
                                  Heavy Public Side ({b.heavyPublicPct}% tix)
                                </span>
                              )}
                              {b.fadeBooster && (
                                <span
                                  data-testid="badge-fade-booster"
                                  className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 border border-emerald-500/45 shrink-0"
                                >
                                  {b.fadeBooster}
                                </span>
                              )}
                            </div>
                            <span className={`text-[10px] font-extrabold font-mono px-2 py-0.5 rounded shrink-0 ${betPillStyle}`}>
                              {b.recommendedBet}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-muted-foreground flex-wrap">
                            <span>{b.moveDetail}</span>
                            <span className={b.hotPattern ? "text-emerald-400 font-bold" : ""}>
                              {b.patternLabel}: <span className="whitespace-nowrap">{fmtPct(b.patternPct)} ({b.patternRecord})</span>
                            </span>
                          </div>
                        </div>
                      );
                    };

                    const renderGameCard = (g: (typeof gameAlerts)[number]) => {
                      const multi = g.bets.length > 1;
                      const single = g.bets[0];
                      const singleSigOverride = !multi && single.significantMove && (single.patternPct == null || single.patternPct < 55);
                      const cardStyle =
                        g.outcome === "win"
                          ? "border-emerald-500/60 bg-emerald-500/10"
                          : g.outcome === "loss"
                            ? "border-rose-500/60 bg-rose-500/10"
                            : g.outcome === "push"
                              ? "border-slate-500/50 bg-slate-500/10"
                              : g.outcome === "split"
                                ? "border-slate-500/70 bg-slate-500/5"
                                : g.phase === "live"
                                  ? "border-sky-500/45 bg-sky-500/5"
                                  : singleSigOverride
                                    ? "border-violet-500/50 bg-violet-500/5"
                                    : g.hotPattern
                                      ? "border-amber-500/45 bg-amber-500/5"
                                      : g.significantMove
                                        ? "border-violet-500/50 bg-violet-500/5"
                                        : "border-border bg-card/80";
                      const updatedStamp = fmtDateTime(g.updatedAtIso);
                      const updatedAge = fmtRelativeAge(g.updatedAtIso, nowRenderMs);
                      const startStamp = fmtDateTime(g.gameTimeIso);
                      const betTypes = g.bets.map(b => MARKET_LABEL[b.market] ?? b.market).join(" + ");
                      const { w, l, p } = g.record;

                      return (
                        <div
                          key={g.id}
                          data-testid={`move-alert-card-${g.phase}`}
                          data-outcome={g.outcome ?? "pending"}
                          data-bet-count={g.bets.length}
                          data-significant={g.significantMove ? "true" : "false"}
                          className={`rounded-lg border p-3 space-y-2 transition-colors ${cardStyle}`}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-extrabold text-foreground truncate">
                                {SPORT_EMOJI[g.sport] ?? ""} {g.matchup}
                              </span>
                              {g.phase === "live" && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 shrink-0">
                                  Live
                                </span>
                              )}
                              {multi && g.phase === "final" && g.outcome === "win" && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 inline-flex items-center gap-0.5 shrink-0">
                                  <CheckCircle size={10} /> All Won {w}-{l}{p > 0 ? `-${p}` : ""}
                                </span>
                              )}
                              {multi && g.phase === "final" && g.outcome === "loss" && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-300 border border-rose-500/50 inline-flex items-center gap-0.5 shrink-0">
                                  <XCircle size={10} /> All Lost {w}-{l}{p > 0 ? `-${p}` : ""}
                                </span>
                              )}
                              {multi && g.outcome === "split" && (
                                <span
                                  data-testid="badge-split"
                                  className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-slate-700 text-white border border-slate-600 shrink-0"
                                >
                                  Split {w}-{l}{p > 0 ? `-${p}` : ""}
                                </span>
                              )}
                            </div>
                            {multi && (
                              <span
                                data-testid="badge-bet-count"
                                className="text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/35 shrink-0"
                              >
                                {g.bets.length} Bets · {betTypes}
                              </span>
                            )}
                          </div>

                          <div className={multi ? "space-y-1.5" : ""}>
                            {g.bets.map(b => renderBetRow(b, multi))}
                          </div>

                          {/* Date/time stamps row: latest move timestamp + game start / final score */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/40 text-[10px] font-mono text-muted-foreground flex-wrap">
                            <span className="inline-flex items-center gap-1" data-testid="alert-timestamp">
                              <Clock size={10} className="shrink-0 opacity-75" />
                              {updatedStamp ? (
                                <>
                                  {multi ? "Latest alert" : "Alert"}: {updatedStamp}
                                  {updatedAge ? ` (${updatedAge})` : ""}
                                </>
                              ) : startStamp ? (
                                <>Posted: {startStamp}</>
                              ) : (
                                <>Timestamp pending</>
                              )}
                            </span>
                            <span data-testid="alert-game-time">
                              {g.phase === "final" ? (
                                <span className="text-foreground/85 font-semibold">
                                  Final{g.finalScoreText ? ` · ${g.finalScoreText}` : ""}
                                  {startStamp ? ` · ${startStamp}` : ""}
                                </span>
                              ) : g.phase === "live" ? (
                                <span className="text-sky-300 font-semibold">
                                  In Progress{startStamp ? ` · Started ${startStamp}` : ""}
                                </span>
                              ) : (
                                <>
                                  {startStamp ? `Starts ${startStamp}` : ""}
                                  {g.minsUntilStart != null && g.minsUntilStart > 0
                                    ? `${startStamp ? " · " : ""}${fmtMinsBefore(g.minsUntilStart)?.replace(" pre-game", "")} out`
                                    : ""}
                                </>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    };

                    const upcomingCards = filteredGameAlerts.filter(g => g.phase === "upcoming");
                    const startedOrFinalCards = filteredGameAlerts.filter(g => g.phase !== "upcoming");

                    return (
                      <div className="space-y-3">
                        {upcomingCards.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 items-start" data-testid="alerts-upcoming-grid">
                            {upcomingCards.map(renderGameCard)}
                          </div>
                        )}

                        {startedOrFinalCards.length > 0 && (
                          <div className="space-y-2" data-testid="alerts-started-section">
                            {upcomingCards.length > 0 && (
                              <div className="flex items-center gap-2 pt-1">
                                <span className="h-px flex-1 bg-border/60" />
                                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                  Started &amp; Completed Games ({startedOrFinalCards.length})
                                </span>
                                <span className="h-px flex-1 bg-border/60" />
                              </div>
                            )}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 items-start" data-testid="alerts-started-grid">
                              {startedOrFinalCards.map(renderGameCard)}
                            </div>
                          </div>
                        )}

                        {totalFilteredAlertsCount > 12 && (
                          <div className="flex justify-center pt-1">
                            <button
                              type="button"
                              onClick={() => setShowAllAlerts(v => !v)}
                              className="px-3 py-1 rounded-md text-[11px] font-bold border border-border bg-card/80 text-muted-foreground hover:text-foreground transition-colors"
                            >
                              {showAllAlerts
                                ? "Show fewer games"
                                : `Show all ${totalFilteredAlertsCount} games`}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

          {scope === "7d" && isLoading && stats.totalGames === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              Aggregating the past 7 days of completed games and pre-game line movements...
            </div>
          ) : stats.totalGames === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
              No completed games found for {sportFilter === "All" ? "this view" : sportFilter}. Switch to 7-Day Rollup or another sport to inspect hit rates.
            </div>
          ) : (
            <>
              {/* PART A: Bet Type Hit Rates (Opening Favorite + Over/Under) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3" data-testid="bet-type-hit-rates">
                {/* Moneyline Favorite */}
                <div className="rounded-xl border border-border/80 bg-background/60 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-foreground/70">Moneyline (Fav)</span>
                    <span className={`text-sm font-black font-mono ${(mlFavPct ?? 0) >= 50 ? "text-emerald-400" : "text-red-400"}`}>
                      {fmtPct(mlFavPct)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-emerald-400 font-bold">{stats.mlFav.w} Won</span>
                    <span className="text-red-400 font-bold">{stats.mlFav.l} Lost</span>
                  </div>
                  <div className="h-2 rounded-full bg-red-500/20 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full transition-all"
                      style={{ width: `${mlFavPct ?? 0}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Opening moneyline favorites outright record
                  </p>
                </div>

                {/* Spread Favorite */}
                <div className="rounded-xl border border-border/80 bg-background/60 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-foreground/70">Spread (Fav ATS)</span>
                    <span className={`text-sm font-black font-mono ${(spreadFavPct ?? 0) >= 52.4 ? "text-emerald-400" : (spreadFavPct ?? 0) >= 48 ? "text-amber-400" : "text-red-400"}`}>
                      {fmtPct(spreadFavPct)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-emerald-400 font-bold">{stats.spreadFav.w} Covered</span>
                    <span className="text-red-400 font-bold">{stats.spreadFav.l} Missed</span>
                    {stats.spreadFav.p > 0 && <span className="text-amber-400">{stats.spreadFav.p} Push</span>}
                  </div>
                  <div className="h-2 rounded-full bg-red-500/20 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full transition-all"
                      style={{ width: `${spreadFavPct ?? 0}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Opening favorite vs. opening spread (52.4% breakeven)
                  </p>
                </div>

                {/* Over / Under */}
                <div className="rounded-xl border border-border/80 bg-background/60 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-foreground/70">Over / Under (Open)</span>
                    <span className="text-xs font-black font-mono text-foreground">
                      O {fmtPct(overPct)} · U {fmtPct(underPct)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-emerald-400 font-bold">{stats.totalOu.over} Over</span>
                    <span className="text-sky-400 font-bold">{stats.totalOu.under} Under</span>
                    {stats.totalOu.p > 0 && <span className="text-amber-400">{stats.totalOu.p} Push</span>}
                  </div>
                  <div className="h-2 rounded-full bg-sky-500/35 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full transition-all"
                      style={{ width: `${overPct ?? 50}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Combined final score vs. original opening total
                  </p>
                </div>
              </div>

              {/* PART B: Pre-Game Movement & Follow-the-Movement Analytical Breakdown */}
              <div className="rounded-xl border border-primary/25 bg-primary/[0.03] p-3.5 space-y-3" data-testid="follow-movement-analytics">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <TrendingUp size={15} className="text-primary" />
                    <div>
                      <h3 className="text-xs font-extrabold text-foreground uppercase tracking-wide">
                        Pre-Game Line Movement — Did Following the Move Hit?
                      </h3>
                      <p className="text-[11px] text-muted-foreground">
                        Measures how often lines moved before start and the win rate if you bet in the direction of the movement.
                      </p>
                    </div>
                  </div>
                  {stats.combinedFollowPct != null && (
                    <div
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold border ${
                        stats.combinedFollowPct >= 52.4
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/35"
                          : stats.combinedFollowPct >= 48
                            ? "bg-amber-500/15 text-amber-400 border-amber-500/35"
                            : "bg-red-500/15 text-red-400 border-red-500/35"
                      }`}
                    >
                      {stats.combinedFollowPct >= 52.4 ? <CheckCircle size={12} /> : <Activity size={12} />}
                      Follow-Move Overall (Open): {stats.combinedFollowW}-{stats.combinedFollowL} ({fmtPct(stats.combinedFollowPct)})
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Follow Spread Movement */}
                  <div className="rounded-lg border border-border/70 bg-card/80 p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-foreground">Spread Movement</span>
                      <span className="text-[10px] font-mono text-muted-foreground">
                        Moved: {stats.spreadMoved}/{stats.spreadEligible} ({stats.spreadEligible ? Math.round((stats.spreadMoved / stats.spreadEligible) * 100) : 0}%)
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-muted-foreground">Follow Move (at Open):</span>
                      <span className={`text-xs font-extrabold font-mono ${(followSpreadOpenPct ?? 0) >= 52.4 ? "text-emerald-400" : "text-foreground"}`}>
                        {stats.followSpreadOpen.w}-{stats.followSpreadOpen.l}{stats.followSpreadOpen.p ? `-${stats.followSpreadOpen.p}` : ""} ({fmtPct(followSpreadOpenPct)})
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-muted-foreground">Follow Move (at Close):</span>
                      <span className={`text-xs font-bold font-mono ${(followSpreadClosePct ?? 0) >= 52.4 ? "text-emerald-400" : "text-foreground/80"}`}>
                        {stats.followSpreadClose.w}-{stats.followSpreadClose.l}{stats.followSpreadClose.p ? `-${stats.followSpreadClose.p}` : ""} ({fmtPct(followSpreadClosePct)})
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between pt-1 border-t border-border/50 text-[10px] text-muted-foreground">
                      <span>Big Moves (≥1.5 pts):</span>
                      <span className="font-mono font-bold text-foreground">
                        {stats.followSpreadBig.w}-{stats.followSpreadBig.l} ({fmtPct(pct(stats.followSpreadBig.w, stats.followSpreadBig.l))})
                      </span>
                    </div>
                  </div>

                  {/* Follow Total Movement */}
                  <div className="rounded-lg border border-border/70 bg-card/80 p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-foreground">Total (O/U) Movement</span>
                      <span className="text-[10px] font-mono text-muted-foreground">
                        Moved: {stats.totalMoved}/{stats.totalEligible} ({stats.totalEligible ? Math.round((stats.totalMoved / stats.totalEligible) * 100) : 0}%)
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-muted-foreground">Follow Move (at Open):</span>
                      <span className={`text-xs font-extrabold font-mono ${(followTotalOpenPct ?? 0) >= 52.4 ? "text-emerald-400" : "text-foreground"}`}>
                        {stats.followTotalOpen.w}-{stats.followTotalOpen.l}{stats.followTotalOpen.p ? `-${stats.followTotalOpen.p}` : ""} ({fmtPct(followTotalOpenPct)})
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-muted-foreground">Follow Move (at Close):</span>
                      <span className={`text-xs font-bold font-mono ${(followTotalClosePct ?? 0) >= 52.4 ? "text-emerald-400" : "text-foreground/80"}`}>
                        {stats.followTotalClose.w}-{stats.followTotalClose.l}{stats.followTotalClose.p ? `-${stats.followTotalClose.p}` : ""} ({fmtPct(followTotalClosePct)})
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between pt-1 border-t border-border/50 text-[10px] text-muted-foreground">
                      <span>Big Moves (≥1.5 pts):</span>
                      <span className="font-mono font-bold text-foreground">
                        {stats.followTotalBig.w}-{stats.followTotalBig.l} ({fmtPct(pct(stats.followTotalBig.w, stats.followTotalBig.l))})
                      </span>
                    </div>
                  </div>

                  {/* Follow Moneyline Movement */}
                  <div className="rounded-lg border border-border/70 bg-card/80 p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-foreground">Moneyline Steam (≥10¢)</span>
                      <span className="text-[10px] font-mono text-muted-foreground">
                        Moved: {stats.mlMoved}/{stats.mlEligible} ({stats.mlEligible ? Math.round((stats.mlMoved / stats.mlEligible) * 100) : 0}%)
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-muted-foreground">Follow ML Move:</span>
                      <span className={`text-xs font-extrabold font-mono ${(followMlPct ?? 0) >= 55 ? "text-emerald-400" : "text-foreground"}`}>
                        {stats.followMl.w}-{stats.followMl.l} ({fmtPct(followMlPct)})
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-muted-foreground">Sharp ML Move (≥20¢):</span>
                      <span className="text-xs font-bold font-mono text-foreground/80">
                        {stats.followMlBig.w}-{stats.followMlBig.l} ({fmtPct(pct(stats.followMlBig.w, stats.followMlBig.l))})
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between pt-1 border-t border-border/50 text-[10px] text-muted-foreground">
                      <span>Combined at Closing Line:</span>
                      <span className="font-mono font-bold text-foreground">
                        {stats.combinedFollowCloseW}-{stats.combinedFollowCloseL} ({fmtPct(stats.combinedFollowClosePct)})
                      </span>
                    </div>
                  </div>
                </div>

                {/* Common Winning Movement Themes (Directional Edge Tracker) */}
                <div className="pt-2 border-t border-border/60 space-y-2.5" data-testid="winning-movement-themes">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                      <Flame size={13} className="text-amber-400" />
                      Common Winning Movement Themes (Closing Line Results)
                    </p>
                    <span className="text-[10px] text-muted-foreground">
                      Flags directional pre-game moves beating 52.4% breakeven
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {[
                      {
                        label: "Total Drops → Under",
                        desc: "e.g. 49 → 43, Under hits",
                        rec: stats.totalDropUnder,
                        winPct: totalDropPct,
                      },
                      {
                        label: "Total Rises → Over",
                        desc: "e.g. 43 → 47, Over hits",
                        rec: stats.totalRiseOver,
                        winPct: totalRisePct,
                      },
                      {
                        label: "Spread Steam → Fav",
                        desc: "Line moves toward favorite",
                        rec: stats.spreadTowardFav,
                        winPct: spreadFavMovePct,
                      },
                      {
                        label: "Spread Move → Dog",
                        desc: "Line moves toward underdog",
                        rec: stats.spreadTowardDog,
                        winPct: spreadDogMovePct,
                      },
                    ].map(theme => {
                      const isHot = (theme.winPct ?? 0) >= 55 && theme.rec.w + theme.rec.l >= 3;
                      return (
                        <div
                          key={theme.label}
                          className={`rounded-lg border p-2.5 space-y-1 ${
                            isHot ? "border-emerald-500/40 bg-emerald-500/5" : "border-border/70 bg-card/60"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-bold text-foreground truncate">{theme.label}</span>
                            {isHot && (
                              <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 shrink-0">
                                WINNING THEME
                              </span>
                            )}
                          </div>
                          <div className="flex items-baseline justify-between">
                            <span className={`text-sm font-black font-mono ${isHot ? "text-emerald-400" : "text-foreground"}`}>
                              {fmtPct(theme.winPct)}
                            </span>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              {theme.rec.w}-{theme.rec.l}{theme.rec.p ? `-${theme.rec.p}` : ""}
                            </span>
                          </div>
                          <p className="text-[10px] text-muted-foreground">{theme.desc}</p>
                        </div>
                      );
                    })}
                  </div>

                  {/* Recent Flagged Moves — BOTH Wins & Losses (Verified ≥15m Pre-Game) */}
                  {stats.flaggedMoves.length > 0 && (
                    <div className="space-y-2" data-testid="flagged-moves-log">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center flex-wrap gap-2">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            Flagged Pre-Game Moves ({scope === "7d" ? "Past 7 Days" : "Current View"}) —{" "}
                            <span className="text-emerald-400">{flaggedWinsCount} Won</span> ·{" "}
                            <span className="text-red-400">{flaggedLossesCount} Lost</span>
                          </p>
                          <span
                            className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-sky-500/35 bg-sky-500/10 text-sky-300"
                            data-testid="verified-15m-badge"
                          >
                            Verified ≥15m before start
                            {stats.excludedLateMoves > 0 ? ` (${stats.excludedLateMoves} late <15m excluded)` : ""}
                          </span>
                        </div>
                        <div className="inline-flex rounded-md border border-border bg-card p-0.5 text-[10px] font-bold">
                          <button
                            type="button"
                            onClick={() => setFlaggedFilter("all")}
                            className={`px-2 py-0.5 rounded ${flaggedFilter === "all" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                            data-testid="flagged-filter-all"
                          >
                            All ({stats.flaggedMoves.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setFlaggedFilter("win")}
                            className={`px-2 py-0.5 rounded ${flaggedFilter === "win" ? "bg-emerald-600 text-white" : "text-muted-foreground hover:text-foreground"}`}
                            data-testid="flagged-filter-win"
                          >
                            Wins ({flaggedWinsCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => setFlaggedFilter("loss")}
                            className={`px-2 py-0.5 rounded ${flaggedFilter === "loss" ? "bg-red-600 text-white" : "text-muted-foreground hover:text-foreground"}`}
                            data-testid="flagged-filter-loss"
                          >
                            Losses ({flaggedLossesCount})
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                        {visibleFlaggedMoves.map(item => (
                          <div
                            key={item.id}
                            className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] ${
                              item.result === "win"
                                ? "border-emerald-500/25 bg-emerald-500/5"
                                : "border-red-500/25 bg-red-500/5"
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-foreground truncate">
                                {SPORT_EMOJI[item.sport] ?? ""} {item.matchup}
                              </p>
                              <p className="text-[10px] font-mono text-muted-foreground truncate">
                                {item.market}: {item.moveLabel}
                                {item.verified15m && item.minsBefore != null ? ` · ${fmtMinsBefore(item.minsBefore)}` : ""}
                              </p>
                            </div>
                            <span
                              className={`text-[10px] font-extrabold font-mono px-2 py-0.5 rounded border shrink-0 ${
                                item.result === "win"
                                  ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                                  : "bg-red-500/15 text-red-400 border-red-500/30"
                              }`}
                            >
                              {item.betLabel} {item.result === "win" ? "WON" : "LOST"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
