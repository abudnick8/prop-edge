import { useQuery, useQueries, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useState, useEffect, useCallback } from "react";
import { RefreshCw, ExternalLink, X, TrendingUp, TrendingDown, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Info, Trophy, SlidersHorizontal } from "lucide-react";
import { Link } from "wouter";
import { addWsListener } from "@/hooks/useWebSocket";
import { CheatSheetButton } from "@/components/CheatSheet";
import { getPlayerTeam } from "@/data/playerTeams";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, ReferenceLine, CartesianGrid,
} from "recharts";


// ── Detect a bare game total leg with no matchup context ──
// e.g. "Over 205.5 points scored" — needs a game label appended
const BARE_TOTAL_RE = /^(?:over|under)\s+[\d.]+\s+(?:points?|runs?|goals?|pts?)(?:\s+scored)?$/i;

function annotateLegWithContext(
  legText: string,
  allLegs: string[],
  legIndex: number
): { text: string; isBareTotal: boolean } {
  if (!BARE_TOTAL_RE.test(legText.trim())) return { text: legText, isBareTotal: false };

  // Try to find a team-win leg to infer the game — look for other legs that name teams
  const teamWinRe = /^(.+?)\s+to\s+Win/i;
  const winLegs = allLegs
    .map(l => l.replace(/^(YES|NO)\s+/i, "").trim())
    .filter(l => teamWinRe.test(l));

  // If exactly 2 team-win legs found in the combo, deduce this is THEIR game total
  if (winLegs.length === 2) {
    const t1 = (winLegs[0].match(teamWinRe)?.[1] ?? "").replace(/\s*\(\w+\)$/, "").trim();
    const t2 = (winLegs[1].match(teamWinRe)?.[1] ?? "").replace(/\s*\(\w+\)$/, "").trim();
    return { text: `${legText} (${t1} vs ${t2})`, isBareTotal: true };
  }

  // Can't determine — mark it so we render a context warning
  return { text: legText, isBareTotal: true };
}

// ── Client-side title parser (fallback for raw strings that slipped through) ──
function parseRawTitle(title: string, isParlay?: boolean, legs?: string[] | null): { displayLegs: string[] | null; summaryTitle: string } {
  if (isParlay && legs && legs.length > 0) return { displayLegs: legs, summaryTitle: title };

  // Detect cross-category strings: contains ",no " or ",yes " mid-string
  if (/,\s*(yes|no)\s+/i.test(title)) {
    const tokens = title.split(/(,\s*(?:yes|no)\s+)/i);
    const rawLegs: string[] = [];
    let current = tokens[0].trim();
    for (let i = 1; i < tokens.length; i += 2) {
      rawLegs.push(current);
      const sideMatch = tokens[i].match(/(yes|no)/i);
      const side = sideMatch ? sideMatch[1].toUpperCase() : 'YES';
      current = side + ' ' + (tokens[i + 1] ?? '').trim();
    }
    if (current) rawLegs.push(current);
    if (rawLegs.length >= 2) {
      const displayLegs = rawLegs.map(leg => {
        const m = leg.match(/^(YES|NO)\s+(.+)$/i);
        if (m) return `${m[1].toUpperCase()} ${m[2].trim()}`;
        return `YES ${leg.trim()}`;
      });
      const firstClean = displayLegs[0].replace(/^(YES|NO)\s+/i, '');
      const teamMatch = firstClean.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+/i);
      const teamName = teamMatch ? teamMatch[1] : 'Multi-team';
      return { displayLegs, summaryTitle: `${teamName} +${displayLegs.length - 1} more (${displayLegs.length}-leg combo)` };
    }
  }

  return { displayLegs: null, summaryTitle: title };
}

// ── Types ─────────────────────────────────────────────────────────────────────
interface PredMkt {
  id: string;
  source: "kalshi" | "polymarket";
  title: string;
  event: string;
  sport: "NFL" | "NBA" | "MLB" | "NHL" | "Other";
  yesPrice: number;
  noPrice: number;
  bestBid: number;
  bestAsk: number;
  spread: number;
  vol24h: number;
  volSpike: number;
  ph1: number;
  pd1: number;
  fairValue: number;
  edge: number;
  priceRating: "fair" | "good_buy" | "great_buy" | "overpriced";
  entryPrice: number;
  exitTarget: number;
  signalCount?: number;
  isWhaleAlert: boolean;
  whaleDirection: "yes" | "no" | null;
  whalePriceMovePct: number;
  smartScore?: number;
  liquidityNum?: number;
  pw1?: number;
  legs?: string[] | null;
  legGames?: (string | null)[] | null;
  legPlayerTeams?: (string | null)[] | null;
  isParlay?: boolean;
  gameTime: string | null;
  polyUrl?: string;
  kalshiUrl?: string;
  crossValidated: boolean;
  crossPrice: number | null;
  crossSource: "kalshi" | "polymarket" | null;
  crossDelta: number | null;
  previousPrice?: number | null;
  openTime?: string | null;
  // Smart Wallet fields
  smartWalletCount?: number;
  smartWalletUSDC?: number;
  smartWalletDir?: "yes" | "no" | "mixed" | null;
  smartWalletHolders?: string[];
}

interface HistoryPoint { t: number | string; p: number; }
interface HistoryResponse {
  source: string;
  history: HistoryPoint[];
  hasRealData?: boolean;
  isSynthetic?: boolean;
  tokenId?: string | null;
}

// ── Kronos AI types ───────────────────────────────────────────────────
interface KronosForecastPoint {
  step: number;
  price_cents: number;
  ci_low: number;
  ci_high: number;
}
interface KronosResponse {
  signal: "bullish" | "bearish" | "neutral";
  strength: number;
  forecast: KronosForecastPoint[];
  explanation: string;
  action?: string;
  trend_slope: number;
  volatility: number;
  volatility_regime?: "high" | "medium" | "low";
  momentum: number;
  r2?: number;
  data_points?: number;
  current_cents?: number;
  projected_cents?: number;
  sr: { support: number | null; resistance: number | null };
  line_movement?: { short_slope: number; long_slope: number; bias: string; divergence: number };
  late_breaking?: { detected: boolean; direction: string | null; magnitude: number };
  crossover?: string;
  tossup?: boolean;
  error?: string;
  cached?: boolean;
  // Sports pick overlay (added by Express after Python model runs)
  pick_label?:      string;   // "BUY YES @ 42¢" | "BUY NO @ 61¢" | "PASS — No Clear Edge"
  pick_side?:       "yes" | "no" | "pass";
  pick_confidence?: number;
  pick_reasoning?:  string;
  pick_edge_cents?: number;
  pick_roi_est?:    string;
  pick_grade?:      "A" | "B" | "C" | "D" | "F";
}
type KronosFilter = "all" | "bullish" | "bearish" | "strong" | "tossup";
type KronosSort   = "default" | "kronos_strength" | "kronos_bullish" | "kronos_bearish";

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmtCents(v: number) {
  const cents = v * 100;
  if (cents < 1 && cents > 0) return `${cents.toFixed(1)}¢`;
  return `${Math.round(cents)}¢`;
}
function fmtPct(v: number)   { return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`; }
function fmtVol(v: number)   {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000)     return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}
// ── Purchase type badge (client-side heuristic — no extra API call per card) ──
// Based on vol24h pattern: single purchase, multiple entries, or ongoing position-building
function classifyPurchaseType(vol24h: number, source: "kalshi" | "polymarket", smartScore: number): "single" | "multiple" | "ongoing" {
  if (source === "polymarket") {
    // Polymarket: large whales often make a single massive buy
    // $100K-$250K = likely single; $250K-$500K = likely multiple; >$500K = ongoing
    if (smartScore >= 80) return "ongoing";
    if (smartScore >= 40) return "multiple";
    return "single";
  }
  // Kalshi: lower volumes, so lower thresholds
  if (vol24h >= 20_000) return "ongoing";
  if (vol24h >= 8_000)  return "multiple";
  return "single";
}

const PURCHASE_TYPE_CFG = {
  single:   { label: "Single Buy",  color: "#60a5fa", bg: "rgba(96,165,250,0.12)",   border: "rgba(96,165,250,0.30)",   icon: "1×" },
  multiple: { label: "Multi-Entry", color: "#c084fc", bg: "rgba(192,132,252,0.12)",  border: "rgba(192,132,252,0.30)",  icon: "2×" },
  ongoing:  { label: "Building",    color: "#34d399", bg: "rgba(52,211,153,0.12)",   border: "rgba(52,211,153,0.30)",   icon: "📈" },
} as const;

function PurchaseTypeBadge({ vol24h, source, smartScore }: { vol24h: number; source: "kalshi" | "polymarket"; smartScore: number }) {
  const type = classifyPurchaseType(vol24h, source, smartScore);
  const cfg  = PURCHASE_TYPE_CFG[type];
  return (
    <span
      className="text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded border inline-flex items-center gap-0.5"
      style={{ color: cfg.color, background: cfg.bg, borderColor: cfg.border }}
      title={
        type === "single"   ? "One large single-transaction purchase"
        : type === "multiple" ? "Multiple separate buy transactions"
        : "Continuously building position — same buyer buying repeatedly"
      }
    >
      {cfg.icon} {cfg.label}
    </span>
  );
}

function timeUntil(gameTime: string | null) {
  if (!gameTime) return null;
  const diff = new Date(gameTime).getTime() - Date.now();
  if (diff <= 0) return null;
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const RATING_CONFIG = {
  great_buy:  { label: "Great Buy",  color: "#15803d", bg: "rgba(34,197,94,0.10)",   border: "rgba(34,197,94,0.35)",   icon: "🔥" },
  good_buy:   { label: "Good Buy",   color: "#4d7c0f", bg: "rgba(134,239,172,0.08)", border: "rgba(134,239,172,0.25)", icon: "✅" },
  fair:       { label: "Fair Price", color: "#475569", bg: "rgba(148,163,184,0.06)", border: "rgba(148,163,184,0.18)", icon: "⚖️" },
  overpriced: { label: "Overpriced", color: "#b91c1c", bg: "rgba(239,68,68,0.08)",   border: "rgba(239,68,68,0.30)",   icon: "⚠️" },
};
const SOURCE_COLOR: Record<string, string> = { kalshi: "#f59e0b", polymarket: "#6366f1" };

const SPORT_TABS: { id: string; label: string; emoji: string }[] = [
  { id: "all", label: "All",   emoji: "🌐" },
  { id: "NFL", label: "NFL",   emoji: "🏈" },
  { id: "NBA", label: "NBA",   emoji: "🏀" },
  { id: "MLB", label: "MLB",   emoji: "⚾" },
  { id: "NHL", label: "NHL",   emoji: "🏒" },
  { id: "Other", label: "Other", emoji: "🌍" },
];

type RatingFilter = "all" | "whale" | "great_buy" | "good_buy" | "fair" | "overpriced";
const RATING_TABS: { id: RatingFilter; label: string; emoji: string }[] = [
  { id: "all",        label: "All",          emoji: "🌐" },
  { id: "whale",      label: "Whale Alerts", emoji: "🐋" },
  { id: "great_buy",  label: "Great Buys",   emoji: "🔥" },
  { id: "good_buy",   label: "Good Buys",    emoji: "✅" },
  { id: "fair",       label: "Fair",         emoji: "⚖️" },
  { id: "overpriced", label: "Overpriced",   emoji: "⚠️" },
];

// ── Price History Drawer ──────────────────────────────────────────────────────
// ── Parse a leg string into structured detail fields ─────────────────────────
function parseLegDetail(leg: string, event: string, sport: string) {
  const side = leg.match(/^(YES|NO)/i)?.[1]?.toUpperCase() ?? "YES";
  const body = leg.replace(/^(YES|NO)\s+/i, "").trim();

  // ── Check game total FIRST (over/under X runs/points/goals)
  // e.g. "Over 7.5 runs scored", "Under 205.5 points"
  const totalMatch = body.match(/^(over|under)\s+([\d.]+)\s*(.*)/i);

  // ── Team win / spread / moneyline
  const teamWinMatch = !totalMatch && body.match(/^(.+?)\s+(wins?|leads?|scores?|advances?|covers?|beats?|to win)/i);

  // ── Player prop: "Name: Line StatType" or "Name Line StatType"
  // Only match if body does NOT start with over/under/team condition
  const propMatch = !totalMatch && !teamWinMatch && (
    body.match(/^(.+?):\s*([\d.]+[+\-]?)\s*(.*)$/) ||
    body.match(/^(.+?)\s+([\d.]+[+\-]?)\s+(.+)$/)
  );

  let player: string | null = null;
  let line: string | null = null;
  let statType: string | null = null;
  let isGameTotal = false;
  let condition = body;

  if (totalMatch) {
    isGameTotal = true;
    line     = totalMatch[2].trim();
    statType = (totalMatch[3] || "runs").trim();
    condition = `${totalMatch[1].toUpperCase()} ${line} ${statType}`;
  } else if (propMatch) {
    player   = propMatch[1].trim();
    line     = propMatch[2].trim();
    statType = propMatch[3].trim() || null;
    condition = `${side === "YES" ? "HIT" : "MISS"} — ${player} ${line}${statType ? " " + statType : ""}`;
  } else if (teamWinMatch) {
    player    = teamWinMatch[1].trim();
    condition = body;
  }

  // Direction label
  const dirLabel = side === "YES" ? "✅ YES — Betting this hits" : "❌ NO — Betting this misses";

  // Implied meaning
  let meaning = "";
  if (isGameTotal && line) {
    const gameLabel = event && /[@vs\s]/.test(event) && !/^KX/i.test(event) ? event : "this game";
    meaning = `The combined runs/score in ${gameLabel} must go ${totalMatch![1].toLowerCase()} ${line}${statType && statType !== "runs" ? " " + statType : ""}.`;
  } else if (propMatch && player && line) {
    const lineNum = parseFloat(line.replace(/[+\-]/, ""));
    const dir = line.includes("+") ? "at least" : "exactly";
    meaning = `${player} must record ${dir} ${lineNum}${statType ? " " + statType : ""} in this game.`;
  } else if (teamWinMatch) {
    meaning = `${teamWinMatch[1]} must ${teamWinMatch[2].toLowerCase()} as the ${side === "YES" ? "winner" : "loser"}.`;
  }

  return { side, body, player, line, statType, isGameTotal, condition, dirLabel, meaning };
}

function ExpandableLegs({ displayLegs, rawLegs, event, sport, legGames, legPlayerTeams, gameTime }: {
  displayLegs: string[];
  rawLegs: string[] | null;
  event: string;
  sport: string;
  legGames?: (string | null)[] | null;
  legPlayerTeams?: (string | null)[] | null;
  gameTime?: string | null;
}) {
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  return (
    <div className="mt-1">
      <p className="text-[11px] font-bold text-orange-300 mb-2.5">
        {displayLegs.length}-Leg Combo · tap each to see full condition
      </p>
      <div className="flex flex-col gap-2">
        {displayLegs.map((leg, i) => {
          const isYes = leg.startsWith("YES");
          const rawLegText = leg.replace(/^(YES|NO)\s+/, "");
          const { text: legText, isBareTotal } = annotateLegWithContext(rawLegText, displayLegs, i);
          const isExpanded = expandedIdx === i;
          const legGame = legGames?.[i] ?? null;
          const detail = parseLegDetail(leg, legGame ?? event, sport);
          // Use static lookup first (instant), fall back to server-resolved value
          const legPlayerTeam = detail.player
            ? (getPlayerTeam(detail.player) ?? legPlayerTeams?.[i] ?? null)
            : null;
          return (
            <button
              key={i}
              onClick={() => setExpandedIdx(isExpanded ? null : i)}
              className={`flex flex-col gap-0 px-3 py-2.5 rounded-lg border text-left w-full transition-all ${
                isYes
                  ? "bg-green-500/5 border-green-500/20 hover:bg-green-500/10"
                  : "bg-red-500/5 border-red-500/20 hover:bg-red-500/10"
              }`}
            >
              {/* Collapsed row */}
              <div className="flex items-start gap-2.5">
                <span className={`shrink-0 font-black text-[10px] px-2 py-1 rounded tracking-widest mt-0.5 ${
                  isYes ? "bg-green-500/25 text-green-400" : "bg-red-500/25 text-red-400"
                }`}>
                  {isYes ? "YES" : "NO"}
                </span>
                <div className="flex-1 min-w-0">
                  <span className={`leading-snug font-semibold text-[12px] ${isYes ? "text-foreground" : "text-muted-foreground"}`}>
                    {legText}
                  </span>
                  {isBareTotal && !legText.includes("(") && !isExpanded && (
                    <p className="text-[10px] text-amber-400/80 mt-0.5">⚠ Game total — see other legs for matchup</p>
                  )}
                </div>
                <span className="shrink-0 text-foreground/40 mt-1">
                  {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </span>
              </div>

              {/* Expanded detail panel */}
              {isExpanded && (
                <div className="mt-2.5 pt-2.5 border-t border-white/10 flex flex-col gap-2 text-[11px]">
                  {/* Direction */}
                  <div className="flex items-center gap-1.5">
                    <span className={`font-bold text-[10px] px-2 py-0.5 rounded ${
                      isYes ? "bg-green-500/20 text-green-400" : "bg-red-500/20 text-red-400"
                    }`}>{detail.dirLabel}</span>
                  </div>

                  {/* Structured fields */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {/* Game total leg — show matchup as primary field */}
                    {detail.isGameTotal && legGame && /[@vs\s]/.test(legGame) && !/^KX/i.test(legGame) && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Matchup</span>
                        <span className="font-semibold text-foreground leading-snug">{legGame}</span>
                      </>
                    )}
                    {detail.isGameTotal && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Bet Type</span>
                        <span className="font-semibold text-foreground">Game Total</span>
                      </>
                    )}
                    {/* Player prop leg */}
                    {!detail.isGameTotal && detail.player && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">
                          {detail.line ? "Player" : "Team"}
                        </span>
                        <span className="font-semibold text-foreground">{detail.player}</span>
                      </>
                    )}
                    {!detail.isGameTotal && detail.player && detail.line && legPlayerTeam && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Team</span>
                        <span className="font-semibold text-foreground">{legPlayerTeam}</span>
                      </>
                    )}
                    {/* Game for player prop (from legGames) */}
                    {!detail.isGameTotal && legGame && /[@vs\s]/.test(legGame) && !/^KX/i.test(legGame) && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Game</span>
                        <span className="font-semibold text-foreground leading-snug">{legGame}</span>
                      </>
                    )}
                    {detail.line && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Line</span>
                        <span className="font-mono font-bold text-amber-400">{detail.line}</span>
                      </>
                    )}
                    {detail.statType && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Stat</span>
                        <span className="font-semibold text-foreground">{detail.statType}</span>
                      </>
                    )}
                    {sport && sport !== "Other" && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Sport</span>
                        <span className="font-semibold text-foreground">{sport}</span>
                      </>
                    )}
                    {gameTime && (
                      <>
                        <span className="text-foreground/50 uppercase text-[9px] tracking-wide">Game Time</span>
                        <span className="font-semibold text-foreground">{new Date(gameTime).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                      </>
                    )}
                  </div>

                  {/* Plain-English meaning */}
                  {detail.meaning && (
                    <div className="rounded-md px-2.5 py-2 text-[11px] text-foreground/80 leading-snug"
                      style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
                      {detail.meaning}
                    </div>
                  )}

                  {/* Full raw condition */}
                  <p className="text-[9px] text-foreground/35 mt-0.5 leading-snug">
                    Raw: {leg}
                  </p>
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function HistoryDrawer({ m, onClose }: { m: PredMkt; onClose: () => void }) {
  const cfg = RATING_CONFIG[m.priceRating] ?? RATING_CONFIG.fair;
  const url = m.polyUrl ?? m.kalshiUrl ?? "#";

  const { data: histData, isLoading: histLoading } = useQuery<HistoryResponse>({
    queryKey: ["/api/prediction-markets/history", m.id],
    queryFn: () => apiRequest("GET", `/api/prediction-markets/history/${m.id}`).then(r => r.json()),
    staleTime: 60_000,
  });

  // Kronos AI forecast (lazy — fires when drawer opens)
  const { data: kronosData, isLoading: kronosLoading } = useQuery<KronosResponse>({
    queryKey: ["/api/prediction-markets/kronos", m.id],
    queryFn: () => apiRequest("GET", `/api/prediction-markets/kronos/${m.id}?steps=12`).then(r => r.json()),
    staleTime: 5 * 60_000,
    retry: false,
  });

  // Fetch real transaction type for whale alerts (lazy — only when drawer is open)
  const { data: txData } = useQuery<{ purchaseType: "single" | "multiple" | "ongoing"; txCount: number; source?: string }>({
    queryKey: ["/api/prediction-markets/txtype", m.id],
    queryFn: () => apiRequest("GET", `/api/prediction-markets/txtype/${m.id}`).then(r => r.json()),
    enabled: m.isWhaleAlert,
    staleTime: 2 * 60_000,
  });

  const drawerPurchaseType = txData?.purchaseType ??
    classifyPurchaseType(m.vol24h, m.source, m.smartScore ?? 0);

  const history = (histData?.history ?? []).map((p, i) => ({
    idx: i,
    price: Math.round(p.p * 100),
    label: p.t ? new Date(typeof p.t === "number" ? p.t * 1000 : p.t).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : `${i}`,
  }));

  const currentCents = Math.round(m.yesPrice * 100);
  const fairCents    = Math.round(m.fairValue * 100);
  const roi = m.entryPrice > 0 ? ((m.exitTarget - m.entryPrice) / m.entryPrice * 100) : 0;

  // Determine chart color based on trend
  const chartColor = history.length >= 2 && history[history.length - 1].price > history[0].price
    ? "#22c55e" : "#ef4444";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center"
      style={{ background: "rgba(0,0,0,0.7)" }}
      onClick={onClose}
    >
      <div
        className="ciq-unfold ciq-chart w-full md:max-w-2xl bg-card border border-border rounded-t-2xl md:rounded-2xl p-5 flex flex-col gap-4 max-h-[92vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center flex-wrap gap-1.5 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: SOURCE_COLOR[m.source] }}>
                {m.source === "kalshi" ? "Kalshi" : "Polymarket"}
              </span>
              {m.sport && m.sport !== "Other" && (
                <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-white/10 text-foreground/90 border border-white/20">
                  {m.sport}
                </span>
              )}
            </div>
            {(() => {
              const { displayLegs, summaryTitle } = parseRawTitle(m.title, m.isParlay, m.legs);
              if (displayLegs && displayLegs.length > 0) {
                return (
                  <ExpandableLegs displayLegs={displayLegs} rawLegs={m.legs ?? null} event={m.event} sport={m.sport} legGames={m.legGames} legPlayerTeams={m.legPlayerTeams} gameTime={m.gameTime} />
                );
              }
              return (
                <>
                  <p className="text-base font-bold text-foreground leading-snug">{m.title}</p>
                  {m.event !== m.title && (
                    <p className="text-xs text-muted-foreground mt-0.5">{m.event}</p>
                  )}
                </>
              );
            })()}
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors shrink-0 p-1">
            <X size={18} />
          </button>
        </div>

        {/* Rating + cross-validation row */}
        <div className="flex flex-wrap gap-2">
          <span
            className="text-[10px] font-black uppercase tracking-wide px-2.5 py-1 rounded-md border"
            style={{ color: cfg.color, borderColor: cfg.border, background: cfg.bg }}
          >
            {cfg.icon} {cfg.label}
          </span>
          {m.isWhaleAlert && (
            <span className="text-[10px] font-black uppercase tracking-wide px-2.5 py-1 rounded-md bg-orange-500/15 text-orange-300 border border-orange-500/30 animate-pulse inline-flex items-center gap-1.5">
              🐋 Whale Alert
              {(m.smartScore ?? 0) > 0 && (
                <span className="text-[9px] bg-orange-400/20 px-1 py-0.5 rounded font-mono">{m.smartScore}/100</span>
              )}
            </span>
          )}
          {m.isWhaleAlert && (
            <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              Purchase pattern:
              <PurchaseTypeBadge vol24h={m.vol24h} source={m.source} smartScore={m.smartScore ?? 0} />
              {txData?.source === "clob" && txData.txCount > 0 && (
                <span className="text-[9px] text-foreground/70">({txData.txCount}× via CLOB)</span>
              )}
            </span>
          )}
          {m.crossValidated && m.crossDelta !== null && (
            <span
              className="flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-md border"
              style={m.crossDelta <= 3
                ? { background: "rgba(34,197,94,0.10)", borderColor: "rgba(34,197,94,0.35)", color: "#22c55e" }
                : { background: "rgba(239,68,68,0.10)", borderColor: "rgba(239,68,68,0.35)", color: "#ef4444" }}
            >
              {m.crossDelta <= 3
                ? <><CheckCircle2 size={10} /> Prices agree ({m.crossDelta}¢ delta)</>
                : <><AlertTriangle size={10} /> Price gap vs {m.crossSource}: {m.crossDelta}¢</>}
            </span>
          )}
          {!m.crossValidated && (
            <span className="text-[10px] px-2.5 py-1 rounded-md border border-border text-muted-foreground">
              Single source only
            </span>
          )}
        </div>

        {/* Price chart */}
        <div className="bg-background/60 rounded-xl border border-border p-3">
          <div className="flex items-center justify-between mb-3">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-bold">
              Price History (YES contract)
            </p>
            {!histLoading && histData && (
              <span className={`text-[9px] font-bold px-2 py-0.5 rounded border ${
                histData.hasRealData
                  ? "bg-cyan-500/15 text-cyan-400 border-cyan-500/30"
                  : "bg-yellow-500/10 text-amber-400 border-yellow-500/20"
              }`}>
                {histData.hasRealData ? "Live CLOB Data" : histData.isSynthetic ? "Est. (no public history)" : "Est. from price changes"}
              </span>
            )}
          </div>
          {histLoading ? (
            <div className="h-40 flex items-center justify-center text-muted-foreground text-xs animate-pulse">
              Loading chart…
            </div>
          ) : history.length < 2 ? (
            <div className="h-40 flex flex-col items-center justify-center text-muted-foreground">
              <p className="text-2xl mb-2">📊</p>
              <p className="text-xs">No price history available</p>
              <p className="text-[10px] mt-1">Current price: {fmtCents(m.yesPrice)}</p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={195}>
              <AreaChart data={history} margin={{ top: 10, right: 12, bottom: 2, left: -12 }}>
                <defs>
                  <linearGradient id={`grad-${m.id}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor={chartColor} stopOpacity={0.32} />
                    <stop offset="95%" stopColor={chartColor} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.16)" />
                <XAxis dataKey="label" tick={{ fill: "#94a3b8", fontSize: 11 }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
                <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} tickLine={false} axisLine={false} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={v => `${v}¢`} width={40} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    border: "1px solid rgba(148,163,184,0.28)",
                    borderRadius: 10,
                    fontSize: 12,
                    color: "#f8fafc",
                    boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
                  }}
                  formatter={(v: number) => [`${v}¢ (${v}%)`, "YES Price"]}
                  labelStyle={{ color: "#94a3b8", fontWeight: 600, marginBottom: 4 }}
                />
                <ReferenceLine y={50} stroke="rgba(148,163,184,0.25)" strokeDasharray="2 4" />
                <ReferenceLine y={fairCents} stroke="#22d3ee" strokeDasharray="5 4" strokeWidth={1.6} label={{ value: `Fair ${fairCents}¢`, fill: "#22d3ee", fontSize: 10, fontWeight: 700, position: "insideTopRight" }} />
                <ReferenceLine y={currentCents} stroke={chartColor} strokeDasharray="2 3" strokeWidth={1.2} />
                <Area isAnimationActive={false} type="monotone" dataKey="price" stroke={chartColor} strokeWidth={2.4} fill={`url(#grad-${m.id})`} dot={false} activeDot={{ r: 5, fill: chartColor, stroke: "#0f172a", strokeWidth: 2 }} />
              </AreaChart>
            </ResponsiveContainer>
          )}
          {/* Chart legend */}
          <div className="flex items-center flex-wrap gap-4 mt-2.5 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium"><span className="w-4 h-0 border-t-2 border-dashed border-cyan-400 inline-block" /> Fair Value ({fairCents}¢)</span>
            <span className="inline-flex items-center gap-1.5 font-medium"><span className="w-4 h-[2.5px] rounded-full inline-block" style={{ background: chartColor }} /> Market YES Price ({currentCents}¢)</span>
          </div>
        </div>

        {/* Price grid */}
        <div className="grid grid-cols-4 gap-3">
          {[
            { label: "Current",  val: fmtCents(m.yesPrice),   color: "text-foreground" },
            { label: "Fair Value", val: fmtCents(m.fairValue), color: "text-cyan-400"   },
            { label: m.priceRating === "overpriced" ? "NO Entry" : "Entry",  val: fmtCents(m.entryPrice), color: m.priceRating === "overpriced" ? "text-red-400" : "text-amber-400" },
            { label: m.priceRating === "overpriced" ? "NO Target" : "Target", val: fmtCents(m.exitTarget), color: "" },
          ].map(item => (
            <div key={item.label} className="text-center bg-background/40 rounded-lg py-2 px-1 border border-border">
              <p className="text-[9px] text-muted-foreground uppercase tracking-wide mb-1">{item.label}</p>
              <p className={`font-mono font-black text-sm ${item.color}`} style={item.label === "Target" ? { color: cfg.color } : {}}>{item.val}</p>
            </div>
          ))}
        </div>

        {/* Cross-validation detail */}
        {m.crossValidated && m.crossPrice !== null && (
          <div
            className="rounded-xl border px-4 py-3"
            style={m.crossDelta !== null && m.crossDelta > 3
              ? { background: "rgba(239,68,68,0.07)", borderColor: "rgba(239,68,68,0.3)" }
              : { background: "rgba(34,197,94,0.07)", borderColor: "rgba(34,197,94,0.3)" }}
          >
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground mb-2">
              🔁 Cross-Validation ({m.source === "kalshi" ? "Kalshi" : "Polymarket"} vs {m.crossSource})
            </p>
            <div className="flex items-center gap-6 text-xs">
              <div>
                <p className="text-[9px] text-muted-foreground uppercase">This market</p>
                <p className="font-mono font-bold text-foreground">{fmtCents(m.yesPrice)}</p>
              </div>
              <div>
                <p className="text-[9px] text-muted-foreground uppercase">{m.crossSource}</p>
                <p className="font-mono font-bold text-foreground">{fmtCents(m.crossPrice)}</p>
              </div>
              <div>
                <p className="text-[9px] text-muted-foreground uppercase">Delta</p>
                <p className={`font-mono font-bold ${m.crossDelta !== null && m.crossDelta > 3 ? "text-red-400" : "text-green-400"}`}>
                  {m.crossDelta}¢ {m.crossDelta !== null && m.crossDelta > 5 ? "⚠️ Discrepancy" : ""}
                </p>
              </div>
              {m.crossDelta !== null && m.crossDelta > 5 && (
                <div>
                  <p className="text-[9px] text-muted-foreground uppercase">Arb Signal</p>
                  <p className="font-bold text-amber-400">Buy cheaper side</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Buy/Sell rec */}
        {m.priceRating !== "fair" && (
          <div
            className="rounded-xl px-4 py-3 border"
            style={{
              background: m.priceRating === "overpriced" ? "rgba(239,68,68,0.07)" : "rgba(34,197,94,0.07)",
              borderColor: m.priceRating === "overpriced" ? "rgba(239,68,68,0.25)" : "rgba(34,197,94,0.25)",
            }}
          >
            <p className="text-[9px] uppercase tracking-wide text-muted-foreground mb-1">
              {m.priceRating === "overpriced" ? "Recommendation" : "Buy Signal"}
            </p>
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold" style={{ color: m.priceRating === "overpriced" ? "#ef4444" : "#22c55e" }}>
                {m.priceRating === "overpriced"
                  ? `Avoid YES · Buy NO at ${fmtCents(m.noPrice)}`
                  : `Buy YES at ${fmtCents(m.entryPrice)} → Exit ${fmtCents(m.exitTarget)}`}
              </p>
              <p className="font-mono font-bold text-xs text-lime-400">
                {m.edge > 0 ? "+" : ""}{m.edge}% edge · {roi > 0 ? "+" : ""}{roi.toFixed(1)}% ROI
              </p>
            </div>
          </div>
        )}

        {/* ── Kronos AI Forecast Panel ────────────────────────────── */}
        <div className="rounded-xl border border-border overflow-hidden">
          {/* Header row */}
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-border" style={{ background: "rgba(30,41,59,0.6)" }}>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-cyan-400">⚡ Clubhouse IQ Signal</span>
              {kronosData && kronosData.data_points && (
                <span className="text-[9px] text-muted-foreground">{kronosData.data_points} data points</span>
              )}
            </div>
            {kronosLoading ? (
              <span className="text-[9px] text-muted-foreground animate-pulse">Analyzing…</span>
            ) : kronosData && kronosData.signal !== "neutral" ? (
              <span className={`text-[10px] font-black uppercase tracking-wide px-2 py-0.5 rounded border ${
                kronosData.signal === "bullish"
                  ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                  : "bg-rose-500/20 text-rose-400 border-rose-500/40"
              }`}>
                {kronosData.signal === "bullish" ? "▲ Bullish" : "▼ Bearish"} · {kronosData.strength}/100
              </span>
            ) : (
              <span className="text-[10px] px-2 py-0.5 rounded border border-border text-muted-foreground">Neutral</span>
            )}
          </div>

          {/* Body */}
          <div className="px-4 py-3 flex flex-col gap-3" style={{ background: "rgba(19,35,58,0.25)" }}>
            {kronosLoading && (
              <div className="flex items-center justify-center h-20 text-muted-foreground text-xs animate-pulse">
                Clubhouse IQ is processing price history…
              </div>
            )}

            {!kronosLoading && kronosData && (
              <>
                {/* ⚡ Kronos Sports Pick — shown prominently at the top */}
                {kronosData.pick_label && (
                  <div
                    className="rounded-xl px-4 py-3 border"
                    style={{
                      background:  kronosData.pick_side === "yes"  ? "rgba(34,197,94,0.10)"
                                 : kronosData.pick_side === "no"   ? "rgba(239,68,68,0.10)"
                                 : "rgba(100,116,139,0.08)",
                      borderColor: kronosData.pick_side === "yes"  ? "rgba(34,197,94,0.35)"
                                 : kronosData.pick_side === "no"   ? "rgba(239,68,68,0.35)"
                                 : "rgba(100,116,139,0.25)",
                    }}
                  >
                    {/* Pick header row */}
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">CIQ Pick</span>
                      <div className="flex items-center gap-2">
                        {kronosData.pick_grade && kronosData.pick_grade !== "F" && (
                          <span className={`text-[10px] font-black px-1.5 py-0.5 rounded border ${
                            kronosData.pick_grade === "A" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                            : kronosData.pick_grade === "B" ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                            : kronosData.pick_grade === "C" ? "bg-yellow-500/20 text-yellow-300 border-yellow-500/40"
                            : "bg-orange-500/20 text-orange-300 border-orange-500/40"
                          }`}>
                            Grade {kronosData.pick_grade}
                          </span>
                        )}
                        {kronosData.pick_roi_est && kronosData.pick_side !== "pass" && (
                          <span className="text-[10px] font-mono font-black text-foreground">
                            Est. ROI: {kronosData.pick_roi_est}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Pick label — big and clear */}
                    <p className="text-sm font-black tracking-wide" style={{
                      color: kronosData.pick_side === "yes" ? "#22c55e"
                           : kronosData.pick_side === "no"  ? "#ef4444"
                           : "#94a3b8"
                    }}>
                      {kronosData.pick_label}
                    </p>

                    {/* Confidence bar */}
                    {kronosData.pick_confidence !== undefined && kronosData.pick_side !== "pass" && (
                      <div className="mt-2">
                        <div className="flex items-center justify-between text-[9px] text-muted-foreground mb-1">
                          <span>Confidence</span>
                          <span className="font-mono font-bold text-foreground">{kronosData.pick_confidence}/100</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${kronosData.pick_confidence}%`,
                              background: kronosData.pick_side === "yes" ? "#22c55e" : "#ef4444"
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Edge in cents */}
                    {kronosData.pick_edge_cents !== undefined && kronosData.pick_side !== "pass" && Math.abs(kronosData.pick_edge_cents) > 0 && (
                      <p className="text-[10px] text-muted-foreground mt-1.5">
                        Model edge: <span className="font-mono font-bold text-foreground">{kronosData.pick_edge_cents > 0 ? "+" : ""}{kronosData.pick_edge_cents}¢</span>
                        {" "}({kronosData.current_cents}¢ → {kronosData.projected_cents}¢ projected)
                      </p>
                    )}

                    {/* Full pick reasoning */}
                    {kronosData.pick_reasoning && (
                      <p className="text-[11px] text-foreground/75 leading-relaxed mt-2 pt-2 border-t border-white/5">
                        {kronosData.pick_reasoning}
                      </p>
                    )}
                  </div>
                )}

                {/* Price-model explanation (secondary) */}
                {kronosData.explanation && (
                  <details className="group">
                    <summary className="text-[9px] uppercase tracking-widest text-muted-foreground cursor-pointer select-none list-none flex items-center gap-1">
                      <span className="group-open:hidden">▶</span>
                      <span className="hidden group-open:inline">▼</span>
                      Price Model Detail
                    </summary>
                    <p className="text-[10px] text-foreground/70 leading-relaxed mt-1.5">{kronosData.explanation}</p>
                  </details>
                )}

                {/* Stats grid — 4 cells */}
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    {
                      label: "Trend",
                      val: kronosData.trend_slope !== undefined
                        ? `${kronosData.trend_slope > 0 ? "+" : ""}${kronosData.trend_slope}¢`
                        : "—",
                      color: kronosData.trend_slope > 0 ? "#22c55e" : kronosData.trend_slope < 0 ? "#ef4444" : "#94a3b8",
                    },
                    {
                      label: "Volatility",
                      val: kronosData.volatility !== undefined
                        ? `${kronosData.volatility}¢ ${kronosData.volatility_regime === "high" ? "🔴" : kronosData.volatility_regime === "medium" ? "🟡" : "🟢"}`
                        : "—",
                      color: kronosData.volatility_regime === "high" ? "#f97316" : kronosData.volatility_regime === "medium" ? "#facc15" : "#94a3b8",
                    },
                    {
                      label: "Projected",
                      val: kronosData.projected_cents !== undefined ? `${kronosData.projected_cents}¢` : "—",
                      color: kronosData.signal === "bullish" ? "#22c55e" : kronosData.signal === "bearish" ? "#ef4444" : "#94a3b8",
                    },
                    {
                      label: "R² Fit",
                      val: kronosData.r2 !== undefined ? kronosData.r2.toFixed(2) : "—",
                      color: (kronosData.r2 ?? 0) > 0.7 ? "#22c55e" : (kronosData.r2 ?? 0) > 0.4 ? "#facc15" : "#94a3b8",
                    },
                  ].map(item => (
                    <div key={item.label} className="text-center bg-background/30 rounded-lg py-2 px-1 border border-white/5">
                      <p className="text-[9px] text-muted-foreground uppercase tracking-wide mb-1">{item.label}</p>
                      <p className="font-mono font-black text-xs" style={{ color: item.color }}>{item.val}</p>
                    </div>
                  ))}
                </div>

                {/* Sports signals row */}
                <div className="flex flex-wrap gap-1.5">
                  {/* Line movement / sharp money */}
                  {kronosData.line_movement && kronosData.line_movement.bias !== "neutral" && (
                    <span className={`text-[9px] font-bold px-2 py-0.5 rounded border ${
                      kronosData.line_movement.bias === "sharp_yes"
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                        : "bg-rose-500/10 text-rose-400 border-rose-500/30"
                    }`}>
                      {kronosData.line_movement.bias === "sharp_yes" ? "⚡ Sharp YES" : "⚡ Sharp NO"}
                      {" "}· {kronosData.line_movement.short_slope > 0 ? "+" : ""}{kronosData.line_movement.short_slope}¢ recent
                    </span>
                  )}
                  {/* Momentum crossover */}
                  {kronosData.crossover === "golden_cross" && (
                    <span className="text-[9px] font-bold px-2 py-0.5 rounded border bg-emerald-500/10 text-emerald-400 border-emerald-500/30">
                      ✨ Golden Cross
                    </span>
                  )}
                  {kronosData.crossover === "death_cross" && (
                    <span className="text-[9px] font-bold px-2 py-0.5 rounded border bg-rose-500/10 text-rose-400 border-rose-500/30">
                      ☠️ Death Cross
                    </span>
                  )}
                  {/* Late-breaking signal */}
                  {kronosData.late_breaking?.detected && (
                    <span className={`text-[9px] font-bold px-2 py-0.5 rounded border animate-pulse ${
                      kronosData.late_breaking.direction === "bullish"
                        ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                        : "bg-red-500/10 text-red-400 border-red-500/30"
                    }`}>
                      🚨 Late Signal +{kronosData.late_breaking.magnitude}¢
                    </span>
                  )}
                  {/* Toss-up */}
                  {kronosData.tossup && (
                    <span className="text-[9px] font-bold px-2 py-0.5 rounded border bg-amber-500/10 text-amber-400 border-amber-500/30">
                      ⚖️ Pick-Em (near 50¢)
                    </span>
                  )}
                </div>

                {/* Support / Resistance */}
                {kronosData.sr && (kronosData.sr.support !== null || kronosData.sr.resistance !== null) && (
                  <div className="flex items-center gap-4 text-[10px]">
                    {kronosData.sr.support !== null && (
                      <span className="flex items-center gap-1">
                        <span className="w-2 h-[2px] inline-block rounded" style={{ background: "#22c55e" }} />
                        <span className="text-muted-foreground">Support</span>
                        <span className="font-mono font-bold text-foreground">{kronosData.sr.support}¢</span>
                      </span>
                    )}
                    {kronosData.sr.resistance !== null && (
                      <span className="flex items-center gap-1">
                        <span className="w-2 h-[2px] inline-block rounded" style={{ background: "#ef4444" }} />
                        <span className="text-muted-foreground">Resistance</span>
                        <span className="font-mono font-bold text-foreground">{kronosData.sr.resistance}¢</span>
                      </span>
                    )}
                  </div>
                )}

                {/* Forecast sparkline (mini bar chart of next 12 steps) */}
                {kronosData.forecast && kronosData.forecast.length > 0 && (
                  <div>
                    <p className="text-[9px] uppercase tracking-widest text-muted-foreground mb-1.5">AI Price Forecast (next 12 steps)</p>
                    <div className="flex items-end gap-0.5 h-12">
                      {kronosData.forecast.map((pt) => {
                        const pct = Math.max(1, Math.min(100, pt.price_cents));
                        const barH = Math.round((pct / 100) * 48);
                        const barColor = pt.price_cents > (kronosData.current_cents ?? 50)
                          ? "#22c55e" : "#ef4444";
                        return (
                          <div
                            key={pt.step}
                            className="flex-1 rounded-t-sm relative group"
                            style={{ height: `${barH}px`, background: barColor, opacity: 0.5 + pt.step * 0.04 }}
                            title={`Step ${pt.step}: ${pt.price_cents}¢ (${pt.ci_low}–${pt.ci_high}¢)`}
                          />
                        );
                      })}
                    </div>
                    <div className="flex justify-between text-[9px] text-muted-foreground mt-1">
                      <span>Now</span>
                      <span>{kronosData.forecast.length} steps ahead</span>
                    </div>
                  </div>
                )}

                {/* Action recommendation */}
                {kronosData.action && kronosData.strength > 0 && (
                  <div
                    className="rounded-lg px-3 py-2.5 border"
                    style={{
                      background:   kronosData.signal === "bullish" ? "rgba(34,197,94,0.08)"  : kronosData.signal === "bearish" ? "rgba(239,68,68,0.08)"  : "rgba(100,116,139,0.08)",
                      borderColor:  kronosData.signal === "bullish" ? "rgba(34,197,94,0.25)"  : kronosData.signal === "bearish" ? "rgba(239,68,68,0.25)"  : "rgba(100,116,139,0.25)",
                    }}
                  >
                    <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">CIQ Recommendation</p>
                    <p className="text-xs font-bold" style={{ color: kronosData.signal === "bullish" ? "#22c55e" : kronosData.signal === "bearish" ? "#ef4444" : "#94a3b8" }}>
                      {kronosData.action}
                    </p>
                    <div className="flex items-center gap-3 mt-1.5 text-[9px] text-muted-foreground">
                      <span>Confidence: <span className="font-mono font-bold text-foreground">{kronosData.strength}/100</span></span>
                      <span>{kronosData.data_points ?? "—"} price pts analyzed</span>
                      {kronosData.r2 !== undefined && <span>Model fit R²: {kronosData.r2.toFixed(2)}</span>}
                    </div>
                  </div>
                )}
                {/* Data points footer */}
                {!kronosData.pick_label && kronosData.data_points !== undefined && (
                  <p className="text-[9px] text-muted-foreground text-right">{kronosData.data_points} price pts · R² {kronosData.r2?.toFixed(2) ?? "—"}</p>
                )}
              </>
            )}

            {!kronosLoading && !kronosData && (
              <p className="text-[10px] text-muted-foreground text-center py-3">Clubhouse IQ signal unavailable for this market.</p>
            )}
          </div>
        </div>

        {/* Footer stats + trade link */}
        <div className="flex items-center justify-between text-xs text-muted-foreground pt-1 border-t border-border">
          <div className="flex gap-4">
            <span>Spread <span className="text-foreground font-mono">{m.spread}¢</span></span>
            {m.vol24h > 0 && <span>Vol <span className="text-foreground font-mono">{fmtVol(m.vol24h)}</span></span>}
            {m.pd1 !== 0 && <span style={{ color: m.pd1 >= 0 ? "#22c55e" : "#ef4444" }}>{fmtPct(m.pd1)} 1d</span>}
            {(m.signalCount ?? 1) > 1 && <span className="text-cyan-400">{m.signalCount} signal sources</span>}
          </div>
          <a href={url} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-border hover:border-primary hover:text-primary transition-colors"
          >
            Trade on {m.source === "kalshi" ? "Kalshi" : "Polymarket"} <ExternalLink size={11} />
          </a>
        </div>
      </div>
    </div>
  );
}

function isTodayMarket(m: PredMkt): boolean {
  if (!m.gameTime) return false;
  try {
    const t = new Date(m.gameTime).getTime();
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const isToday    = new Date(m.gameTime).toISOString().slice(0, 10) === today;
    const isWithin24h = t > now && t <= now + 24 * 60 * 60 * 1000;
    return isToday || isWithin24h;
  } catch { return false; }
}

// ── Market Card ───────────────────────────────────────────────────────────────
// ── Kronos signal badge (compact — for market list cards) ───────────────────
function KronosSignalBadge({ signal, strength }: { signal: KronosResponse["signal"]; strength: number }) {
  if (signal === "neutral" || strength < 20) return null;
  const isBull = signal === "bullish";
  return (
    <span
      className={`text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded border flex items-center gap-1 ${
        isBull
          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
          : "bg-rose-500/15 text-rose-400 border-rose-500/30"
      }`}
    >
      {isBull ? "▲" : "▼"} CIQ {isBull ? "Bull" : "Bear"} · {strength}
    </span>
  );
}

function MarketCard({ m, onClick }: { m: PredMkt; onClick: () => void }) {
  const cfg = RATING_CONFIG[m.priceRating] ?? RATING_CONFIG.fair;
  const countdown = timeUntil(m.gameTime);
  const isToday = isTodayMarket(m);

  // Lazy-load Kronos signal for this card (fires after mount)
  const { data: kronosData } = useQuery<KronosResponse>({
    queryKey: ["/api/prediction-markets/kronos", m.id],
    queryFn: () => apiRequest("GET", `/api/prediction-markets/kronos/${m.id}`).then(r => r.json()),
    staleTime: 5 * 60_000,
    retry: false,
  });

  return (
    <button
      onClick={onClick}
      className="ciq-press rounded-xl border p-4 flex flex-col gap-3 relative overflow-hidden text-left w-full transition-all hover:scale-[1.01] hover:shadow-lg cursor-pointer"
      style={{ background: cfg.bg, borderColor: isToday ? "rgba(250,204,21,0.45)" : cfg.border }}
    >
      {m.isWhaleAlert && (
        <div className="absolute top-0 left-0 right-0 h-[2px]" style={{ background: "linear-gradient(90deg, #f59e0b, #ef4444, #f59e0b)" }} />
      )}
      {isToday && !m.isWhaleAlert && (
        <div className="absolute top-0 left-0 right-0 h-[2px]" style={{ background: "linear-gradient(90deg, #facc15, #fbbf24, #facc15)" }} />
      )}
      {/* Click hint */}
      <div className="order-last self-end text-[10px] text-foreground/70 font-semibold -mt-1">Tap for chart ›</div>

      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center flex-wrap gap-1.5 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: SOURCE_COLOR[m.source] }}>
              {m.source === "kalshi" ? "Kalshi" : "Polymarket"}
            </span>
            {m.sport && m.sport !== "Other" && (
              <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-white/10 text-foreground/90 border border-white/20">
                {m.sport}
              </span>
            )}
            {isToday && <span className="text-[10px] font-bold text-amber-400">⚡ TODAY</span>}
            {countdown && <span className="text-[10px] font-semibold text-orange-400">⏰ {countdown}</span>}
          </div>
          {(() => {
            const { displayLegs, summaryTitle } = parseRawTitle(m.title, m.isParlay, m.legs);
            if (displayLegs && displayLegs.length > 0) {
              // Collapse after 3 legs on the card to keep it compact
              const SHOW = 3;
              const shown = displayLegs.slice(0, SHOW);
              const hidden = displayLegs.length - SHOW;
              return (
                <div className="mt-0.5">
                  <p className="text-[11px] font-bold text-orange-300 mb-1.5">
                    {displayLegs.length}-Leg Combo
                  </p>
                  <div className="flex flex-col gap-1">
                    {shown.map((leg, i) => {
                      const isYes = leg.startsWith("YES");
                      const rawLegText = leg.replace(/^(YES|NO)\s+/, "");
                      const { text: legText, isBareTotal } = annotateLegWithContext(rawLegText, displayLegs, i);
                      return (
                        <div key={i} className="flex items-start gap-1.5 text-[11px]">
                          <span className={`shrink-0 font-black text-[9px] px-1.5 py-0.5 rounded mt-0.5 tracking-wide ${
                            isYes ? "bg-green-500/20 text-green-400" : "bg-red-500/20 text-red-400"
                          }`}>
                            {isYes ? "YES" : "NO"}
                          </span>
                          <div className="flex-1 min-w-0">
                            <span className={`leading-tight ${isYes ? "text-foreground font-medium" : "text-muted-foreground"}`}>{legText}</span>
                            {isBareTotal && !legText.includes("(") && (
                              <span className="block text-[9px] text-amber-400/70 mt-0.5">⚠ game total — tap to see matchup</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {hidden > 0 && (
                      <p className="text-[10px] text-foreground/70 mt-0.5 pl-5">+{hidden} more legs · tap to see all</p>
                    )}
                  </div>
                </div>
              );
            }
            return (
              <>
                <p className="text-sm font-semibold text-foreground leading-snug line-clamp-2">{m.title}</p>
                {m.event !== m.title && (
                  <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{m.event}</p>
                )}
              </>
            );
          })()}
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <span className="text-[10px] font-black uppercase tracking-wide px-2 py-0.5 rounded-md border"
            style={{ color: cfg.color, borderColor: cfg.border, background: "transparent" }}>
            {cfg.icon} {cfg.label}
          </span>
          {m.isWhaleAlert && (
            <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-orange-500/15 text-orange-300 border border-orange-500/30 animate-pulse flex items-center gap-1">
              🐋 Whale{(m.smartScore ?? 0) > 0 ? ` · ${m.smartScore}` : ""}
            </span>
          )}
          {kronosData && kronosData.signal !== "neutral" && kronosData.strength >= 25 && (
            <div className="flex items-center gap-1">
              <KronosSignalBadge signal={kronosData.signal} strength={kronosData.strength} />
              {kronosData.pick_grade && kronosData.pick_grade !== "F" && kronosData.pick_side !== "pass" && (
                <span className={`text-[9px] font-black px-1 py-0.5 rounded border ${
                  kronosData.pick_grade === "A" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                  : kronosData.pick_grade === "B" ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                  : kronosData.pick_grade === "C" ? "bg-yellow-500/20 text-yellow-300 border-yellow-500/40"
                  : "bg-orange-500/20 text-orange-300 border-orange-500/40"
                }`}>{kronosData.pick_grade}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Cross-validation badge */}
      {m.crossValidated && m.crossDelta !== null && (
        <div className="flex items-center gap-1.5 text-[10px] font-semibold"
          style={m.crossDelta > 3
            ? { color: "#f87171" }
            : { color: "#4ade80" }}
        >
          {m.crossDelta > 3
            ? <><AlertTriangle size={10} /> {m.crossDelta}¢ gap vs {m.crossSource}</>
            : <><CheckCircle2 size={10} /> Prices verified ({m.crossDelta}¢ delta)</>}
        </div>
      )}

      {/* Price row */}
      <div className="grid grid-cols-4 gap-2">
        <div className="text-center">
          <p className="text-[9px] text-muted-foreground uppercase">YES</p>
          <p className="font-mono font-black text-base text-foreground">{fmtCents(m.yesPrice)}</p>
        </div>
        <div className="text-center">
          <p className="text-[9px] text-muted-foreground uppercase">Fair</p>
          <p className="font-mono font-bold text-sm text-cyan-700">{fmtCents(m.fairValue)}</p>
        </div>
        <div className="text-center">
          <p className="text-[9px] uppercase font-bold" style={{ color: m.priceRating === "overpriced" ? "#b91c1c" : "#64748b" }}>
            {m.priceRating === "overpriced" ? "NO Entry" : "Entry"}
          </p>
          <p className="font-mono font-bold text-sm" style={{ color: m.priceRating === "overpriced" ? "#b91c1c" : "#a16207" }}>{fmtCents(m.entryPrice)}</p>
        </div>
        <div className="text-center">
          <p className="text-[9px] uppercase font-bold" style={{ color: m.priceRating === "overpriced" ? "#b91c1c" : "#64748b" }}>
            {m.priceRating === "overpriced" ? "NO Target" : "Target"}
          </p>
          <p className="font-mono font-bold text-sm" style={{ color: cfg.color }}>{fmtCents(m.exitTarget)}</p>
        </div>
      </div>

      {/* Footer */}
      <div className="flex flex-col gap-1.5 pt-1 border-t border-white/5">
        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span>Spread {m.spread}¢</span>
            {m.vol24h > 0 && <span>{fmtVol(m.vol24h)}</span>}
            {m.pd1 !== 0 && (
              <span style={{ color: m.pd1 >= 0 ? "#22c55e" : "#ef4444" }}>{fmtPct(m.pd1)} 1d</span>
            )}
          </div>
          <span className="text-[9px]" style={{ color: cfg.color }}>
            {m.edge > 0 ? "+" : ""}{m.edge}% edge
          </span>
        </div>
        {m.isWhaleAlert && (
          <div className="flex items-center gap-1.5">
            <span className="text-[9px] text-foreground/70">Purchase pattern:</span>
            <PurchaseTypeBadge vol24h={m.vol24h} source={m.source} smartScore={m.smartScore ?? 0} />
          </div>
        )}
      </div>
    </button>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function PredictionMarkets() {
  const [sportFilter, setSportFilter]   = useState("all");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "kalshi" | "polymarket">("all");
  const [todayOnly, setTodayOnly]       = useState(false);
  const [search, setSearch]             = useState("");
  const [lastRefresh, setLastRefresh]   = useState(Date.now());
  const [selected, setSelected]         = useState<PredMkt | null>(null);
  const [legendOpen, setLegendOpen]     = useState(false);
  const [kronosFilter, setKronosFilter] = useState<KronosFilter>("all");
  const [kronosSort, setKronosSort]     = useState<KronosSort>("default");
  const [showFilters, setShowFilters]   = useState(false);
  const activeFilterCount = (sourceFilter !== "all" ? 1 : 0) + (todayOnly ? 1 : 0) + (ratingFilter !== "all" ? 1 : 0) + (kronosFilter !== "all" ? 1 : 0) + (kronosSort !== "default" ? 1 : 0);

  const { data: markets = [], isLoading, refetch } = useQuery<PredMkt[]>({
    queryKey: ["/api/prediction-markets"],
    queryFn: () => apiRequest("GET", "/api/prediction-markets").then(r => r.json()),
    refetchInterval: 30_000,
  });

  useEffect(() => {
    const unsub = addWsListener((evt) => {
      if (evt.event === "price:tick" || evt.event === "price:mispriced") {
        refetch();
        setLastRefresh(Date.now());
      }
    });
    return unsub;
  }, [refetch]);

  const todayCount = markets.filter(isTodayMarket).length;
  const qc = useQueryClient();

  // ── Bulk Kronos pre-fetch ──────────────────────────────────────────────────
  // When a Kronos filter or sort is active, fetch ALL markets' Kronos data.
  // CONCURRENCY CAP: send max 8 requests at a time so we don’t slam the
  // single-process Python microservice with 200+ simultaneous calls.
  // We track how many have already succeeded and enable the next wave.
  const kronosActive = kronosFilter !== "all" || kronosSort !== "default";
  const KRONOS_BATCH = 8; // max parallel in-flight requests

  // Count how many results are already in the RQ cache (from prior fetches)
  const alreadyCachedCount = kronosActive
    ? markets.filter(m => !!qc.getQueryData(["/api/prediction-markets/kronos", m.id])).length
    : 0;

  const kronosQueryResults = useQueries({
    queries: kronosActive
      ? markets.map((m, i) => ({
          queryKey: ["/api/prediction-markets/kronos", m.id],
          queryFn: () =>
            apiRequest("GET", `/api/prediction-markets/kronos/${m.id}?steps=12`)
              .then(r => r.json()) as Promise<KronosResponse>,
          staleTime: 5 * 60 * 1000,
          retry: false,
          // Enable in waves: first batch immediately, subsequent batches
          // unlock as earlier ones finish (alreadyCachedCount drives the window)
          enabled: i < alreadyCachedCount + KRONOS_BATCH,
        }))
      : [],
  });

  // Build a lookup map: marketId → KronosResponse (from bulk fetch OR per-card cache)
  const kronosMap = new Map<string, KronosResponse>();
  if (kronosActive) {
    markets.forEach((m, i) => {
      const d = kronosQueryResults[i]?.data;
      if (d) kronosMap.set(m.id, d);
    });
  } else {
    // When not actively filtering, fall back to per-card cached data for badge display
    markets.forEach(m => {
      const d = qc.getQueryData<KronosResponse>(["/api/prediction-markets/kronos", m.id]);
      if (d) kronosMap.set(m.id, d);
    });
  }
  const getKronos = (id: string): KronosResponse | undefined => kronosMap.get(id);

  // How many Kronos results are loaded (for filter UX feedback)
  const kronosLoadedCount = kronosActive
    ? kronosQueryResults.filter(q => q.isSuccess).length
    : 0;
  const kronosTotalCount  = kronosActive ? markets.length : 0;
  const kronosAllLoaded   = kronosActive && kronosLoadedCount >= kronosTotalCount;

  const filtered = markets.filter(m => {
    if (m.yesPrice < 0.02 || m.yesPrice > 0.98) return false;
    if (m.gameTime && new Date(m.gameTime).getTime() <= Date.now()) return false;
    if (todayOnly && !isTodayMarket(m)) return false;
    if (sportFilter !== "all" && m.sport !== sportFilter) return false;
    if (ratingFilter === "whale" && !m.isWhaleAlert) return false;
    if (ratingFilter !== "all" && ratingFilter !== "whale" && m.priceRating !== ratingFilter) return false;
    if (sourceFilter !== "all" && m.source !== sourceFilter) return false;
    if (search && !m.title.toLowerCase().includes(search.toLowerCase()) && !m.event.toLowerCase().includes(search.toLowerCase())) return false;
    // Kronos filter — uses bulk pre-fetched data, available immediately
    if (kronosFilter !== "all") {
      const k = getKronos(m.id);
      if (!k) return false; // loading — hide until data arrives
      if (kronosFilter === "bullish" && k.signal !== "bullish") return false;
      if (kronosFilter === "bearish" && k.signal !== "bearish") return false;
      if (kronosFilter === "strong"  && k.strength < 50)        return false;
      if (kronosFilter === "tossup"  && !k.tossup)              return false;
    }
    return true;
  });

  // Sort
  const sorted = [...filtered].sort((a, b) => {
    if (kronosSort === "kronos_strength") {
      const ka = getKronos(a.id)?.strength ?? 0;
      const kb = getKronos(b.id)?.strength ?? 0;
      return kb - ka;
    }
    if (kronosSort === "kronos_bullish") {
      const ka = getKronos(a.id);
      const kb = getKronos(b.id);
      const sa = ka?.signal === "bullish" ? (ka.strength ?? 0) : -99;
      const sb = kb?.signal === "bullish" ? (kb.strength ?? 0) : -99;
      return sb - sa;
    }
    if (kronosSort === "kronos_bearish") {
      const ka = getKronos(a.id);
      const kb = getKronos(b.id);
      const sa = ka?.signal === "bearish" ? (ka.strength ?? 0) : -99;
      const sb = kb?.signal === "bearish" ? (kb.strength ?? 0) : -99;
      return sb - sa;
    }
    return 0; // default order
  });

  // Summary stats
  const whaleCount      = markets.filter(m => m.isWhaleAlert).length;
  const greatBuyCount   = markets.filter(m => m.priceRating === "great_buy").length;
  const goodBuyCount    = markets.filter(m => m.priceRating === "good_buy").length;
  const overpricedCount = markets.filter(m => m.priceRating === "overpriced").length;
  const crossValidated  = markets.filter(m => m.crossValidated).length;
  const priceMismatch   = markets.filter(m => m.crossValidated && m.crossDelta !== null && m.crossDelta > 5).length;

  // Sport counts for badge
  const sportCounts = { NFL: 0, NBA: 0, MLB: 0, NHL: 0, Other: 0 } as Record<string, number>;
  for (const m of markets) sportCounts[m.sport] = (sportCounts[m.sport] ?? 0) + 1;

  const [filtersOpen, setFiltersOpen] = useState(false);
  const selections = [
    sourceFilter !== "all" && sourceFilter,
    ratingFilter !== "all" && RATING_TABS.find(t => t.id === ratingFilter)?.label,
    kronosFilter !== "all" && kronosFilter,
    todayOnly && "Today",
  ].filter(Boolean);
  const reset = () => {
    setSportFilter("all"); setSearch(""); setSourceFilter("all"); setRatingFilter("all");
    setTodayOnly(false); setKronosFilter("all"); setKronosSort("default"); setFiltersOpen(false);
  };
  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="mb-5">
        <div className="flex items-center flex-wrap justify-between gap-2 mb-1">
          <h1 className="text-xl font-black text-foreground tracking-tight">Prediction Markets</h1>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <CheatSheetButton initialSection="howtoread" label="How to Read" mobileIconOnly />
            <Link
              href="/markets/top-traders"
              className="flex items-center gap-1 text-xs font-bold border rounded-xl px-3 min-h-11"
              title="Top Traders"
            >
              <Trophy size={12} /> Top Traders
            </Link>
            <button
              onClick={() => { refetch(); setLastRefresh(Date.now()); }}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-2 rounded-md hover:bg-accent"
              title="Refresh"
            >
              <RefreshCw size={12} /> <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Kalshi + Polymarket + Manifold · 30s refresh ·{" "}
          <span className="text-primary">Updated {new Date(lastRefresh).toLocaleTimeString()}</span>
          {crossValidated > 0 && (
            <span className="ml-2 text-cyan-400">· {crossValidated} cross-validated</span>
          )}
          {priceMismatch > 0 && (
            <span className="ml-2 text-red-400">· {priceMismatch} price discrepancies</span>
          )}
        </p>
      </div>

      <details className="ciq-fold mb-4 rounded-xl border border-border bg-card/60 px-3" data-testid="markets-totals">
        <summary className="cursor-pointer min-h-11 flex items-center text-sm font-bold text-foreground">Market totals and terminology</summary>
        <div className="pt-1 pb-3">
      {/* Summary chips */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        {[
          { label: "Whale Alerts",   val: whaleCount,      color: "#c2410c", bg: "rgba(249,115,22,0.10)" },
          { label: "Great Buys",     val: greatBuyCount,   color: "#15803d", bg: "rgba(34,197,94,0.10)"  },
          { label: "Good Buys",      val: goodBuyCount,    color: "#4d7c0f", bg: "rgba(101,163,13,0.08)"},
          { label: "Overpriced",     val: overpricedCount, color: "#b91c1c", bg: "rgba(239,68,68,0.08)"  },
        ].map(s => (
          <div key={s.label} className="rounded-xl border px-4 py-3" style={{ borderColor: s.color + "44", background: s.bg }}>
            <p className="text-[10px] uppercase tracking-widest font-bold mb-1" style={{ color: s.color }}>{s.label}</p>
            <p className="text-2xl font-black text-foreground">{isLoading ? "—" : s.val}</p>
          </div>
        ))}
      </div>

      {/* ── Legend / Key ── */}
      <div className="mb-5 rounded-xl border border-border overflow-hidden">
        <button
          aria-expanded={legendOpen} onClick={() => setLegendOpen(v => !v)}
          className="ciq-press ciq-disclosure w-full flex items-center justify-between px-4 py-3 bg-muted/30 hover:bg-muted/50 transition-colors text-left"
        >
          <div className="flex items-center gap-2">
            <Info size={13} className="text-primary" />
            <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">How to Read This</span>
          </div>
          {legendOpen ? <ChevronUp size={13} className="text-muted-foreground" /> : <ChevronDown size={13} className="text-muted-foreground" />}
        </button>

        {legendOpen && (
          <div className="ciq-unfold px-4 pt-4 pb-5 grid sm:grid-cols-2 gap-x-6 gap-y-4 bg-card">

            {/* Whale Alert */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-orange-500/15 border border-orange-500/30 flex items-center justify-center text-base">🐋</div>
              <div>
                <p className="text-[11px] font-black text-orange-300 uppercase tracking-wide mb-0.5">Whale Alert + Score (e.g. 60/100)</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  A single institution moved <span className="text-foreground font-semibold">$100,000+</span> into this market in the last 24 hours — a signal that sharp, professional money is taking a position. The number (e.g. 60/100) is the <span className="text-foreground font-semibold">Smart Money Score</span>: higher = larger dollar flow. Score of <span className="text-foreground font-semibold">20 = $100K</span>, <span className="text-foreground font-semibold">50 = $250K</span>, <span className="text-foreground font-semibold">100 = $500K+</span>.
                </p>
              </div>
            </div>

            {/* YES / NO price */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-[10px] font-black text-primary">¢</div>
              <div>
                <p className="text-[11px] font-black text-foreground uppercase tracking-wide mb-0.5">YES Price (cents)</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  The cost to buy a YES contract. A price of <span className="text-foreground font-semibold">60¢</span> means the market believes there's a <span className="text-foreground font-semibold">60% chance</span> the event happens. Pays $1.00 if correct — so you profit 40¢ per contract.
                </p>
              </div>
            </div>

            {/* Fair Value */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-[10px] font-black text-cyan-400">FV</div>
              <div>
                <p className="text-[11px] font-black text-cyan-400 uppercase tracking-wide mb-0.5">Fair Value</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Our consensus estimate of what the YES price <em>should</em> be, based on signals from Polymarket, Kalshi, and Manifold. If Fair Value is higher than YES Price → the market is <span className="text-green-400 font-semibold">underpriced — buy YES</span>. If lower → <span className="text-red-400 font-semibold">overpriced — buy NO instead</span>.
                </p>
              </div>
            </div>

            {/* Entry / Target */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-yellow-500/10 border border-yellow-500/20 flex items-center justify-center text-[10px] font-black text-amber-400">→</div>
              <div>
                <p className="text-[11px] font-black text-amber-400 uppercase tracking-wide mb-0.5">Entry → Target</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  <span className="text-foreground font-semibold">Entry</span> = current market price (live). <span className="text-foreground font-semibold">Target</span> = minimum <span className="text-yellow-300 font-semibold">10% ROI</span> on the contract price, scaling up with confluence: whale alert, cross-validation, and strong edge each add +5%, up to <span className="text-yellow-300 font-semibold">30% ROI</span>. For <span className="text-red-400 font-semibold">Overpriced</span> markets, the recommendation flips to buying the <span className="text-foreground font-semibold">NO contract</span> — Entry and Target show as <span className="text-red-400 font-semibold">NO Entry / NO Target</span> with the same ROI logic applied to the NO price.
                </p>
              </div>
            </div>

            {/* Price ratings */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-green-500/10 border border-green-500/20 flex items-center justify-center text-base">🔥</div>
              <div>
                <p className="text-[11px] font-black text-green-400 uppercase tracking-wide mb-0.5">Great Buy / Good Buy / Fair / Overpriced</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Rating based on the gap between YES Price and Fair Value. <span className="text-green-400 font-semibold">Great Buy</span> = 8%+ edge. <span className="text-green-300 font-semibold">Good Buy</span> = 3–8% edge. <span className="text-muted-foreground font-semibold">Fair</span> = within 3%. <span className="text-red-400 font-semibold">Overpriced</span> = market is pricing too high.
                </p>
              </div>
            </div>

            {/* Cross-validated */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center"><CheckCircle2 size={13} className="text-emerald-400" /></div>
              <div>
                <p className="text-[11px] font-black text-emerald-400 uppercase tracking-wide mb-0.5">Cross-Validated</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  The same market exists on both Kalshi <em>and</em> Polymarket. The delta (e.g. <span className="text-foreground font-semibold">2¢ gap</span>) is the price difference between platforms — a large gap (5¢+) may signal an arbitrage opportunity.
                </p>
              </div>
            </div>

            {/* Today badge */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-yellow-500/10 border border-yellow-500/20 flex items-center justify-center text-base">⚡</div>
              <div>
                <p className="text-[11px] font-black text-amber-400 uppercase tracking-wide mb-0.5">⚡ TODAY</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  This market closes within 24 hours — it's an active in-play or same-day event. These appear at the top of every list. Use the <span className="text-amber-400 font-semibold">⚡ Today</span> filter to see only these.
                </p>
              </div>
            </div>

            {/* Spread / Vol */}
            <div className="flex gap-3">
              <div className="shrink-0 mt-0.5 w-7 h-7 rounded-lg bg-slate-500/10 border border-slate-500/20 flex items-center justify-center text-[10px] font-black text-slate-600">$</div>
              <div>
                <p className="text-[11px] font-black text-foreground uppercase tracking-wide mb-0.5">Spread · Vol · 1d %</p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  <span className="text-foreground font-semibold">Spread</span> = bid/ask gap (lower is more liquid). <span className="text-foreground font-semibold">Vol</span> = 24-hour dollar volume traded. <span className="text-foreground font-semibold">1d %</span> = how much the YES price moved in the last day — positive = trending yes, negative = trending no.
                </p>
              </div>
            </div>

            {/* Purchase Pattern — full-width */}
            <div className="sm:col-span-2 rounded-xl border border-border/60 overflow-hidden">
              <div className="px-3 py-2 bg-muted/30 border-b border-border/40 flex items-center gap-2">
                <span className="text-base">📊</span>
                <p className="text-[11px] font-black text-foreground uppercase tracking-wide">Purchase Pattern — What It Means</p>
              </div>
              <div className="px-3 py-3 grid sm:grid-cols-3 gap-3">

                {/* Single Buy */}
                <div className="rounded-lg border p-2.5" style={{ borderColor: "rgba(96,165,250,0.35)", background: "rgba(96,165,250,0.06)" }}>
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="text-xs font-black px-1.5 py-0.5 rounded border" style={{ color: "#60a5fa", background: "rgba(96,165,250,0.12)", borderColor: "rgba(96,165,250,0.30)" }}>1× Single Buy</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    The position was entered with <span className="text-foreground font-semibold">one large transaction</span>. This is typical of an institution or high-conviction trader who decided quickly and committed the full amount at once. The sharpest whale moves are often single buys — they weren't averaging in, they knew their price.
                  </p>
                </div>

                {/* Multi-Entry */}
                <div className="rounded-lg border p-2.5" style={{ borderColor: "rgba(192,132,252,0.35)", background: "rgba(192,132,252,0.06)" }}>
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="text-xs font-black px-1.5 py-0.5 rounded border" style={{ color: "#c084fc", background: "rgba(192,132,252,0.12)", borderColor: "rgba(192,132,252,0.30)" }}>2× Multi-Entry</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    The position was built with <span className="text-foreground font-semibold">exactly two separate transactions</span>. Common when a trader enters, sees the price improve, and adds a second tranche — or splits their entry deliberately to average a better price. Still a strong directional signal.
                  </p>
                </div>

                {/* Building */}
                <div className="rounded-lg border p-2.5" style={{ borderColor: "rgba(52,211,153,0.35)", background: "rgba(52,211,153,0.06)" }}>
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="text-xs font-black px-1.5 py-0.5 rounded border" style={{ color: "#34d399", background: "rgba(52,211,153,0.12)", borderColor: "rgba(52,211,153,0.30)" }}>📈 Building</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    <span className="text-foreground font-semibold">3 or more transactions</span> — this wallet is actively accumulating. They keep buying as the position develops, which suggests <span className="text-foreground font-semibold">very high conviction</span>: they're willing to average up (or down) to build a larger stake. This is the most bullish pattern.
                  </p>
                </div>

              </div>
              <div className="px-3 pb-3">
                <p className="text-[10px] text-foreground/70 leading-relaxed">
                  <span className="font-semibold text-muted-foreground">How to use it:</span> A <span style={{ color: "#34d399" }}>Building</span> pattern on a whale alert means the smart money isn't done — expect continued pressure on the YES price. A <span style={{ color: "#60a5fa" }}>Single Buy</span> at massive scale is often a one-shot conviction bet from a known sharp. <span style={{ color: "#c084fc" }}>Multi-Entry</span> suggests they are patiently accumulating a specific price range.
                </p>
              </div>
            </div>

          </div>
        )}
      </div>

        </div>
      </details>

      {/* ── Sport filter tabs ── */}
      <div className="flex gap-1.5 overflow-x-auto mb-3 -mx-1 px-1 pb-0.5">
        {SPORT_TABS.map(tab => (
          <button
            key={tab.id}
            aria-pressed={sportFilter===tab.id} onClick={() => setSportFilter(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap flex-shrink-0 transition-all ${
              sportFilter === tab.id
                ? "bg-card text-foreground border-primary/50 shadow-sm"
                : "text-muted-foreground border-border hover:text-foreground hover:bg-accent"
            }`}
          >
            {tab.emoji} {tab.label}
            {tab.id !== "all" && sportCounts[tab.id] > 0 && (
              <span className={`ml-1.5 text-[10px] font-mono ${sportFilter === tab.id ? "text-primary" : "text-muted-foreground"}`}>
                {sportCounts[tab.id]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Search + Filters button */}
      <div className="flex gap-2 mb-4">
        <input
          type="text"
          placeholder="Search markets…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border bg-muted/50 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <button
          onClick={() => setShowFilters(v => !v)}
          data-testid="markets-filters-toggle"
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap transition-all ${showFilters || activeFilterCount > 0 ? "bg-primary/10 text-primary border-primary/30" : "border-border text-muted-foreground hover:text-foreground"}`}
        >
          <SlidersHorizontal size={13} /> Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
        </button>
      </div>

      {showFilters && (
      <div data-testid="markets-filters-panel" className="rounded-xl border border-border bg-card/60 p-3 mb-5 space-y-3">
      {/* Source + today */}
        <div className="flex gap-1.5 flex-wrap">
          {(["all", "kalshi", "polymarket"] as const).map(s => (
            <button
              key={s}
              onClick={() => setSourceFilter(s)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                sourceFilter === s ? "text-white" : "text-muted-foreground hover:text-foreground"
              }`}
              style={sourceFilter === s ? {
                background: s === "kalshi" ? "rgba(245,158,11,0.25)" : s === "polymarket" ? "rgba(99,102,241,0.25)" : "rgba(19,35,58,0.14)",
                borderColor: s === "kalshi" ? "#f59e0b" : s === "polymarket" ? "#6366f1" : "rgba(19,35,58,0.28)",
                color:       s === "kalshi" ? "#f59e0b" : s === "polymarket" ? "#818cf8" : "#fff",
              } : { borderColor: "rgba(19,35,58,0.14)", background: "transparent" }}
            >
              {s === "all" ? "All Sources" : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
          {/* Today filter — day-trade mode */}
          <button
            onClick={() => setTodayOnly(v => !v)}
            className="px-3 py-1.5 rounded-lg text-xs font-bold border transition-all"
            style={todayOnly ? {
              background: "rgba(250,204,21,0.20)",
              borderColor: "#facc15",
              color: "#facc15",
            } : { borderColor: "rgba(19,35,58,0.14)", background: "transparent", color: "" }}
          >
            ⚡ Today
            {todayCount > 0 && (
              <span className="ml-1.5 text-[10px] font-mono" style={{ color: todayOnly ? "#fde68a" : "#64748b" }}>
                {todayCount}
              </span>
            )}
          </button>
        </div>
      {/* Rating filter tabs */}
      <div className="flex gap-1.5 flex-wrap">
        {RATING_TABS.map(tab => (
          <button
            key={tab.id}
            onClick={() => setRatingFilter(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
              ratingFilter === tab.id
                ? "text-foreground border-primary/50 bg-primary/15"
                : "text-muted-foreground border-border hover:text-foreground hover:bg-accent"
            }`}
          >
            {tab.emoji} {tab.label}
            {tab.id === "whale"    && whaleCount > 0     && <span className="ml-1.5 text-orange-400">{whaleCount}</span>}
            {tab.id === "great_buy" && greatBuyCount > 0 && <span className="ml-1.5 text-green-400">{greatBuyCount}</span>}
          </button>
        ))}
      </div>

      {/* ⚡ Kronos AI filter + sort row */}
      <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-black uppercase tracking-widest text-cyan-400">⚡ Clubhouse IQ Filter</span>
          {kronosActive && !kronosAllLoaded && (
            <span className="text-[9px] text-cyan-400/70 animate-pulse">
              Analyzing {kronosLoadedCount}/{kronosTotalCount}…
            </span>
          )}
          {kronosActive && kronosAllLoaded && (
            <span className="text-[9px] text-emerald-400">
              ✓ {kronosTotalCount} markets analyzed
            </span>
          )}
          {(kronosFilter !== "all" || kronosSort !== "default") && (
            <button
              onClick={() => { setKronosFilter("all"); setKronosSort("default"); }}
              className="ml-auto text-[9px] text-muted-foreground hover:text-foreground border border-border rounded px-1.5 py-0.5"
            >
              Clear
            </button>
          )}
        </div>
        {/* Signal filter */}
        <div className="flex gap-1.5 flex-wrap mb-2">
          {([
            { id: "all",     label: "All Signals",    style: kronosFilter === "all"     ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-300"    : "border-border text-muted-foreground hover:text-foreground" },
            { id: "bullish", label: "▲ Bullish",      style: kronosFilter === "bullish" ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300" : "border-border text-muted-foreground hover:text-foreground" },
            { id: "bearish", label: "▼ Bearish",      style: kronosFilter === "bearish" ? "border-rose-500/50 bg-rose-500/15 text-rose-300"       : "border-border text-muted-foreground hover:text-foreground" },
            { id: "strong",  label: "💪 Strong (50+)",  style: kronosFilter === "strong"  ? "border-violet-500/50 bg-violet-500/15 text-violet-300"  : "border-border text-muted-foreground hover:text-foreground" },
            { id: "tossup",  label: "⚖️ Toss-Up",      style: kronosFilter === "tossup"  ? "border-amber-500/50 bg-amber-500/15 text-amber-300"     : "border-border text-muted-foreground hover:text-foreground" },
          ] as { id: KronosFilter; label: string; style: string }[]).map(f => (
            <button
              key={f.id}
              onClick={() => setKronosFilter(f.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${f.style}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {/* Sort by Kronos */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[9px] text-muted-foreground uppercase tracking-wide">Sort:</span>
          {([
            { id: "default",         label: "Default" },
            { id: "kronos_strength", label: "⚡ Highest Confidence" },
            { id: "kronos_bullish",  label: "▲ Strongest Bullish" },
            { id: "kronos_bearish",  label: "▼ Strongest Bearish" },
          ] as { id: KronosSort; label: string }[]).map(s => (
            <button
              key={s.id}
              onClick={() => setKronosSort(s.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-all ${
                kronosSort === s.id
                  ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-300"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      </div>
      )}

      {/* Market grid */}
      {isLoading ? (
        <div className="grid md:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="rounded-xl border border-border bg-muted/30 animate-pulse h-48" />
          ))}
        </div>
      ) : filtered.length === 0 && kronosActive && kronosLoadedCount === 0 ? (
        // Kronos filter active, nothing loaded yet at all — show initial spinner
        <div className="text-center py-16 text-muted-foreground border border-dashed border-cyan-500/20 rounded-xl">
          <p className="text-4xl mb-3 animate-pulse inline-block">⚡</p>
          <p className="font-semibold text-cyan-400">Clubhouse IQ is analyzing markets…</p>
          <p className="text-xs mt-1">Starting analysis — results will appear shortly</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground border border-dashed border-border rounded-xl">
          <p className="text-4xl mb-3">🔍</p>
          <p className="font-semibold">{kronosActive && !kronosAllLoaded ? "Still analyzing…" : "No markets match your filters"}</p>
          <p className="text-xs mt-1">{kronosActive && !kronosAllLoaded ? `Checked ${kronosLoadedCount} of ${kronosTotalCount} markets — no matches yet` : "Try adjusting filters or refreshing"}</p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {sorted.map(m => <MarketCard key={m.id} m={m} onClick={() => setSelected(m)} />)}
        </div>
      )}

      <p className="text-[10px] text-muted-foreground text-center mt-8">
        Fair value uses Polymarket Gamma + CLOB + Manifold Markets consensus — not financial advice.
      </p>

      {/* Detail drawer */}
      {selected && <HistoryDrawer m={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
