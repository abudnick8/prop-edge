import { useState } from "react";
import ShareCard from "@/components/ShareCard";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Bet } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  TrendingUp, CheckCircle, AlertTriangle, BarChart2, ExternalLink,
  Loader2, Activity, ChevronRight, Info, X, BookOpen
} from "lucide-react";
import { Drawer, DrawerContent, DrawerClose } from "@/components/ui/drawer";
import { formatDistanceToNow } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";

// ── Helpers ────────────────────────────────────────────────────────────────
function formatOdds(odds: number | null): string {
  if (odds === null) return "—";
  return odds > 0 ? `+${odds}` : String(odds);
}
function impliedProb(odds: number | null): number {
  if (odds === null) return 0;
  if (odds > 0) return 100 / (odds + 100);
  return Math.abs(odds) / (Math.abs(odds) + 100);
}
const SPORT_ACCENT: Record<string, string> = {
  NBA: "#fb923c", NFL: "#f87171", MLB: "#60a5fa", NHL: "#22d3ee",
};

// ── Odds Bar ──────────────────────────────────────────────────────────────
function OddsBar({ overOdds, underOdds, pickSide }: { overOdds: number | null; underOdds: number | null; pickSide?: string }) {
  if (overOdds === null && underOdds === null) return null;
  const overProb = impliedProb(overOdds) * 100;
  const underProb = impliedProb(underOdds) * 100;
  const total = overProb + underProb;
  const overPct = total > 0 ? (overProb / total) * 100 : 50;
  const isPickOver = pickSide?.toUpperCase() === "OVER";
  const isPickUnder = pickSide?.toUpperCase() === "UNDER";
  return (
    <div className="rounded-xl p-4 space-y-3" style={{ background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.1)" }}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold" style={{ color: "rgba(19,35,58,0.7)" }}>Market Odds Split</span>
        {pickSide && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
            style={{ background: isPickOver ? "rgba(74,222,128,0.15)" : "rgba(96,165,250,0.15)", color: isPickOver ? "#4ade80" : "#60a5fa", border: `1px solid ${isPickOver ? "rgba(74,222,128,0.3)" : "rgba(96,165,250,0.3)"}` }}>
            ✓ Pick: {pickSide.toUpperCase()}
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <div className="flex-1 text-center">
          <div className="text-sm font-black font-mono" style={{ color: isPickOver ? "#4ade80" : "hsl(45 100% 90%)" }}>{formatOdds(overOdds)}</div>
          <div className="text-[10px] mt-0.5" style={{ color: "rgba(19,35,58,0.56)" }}>OVER · {overProb.toFixed(0)}%</div>
        </div>
        <div className="flex-[2] h-4 rounded-full overflow-hidden flex" style={{ background: "rgba(19,35,58,0.08)" }}>
          <div className="h-full rounded-l-full" style={{ width: `${overPct}%`, background: isPickOver ? "linear-gradient(90deg,#4ade80,#22c55e)" : "rgba(19,35,58,0.28)" }} />
          <div className="h-full rounded-r-full" style={{ width: `${100 - overPct}%`, background: isPickUnder ? "linear-gradient(90deg,#60a5fa,#3b82f6)" : "rgba(19,35,58,0.14)" }} />
        </div>
        <div className="flex-1 text-center">
          <div className="text-sm font-black font-mono" style={{ color: isPickUnder ? "#60a5fa" : "hsl(45 100% 90%)" }}>{formatOdds(underOdds)}</div>
          <div className="text-[10px] mt-0.5" style={{ color: "rgba(19,35,58,0.56)" }}>UNDER · {underProb.toFixed(0)}%</div>
        </div>
      </div>
    </div>
  );
}

// ── Score Explainer — real breakdown using actual model data ──────────────
function ScoreExplainer({ bet }: { bet: Bet }) {
  const score     = bet.confidenceScore ?? 0;
  const factors   = (bet.keyFactors as string[] | null) ?? [];
  const edgeTier  = (bet as any).edgeTier  as string | undefined;
  const edgePct   = (bet as any).edgePct   as number | undefined;
  const formEdge  = (bet as any).formEdgePct as number | undefined;
  const recentAvg = (bet as any).recentAvg  as number | undefined;
  const hitRate   = (bet as any).hitRate    as number | undefined;
  const hitRateGames = (bet as any).hitRateGames as number | undefined;
  const statName  = (bet as any).statName   as string | undefined;
  const bestBook  = (bet as any).bestBook   as string | undefined;
  const line      = bet.line;
  // MLB platoon + Props Hub data from teamStats
  const ts = bet.teamStats as any | null;
  const platoonNote      = ts?.platoonNote    as string | undefined;
  const platoonAdj       = ts?.platoonAdj     as number | undefined;
  const facingPitcher    = ts?.facingPitcher  as string | undefined;
  const linematePriority = ts?.linematePriority as boolean | undefined;
  const lmHitRateL5      = ts?.lmHitRateL5   as number | null | undefined;
  const lmHitRateL10     = ts?.lmHitRateL10  as number | null | undefined;
  const lmConsensusLine  = ts?.lmConsensusLine as number | null | undefined;

  const scoreColor = score >= 85 ? "#22c55e" : score >= 70 ? "#eab308" : "#f97316";
  const scoreLabel = score >= 85 ? "HIGH CONFIDENCE" : score >= 70 ? "Moderate" : "Low";

  // Edge tier display config
  const TIER_STYLE: Record<string, { color: string; bg: string; border: string; label: string }> = {
    "A+": { color: "#4ade80", bg: "rgba(34,197,94,0.12)",   border: "rgba(34,197,94,0.35)",   label: "Book significantly behind model" },
    "A":  { color: "#facc15", bg: "rgba(250,204,21,0.12)",  border: "rgba(250,204,21,0.35)",  label: "Meaningful gap vs market price" },
    "B":  { color: "#93c5fd", bg: "rgba(96,165,250,0.12)",  border: "rgba(96,165,250,0.35)",  label: "Moderate edge — look for confirming signal" },
    "C":  { color: "rgba(19,35,58,0.56)", bg: "rgba(19,35,58,0.06)", border: "rgba(19,35,58,0.17)", label: "Edge below threshold" },
  };
  const tierStyle = (edgeTier != null && TIER_STYLE[edgeTier] != null ? TIER_STYLE[edgeTier] : null) ?? TIER_STYLE["C"];

  // Classify each factor for icon/color
  function factorTone(f: string): "positive" | "caution" | "negative" | "neutral" {
    const l = f.toLowerCase();
    if (l.includes("warning") || l.includes("conflict") || l.includes("miss") || l.includes("penalty") || l.includes("coin-flip") || l.includes("extreme juice") || l.includes("public-heavy")) return "negative";
    if (l.includes("caution") || l.includes("moderate") || l.includes("mild") || l.includes("watch") || l.includes("risk") || l.includes("slight")) return "caution";
    if (l.includes("strong") || l.includes("solid") || l.includes("sharp") || l.includes("high market") || l.includes("clean juice") || l.includes("crushing") || l.includes("above line") || l.includes("consistent")) return "positive";
    return "neutral";
  }

  const hitRatePct = hitRate != null ? Math.round(hitRate * 100) : null;
  const hitRateTotal = hitRateGames ?? 5;
  const hitRateHits  = hitRate != null ? Math.round(hitRate * hitRateTotal) : null;

  return (
    <div className="rounded-xl overflow-hidden" style={{ border: "1px solid rgba(19,35,58,0.13)" }}>
      {/* Header */}
      <div className="px-4 py-3 flex items-center gap-3" style={{ background: "rgba(19,35,58,0.06)", borderBottom: "1px solid rgba(19,35,58,0.1)" }}>
        <Activity size={13} style={{ color: scoreColor }} />
        <span className="text-xs font-bold" style={{ color: "rgba(19,35,58,0.7)" }}>Why this score?</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[10px] font-semibold" style={{ color: scoreColor }}>{scoreLabel}</span>
          <span className="text-sm font-black font-mono" style={{ color: scoreColor }}>{score}/100</span>
        </div>
      </div>

      <div className="p-4 space-y-4">

        {/* ── Score bar ── */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px]">
            <span style={{ color: "rgba(19,35,58,0.56)" }}>Confidence score</span>
            <span className="font-mono font-bold" style={{ color: scoreColor }}>{score}/100</span>
          </div>
          <div className="h-2 rounded-full overflow-hidden" style={{ background: "rgba(19,35,58,0.1)" }}>
            <div className="h-full rounded-full transition-all duration-700" style={{ width: `${score}%`, background: `linear-gradient(90deg, ${scoreColor}99, ${scoreColor})` }} />
          </div>
          <div className="grid grid-cols-3 gap-1 text-center pt-0.5">
            {[{ r: "<70", l: "Low", c: "#f97316" }, { r: "70–84", l: "Moderate", c: "#eab308" }, { r: "85+", l: "HIGH", c: "#22c55e" }].map(t => (
              <div key={t.r} className="rounded px-1.5 py-1" style={{ background: t.c + "14", border: `1px solid ${t.c}30` }}>
                <p className="text-[9px] font-black font-mono" style={{ color: t.c }}>{t.r}</p>
                <p className="text-[8px]" style={{ color: "rgba(19,35,58,0.56)" }}>{t.l}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ── Edge Grade ── */}
        {edgeTier && edgeTier !== "C" && (
          <div className="rounded-lg p-3 space-y-2" style={{ background: tierStyle.bg, border: `1px solid ${tierStyle.border}` }}>
            <div className="flex items-center gap-2">
              <span className="text-xs font-black px-2 py-0.5 rounded border" style={{ color: tierStyle.color, borderColor: tierStyle.border, background: tierStyle.bg }}>
                📊 {edgeTier} EDGE
              </span>
              {edgePct != null && (
                <span className="text-xs font-black font-mono" style={{ color: tierStyle.color }}>+{edgePct.toFixed(1)}%</span>
              )}
              <span className="text-[10px] ml-1" style={{ color: "rgba(19,35,58,0.7)" }}>{tierStyle.label}</span>
            </div>
            <div className="text-[10px] space-y-1" style={{ color: "rgba(19,35,58,0.7)" }}>
              <p>The model's fair value <span className="font-semibold text-foreground">minus</span> the book's implied probability = the edge gap.</p>
              {edgePct != null && (
                <p>
                  This pick has a <span className="font-bold" style={{ color: tierStyle.color }}>+{edgePct.toFixed(1)}% edge</span> — the book is pricing this {edgePct.toFixed(1)}% below what the model sees as fair value.
                </p>
              )}
              <div className="mt-1.5 text-[9px]" style={{ color: "rgba(19,35,58,0.56)" }}>
                <span>A+ requires ≥15% edge + conf ≥82 &nbsp;·&nbsp; A ≥10% + conf ≥75 &nbsp;·&nbsp; B ≥5% + conf ≥65</span>
              </div>
            </div>
            {bestBook && (
              <p className="text-[10px] font-bold" style={{ color: "#a3e635" }}>🏦 Best line: {bestBook}</p>
            )}
          </div>
        )}

        {/* ── Stat-vs-line (L5 model) ── */}
        {(formEdge != null || recentAvg != null) && (
          <div className="rounded-lg p-3 space-y-2" style={{ background: "rgba(249,115,22,0.07)", border: "1px solid rgba(249,115,22,0.25)" }}>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold" style={{ color: "#fb923c" }}>📈 Stat-vs-line (L5 model)</span>
              {formEdge != null && (
                <span className="text-[10px] font-black font-mono ml-auto" style={{ color: formEdge > 0 ? "#4ade80" : "#f87171" }}>
                  {formEdge > 0 ? "+" : ""}{formEdge.toFixed(1)}%
                </span>
              )}
            </div>
            {recentAvg != null && line != null && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span style={{ color: "rgba(19,35,58,0.7)" }}>L5 avg{statName ? ` (${statName})` : ""}</span>
                  <span className="font-mono font-bold" style={{ color: (formEdge ?? 0) > 0 ? "#4ade80" : "#f87171" }}>
                    {recentAvg.toFixed(1)} vs {line} line
                  </span>
                </div>
                <div className="relative h-2 rounded-full overflow-hidden" style={{ background: "rgba(19,35,58,0.1)" }}>
                  <div className="h-full rounded-full" style={{
                    width: `${Math.min((recentAvg / (line * 1.5)) * 100, 100)}%`,
                    background: (formEdge ?? 0) > 0 ? "linear-gradient(90deg,#4ade80,#22c55e)" : "linear-gradient(90deg,#f87171,#ef4444)"
                  }} />
                  {/* Line marker */}
                  <div className="absolute top-0 bottom-0 w-0.5" style={{ left: `${Math.min((line / (line * 1.5)) * 100, 99)}%`, background: "rgba(19,35,58,0.7)" }} />
                </div>
                <p className="text-[10px]" style={{ color: "rgba(19,35,58,0.63)" }}>
                  {(formEdge ?? 0) > 0
                    ? `Player's L5 average is ${recentAvg.toFixed(1)} — ${Math.abs(formEdge ?? 0).toFixed(1)}% above the ${line} line`
                    : `Player's L5 average is ${recentAvg.toFixed(1)} — ${Math.abs(formEdge ?? 0).toFixed(1)}% below the ${line} line`
                  }
                </p>
              </div>
            )}
            {hitRatePct != null && hitRateHits != null && (
              <div className="flex items-center gap-3 pt-1">
                <div className="flex-1 space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span style={{ color: "rgba(19,35,58,0.56)" }}>Hit rate (last {hitRateTotal} games)</span>
                    <span className="font-mono font-bold" style={{ color: hitRatePct >= 60 ? "#4ade80" : hitRatePct >= 40 ? "#fbbf24" : "#f87171" }}>
                      {hitRateHits}/{hitRateTotal} ({hitRatePct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(19,35,58,0.1)" }}>
                    <div className="h-full rounded-full" style={{
                      width: `${hitRatePct}%`,
                      background: hitRatePct >= 60 ? "#4ade80" : hitRatePct >= 40 ? "#fbbf24" : "#f87171"
                    }} />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Props Hub + Linemate confluence signal ── */}
        {linematePriority && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg" style={{ background: "rgba(5,150,105,0.07)", border: "1px solid rgba(5,150,105,0.30)" }}>
            <span className="text-sm flex-shrink-0">✅</span>
            <div>
              <p className="text-[11px] font-bold" style={{ color: "#047857" }}>Props Hub Match</p>
              <p className="text-[10px]" style={{ color: "rgba(19,35,58,0.65)" }}>
                This pick is confirmed by Props Hub (Linemate)
                {lmHitRateL5 != null ? ` · L5 hit rate: ${Math.round(lmHitRateL5 * 100)}%` : ""}
                {lmHitRateL10 != null && lmHitRateL5 == null ? ` · L10 hit rate: ${Math.round(lmHitRateL10 * 100)}%` : ""}
                {lmConsensusLine != null ? ` · Consensus line: ${lmConsensusLine}` : ""}
                . Cross-source confirmation raises confidence score.
              </p>
            </div>
          </div>
        )}

        {/* ── MLB platoon split signal ── */}
        {platoonNote && bet.sport === "MLB" && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg" style={{
            background: platoonAdj != null && platoonAdj > 0 ? "rgba(34,197,94,0.06)" : platoonAdj != null && platoonAdj < 0 ? "rgba(239,68,68,0.06)" : "rgba(19,35,58,0.04)",
            border: `1px solid ${platoonAdj != null && platoonAdj > 0 ? "rgba(34,197,94,0.25)" : platoonAdj != null && platoonAdj < 0 ? "rgba(239,68,68,0.22)" : "rgba(19,35,58,0.12)"}`,
          }}>
            <span className="text-sm flex-shrink-0">{platoonAdj != null && platoonAdj > 0 ? "⚾" : platoonAdj != null && platoonAdj < 0 ? "⚠️" : "📊"}</span>
            <div>
              <p className="text-[11px] font-bold" style={{ color: platoonAdj != null && platoonAdj > 0 ? "#15803d" : platoonAdj != null && platoonAdj < 0 ? "#b91c1c" : "#131A24" }}>
                Platoon Split{platoonAdj != null && platoonAdj !== 0 ? ` (${platoonAdj > 0 ? "+" : ""}${platoonAdj} pts)` : ""}
              </p>
              <p className="text-[10px]" style={{ color: "rgba(19,35,58,0.65)" }}>{platoonNote}</p>
            </div>
          </div>
        )}

        {/* ── Scoring reasons (real keyFactors from model) ── */}
        {factors.length > 0 && (
          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: "rgba(19,35,58,0.49)" }}>Scoring reasons ({factors.length})</p>
            <div className="space-y-1.5">
              {factors.map((f, i) => {
                const tone = factorTone(f);
                const styles = {
                  positive: { bg: "rgba(74,222,128,0.05)",  border: "rgba(74,222,128,0.18)",  icon: <CheckCircle  size={11} color="#4ade80" />,             text: "rgba(19,35,58,0.7)" },
                  caution:  { bg: "rgba(251,191,36,0.05)",  border: "rgba(251,191,36,0.18)",  icon: <AlertTriangle size={11} color="#fbbf24" />,            text: "rgba(19,35,58,0.7)" },
                  negative: { bg: "rgba(248,113,113,0.05)", border: "rgba(248,113,113,0.18)", icon: <AlertTriangle size={11} color="#f87171" />,            text: "rgba(19,35,58,0.7)" },
                  neutral:  { bg: "rgba(19,35,58,0.04)", border: "rgba(19,35,58,0.11)", icon: <Info          size={11} color="rgba(19,35,58,0.42)" />, text: "rgba(19,35,58,0.7)" },
                }[tone];
                return (
                  <div key={i} className="flex items-start gap-2 p-2.5 rounded-lg" style={{ background: styles.bg, border: `1px solid ${styles.border}` }}>
                    <span className="flex-shrink-0 mt-0.5">{styles.icon}</span>
                    <p className="text-[11px] leading-relaxed" style={{ color: styles.text }}>{f}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Fallback if no factors */}
        {factors.length === 0 && (
          <p className="text-[11px] text-center py-2" style={{ color: "rgba(19,35,58,0.42)" }}>Scoring detail not available for this pick.</p>
        )}

      </div>
    </div>
  );
}

// ── Game Log Table ────────────────────────────────────────────────────────
function GameLogTable({ games, sport, focusStatKey, focusStatLabel, propLine, comboKeys, pickSide }: {
  games: any[]; sport: string; focusStatKey: string; focusStatLabel: string; propLine?: number | null; comboKeys?: string[]; pickSide?: string;
}) {
  const isUnder = pickSide?.toUpperCase() === "UNDER";
  if (!games.length) return null;
  // For combo props, inject a synthetic "_combo" column showing the summed value
  const isCombo = focusStatKey === "_combo" && !!comboKeys?.length;
  const comboColLabel = focusStatLabel; // e.g. "Pts+Reb+Ast"
  const nbaCols = [
    { key: "date_game", label: "Date" }, { key: "opp_id", label: "OPP" },
    { key: "result", label: "Result" },
    ...(isCombo ? [{ key: "_combo", label: comboColLabel }] : []),
    { key: "pts", label: "PTS" }, { key: "trb", label: "REB" }, { key: "ast", label: "AST" },
    { key: "stl", label: "STL" }, { key: "blk", label: "BLK" }, { key: "tov", label: "TOV" }, { key: "mp", label: "MIN" },
  ];
  const nflCols = [
    { key: "date_game", label: "Date" }, { key: "opp_id", label: "OPP" },
    { key: "result", label: "Result" },
    ...(isCombo ? [{ key: "_combo", label: comboColLabel }] : []),
    { key: "yds", label: "YDS" }, { key: "td", label: "TD" }, { key: "int", label: "INT" },
    { key: "att", label: "ATT" }, { key: "rec", label: "REC" }, { key: "car", label: "CAR" },
  ];
  const nhlCols = [
    { key: "date_game", label: "Date" }, { key: "opp_id", label: "OPP" },
    { key: "result", label: "Result" },
    ...(isCombo ? [{ key: "_combo", label: comboColLabel }] : []),
    { key: "goals", label: "G" }, { key: "ast", label: "A" }, { key: "pts", label: "PTS" },
    { key: "shots", label: "SOG" }, { key: "plusMinus", label: "+/-" }, { key: "toi", label: "TOI" },
  ];
  const mlbCols = [
    { key: "date_game", label: "Date" }, { key: "opp_id", label: "OPP" },
    { key: "result", label: "Result" },
    ...(isCombo ? [{ key: "_combo", label: comboColLabel }] : []),
    { key: "ab", label: "AB" }, { key: "hits", label: "H" }, { key: "home_runs", label: "HR" },
    { key: "rbi", label: "RBI" }, { key: "runs", label: "R" }, { key: "avg", label: "AVG" },
  ];
  const sportUp = sport?.toUpperCase();
  const cols = sportUp === "NFL" ? nflCols : sportUp === "NHL" ? nhlCols : sportUp === "MLB" ? mlbCols : nbaCols;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "rgba(19,35,58,0.56)" }}>
          Last {games.length} Games
        </span>
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
          style={{ background: "rgba(245,158,11,0.12)", color: "#f59e0b", border: "1px solid rgba(245,158,11,0.25)" }}>
          ★ {focusStatLabel}
        </span>
      </div>
      <div className="overflow-x-auto rounded-lg" style={{ border: "1px solid rgba(19,35,58,0.11)" }}>
        <table className="w-full text-[11px]" style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "rgba(19,35,58,0.07)", borderBottom: "1px solid rgba(19,35,58,0.11)" }}>
              {cols.map(col => {
                const isFocus = col.key === focusStatKey ||
                  (focusStatKey === "trb" && col.key === "trb") ||
                  (focusStatKey === "reb" && col.key === "trb") ||
                  (isCombo && comboKeys?.includes(col.key)) ||
                  (isCombo && col.key === "trb" && comboKeys?.includes("trb"));
                return (
                  <th key={col.key} className="px-2 py-2 text-center font-bold uppercase"
                    style={{ color: isFocus ? "#f59e0b" : "rgba(19,35,58,0.49)", background: isFocus ? "rgba(245,158,11,0.06)" : "transparent", fontSize: "9px", whiteSpace: "nowrap" }}>
                    {isFocus ? `★ ${col.label}` : col.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {games.map((g, rowIdx) => {
              const focusVal = focusStatKey === "_combo"
                ? (parseFloat(g["_combo"]) || 0)
                : (parseFloat(g[focusStatKey] ?? g["trb"] ?? "0") || 0);
              const hitLine = propLine != null && (isUnder ? focusVal < propLine : focusVal >= propLine);
              return (
                <tr key={rowIdx} style={{ background: hitLine ? "rgba(74,222,128,0.04)" : rowIdx % 2 === 0 ? "rgba(19,35,58,0.03)" : "transparent", borderBottom: "1px solid rgba(19,35,58,0.06)" }}>
                  {cols.map(col => {
                    const isFocus = col.key === focusStatKey ||
                      (focusStatKey === "trb" && col.key === "trb") ||
                      (focusStatKey === "reb" && col.key === "trb") ||
                      (isCombo && comboKeys?.includes(col.key)) ||
                      (isCombo && col.key === "trb" && comboKeys?.includes("trb"));
                    const isComboSummary = col.key === "_combo";
                    const rawRaw = g[col.key];
                    const rawVal: string = rawRaw != null ? String(rawRaw) : "—";
                    const numVal = parseFloat(rawVal) || 0;
                    const cellHit = isFocus && propLine != null && (isUnder ? numVal < propLine : numVal >= propLine);
                    const cellMiss = isFocus && propLine != null && (isUnder ? numVal >= propLine : numVal < propLine) && rawVal !== "—" && rawVal !== "";
                    let displayVal: string | JSX.Element = rawVal || "—";
                    if (col.key === "date_game" && rawVal.length >= 7) {
                      const parts = rawVal.split("-");
                      displayVal = parts.length >= 3 ? `${parts[1]}/${parts[2]}` : rawVal;
                    }
                    // OPP column: show eventNote badge below the opponent abbreviation
                    if ((col.key === "opp_id" || col.key === "opp") && g.eventNote) {
                      displayVal = (
                        <span className="flex flex-col items-center gap-0.5">
                          <span>{rawVal}</span>
                          <span style={{ fontSize: "8px", color: "#a78bfa", fontWeight: 700, letterSpacing: "0.02em", whiteSpace: "nowrap", maxWidth: 72, overflow: "hidden", textOverflow: "ellipsis" }}
                            title={g.eventNote}>
                            {g.eventNote}
                          </span>
                        </span>
                      );
                    }
                    // Result column: color-code W/L
                    if (col.key === "result") {
                      const isWin = rawVal?.startsWith("W");
                      const isLoss = rawVal?.startsWith("L");
                      displayVal = (
                        <span style={{ color: isWin ? "#4ade80" : isLoss ? "#f87171" : "rgba(19,35,58,0.63)", fontWeight: isWin || isLoss ? 700 : 400, fontSize: "10px" }}>
                          {rawVal || "—"}
                        </span>
                      );
                    }
                    return (
                      <td key={col.key} className="px-2 py-2 text-center font-mono"
                        style={{
                          background: isFocus ? (cellHit ? "rgba(74,222,128,0.1)" : cellMiss ? "rgba(248,113,113,0.08)" : "rgba(245,158,11,0.04)") : "transparent",
                          color: isFocus ? (cellHit ? "#4ade80" : cellMiss ? "#f87171" : "#f59e0b") : col.key === "date_game" || col.key === "opp_id" || col.key === "opp" ? "rgba(19,35,58,0.56)" : col.key === "result" ? "transparent" : "rgba(19,35,58,0.7)",
                          fontWeight: isFocus ? "900" : "500",
                          fontSize: isFocus ? "12px" : "11px",
                          whiteSpace: col.key === "result" ? "nowrap" : "nowrap",
                        }}>
                        {isFocus && cellHit && "✓ "}{isFocus && cellMiss && "✗ "}{displayVal}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {propLine != null && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1">
            <div className="w-2.5 h-2.5 rounded-sm" style={{ background: "rgba(74,222,128,0.3)" }} />
            <span className="text-[9px]" style={{ color: "rgba(19,35,58,0.49)" }}>Hit ≥ {propLine}</span>
          </div>
          <div className="flex items-center gap-1">
            <div className="w-2.5 h-2.5 rounded-sm" style={{ background: "rgba(248,113,113,0.3)" }} />
            <span className="text-[9px]" style={{ color: "rgba(19,35,58,0.49)" }}>Miss &lt; {propLine}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Mini Bar Chart ────────────────────────────────────────────────────────
function MiniBarChart({ games, statKey, propLine, label, pickSide }: { games: any[]; statKey: string; propLine?: number | null; label: string; pickSide?: string }) {
  if (!games.length) return null;
  const isUnder = pickSide?.toUpperCase() === "UNDER";
  const values = games.map((g) => parseFloat(g[statKey]) || 0);
  const max = Math.max(...values, propLine ?? 0, 1) * 1.12;
  const hits = propLine != null ? values.filter((v) => (isUnder ? v < propLine : v >= propLine)).length : null;
  const lineBottomPct = propLine != null ? Math.min(96, Math.max(4, (propLine / max) * 100)) : null;
  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-background/40 p-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "rgba(19,35,58,0.72)" }}>
          {label} — Last {games.length} Games
        </span>
        <div className="flex items-center gap-2">
          {hits != null && (
            <span className="text-[10px] font-mono font-extrabold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 border border-emerald-500/30">
              {hits}/{games.length} {isUnder ? "UNDER" : "HIT"}
            </span>
          )}
          {propLine != null && (
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 border border-amber-500/30">
              Line: {propLine}
            </span>
          )}
        </div>
      </div>
      <div className="relative pt-4" style={{ height: 84 }}>
        {lineBottomPct != null && (
          <div
            className="absolute left-0 right-0 border-t-2 border-dashed border-amber-500/80 pointer-events-none z-10"
            style={{ bottom: `${lineBottomPct}%` }}
          />
        )}
        <div className="flex items-end gap-1.5 h-full">
          {values.map((v, i) => {
            const pct = (v / max) * 100;
            const hitLine = propLine != null && (isUnder ? v < propLine : v >= propLine);
            return (
              <div key={i} className="flex-1 flex flex-col items-center justify-end gap-1 h-full">
                <span
                  className="text-[10px] font-mono font-extrabold leading-none"
                  style={{ color: hitLine ? "#16a34a" : "rgba(19,35,58,0.78)" }}
                >
                  {v || "0"}
                </span>
                <div
                  className="w-full rounded-t-md transition-all"
                  style={{
                    height: `${Math.max(pct, 6)}%`,
                    background: hitLine ? "linear-gradient(0deg,#16a34a,#22c55e)" : "linear-gradient(0deg,#94a3b8,#cbd5e1)",
                    minHeight: 5,
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex items-center gap-1.5 pt-0.5 border-t border-border/50">
        {games.map((g, i) => (
          <div key={i} className="flex-1 text-center truncate">
            <span className="text-[9px] font-semibold" style={{ color: "rgba(19,35,58,0.55)" }}>
              {g.opp_id || g.opp || `G${i + 1}`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Stat vs Line ──────────────────────────────────────────────────────────
function StatVsLine({ statLabel, statValue, propLine, isL5, pickSide }: { statLabel: string; statValue: number; propLine: number; isL5?: boolean; pickSide?: string }) {
  const isUnder = pickSide?.toUpperCase() === "UNDER";
  const pct = Math.min((statValue / propLine) * 100, 150);
  const hitLine = isUnder ? statValue < propLine : statValue >= propLine;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[10px]">
        <span style={{ color: "rgba(19,35,58,0.7)" }}>{statLabel} {isL5 ? "L5 avg" : "season avg"}</span>
        <span className="font-mono font-bold" style={{ color: hitLine ? "#4ade80" : "#f59e0b" }}>{statValue} vs {propLine} line</span>
      </div>
      <div className="relative h-2 rounded-full overflow-hidden" style={{ background: "rgba(19,35,58,0.08)" }}>
        <div className="h-full rounded-full transition-all duration-700"
          style={{ width: `${Math.min(pct, 100)}%`, background: hitLine ? "linear-gradient(90deg,#4ade80,#22c55e)" : "linear-gradient(90deg,#f59e0b,#fbbf24)" }} />
        <div className="absolute top-0 bottom-0 w-0.5" style={{ left: "66.7%", background: "rgba(19,35,58,0.7)" }} />
      </div>
      <p className="text-[9px] text-right" style={{ color: hitLine ? "#4ade80" : "rgba(19,35,58,0.42)" }}>
        {isUnder
          ? (hitLine ? `✓ Avg is ${(propLine - statValue).toFixed(1)} below line` : `${(statValue - propLine).toFixed(1)} above line — over lean`)
          : (hitLine ? `✓ Avg ${(statValue - propLine).toFixed(1)} above line` : `${(propLine - statValue).toFixed(1)} below line — under lean`)}
      </p>
    </div>
  );
}

// ── Player Stats Section ──────────────────────────────────────────────────
function PlayerStatsSection({ bet }: { bet: Bet }) {
  const sport = bet.sport?.toUpperCase() ?? "";
  const _ts = bet.teamStats as { pickSide?: string; pickedOdds?: number } | null;
  const pickSide = bet.betType === "player_prop" ? _ts?.pickSide?.toUpperCase() : undefined;
  const canFetch = !!bet.playerName && (sport === "NBA" || sport === "NFL" || sport === "MLB" || sport === "NHL");

  const { data, isLoading, isError } = useQuery<any>({
    queryKey: ["/api/player-stats", sport, bet.playerName],
    queryFn: () =>
      apiRequest("GET", `/api/player-stats/${sport}/${encodeURIComponent(bet.playerName!)}`)
        .then(r => r.json()),
    enabled: canFetch,
    // 30-min stale time so stats stay cached while drawer opens/closes
    staleTime: 30 * 60 * 1000,
    // Keep data in cache for 1 hour
    gcTime: 60 * 60 * 1000,
    // Retry once on failure — network hiccups on mobile
    retry: 1,
    retryDelay: 1500,
  });

  // Maps raw stat keys (from teamStats.statRaw or title parsing) to display config.
  // comboKeys: game-log keys to SUM (e.g. ["pts","trb","ast"])
  // seasonKeys: season object keys to SUM (season uses "reb" not "trb")
  type StatKeyResult = { key: string; label: string; isCombo?: boolean; comboKeys?: string[]; seasonKeys?: string[] };

  const STAT_RAW_MAP: Record<string, StatKeyResult> = {
    // NBA combos
    pts_rebs_asts:         { key: "pra",  label: "Pts+Reb+Ast", isCombo: true, comboKeys: ["pts","trb","ast"], seasonKeys: ["pts","reb","ast"] },
    "pts + rebs + asts":   { key: "pra",  label: "Pts+Reb+Ast", isCombo: true, comboKeys: ["pts","trb","ast"], seasonKeys: ["pts","reb","ast"] },
    pts_rebs:              { key: "pr",   label: "Pts+Reb",     isCombo: true, comboKeys: ["pts","trb"],       seasonKeys: ["pts","reb"] },
    "pts + rebs":          { key: "pr",   label: "Pts+Reb",     isCombo: true, comboKeys: ["pts","trb"],       seasonKeys: ["pts","reb"] },
    pts_asts:              { key: "pa",   label: "Pts+Ast",     isCombo: true, comboKeys: ["pts","ast"],       seasonKeys: ["pts","ast"] },
    "pts + asts":          { key: "pa",   label: "Pts+Ast",     isCombo: true, comboKeys: ["pts","ast"],       seasonKeys: ["pts","ast"] },
    rebs_asts:             { key: "ra",   label: "Reb+Ast",     isCombo: true, comboKeys: ["trb","ast"],       seasonKeys: ["reb","ast"] },
    "rebs + asts":         { key: "ra",   label: "Reb+Ast",     isCombo: true, comboKeys: ["trb","ast"],       seasonKeys: ["reb","ast"] },
    // period combo variants
    period_1_pts_rebs_asts:   { key: "pra", label: "1Q Pts+Reb+Ast", isCombo: true, comboKeys: ["pts","trb","ast"], seasonKeys: ["pts","reb","ast"] },
    period_1_2_pts_rebs_asts: { key: "pra", label: "1H Pts+Reb+Ast", isCombo: true, comboKeys: ["pts","trb","ast"], seasonKeys: ["pts","reb","ast"] },
    // NBA blks+stls combo
    blks_stls:             { key: "bs",  label: "Blk+Stl",     isCombo: true, comboKeys: ["blk","stl"],       seasonKeys: ["blk","stl"] },
    "blks + stls":         { key: "bs",  label: "Blk+Stl",     isCombo: true, comboKeys: ["blk","stl"],       seasonKeys: ["blk","stl"] },
    "blocks + steals":     { key: "bs",  label: "Blk+Stl",     isCombo: true, comboKeys: ["blk","stl"],       seasonKeys: ["blk","stl"] },
    "blocks+steals":       { key: "bs",  label: "Blk+Stl",     isCombo: true, comboKeys: ["blk","stl"],       seasonKeys: ["blk","stl"] },
    // MLB hits+runs+rbis combo
    hits_runs_rbis:        { key: "hrr", label: "H+R+RBI",      isCombo: true, comboKeys: ["hits","runs","rbi"], seasonKeys: ["hits","runs","rbi"] },
    "hits + runs + rbis":  { key: "hrr", label: "H+R+RBI",      isCombo: true, comboKeys: ["hits","runs","rbi"], seasonKeys: ["hits","runs","rbi"] },
    "hits+runs+rbis":      { key: "hrr", label: "H+R+RBI",      isCombo: true, comboKeys: ["hits","runs","rbi"], seasonKeys: ["hits","runs","rbi"] },
    // NHL combo: goals+assists variants
    "goals + assists":     { key: "ga",  label: "Goals+Ast",  isCombo: true, comboKeys: ["goals","ast"], seasonKeys: ["goals","ast"] },
    "goals+assists":       { key: "ga",  label: "Goals+Ast",  isCombo: true, comboKeys: ["goals","ast"], seasonKeys: ["goals","ast"] },
    // NHL "points" prop = goals + assists (G+A)
    "nhl_points":          { key: "ga",  label: "Goals+Ast",  isCombo: true, comboKeys: ["goals","ast"], seasonKeys: ["goals","ast"] },
    // NBA single
    points:    { key: "pts",      label: "Points" },
    assists:   { key: "ast",      label: "Assists" },
    rebounds:  { key: "trb",      label: "Rebounds" },
    steals:    { key: "stl",      label: "Steals" },
    blocks:    { key: "blk",      label: "Blocks" },
    threes:    { key: "fg3_made", label: "3PM" },
    three_points_made: { key: "fg3_made", label: "3PM" },
    turnovers: { key: "tov",      label: "Turnovers" },
    // NHL single
    goals:         { key: "goals",         label: "Goals" },
    shots:         { key: "shots",         label: "Shots" },
    saves:         { key: "saves",         label: "Saves" },
    blocked_shots: { key: "blocked_shots", label: "Blocks" },
    faceoffs_won:  { key: "faceoffs_won",  label: "FOW" },
    plus_minus:    { key: "plusMinus",     label: "+/-" },
    // MLB
    hits:         { key: "hits",       label: "Hits" },
    home_runs:    { key: "home_runs",   label: "Home Runs" },
    rbi:          { key: "rbi",         label: "RBIs" },
    rbis:         { key: "rbi",         label: "RBIs" },
    runs:         { key: "runs",        label: "Runs" },
    strikeouts:   { key: "strikeouts",  label: "Strikeouts" },
    stolen_bases: { key: "stolen_bases",label: "SB" },
    total_bases:  { key: "hits",        label: "Total Bases" }, // ESPN proxy
    pitch_outs:   { key: "strikeouts",  label: "Pitch Outs" }, // proxy
    // NFL
    passing_yards:   { key: "yds", label: "Pass Yds" },
    rushing_yards:   { key: "yds", label: "Rush Yds" },
    receiving_yards: { key: "yds", label: "Rec Yds" },
    receptions:      { key: "rec", label: "Receptions" },
    touchdowns:      { key: "td",  label: "Touchdowns" },
  };

  const getStatKey = (): StatKeyResult => {
    // 1. Use raw stat key from teamStats (most reliable — set directly by scanner)
    const ts = bet.teamStats as any;
    const rawStatKey = (ts?.statRaw ?? "").toLowerCase().trim();

    // Sport-aware overrides: same key name means different things across sports
    // NHL "points" = goals+assists (G+A combo), NOT NBA points
    if (rawStatKey === "points" && sport === "NHL") return STAT_RAW_MAP["nhl_points"]!;
    // MLB "rbis" → same as "rbi"
    if (rawStatKey === "rbis" && sport === "MLB") return STAT_RAW_MAP["rbis"]!;

    if (rawStatKey && STAT_RAW_MAP[rawStatKey]) return STAT_RAW_MAP[rawStatKey];

    // 2. Use display statType from teamStats (e.g. "Pts + Rebs + Asts")
    const statType = (ts?.statType ?? "").toLowerCase().trim();
    // Sport-aware: NHL "points" display_stat = G+A
    if (statType === "points" && sport === "NHL") return STAT_RAW_MAP["nhl_points"]!;
    if (statType && STAT_RAW_MAP[statType]) return STAT_RAW_MAP[statType];

    // 3. Fallback: parse title/description (covers Kalshi and other sources)
    const title = (bet.title + " " + (bet.description ?? "")).toLowerCase();
    if (sport === "NBA") {
      // Combo patterns — must match BEFORE single-stat patterns
      const hasPRA     = title.includes("pts + rebs + asts") || title.includes("pts+rebs+asts") || title.includes("pts_rebs_asts") || title.includes("pra");
      const hasPR      = !hasPRA && (title.includes("pts + rebs") || title.includes("pts+rebs") || title.includes("pts_rebs") || title.includes("points + rebounds"));
      const hasPA      = !hasPRA && !hasPR && (title.includes("pts + asts") || title.includes("pts+asts") || title.includes("pts_asts") || title.includes("points + assists"));
      const hasRA      = !hasPRA && !hasPR && !hasPA && (title.includes("rebs + asts") || title.includes("rebs+asts") || title.includes("rebs_asts") || title.includes("rebounds + assists"));
      // blocks+steals must check for BOTH to avoid matching single-stat titles
      const hasBS      = !hasPRA && !hasPR && !hasPA && !hasRA &&
                         (title.includes("blks_stls") || title.includes("blks + stls") || title.includes("blks+stls") ||
                          (title.includes("block") && title.includes("steal")));
      if (hasPRA) return STAT_RAW_MAP["pts_rebs_asts"]!;
      if (hasPR)  return STAT_RAW_MAP["pts_rebs"]!;
      if (hasPA)  return STAT_RAW_MAP["pts_asts"]!;
      if (hasRA)  return STAT_RAW_MAP["rebs_asts"]!;
      if (hasBS)  return STAT_RAW_MAP["blks_stls"]!;
      // Single stats
      if (title.includes("rebound")) return STAT_RAW_MAP["rebounds"]!;
      if (title.includes("assist"))  return STAT_RAW_MAP["assists"]!;
      if (title.includes("point") || title.includes("pts")) return STAT_RAW_MAP["points"]!;
      if (title.includes("steal"))   return STAT_RAW_MAP["steals"]!;
      if (title.includes("block"))   return STAT_RAW_MAP["blocks"]!;
      if (title.includes("three") || title.includes("3pt") || title.includes("3-point")) return STAT_RAW_MAP["threes"]!;
      return STAT_RAW_MAP["points"]!;
    }
    if (sport === "NHL") {
      // G+A combo — check before single "goal" or "assist" patterns
      if (title.includes("goals+assists") || title.includes("goals + assists") ||
          (title.includes("goal") && title.includes("assist"))) return STAT_RAW_MAP["goals + assists"]!;
      // NHL "points" prop = G+A combo
      if (title.includes("nhl_points") || (title.includes("point") && !title.includes("power play"))) return STAT_RAW_MAP["nhl_points"]!;
      if (title.includes("goal"))            return STAT_RAW_MAP["goals"]!;
      if (title.includes("assist"))          return { key: "ast", label: "Assists" };
      if (title.includes("shot"))            return STAT_RAW_MAP["shots"]!;
      if (title.includes("save"))            return STAT_RAW_MAP["saves"]!;
      if (title.includes("block"))           return STAT_RAW_MAP["blocked_shots"]!;
      if (title.includes("faceoff"))         return STAT_RAW_MAP["faceoffs_won"]!;
      return STAT_RAW_MAP["goals"]!;
    }
    if (sport === "MLB") {
      // Combo patterns first
      const hasHRR = title.includes("hits_runs_rbis") || title.includes("hits + runs + rbis") ||
                     title.includes("hits+runs+rbis") ||
                     (title.includes("hit") && title.includes("run") && title.includes("rbi"));
      const hasTB  = !hasHRR && (title.includes("total_bases") || title.includes("total bases"));
      if (hasHRR)                              return STAT_RAW_MAP["hits_runs_rbis"]!;
      if (hasTB)                               return STAT_RAW_MAP["total_bases"]!;
      if (title.includes("home run"))          return STAT_RAW_MAP["home_runs"]!;
      if (title.includes("strikeout"))         return STAT_RAW_MAP["strikeouts"]!;
      if (title.includes("rbi"))               return STAT_RAW_MAP["rbis"]!;
      if (title.includes("stolen base"))       return STAT_RAW_MAP["stolen_bases"]!;
      if (title.includes("run") && !title.includes("home run")) return STAT_RAW_MAP["runs"]!;
      return STAT_RAW_MAP["hits"]!;
    }
    if (sport === "NFL") {
      if (title.includes("passing"))   return STAT_RAW_MAP["passing_yards"]!;
      if (title.includes("rushing"))   return STAT_RAW_MAP["rushing_yards"]!;
      if (title.includes("receiving")) return STAT_RAW_MAP["receiving_yards"]!;
      if (title.includes("reception")) return STAT_RAW_MAP["receptions"]!;
      if (title.includes("touchdown")) return STAT_RAW_MAP["touchdowns"]!;
      return STAT_RAW_MAP["passing_yards"]!;
    }
    return STAT_RAW_MAP["points"]!;
  };
  const statKey = getStatKey();
  // Helper: compute stat value from a game log row, handles combo props
  const getGameStatValue = (game: any): number => {
    if (statKey.isCombo && statKey.comboKeys) {
      return statKey.comboKeys.reduce((sum, k) => sum + (parseFloat(game[k]) || 0), 0);
    }
    const k = statKey.key === "reb" ? "trb" : statKey.key;
    return parseFloat(game[k]) || 0;
  };
  // Helper: compute season avg for this stat (handles combo)
  const getSeasonStatValue = (season: any): number => {
    if (statKey.isCombo) {
      // Use seasonKeys (uses "reb") if defined, else fall back to comboKeys with trb→reb
      const keys = (statKey as any).seasonKeys ?? statKey.comboKeys ?? [];
      return keys.reduce((sum: number, k: string) => {
        return sum + (parseFloat(season[k]) || 0);
      }, 0);
    }
    // Single stat: season uses "reb" not "trb"
    const k = statKey.key === "trb" ? "reb" : statKey.key;
    return parseFloat(season[k] ?? season[statKey.key]) || 0;
  };

  if (!canFetch) return null;

  return (
    <div className="rounded-xl overflow-hidden" style={{ background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.1)" }}>
      <div className="flex items-center gap-2 px-4 py-3 border-b" style={{ borderColor: "rgba(19,35,58,0.1)" }}>
        <BarChart2 size={13} style={{ color: "#f59e0b" }} />
        <span className="text-xs font-bold" style={{ color: "rgba(19,35,58,0.7)" }}>Player Stats</span>
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: "rgba(245,158,11,0.1)", color: "#f59e0b", border: "1px solid rgba(245,158,11,0.2)" }}>
          👤 {bet.playerName}
        </span>
        {data?.bbrUrl && (
          <a href={data.bbrUrl} target="_blank" rel="noopener noreferrer"
            className="ml-auto flex items-center gap-1 text-[10px] px-2 py-1 rounded border hover:bg-white/5 transition-colors"
            style={{ color: "#f59e0b", borderColor: "rgba(245,158,11,0.25)" }}>
            <ExternalLink size={9} /> ESPN
          </a>
        )}
      </div>
      <div className="p-4 space-y-5">
        {isLoading && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs" style={{ color: "rgba(19,35,58,0.56)" }}>
            <Loader2 size={14} className="animate-spin" />
            Loading stats for {bet.playerName}...
          </div>
        )}
        {!isLoading && data && (
          <>
            {/* Season averages grid */}
            {data.season && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider mb-2.5" style={{ color: "rgba(19,35,58,0.49)" }}>
                  {data.seasonLabel ?? "2024-25 Season Averages"}
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {sport === "NBA" && [
                    { k: "pts", l: "PTS" }, { k: "reb", l: "REB" }, { k: "ast", l: "AST" },
                    { k: "stl", l: "STL" }, { k: "blk", l: "BLK" }, { k: "fg_pct", l: "FG%" },
                    { k: "fg3_pct", l: "3P%" }, { k: "mpg", l: "MPG" },
                  ].map(({ k, l }) => {
                    const val = data.season[k] ?? "—";
                    const isRelevant = statKey.isCombo
                      ? (statKey.comboKeys ?? []).some(ck => ck === k || (ck === "trb" && k === "reb") || (ck === "ast" && k === "ast") || (ck === "pts" && k === "pts"))
                      : (statKey.key === k || (statKey.key === "trb" && k === "reb"));
                    return (
                      <div key={k} className="text-center py-2 px-1 rounded-lg"
                        style={{ background: isRelevant ? "rgba(245,158,11,0.1)" : "rgba(19,35,58,0.06)", border: `1px solid ${isRelevant ? "rgba(245,158,11,0.3)" : "rgba(19,35,58,0.1)"}` }}>
                        <p className="text-base font-black font-mono leading-none" style={{ color: isRelevant ? "#f59e0b" : "hsl(45 100% 90%)" }}>{val}</p>
                        <p className="text-[9px] mt-1 font-semibold uppercase" style={{ color: "rgba(19,35,58,0.49)" }}>{l}</p>
                      </div>
                    );
                  })}
                  {sport === "NFL" && Object.entries(data.season ?? {}).slice(0, 8).map(([k, v]) => (
                    <div key={k} className="text-center py-2 px-1 rounded-lg" style={{ background: "rgba(19,35,58,0.06)", border: "1px solid rgba(19,35,58,0.1)" }}>
                      <p className="text-base font-black font-mono leading-none" style={{ color: "hsl(45 100% 90%)" }}>{String(v || "—")}</p>
                      <p className="text-[9px] mt-1 font-semibold uppercase" style={{ color: "rgba(19,35,58,0.49)" }}>{k.replace(/_/g, " ")}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* ── 3-window context panel (analysis only, no extra tables) ── */}
            {bet.line != null && (() => {
              const isUnder = pickSide === "UNDER";

              // Helper: avg + hit-rate for any game array
              function windowStats(games: any[]) {
                if (!games || games.length === 0) return null;
                const vals = games.map((g: any) => getGameStatValue(g));
                const avg  = parseFloat((vals.reduce((a: number, b: number) => a + b, 0) / vals.length).toFixed(1));
                const hits = vals.filter((v: number) => isUnder ? v < bet.line! : v >= bet.line!).length;
                const hitPct = Math.round((hits / vals.length) * 100);
                return { avg, hits, total: vals.length, hitPct };
              }

              const l5   = windowStats(data.recentGames);
              const l30  = windowStats(data.last30Games);
              const full = windowStats(data.allGames);

              // Season avg from the season object (fallback)
              const seasonVal = data.season ? getSeasonStatValue(data.season) : 0;
              const seasonAvg = seasonVal > 0 ? parseFloat(seasonVal.toFixed(1)) : null;

              // Sport-specific full-season label
              const sportUp = sport.toUpperCase();
              const fullLabel =
                sportUp === "MLB" ? `Full season (${data.gameCount ?? full?.total ?? "—"} G)` :
                sportUp === "NBA" ? `Full season (${data.gameCount ?? full?.total ?? "—"} G)` :
                sportUp === "NHL" ? `Full season (${data.gameCount ?? full?.total ?? "—"} G)` :
                sportUp === "NFL" ? `Full season (${data.gameCount ?? full?.total ?? "—"} G)` :
                "Full season";

              const windows = [
                { label: fullLabel,  stats: full,  color: "#6366f1", note: "Large sample — baseline" },
                { label: "Last 30 G", stats: l30,  color: "#f59e0b", note: "Medium sample — recent form" },
                { label: "Last 5 G",  stats: l5,   color: "#4ade80", note: "Hot streak window" },
              ];

              return (
                <div className="pt-1 space-y-3">
                  {/* Sample window summary */}
                  <div className="rounded-xl overflow-hidden" style={{ border: "1px solid rgba(19,35,58,0.11)" }}>
                    <div className="px-3 py-2" style={{ background: "rgba(19,35,58,0.06)", borderBottom: "1px solid rgba(19,35,58,0.1)" }}>
                      <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: "rgba(19,35,58,0.56)" }}>
                        Sample analysis — {statKey.label} vs {bet.line} line
                      </p>
                    </div>
                    <div className="divide-y" style={{ borderColor: "rgba(19,35,58,0.08)" }}>
                      {windows.map(({ label, stats, color, note }) => {
                        if (!stats) return null;
                        const overLine = stats.avg >= bet.line!;
                        const hitColor = stats.hitPct >= 60 ? "#4ade80" : stats.hitPct >= 40 ? "#fbbf24" : "#f87171";
                        return (
                          <div key={label} className="px-3 py-2.5 flex items-center gap-3">
                            {/* Window label */}
                            <div className="w-28 shrink-0">
                              <p className="text-[10px] font-bold" style={{ color }}>{label}</p>
                              <p className="text-[9px] mt-0.5" style={{ color: "rgba(19,35,58,0.42)" }}>{note}</p>
                            </div>
                            {/* Avg vs line bar */}
                            <div className="flex-1 space-y-1">
                              <div className="flex items-center justify-between text-[10px]">
                                <span style={{ color: "rgba(19,35,58,0.63)" }}>avg {stats.avg}</span>
                                <span className="font-mono font-bold" style={{ color: overLine === !isUnder ? "#4ade80" : "#f87171" }}>
                                  {overLine ? `+${(stats.avg - bet.line!).toFixed(1)}` : `${(stats.avg - bet.line!).toFixed(1)}`} vs line
                                </span>
                              </div>
                              <div className="relative h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(19,35,58,0.1)" }}>
                                <div className="h-full rounded-full" style={{
                                  width: `${Math.min((stats.avg / (bet.line! * 1.6)) * 100, 100)}%`,
                                  background: overLine === !isUnder ? "#4ade80" : "#f87171",
                                }} />
                                {/* Line marker */}
                                <div className="absolute top-0 bottom-0 w-px" style={{ left: `${Math.min((bet.line! / (bet.line! * 1.6)) * 100, 98)}%`, background: "rgba(19,35,58,0.7)" }} />
                              </div>
                            </div>
                            {/* Hit rate */}
                            <div className="w-16 text-right shrink-0">
                              <p className="text-xs font-black font-mono" style={{ color: hitColor }}>{stats.hitPct}%</p>
                              <p className="text-[9px]" style={{ color: "rgba(19,35,58,0.42)" }}>{stats.hits}/{stats.total} hit</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* L5 bar chart + game log (unchanged — only last 5 shown) */}
                  {data.recentGames && data.recentGames.length > 0 && (
                    <div className="space-y-4">
                      <MiniBarChart
                        games={data.recentGames.map((g: any) => ({
                          ...g,
                          _combo: statKey.isCombo ? getGameStatValue(g) : undefined,
                        }))}
                        statKey={statKey.isCombo ? "_combo" : (statKey.key === "reb" ? "trb" : statKey.key)}
                        propLine={bet.line}
                        label={statKey.label}
                        pickSide={pickSide}
                      />
                      <GameLogTable
                        games={data.recentGames.map((g: any) => ({
                          ...g,
                          _combo: statKey.isCombo ? getGameStatValue(g) : undefined,
                        }))}
                        sport={sport}
                        focusStatKey={statKey.isCombo ? "_combo" : (statKey.key === "reb" ? "trb" : statKey.key)}
                        focusStatLabel={statKey.label}
                        propLine={bet.line}
                        comboKeys={statKey.comboKeys}
                        pickSide={pickSide}
                      />
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        )}
        {!isLoading && (isError || !data) && (
          <div className="flex flex-col items-center gap-2 py-6">
            <p className="text-xs text-center" style={{ color: "rgba(19,35,58,0.56)" }}>Stats unavailable for {bet.playerName} right now.</p>
            <p className="text-[10px] text-center" style={{ color: "rgba(19,35,58,0.35)" }}>Try closing and reopening the drawer</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Similar Bets ──────────────────────────────────────────────────────────
function SimilarBets({ bet, onSelectBet }: { bet: Bet; onSelectBet: (b: Bet) => void }) {
  const { data: allBets } = useQuery<Bet[]>({ queryKey: ["/api/bets"], staleTime: 5 * 60 * 1000 });
  const similar = (allBets ?? [])
    .filter((b) => b.id !== bet.id && (
      (bet.playerName && b.playerName?.toLowerCase().includes(bet.playerName.split(" ")[0].toLowerCase())) ||
      (bet.homeTeam && b.homeTeam === bet.homeTeam) ||
      (bet.awayTeam && b.awayTeam === bet.awayTeam) ||
      (b.betType === bet.betType && b.sport === bet.sport)
    ))
    .sort((a, b) => (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0))
    .slice(0, 4);
  if (!similar.length) return null;
  const accent = SPORT_ACCENT[bet.sport?.toUpperCase()] ?? "#f59e0b";
  return (
    <div className="rounded-xl overflow-hidden" style={{ background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.1)" }}>
      <div className="flex items-center gap-2 px-4 py-3 border-b" style={{ borderColor: "rgba(19,35,58,0.1)" }}>
        <TrendingUp size={13} style={{ color: accent }} />
        <span className="text-xs font-bold" style={{ color: "rgba(19,35,58,0.7)" }}>Similar Bets</span>
        <span className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
          style={{ background: `${accent}18`, color: accent, border: `1px solid ${accent}30` }}>{similar.length}</span>
      </div>
      <div className="divide-y" style={{ borderColor: "rgba(19,35,58,0.07)" }}>
        {similar.map((b) => {
          const conf = b.confidenceScore ?? 0;
          const confColor = conf >= 85 ? "#4ade80" : conf >= 70 ? "#fbbf24" : "#f87171";
          return (
            <button key={b.id} onClick={() => onSelectBet(b)} className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-colors text-left">
              <div className="flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center font-black font-mono text-sm"
                style={{ background: `${confColor}18`, border: `1px solid ${confColor}30`, color: confColor }}>
                {conf}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold leading-tight line-clamp-1" style={{ color: "hsl(45 100% 90%)" }}>
                  {b.title.replace(/^\[TAKE (OVER|UNDER)[^\]]*\]\s*/, "")}
                </p>
                {b.playerName && <p className="text-[10px] mt-0.5" style={{ color: "rgba(19,35,58,0.56)" }}>👤 {b.playerName}</p>}
              </div>
              <ChevronRight size={13} style={{ color: "rgba(19,35,58,0.35)", flexShrink: 0 }} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Track Result ──────────────────────────────────────────────────────────
function TrackResult({ bet }: { bet: Bet }) {
  const { toast } = useToast();
  const mutation = useMutation({
    mutationFn: (status: string) => apiRequest("PATCH", `/api/bets/${bet.id}/status`, { status }),
    onSuccess: (_, status) => {
      queryClient.invalidateQueries({ queryKey: ["/api/bets"] });
      toast({ title: status === "won" ? "🎉 Marked as Won!" : status === "lost" ? "😔 Marked as Lost" : "🔄 Reset to Open", duration: 2000 });
    },
  });
  return (
    <div className="rounded-xl p-4 space-y-3" style={{ background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.1)" }}>
      <p className="text-xs font-bold" style={{ color: "rgba(19,35,58,0.7)" }}>Track Result</p>
      <div className="flex gap-2">
        <button onClick={() => mutation.mutate("won")} disabled={mutation.isPending}
          className="flex-1 py-2 rounded-lg text-xs font-bold transition-all hover:opacity-90"
          style={{ background: bet.status === "won" ? "rgba(74,222,128,0.25)" : "rgba(74,222,128,0.1)", color: "#4ade80", border: "1px solid rgba(74,222,128,0.3)" }}>
          ✓ Won
        </button>
        <button onClick={() => mutation.mutate("lost")} disabled={mutation.isPending}
          className="flex-1 py-2 rounded-lg text-xs font-bold transition-all hover:opacity-90"
          style={{ background: bet.status === "lost" ? "rgba(248,113,113,0.25)" : "rgba(248,113,113,0.1)", color: "#f87171", border: "1px solid rgba(248,113,113,0.3)" }}>
          ✗ Lost
        </button>
        {bet.status !== "open" && (
          <button onClick={() => mutation.mutate("open")} disabled={mutation.isPending}
            className="flex-1 py-2 rounded-lg text-xs font-bold transition-all hover:opacity-90"
            style={{ background: "rgba(19,35,58,0.08)", color: "rgba(19,35,58,0.7)", border: "1px solid rgba(19,35,58,0.17)" }}>
            Reset
          </button>
        )}
      </div>
    </div>
  );
}

// ── Main Drawer ───────────────────────────────────────────────────────────
interface BetDetailDrawerProps {
  bet: Bet | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectBet: (bet: Bet) => void;
}

export default function BetDetailDrawer({ bet, open, onOpenChange, onSelectBet }: BetDetailDrawerProps) {
  const [showShare, setShowShare] = useState(false);
  if (!bet) return null;

  const score = bet.confidenceScore ?? 0;
  const scoreColor = score >= 85 ? "#f59e0b" : score >= 70 ? "#22d3ee" : "#f87171";
  const ts = bet.teamStats as { pickSide?: string; pickedOdds?: number } | null;
  const pickSide = bet.betType === "player_prop" ? ts?.pickSide?.toUpperCase() : undefined;

  return (
    // shouldScaleBackground=false fixes Safari freeze/crash on iOS
    // dismissible=true keeps swipe-to-close working on mobile
    <Drawer open={open} onOpenChange={onOpenChange} shouldScaleBackground={false}>
      <DrawerContent
        // Safari fix: avoid outline which causes repaint issues
        // Use fixed height approach: 88dvh with fallback for older Safari
        className="ciq-ticket-drawer outline-none focus:outline-none"
        style={{
          background: "hsl(265 35% 7%)",
          borderTop: `2px solid ${scoreColor}`,
          // Height that works on Safari iOS — use dvh with px fallback
          height: "88dvh",
          maxHeight: "88dvh",
          display: "flex",
          flexDirection: "column",
          // Safari needs this to not extend under the home indicator
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        {/* Header — fixed, never scrolls */}
        <div className="flex-shrink-0">
          {/* Drag handle */}
          <div className="mx-auto mt-3 mb-2 h-1 w-12 rounded-full" style={{ background: "rgba(19,35,58,0.25)" }} />

          <div className="flex items-start gap-3 px-4 pt-1 pb-3 border-b" style={{ borderColor: "rgba(19,35,58,0.11)" }}>
            {/* Confidence ring */}
            <div className="relative flex-shrink-0" style={{ width: 52, height: 52 }}>
              <svg width={52} height={52} viewBox="0 0 52 52">
                <circle cx={26} cy={26} r={21} fill="none" stroke="rgba(19,35,58,0.08)" strokeWidth="4" />
                <circle cx={26} cy={26} r={21} fill="none" stroke={scoreColor} strokeWidth="4"
                  strokeDasharray={2 * Math.PI * 21} strokeDashoffset={2 * Math.PI * 21 * (1 - score / 100)}
                  strokeLinecap="round" transform="rotate(-90 26 26)"
                  style={{ filter: `drop-shadow(0 0 6px ${scoreColor}88)` }} />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-sm font-black font-mono leading-none" style={{ color: scoreColor }}>{score}</span>
              </div>
            </div>

            <div className="flex-1 min-w-0">
              {pickSide && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black uppercase mb-1"
                  style={{ background: pickSide === "OVER" ? "rgba(74,222,128,0.15)" : "rgba(96,165,250,0.15)", color: pickSide === "OVER" ? "#4ade80" : "#60a5fa", border: `1px solid ${pickSide === "OVER" ? "rgba(74,222,128,0.3)" : "rgba(96,165,250,0.3)"}` }}>
                  {pickSide} {bet.line != null ? `${bet.line}` : ""}
                </span>
              )}
              <p className="text-sm font-bold leading-tight" style={{ color: "hsl(45 100% 92%)" }}>
                {bet.title.replace(/^\[TAKE (OVER|UNDER)[^\]]*\]\s*/, "")}
              </p>
              {bet.playerName && <p className="text-[11px] mt-0.5" style={{ color: "rgba(19,35,58,0.7)" }}>👤 {bet.playerName}</p>}
              {bet.homeTeam && <p className="text-[11px]" style={{ color: "rgba(19,35,58,0.56)" }}>{bet.awayTeam} @ {bet.homeTeam}</p>}
              {bet.gameTime && <p className="text-[10px] mt-0.5" style={{ color: "rgba(19,35,58,0.49)" }}>{formatDistanceToNow(new Date(bet.gameTime), { addSuffix: true })}</p>}
            </div>

            {/* Share button */}
            <button
              onClick={() => setShowShare(true)}
              className="flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold"
              style={{ background: "rgba(184,147,10,0.1)", color: "#b8930a", border: "1px solid rgba(184,147,10,0.25)", WebkitTapHighlightColor: "transparent" }}
            >
              <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"><circle cx={18} cy={5} r={3}/><circle cx={6} cy={12} r={3}/><circle cx={18} cy={19} r={3}/><line x1={8.59} y1={13.51} x2={15.42} y2={17.49}/><line x1={15.41} y1={6.51} x2={8.59} y2={10.49}/></svg>
              Share
            </button>

            <DrawerClose asChild>
              <button
                className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center"
                style={{ background: "rgba(19,35,58,0.11)", WebkitTapHighlightColor: "transparent" }}
              >
                <X size={15} style={{ color: "rgba(19,35,58,0.7)" }} />
              </button>
            </DrawerClose>

            {showShare && (
              <ShareCard
                type={bet.betType === "player_prop" ? "prop" : "team"}
                data={bet}
                onClose={() => setShowShare(false)}
              />
            )}
          </div>
        </div>

        {/* Scrollable content area
            Safari fix: explicit flex-1 + overflow-y-auto + -webkit-overflow-scrolling touch
            The key is the parent must have a defined height (flex column + flex-1 child)
        */}
        <div
          className="flex-1 overflow-y-auto"
          style={{
            // Safari requires explicit -webkit-overflow-scrolling for momentum scrolling
            WebkitOverflowScrolling: "touch" as any,
            // Prevent scroll from propagating to the page behind the drawer on Safari
            overscrollBehavior: "contain",
            // Min-height 0 forces flex child to respect parent height on Safari
            minHeight: 0,
          }}
        >
          <div className="px-4 py-4 space-y-4">
            {/* Odds bar */}
            {(bet.overOdds != null || bet.underOdds != null) && (
              <OddsBar overOdds={bet.overOdds} underOdds={bet.underOdds} pickSide={pickSide} />
            )}

            {/* Player stats with game log */}
            {bet.playerName && <PlayerStatsSection bet={bet} />}

            {/* Score + Edge explainer */}
            <ScoreExplainer bet={bet} />

            {/* Research summary */}
            {bet.researchSummary && (
              <div className="rounded-xl p-4" style={{ background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.1)" }}>
                <div className="flex items-center gap-2 mb-2">
                  <BookOpen size={13} style={{ color: "#a78bfa" }} />
                  <span className="text-xs font-bold" style={{ color: "rgba(19,35,58,0.7)" }}>Analysis</span>
                </div>
                <p className="text-xs leading-relaxed" style={{ color: "rgba(19,35,58,0.7)" }}>{bet.researchSummary}</p>
              </div>
            )}

            {/* Similar bets */}
            <SimilarBets bet={bet} onSelectBet={onSelectBet} />

            {/* Track result */}
            <TrackResult bet={bet} />

            {/* Bottom padding for safe area + breathing room */}
            <div style={{ height: "max(24px, env(safe-area-inset-bottom, 24px))" }} />
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
