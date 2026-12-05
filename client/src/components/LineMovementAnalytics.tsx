import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { BarChart2, TrendingUp, Activity, CheckCircle, XCircle, ChevronDown, ChevronUp, Bell, Flame, AlertTriangle } from "lucide-react";

interface AnalyticsGame {
  id: string;
  sport: string;
  awayTeam: string;
  homeTeam: string;
  gameTime?: string;
  status?: string;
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
  const [expanded, setExpanded] = useState(true);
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

  // Scan upcoming (at least 15 minutes before start) games in currentViewGames for live pre-game moves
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
    }> = [];

    for (const g of currentViewGames || []) {
      if (isFinalGame(g)) continue;
      const st = (g.status ?? "").toLowerCase();
      if (st === "live" || st === "inprogress" || st === "in_progress" || st === "active") continue;
      if (sportFilter !== "All" && (g.sport ?? "").toUpperCase() !== sportFilter) continue;

      // Strictly enforce ≥15 minutes prior to game start for all live flagged alerts
      const startMs = g.gameTime ? new Date(g.gameTime).getTime() : NaN;
      const minsUntilStart = Number.isFinite(startMs) ? Math.floor((startMs - nowMs) / 60000) : null;
      if (minsUntilStart !== null && minsUntilStart < 15) continue;

      // 1. Pre-game Total movement >= 1.0 pt
      if (g.total?.open != null && g.total?.current != null) {
        const delta = +(g.total.current - g.total.open).toFixed(1);
        if (Math.abs(delta) >= 1.0) {
          const isDrop = delta < 0;
          const pRec = isDrop ? stats.totalDropUnder : stats.totalRiseOver;
          const pPct = pct(pRec.w, pRec.l);
          out.push({
            id: `${g.id}-live-tot`,
            sport: g.sport,
            matchup: `${g.awayTeam} @ ${g.homeTeam}`,
            market: "Total",
            moveDetail: `Total ${g.total.open} → ${g.total.current} (${delta > 0 ? `+${delta}` : delta} pts)`,
            recommendedBet: isDrop ? `BET UNDER ${g.total.current}` : `BET OVER ${g.total.current}`,
            patternLabel: isDrop ? "Total Drops → Under" : "Total Rises → Over",
            patternPct: pPct,
            patternRecord: `${pRec.w}-${pRec.l}`,
            hotPattern: (pPct ?? 0) >= 55 && pRec.w + pRec.l >= 3,
            severity: Math.abs(delta) + ((pPct ?? 0) >= 55 ? 2 : 0),
            minsUntilStart,
          });
        }
      }

      // 2. Pre-game Spread movement >= 1.0 pt
      if (g.spread?.open != null && g.spread?.current != null) {
        const delta = +(g.spread.current - g.spread.open).toFixed(1);
        if (Math.abs(delta) >= 1.0) {
          const moveDir: "away" | "home" = delta < 0 ? "away" : "home";
          const betTeam = moveDir === "away" ? g.awayTeam : g.homeTeam;
          const openTeamSp = moveDir === "away" ? g.spread.open : -g.spread.open;
          const curTeamSp = moveDir === "away" ? g.spread.current : -g.spread.current;
          const openFavSide: "away" | "home" = g.spread.open < 0 ? "away" : "home";
          const towardFav = moveDir === openFavSide;
          const pRec = towardFav ? stats.spreadTowardFav : stats.spreadTowardDog;
          const pPct = pct(pRec.w, pRec.l);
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
          });
        }
      }

      // 3. Pre-game Moneyline steam >= 15 cents
      if (g.moneyline?.awayOpen != null && g.moneyline?.awayCurrent != null) {
        const shift = g.moneyline.awayCurrent - g.moneyline.awayOpen;
        if (Math.abs(shift) >= 15) {
          const towardAway = shift < 0;
          const betTeam = towardAway ? g.awayTeam : g.homeTeam;
          const openMl = towardAway ? g.moneyline.awayOpen : g.moneyline.homeOpen;
          const curMl = towardAway ? g.moneyline.awayCurrent : g.moneyline.homeCurrent;
          const pPct = pct(stats.followMl.w, stats.followMl.l);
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
          });
        }
      }
    }
    return out.sort((a, b) => b.severity - a.severity).slice(0, 8);
  }, [currentViewGames, sportFilter, stats]);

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
          if (liveAlerts.length > 0) {
            await dispatchNativeNotification(
              "Clubhouse IQ — Pre-Game Line Move Alert",
              `${liveAlerts.length} active move(s) flagged. Top: ${liveAlerts[0].matchup} — ${liveAlerts[0].recommendedBet}`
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
      <div className="px-4 py-3 border-b border-border/70 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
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
          <button
            onClick={() => setExpanded(e => !e)}
            className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            aria-label="Toggle analytics panel"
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

                {/* Live Pre-Game Move Alerts for Upcoming Games */}
                <div
                  className="pt-2.5 border-t border-border/60 space-y-2.5"
                  data-testid="live-move-alerts"
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center flex-wrap gap-2">
                      <Bell size={14} className={liveAlerts.length > 0 ? "text-amber-400" : "text-muted-foreground"} />
                      <p className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                        Live Pre-Game Move Alerts ({liveAlerts.length} Flagged Upcoming)
                      </p>
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-sky-500/35 bg-sky-500/10 text-sky-300">
                        ≥15m before start only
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

                  {/* Color legend explaining yellow Hot Pattern highlight */}
                  <div
                    className="flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground"
                    data-testid="alert-color-legend"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm border border-amber-500/70 bg-amber-500/25 inline-block" />
                      <strong className="text-amber-300">Yellow = Hot Pattern:</strong> matches a 7-day movement theme hitting ≥55% (3+ games)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm border border-border bg-card inline-block" />
                      <strong className="text-foreground">Standard:</strong> active pre-game move ≥15m out (theme &lt;55% or small sample)
                    </span>
                  </div>

                  {alertStatusNote && (
                    <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-300 leading-relaxed">
                      {alertStatusNote}
                    </div>
                  )}

                  {liveAlerts.length === 0 ? (
                    <div className="rounded-lg border border-border/60 bg-card/50 px-3 py-2.5 text-[11px] text-muted-foreground flex items-center gap-2">
                      <AlertTriangle size={13} className="shrink-0" />
                      No upcoming games ≥15 minutes before start have crossed the pre-game move alert threshold yet (≥1.0 pt Spread/Total or ≥15¢ ML). Switch to Today&apos;s slate or NFL Current Week to scan upcoming matchups.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {liveAlerts.map(al => (
                        <div
                          key={al.id}
                          className={`rounded-lg border p-3 space-y-1.5 ${
                            al.hotPattern
                              ? "border-amber-500/45 bg-amber-500/5"
                              : "border-border bg-card/80"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="text-xs font-extrabold text-foreground truncate">
                                {SPORT_EMOJI[al.sport] ?? ""} {al.matchup}
                              </span>
                              {al.hotPattern && (
                                <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0">
                                  Hot Pattern
                                </span>
                              )}
                            </div>
                            <span
                              className={`text-[10px] font-extrabold font-mono px-2 py-0.5 rounded shrink-0 ${
                                al.hotPattern
                                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                                  : "bg-primary/15 text-primary border border-primary/30"
                              }`}
                            >
                              {al.recommendedBet}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-muted-foreground flex-wrap">
                            <span>
                              {al.moveDetail}
                              {al.minsUntilStart != null ? ` · Starts in ${fmtMinsBefore(al.minsUntilStart)?.replace(" pre-game", "")}` : ""}
                            </span>
                            <span className={al.hotPattern ? "text-emerald-400 font-bold" : ""}>
                              {al.patternLabel}: {fmtPct(al.patternPct)} ({al.patternRecord})
                            </span>
                          </div>
                        </div>
                      ))}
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
