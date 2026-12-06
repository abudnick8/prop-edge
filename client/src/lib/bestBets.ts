import { useMemo } from "react";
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
  source: "Verified Strategy" | "Sharp Money" | "NFL Pick of the Week" | "NFL Prop" | "Beat the Streak" | "Top Play";
  pick: string;
  odds?: string;
  matchup?: string;
  gameTime?: string | null;
  edge?: { model?: number | null; book?: number | null; pct?: number | null; label?: string };
  record?: string;
  reasons: string[];
  link: string;
  score: number; // secondary sort within tier (higher = better)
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
  const top = useJson<any[]>(["/api/bets/high-confidence"], "/api/bets/high-confidence", 10 * 60 * 1000);

  const bets = useMemo<BestBet[]>(() => {
    const out: BestBet[] = [];
    const strategies = fade.data?.verifiedStrategies?.strategies ?? [];
    const games: any[] = Array.isArray(lm.data) ? lm.data : (lm.data?.games ?? []);

    // 1. Verified Strategy alerts + Sharp Money sides (Line Movement)
    for (const g of games) {
      if (g.finalScore) continue;
      const sport = String(g.sport ?? "").toUpperCase();
      const matchup = `${g.awayTeam} @ ${g.homeTeam}`;
      const hits = matchVerifiedStrategies({
        sport: g.sport ?? "", awayTeam: g.awayTeam, homeTeam: g.homeTeam,
        spreadCurrent: g.spread?.current, spreadAwayTix: g.spread?.awayPublic, spreadHomeTix: g.spread?.homePublic,
        mlAwayOdds: g.moneyline?.awayCurrent, mlHomeOdds: g.moneyline?.homeCurrent,
        mlAwayTix: g.moneyline?.awayPublic, mlHomeTix: g.moneyline?.homePublic,
        mlAwayMoney: g.moneyline?.awayMoney, mlHomeMoney: g.moneyline?.homeMoney,
        overTix: g.total?.overPublic, underTix: g.total?.underPublic,
        overMoney: g.total?.overMoney, underMoney: g.total?.underMoney,
      }, strategies);
      for (const h of hits) {
        const s = strategies.find(x => x.id === h.id);
        const reasons = [h.detail.replace(/\s*\(\+?[\d.]+% ROI\)/, "")];
        if (g.sharp?.headline) reasons.push(g.sharp.headline);
        const cb = cleanTeamBet(g, h.label);
        if (cb.note) reasons.push(cb.note.replace(/\btix\b/, "of tickets").replace(/\$ gap/, "money vs. tickets gap"));
        const record = s ? `${s.w}-${s.l} · ${s.units >= 0 ? "+" : ""}${s.units.toFixed(1)}u · ${s.roi >= 0 ? "+" : ""}${s.roi.toFixed(1)}% ROI` : undefined;
        const dup = out.find(o => o.source === "Verified Strategy" && o.matchup === matchup && o.pick === cb.pick);
        if (dup) { dup.reasons = Array.from(new Set([...dup.reasons, ...reasons])); dup.score = Math.max(dup.score, s?.roi ?? 0); continue; }
        out.push({
          id: `vs-${g.id}-${h.id}`, tier: "Verified", sport, source: "Verified Strategy",
          pick: cb.pick, odds: cb.odds, matchup, gameTime: g.gameTime,
          record, reasons, link: "/line-movement", score: s?.roi ?? 0,
        });
      }

      // Sharp money: Strong when 2+ markets point the same team, or RLM + money gap; otherwise Lean.
      const sh = g.sharp;
      if (sh?.headline && !hits.length) {
        const sp = sh.spread, ml = sh.moneyline;
        const sideTeam = sp?.side === "away" ? g.awayTeam : sp?.side === "home" ? g.homeTeam : ml?.side === "away" ? g.awayTeam : ml?.side === "home" ? g.homeTeam : null;
        const agree = sp?.side && ml?.side && sp.side === ml.side;
        const rlmPlusGap = (sp?.rlm || ml?.rlm) && ((sp?.divergence ?? 0) >= 10 || (ml?.divergence ?? 0) >= 10);
        const reasons = [sp?.reason, ml?.reason, sh.total?.reason].filter(Boolean).slice(0, 2) as string[];
        const isTotal = !sideTeam && sh.total?.side;
        if (!sideTeam && !isTotal) continue;
        out.push({
          id: `sh-${g.id}`, tier: agree || rlmPlusGap ? "Strong" : "Lean", sport, source: "Sharp Money",
          pick: sh.headline.replace(/^Sharp:\s*/, ""), matchup, gameTime: g.gameTime,
          // Only show moneyline odds when the bet is the moneyline (spread/total bets carry their number in the pick)
          odds: sideTeam && !sp?.side && ml?.side ? fmtOdds(sideTeam === g.awayTeam ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent) : undefined,
          edge: { label: [sp?.rlm || ml?.rlm ? "Reverse line move" : null, (ml?.divergence ?? sp?.divergence) ? `${ml?.divergence ?? sp?.divergence}pt money gap` : null].filter(Boolean).join(" · ") || undefined },
          reasons, link: "/line-movement", score: (agree ? 20 : 0) + (ml?.divergence ?? sp?.divergence ?? 0),
        });
      }
    }

    // 2. NFL pick of the week
    const p = pow.data?.primary;
    if (p?.pickTeam) {
      const gradeTop = /^A|^B\+/.test(p.grade ?? "");
      const heavyChalk = typeof p.pickML === "number" && p.pickML <= -400;
      const powReasons = (p.reasons ?? []).slice(0, 2);
      if (heavyChalk) powReasons.unshift(`Heavy price (${p.pickML}) — small payout; better used in a parlay or on the spread`);
      out.push({
        id: `pow-${pow.data?.week}`, tier: gradeTop && !heavyChalk ? "Strong" : "Lean", sport: "NFL", source: "NFL Pick of the Week",
        pick: `${p.pickTeam} ML`, odds: fmtOdds(p.pickML), matchup: `${p.awayTeam} @ ${p.homeTeam}`,
        edge: { model: p.modelWinPct ?? null, label: p.grade ? `Grade ${p.grade}` : undefined },
        reasons: powReasons.slice(0, 2), link: "/endzone", score: p.score ?? 0,
      });
    }

    // 3. NFL props — cap credibility
    let strongProps = 0;
    const propRows = [...((props.data?.rows ?? []) as any[])].sort((a, b) => Number(b.edge ?? 0) - Number(a.edge ?? 0));
    for (const r of propRows) {
      const e = Number(r.edge ?? 0);
      if (e < 3) continue;
      let tier: BetTier = e > MAX_CREDIBLE_EDGE ? "Unverified" : r.confidence === "Strong" && e >= 5 && strongProps < MAX_STRONG_PROPS ? "Strong" : "Lean";
      if (tier === "Strong") strongProps++;
      out.push({
        id: `prop-${r.id}`, tier, sport: "NFL", source: "NFL Prop",
        pick: `${r.playerName} ${r.pickSide} ${r.line} ${String(r.market ?? "").replace(/\s*O\/U$/, "")}`,
        matchup: `${r.team} vs ${r.opponent}`, gameTime: r.gameTime,
        edge: { model: r.modelPct, book: r.bookPct, pct: e },
        reasons: [
          Array.isArray(r.lastNGames) && r.lastNGames.length ? `Last ${r.lastNGames.length}: ${r.lastNGames.join(", ")}` : null,
          r.defRank ? `Opp. defense rank ${r.defRank}` : null,
          r.weather ? String(r.weather) : null,
        ].filter(Boolean) as string[],
        link: "/endzone", score: tier === "Unverified" ? -e : e,
      });
    }

    // 4. Beat the Streak
    const st = btsStreak.data;
    const btsRec = st && (st.totalWins ?? 0) + (st.totalLosses ?? 0) > 0
      ? `${st.totalWins}-${st.totalLosses} (${Math.round((st.totalWins / (st.totalWins + st.totalLosses)) * 100)}%)` : undefined;
    const lk = (btsAnalytics.data?.byLock ?? []).find((x: any) => String(x.label).startsWith("Lock"));
    const lockRec = lk && lk.total ? `${lk.wins}-${lk.total - lk.wins} (${lk.pct}%)` : undefined;
    for (const b of ((bts.data?.picks ?? []) as any[]).slice(0, 3)) {
      const hp = Math.round(b.hitProbability ?? 0);
      const isLock = hp >= 75;
      out.push({
        id: `bts-${b.name}`, tier: isLock ? "Strong" : "Lean", sport: "MLB", source: "Beat the Streak",
        pick: `${b.name} 1+ Hit`, matchup: b.team, edge: { model: hp, label: isLock ? "🔒 BTS Lock" : undefined },
        record: isLock && lockRec ? `Lock picks ${lockRec}` : btsRec ? `BTS record ${btsRec}` : undefined, reasons: [], link: "/bts", score: hp,
      });
    }

    // 5. Top plays (high-confidence engine)
    for (const t of ((Array.isArray(top.data) ? top.data : []) as any[]).slice(0, 10)) {
      const c = Number(t.confidenceScore ?? 0);
      out.push({
        id: `top-${t.id ?? t.title}`, tier: c >= 80 ? "Strong" : "Lean", sport: String(t.sport ?? "").toUpperCase(), source: "Top Play",
        pick: t.recommendation ? `${t.title} — ${t.recommendation}` : t.title,
        matchup: t.awayTeam && t.homeTeam ? `${t.awayTeam} @ ${t.homeTeam}` : undefined, gameTime: t.gameTime,
        edge: { label: `Confidence ${c}/100` }, reasons: t.description ? [String(t.description).slice(0, 120)] : [],
        link: "/conviction", score: c,
      });
    }

    return out.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.score - a.score);
  }, [fade.data, lm.data, pow.data, props.data, bts.data, btsStreak.data, btsAnalytics.data, top.data]);

  const portfolio = fade.data?.verifiedStrategies?.portfolio;
  const isLoading = lm.isLoading || fade.isLoading;
  const counts = {
    Verified: bets.filter(b => b.tier === "Verified").length,
    Strong: bets.filter(b => b.tier === "Strong").length,
    Lean: bets.filter(b => b.tier === "Lean").length,
    Unverified: bets.filter(b => b.tier === "Unverified").length,
  };
  const btsInfo = {
    picks: ((bts.data?.picks ?? []) as any[]).slice(0, 5),
    note: bts.data?.error as string | undefined,
    streak: btsStreak.data as any,
    lock: ((btsAnalytics.data?.byLock ?? []) as any[]).find((x: any) => String(x.label).startsWith("Lock")) as { wins: number; total: number; pct: number } | undefined,
    isLoading: bts.isLoading,
  };
  return { bets, counts, portfolio, isLoading, fmtLine, short, btsInfo };
}
