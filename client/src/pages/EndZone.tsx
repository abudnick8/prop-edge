import { PlayMark } from "@/components/PlayMark";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useState, useEffect, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import { DraftLabTab } from "@/components/DraftLabTab";
import { useBestBets } from "@/lib/bestBets";
import { priceCheck } from "@shared/ticket-guidance";
import { EdgeCard } from "@/components/EdgeCard";
import { TodaysEdges } from "@/components/EdgeChips";
import { useFadePublicData, VerifiedStrategyBadge, type VerifiedMatchInput } from "@/components/PublicFadeTracker";
import {
  ChevronDown, ChevronUp, TrendingUp, Target, Zap, AlertCircle,
  CheckCircle, Clock, Search, X, Lock, Trophy, BarChart2,
  Newspaper, RefreshCw, Filter, Star, Info, Share2, TrendingDown
} from "lucide-react";

// ─── Color constants ─────────────────────────────────────────────────────────
const BG_COLOR   = "#F6F1E7";
const NAVY_COLOR = "#13233A";
const GOLD_COLOR = "#D4A843";
const MUTED      = "#3D4B58";
const NAVY       = NAVY_COLOR;

// ─── Types ───────────────────────────────────────────────────────────────────
interface PropRow {
  id?: string | number;
  player: string;
  team: string;
  opponent: string;
  spread?: string;
  total?: string;
  market: string;
  line: number | string;
  pickSide: "Over" | "Under";
  bookPct: number;
  priceAmerican?: number | null;
  modelPct: number;
  edge: number;
  confidence: "Strong" | "Medium" | "Thin";
  lastNGames?: number[];
  defRank?: number;
  redZoneShare?: number;
  targetShare?: number;
  weather?: string;
  notes?: string;
}

interface StreakEntry {
  date: string;
  player: string;
  market: string;
  pickSide?: "Over" | "Under";
  line?: number | string;
  edge: number;
  result: "W" | "L" | "pending";
}

interface StreakData {
  currentStreak: number;
  totalWins: number;
  totalLosses: number;
  bestStreak: number;
  history: StreakEntry[];
}

interface NewsItem {
  id?: string | number;
  source: string;
  headline: string;
  timestamp: string;
  url?: string;
  tags?: string[];
}


interface WaiverPlayer {
  playerName: string; team: string; position: string;
  ownershipPct: number; pickupScore: number; reason: string;
  trend: "rising" | "stable" | "hot"; weeklyProjectedPts: number;
  recommendedAction: "Add" | "Stash" | "Monitor";
}
interface SnapTrendPlayer {
  playerName: string; team: string; position: string;
  snapPcts: number[];
  weekLabels: string[];
  targetShare: number | null;
  touches: number | null;
  routes: number | null;
  snapTrend: "rising" | "falling" | "stable" | "new";
  trendWindow: string;
  delta1: number | null;
  avg3: number; delta3: number | null; weekRange3: string;
  avg5: number; delta5: number | null; weekRange5: string;
  avg10: number; delta10: number | null; weekRange10: string;
  snapDelta: number | null;
  note: string;
  ownershipTier: string;
  weeklyProjectedPts: number | null;
}
interface HandcuffPair {
  starter: string; handcuff: string; team: string;
  injuryRisk: number; handcuffOwnershipPct: number; starterOwnershipPct: number;
  reason: string; handcuffPriority: "Must Own" | "High Value" | "Monitor";
}
interface MatchupDetail {
  allowedYpg: number;
  allowedTdPg: number;
  trend: string;
  keyPlayers: string[];
  why: string;
}
interface MatchupRow {
  team: string;
  QB: number; RB: number; WR: number; TE: number;
  gradeQB: string; gradeRB: string; gradeWR: string; gradeTE: string;
  detail: { QB: MatchupDetail; RB: MatchupDetail; WR: MatchupDetail; TE: MatchupDetail };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function relativeTime(ts: string): string {
  try {
    const diff = Date.now() - new Date(ts).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  } catch {
    return ts;
  }
}

function marketColor(market: string): { bg: string; text: string; border: string } {
  const m = market.toLowerCase();
  if (m.includes("td"))       return { bg: "rgba(212,168,67,0.15)",  text: "#b8930a", border: "rgba(212,168,67,0.40)" };
  if (m.includes("rush"))     return { bg: "rgba(34,197,94,0.12)",   text: "#16a34a", border: "rgba(34,197,94,0.35)" };
  if (m.includes("rec yds"))  return { bg: "rgba(59,130,246,0.12)",  text: "#3b82f6", border: "rgba(59,130,246,0.35)" };
  if (m.includes("reception"))return { bg: "rgba(168,85,247,0.12)",  text: "#a855f7", border: "rgba(168,85,247,0.35)" };
  if (m.includes("pass"))     return { bg: "rgba(239,68,68,0.12)",   text: "#ef4444", border: "rgba(239,68,68,0.35)" };
  return { bg: "rgba(61,75,88,0.10)", text: MUTED, border: "rgba(61,75,88,0.25)" };
}

function confStyle(conf: string): { bg: string; text: string; border: string } {
  if (conf === "Strong") return { bg: "rgba(29,78,216,0.07)", text: "#1d4ed8", border: "rgba(29,78,216,0.28)" };
  if (conf === "Medium") return { bg: "rgba(212,168,67,0.12)", text: "#b8930a", border: "rgba(212,168,67,0.30)" };
  return { bg: "rgba(61,75,88,0.10)", text: MUTED, border: "rgba(61,75,88,0.25)" };
}

// ─── Mini sparkline (inline SVG bars) ────────────────────────────────────────
function Sparkline({ values }: { values: number[] }) {
  if (!values || values.length === 0) return <span style={{ color: MUTED, fontSize: 11 }}>No data</span>;
  const max = Math.max(...values, 1);
  const W = 120, H = 32, barW = Math.floor(W / values.length) - 2;
  return (
    <svg width={W} height={H} style={{ display: "block" }}>
      {values.map((v, i) => {
        const bh = Math.max(3, (v / max) * (H - 4));
        const color = v > 0 ? "#22c55e" : "#ef4444";
        return (
          <rect
            key={i}
            x={i * (barW + 2)}
            y={H - bh}
            width={barW}
            height={bh}
            rx={2}
            fill={color}
            fillOpacity={0.75}
          />
        );
      })}
    </svg>
  );
}

// ─── Market badge ─────────────────────────────────────────────────────────────
function MarketBadge({ market }: { market: string }) {
  const c = marketColor(market);
  return (
    <span
      style={{
        fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
        background: c.bg, color: c.text, border: `1px solid ${c.border}`,
        whiteSpace: "nowrap",
      }}
    >
      {market}
    </span>
  );
}

// ─── Confidence badge ─────────────────────────────────────────────────────────
function ConfBadge({ conf }: { conf: string }) {
  const c = confStyle(conf);
  return (
    <span
      style={{
        fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
        background: c.bg, color: c.text, border: `1px solid ${c.border}`,
        whiteSpace: "nowrap",
      }}
    >
      {conf==="Strong"?"Tracking":conf}
    </span>
  );
}

function PriceRead({price,pct}:{price?:number|null;pct?:number|null}){
  const {required,ev,clears}=priceCheck(price??null,pct==null?null:pct/100);
  return <div className="text-xs leading-relaxed text-slate-700">
    <b>PASS for new bets.</b> {required==null?"No verified price.":<>At {price!>0?"+":""}{price}, break-even is {(required*100).toFixed(1)}%.
    {ev!=null&&<> Estimated return {(ev*100).toFixed(1)}%. {clears?"Price test only, not a reviewed bet.":"Below the 2% return test."}</>}</>}
    {" "}If already bought, HOLD unless a better exit is verified.
  </div>;
}

// ─── Result badge ─────────────────────────────────────────────────────────────
function ResultBadge({ result }: { result: "W" | "L" | "pending" }) {
  if (result === "W") return (
    <span style={{ fontSize: 10, fontWeight: 800, padding: "2px 8px", borderRadius: 20, background: "rgba(34,197,94,0.15)", color: "#16a34a", border: "1px solid rgba(34,197,94,0.35)" }}>W</span>
  );
  if (result === "L") return (
    <span style={{ fontSize: 10, fontWeight: 800, padding: "2px 8px", borderRadius: 20, background: "rgba(248,113,113,0.12)", color: "#f87171", border: "1px solid rgba(248,113,113,0.30)" }}>L</span>
  );
  return (
    <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 20, background: "rgba(61,75,88,0.10)", color: MUTED, border: "1px solid rgba(61,75,88,0.20)" }}>Pending</span>
  );
}

// ─── Model vs Book bar ────────────────────────────────────────────────────────
function PickSideBadge({ side }: { side: "Over" | "Under" }) {
  const isOver = side === "Over";
  return (
    <span
      data-testid={`badge-pick-side-${side.toLowerCase()}`}
      style={{
        fontSize: 12, fontWeight: 900, padding: "4px 9px", borderRadius: 7,
        color: isOver ? "#166534" : "#991b1b",
        background: isOver ? "rgba(34,197,94,0.14)" : "rgba(239,68,68,0.12)",
        border: `1px solid ${isOver ? "rgba(34,197,94,0.35)" : "rgba(239,68,68,0.30)"}`,
        whiteSpace: "nowrap", letterSpacing: "0.04em",
      }}
    >
      {side.toUpperCase()}
    </span>
  );
}

function ModelVsBookBar({ modelPct, bookPct, pickSide }: { modelPct: number; bookPct: number; pickSide: "Over" | "Under" }) {
  return (
    <div style={{ margin: "12px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
        <span style={{ fontSize: 11, color: MUTED, fontWeight: 600 }}>Book {pickSide} {bookPct.toFixed(0)}%</span>
        <span style={{ fontSize: 11, color: modelPct > 60 ? "#16a34a" : modelPct > 50 ? "#b8930a" : "#f87171", fontWeight: 700 }}>Model {pickSide} {modelPct.toFixed(0)}%</span>
      </div>
      <div style={{ background: "rgba(19,35,58,0.08)", borderRadius: 6, height: 10, position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", left: 0, top: 0, height: "100%", width: `${bookPct}%`, background: "rgba(61,75,88,0.35)", borderRadius: 6 }} />
        <div style={{ position: "absolute", left: 0, top: 0, height: "100%", width: `${modelPct}%`, background: modelPct > bookPct ? "#22c55e" : "#f87171", borderRadius: 6, opacity: 0.7 }} />
      </div>
    </div>
  );
}

// ─── Detail Drawer ─────────────────────────────────────────────────────────
function DetailDrawer({
  prop,
  onClose,
  onLock,
  lockedPick,
}: {
  prop: PropRow;
  onClose: () => void;
  onLock: (p: PropRow) => void;
  lockedPick: any;
}) {
  const isLocked = lockedPick && (lockedPick.player === prop.player && lockedPick.market === prop.market && lockedPick.pickSide === prop.pickSide);
  const edgeColor = prop.edge > 0 ? "#16a34a" : "#f87171";

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{
          position: "fixed", inset: 0, background: "rgba(19,35,58,0.45)", zIndex: 40,
          backdropFilter: "blur(2px)",
        }}
      />
      {/* Drawer */}
      <div
        style={{
          position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 50,
          background: BG_COLOR, borderRadius: "20px 20px 0 0",
          maxHeight: "85vh", overflowY: "auto",
          padding: "24px 20px 40px",
          boxShadow: "0 -8px 40px rgba(19,35,58,0.20)",
        }}
      >
        {/* Handle */}
        <div style={{ width: 40, height: 4, background: "rgba(19,35,58,0.18)", borderRadius: 99, margin: "0 auto 20px" }} />

        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
          <div>
            <p style={{ fontWeight: 900, fontSize: 20, color: NAVY, lineHeight: 1.2 }}>{prop.player}</p>
            <p style={{ fontSize: 13, color: MUTED, fontWeight: 600, marginTop: 2 }}>{prop.team} vs {prop.opponent}</p>
          </div>
          <button onClick={onClose} style={{ background: "rgba(19,35,58,0.08)", border: "none", borderRadius: 50, padding: 6, cursor: "pointer", display: "flex" }}>
            <X size={18} color={NAVY} />
          </button>
        </div>

        {/* Recommendation + Market */}
        <div
          data-testid={`recommendation-${prop.id ?? prop.player}`}
          style={{
            display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
            background: prop.pickSide === "Over" ? "rgba(34,197,94,0.10)" : "rgba(239,68,68,0.09)",
            border: `1px solid ${prop.pickSide === "Over" ? "rgba(34,197,94,0.28)" : "rgba(239,68,68,0.24)"}`,
            borderRadius: 12, padding: "12px 14px", marginBottom: 14,
          }}
        >
          <div>
            <p style={{ fontSize: 10, color: MUTED, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 3 }}>Projection only</p>
            <p style={{ fontSize: 20, color: NAVY, fontWeight: 900 }}>{prop.pickSide.toUpperCase()} {prop.line}</p>
          </div>
          <PickSideBadge side={prop.pickSide} />
        </div>

        <div className="mb-3"><PriceRead price={prop.priceAmerican} pct={prop.modelPct}/></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 16 }}>
          <MarketBadge market={prop.market} />
          <ConfBadge conf={prop.confidence} />
        </div>

        {/* Edge chip */}
        <div style={{
          background: prop.edge > 0 ? "rgba(34,197,94,0.10)" : "rgba(248,113,113,0.10)",
          border: `1px solid ${prop.edge > 0 ? "rgba(34,197,94,0.30)" : "rgba(248,113,113,0.25)"}`,
          borderRadius: 10, padding: "8px 14px", display: "inline-flex", gap: 8, alignItems: "center", marginBottom: 16,
        }}>
          <TrendingUp size={14} color={edgeColor} />
          <span style={{ fontWeight: 800, fontSize: 13, color: edgeColor }}>Edge: {prop.edge > 0 ? "+" : ""}{prop.edge.toFixed(1)}%</span>
        </div>

        {/* Model vs Book */}
        <ModelVsBookBar modelPct={prop.modelPct} bookPct={prop.bookPct} pickSide={prop.pickSide} />

        {/* Last N Games sparkline */}
        {prop.lastNGames && prop.lastNGames.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <p style={{ fontSize: 11, fontWeight: 700, color: MUTED, marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.06em" }}>Last {prop.lastNGames.length} Games</p>
            <Sparkline values={prop.lastNGames} />
          </div>
        )}

        {/* Matchup notes */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 16 }}>
          {prop.defRank != null && (
            <div style={{ background: "rgba(19,35,58,0.05)", borderRadius: 8, padding: "8px 6px", textAlign: "center", border: "1px solid rgba(19,35,58,0.10)" }}>
              <p style={{ fontSize: 9, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em" }}>Def Rank</p>
              <p style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>#{prop.defRank}</p>
            </div>
          )}
          {prop.redZoneShare != null && (
            <div style={{ background: "rgba(19,35,58,0.05)", borderRadius: 8, padding: "8px 6px", textAlign: "center", border: "1px solid rgba(19,35,58,0.10)" }}>
              <p style={{ fontSize: 9, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em" }}>RZ Share</p>
              <p style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{prop.redZoneShare.toFixed(0)}%</p>
            </div>
          )}
          {prop.targetShare != null && (
            <div style={{ background: "rgba(19,35,58,0.05)", borderRadius: 8, padding: "8px 6px", textAlign: "center", border: "1px solid rgba(19,35,58,0.10)" }}>
              <p style={{ fontSize: 9, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em" }}>Tgt Share</p>
              <p style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{prop.targetShare.toFixed(0)}%</p>
            </div>
          )}
        </div>

        {/* Weather */}
        {prop.weather && (
          <p style={{ fontSize: 12, color: MUTED, marginBottom: 10, fontWeight: 600 }}>⛅ {prop.weather}</p>
        )}

        {/* Notes */}
        {prop.notes && (
          <p style={{ fontSize: 13, color: NAVY, background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "10px 12px", marginBottom: 16, border: "1px solid rgba(19,35,58,0.08)", lineHeight: 1.55 }}>{prop.notes}</p>
        )}

        {/* Lock button */}
        <button
          onClick={() => !isLocked && onLock(prop)}
          style={{
            width: "100%", padding: "14px", borderRadius: 12, border: "none", cursor: isLocked ? "default" : "pointer",
            background: isLocked ? "rgba(19,35,58,0.08)" : NAVY,
            color: isLocked ? MUTED : BG_COLOR,
            fontWeight: 800, fontSize: 15, display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
            transition: "opacity 0.15s",
          }}
        >
          {isLocked ? <><CheckCircle size={16} /> Pick Locked!</> : <><Lock size={16} /> Lock {prop.pickSide} {prop.line}</>}
        </button>
      </div>
    </>
  );
}

// ─── Streak Tracker ───────────────────────────────────────────────────────────

// ─── Analysis Info Box ────────────────────────────────────────────────────────
function AnalysisInfo({ title, items }: { title: string; items: { label: string; desc: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginBottom: 14, borderRadius: 10, border: `1px solid rgba(212,168,67,0.35)`, overflow: "hidden" }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "8px 12px", background: "rgba(212,168,67,0.08)", border: "none", cursor: "pointer" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Info size={13} color={GOLD_COLOR} />
          <span style={{ fontSize: 11, fontWeight: 700, color: "#92680a" }}>{title}</span>
        </div>
        {open ? <ChevronUp size={13} color={GOLD_COLOR} /> : <ChevronDown size={13} color={GOLD_COLOR} />}
      </button>
      {open && (
        <div style={{ background: "rgba(212,168,67,0.04)", padding: "10px 12px", display: "flex", flexDirection: "column", gap: 7 }}>
          {items.map((item, i) => (
            <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <span style={{ fontSize: 10, fontWeight: 800, color: GOLD_COLOR, minWidth: 90, flexShrink: 0, paddingTop: 1 }}>{item.label}</span>
              <span style={{ fontSize: 11, color: MUTED, lineHeight: 1.45 }}>{item.desc}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Shared week selector — pick current week or up to 3 weeks ahead ─────────
function WeekDropdown({ weeks, selected, onChange, currentWeek }: {
  weeks: number[]; selected: number; onChange: (w: number) => void; currentWeek?: number;
}) {
  if (!weeks || weeks.length <= 1) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: MUTED }}>NFL Week:</span>
      <select
        value={selected}
        onChange={e => onChange(Number(e.target.value))}
        style={{ fontSize: 12, fontWeight: 800, color: NAVY, background: "#fff",
          border: "1px solid rgba(19,35,58,0.18)", borderRadius: 8, padding: "5px 10px", cursor: "pointer" }}>
        {weeks.map(w => (
          <option key={w} value={w}>
            Week {w}{currentWeek != null && w === currentWeek ? " (current)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function StreakTracker({ data }: { data: StreakData | null | undefined }) {
  if (!data) {
    return (
      <div style={{ background: "#fff", borderRadius: 16, border: "1px solid rgba(19,35,58,0.10)", padding: "20px 16px", textAlign: "center", marginTop: 8 }}>
        <Trophy size={28} color={GOLD_COLOR} style={{ margin: "0 auto 8px" }} />
        <p style={{ fontWeight: 800, color: NAVY, fontSize: 14, marginBottom: 4 }}>Streak Tracker</p>
        <p style={{ fontSize: 12, color: MUTED }}>Lock your first pick to start your streak</p>
      </div>
    );
  }

  return (
    <div style={{ background: "#fff", borderRadius: 16, border: "1px solid rgba(19,35,58,0.10)", padding: "16px", marginTop: 8 }}>
      {/* Stats row */}
      <div style={{ display: "flex", gap: 12, marginBottom: 14 }}>
        <div style={{ flex: 1, background: "rgba(212,168,67,0.10)", borderRadius: 10, padding: "10px 8px", textAlign: "center", border: "1px solid rgba(212,168,67,0.25)" }}>
          <p style={{ fontSize: 9, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em" }}>🔥 Streak</p>
          <p style={{ fontSize: 20, fontWeight: 900, color: NAVY }}>{data.currentStreak}</p>
        </div>
        <div style={{ flex: 1, background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "10px 8px", textAlign: "center", border: "1px solid rgba(19,35,58,0.08)" }}>
          <p style={{ fontSize: 9, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em" }}>W-L</p>
          <p style={{ fontSize: 16, fontWeight: 900, color: NAVY }}>{data.totalWins}-{data.totalLosses}</p>
        </div>
        <div style={{ flex: 1, background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "10px 8px", textAlign: "center", border: "1px solid rgba(19,35,58,0.08)" }}>
          <p style={{ fontSize: 9, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em" }}>Best</p>
          <p style={{ fontSize: 20, fontWeight: 900, color: NAVY }}>{data.bestStreak}</p>
        </div>
      </div>

      <AnalysisInfo
        title="How the streak is tracked"
        items={[
          { label: "Win/Loss", desc: "A pick is graded W if the player recorded the stat at or above the locked line before the game ends. Final box score is the source of truth." },
          { label: "Edge %", desc: "At lock time, our model edge over the book price. Displayed per pick for context — higher edge = stronger signal at time of selection." },
          { label: "Streak", desc: "Consecutive wins from the most recent pick. Resets to 0 on any loss. Best streak is your all-time high." },
          { label: "Lock rule", desc: "Picks lock the moment you click Lock. Picks can still be replaced if the game has not started, but the original lock is still tracked in history." },
        ]}
      />
      {/* History */}
      {data.history && data.history.length > 0 ? (
        <div>
          <p style={{ fontSize: 10, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>Last {Math.min(data.history.length, 10)} Picks</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {data.history.slice(0, 10).map((entry, i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", background: "rgba(19,35,58,0.03)", borderRadius: 8 }}>
                <span style={{ fontSize: 10, color: MUTED, fontWeight: 600, minWidth: 60 }}>{entry.date}</span>
                <span style={{ fontSize: 11, fontWeight: 700, color: NAVY, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.player}</span>
                <span style={{ fontSize: 10, color: MUTED, minWidth: 82, textAlign: "right" }}>
                  {entry.pickSide ? `${entry.pickSide} ${entry.line ?? ""}` : entry.market}
                </span>
                <span style={{ fontSize: 10, color: entry.edge > 0 ? "#16a34a" : "#f87171", fontWeight: 700, minWidth: 40, textAlign: "right" }}>+{entry.edge.toFixed(1)}%</span>
                <ResultBadge result={entry.result} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p style={{ fontSize: 12, color: MUTED, textAlign: "center" }}>No history yet — lock your first pick!</p>
      )}
    </div>
  );
}

// ─── No Games Scheduled Card ─────────────────────────────────────────────────
// Shown only when the live data pipeline (ESPN scoreboard + Sleeper rosters +
// ESPN gamelogs) returns zero real prop rows — e.g. between weeks, a bye-heavy
// slate, or a transient fetch issue. Never shows placeholder/fabricated data.
function OffSeasonCard() {
  return (
    <div style={{ background: NAVY, borderRadius: 16, padding: "32px 24px", textAlign: "center", margin: "24px 0" }}>
      <div style={{ fontSize: 48, marginBottom: 12 }}>🏈</div>
      <p style={{ color: BG_COLOR, fontWeight: 900, fontSize: 18, marginBottom: 8 }}>No Live Props Right Now</p>
      <p style={{ color: "rgba(246,241,231,0.65)", fontSize: 13, maxWidth: 340, margin: "0 auto 16px" }}>
        We couldn't pull real scheduled games or player stats for this slate yet. This updates automatically as soon as ESPN posts the next set of games — no placeholder data is ever shown here.
      </p>
    </div>
  );
}

// ─── Props Table ──────────────────────────────────────────────────────────────
function PropsTable({ rows, onSelect, lockedPick, onLock }: {
  rows: PropRow[];
  onSelect: (p: PropRow) => void;
  lockedPick: any;
  onLock: (p: PropRow) => void;
}) {
  const [showAllRows, setShowAllRows] = useState(false);
  const PAGE = 25;
  const allRows = rows;
  rows = showAllRows ? allRows : allRows.slice(0, PAGE);
  return (
    <>
    <div style={{ overflowX: "auto", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", background: "#fff" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 680 }}>
        <thead>
          <tr style={{ background: "rgba(19,35,58,0.05)" }}>
            {["Player", "Opp", "Market", "Pick", "Book%", "Model%", "Edge%", "Conf", "★"].map((h) => (
              <th key={h} style={{ padding: "10px 12px", textAlign: "left", fontSize: 10, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.06em", whiteSpace: "nowrap" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const isLocked = lockedPick && lockedPick.player === row.player && lockedPick.market === row.market && lockedPick.pickSide === row.pickSide;
            return (
              <tr
                key={i}
                onClick={() => onSelect(row)}
                style={{ cursor: "pointer", borderTop: "1px solid rgba(19,35,58,0.06)", transition: "background 0.12s" }}
                onMouseEnter={e => (e.currentTarget.style.background = "rgba(212,168,67,0.05)")}
                onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
              >
                <td style={{ padding: "10px 12px" }}>
                  <p style={{ fontWeight: 800, fontSize: 13, color: NAVY, whiteSpace: "nowrap" }}>{row.player}</p>
                  <p style={{ fontSize: 10, color: MUTED, fontWeight: 600 }}>{row.team}</p>
                </td>
                <td style={{ padding: "10px 12px" }}>
                  <p style={{ fontSize: 12, fontWeight: 700, color: NAVY, whiteSpace: "nowrap" }}>{row.opponent}</p>
                  {row.spread && <p style={{ fontSize: 10, color: MUTED }}>{row.spread}</p>}
                </td>
                <td style={{ padding: "10px 12px" }}><MarketBadge market={row.market} /></td>
                <td data-testid={`pick-side-${row.id ?? i}`} style={{ padding: "10px 12px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <PickSideBadge side={row.pickSide} />
                    <span style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{row.line}</span>
                  </div>
                </td>
                <td style={{ padding: "10px 12px", fontSize: 12, color: MUTED }}>{row.bookPct.toFixed(0)}%</td>
                <td style={{ padding: "10px 12px", fontSize: 13, fontWeight: 700, color: row.modelPct > 60 ? "#16a34a" : row.modelPct > 50 ? "#b8930a" : "#f87171" }}>
                  {row.modelPct.toFixed(0)}%
                </td>
                <td style={{ padding: "10px 12px", fontSize: 13, fontWeight: 800, color: row.edge > 0 ? "#16a34a" : "#f87171" }}>
                  {row.edge > 0 ? "+" : ""}{row.edge.toFixed(1)}%
                </td>
                <td style={{ padding: "10px 12px" }}><ConfBadge conf={row.confidence} /></td>
                <td style={{ padding: "10px 12px" }}>
                  <button
                    onClick={e => { e.stopPropagation(); if (!isLocked) onLock(row); }}
                    style={{
                      background: isLocked ? "rgba(34,197,94,0.15)" : "rgba(19,35,58,0.08)",
                      border: isLocked ? "1px solid rgba(34,197,94,0.30)" : "none",
                      borderRadius: 20, padding: "4px 10px", cursor: isLocked ? "default" : "pointer",
                      fontSize: 11, fontWeight: 700,
                      color: isLocked ? "#16a34a" : NAVY,
                      display: "flex", alignItems: "center", gap: 4,
                    }}
                  >
                    {isLocked ? <><CheckCircle size={12} /> Locked</> : <><Star size={12} /> Lock {row.pickSide}</>}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    {allRows.length > PAGE && (
      <button data-testid="endzone-props-show-all" onClick={() => setShowAllRows(v => !v)}
        style={{ marginTop: 8, padding: "7px 14px", borderRadius: 8, border: "1px solid rgba(19,35,58,0.15)", background: "#fff", fontSize: 12, fontWeight: 700, color: NAVY, cursor: "pointer" }}>
        {showAllRows ? `Show top ${PAGE} only` : `Show all ${allRows.length} props`}
      </button>
    )}
    </>
  );
}

// ─── Source badge color map ────────────────────────────────────────────────────
const SOURCE_STYLE: Record<string, { bg: string; color: string; border: string }> = {
  "ESPN":         { bg: "rgba(212,0,0,0.09)",    color: "#c00",    border: "rgba(212,0,0,0.20)" },
  "ESPN Fantasy": { bg: "rgba(106,0,180,0.09)",  color: "#7c3aed", border: "rgba(106,0,180,0.20)" },
  "Rotowire":     { bg: "rgba(19,35,58,0.08)",   color: MUTED,     border: "rgba(19,35,58,0.15)" },
  "CBS Sports":   { bg: "rgba(0,91,179,0.09)",   color: "#005bb3", border: "rgba(0,91,179,0.20)" },
  "FantasyPros":  { bg: "rgba(34,139,34,0.09)",  color: "#16651b", border: "rgba(34,139,34,0.20)" },
  "NFL.com":      { bg: "rgba(0,47,108,0.09)",   color: "#002f6c", border: "rgba(0,47,108,0.20)" },
  "Sleeper":      { bg: "rgba(93,63,211,0.09)",  color: "#5d3fd3", border: "rgba(93,63,211,0.20)" },
  "Yahoo Fantasy":{ bg: "rgba(102,0,153,0.09)",  color: "#660099", border: "rgba(102,0,153,0.20)" },
};

// ─── News Card ────────────────────────────────────────────────────────────────
function NewsCard({ item }: { item: NewsItem }) {
  const hl = (item.headline || "").toLowerCase();
  const isInjury    = /injur|questionable|doubtful|ruled out|dnp|ir\b|placed on|out for/.test(hl);
  const isActivated = /activated|returned from|cleared/.test(hl);
  const isTrade     = /traded|trade|signs|extension|contract/.test(hl);
  const isSuspended = /suspended/.test(hl);
  const src = SOURCE_STYLE[item.source] ?? { bg: "rgba(19,35,58,0.08)", color: MUTED, border: "rgba(19,35,58,0.15)" };

  // Player tags from server (array of detected names)
  const playerTags: string[] = (item as any).playerTags ?? [];
  const relevanceScore: number = (item as any).relevanceScore ?? 0;

  return (
    <div style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px", boxShadow: "0 1px 4px rgba(19,35,58,0.04)" }}>
      {/* Top row: source badge + tags + timestamp */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6, marginBottom: 7, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
          {/* Source */}
          <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
            background: src.bg, color: src.color, border: `1px solid ${src.border}` }}>
            {item.source}
          </span>
          {/* Status tags */}
          {isInjury && (
            <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
              background: "rgba(239,68,68,0.10)", color: "#ef4444", border: "1px solid rgba(239,68,68,0.25)" }}>
              🚑 Injury
            </span>
          )}
          {isActivated && (
            <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
              background: "rgba(34,197,94,0.10)", color: "#16a34a", border: "1px solid rgba(34,197,94,0.25)" }}>
              ✅ Activated
            </span>
          )}
          {isTrade && !isInjury && (
            <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
              background: "rgba(212,168,67,0.12)", color: GOLD_COLOR, border: "1px solid rgba(212,168,67,0.30)" }}>
              🔄 Move
            </span>
          )}
          {isSuspended && (
            <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
              background: "rgba(239,68,68,0.08)", color: "#dc2626", border: "1px solid rgba(239,68,68,0.20)" }}>
              ⛔ Suspended
            </span>
          )}
        </div>
        <span style={{ fontSize: 10, color: MUTED, whiteSpace: "nowrap", flexShrink: 0 }}>{relativeTime(item.timestamp ?? (item as any).publishedAt)}</span>
      </div>

      {/* Headline */}
      <p style={{ fontWeight: 700, fontSize: 13, color: NAVY, lineHeight: 1.45, marginBottom: 8 }}>{item.headline}</p>

      {/* Bottom row: player tags + read more */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        {/* Player name chips (top 2) */}
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {playerTags.slice(0, 2).map((tag, i) => (
            <span key={i} style={{ fontSize: 10, fontWeight: 600, padding: "2px 7px", borderRadius: 20,
              background: "rgba(19,35,58,0.06)", color: MUTED, border: "1px solid rgba(19,35,58,0.10)" }}>
              {tag}
            </span>
          ))}
        </div>
        {item.url && (
          <a href={item.url} target="_blank" rel="noopener noreferrer"
            style={{ fontSize: 11, color: GOLD_COLOR, fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap", flexShrink: 0 }}>
            Read more →
          </a>
        )}
      </div>
    </div>
  );
}

// ─── Radar Panel Components ──────────────────────────────────────────────────
function WaiverRadarPanel({ data }: { data: WaiverPlayer[] }) {
  const [posFilter, setPosFilter] = useState("ALL");
  const [waiverWeek, setWaiverWeek] = useState<number | null>(null);
  const positions = ["ALL", "QB", "RB", "WR", "TE"];
  const filtered = posFilter === "ALL" ? data : data.filter(p => p.position === posFilter);
  const waiverWeeks: number[] = Array.from(
    new Set(data.flatMap((p: any) => (p.upcomingSchedule ?? []).map((u: any) => u.week)))
  ).sort((a, b) => a - b);
  const activeWaiverWeek = waiverWeek ?? waiverWeeks[0] ?? null;

  const actionColor = (a: string) => a === "Add" ? "#16a34a" : a === "Stash" ? GOLD_COLOR : MUTED;
  const trendEmoji = (t: string) => t === "rising" ? "📈" : t === "hot" ? "🔥" : "➡️";
  const scoreColor = (s: number) => s >= 70 ? "#16a34a" : s >= 55 ? GOLD_COLOR : MUTED;

  return (
    <div>
      <AnalysisInfo
        title="How waiver pickups are scored"
        items={[
          { label: "Pickup Score", desc: "0–100 composite. Weighted: recent snap % (30%), target/touch share (25%), matchup grade (20%), ESPN Fantasy ownership trend (15%), and news recency (10%)." },
          { label: "Ownership %", desc: "Live ESPN Fantasy ownership pulled at request time. Any player owned in >50% of leagues is excluded entirely — these are true waiver wire targets." },
          { label: "Trend", desc: "📈 Rising = snap % increased ≥5% in last 2 weeks. 🔥 Hot = top-5 Sleeper trending adds in last 24 hrs. ➡️ Stable = no significant change." },
          { label: "Action", desc: "Add = immediate starter value. Stash = handcuff or bye-week filler with upside. Monitor = watch for role change but not yet startable." },
          { label: "Sources", desc: "ESPN Fantasy (ownership %), Sleeper trending API (pickup trend), FantasyPros consensus (rank confirmation), Yahoo Fantasy (cross-reference)." },
        ]}
      />
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
        {positions.map(p => (
          <button key={p} onClick={() => setPosFilter(p)}
            style={{ padding: "5px 12px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer",
              background: posFilter === p ? NAVY : "rgba(19,35,58,0.07)", color: posFilter === p ? BG_COLOR : MUTED }}>
            {p}
          </button>
        ))}
      </div>
      <WeekDropdown weeks={waiverWeeks} selected={activeWaiverWeek ?? waiverWeeks[0]} onChange={setWaiverWeek} currentWeek={waiverWeeks[0]} />
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {filtered.map((p, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3 }}>
                  <span style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{p.playerName}</span>
                  <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 10, background: "rgba(19,35,58,0.07)", color: MUTED }}>{p.position} · {p.team}</span>
                  <span style={{ fontSize: 11 }}>{trendEmoji(p.trend)}</span>
                </div>
                <p style={{ fontSize: 12, color: MUTED, lineHeight: 1.4 }}>{p.reason}</p>
              </div>
              <div style={{ textAlign: "right", flexShrink: 0, marginLeft: 12 }}>
                <div style={{ fontSize: 20, fontWeight: 900, color: scoreColor(p.pickupScore), lineHeight: 1 }}>{p.pickupScore}</div>
                <div style={{ fontSize: 9, color: MUTED, marginTop: 2 }}>score</div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 20,
                background: `${actionColor(p.recommendedAction)}18`, color: actionColor(p.recommendedAction),
                border: `1px solid ${actionColor(p.recommendedAction)}40` }}>
                {p.recommendedAction}
              </span>
              <span style={{ fontSize: 11, color: MUTED }}>
                Owned: <b style={{ color: NAVY }}>{p.ownershipPct >= 0 ? `${p.ownershipPct}%` : "Check league"}</b>
              </span>
              <span style={{ fontSize: 11, color: MUTED }}>Proj: <b style={{ color: NAVY }}>{p.weeklyProjectedPts} pts</b></span>
              {(p as any).newsHighlighted && (
                <span style={{ fontSize: 9, fontWeight: 700, padding: "1px 6px", borderRadius: 10,
                  background: "rgba(239,68,68,0.10)", color: "#ef4444", border: "1px solid rgba(239,68,68,0.25)" }}>IN NEWS</span>
              )}
              {((p as any).sources ?? ["Yahoo Fantasy"]).map((s: string) => (
                <span key={s} style={{ fontSize: 9, fontWeight: 700, padding: "1px 6px", borderRadius: 10,
                  background: SOURCE_STYLE[s]?.bg ?? "rgba(19,35,58,0.07)",
                  color: SOURCE_STYLE[s]?.color ?? MUTED,
                  border: `1px solid ${SOURCE_STYLE[s]?.border ?? "rgba(19,35,58,0.15)"}` }}>{s}</span>
              ))}
            </div>
            {(() => {
              const wkEntry = ((p as any).upcomingSchedule ?? []).find((u: any) => u.week === activeWaiverWeek);
              if (!wkEntry) return null;
              return (
                <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid rgba(19,35,58,0.08)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 9, fontWeight: 700, color: MUTED }}>WEEK {wkEntry.week} MATCHUP</span>
                    {(p as any).favorableStretch && (
                      <span style={{ fontSize: 9, fontWeight: 800, padding: "1px 6px", borderRadius: 10,
                        background: "rgba(34,197,94,0.12)", color: "#16a34a" }}>FAVORABLE STRETCH</span>
                    )}
                  </div>
                  <div style={{ fontSize: 10, padding: "2px 7px", borderRadius: 8, background: "rgba(19,35,58,0.05)", color: NAVY, display: "inline-block" }}>
                    vs {wkEntry.opponent} <b style={{ color: wkEntry.grade === "A" ? "#16a34a" : wkEntry.grade === "B" ? GOLD_COLOR : wkEntry.grade === "C" ? "#f97316" : "#ef4444" }}>{wkEntry.grade}</b>
                  </div>
                </div>
              );
            })()}
          </div>
        ))}
      </div>
    </div>
  );
}

function SnapTrendsPanel({ data }: { data: SnapTrendPlayer[] }) {
  const [filter, setFilter] = useState<"all" | "rising" | "falling">("all");
  const [posFilter, setPosFilter] = useState<"ALL" | "QB" | "RB" | "WR" | "TE">("ALL");
  const [window, setWindow] = useState<"1G" | "3G" | "5G" | "10G">("3G");
  const [expanded, setExpanded] = useState<number | null>(null);
  const positions = ["ALL", "QB", "RB", "WR", "TE"] as const;
  // Fullbacks are rare and functionally RB-adjacent — bucket them under RB
  // rather than giving them a dedicated (near-empty) tab.
  const matchesPosFilter = (p: SnapTrendPlayer) =>
    posFilter === "ALL" ? true : posFilter === "RB" ? (p.position === "RB" || p.position === "FB") : p.position === posFilter;

  // Early in the season most players have only played 1-3 games — the 5G/10G
  // windows need more history than exists yet, so we disable them instead of
  // showing misleading N/A comparisons. Self-heals as more weeks are played.
  const maxWeeksAvailable = data.reduce((m, p) => Math.max(m, p.snapPcts.length), 0);
  const windowAvailable = (w: "1G" | "3G" | "5G" | "10G") =>
    w === "1G" ? maxWeeksAvailable >= 2 :
    w === "3G" ? maxWeeksAvailable >= 1 :
    w === "5G" ? maxWeeksAvailable >= 6 :
    maxWeeksAvailable >= 2; // 10G just needs >=2 games to show a full-span delta

  // Auto-fall back to a window that actually has data if the season is early
  // and the previously-selected window is no longer meaningful.
  useEffect(() => {
    if (!windowAvailable(window)) setWindow("3G");
  }, [maxWeeksAvailable]);

  // Filter by trend relative to selected window
  const getTrend = (p: SnapTrendPlayer): "rising" | "falling" | "stable" | "new" => {
    if (window === "1G") return p.delta1 == null ? "new" : p.delta1 >= 3 ? "rising" : p.delta1 <= -3 ? "falling" : "stable";
    if (window === "3G") return p.snapTrend; // pre-computed from delta3
    if (window === "5G") return p.delta5 == null ? "new" : p.delta5 >= 4 ? "rising" : p.delta5 <= -4 ? "falling" : "stable";
    return p.delta10 == null ? "new" : p.delta10 >= 10 ? "rising" : p.delta10 <= -10 ? "falling" : "stable";
  };
  const getDelta = (p: SnapTrendPlayer): number | null => {
    if (window === "1G") return p.delta1;
    if (window === "3G") return p.delta3;
    if (window === "5G") return p.delta5;
    return p.delta10;
  };
  const getAvg = (p: SnapTrendPlayer) => {
    if (window === "1G") return p.snapPcts[0];
    if (window === "3G") return p.avg3;
    if (window === "5G") return p.avg5;
    return p.avg10;
  };
  const getRange = (p: SnapTrendPlayer) => {
    if (window === "1G") return p.weekLabels[1] ? `${p.weekLabels[1]} vs ${p.weekLabels[0]}` : p.weekLabels[0];
    if (window === "3G") return p.weekRange3;
    if (window === "5G") return p.weekRange5;
    return p.weekRange10;
  };

  const filtered = data
    .filter(matchesPosFilter)
    .filter(p => filter === "all" ? true : getTrend(p) === filter);
  const trendColor = (t: string) => t === "rising" ? "#16a34a" : t === "falling" ? "#ef4444" : MUTED;
  const trendArrow = (t: string) => t === "rising" ? "▲" : t === "falling" ? "▼" : t === "new" ? "•" : "→";
  const deltaColor = (d: number | null) => d == null ? MUTED : d > 0 ? "#16a34a" : d < 0 ? "#ef4444" : MUTED;
  const fmtDelta = (d: number | null) => d == null ? "—" : `${d >= 0 ? "+" : ""}${d}%`;

  // 10-bar sparkline, full width, colour-coded by direction, oldest left / newest right (gold)
  const SnapSparkline = ({ vals, wks }: { vals: number[]; wks: string[] }) => {
    const reversed = [...vals].reverse();
    const wksR = [...wks].reverse();
    const max = Math.max(...reversed, 1);
    const totalH = 32;
    const n = reversed.length;
    const gap = 3;
    // Use viewBox so SVG scales to container width
    const vbW = 300;
    const barW = (vbW - (n - 1) * gap) / n;
    return (
      <svg viewBox={`0 0 ${vbW} ${totalH + 13}`} width="100%" height={totalH + 13}
        style={{ display: "block", overflow: "visible" }}>
        {reversed.map((v, i) => {
          const barH = Math.max(3, (v / max) * (totalH - 4));
          const x = i * (barW + gap);
          const isLatest = i === n - 1;
          const isRising = i > 0 && reversed[i] >= reversed[i - 1];
          const fill = isLatest ? GOLD_COLOR : isRising ? "rgba(22,163,74,0.60)" : "rgba(239,68,68,0.50)";
          return (
            <g key={i}>
              <rect x={x} y={totalH - barH} width={barW} height={barH} rx={2} fill={fill} />
              <text x={x + barW / 2} y={totalH + 11} textAnchor="middle"
                fontSize={8} fill={MUTED} fontWeight={isLatest ? 800 : 400}>
                {wksR[i]?.replace("Wk ", "")}
              </text>
            </g>
          );
        })}
      </svg>
    );
  };

  return (
    <div>
      <AnalysisInfo
        title="How snap trends are analyzed"
        items={[
          { label: "Snap %", desc: "Percentage of offensive snaps the player was on the field. The 10-bar chart shows weekly snap % from Wk 8 (left) to most recent (right, gold). Green bars = week-over-week increase; red bars = decrease." },
          { label: "1G Delta", desc: "Single game difference: most recent week minus the week before. Captures immediate usage shifts — a +10 spike after a starter injury, or a -8 drop from a snap limit." },
          { label: "3G MA", desc: "3-game moving average vs the prior 3 games. Core trend signal. +4% or more = Rising. -4% or more = Falling. Within ±3% = Stable. Smooths out outlier games." },
          { label: "5G MA", desc: "5-game moving average vs weeks 6–10. Confirms whether a recent trend is actually sustained or just noise. Best for identifying established role changes." },
          { label: "10G Baseline", desc: "Full 10-week window. Shows the player's snap trajectory over the entire visible period. Most recent vs oldest game gives the full directional story." },
          { label: "Touches / Routes", desc: "Carries + targets per game (Touches) and route participation rate (Routes %). High routes + high target share = must-start regardless of snap % absolute level." },
          { label: "Ownership tier", desc: "Low = under 30% · Medium = 30–60% · High = 60%+ in ESPN/Yahoo leagues." },
        ]}
      />

      {/* Position filter row */}
      <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
        {positions.map(p => (
          <button key={p} onClick={() => setPosFilter(p)}
            style={{ padding: "5px 12px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer",
              background: posFilter === p ? NAVY_COLOR : "rgba(19,35,58,0.07)", color: posFilter === p ? BG_COLOR : MUTED }}>
            {p}
          </button>
        ))}
      </div>

      {/* Controls row: window + trend filter on one line */}
      <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 12, flexWrap: "nowrap", overflowX: "auto" }}>
        <span style={{ fontSize: 10, color: MUTED, fontWeight: 700, whiteSpace: "nowrap", flexShrink: 0 }}>Window:</span>
        {(["1G", "3G", "5G", "10G"] as const).map(w => {
          const available = windowAvailable(w);
          return (
            <button key={w} onClick={() => available && setWindow(w)} disabled={!available}
              title={available ? undefined : `Not enough games played yet this season (need ${w === "5G" ? 6 : 2}+, have ${maxWeeksAvailable})`}
              style={{ padding: "4px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none",
                cursor: available ? "pointer" : "not-allowed", flexShrink: 0, opacity: available ? 1 : 0.35,
                background: window === w ? NAVY_COLOR : "rgba(19,35,58,0.07)",
                color: window === w ? BG_COLOR : MUTED }}>
              {w}
            </button>
          );
        })}
        <div style={{ width: 1, height: 16, background: "rgba(19,35,58,0.15)", flexShrink: 0, margin: "0 2px" }} />
        {(["all", "rising", "falling"] as const).map(f => (
          <button key={f} onClick={() => setFilter(f)}
            style={{ padding: "4px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer", flexShrink: 0,
              background: filter === f ? NAVY_COLOR : "rgba(19,35,58,0.07)",
              color: filter === f ? BG_COLOR : MUTED }}>
            {f === "all" ? "All" : f === "rising" ? "▲ Rising" : "▼ Falling"}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {filtered.map((p, i) => {
          const trend = getTrend(p);
          const delta = getDelta(p);
          const avg = getAvg(p);
          const range = getRange(p);
          const isOpen = expanded === i;
          return (
            <div key={i}
              style={{ background: "#fff", borderRadius: 12,
                border: `1px solid ${trend === "rising" ? "rgba(22,163,74,0.20)" : trend === "falling" ? "rgba(239,68,68,0.20)" : "rgba(19,35,58,0.10)"}`,
                padding: "10px 13px", cursor: "pointer" }}
              onClick={() => setExpanded(isOpen ? null : i)}>

              {/* Row 1: name/badges + right stats */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap", flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 800, fontSize: 13, color: NAVY_COLOR }}>{p.playerName}</span>
                  <span style={{ fontSize: 10, color: MUTED, background: "rgba(19,35,58,0.07)", borderRadius: 10, padding: "1px 6px" }}>{p.position}</span>
                  <span style={{ fontSize: 10, color: MUTED }}>{p.team}</span>
                  <span style={{ fontSize: 11, fontWeight: 800, color: trendColor(trend),
                    background: `${trendColor(trend)}12`, borderRadius: 10, padding: "1px 7px" }}>
                    {trendArrow(trend)} {p.snapPcts[0]}%
                  </span>
                  <span style={{ fontSize: 10, fontWeight: 700, color: deltaColor(delta) }}>
                    ({fmtDelta(delta)}{delta != null && window !== "1G" ? " MA" : ""} · {range})
                  </span>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0, marginLeft: 8 }}>
                  <div style={{ fontSize: 10, color: MUTED }}>
                    {p.targetShare != null ? <>Tgt <b style={{ color: NAVY_COLOR }}>{p.targetShare}%</b> · </> : null}{p.ownershipTier} own.
                  </div>
                  <div style={{ fontSize: 10, color: MUTED }}>
                    {p.weeklyProjectedPts != null ? <><b style={{ color: GOLD_COLOR }}>{p.weeklyProjectedPts}</b> pts proj. </> : null}{isOpen ? "▲" : "▼"}
                  </div>
                </div>
              </div>

              {/* Row 2: sparkline full width */}
              <div style={{ marginBottom: 8 }}>
                <SnapSparkline vals={p.snapPcts} wks={p.weekLabels} />
              </div>

              {/* Row 3: MA tiles in one horizontal row */}
              <div style={{ display: "flex", gap: 5, marginBottom: 6 }}>
                {([
                  { label: "1G",  val: p.snapPcts[0], delta: p.delta1 },
                  { label: "3G",  val: p.avg3,        delta: p.delta3 },
                  { label: "5G",  val: p.avg5,        delta: p.delta5 },
                  { label: "10G", val: p.avg10,       delta: p.delta10 },
                ]).map(m => (
                  <div key={m.label} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center",
                    background: window === m.label ? `${GOLD_COLOR}18` : "rgba(19,35,58,0.04)",
                    border: window === m.label ? `1px solid ${GOLD_COLOR}55` : "1px solid rgba(19,35,58,0.08)",
                    borderRadius: 8, padding: "4px 2px" }}>
                    <span style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>{m.label}</span>
                    <span style={{ fontSize: 12, fontWeight: 800, color: NAVY_COLOR }}>{m.val}%</span>
                    <span style={{ fontSize: 9, fontWeight: 700, color: deltaColor(m.delta) }}>
                      {fmtDelta(m.delta)}
                    </span>
                  </div>
                ))}
                {/* Touches + Routes tile */}
                {(p.touches !== null || p.routes !== null) && (
                  <div style={{ flex: 1.2, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center",
                    background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.08)",
                    borderRadius: 8, padding: "4px 2px", gap: 1 }}>
                    {p.touches !== null && <span style={{ fontSize: 9, color: MUTED }}>Touch/g <b style={{ color: NAVY_COLOR }}>{p.touches}</b></span>}
                    {p.routes !== null  && <span style={{ fontSize: 9, color: MUTED }}>Routes <b style={{ color: NAVY_COLOR }}>{p.routes}%</b></span>}
                  </div>
                )}
              </div>

              {/* Row 4: note */}
              <p style={{ fontSize: 11, color: MUTED, lineHeight: 1.35, margin: 0 }}>{p.note}</p>

              {/* Expanded: week-by-week breakdown */}
              {isOpen && (
                <div style={{ marginTop: 10, borderTop: "1px solid rgba(19,35,58,0.08)", paddingTop: 8 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: MUTED, marginBottom: 5 }}>Week-by-Week Snap %</div>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {p.snapPcts.map((v, idx) => {
                      const prev = p.snapPcts[idx + 1];
                      const wkDelta = prev !== undefined ? v - prev : null;
                      const col = wkDelta === null ? MUTED : wkDelta > 0 ? "#16a34a" : wkDelta < 0 ? "#ef4444" : MUTED;
                      return (
                        <div key={idx} style={{ display: "flex", flexDirection: "column", alignItems: "center",
                          background: idx === 0 ? `${GOLD_COLOR}18` : "rgba(19,35,58,0.04)",
                          border: idx === 0 ? `1px solid ${GOLD_COLOR}55` : "1px solid rgba(19,35,58,0.08)",
                          borderRadius: 8, padding: "4px 8px", minWidth: 42 }}>
                          <span style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>{p.weekLabels[idx]}</span>
                          <span style={{ fontSize: 13, fontWeight: 800, color: idx === 0 ? NAVY_COLOR : MUTED }}>{v}%</span>
                          {wkDelta !== null && (
                            <span style={{ fontSize: 9, fontWeight: 700, color: col }}>
                              {wkDelta >= 0 ? "+" : ""}{wkDelta}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", gap: 12, marginTop: 8, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 10, color: MUTED }}>3G MA: <b style={{ color: NAVY_COLOR }}>{p.avg3}%</b> <span style={{ color: deltaColor(p.delta3) }}>({fmtDelta(p.delta3)} vs prior 3)</span></span>
                    <span style={{ fontSize: 10, color: MUTED }}>5G MA: <b style={{ color: NAVY_COLOR }}>{p.avg5}%</b> <span style={{ color: deltaColor(p.delta5) }}>({fmtDelta(p.delta5)} vs prior 5)</span></span>
                    <span style={{ fontSize: 10, color: MUTED }}>10G base: <b style={{ color: NAVY_COLOR }}>{p.avg10}%</b> <span style={{ color: deltaColor(p.delta10) }}>({fmtDelta(p.delta10)} full span)</span></span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function HandcuffPanel({ data }: { data: HandcuffPair[] }) {
  const priorityColor = (p: string) => p === "Must Own" ? "#ef4444" : p === "High Value" ? GOLD_COLOR : MUTED;
  const riskBar = (r: number) => {
    const pct = (r / 10) * 100;
    const col = r >= 7 ? "#ef4444" : r >= 5 ? GOLD_COLOR : "#22c55e";
    return (
      <div style={{ width: 60, height: 6, borderRadius: 3, background: "rgba(19,35,58,0.10)", overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: col, borderRadius: 3 }} />
      </div>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <AnalysisInfo
        title="How handcuff priority is determined"
        items={[
          { label: "Must Own", desc: "Starter has injury risk ≥7/10 AND the handcuff is owned in <30% of leagues. Highest upside if the starter misses time." },
          { label: "High Value", desc: "Starter risk 5–6/10 OR handcuff is already in a timeshare. Worth rostering if you have a bench spot." },
          { label: "Monitor", desc: "Starter is healthy, risk <5. Keep on your watchlist but not worth a roster spot yet." },
          { label: "Injury Risk", desc: "0–10 composite based on age, position, injury history, workload (carries/game), and recent practice reports." },
          { label: "Ownership %", desc: "Both starter and handcuff ownership shown. Low handcuff % = easy waiver add before the rest of your league reacts." },
        ]}
      />
      {data.map((h, i) => (
        <div key={i} style={{ background: "#fff", borderRadius: 12, border: `1px solid ${h.handcuffPriority === "Must Own" ? "rgba(239,68,68,0.25)" : "rgba(19,35,58,0.10)"}`, padding: "12px 14px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
                  background: `${priorityColor(h.handcuffPriority)}15`, color: priorityColor(h.handcuffPriority),
                  border: `1px solid ${priorityColor(h.handcuffPriority)}35` }}>
                  {h.handcuffPriority}
                </span>
                <span style={{ fontSize: 10, color: MUTED }}>{h.team}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: MUTED }}>{h.starter}</span>
                <span style={{ fontSize: 11, color: MUTED }}>→</span>
                <span style={{ fontSize: 14, fontWeight: 900, color: NAVY }}>{h.handcuff}</span>
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 10, color: MUTED, marginBottom: 4 }}>Injury Risk</div>
              {riskBar(h.injuryRisk)}
              <div style={{ fontSize: 10, color: MUTED, marginTop: 3 }}>{h.injuryRisk}/10</div>
            </div>
          </div>
          <p style={{ fontSize: 12, color: MUTED, lineHeight: 1.4, marginBottom: 8 }}>{h.reason}</p>
          <div style={{ display: "flex", gap: 12 }}>
            <span style={{ fontSize: 11, color: MUTED }}>Handcuff owned: <b style={{ color: NAVY }}>{h.handcuffOwnershipPct >= 0 ? `${h.handcuffOwnershipPct}%` : "Check league"}</b></span>
            <span style={{ fontSize: 11, color: MUTED }}>Starter owned: <b style={{ color: NAVY }}>{h.starterOwnershipPct >= 0 ? `${h.starterOwnershipPct}%` : "Check league"}</b></span>
          </div>
        </div>
      ))}
    </div>
  );
}

function MatchupHeatmapPanel({ data }: { data: MatchupRow[] }) {
  const [posFilter, setPosFilter] = useState<"QB" | "RB" | "WR" | "TE">("WR");
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const [heatmapWeek, setHeatmapWeek] = useState<number | null>(null);
  const positions: Array<"QB" | "RB" | "WR" | "TE"> = ["QB", "RB", "WR", "TE"];
  const heatmapWeeks: number[] = Array.from(
    new Set(data.flatMap((row: any) => (row.upcomingOpponents ?? []).map((u: any) => u.week)))
  ).sort((a, b) => a - b);
  const activeHeatmapWeek = heatmapWeek ?? heatmapWeeks[0] ?? null;

  const gradeColor = (g: string) => {
    if (g === "A") return { bg: "rgba(34,197,94,0.13)",  text: "#15803d",  border: "rgba(34,197,94,0.28)",  pill: "rgba(34,197,94,0.18)"  };
    if (g === "B") return { bg: "rgba(212,168,67,0.13)", text: "#92680a",  border: "rgba(212,168,67,0.28)", pill: "rgba(212,168,67,0.18)" };
    if (g === "C") return { bg: "rgba(251,146,60,0.13)", text: "#c2410c",  border: "rgba(251,146,60,0.28)", pill: "rgba(251,146,60,0.18)" };
    return            { bg: "rgba(239,68,68,0.10)",  text: "#dc2626",  border: "rgba(239,68,68,0.22)",  pill: "rgba(239,68,68,0.15)"  };
  };
  const gradeLabel = (g: string) => g === "A" ? "Elite matchup" : g === "B" ? "Good matchup" : g === "C" ? "Average matchup" : "Tough matchup";
  const trendColor = (t: string) => t.includes("Improving") ? "#15803d" : t.includes("Declining") ? "#dc2626" : MUTED;

  // Sort easiest matchup first (highest rank number = weakest defense)
  const sorted = [...data].sort((a, b) => (b as any)[posFilter] - (a as any)[posFilter]);

  return (
    <div>
      {/* Position filter */}
      <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        {positions.map(p => (
          <button key={p} onClick={() => { setPosFilter(p); setOpenTeam(null); }}
            style={{ padding: "5px 14px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer",
              background: posFilter === p ? NAVY_COLOR : "rgba(19,35,58,0.07)",
              color: posFilter === p ? BG_COLOR : MUTED }}>
            {p}
          </button>
        ))}
      </div>

      <AnalysisInfo
        title="How matchup grades are calculated"
        items={[
          { label: "Grade A", desc: "Defense ranks 25–32 vs this position. Opponents consistently exceed season averages. Start with confidence." },
          { label: "Grade B", desc: "Defense ranks 17–24. Favorable — good for flex decisions and borderline starters." },
          { label: "Grade C", desc: "Defense ranks 9–16. Average — lean on player talent, not matchup." },
          { label: "Grade D", desc: "Defense ranks 1–8. Tough draw — consider sitting unless elite talent or no alternative." },
          { label: "Rank #", desc: "1–32 where 32 = easiest for the offense (weakest defense). Higher = better for fantasy." },
          { label: "Data source", desc: "This season's real box scores (Sleeper): PPR points, yards and TDs each defense has allowed per game to each position, ranked 1–32. Key defenders = that defense's leaders in sacks, tackles, or passes defended this season." },
        ]}
      />

      <p style={{ fontSize: 11, color: MUTED, marginBottom: 10 }}>
        Tap a team to see the full breakdown — key defenders, allowed stats, and why the grade was assigned.
      </p>

      <WeekDropdown weeks={heatmapWeeks} selected={activeHeatmapWeek ?? heatmapWeeks[0]} onChange={setHeatmapWeek} currentWeek={heatmapWeeks[0]} />

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {sorted.map((row) => {
          const grade = (row as any)[`grade${posFilter}`] as string;
          const rank  = (row as any)[posFilter] as number;
          const det   = row.detail?.[posFilter] as MatchupDetail | undefined;
          const c     = gradeColor(grade);
          const isOpen = openTeam === row.team;

          // All-position mini grades for the drawer header
          const allPos: Array<"QB" | "RB" | "WR" | "TE"> = ["QB", "RB", "WR", "TE"];

          return (
            <div key={row.team}
              style={{ borderRadius: 12, border: `1px solid ${isOpen ? c.border : "rgba(19,35,58,0.10)"}`,
                background: isOpen ? c.bg : "#fff", overflow: "hidden" }}>

              {/* Collapsed row — always visible */}
              <div
                onClick={() => setOpenTeam(isOpen ? null : row.team)}
                style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 13px", cursor: "pointer" }}>

                {/* Rank badge */}
                <div style={{ width: 32, height: 32, borderRadius: 8, background: c.pill, display: "flex",
                  alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  <span style={{ fontSize: 12, fontWeight: 900, color: c.text }}>#{rank}</span>
                </div>

                {/* Team + label */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontWeight: 800, fontSize: 14, color: NAVY_COLOR }}>{row.team}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 7px", borderRadius: 10,
                      background: c.pill, color: c.text }}>{grade} — {gradeLabel(grade)}</span>
                    {det && <span style={{ fontSize: 10, color: trendColor(det.trend) }}>{det.trend}</span>}
                  </div>
                  {det && (
                    <div style={{ fontSize: 10, color: MUTED, marginTop: 2 }}>
                      {det.allowedYpg} YPG · {det.allowedTdPg} TD/g allowed vs {posFilter}
                    </div>
                  )}
                </div>

                {/* All-pos mini badges */}
                <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
                  {allPos.map(pos => {
                    const g2 = (row as any)[`grade${pos}`] as string;
                    const c2 = gradeColor(g2);
                    return (
                      <div key={pos} style={{ display: "flex", flexDirection: "column", alignItems: "center",
                        background: pos === posFilter ? c2.pill : "rgba(19,35,58,0.05)",
                        borderRadius: 6, padding: "2px 5px", minWidth: 26 }}>
                        <span style={{ fontSize: 8, color: MUTED, fontWeight: 700 }}>{pos}</span>
                        <span style={{ fontSize: 11, fontWeight: 900,
                          color: pos === posFilter ? c2.text : MUTED }}>{g2}</span>
                      </div>
                    );
                  })}
                </div>

                <span style={{ fontSize: 11, color: MUTED, flexShrink: 0 }}>{isOpen ? "▲" : "▼"}</span>
              </div>

              {/* Expanded drawer */}
              {isOpen && det && (
                <div style={{ borderTop: `1px solid ${c.border}`, padding: "12px 13px", background: "#fff" }}>

                  {/* Why the grade */}
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: MUTED, textTransform: "uppercase",
                      letterSpacing: "0.06em", marginBottom: 4 }}>Why this grade</div>
                    <p style={{ fontSize: 12, color: NAVY_COLOR, lineHeight: 1.45, margin: 0 }}>{det.why}</p>
                  </div>

                  {/* Stat tiles */}
                  <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
                    <div style={{ flex: 1, background: c.bg, border: `1px solid ${c.border}`, borderRadius: 8,
                      padding: "6px 8px", textAlign: "center" }}>
                      <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>YPG Allowed</div>
                      <div style={{ fontSize: 18, fontWeight: 900, color: c.text }}>{det.allowedYpg}</div>
                      <div style={{ fontSize: 9, color: MUTED }}>vs {posFilter}</div>
                    </div>
                    <div style={{ flex: 1, background: c.bg, border: `1px solid ${c.border}`, borderRadius: 8,
                      padding: "6px 8px", textAlign: "center" }}>
                      <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>TD/Game</div>
                      <div style={{ fontSize: 18, fontWeight: 900, color: c.text }}>{det.allowedTdPg}</div>
                      <div style={{ fontSize: 9, color: MUTED }}>vs {posFilter}</div>
                    </div>
                    <div style={{ flex: 1, background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.08)",
                      borderRadius: 8, padding: "6px 8px", textAlign: "center" }}>
                      <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>Rank</div>
                      <div style={{ fontSize: 18, fontWeight: 900, color: NAVY_COLOR }}>#{rank}</div>
                      <div style={{ fontSize: 9, color: MUTED }}>of 32</div>
                    </div>
                    <div style={{ flex: 1.2, background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.08)",
                      borderRadius: 8, padding: "6px 8px", textAlign: "center" }}>
                      <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>Trend</div>
                      <div style={{ fontSize: 11, fontWeight: 800, color: trendColor(det.trend), marginTop: 4 }}>{det.trend}</div>
                    </div>
                  </div>

                  {/* Key defenders */}
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: MUTED, textTransform: "uppercase",
                      letterSpacing: "0.06em", marginBottom: 5 }}>Key Defenders to Watch</div>
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                      {det.keyPlayers.map((kp, ki) => (
                        <span key={ki} style={{ fontSize: 11, fontWeight: 600, padding: "3px 9px", borderRadius: 20,
                          background: "rgba(19,35,58,0.07)", color: NAVY_COLOR, border: "1px solid rgba(19,35,58,0.12)" }}>
                          {kp}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* All-position grades for this team */}
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: MUTED, textTransform: "uppercase",
                      letterSpacing: "0.06em", marginBottom: 5 }}>All Position Grades</div>
                    <div style={{ display: "flex", gap: 6 }}>
                      {allPos.map(pos => {
                        const g2  = (row as any)[`grade${pos}`] as string;
                        const r2  = (row as any)[pos] as number;
                        const d2  = row.detail?.[pos] as MatchupDetail | undefined;
                        const c2  = gradeColor(g2);
                        const active = pos === posFilter;
                        return (
                          <div key={pos} style={{ flex: 1, border: `1px solid ${active ? c2.border : "rgba(19,35,58,0.10)"}`,
                            background: active ? c2.bg : "rgba(19,35,58,0.03)", borderRadius: 8, padding: "6px 4px", textAlign: "center" }}>
                            <div style={{ fontSize: 9, fontWeight: 700, color: MUTED }}>{pos}</div>
                            <div style={{ fontSize: 16, fontWeight: 900, color: c2.text }}>{g2}</div>
                            <div style={{ fontSize: 9, color: MUTED }}>#{r2}</div>
                            {d2 && <div style={{ fontSize: 9, color: MUTED, marginTop: 1 }}>{d2.allowedYpg} YPG</div>}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Selected-week outlook — who this team's offense faces in the chosen week */}
                  {(() => {
                    const u = ((row as any).upcomingOpponents ?? []).find((x: any) => x.week === activeHeatmapWeek);
                    if (!u) return null;
                    const ug = (u[`grade${posFilter}`] as string) ?? "C";
                    const uc = gradeColor(ug);
                    return (
                      <div style={{ marginTop: 10 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, color: MUTED, textTransform: "uppercase",
                          letterSpacing: "0.06em", marginBottom: 5 }}>Week {u.week} Matchup — {row.team} Offense</div>
                        <div style={{ border: `1px solid ${uc.border}`, background: uc.bg, borderRadius: 8,
                          padding: "5px 9px", textAlign: "center", minWidth: 64, display: "inline-block" }}>
                          <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>Wk {u.week}</div>
                          <div style={{ fontSize: 11, fontWeight: 800, color: NAVY_COLOR }}>{u.isHome ? "vs" : "@"} {u.opponent}</div>
                          <div style={{ fontSize: 14, fontWeight: 900, color: uc.text }}>{ug}</div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── BettingEdgePanel ────────────────────────────────────────────────────────
function BettingEdgePanel({
  lineMovement, injuryImpact, weather, firstHalf
}: { lineMovement: any; injuryImpact: any; weather: any; firstHalf: any }) {
  const [section, setSection] = useState<"lines" | "injury" | "weather" | "firsthalf">("lines");
  const { data: fadeData } = useFadePublicData("all");
  const verifiedStrategies = fadeData?.verifiedStrategies?.strategies;
  const toVerifiedInput = (g: any): VerifiedMatchInput | null => {
    const src = g?.mlAwayTickets != null || g?.overTicketsPct != null
      ? g
      : (lineMovement?.games ?? []).find((x: any) => x.away === g?.away && x.home === g?.home);
    if (!src) return null;
    return {
      sport: "nfl",
      awayTeam: src.awayName || src.away || "",
      homeTeam: src.homeName || src.home || "",
      spreadCurrent: src.currentSpread,
      mlAwayOdds: src.mlAway,
      mlHomeOdds: src.mlHome,
      mlAwayTix: src.mlAwayTickets,
      mlHomeTix: src.mlHomeTickets,
      mlAwayMoney: src.mlAwayMoney,
      mlHomeMoney: src.mlHomeMoney,
      overTix: src.overTicketsPct,
      underTix: src.underTicketsPct ?? (src.overTicketsPct != null ? 100 - src.overTicketsPct : null),
      overMoney: src.overMoneyPct,
      underMoney: src.underMoneyPct ?? (src.overMoneyPct != null ? 100 - src.overMoneyPct : null),
    };
  };
  const sections = [
    { key: "lines",     label: "📉 Line Movement" },
    { key: "injury",    label: "🏥 Injury Impact" },
    { key: "weather",   label: "🌬️ Weather" },
    { key: "firsthalf", label: "1H Model" },
  ] as const;

  return (
    <div>
      {/* Section tabs */}
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
        {sections.map(s => (
          <button key={s.key} onClick={() => setSection(s.key)}
            style={{ padding: "5px 12px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer",
              background: section === s.key ? NAVY : "rgba(19,35,58,0.07)",
              color: section === s.key ? BG_COLOR : MUTED }}>
            {s.label}
          </button>
        ))}
      </div>

      {/* LINE MOVEMENT */}
      {section === "lines" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How line movement is analyzed"
            items={[
              { label: "Spread Move", desc: "Opening line vs. current consensus line, shown as the home team's spread. A line moving against the public side signals sharp (professional) money." },
              { label: "Sharp Action", desc: "⚡ SHARP ACTION fires when ≥60% of bets are on one side but the line moves at least half a point the other way (reverse line movement)." },
              { label: "Strategy Alert", desc: "Badge fires when an NFL game matches one of our archive strategies (Sharp ML Handle Gap ≥+15%, NFL Public Moderate Fav ≥80%, Contrarian Sharp Total, or Fade ≥80% Public Under). Their records were selected in-sample on archive closing lines that may include post-start numbers, so each shows as Tracking – not verified until it passes on lines frozen before start." },
              { label: "Public Bets / Money", desc: "Bets = share of tickets; Money = share of dollars. When the money majority is on the side with fewer tickets, bigger bettors are on that side." },
              { label: "Total Move", desc: "Change in the game total from open to current. Big total drops often signal weather or key offensive injuries." },
              { label: "Data source", desc: "Action Network — consensus line across sportsbooks, opening line, and public bets/money %. Refreshes every few minutes; no API key needed." },
            ]}
          />
          {!lineMovement?.games?.length && (
            <p style={{ color: MUTED, fontSize: 13 }}>No line movement data — check back closer to game week.</p>
          )}
          {lineMovement?.games?.length > 0 && lineMovement?.fetchedAt && (
            <p style={{ color: MUTED, fontSize: 10, margin: 0 }}>
              Live from Action Network · updated {new Date(lineMovement.fetchedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            </p>
          )}
          {(lineMovement?.games ?? []).map((g: any, i: number) => {
            const lineMove = g.currentSpread - g.openSpread;
            const isSharp = g.reverseLineMovement;
            const totalMove = g.currentTotal - g.openTotal;
            return (
              <div key={i} style={{ background: "#fff", borderRadius: 12, border: `1px solid ${isSharp ? "rgba(212,168,67,0.4)" : "rgba(19,35,58,0.10)"}`, padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 14, color: NAVY, marginBottom: 2 }}>
                      {g.away} @ {g.home}
                    </div>
                    <div style={{ fontSize: 11, color: MUTED }}>{g.gameTime}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {(() => {
                      const vIn = toVerifiedInput(g);
                      return vIn ? <VerifiedStrategyBadge input={vIn} strategies={verifiedStrategies} testId="endzone-verified-tag" /> : null;
                    })()}
                    {isSharp && (
                      <span style={{ fontSize: 10, fontWeight: 800, padding: "3px 8px", borderRadius: 10,
                        background: "rgba(212,168,67,0.15)", color: "#92680a", border: "1px solid rgba(212,168,67,0.35)" }}>
                        ⚡ SHARP ACTION
                      </span>
                    )}
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px 10px" }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700, marginBottom: 2 }}>SPREAD MOVE</div>
                    <div style={{ fontSize: 15, fontWeight: 900, color: lineMove !== 0 ? (lineMove > 0 ? "#16a34a" : "#ef4444") : MUTED }}>
                      {lineMove > 0 ? `+${lineMove.toFixed(1)}` : lineMove.toFixed(1)}
                    </div>
                    <div style={{ fontSize: 10, color: MUTED }}>{g.spreadTeam ?? g.home} {g.openSpread > 0 ? "+" : ""}{g.openSpread} → {g.currentSpread > 0 ? "+" : ""}{g.currentSpread}</div>
                  </div>
                  <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px 10px" }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700, marginBottom: 2 }}>PUBLIC BETS</div>
                    <div style={{ fontSize: 15, fontWeight: 900, color: NAVY }}>{g.publicBetPct != null ? `${g.publicBetPct}%` : "—"}</div>
                    <div style={{ fontSize: 10, color: MUTED }}>
                      {g.publicFavor ? `on ${g.publicFavor}` : "splits not posted"}
                      {g.publicMoneyPct != null ? ` · ${g.publicMoneyPct}% $` : ""}
                    </div>
                  </div>
                  <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px 10px" }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700, marginBottom: 2 }}>TOTAL MOVE</div>
                    <div style={{ fontSize: 15, fontWeight: 900, color: totalMove !== 0 ? (totalMove > 0 ? "#16a34a" : "#ef4444") : MUTED }}>
                      {g.openTotal} → {g.currentTotal}
                    </div>
                    <div style={{ fontSize: 10, color: MUTED }}>{g.overUnderTrend}</div>
                  </div>
                </div>
                {g.sharpNote && (
                  <div style={{ marginTop: 8, fontSize: 11, color: "#92680a", background: "rgba(212,168,67,0.08)", borderRadius: 6, padding: "5px 8px" }}>
                    💡 {g.sharpNote}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* INJURY IMPACT */}
      {section === "injury" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How injury impact is graded"
            items={[
              { label: "Betting Impact", desc: "High = expected 3+ point line adjustment. Medium = 1–2 points. Low = minor depth change with minimal line effect." },
              { label: "Line Impact", desc: "Estimated direction and magnitude of how this injury moves the spread or total (e.g. 'Total −2.5' or 'Spread +1.5 away')." },
              { label: "Status", desc: "Out = confirmed miss. Doubtful = <25% chance to play. Questionable = 50/50. Limited = likely plays but reduced role." },
              { label: "Recommendation", desc: "Auto-generated based on position, role, and the adjusted Vegas line — e.g. 'Fade team total' or 'Target backup RB props'." },
              { label: "Data source", desc: "ESPN injury report feed, updated multiple times daily. Stale if last refresh >4 hrs before game time." },
            ]}
          />
          {!injuryImpact?.players?.length && (
            <p style={{ color: MUTED, fontSize: 13 }}>No key injury impacts detected this week.</p>
          )}
          {(injuryImpact?.players ?? []).map((p: any, i: number) => {
            const impactColor = p.bettingImpact === "High" ? "#ef4444" : p.bettingImpact === "Medium" ? GOLD_COLOR : MUTED;
            return (
              <div key={i} style={{ background: "#fff", borderRadius: 12, border: `1px solid rgba(239,68,68,0.15)`, padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <div>
                    <span style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{p.playerName}</span>
                    <span style={{ fontSize: 10, marginLeft: 8, padding: "1px 6px", borderRadius: 10,
                      background: "rgba(19,35,58,0.07)", color: MUTED }}>{p.position} · {p.team}</span>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 10,
                    background: `${impactColor}18`, color: impactColor, border: `1px solid ${impactColor}40` }}>
                    {p.status}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: MUTED, marginBottom: 6 }}>{p.injuryNote}</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "6px 10px", flex: 1 }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>LINE IMPACT</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: NAVY, marginTop: 1 }}>{p.lineImpact}</div>
                  </div>
                  <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "6px 10px", flex: 1 }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>BETTING IMPACT</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: impactColor, marginTop: 1 }}>{p.bettingImpact}</div>
                  </div>
                  <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "6px 10px", flex: 2 }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>RECOMMENDATION</div>
                    <div style={{ fontSize: 11, color: NAVY, marginTop: 1 }}>{p.recommendation}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* WEATHER */}
      {section === "weather" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How weather impact is assessed"
            items={[
              { label: "Wind", desc: "≥15 mph = passing game concern, total depressed. ≥20 mph = significant — fade kickers, WRs, and passing totals. Under becomes the lean." },
              { label: "Temperature", desc: "≤32°F adds ball-handling difficulty. Sub-zero wind chill with snow historically reduces scoring by 3–7 points vs. the opener." },
              { label: "Precipitation", desc: "≥30% chance triggers a caution flag. Rain/snow above 50% chance = lean Under on game total and fade WR volume props." },
              { label: "DOME", desc: "Dome games are excluded from weather concerns. All indoor teams are marked automatically." },
              { label: "Data source", desc: "Open-Meteo hourly forecast for each outdoor game's kickoff hour, using this week's schedule from ESPN. Indoor games are listed as Dome." },
            ]}
          />
          {!weather?.games?.length && (
            <p style={{ color: MUTED, fontSize: 13 }}>No outdoor games with weather concerns this week.</p>
          )}
          {(weather?.games ?? []).map((g: any, i: number) => {
            const hasConcern = g.windSpeed >= 15 || g.tempF <= 32 || g.precipitation > 30;
            return (
              <div key={i} style={{ background: "#fff", borderRadius: 12,
                border: `1px solid ${hasConcern ? "rgba(239,68,68,0.25)" : "rgba(19,35,58,0.10)"}`,
                padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{g.away} @ {g.home}</div>
                    <div style={{ fontSize: 11, color: MUTED }}>{g.stadium} · {g.gameTime}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {(() => {
                      const vIn = toVerifiedInput(g);
                      return vIn ? <VerifiedStrategyBadge input={vIn} strategies={verifiedStrategies} testId="endzone-verified-tag" /> : null;
                    })()}
                    {hasConcern && (
                      <span style={{ fontSize: 10, fontWeight: 800, padding: "3px 8px", borderRadius: 10,
                        background: "rgba(239,68,68,0.10)", color: "#ef4444", border: "1px solid rgba(239,68,68,0.25)" }}>
                        ⚠️ WEATHER ALERT
                      </span>
                    )}
                    {g.isDome && (
                      <span style={{ fontSize: 10, fontWeight: 700, padding: "3px 8px", borderRadius: 10,
                        background: "rgba(19,35,58,0.07)", color: MUTED }}>DOME</span>
                    )}
                  </div>
                </div>
                {!g.isDome && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginBottom: 8 }}>
                    {[
                      { label: "TEMP", value: `${g.tempF}°F`, concern: g.tempF <= 32 },
                      { label: "WIND", value: `${g.windSpeed} mph`, concern: g.windSpeed >= 15 },
                      { label: "PRECIP", value: `${g.precipitation}%`, concern: g.precipitation > 30 },
                      { label: "CONDITION", value: g.condition, concern: false },
                    ].map((w, j) => (
                      <div key={j} style={{ background: w.concern ? "rgba(239,68,68,0.08)" : "rgba(19,35,58,0.04)",
                        borderRadius: 8, padding: "6px 8px", textAlign: "center" }}>
                        <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>{w.label}</div>
                        <div style={{ fontSize: 12, fontWeight: 800, color: w.concern ? "#ef4444" : NAVY, marginTop: 2 }}>{w.value}</div>
                      </div>
                    ))}
                  </div>
                )}
                {g.bettingNote && (
                  <div style={{ fontSize: 11, color: "#92680a", background: "rgba(212,168,67,0.08)", borderRadius: 6, padding: "5px 8px" }}>
                    💡 {g.bettingNote}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* FIRST HALF MODEL */}
      {section === "firsthalf" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How the first-half model works"
            items={[
              { label: "H1 Total Proj", desc: "The current full-game line split into each team's implied points, times that team's real first-half share of scoring this season (and the opponent's first-half share allowed), blended toward the league rate." },
              { label: "H1 Spread Proj", desc: "Projected first-half margin from the same team-level first-half splits, shown as the home team's spread." },
              { label: "Edge", desc: "Over = our model projects more first-half scoring than the market line. Under = model projects less. Neutral = within 0.5 of the market." },
              { label: "Why H1?", desc: "First-half totals attract less sharp action than full-game lines, creating more exploitable edges. Trailing teams also adjust their script in H2." },
              { label: "Inputs", desc: "Current consensus full-game and first-half lines (Action Network) and every completed game's quarter-by-quarter scores this season (ESPN)." },
            ]}
          />
          <p style={{ fontSize: 11, color: MUTED, marginBottom: 6 }}>
            First-half totals have less sharp action. Teams trailing at half run more pass plays in H2 — use this to inform H1 totals and team script.
          </p>
          {!firstHalf?.games?.length && (
            <p style={{ color: MUTED, fontSize: 13 }}>No first-half projections available — check back during the week.</p>
          )}
          {(firstHalf?.games ?? []).map((g: any, i: number) => (
            <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
                <div style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{g.away} @ {g.home}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {(() => {
                    const vIn = toVerifiedInput(g);
                    return vIn ? <VerifiedStrategyBadge input={vIn} strategies={verifiedStrategies} testId="endzone-verified-tag" /> : null;
                  })()}
                  {g.gameTime && <div style={{ fontSize: 10, color: MUTED }}>{g.gameTime}</div>}
                </div>
              </div>
              {g.awayH1Share != null && (
                <div style={{ fontSize: 10, color: MUTED, marginBottom: 6 }}>
                  1H share of scoring: {g.away} {g.awayH1Share}% · {g.home} {g.homeH1Share}%
                </div>
              )}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px 10px" }}>
                  <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>H1 TOTAL PROJ</div>
                  <div style={{ fontSize: 16, fontWeight: 900, color: NAVY }}>{g.h1TotalProj}</div>
                  <div style={{ fontSize: 10, color: MUTED }}>Mkt: {g.h1TotalLine}{g.h1TotalOpen != null && g.h1TotalOpen !== g.h1TotalLine ? ` (open ${g.h1TotalOpen})` : ""}</div>
                </div>
                <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px 10px" }}>
                  <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>H1 SPREAD PROJ</div>
                  <div style={{ fontSize: 16, fontWeight: 900, color: NAVY }}>{g.h1SpreadProj > 0 ? "+" : ""}{g.h1SpreadProj}</div>
                  <div style={{ fontSize: 10, color: MUTED }}>Mkt: {g.h1SpreadLine > 0 ? "+" : ""}{g.h1SpreadLine}</div>
                </div>
                <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px 10px" }}>
                  <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>EDGE</div>
                  <div style={{ fontSize: 13, fontWeight: 900,
                    color: g.edge === "Over" ? "#16a34a" : g.edge === "Under" ? "#ef4444" : MUTED }}>{g.edge}</div>
                  <div style={{ fontSize: 10, color: MUTED }}>{g.edgeNote}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── FantasyToolsPanel ────────────────────────────────────────────────────────
function FantasyToolsPanel({
  gameScript, redZone, dvpSplits, playoffGrader, adpValue, byeWeeks, streamingDST,
  ssPlayer1, setSsPlayer1, ssPlayer2, setSsPlayer2, ssResult, setSsResult, ssLoading, setSsLoading,
}: any) {
  const [section, setSection] = useState<"gamescript" | "redzone" | "dvp" | "startsit" | "playoff" | "adp" | "bye" | "dst">("gamescript");
  const [rzPositionFilter, setRzPositionFilter] = useState<"ALL" | "QB" | "RB" | "WR" | "TE">("ALL");
  const [dstWeek, setDstWeek] = useState<number | null>(null);
  const [gameScriptWeek, setGameScriptWeek] = useState<number | null>(null);
  const [startSitWeek, setStartSitWeek] = useState<number | null>(null);
  const sections = [
    { key: "gamescript", label: "🎯 Game Script" },
    { key: "redzone",    label: "🔴 Red Zone" },
    { key: "dvp",        label: "📊 DvP Splits" },
    { key: "startsit",   label: "✅ Start/Sit" },
    { key: "playoff",    label: "🏆 Playoff Schedule" },
    { key: "adp",        label: "💎 ADP Value" },
    { key: "bye",        label: "📅 Bye Weeks" },
    { key: "dst",        label: "🛡️ Stream DST" },
  ] as const;

  const handleStartSit = async () => {
    if (!ssPlayer1 || !ssPlayer2) return;
    setSsLoading(true);
    try {
      const r = await fetch(`/api/nfl/start-sit?p1=${encodeURIComponent(ssPlayer1)}&p2=${encodeURIComponent(ssPlayer2)}`);
      setSsResult(await r.json());
    } catch { setSsResult({ error: "Failed to load" }); }
    setSsLoading(false);
  };

  const gradeColor = (g: string) => {
    if (g === "A+" || g === "A") return "#16a34a";
    if (g === "B") return GOLD_COLOR;
    if (g === "C") return "#f97316";
    return "#ef4444";
  };

  return (
    <div>
      {/* Section tabs — scrollable row */}
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
        {sections.map(s => (
          <button key={s.key} onClick={() => setSection(s.key)}
            style={{ padding: "5px 11px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer",
              background: section === s.key ? NAVY : "rgba(19,35,58,0.07)",
              color: section === s.key ? BG_COLOR : MUTED }}>
            {s.label}
          </button>
        ))}
      </div>

      {/* GAME SCRIPT */}
      {section === "gamescript" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How game script is projected"
            items={[
              { label: "Pass Rate %", desc: "Projected offensive pass rate based on spread size. A team favored by 7+ runs ~55% pass; a 7+ underdog runs ~62% pass in negative game scripts." },
              { label: "Script", desc: "Positive = team expected to lead, run-heavy second half. Negative = team expected to trail, pass-heavy to catch up. Neutral = competitive game." },
              { label: "Target players", desc: "WRs and TEs benefit most from negative scripts (more attempts). Highlighted in green — prioritize these in DFS/fantasy." },
              { label: "Fade players", desc: "RBs on teams with negative scripts lose opportunity in pass-heavy situations. Highlighted in red — downgrade or bench." },
              { label: "Snap Note", desc: "Per-team context line explaining projected pass rate and which role players benefit most from the game script." },
              { label: "Inputs", desc: "Vegas spread + game total (Action Network consensus), active roster from Sleeper, injury status from ESPN injury feed (Out/Doubtful filtered), and snap trend context to rank role importance." },
            ]}
          />
          {(() => {
            const gsCurrentWeek: number = gameScript?.currentWeek ?? 1;
            const gsForecastWeeks: number[] = (gameScript?.forecast ?? []).map((f: any) => f.week);
            const gsAllWeeks = [gsCurrentWeek, ...gsForecastWeeks];
            const activeGsWeek = gameScriptWeek ?? gsCurrentWeek;
            const isForecastWeek = activeGsWeek !== gsCurrentWeek;
            const forecastEntry = gameScript?.forecast?.find((f: any) => f.week === activeGsWeek);
            const gsGames = isForecastWeek ? (forecastEntry?.games ?? []) : (gameScript?.games ?? []);
            return (
              <>
                <WeekDropdown weeks={gsAllWeeks} selected={activeGsWeek} onChange={setGameScriptWeek} currentWeek={gsCurrentWeek} />
                <p style={{ fontSize: 11, color: MUTED, marginBottom: 6 }}>
                  {isForecastWeek
                    ? "Future weeks have no posted Vegas lines yet, so these scripts are estimated from schedule + opponent defensive strength instead of live spreads/totals."
                    : "Projected game script based on Vegas totals and spreads. Teams trailing by 7+ pass ~60% of snaps — avoid their RBs, target their WRs and TEs."}
                </p>
                {!isForecastWeek && gsGames.map((g: any, i: number) => (
                  <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px", marginBottom: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{g.away} @ {g.home}</div>
                      <div style={{ fontSize: 11, color: MUTED }}>Total: {g.total} · Spread: {g.spread}</div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
                      {[g.homeScript, g.awayScript].map((team: any, j: number) => (
                        <div key={j} style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px 10px" }}>
                          <div style={{ fontSize: 12, fontWeight: 800, color: NAVY, marginBottom: 4 }}>{team.team}</div>
                          <div style={{ fontSize: 10, color: MUTED, marginBottom: 2 }}>Pass rate: <b style={{ color: team.passRatePct >= 60 ? "#16a34a" : NAVY }}>{team.passRatePct}%</b></div>
                          <div style={{ fontSize: 10, color: MUTED }}>Script: <b style={{ color: NAVY }}>{team.script}</b></div>
                          <div style={{ marginTop: 6 }}>
                            <div style={{ fontSize: 9, fontWeight: 700, color: MUTED, marginBottom: 3 }}>TARGET</div>
                            {(team.targetPlayers ?? []).map((p: string, k: number) => (
                              <span key={k} style={{ fontSize: 10, fontWeight: 700, marginRight: 4, padding: "1px 6px",
                                borderRadius: 10, background: "rgba(34,197,94,0.12)", color: "#15803d" }}>{p}</span>
                            ))}
                          </div>
                          {(team.fadePlayers ?? []).length > 0 && (
                            <div style={{ marginTop: 4 }}>
                              <div style={{ fontSize: 9, fontWeight: 700, color: MUTED, marginBottom: 3 }}>FADE</div>
                              {(team.fadePlayers ?? []).map((p: string, k: number) => (
                                <span key={k} style={{ fontSize: 10, fontWeight: 700, marginRight: 4, padding: "1px 6px",
                                  borderRadius: 10, background: "rgba(239,68,68,0.10)", color: "#ef4444" }}>{p}</span>
                              ))}
                            </div>
                          )}
                          {team.snapNote && (
                            <div style={{ marginTop: 6, fontSize: 9, color: MUTED, fontStyle: "italic", lineHeight: 1.4 }}>{team.snapNote}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {isForecastWeek && gsGames.map((g: any, gi: number) => (
                  <div key={gi} style={{ background: "rgba(19,35,58,0.03)", borderRadius: 10, border: "1px solid rgba(19,35,58,0.08)", padding: "10px 12px", marginBottom: 8 }}>
                    <div style={{ fontSize: 13, fontWeight: 800, color: NAVY, marginBottom: 6 }}>{g.away} @ {g.home}</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      {[g.awayScript, g.homeScript].map((t: any, ti: number) => (
                        <div key={ti} style={{ fontSize: 11, color: MUTED }}>
                          <b style={{ color: NAVY }}>{t.team}</b>: {t.script} <span style={{ color: t.passRatePct >= 60 ? "#16a34a" : MUTED }}>({t.passRatePct}% pass)</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                {isForecastWeek && gsGames.length === 0 && (
                  <p style={{ fontSize: 11, color: MUTED, fontStyle: "italic" }}>No schedule data available yet for this week.</p>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* RED ZONE */}
      {section === "redzone" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How red zone share is analyzed"
            items={[
              { label: "RZ Target Share", desc: "% of team targets inside the opponent's 20-yard line that go to this player. 25%+ = elite TD upside. 15–24% = above-average. Below 15% = low TD floor." },
              { label: "RZ TGTs/G", desc: "Average red zone targets per game this season. Stability here is more predictive of TD scoring than general target volume." },
              { label: "TD/G", desc: "Touchdowns per game. Cross-referenced with RZ share to identify players who are converting their opportunities." },
              { label: "Overall TGT%", desc: "Full-field target share for context. High overall share + high RZ share = true WR1/TE1 alpha." },
              { label: "Color coding", desc: "Red = 25%+ RZ share (elite). Gold = 15–24% (above avg). Navy = below 15%." },
              { label: "Data source", desc: "This season's box scores (Sleeper): red-zone targets, red-zone carries, and TDs per game. Share = player's red-zone targets ÷ his team's red-zone targets in the games he played." },
            ]}
          />
          <p style={{ fontSize: 11, color: MUTED, marginBottom: 6 }}>
            Red zone target share is the strongest predictor of TD upside. Players with 25%+ RZ share are must-starts regardless of general target volume.
          </p>
          {/* Position filter */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 2 }}>
            {(["ALL", "QB", "RB", "WR", "TE"] as const).map(pos => (
              <button key={pos} onClick={() => setRzPositionFilter(pos)}
                style={{ padding: "4px 12px", borderRadius: 20, fontSize: 11, fontWeight: 700, border: "none", cursor: "pointer",
                  background: rzPositionFilter === pos ? NAVY : "rgba(19,35,58,0.07)",
                  color: rzPositionFilter === pos ? BG_COLOR : MUTED }}>
                {pos}
              </button>
            ))}
            <span style={{ marginLeft: "auto", fontSize: 10, color: MUTED, alignSelf: "center" }}>
              {(redZone?.players ?? []).filter((p: any) => rzPositionFilter === "ALL" || p.position === rzPositionFilter).length} players
            </span>
          </div>
          {(redZone?.players ?? []).filter((p: any) => rzPositionFilter === "ALL" || p.position === rzPositionFilter).map((p: any, i: number) => (
            <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
                <div>
                  <span style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{p.playerName}</span>
                  <span style={{ fontSize: 10, marginLeft: 8, padding: "1px 6px", borderRadius: 10, background: "rgba(19,35,58,0.07)", color: MUTED }}>{p.position} · {p.team}</span>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 20, fontWeight: 900, color: p.rzTargetShare >= 25 ? "#ef4444" : p.rzTargetShare >= 15 ? GOLD_COLOR : NAVY }}>{p.rzTargetShare}%</div>
                  <div style={{ fontSize: 9, color: MUTED }}>RZ Target Share</div>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                {[
                  { label: "RZ TGTs/G", value: p.rzTargetsPerGame },
                  { label: "TD/G", value: p.tdsPerGame },
                  { label: "OVERALL TGT%", value: `${p.overallTargetPct}%` },
                ].map((m, j) => (
                  <div key={j} style={{ background: "rgba(19,35,58,0.04)", borderRadius: 6, padding: "6px 8px", textAlign: "center" }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>{m.label}</div>
                    <div style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{m.value}</div>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 6, fontSize: 11, color: MUTED }}>{p.note}</div>
            </div>
          ))}
        </div>
      )}

      {/* DVP SPLITS */}
      {section === "dvp" && (
        <div>
          <AnalysisInfo
            title="How DvP splits are graded"
            items={[
              { label: "Full-season grade", desc: "Overall season rank vs this position (A–D). Based on yards + fantasy points allowed per game to each position." },
              { label: "L4 grade", desc: "Last 4 weeks only — reflects current defensive form. A defense can be a full-season A but trending to D if key players are injured." },
              { label: "Home weakness", desc: "If a defense allows significantly more fantasy points at home than away (≥15% more), the position they're weakest against at home is flagged." },
              { label: "Trending worse", desc: "Flagged when the L4 grade is 2+ letter grades worse than the full-season grade — indicates a defense that has fallen apart recently." },
              { label: "Use case", desc: "Stack your player against a defense with a D grade at their position, especially if L4 is also D and the team shows no signs of recovery." },
            ]}
          />
          <p style={{ fontSize: 11, color: MUTED, marginBottom: 10 }}>
            Defense vs. Position with home/away and recent-form splits. Last 4 weeks weighted more heavily than full season.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {(dvpSplits?.defenses ?? []).map((d: any, i: number) => (
              <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px" }}>
                <div style={{ fontWeight: 800, fontSize: 14, color: NAVY, marginBottom: 8 }}>{d.team} Defense</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginBottom: 8 }}>
                  {["QB", "RB", "WR", "TE"].map(pos => {
                    const posData = d[pos];
                    return (
                      <div key={pos} style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px", textAlign: "center" }}>
                        <div style={{ fontSize: 10, fontWeight: 700, color: MUTED }}>{pos}</div>
                        <div style={{ fontSize: 18, fontWeight: 900, color: gradeColor(posData?.grade ?? "C"), marginTop: 2 }}>{posData?.grade ?? "C"}</div>
                        <div style={{ fontSize: 9, color: MUTED }}>L4: {posData?.last4Grade ?? "C"}</div>
                      </div>
                    );
                  })}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {d.homeWeakness && <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 10, background: "rgba(239,68,68,0.10)", color: "#ef4444" }}>Weak at home vs {d.homeWeakness}</span>}
                  {d.trendingWorse && <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 10, background: "rgba(212,168,67,0.10)", color: "#92680a" }}>↓ trending {d.trendingWorse}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* START/SIT */}
      {section === "startsit" && (
        <div>
          <AnalysisInfo
            title="How start/sit decisions are made"
            items={[
              { label: "Proj Pts", desc: "PPR fantasy point projection for this week. Based on target/touch share, game script, matchup grade, and Vegas total." },
              { label: "Matchup Grade", desc: "A–D grade for this player's position vs. their opponent this week (same scale as the Matchup Map tab)." },
              { label: "Snap %", desc: "Most recent recorded snap percentage. High snap share = floor protection. Below 60% = high variance." },
              { label: "Confidence", desc: "1–10 composite of all factors. 8+ = start without question. 5–7 = rely on projected points. Below 5 = bench if better options exist." },
              { label: "Verdict", desc: "START is awarded to the player with the higher composite score. Reasoning explains the key differentiating factor." },
            ]}
          />
          <p style={{ fontSize: 11, color: MUTED, marginBottom: 12 }}>
            Compare two players at the same position. Get a start/sit recommendation with matchup, snap trend, and projection data.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
            {[
              { label: "PLAYER 1", val: ssPlayer1, set: setSsPlayer1 },
              { label: "PLAYER 2", val: ssPlayer2, set: setSsPlayer2 },
            ].map(({ label, val, set }, j) => (
              <div key={j}>
                <label style={{ fontSize: 11, fontWeight: 700, color: MUTED, display: "block", marginBottom: 4 }}>{label}</label>
                <input value={val} onChange={e => set(e.target.value)}
                  placeholder="Player name..."
                  style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(19,35,58,0.20)",
                    fontSize: 13, color: NAVY, background: "#fff", boxSizing: "border-box" as const }} />
              </div>
            ))}
          </div>
          <button onClick={handleStartSit} disabled={ssLoading || !ssPlayer1 || !ssPlayer2}
            style={{ width: "100%", padding: "10px", borderRadius: 10, border: "none", cursor: "pointer",
              background: NAVY, color: BG_COLOR, fontWeight: 800, fontSize: 14, opacity: ssLoading ? 0.6 : 1 }}>
            {ssLoading ? "Analyzing..." : "Get Recommendation"}
          </button>
          {ssResult && !ssResult.error && (() => {
            const ssWeeks: number[] = (ssResult.p1?.forecast ?? []).map((f: any) => f.week);
            const activeSsWeek = startSitWeek ?? ssWeeks[0] ?? null;
            return (
            <div style={{ marginTop: 14, background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "14px" }}>
              <div style={{ textAlign: "center", marginBottom: 12 }}>
                <div style={{ fontSize: 16, fontWeight: 900, color: NAVY }}>
                  START: <span style={{ color: "#16a34a" }}>{ssResult.start}</span>
                </div>
                <div style={{ fontSize: 12, color: MUTED, marginTop: 2 }}>{ssResult.reasoning}</div>
              </div>
              {ssWeeks.length > 1 && (
                <div style={{ marginBottom: 10 }}>
                  <WeekDropdown weeks={ssWeeks} selected={activeSsWeek ?? ssWeeks[0]} onChange={setStartSitWeek} currentWeek={ssWeeks[0]} />
                </div>
              )}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {[ssResult.p1, ssResult.p2].map((p: any, j: number) => {
                  const wkEntry = (p.forecast ?? []).find((f: any) => f.week === activeSsWeek);
                  return (
                  <div key={j} style={{ background: p.name === ssResult.start ? "rgba(34,197,94,0.08)" : "rgba(239,68,68,0.06)",
                    border: `1px solid ${p.name === ssResult.start ? "rgba(34,197,94,0.25)" : "rgba(239,68,68,0.20)"}`,
                    borderRadius: 10, padding: "10px" }}>
                    <div style={{ fontWeight: 800, fontSize: 13, color: NAVY, marginBottom: 6 }}>{p.name}</div>
                    {[
                      { label: "Proj Pts", val: p.projPts },
                      { label: "Matchup", val: p.matchupGrade },
                      { label: "Snap %", val: `${p.snapPct}%` },
                      { label: "Confidence", val: `${p.confidence}/10` },
                    ].map((m, k) => (
                      <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 3 }}>
                        <span style={{ color: MUTED }}>{m.label}</span>
                        <span style={{ fontWeight: 700, color: NAVY }}>{m.val}</span>
                      </div>
                    ))}
                    {wkEntry && (
                      <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid rgba(19,35,58,0.08)" }}>
                        <div style={{ fontSize: 9, fontWeight: 700, color: MUTED, marginBottom: 4 }}>WEEK {wkEntry.week} OUTLOOK</div>
                        <div style={{ fontSize: 10, padding: "2px 6px", borderRadius: 6, background: "rgba(19,35,58,0.06)", color: NAVY, display: "inline-block" }}>
                          vs {wkEntry.opponent} <b style={{ color: gradeColor(wkEntry.grade) }}>{wkEntry.grade}</b>
                        </div>
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            </div>
            );
          })()}
        </div>
      )}

      {/* PLAYOFF SCHEDULE GRADER */}
      {section === "playoff" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How playoff grades are assigned"
            items={[
              { label: "Weekly grade", desc: "A–D matchup grade for each of Weeks 15, 16, and 17 — the typical fantasy playoff window. Uses the same DvP Splits methodology." },
              { label: "Overall grade", desc: "Average of all three playoff weeks, weighted toward Wk 16 (championship week for most leagues). A= all three weeks favorable." },
              { label: "Opponent", desc: "The actual NFL opponent for that week. Bye weeks appear as 'BYE' and auto-grade as D — plan your bench depth accordingly." },
              { label: "Use case", desc: "When choosing between two similar players at trade deadline or on the waiver wire, the player with better playoff grades has long-term upside." },
              { label: "Update cadence", desc: "Schedule grades update weekly as matchups are finalized. Late-season schedule changes (flexed games) are reflected within 24 hrs." },
            ]}
          />
          <p style={{ fontSize: 11, color: MUTED, marginBottom: 6 }}>
            Fantasy playoff schedule grades (Weeks 15–17). A = elite matchup, D = avoid. Plan your roster now.
          </p>
          {(playoffGrader?.players ?? []).map((p: any, i: number) => (
            <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div>
                  <span style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{p.playerName}</span>
                  <span style={{ fontSize: 10, marginLeft: 8, padding: "1px 6px", borderRadius: 10, background: "rgba(19,35,58,0.07)", color: MUTED }}>{p.position} · {p.team}</span>
                </div>
                <div style={{ fontSize: 18, fontWeight: 900, color: gradeColor(p.overallPlayoffGrade) }}>{p.overallPlayoffGrade}</div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                {(p.weeklyMatchups ?? []).map((w: any, j: number) => (
                  <div key={j} style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "8px", textAlign: "center" }}>
                    <div style={{ fontSize: 9, color: MUTED, fontWeight: 700 }}>WK {w.week}</div>
                    <div style={{ fontSize: 16, fontWeight: 900, color: gradeColor(w.grade), marginTop: 2 }}>{w.grade}</div>
                    <div style={{ fontSize: 10, color: MUTED }}>vs {w.opponent}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ADP VALUE */}
      {section === "adp" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How ADP value is identified"
            items={[
              { label: "Value diff", desc: "Positional ADP rank minus positional production rank. +15 means a player drafted as WR40 is producing like WR25 — real value. Negative = producing below where he was drafted." },
              { label: "Producing as", desc: "Rank at his position by PPR points per game this season (real box scores, Sleeper)." },
              { label: "ADP rank", desc: "Sleeper PPR average draft position, ranked within the position." },
              { label: "Target range", desc: "Positive value = target. Negative value = the market has already priced in the hype — avoid overpaying." },
              { label: "Use case", desc: "In redraft: use at your pick. In best ball: stack ADP value at WR/RB in late rounds. In DFS: ADP value often correlates with lower ownership." },
            ]}
          />
          <p style={{ fontSize: 11, color: MUTED, marginBottom: 6 }}>
            Players producing well above (or below) where they were drafted this season. Positive value = outperforming ADP.
          </p>
          {(adpValue?.players ?? []).map((p: any, i: number) => {
            const valueDiff = p.valueDiff ?? (p.adpRank - p.consensusRank);
            return (
              <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{p.playerName}</div>
                    <div style={{ fontSize: 11, color: MUTED }}>{p.position} · {p.team}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 18, fontWeight: 900, color: valueDiff > 0 ? "#16a34a" : "#ef4444" }}>
                      {valueDiff > 0 ? `+${valueDiff}` : valueDiff}
                    </div>
                    <div style={{ fontSize: 9, color: MUTED }}>positions of value</div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                  <span style={{ fontSize: 11, color: MUTED }}>ADP: <b style={{ color: NAVY }}>{p.pprPerGame != null ? `${p.position}${p.adpRank}` : `#${p.adpRank}`}</b></span>
                  <span style={{ fontSize: 11, color: MUTED }}>{p.pprPerGame != null ? "Producing as" : "Consensus Rank"}: <b style={{ color: NAVY }}>{p.pprPerGame != null ? `${p.position}${p.consensusRank}` : `#${p.consensusRank}`}</b></span>
                  {p.pprPerGame != null && <span style={{ fontSize: 11, color: MUTED }}>{p.pprPerGame} PPR/g</span>}
                </div>
                <div style={{ fontSize: 11, color: MUTED, marginTop: 4 }}>{p.note}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* BYE WEEKS */}
      {section === "bye" && (
        <div>
          <AnalysisInfo
            title="How bye weeks affect your roster"
            items={[
              { label: "Planning rule", desc: "Add a streaming starter 1 week before your key players' byes. Avoid drafting/trading for players on the same bye week as your other starters." },
              { label: "Waiver impact", desc: "High-ownership players on bye weeks often free up adds — their owners may drop them by mistake. Check the waiver wire mid-week." },
              { label: "DFS impact", desc: "Fewer teams playing = smaller player pool. Use bye weeks to find contrarian plays in tournaments (lower ownership, same upside)." },
              { label: "Data source", desc: "This season's official schedule from ESPN (weeks 1–18). A team with no game in a week is on bye." },
            ]}
          />
          <p style={{ fontSize: 11, color: MUTED, marginBottom: 10 }}>All NFL team bye weeks for the current season. Plan your waiver wire adds and streaming plays accordingly.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: 8 }}>
            {Object.entries(byeWeeks?.byWeek ?? {}).map(([week, teams]: [string, any]) => (
              <div key={week} style={{ background: "#fff", borderRadius: 10, border: "1px solid rgba(19,35,58,0.10)", padding: "10px 12px" }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: NAVY, marginBottom: 6 }}>Week {week}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
                  {(teams as string[]).map((t: string) => (
                    <span key={t} style={{ fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 6,
                      background: "rgba(19,35,58,0.07)", color: MUTED }}>{t}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* STREAMING DST */}
      {section === "dst" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <AnalysisInfo
            title="How streaming DSTs are graded"
            items={[
              { label: "Matchup grade", desc: "A–D grade based on opponent offensive rank. A = opponent is bottom-5 offense (most points allowed, turnovers, low scoring). D = elite offense." },
              { label: "Opp OFF rank", desc: "Opponent's offensive ranking 1–32 this season. Rank 28–32 = ideal streaming matchup. Rank 1–8 = avoid regardless of DST quality." },
              { label: "Proj pts", desc: "Projected fantasy points for the DST this week in standard PPR scoring. Based on sacks, turnovers, and points allowed models." },
              { label: "Ownership %", desc: "Only DSTs owned in ≤50% of leagues are shown — ensures these are actually available on your waiver wire." },
              { label: "Strategy", desc: "Never roster a DST for more than 2 weeks. Matchups are the only thing that matters — even great defenses face elite offenses eventually." },
            ]}
          />
          {(() => {
            const dstWeeks: number[] = streamingDST?.forecastWeeks ?? [];
            const activeDstWeek = dstWeek ?? streamingDST?.week ?? dstWeeks[0] ?? null;
            const weekEntry = streamingDST?.forecast?.find((f: any) => f.week === activeDstWeek);
            const dstTeams = weekEntry ? weekEntry.teams : (streamingDST?.teams ?? []);
            return (
              <>
                <WeekDropdown weeks={dstWeeks} selected={activeDstWeek ?? dstWeeks[0]} onChange={setDstWeek} currentWeek={streamingDST?.week} />
                <p style={{ fontSize: 11, color: MUTED, marginBottom: 6 }}>
                  Defenses available on most waiver wires with top matchups in the selected week. Stream the right DST for a huge points edge.
                </p>
                {dstTeams.map((t: any, i: number) => (
                  <div key={i} style={{ background: "#fff", borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", padding: "12px 14px", marginBottom: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                      <div>
                        <span style={{ fontWeight: 800, fontSize: 14, color: NAVY }}>{t.team} DST</span>
                        <span style={{ fontSize: 11, marginLeft: 8, color: MUTED }}>vs {t.opponent}</span>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 18, fontWeight: 900, color: gradeColor(t.matchupGrade) }}>{t.matchupGrade}</div>
                        <div style={{ fontSize: 9, color: MUTED }}>matchup</div>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 11, color: MUTED }}>
                        Owned: <b style={{ color: NAVY }}>{t.ownershipPct >= 0 ? `${t.ownershipPct}%` : "Check league"}</b>
                      </span>
                      <span style={{ fontSize: 11, color: MUTED }}>Opp OFF rank: <b style={{ color: NAVY }}>#{t.oppOffenseRank}</b></span>
                      <span style={{ fontSize: 11, color: MUTED }}>Proj pts: <b style={{ color: NAVY }}>{t.projPoints}</b></span>
                    </div>
                    <div style={{ fontSize: 11, color: MUTED, marginTop: 6 }}>{t.note}</div>
                  </div>
                ))}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
// ─── NFL Pick of the Week ───────────────────────────────────────────────
function nflGradeColor(g: string): string {
  if (g === "A") return "#16a34a";
  if (g === "B+") return "#2563eb";
  if (g === "B") return "#7c3aed";
  if (g === "C+") return "#d97706";
  return "#6b7280";
}
function nflResultBadge(result: string) {
  if (result === "win")  return <span style={{ fontSize: 9, fontWeight: 800, background: "rgba(34,197,94,0.12)", color: "#16a34a", borderRadius: 10, padding: "2px 7px" }}>WIN</span>;
  if (result === "loss") return <span style={{ fontSize: 9, fontWeight: 800, background: "rgba(239,68,68,0.10)", color: "#dc2626", borderRadius: 10, padding: "2px 7px" }}>LOSS</span>;
  if (result === "push") return <span style={{ fontSize: 9, fontWeight: 800, background: "rgba(250,204,21,0.12)", color: "#b8930a", borderRadius: 10, padding: "2px 7px" }}>PUSH</span>;
  return <span style={{ fontSize: 9, fontWeight: 800, background: "rgba(19,35,58,0.06)", color: "#6b7280", borderRadius: 10, padding: "2px 7px" }}>PENDING</span>;
}

function NflPickCard({ pick, label, isRunnerUp = false, isOwner = false, sport = "NFL", onGrade, hidePending = false }: {
  pick: any; label: string; isRunnerUp?: boolean; isOwner?: boolean; sport?: string; hidePending?: boolean;
  onGrade?: (which: "primary" | "runnerUp", result: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const which = isRunnerUp ? "runnerUp" as const : "primary" as const;
  const mlFmt = (ml: number | null | undefined) => ml == null ? "" : ml > 0 ? `+${ml}` : `${ml}`;
  const spreadFmt = (s: number | null | undefined) => s == null ? "" : s > 0 ? `+${s}` : `${s}`;
  const a = pick.analysis ?? {};
  const sharp = a.sharp ?? {};
  const offDef = a.offenseDefense ?? {};
  const pickStats = a.pickStats ?? offDef.pickStats ?? {};
  const oppStats = a.oppStats ?? offDef.oppStats ?? {};
  const injuries = a.injuries ?? {};
  const weather = a.weather ?? null;
  const homeField = a.homeField ?? {};
  const market = a.market ?? {};
  const keyPlayers = a.keyPlayers ?? {};
  const defMatchup = a.defMatchup ?? {};
  const pickKeyPlayers = keyPlayers.pick ?? null;
  const oppKeyPlayers = keyPlayers.opp ?? null;
  const pickDefRanks = defMatchup.pickDef ?? null; // pick team's defense strength
  const oppDefRanks  = defMatchup.oppDef ?? null;  // opponent's defense (faces pick team's offense)

  const Section = ({ title, icon, children }: { title: string; icon: string; children: React.ReactNode }) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 9, fontWeight: 800, color: NAVY, textTransform: "uppercase", letterSpacing: 1, marginBottom: 7,
        display: "flex", alignItems: "center", gap: 5 }}>
        <span>{icon}</span><span>{title}</span>
      </div>
      {children}
    </div>
  );

  const StatRow = ({ label: lbl, value, highlight }: { label: string; value: string; highlight?: boolean }) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
      padding: "4px 0", borderBottom: "1px solid rgba(19,35,58,0.05)" }}>
      <span style={{ fontSize: 11, color: MUTED }}>{lbl}</span>
      <span style={{ fontSize: 12, fontWeight: 800, color: highlight ? GOLD_COLOR : NAVY }}>{value}</span>
    </div>
  );

  const defRankColor = (rank: number | undefined) => {
    if (!rank) return MUTED;
    if (rank <= 8)  return "#16a34a"; // green = tough defense
    if (rank <= 16) return "#65a30d";
    if (rank <= 24) return GOLD_COLOR;
    return "#dc2626"; // red = weak defense
  };
  const defRankLabel = (rank: number | undefined) => {
    if (!rank) return "—";
    if (rank <= 8)  return `#${rank} (Elite)`;
    if (rank <= 16) return `#${rank} (Good)`;
    if (rank <= 24) return `#${rank} (Below Avg)`;
    return `#${rank} (Weak)`;
  };

  const TileRow = ({ items }: { items: Array<{ label: string; value: string; color?: string } | null> }) => (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {(items.filter(Boolean) as Array<{ label: string; value: string; color?: string }>).map((t, i) => (
        <div key={i} style={{ background: "rgba(19,35,58,0.05)", borderRadius: 8, padding: "5px 10px", flex: "1 1 auto", minWidth: 70 }}>
          <div style={{ fontSize: 8, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: 0.8 }}>{t.label}</div>
          <div style={{ fontSize: 12, fontWeight: 800, color: t.color ?? NAVY }}>{t.value}</div>
        </div>
      ))}
    </div>
  );

  const handleShare = () => setShowShareModal(true);

  return (
    <>
    <div style={{
      borderRadius: 14, overflow: "hidden",
      border: pick.result === "win"  ? "1.5px solid rgba(34,197,94,0.35)"
            : pick.result === "loss" ? "1.5px solid rgba(239,68,68,0.30)"
            : pick.result === "push" ? "1.5px solid rgba(250,204,21,0.35)"
            : isRunnerUp ? "1.5px solid rgba(19,35,58,0.10)" : "1.5px solid rgba(212,168,67,0.35)",
      background: pick.result === "win"  ? "rgba(34,197,94,0.04)"
                : pick.result === "loss" ? "rgba(239,68,68,0.03)"
                : pick.result === "push" ? "rgba(250,204,21,0.04)"
                : isRunnerUp ? "rgba(19,35,58,0.02)" : "rgba(212,168,67,0.04)",
    }}>

      {/* Result banner — shows above header when graded */}
      {pick.result && pick.result !== "pending" && (
        <div style={{
          background: pick.result === "win" ? "rgba(34,197,94,0.12)" : pick.result === "loss" ? "rgba(239,68,68,0.10)" : "rgba(250,204,21,0.12)",
          borderBottom: pick.result === "win" ? "1px solid rgba(34,197,94,0.25)" : pick.result === "loss" ? "1px solid rgba(239,68,68,0.20)" : "1px solid rgba(250,204,21,0.25)",
          padding: "5px 14px", display: "flex", alignItems: "center", justifyContent: "space-between"
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 13 }}>{pick.result === "win" ? "✅" : pick.result === "loss" ? "❌" : "➡️"}</span>
            <span style={{ fontSize: 12, fontWeight: 900, color: pick.result === "win" ? "#16a34a" : pick.result === "loss" ? "#dc2626" : "#b8930a" }}>
              {pick.result.toUpperCase()}
            </span>
            {pick.finalScore && (
              <span style={{ fontSize: 10, color: MUTED, fontWeight: 600 }}>— {pick.finalScore}</span>
            )}
          </div>
          <span style={{ fontSize: 9, fontWeight: 700, color: MUTED }}>Grade {pick.grade} · {pick.score}/100</span>
        </div>
      )}

      {(!pick.result || pick.result === "pending") && (
        <div data-testid="pow-price" className="mx-3 mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2">
          <PriceRead price={pick.pickML} pct={pick.modelWinPct}/>
          {pick.heavyChalk&&<p className="text-xs text-slate-600 mt-1">A spread needs its own projection. It is not a substitute for this moneyline.</p>}
        </div>
      )}

      {/* Header */}
      <div style={{ padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }} onClick={() => setOpen(o => !o)}>
        <div className="hidden min-[420px]:flex" style={{ width: 36, height: 36, borderRadius: 10, background: isRunnerUp ? "rgba(19,35,58,0.06)" : "rgba(212,168,67,0.12)",
          alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          {isRunnerUp ? <Star size={16} style={{ color: "#6b7280" }} /> : <Trophy size={16} style={{ color: GOLD_COLOR }} />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 1 }}>{label}</div>
          <div style={{ fontSize: 15, fontWeight: 900, color: NAVY, lineHeight: 1.2 }}>{pick.pickTeam}</div>
          <div style={{ fontSize: 10.5, color: MUTED, marginTop: 1 }}>
            {pick.awayTeam} @ {pick.homeTeam}
          </div>
          <div style={{ fontSize: 10.5, color: "#475569", marginTop: 1, fontWeight: 600 }}>
            {pick.pickML != null ? `ML ${mlFmt(pick.pickML)}` : ""}
            {pick.spread != null ? ` · Spread ${spreadFmt(pick.spread)}` : ""}
            {pick.total != null ? ` · O/U ${pick.total}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
          {(!pick.result || pick.result === "pending") && (
            <>
              <div style={{ fontSize: 18, fontWeight: 900, color: nflGradeColor(pick.grade) }}>{pick.grade}</div>
              <div style={{ fontSize: 10, fontWeight: 700, color: MUTED }}>
                {pick.modelWinPct != null ? `${pick.modelWinPct}% win` : `${pick.score}/100`}
              </div>
              {!hidePending && nflResultBadge("pending")}
            </>
          )}
          {pick.result && pick.result !== "pending" && (
            <div style={{ fontSize: 18, fontWeight: 900, color: pick.result === "win" ? "#16a34a" : pick.result === "loss" ? "#dc2626" : "#b8930a" }}>
              {pick.grade}
            </div>
          )}
        </div>
        {open ? <ChevronUp size={14} style={{ color: MUTED, flexShrink: 0 }} /> : <ChevronDown size={14} style={{ color: MUTED, flexShrink: 0 }} />}
      </div>

      {/* Deep Analysis Drawer */}
      {open && (
        <div style={{ padding: "0 14px 14px", borderTop: "1px solid rgba(19,35,58,0.08)" }}>

          {/* Quick tiles */}
          <div style={{ marginTop: 12, marginBottom: 14 }}>
            <TileRow items={[
              { label: "Confidence", value: `${pick.score}/100` },
              { label: "Grade", value: pick.grade, color: nflGradeColor(pick.grade) },
              pick.modelWinPct != null ? { label: "Sim Win%", value: `${pick.modelWinPct}%` } : null,
              market.impliedWinPct ? { label: "Implied Win%", value: `${market.impliedWinPct}%` } : null,
              pick.total != null ? { label: "O/U", value: `${pick.total}` } : null,
            ]} />
          </div>

          {a.simulation && (
            <Section title="Monte Carlo Projection" icon="🎲">
              <div style={{ background: "rgba(212,168,67,0.08)", borderRadius: 10, padding: "10px 12px", border: "1px solid rgba(212,168,67,0.22)" }}>
                <StatRow label="Simulations" value={Number(a.simulation.trials ?? 0).toLocaleString()} />
                <StatRow label={`${pick.pickTeam} win probability`} value={`${a.simulation.winProbability}%`} highlight />
                <StatRow label="Projected score" value={`${pick.pickTeam} ${a.simulation.predictedPickScore} – ${a.simulation.predictedOppScore} ${pick.oppTeam}`} />
                <StatRow label="Line source" value={`${market.source ?? "Sportsbook"} · ${market.lineType ?? "Main market"}`} />
              </div>
            </Section>
          )}

          {/* Sharp Money */}
          {(sharp.sharpScore > 0 || sharp.sharpDirection) && (
            <Section title={sharp.isFallback ? "Sharp Money (Est.)" : "Sharp Money"} icon="💰">
              {sharp.isFallback && (
                <div style={{ background: "rgba(212,168,67,0.10)", borderRadius: 8, padding: "5px 10px",
                  marginBottom: 8, border: "1px solid rgba(212,168,67,0.25)" }}>
                  <span style={{ fontSize: 9, fontWeight: 700, color: GOLD_COLOR }}>⚠️ Estimated — </span>
                  <span style={{ fontSize: 9, color: MUTED }}>Live Pinnacle data unavailable. Score derived from market odds, ESPN BPI &amp; line movement.</span>
                </div>
              )}
              <div style={{ background: sharp.sharpScore >= 65 ? "rgba(34,197,94,0.06)" : "rgba(19,35,58,0.04)",
                borderRadius: 10, padding: "10px 12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 900, color: sharp.sharpScore >= 65 ? "#16a34a" : NAVY }}>
                      {sharp.sharpDirection ?? "Neutral"}
                    </div>
                    <div style={{ fontSize: 9, color: "#6b7280" }}>Sharp Direction</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 20, fontWeight: 900, color: sharp.sharpScore >= 65 ? "#16a34a" : sharp.sharpScore >= 40 ? GOLD_COLOR : "#dc2626" }}>
                      {sharp.sharpScore ?? 0}
                    </div>
                    <div style={{ fontSize: 9, color: "#6b7280" }}>{sharp.isFallback ? "Est. Score /100" : "Sharp Score /100"}</div>
                  </div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
                  {sharp.publicBetPct != null && <div style={{ fontSize: 10, color: MUTED }}>Public Bets: <b>{Math.round(sharp.publicBetPct)}%{sharp.isFallback ? " (est.)": ""}</b></div>}
                  {sharp.publicMoneyPct != null && <div style={{ fontSize: 10, color: MUTED }}>Public Money: <b>{Math.round(sharp.publicMoneyPct)}%{sharp.isFallback ? " (est.)" : ""}</b></div>}
                  {sharp.rlmDetected && <div style={{ fontSize: 10, color: "#dc2626", fontWeight: 700 }}>⚡ RLM: {sharp.rlmSide}</div>}
                  {sharp.pinnacleML != null && <div style={{ fontSize: 10, color: MUTED }}>Pinnacle ML: <b>{mlFmt(sharp.pinnacleML)}</b></div>}
                  {sharp.spreadDivergence != null && Math.abs(sharp.spreadDivergence) >= 0.5 &&
                    <div style={{ fontSize: 10, color: MUTED }}>Spread Move: <b>{sharp.spreadDivergence > 0 ? "+" : ""}{sharp.spreadDivergence}</b></div>}
                </div>
                {sharp.sharpSignals && sharp.sharpSignals.length > 0 && (
                  <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {sharp.sharpSignals.map((sig: string, i: number) => (
                      <span key={i} style={{ fontSize: 9, fontWeight: 700, background: "rgba(19,35,58,0.08)",
                        borderRadius: 6, padding: "2px 7px", color: NAVY }}>{sig}</span>
                    ))}
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Offense vs Defense — Full both-team view */}
          {(pickStats.ppg || oppStats.ppg || pickKeyPlayers || oppKeyPlayers) && (
            <Section title="Offense vs Defense" icon="🏈">
              {/* Pick Team Offense */}
              <div style={{ background: "rgba(212,168,67,0.06)", borderRadius: 10, padding: "10px 11px",
                border: "1px solid rgba(212,168,67,0.15)", marginBottom: 8 }}>
                <div style={{ fontSize: 9, fontWeight: 800, color: GOLD_COLOR, textTransform: "uppercase",
                  letterSpacing: 0.8, marginBottom: 6 }}>{pick.pickTeam} Offense</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, marginBottom: 6 }}>
                  {pickStats.ppg != null && <StatRow label="Points/G" value={String(pickStats.ppg)} highlight />}
                  {pickStats.passingYpg != null && <StatRow label="Pass Yds/G" value={String(pickStats.passingYpg)} />}
                  {pickStats.rushingYpg != null && <StatRow label="Rush Yds/G" value={String(pickStats.rushingYpg)} />}
                  {pickStats.passCompPct && <StatRow label="Comp%" value={pickStats.passCompPct} />}
                  {pickStats.qbRating && pickStats.qbRating !== "—" && <StatRow label="QB Rating" value={pickStats.qbRating} />}
                  {pickStats.turnoversGiven != null && <StatRow label="Turnovers" value={String(pickStats.turnoversGiven)} />}
                  {pickStats.sacksFor != null && <StatRow label="Sacks (D)" value={String(pickStats.sacksFor)} />}
                  {pickStats.interceptions != null && <StatRow label="INTs (D)" value={String(pickStats.interceptions)} />}
                </div>
                {/* Key offensive players */}
                {pickKeyPlayers && (
                  <div style={{ borderTop: "1px solid rgba(212,168,67,0.20)", paddingTop: 6, marginTop: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
                      <div style={{ fontSize: 8, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: 0.8 }}>Key Players</div>
                      <span style={{ fontSize: 7, fontWeight: 800, color: pickKeyPlayers.crossVerified ? "#15803d" : "#92400e",
                        background: pickKeyPlayers.crossVerified ? "rgba(22,163,74,0.09)" : "rgba(212,168,67,0.12)",
                        borderRadius: 8, padding: "2px 6px", whiteSpace: "nowrap" }}>
                        {pickKeyPlayers.crossVerified ? "✓ Sleeper + ESPN verified" : "Sleeper roster · ESPN pending"}
                      </span>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "3px 8px" }}>
                      {pickKeyPlayers.qb  && <span style={{ fontSize: 10, color: NAVY }}><b style={{ color: GOLD_COLOR }}>QB</b> {pickKeyPlayers.qb}</span>}
                      {pickKeyPlayers.rb  && <span style={{ fontSize: 10, color: NAVY }}><b style={{ color: GOLD_COLOR }}>RB</b> {pickKeyPlayers.rb}</span>}
                      {pickKeyPlayers.wr1 && <span style={{ fontSize: 10, color: NAVY }}><b style={{ color: GOLD_COLOR }}>WR1</b> {pickKeyPlayers.wr1}</span>}
                      {pickKeyPlayers.wr2 && <span style={{ fontSize: 10, color: NAVY }}><b style={{ color: GOLD_COLOR }}>WR2</b> {pickKeyPlayers.wr2}</span>}
                      {pickKeyPlayers.te  && <span style={{ fontSize: 10, color: NAVY }}><b style={{ color: GOLD_COLOR }}>TE</b> {pickKeyPlayers.te}</span>}
                    </div>
                  </div>
                )}
              </div>

              {/* Opponent Offense */}
              <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "10px 11px",
                border: "1px solid rgba(19,35,58,0.08)", marginBottom: 8 }}>
                <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase",
                  letterSpacing: 0.8, marginBottom: 6 }}>{pick.oppTeam} Offense</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, marginBottom: 6 }}>
                  {oppStats.ppg != null && <StatRow label="Points/G" value={String(oppStats.ppg)} />}
                  {oppStats.passingYpg != null && <StatRow label="Pass Yds/G" value={String(oppStats.passingYpg)} />}
                  {oppStats.rushingYpg != null && <StatRow label="Rush Yds/G" value={String(oppStats.rushingYpg)} />}
                  {oppStats.passCompPct && <StatRow label="Comp%" value={oppStats.passCompPct} />}
                  {oppStats.qbRating && oppStats.qbRating !== "—" && <StatRow label="QB Rating" value={oppStats.qbRating} />}
                  {oppStats.turnoversGiven != null && <StatRow label="Turnovers" value={String(oppStats.turnoversGiven)} />}
                  {oppStats.sacksFor != null && <StatRow label="Sacks (D)" value={String(oppStats.sacksFor)} />}
                  {oppStats.interceptions != null && <StatRow label="INTs (D)" value={String(oppStats.interceptions)} />}
                </div>
                {oppKeyPlayers && (
                  <div style={{ borderTop: "1px solid rgba(19,35,58,0.10)", paddingTop: 6, marginTop: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
                      <div style={{ fontSize: 8, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: 0.8 }}>Key Players</div>
                      <span style={{ fontSize: 7, fontWeight: 800, color: oppKeyPlayers.crossVerified ? "#15803d" : "#92400e",
                        background: oppKeyPlayers.crossVerified ? "rgba(22,163,74,0.09)" : "rgba(212,168,67,0.12)",
                        borderRadius: 8, padding: "2px 6px", whiteSpace: "nowrap" }}>
                        {oppKeyPlayers.crossVerified ? "✓ Sleeper + ESPN verified" : "Sleeper roster · ESPN pending"}
                      </span>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "3px 8px" }}>
                      {oppKeyPlayers.qb  && <span style={{ fontSize: 10, color: MUTED }}><b style={{ color: NAVY }}>QB</b> {oppKeyPlayers.qb}</span>}
                      {oppKeyPlayers.rb  && <span style={{ fontSize: 10, color: MUTED }}><b style={{ color: NAVY }}>RB</b> {oppKeyPlayers.rb}</span>}
                      {oppKeyPlayers.wr1 && <span style={{ fontSize: 10, color: MUTED }}><b style={{ color: NAVY }}>WR1</b> {oppKeyPlayers.wr1}</span>}
                      {oppKeyPlayers.wr2 && <span style={{ fontSize: 10, color: MUTED }}><b style={{ color: NAVY }}>WR2</b> {oppKeyPlayers.wr2}</span>}
                      {oppKeyPlayers.te  && <span style={{ fontSize: 10, color: MUTED }}><b style={{ color: NAVY }}>TE</b> {oppKeyPlayers.te}</span>}
                    </div>
                  </div>
                )}
              </div>

              {/* Positional Matchup Grid — Pick Offense vs Opp Defense */}
              {oppDefRanks && (
                <div style={{ background: "rgba(19,35,58,0.03)", borderRadius: 10, padding: "10px 11px",
                  border: "1px solid rgba(19,35,58,0.07)" }}>
                  <div style={{ fontSize: 8, fontWeight: 800, color: MUTED, textTransform: "uppercase",
                    letterSpacing: 0.8, marginBottom: 7 }}>{pick.oppTeam} Defense vs {pick.pickTeam} Offense</div>
                  {(["QB", "RB", "WR", "TE"] as const).map(pos => {
                    const rank: number | undefined = (oppDefRanks as any)[pos];
                    const ypg: number | undefined = (oppDefRanks as any)[`${pos}_ypg`];
                    const why: string = (oppDefRanks as any)[`${pos}_why`] ?? "";
                    const keys: string[] = (oppDefRanks as any)[`${pos}_keys`] ?? [];
                    return (
                      <div key={pos} style={{ paddingBottom: 7, marginBottom: 7,
                        borderBottom: pos !== "TE" ? "1px solid rgba(19,35,58,0.06)" : "none" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 3 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{ fontSize: 10, fontWeight: 900, background: "rgba(19,35,58,0.07)",
                              borderRadius: 5, padding: "2px 6px", color: NAVY }}>{pos}</span>
                            {keys.length > 0 && (
                              <span style={{ fontSize: 9, color: MUTED }}>{keys.slice(0, 2).join(", ")}</span>
                            )}
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontSize: 11, fontWeight: 800, color: defRankColor(rank) }}>{defRankLabel(rank)}</div>
                            {ypg != null && <div style={{ fontSize: 9, color: MUTED }}>{ypg} YPG allowed</div>}
                          </div>
                        </div>
                        {why && <div style={{ fontSize: 9, color: MUTED, lineHeight: 1.4, fontStyle: "italic" }}>{why}</div>}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pick Defense vs Opp Offense */}
              {pickDefRanks && (
                <div style={{ background: "rgba(19,35,58,0.03)", borderRadius: 10, padding: "10px 11px",
                  border: "1px solid rgba(19,35,58,0.07)", marginTop: 8 }}>
                  <div style={{ fontSize: 8, fontWeight: 800, color: MUTED, textTransform: "uppercase",
                    letterSpacing: 0.8, marginBottom: 7 }}>{pick.pickTeam} Defense vs {pick.oppTeam} Offense</div>
                  {(["QB", "RB", "WR", "TE"] as const).map(pos => {
                    const rank: number | undefined = (pickDefRanks as any)[pos];
                    const ypg: number | undefined = (pickDefRanks as any)[`${pos}_ypg`];
                    const keys: string[] = (pickDefRanks as any)[`${pos}_keys`] ?? [];
                    return (
                      <div key={pos} style={{ display: "flex", alignItems: "center", justifyContent: "space-between",
                        paddingBottom: 4, marginBottom: 4, borderBottom: pos !== "TE" ? "1px solid rgba(19,35,58,0.05)" : "none" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 10, fontWeight: 900, background: "rgba(19,35,58,0.07)",
                            borderRadius: 5, padding: "2px 6px", color: NAVY }}>{pos}</span>
                          {keys.length > 0 && <span style={{ fontSize: 9, color: MUTED }}>{keys.slice(0, 2).join(", ")}</span>}
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 11, fontWeight: 800, color: defRankColor(rank) }}>{defRankLabel(rank)}</div>
                          {ypg != null && <div style={{ fontSize: 9, color: MUTED }}>{ypg} YPG allowed</div>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Section>
          )}

          {/* Injuries */}
          {((injuries.pickInjuries && injuries.pickInjuries.length > 0) ||
            (injuries.oppInjuries && injuries.oppInjuries.length > 0)) && (
            <Section title="Injury Report" icon="⚠️">
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {injuries.pickInjuries && injuries.pickInjuries.length > 0 && (
                  <div style={{ background: "rgba(239,68,68,0.05)", borderRadius: 10, padding: "8px 11px" }}>
                    <div style={{ fontSize: 9, fontWeight: 800, color: "#dc2626", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 4 }}>
                      {pick.pickTeam} Injuries
                    </div>
                    {injuries.pickInjuries.slice(0, 5).map((inj: string, i: number) => (
                      <div key={i} style={{ fontSize: 10, color: MUTED, padding: "2px 0" }}>• {inj}</div>
                    ))}
                  </div>
                )}
                {injuries.oppInjuries && injuries.oppInjuries.length > 0 && (
                  <div style={{ background: "rgba(239,68,68,0.04)", borderRadius: 10, padding: "8px 11px" }}>
                    <div style={{ fontSize: 9, fontWeight: 800, color: "#6b7280", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 4 }}>
                      Opp Injuries
                    </div>
                    {injuries.oppInjuries.slice(0, 5).map((inj: string, i: number) => (
                      <div key={i} style={{ fontSize: 10, color: MUTED, padding: "2px 0" }}>• {inj}</div>
                    ))}
                  </div>
                )}
              </div>
            </Section>
          )}

          {/* Home Field */}
          {homeField.pickSide && (
            <Section title="Home Field" icon="🏟️">
              <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "10px 12px", display: "flex", flexWrap: "wrap", gap: 16 }}>
                <div>
                  <div style={{ fontSize: 9, color: "#6b7280", textTransform: "uppercase", letterSpacing: 0.8 }}>Playing</div>
                  <div style={{ fontSize: 13, fontWeight: 900, color: NAVY }}>{homeField.pickSide}</div>
                </div>
                {homeField.homeRecord && <div>
                  <div style={{ fontSize: 9, color: "#6b7280", textTransform: "uppercase", letterSpacing: 0.8 }}>Home Record</div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: "#16a34a" }}>{homeField.homeRecord}</div>
                </div>}
                {homeField.roadRecord && <div>
                  <div style={{ fontSize: 9, color: "#6b7280", textTransform: "uppercase", letterSpacing: 0.8 }}>Road Record</div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{homeField.roadRecord}</div>
                </div>}
              </div>
            </Section>
          )}

          {/* Weather */}
          {weather && (
            <Section title="Stadium Weather" icon="🌤️">
              {weather.isDome ? (
                <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "8px 12px" }}>
                  <span style={{ fontSize: 11, color: MUTED }}>🏟️ Dome / Retractable Roof — weather neutral</span>
                </div>
              ) : (
                <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", marginBottom: 6 }}>
                    <div style={{ fontSize: 11, color: MUTED }}>🌡️ <b>{weather.tempF}°F</b></div>
                    <div style={{ fontSize: 11, color: MUTED }}>💨 <b>{weather.windMph}mph {weather.windDir}</b></div>
                    {weather.precipInches > 0 && <div style={{ fontSize: 11, color: MUTED }}>🌧️ <b>{weather.precipInches}"</b></div>}
                    <div style={{ fontSize: 11, color: MUTED }}>☁️ <b>{weather.cloudPct}%</b></div>
                    <div style={{ fontSize: 11, color: MUTED }}>💧 <b>{weather.humidity}%</b></div>
                  </div>
                  <div style={{ fontSize: 10, color: MUTED }}>{weather.description}</div>
                  {weather.windMph >= 15 && (
                    <div style={{ marginTop: 5, fontSize: 10, fontWeight: 700, color: "#dc2626" }}>
                      ⚡ High wind ({weather.windMph}mph) — passing game impact
                    </div>
                  )}
                  {weather.precipInches > 0.1 && (
                    <div style={{ marginTop: 3, fontSize: 10, fontWeight: 700, color: "#dc2626" }}>
                      🌧️ Precipitation — favors rushing game
                    </div>
                  )}
                  {weather.tempF < 32 && (
                    <div style={{ marginTop: 3, fontSize: 10, fontWeight: 700, color: "#3b82f6" }}>
                      ❄️ Freezing temps — ball-handling impact
                    </div>
                  )}
                </div>
              )}
            </Section>
          )}

          {/* Edge Summary / Reasons */}
          <Section title="Edge Summary" icon="📋">
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {(pick.reasons ?? []).map((reason: string, i: number) => {
                const isNeg = /caution|injury|wind|rain|snow|cold|extreme|public heavily/i.test(reason);
                return (
                  <div key={i} style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
                    <div style={{ width: 16, height: 16, borderRadius: 8, flexShrink: 0, marginTop: 1,
                      background: isNeg ? "rgba(239,68,68,0.10)" : "rgba(34,197,94,0.10)",
                      display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {isNeg ? <TrendingDown size={8} style={{ color: "#dc2626" }} /> : <CheckCircle size={8} style={{ color: "#16a34a" }} />}
                    </div>
                    <span style={{ fontSize: 11, color: MUTED, lineHeight: 1.4 }}>{reason}</span>
                  </div>
                );
              })}
            </div>
          </Section>

          {isRunnerUp && (
            <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
              <p style={{ fontSize: 10, color: MUTED, fontStyle: "italic", margin: 0 }}>Runner-up pick — not graded unless primary pick also fires.</p>
            </div>
          )}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <button onClick={handleShare} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 700,
              padding: "6px 14px", borderRadius: 20, border: `1px solid rgba(19,35,58,0.15)`, background: "transparent", cursor: "pointer", color: NAVY }}>
              <Share2 size={12} /> Share Pick
            </button>
            {isOwner && (!pick.result || pick.result === "pending") && onGrade && (
              <>
                <button onClick={() => onGrade(which, "win")} style={{ fontSize: 11, fontWeight: 700, padding: "6px 14px", borderRadius: 20, border: "none", background: "rgba(34,197,94,0.12)", color: "#16a34a", cursor: "pointer" }}>✓ Win</button>
                <button onClick={() => onGrade(which, "loss")} style={{ fontSize: 11, fontWeight: 700, padding: "6px 14px", borderRadius: 20, border: "none", background: "rgba(239,68,68,0.10)", color: "#dc2626", cursor: "pointer" }}>✗ Loss</button>
                <button onClick={() => onGrade(which, "push")} style={{ fontSize: 11, fontWeight: 700, padding: "6px 14px", borderRadius: 20, border: "none", background: "rgba(250,204,21,0.10)", color: "#b8930a", cursor: "pointer" }}>~ Push</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>

    {/* ── NFL Share Modal ── */}
    {showShareModal && (
      <div style={{
        position: "fixed", inset: 0, zIndex: 9999,
        background: "rgba(10,16,28,0.82)", backdropFilter: "blur(4px)",
        display: "flex", alignItems: "flex-start", justifyContent: "center",
        overflowY: "auto", padding: "20px 16px 40px",
      }} onClick={e => { if (e.target === e.currentTarget) setShowShareModal(false); }}>
        <div style={{
          background: BG_COLOR, borderRadius: 22, width: "100%", maxWidth: 420,
          boxShadow: "0 24px 60px rgba(0,0,0,0.40)", overflow: "hidden",
        }}>
          {/* Modal Header */}
          <div style={{ background: NAVY_COLOR, padding: "16px 20px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, background: "rgba(212,168,67,0.2)",
                display: "flex", alignItems: "center", justifyContent: "center" }}>
                {isRunnerUp ? <Star size={17} style={{ color: GOLD_COLOR }} /> : <Trophy size={17} style={{ color: GOLD_COLOR }} />}
              </div>
              <div>
                <div style={{ fontSize: 9, fontWeight: 700, color: "rgba(246,241,231,0.55)", textTransform: "uppercase", letterSpacing: 1 }}>Clubhouse IQ · {sport}</div>
                <div style={{ fontSize: 14, fontWeight: 900, color: BG_COLOR }}>{label}</div>
              </div>
            </div>
            <button onClick={() => setShowShareModal(false)} style={{ background: "rgba(246,241,231,0.12)", border: "none", borderRadius: 10, width: 30, height: 30, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <X size={14} style={{ color: BG_COLOR }} />
            </button>
          </div>

          {/* Pick hero */}
          <div style={{ background: "rgba(212,168,67,0.10)", borderBottom: "1px solid rgba(19,35,58,0.10)", padding: "16px 20px", display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 22, fontWeight: 900, color: NAVY_COLOR, lineHeight: 1.1 }}>{pick.pickTeam}</div>
              <div style={{ fontSize: 11, color: MUTED, marginTop: 3 }}>{pick.awayTeam} @ {pick.homeTeam}</div>
              <div style={{ display: "flex", gap: 8, marginTop: 7, flexWrap: "wrap" }}>
                {pick.pickML != null && <span style={{ fontSize: 11, fontWeight: 700, background: NAVY_COLOR, color: GOLD_COLOR, borderRadius: 8, padding: "3px 9px" }}>ML {mlFmt(pick.pickML)}</span>}
                {pick.spread != null && <span style={{ fontSize: 11, fontWeight: 700, background: "rgba(19,35,58,0.08)", color: NAVY_COLOR, borderRadius: 8, padding: "3px 9px" }}>Spread {spreadFmt(pick.spread)}</span>}
                {pick.total != null && <span style={{ fontSize: 11, fontWeight: 700, background: "rgba(19,35,58,0.08)", color: NAVY_COLOR, borderRadius: 8, padding: "3px 9px" }}>O/U {pick.total}</span>}
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
              <div style={{ fontSize: 36, fontWeight: 900, color: pick.grade === "A" ? "#16a34a" : pick.grade?.startsWith("B") ? "#2563eb" : GOLD_COLOR, lineHeight: 1 }}>{pick.grade}</div>
              <div style={{ fontSize: 11, fontWeight: 700, color: MUTED }}>{pick.score}/100</div>
            </div>
          </div>

          {/* Analysis sections */}
          <div style={{ padding: "14px 20px", display: "flex", flexDirection: "column", gap: 14 }}>

            {/* Sharp Money */}
            {(sharp.sharpScore > 0 || sharp.sharpDirection) && (
              <div>
                <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 7 }}>
                  💰 Sharp Money{sharp.isFallback ? " (Est.)" : ""}
                </div>
                {sharp.isFallback && (
                  <div style={{ background: "rgba(212,168,67,0.08)", borderRadius: 8, padding: "4px 8px", marginBottom: 6, border: "1px solid rgba(212,168,67,0.20)" }}>
                    <span style={{ fontSize: 8, fontWeight: 700, color: GOLD_COLOR }}>⚠️ Est. from market odds &amp; line movement</span>
                  </div>
                )}
                <div style={{ background: "#fff", borderRadius: 12, padding: "10px 13px", border: "1px solid rgba(19,35,58,0.08)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 900, color: sharp.sharpScore >= 65 ? "#16a34a" : NAVY_COLOR }}>{sharp.sharpDirection ?? "Neutral"}</span>
                    <span style={{ fontSize: 18, fontWeight: 900, color: sharp.sharpScore >= 65 ? "#16a34a" : sharp.sharpScore >= 40 ? GOLD_COLOR : "#dc2626" }}>{sharp.sharpScore ?? 0}/100</span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "3px 10px" }}>
                    {sharp.publicBetPct != null && <span style={{ fontSize: 10, color: MUTED }}>Public Bets: <b>{Math.round(sharp.publicBetPct)}%{sharp.isFallback ? " (est.)" : ""}</b></span>}
                    {sharp.publicMoneyPct != null && <span style={{ fontSize: 10, color: MUTED }}>Public Money: <b>{Math.round(sharp.publicMoneyPct)}%{sharp.isFallback ? " (est.)" : ""}</b></span>}
                    {sharp.rlmDetected && <span style={{ fontSize: 10, fontWeight: 700, color: "#dc2626" }}>⚡ RLM: {sharp.rlmSide}</span>}
                    {sharp.pinnacleML != null && <span style={{ fontSize: 10, color: MUTED }}>ML: <b>{mlFmt(sharp.pinnacleML)}</b></span>}
                  </div>
                  {sharp.sharpSignals && sharp.sharpSignals.length > 0 && (
                    <div style={{ marginTop: 7, display: "flex", flexWrap: "wrap", gap: 4 }}>
                      {sharp.sharpSignals.slice(0, 4).map((sig: string, i: number) => (
                        <span key={i} style={{ fontSize: 9, fontWeight: 700, background: "rgba(19,35,58,0.07)", borderRadius: 6, padding: "2px 7px", color: NAVY_COLOR }}>{sig}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Offense vs Defense — Pick Team */}
            {(pickStats.ppg || oppStats.ppg || pickKeyPlayers || oppKeyPlayers) && (
              <div>
                <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 7 }}>🏈 Team Breakdown</div>

                {/* Pick Team Offense */}
                <div style={{ background: "rgba(212,168,67,0.08)", borderRadius: 10, padding: "9px 11px", border: "1px solid rgba(212,168,67,0.18)", marginBottom: 8 }}>
                  <div style={{ fontSize: 9, fontWeight: 800, color: GOLD_COLOR, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 5 }}>{pick.pickTeam} Offense</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2px 10px", marginBottom: pickKeyPlayers ? 6 : 0 }}>
                    {pickStats.ppg != null && <div style={{ fontSize: 10, color: MUTED }}>PPG: <b style={{ color: NAVY_COLOR }}>{pickStats.ppg}</b></div>}
                    {pickStats.passingYpg != null && <div style={{ fontSize: 10, color: MUTED }}>Pass/G: <b style={{ color: NAVY_COLOR }}>{pickStats.passingYpg}</b></div>}
                    {pickStats.rushingYpg != null && <div style={{ fontSize: 10, color: MUTED }}>Rush/G: <b style={{ color: NAVY_COLOR }}>{pickStats.rushingYpg}</b></div>}
                    {pickStats.qbRating && pickStats.qbRating !== "—" && <div style={{ fontSize: 10, color: MUTED }}>QB Rtg: <b style={{ color: NAVY_COLOR }}>{pickStats.qbRating}</b></div>}
                    {pickStats.turnoversGiven != null && <div style={{ fontSize: 10, color: MUTED }}>TOs: <b style={{ color: NAVY_COLOR }}>{pickStats.turnoversGiven}</b></div>}
                    {pickStats.passCompPct && <div style={{ fontSize: 10, color: MUTED }}>Comp%: <b style={{ color: NAVY_COLOR }}>{pickStats.passCompPct}</b></div>}
                  </div>
                  {pickKeyPlayers && (
                    <div style={{ borderTop: "1px solid rgba(212,168,67,0.25)", paddingTop: 5, marginTop: 4, display: "flex", flexWrap: "wrap", gap: "2px 8px" }}>
                      {pickKeyPlayers.qb  && <span style={{ fontSize: 9, color: NAVY_COLOR }}><b style={{ color: GOLD_COLOR }}>QB</b> {pickKeyPlayers.qb}</span>}
                      {pickKeyPlayers.rb  && <span style={{ fontSize: 9, color: NAVY_COLOR }}><b style={{ color: GOLD_COLOR }}>RB</b> {pickKeyPlayers.rb}</span>}
                      {pickKeyPlayers.wr1 && <span style={{ fontSize: 9, color: NAVY_COLOR }}><b style={{ color: GOLD_COLOR }}>WR1</b> {pickKeyPlayers.wr1}</span>}
                      {pickKeyPlayers.wr2 && <span style={{ fontSize: 9, color: NAVY_COLOR }}><b style={{ color: GOLD_COLOR }}>WR2</b> {pickKeyPlayers.wr2}</span>}
                      {pickKeyPlayers.te  && <span style={{ fontSize: 9, color: NAVY_COLOR }}><b style={{ color: GOLD_COLOR }}>TE</b> {pickKeyPlayers.te}</span>}
                    </div>
                  )}
                </div>

                {/* Opponent Offense */}
                <div style={{ background: "rgba(19,35,58,0.04)", borderRadius: 10, padding: "9px 11px", border: "1px solid rgba(19,35,58,0.07)", marginBottom: 8 }}>
                  <div style={{ fontSize: 9, fontWeight: 800, color: "#6b7280", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 5 }}>{pick.oppTeam} Offense</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2px 10px", marginBottom: oppKeyPlayers ? 6 : 0 }}>
                    {oppStats.ppg != null && <div style={{ fontSize: 10, color: MUTED }}>PPG: <b style={{ color: NAVY_COLOR }}>{oppStats.ppg}</b></div>}
                    {oppStats.passingYpg != null && <div style={{ fontSize: 10, color: MUTED }}>Pass/G: <b style={{ color: NAVY_COLOR }}>{oppStats.passingYpg}</b></div>}
                    {oppStats.rushingYpg != null && <div style={{ fontSize: 10, color: MUTED }}>Rush/G: <b style={{ color: NAVY_COLOR }}>{oppStats.rushingYpg}</b></div>}
                    {oppStats.qbRating && oppStats.qbRating !== "—" && <div style={{ fontSize: 10, color: MUTED }}>QB Rtg: <b style={{ color: NAVY_COLOR }}>{oppStats.qbRating}</b></div>}
                    {oppStats.turnoversGiven != null && <div style={{ fontSize: 10, color: MUTED }}>TOs: <b style={{ color: NAVY_COLOR }}>{oppStats.turnoversGiven}</b></div>}
                    {oppStats.passCompPct && <div style={{ fontSize: 10, color: MUTED }}>Comp%: <b style={{ color: NAVY_COLOR }}>{oppStats.passCompPct}</b></div>}
                  </div>
                  {oppKeyPlayers && (
                    <div style={{ borderTop: "1px solid rgba(19,35,58,0.10)", paddingTop: 5, marginTop: 4, display: "flex", flexWrap: "wrap", gap: "2px 8px" }}>
                      {oppKeyPlayers.qb  && <span style={{ fontSize: 9, color: MUTED }}><b style={{ color: NAVY_COLOR }}>QB</b> {oppKeyPlayers.qb}</span>}
                      {oppKeyPlayers.rb  && <span style={{ fontSize: 9, color: MUTED }}><b style={{ color: NAVY_COLOR }}>RB</b> {oppKeyPlayers.rb}</span>}
                      {oppKeyPlayers.wr1 && <span style={{ fontSize: 9, color: MUTED }}><b style={{ color: NAVY_COLOR }}>WR1</b> {oppKeyPlayers.wr1}</span>}
                      {oppKeyPlayers.wr2 && <span style={{ fontSize: 9, color: MUTED }}><b style={{ color: NAVY_COLOR }}>WR2</b> {oppKeyPlayers.wr2}</span>}
                      {oppKeyPlayers.te  && <span style={{ fontSize: 9, color: MUTED }}><b style={{ color: NAVY_COLOR }}>TE</b> {oppKeyPlayers.te}</span>}
                    </div>
                  )}
                </div>

                {/* Positional Matchup — Opp Defense vs Pick Offense */}
                {oppDefRanks && (
                  <div style={{ background: "rgba(19,35,58,0.03)", borderRadius: 10, padding: "9px 11px", border: "1px solid rgba(19,35,58,0.07)", marginBottom: 8 }}>
                    <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>{pick.oppTeam} Def vs {pick.pickTeam}</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 10px" }}>
                      {(["QB", "RB", "WR", "TE"] as const).map(pos => {
                        const rank: number | undefined = (oppDefRanks as any)[pos];
                        const ypg: number | undefined = (oppDefRanks as any)[`${pos}_ypg`];
                        const color = rank == null ? MUTED : rank <= 8 ? "#16a34a" : rank <= 16 ? "#65a30d" : rank <= 24 ? GOLD_COLOR : "#dc2626";
                        const lbl = rank == null ? "—" : rank <= 8 ? "Elite" : rank <= 16 ? "Good" : rank <= 24 ? "Below Avg" : "Weak";
                        return (
                          <div key={pos} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                            <span style={{ fontSize: 9, fontWeight: 800, background: "rgba(19,35,58,0.07)", borderRadius: 4, padding: "1px 5px", color: NAVY_COLOR }}>{pos}</span>
                            <div style={{ textAlign: "right" }}>
                              <div style={{ fontSize: 9, fontWeight: 800, color }}>{lbl}</div>
                              {ypg != null && <div style={{ fontSize: 8, color: MUTED }}>{ypg} YPG</div>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Pick Defense vs Opp Offense */}
                {pickDefRanks && (
                  <div style={{ background: "rgba(19,35,58,0.03)", borderRadius: 10, padding: "9px 11px", border: "1px solid rgba(19,35,58,0.07)" }}>
                    <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>{pick.pickTeam} Def vs {pick.oppTeam}</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 10px" }}>
                      {(["QB", "RB", "WR", "TE"] as const).map(pos => {
                        const rank: number | undefined = (pickDefRanks as any)[pos];
                        const ypg: number | undefined = (pickDefRanks as any)[`${pos}_ypg`];
                        const color = rank == null ? MUTED : rank <= 8 ? "#16a34a" : rank <= 16 ? "#65a30d" : rank <= 24 ? GOLD_COLOR : "#dc2626";
                        const lbl = rank == null ? "—" : rank <= 8 ? "Elite" : rank <= 16 ? "Good" : rank <= 24 ? "Below Avg" : "Weak";
                        return (
                          <div key={pos} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                            <span style={{ fontSize: 9, fontWeight: 800, background: "rgba(19,35,58,0.07)", borderRadius: 4, padding: "1px 5px", color: NAVY_COLOR }}>{pos}</span>
                            <div style={{ textAlign: "right" }}>
                              <div style={{ fontSize: 9, fontWeight: 800, color }}>{lbl}</div>
                              {ypg != null && <div style={{ fontSize: 8, color: MUTED }}>{ypg} YPG</div>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Injuries */}
            {((injuries.pickInjuries?.length > 0) || (injuries.oppInjuries?.length > 0)) && (
              <div>
                <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 7 }}>🩹 Injury Report</div>
                <div style={{ background: "#fff", borderRadius: 12, padding: "10px 13px", border: "1px solid rgba(19,35,58,0.08)", display: "flex", flexDirection: "column", gap: 6 }}>
                  {injuries.pickInjuries?.length > 0 && (
                    <div>
                      <div style={{ fontSize: 9, color: GOLD_COLOR, fontWeight: 800, textTransform: "uppercase", marginBottom: 3 }}>{pick.pickTeam}</div>
                      {injuries.pickInjuries.map((p: string, i: number) => <div key={i} style={{ fontSize: 10, color: MUTED }}>⚠️ {p}</div>)}
                    </div>
                  )}
                  {injuries.oppInjuries?.length > 0 && (
                    <div>
                      <div style={{ fontSize: 9, color: "#6b7280", fontWeight: 800, textTransform: "uppercase", marginBottom: 3 }}>Opponent</div>
                      {injuries.oppInjuries.map((p: string, i: number) => <div key={i} style={{ fontSize: 10, color: MUTED }}>⚠️ {p}</div>)}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Home Field */}
            {homeField.pickSide && (
              <div>
                <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 7 }}>🏟️ Home Field</div>
                <div style={{ background: "#fff", borderRadius: 12, padding: "10px 13px", border: "1px solid rgba(19,35,58,0.08)", display: "flex", gap: 16 }}>
                  <div><div style={{ fontSize: 9, color: MUTED, textTransform: "uppercase" }}>Playing</div><div style={{ fontSize: 13, fontWeight: 900, color: NAVY_COLOR }}>{homeField.pickSide}</div></div>
                  {homeField.homeRecord && <div><div style={{ fontSize: 9, color: MUTED, textTransform: "uppercase" }}>Home</div><div style={{ fontSize: 13, fontWeight: 800, color: "#16a34a" }}>{homeField.homeRecord}</div></div>}
                  {homeField.roadRecord && <div><div style={{ fontSize: 9, color: MUTED, textTransform: "uppercase" }}>Road</div><div style={{ fontSize: 13, fontWeight: 800, color: NAVY_COLOR }}>{homeField.roadRecord}</div></div>}
                </div>
              </div>
            )}

            {/* Weather */}
            {weather && (
              <div>
                <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 7 }}>🌤️ Weather</div>
                <div style={{ background: "#fff", borderRadius: 12, padding: "10px 13px", border: "1px solid rgba(19,35,58,0.08)" }}>
                  {weather.isDome ? (
                    <span style={{ fontSize: 11, color: MUTED }}>🏟️ Dome — weather neutral</span>
                  ) : (
                    <>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", marginBottom: 4 }}>
                        <span style={{ fontSize: 11, color: MUTED }}>🌡️ <b>{weather.tempF}°F</b></span>
                        <span style={{ fontSize: 11, color: MUTED }}>💨 <b>{weather.windMph}mph {weather.windDir}</b></span>
                        {weather.precipInches > 0 && <span style={{ fontSize: 11, color: MUTED }}>🌧️ <b>{weather.precipInches}"</b></span>}
                      </div>
                      <div style={{ fontSize: 10, color: MUTED }}>{weather.description}</div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Edge Summary */}
            <div>
              <div style={{ fontSize: 9, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 7 }}>📋 Edge Summary</div>
              <div style={{ background: "#fff", borderRadius: 12, padding: "10px 13px", border: "1px solid rgba(19,35,58,0.08)", display: "flex", flexDirection: "column", gap: 5 }}>
                {(pick.reasons ?? []).map((reason: string, i: number) => {
                  const isNeg = /caution|injury|weather|wind|rain|snow/i.test(reason);
                  return (
                    <div key={i} style={{ display: "flex", gap: 7, alignItems: "flex-start" }}>
                      <div style={{ width: 16, height: 16, borderRadius: 8,
                        background: isNeg ? "rgba(239,68,68,0.10)" : "rgba(34,197,94,0.10)",
                        display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>
                        <span style={{ fontSize: 9, fontWeight: 900, color: isNeg ? "#dc2626" : "#16a34a" }}>{isNeg ? "✕" : "✓"}</span>
                      </div>
                      <span style={{ fontSize: 11, color: MUTED, lineHeight: 1.4 }}>{reason}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid rgba(19,35,58,0.08)" }}>
              <span style={{ fontSize: 10, color: "#6b7280" }}>clubhouseiqbets@gmail.com</span>
              <span style={{ fontSize: 10, fontWeight: 700, color: GOLD_COLOR }}>Clubhouse IQ 🏈</span>
            </div>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

// ── This Week's NFL Bets — Best Bets filtered to NFL, shown first on End Zone ──
function ThisWeeksNflBets() {
  const { bets, brain, isLoading } = useBestBets();
  const nfl = bets.filter(b => b.sport === "NFL" && b.tier !== "Unverified");
  const unverified = bets.filter(b => b.sport === "NFL" && b.tier === "Unverified").length;
  const [showAll, setShowAll] = useState(false);
  const list = showAll ? nfl : nfl.slice(0, 5);
  return (
    <section data-testid="endzone-this-weeks-bets" style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <p style={{ fontWeight: 900, fontSize: 16, color: NAVY, margin: 0 }}>🎯 This Week's NFL Bets</p>
        <a href="#/best-bets" style={{ fontSize: 12, fontWeight: 700, color: "#3b82f6" }}>All Best Bets →</a>
      </div>
      <p style={{ fontSize: 11.5, color: MUTED, margin: 0 }}>
        Only reviewed bets can be Strong. Weekly projections and player signals are for tracking, not extra bets.{unverified > 0 ? ` ${unverified} signals are unverified.` : ""}
      </p>
      {isLoading ? <p style={{ fontSize: 12, color: MUTED }}>Loading…</p>
        : list.length ? list.map(b => <EdgeCard key={b.id} bet={b} decision={brain.actionFor(b)} compact={b.tier === "Lean"} />)
        : <p style={{ fontSize: 12, color: MUTED }}>PASS · No reviewed NFL bet qualifies right now.</p>}
      {nfl.length > 5 && (
        <button data-testid="endzone-bets-show-all" onClick={() => setShowAll(v => !v)} style={{ alignSelf: "flex-start", fontSize: 12, fontWeight: 700, color: "#3b82f6", background: "none", border: "none", cursor: "pointer", padding: 0 }}>
          {showAll ? "Show top 5" : `Show all ${nfl.length}`}
        </button>
      )}
    </section>
  );
}

function NflTeamProjectionsPanel() {
  const [showProjectionHistory, setShowProjectionHistory] = useState(false);
  const { data, isLoading, error } = useQuery<any>({
    queryKey: ["/api/nfl/pick-of-week"],
    staleTime: 60 * 60 * 1000,
  });
  const games: any[] = data?.games?.length
    ? data.games
    : [data?.primary, data?.runnerUp].filter(Boolean);
  const projectionHistory = Object.values(data?.history ?? {})
    .sort((a: any, b: any) => String(b.week ?? "").localeCompare(String(a.week ?? "")));
  const historicalPicks = projectionHistory.flatMap((entry: any) =>
    ([
      entry.primary ? { ...entry.primary, week: entry.week, slot: "#1 Pick" } : null,
      entry.runnerUp ? { ...entry.runnerUp, week: entry.week, slot: "#2 Pick" } : null,
    ]).filter(Boolean)
  ) as any[];
  const correctPicks = historicalPicks.filter(p => p.result === "win").length;
  const wrongPicks = historicalPicks.filter(p => p.result === "loss").length;
  const pendingPicks = historicalPicks.filter(p => !p.result || p.result === "pending").length;
  const gradedPicks = correctPicks + wrongPicks;
  const projectionAccuracy = gradedPicks > 0 ? Math.round((correctPicks / gradedPicks) * 100) : null;

  return (
    <div style={{ marginTop: 4, marginBottom: 8 }}>
      <div style={{ background: NAVY, borderRadius: "14px 14px 0 0", padding: "12px 16px", color: BG_COLOR }}>
        <div style={{ fontSize: 14, fontWeight: 900 }}>Team Win Projections</div>
        <div style={{ fontSize: 10, opacity: 0.68, marginTop: 2 }}>
          Every weekly game ranked by 10,000 simulations using sportsbook main lines
        </div>
      </div>
      <div style={{ border: "1px solid rgba(19,35,58,0.10)", borderTop: "none", borderRadius: "0 0 14px 14px", padding: 8, background: "#fff" }}>
        {isLoading && <div style={{ padding: 18, textAlign: "center", fontSize: 12, color: MUTED }}>Running weekly simulations…</div>}
        {error && <div style={{ padding: 18, textAlign: "center", fontSize: 12, color: "#dc2626" }}>Team projections are temporarily unavailable.</div>}
        {!isLoading && !error && games.length === 0 && (
          <div style={{ padding: 18, textAlign: "center", fontSize: 12, color: MUTED }}>Main sportsbook lines have not been posted yet.</div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {games.map((game, index) => (
            <NflPickCard
              key={`${game.awayTeam}-${game.homeTeam}`}
              pick={{ ...game, result: "pending" }}
              label={index === 0 ? "#1 Most likely" : index === 1 ? "#2 Most likely" : `Game #${index + 1}`}
              isRunnerUp={index > 0}
              hidePending
            />
          ))}
        </div>
        {games.length > 0 && (
          <div style={{ fontSize: 9, color: MUTED, textAlign: "center", marginTop: 10 }}>
            Main-market lines only · {games[0]?.analysis?.market?.source ?? "professional sportsbook"} · Updated hourly
          </div>
        )}

        <div style={{ marginTop: 14, borderTop: "1px solid rgba(19,35,58,0.10)", paddingTop: 12 }}>
          <button
            onClick={() => setShowProjectionHistory(v => !v)}
            style={{
              width: "100%", border: "none", background: "transparent", padding: 0, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "space-between", color: NAVY,
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 900 }}>
              <BarChart2 size={14} style={{ color: GOLD_COLOR }} />
              Projection History
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 10, fontWeight: 800, color: MUTED }}>
              {gradedPicks > 0 ? `${correctPicks} correct · ${wrongPicks} wrong` : "No graded picks yet"}
              {showProjectionHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </span>
          </button>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6, marginTop: 10 }}>
            {[
              { label: "Correct", value: correctPicks, color: "#15803d", bg: "rgba(22,163,74,0.08)" },
              { label: "Wrong", value: wrongPicks, color: "#b91c1c", bg: "rgba(220,38,38,0.07)" },
              { label: "Accuracy", value: projectionAccuracy === null ? "—" : `${projectionAccuracy}%`, color: NAVY, bg: "rgba(19,35,58,0.06)" },
              { label: "Pending", value: pendingPicks, color: "#92400e", bg: "rgba(212,168,67,0.10)" },
            ].map(stat => (
              <div key={stat.label} style={{ borderRadius: 9, padding: "8px 5px", textAlign: "center", background: stat.bg }}>
                <div style={{ fontSize: 15, lineHeight: 1, fontWeight: 900, color: stat.color }}>{stat.value}</div>
                <div style={{ fontSize: 8, marginTop: 4, fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.5, color: MUTED }}>{stat.label}</div>
              </div>
            ))}
          </div>

          {showProjectionHistory && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
              {historicalPicks.length === 0 && (
                <div style={{ padding: "12px 8px", textAlign: "center", fontSize: 11, color: MUTED }}>
                  Weekly results will appear here after projections are saved.
                </div>
              )}
              {historicalPicks.map((pick, index) => {
                const isWin = pick.result === "win";
                const isLoss = pick.result === "loss";
                return (
                  <div
                    key={`${pick.week}-${pick.slot}-${index}`}
                    style={{
                      display: "grid", gridTemplateColumns: "70px minmax(0, 1fr) auto", alignItems: "center", gap: 8,
                      border: "1px solid rgba(19,35,58,0.08)", borderRadius: 9, padding: "8px 9px",
                      background: isWin ? "rgba(22,163,74,0.035)" : isLoss ? "rgba(220,38,38,0.03)" : "#fff",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 9, fontWeight: 900, color: NAVY }}>{pick.week}</div>
                      <div style={{ fontSize: 8, color: MUTED, marginTop: 2 }}>{pick.slot}</div>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: NAVY, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {pick.pickTeam}
                      </div>
                      <div style={{ fontSize: 8, color: MUTED, marginTop: 2 }}>vs. {pick.oppTeam}</div>
                    </div>
                    <span style={{
                      minWidth: 55, textAlign: "center", borderRadius: 12, padding: "4px 7px",
                      fontSize: 9, fontWeight: 900, textTransform: "uppercase",
                      color: isWin ? "#15803d" : isLoss ? "#b91c1c" : "#92400e",
                      background: isWin ? "rgba(22,163,74,0.10)" : isLoss ? "rgba(220,38,38,0.09)" : "rgba(212,168,67,0.12)",
                    }}>
                      {isWin ? "Correct" : isLoss ? "Wrong" : "Pending"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function NflPickOfWeekPanel() {
  const [showHistory, setShowHistory] = useState(false);
  const { isOwner } = useAuth();
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery<any>({
    queryKey: ["/api/nfl/pick-of-week"],
    staleTime: 60 * 60 * 1000,
    // Locked selections can still change from pending to graded.
    refetchInterval: (query) => (query.state.data?.locked ? 60_000 : 60 * 60 * 1000),
  });
  const isPickLocked = data?.locked === true;

  const gradeMutation = useMutation({
    mutationFn: ({ week, result, which }: any) =>
      fetch("/api/nfl/pick-of-week/grade", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week, result, which }) }).then(r => r.json()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/nfl/pick-of-week"] }),
  });

  const history: Record<string, any> = data?.history ?? {};
  const histEntries = Object.values(history).sort((a: any, b: any) => b.week > a.week ? 1 : -1);
  const wins   = histEntries.filter((e: any) => e.primary?.result === "win").length;
  const losses = histEntries.filter((e: any) => e.primary?.result === "loss").length;
  const graded = wins + losses;
  const pct    = graded > 0 ? Math.round((wins / graded) * 100) : null;

  return (
    <div style={{ background: BG_COLOR, borderRadius: 16, border: "1px solid rgba(19,35,58,0.10)", overflow: "hidden" }}>
      {/* Header */}
      <div style={{ background: NAVY, padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Trophy size={15} style={{ color: GOLD_COLOR }} />
          <span style={{ fontSize: 14, fontWeight: 900, color: BG_COLOR }}>NFL Pick of the Week</span>
          {data?.week && <span style={{ fontSize: 10, color: "rgba(246,241,231,0.55)", marginLeft: 4 }}>{data.week}</span>}
          {isPickLocked && (
            <span style={{ fontSize: 9, fontWeight: 800, color: "#fbbf24", background: "rgba(251,191,36,0.15)",
              border: "1px solid rgba(251,191,36,0.3)", borderRadius: 8, padding: "2px 7px", letterSpacing: 0.5 }}>
              🔒 LOCKED
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {graded > 0 && (
            <span style={{ fontSize: 11, fontWeight: 800, color: pct !== null && pct >= 60 ? "#4ade80" : pct !== null && pct >= 40 ? "#fbbf24" : "#f87171" }}>
              {wins}W-{losses}L{pct !== null ? ` (${pct}%)` : ""}
            </span>
          )}
          <button onClick={() => setShowHistory(h => !h)}
            style={{ fontSize: 10, fontWeight: 700, color: "rgba(246,241,231,0.7)", background: "rgba(246,241,231,0.08)",
              border: "none", borderRadius: 12, padding: "4px 10px", cursor: "pointer" }}>
            {showHistory ? "Hide History" : "History"}
          </button>
        </div>
      </div>
      {isPickLocked && (
        <div style={{ background: "rgba(251,191,36,0.07)", borderBottom: "1px solid rgba(251,191,36,0.15)",
          padding: "6px 16px", display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 11 }}>🔒</span>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#92400e" }}>Pick locked — within 15 min of kickoff. No further updates.</span>
        </div>
      )}

      <div style={{ padding: 14 }}>
        {isLoading && (
          <div style={{ textAlign: "center", padding: "24px 0", color: MUTED, fontSize: 13 }}>Analyzing this week's NFL slate…</div>
        )}
        {error && (
          <div style={{ textAlign: "center", padding: "16px 0", color: "#dc2626", fontSize: 12 }}>Unable to load pick — try again shortly.</div>
        )}
        {!isLoading && !error && !data?.primary && (
          <div style={{ textAlign: "center", padding: "16px 0", color: MUTED, fontSize: 12 }}>No NFL lines posted yet for this week.</div>
        )}

        {/* Primary pick */}
        {data?.primary && (
          <div style={{ marginBottom: 10 }}>
            <NflPickCard
              pick={{ ...data.primary, result: history[data.week]?.primary?.result ?? "pending" }}
              label="Pick of the Week"
              isOwner={isOwner}
              onGrade={(which, result) => gradeMutation.mutate({ week: data.week, result, which })}
            />
          </div>
        )}

        {/* Runner-up */}
        {data?.runnerUp && (
          <NflPickCard
            pick={{ ...data.runnerUp, result: history[data.week]?.runnerUp?.result ?? "pending" }}
            label="Runner-Up"
            isRunnerUp
            isOwner={isOwner}
            onGrade={(which, result) => gradeMutation.mutate({ week: data.week, result, which })}
          />
        )}

        {/* Footer */}
        {data?.gamesAnalyzed > 0 && (
          <p style={{ fontSize: 10, color: MUTED, marginTop: 10, textAlign: "center" }}>
            {data.gamesAnalyzed} games analyzed · {data.liveData ? "Live odds" : "Pre-season data"} · {data.fetchedAt ? new Date(data.fetchedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }) + " CT" : ""}
          </p>
        )}

        {/* History */}
        {showHistory && (
          <div style={{ marginTop: 14, borderTop: "1px solid rgba(19,35,58,0.08)", paddingTop: 12 }}>
            <p style={{ fontSize: 11, fontWeight: 800, color: NAVY, marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.8 }}>Historical Picks</p>
            {histEntries.length === 0 && <p style={{ fontSize: 11, color: MUTED }}>No historical picks yet — picks accumulate each week.</p>}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {histEntries.map((entry: any) => {
                const mergePick = (p: any, which: "primary" | "runnerUp") =>
                  p ? { ...p, result: entry[which]?.result ?? "pending" } : null;
                const histPrimary = mergePick(entry.primary, "primary");
                const histRunnerUp = mergePick(entry.runnerUp, "runnerUp");
                return (
                  <div key={entry.week} style={{ borderRadius: 12, border: "1px solid rgba(19,35,58,0.10)", overflow: "hidden" }}>
                    {histPrimary && (
                      <NflPickCard
                        pick={histPrimary}
                        label={`${entry.week} — Primary`}
                        isRunnerUp={false}
                        isOwner={isOwner}
                        sport="NFL"
                        onGrade={(which, result) => gradeMutation.mutate({ week: entry.week, result, which })}
                      />
                    )}
                    {histRunnerUp && (
                      <div style={{ borderTop: "1px solid rgba(19,35,58,0.07)" }}>
                        <NflPickCard
                          pick={histRunnerUp}
                          label={`${entry.week} — Runner-Up`}
                          isRunnerUp={true}
                          isOwner={isOwner}
                          sport="NFL"
                          onGrade={(which, result) => gradeMutation.mutate({ week: entry.week, result, which })}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function EndZone() {
  const { user } = useAuth();
  const [showTeamProjections, setShowTeamProjections] = useState(false);
  const queryClient = useQueryClient();

  const pickWeek = window.location.hash === "#/brain/tool/pick-of-week";
  const [activeTab, setActiveTab] = useState<"projections" | "news" | "radar" | "draftlab">(
    ["#/endzone/draftlab", "#/brain/tool/draftlab"].includes(window.location.hash) ? "draftlab" : pickWeek ? "radar" : "projections"
  );
  const [slate, setSlate] = useState("week");
  const [market, setMarket] = useState("all");
  const [minEdge, setMinEdge] = useState(0);
  const [teamFilter, setTeamFilter] = useState("");
  const [selectedProp, setSelectedProp] = useState<PropRow | null>(null);
  const [newsQuery, setNewsQuery] = useState("");
  const [newsQueryDebounced, setNewsQueryDebounced] = useState("");
  const [newsSort, setNewsSort] = useState<"recent" | "popular">("recent");
  const [lockedPick, setLockedPick] = useState<any>(null);
  const [radarPanel, setRadarPanel] = useState<"waiver" | "snaps" | "handcuffs" | "matchup" | "betting" | "fantasy" | "pickweek">(pickWeek ? "pickweek" : "waiver");

  // Debounce news query
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setNewsQueryDebounced(newsQuery), 400);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [newsQuery]);

  // ── API queries ──
  const { data: propsData, isLoading: propsLoading, refetch: refetchProps } = useQuery({
    queryKey: ["/api/nfl/props", slate, market, minEdge, teamFilter],
    queryFn: () =>
      fetch(`/api/nfl/props?slate=${slate}&market=${encodeURIComponent(market)}&minEdge=${minEdge}&team=${encodeURIComponent(teamFilter)}`)
        .then(r => r.json()),
    staleTime: 15 * 60 * 1000,
  });

  const { data: streakData } = useQuery<StreakData>({
    queryKey: ["/api/nfl/streak"],
    queryFn: () => apiRequest("GET", "/api/nfl/streak").then(r => r.json()),
    staleTime: 30 * 1000,
    enabled: !!user, // streak is per-user; skip the call (and the 401) for signed-out visitors
    retry: false,
  });

  const { data: newsData, isLoading: newsLoading, refetch: refetchNews } = useQuery({
    queryKey: ["/api/nfl/news", newsQueryDebounced, newsSort],
    queryFn: () =>
      fetch(`/api/nfl/news?q=${encodeURIComponent(newsQueryDebounced)}&sort=${newsSort}&limit=30`).then(r => r.json()),
    // Always fetch — no query required; default feed shows fantasy-relevant news
    staleTime: 5 * 60 * 1000,
  });

  const { data: waiverData, isLoading: waiverLoading } = useQuery({
    queryKey: ["/api/nfl/waiver-radar"],
    queryFn: () => fetch("/api/nfl/waiver-radar").then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });
  const { data: snapData, isLoading: snapLoading } = useQuery({
    queryKey: ["/api/nfl/snap-trends"],
    queryFn: () => fetch("/api/nfl/snap-trends").then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });
  const { data: handcuffData, isLoading: handcuffLoading } = useQuery({
    queryKey: ["/api/nfl/handcuffs"],
    queryFn: () => fetch("/api/nfl/handcuffs").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
  });
  const { data: matchupData, isLoading: matchupLoading } = useQuery({
    queryKey: ["/api/nfl/matchup-heatmap"],
    queryFn: () => fetch("/api/nfl/matchup-heatmap").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
  });

  const { data: lineMovementData } = useQuery({
    queryKey: ["/api/nfl/line-movement"],
    queryFn: () => fetch("/api/nfl/line-movement").then(r => r.json()),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  });

  const { data: injuryImpactData } = useQuery({
    queryKey: ["/api/nfl/injury-impact"],
    queryFn: () => fetch("/api/nfl/injury-impact").then(r => r.json()),
    staleTime: 10 * 60 * 1000,
  });

  const { data: weatherData } = useQuery({
    queryKey: ["/api/nfl/weather"],
    queryFn: () => fetch("/api/nfl/weather").then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const { data: firstHalfData } = useQuery({
    queryKey: ["/api/nfl/first-half"],
    queryFn: () => fetch("/api/nfl/first-half").then(r => r.json()),
    staleTime: 15 * 60 * 1000,
  });

  const { data: gameScriptData } = useQuery({
    queryKey: ["/api/nfl/game-script"],
    queryFn: () => fetch("/api/nfl/game-script").then(r => r.json()),
    staleTime: 15 * 60 * 1000,
  });

  const { data: redZoneData } = useQuery({
    queryKey: ["/api/nfl/red-zone"],
    queryFn: () => fetch("/api/nfl/red-zone").then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const { data: dvpSplitsData } = useQuery({
    queryKey: ["/api/nfl/dvp-splits"],
    queryFn: () => fetch("/api/nfl/dvp-splits").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
  });

  const { data: playoffGraderData } = useQuery({
    queryKey: ["/api/nfl/playoff-grader"],
    queryFn: () => fetch("/api/nfl/playoff-grader").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
  });

  const { data: adpValueData } = useQuery({
    queryKey: ["/api/nfl/adp-value"],
    queryFn: () => fetch("/api/nfl/adp-value").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
  });

  const { data: byeWeekData } = useQuery({
    queryKey: ["/api/nfl/bye-weeks"],
    queryFn: () => fetch("/api/nfl/bye-weeks").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
  });

  const { data: streamingDSTData } = useQuery({
    queryKey: ["/api/nfl/streaming-dst"],
    queryFn: () => fetch("/api/nfl/streaming-dst").then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const [ssPlayer1, setSsPlayer1] = useState("");
  const [ssPlayer2, setSsPlayer2] = useState("");
  const [ssResult, setSsResult] = useState<any>(null);
  const [ssLoading, setSsLoading] = useState(false);



  const lockPickMutation = useMutation({
    mutationFn: (pick: any) => apiRequest("POST", "/api/nfl/lock-pick", pick).then(r => r.json()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/nfl/streak"] });
    },
  });

  const handleLock = (prop: PropRow) => {
    setLockedPick(prop);
    lockPickMutation.mutate({
      propId: prop.id,
      playerName: prop.player,
      team: prop.team,
      market: prop.market,
      line: prop.line,
      pickSide: prop.pickSide,
      modelPct: prop.modelPct,
      bookPct: prop.bookPct,
      edge: prop.edge,
      confidence: prop.confidence,
    });
  };

  const rows: PropRow[] = propsData?.rows ?? [];
  const hasData = rows.length > 0;

  const SLATES = ["Week", "Sunday", "MNF", "TNF", "Today"];
  const MARKETS = ["All", "Anytime TD", "Rush Yds", "Rec Yds", "Receptions", "Pass Yds"];

  return (
    <div style={{ background: BG_COLOR, minHeight: "100vh", paddingBottom: 40 }}>
      {/* ── Page header ── */}
      <div style={{ background: NAVY, padding: "20px 20px 0" }}>
        <div style={{ maxWidth: 900, margin: "0 auto" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
            <div>
              <p style={{ fontSize: 11, fontWeight: 700, color: GOLD_COLOR, letterSpacing: "0.1em", textTransform: "uppercase" }}>Clubhouse IQ</p>
              <h1 className="ciq-title-play" style={{ fontWeight: 900, fontSize: 24, color: BG_COLOR, lineHeight: 1.1, marginTop: 2 }}><PlayMark sport="NFL" compact dark/> End Zone</h1>
              <p style={{ fontSize: 12, color: "rgba(246,241,231,0.55)", marginTop: 3 }}>NFL Decision Engine</p>
            </div>
            <button
              onClick={() => refetchProps()}
              style={{ background: "rgba(246,241,231,0.10)", border: "none", borderRadius: 10, padding: "8px 10px", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, color: BG_COLOR }}
            >
              <RefreshCw size={14} />
              <span style={{ fontSize: 12, fontWeight: 600 }}>Refresh</span>
            </button>
          </div>

          {/* Tabs */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", maxWidth: 520 }}>
            {([["projections", "Projections"], ["news", "News"], ["radar", "Radar"], ["draftlab", "Draft Lab"]] as const).map(([tab, label]) => (
              <button
                key={tab}
                data-testid={`endzone-tab-${tab}`}
                aria-pressed={activeTab === tab}
                onClick={() => {
                  setActiveTab(tab);
                  if (!window.location.hash.startsWith("#/brain/tool/") && (tab === "draftlab" || window.location.hash === "#/endzone/draftlab")) {
                    history.replaceState(history.state, "", tab === "draftlab" ? "#/endzone/draftlab" : "#/endzone");
                  }
                }}
                style={{
                  padding: "10px 2px", background: "transparent", border: "none", cursor: "pointer", whiteSpace: "nowrap",
                  fontWeight: 800, fontSize: 12, color: activeTab === tab ? GOLD_COLOR : "rgba(246,241,231,0.55)",
                  borderBottom: activeTab === tab ? `2px solid ${GOLD_COLOR}` : "2px solid transparent",
                  transition: "all 0.15s",
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Content ── */}
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "0 16px" }}>

        {/* ════ TAB 1: Projections ════ */}
        {activeTab === "projections" && (
          <div>
            <div className="ciq-options flex gap-2 py-2 text-sm font-bold">
              <button className="flex-1 rounded-xl bg-white border min-h-11"
                onClick={() => document.getElementById("nfl-props")?.scrollIntoView()}>Player props</button>
              <button className="flex-1 rounded-xl bg-white border min-h-11"
                aria-expanded={showTeamProjections} data-testid="endzone-team-projections-toggle"
                onClick={() => setShowTeamProjections(v => !v)}>
                {showTeamProjections ? "Hide games" : "Week’s games"}
              </button>
            </div>
            {hasData && <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Matchups with props">
              {Array.from(new Set(rows.filter(r => r.team && r.opponent).map(r => [r.team, r.opponent].sort().join(" vs ")))).map(game =>
                <span className="shrink-0 rounded-lg border bg-white p-2 text-xs font-semibold" key={game}>{game}</span>)}
            </div>}
            {showTeamProjections && <NflTeamProjectionsPanel />}
            <details className="bg-white border rounded-xl mb-2">
              <summary className="cursor-pointer min-h-11 flex items-center px-3 text-sm font-bold" style={{ color: NAVY }}>This week’s NFL bets</summary>
              <ThisWeeksNflBets />
            </details>
            <details id="nfl-edges" className="bg-white border rounded-xl mb-3 scroll-mt-16">
              <summary className="cursor-pointer min-h-11 flex items-center px-3 text-sm font-bold" style={{ color: NAVY }}>Matchup edges</summary>
              <TodaysEdges limit={16} />
            </details>
            <div id="nfl-props" className="scroll-mt-16 mb-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-black" style={{ color: NAVY }}>Player props</h2>
                <button className="text-xs font-bold min-h-11 px-2" onClick={() => {
                  setSlate("week"); setMarket("all"); setMinEdge(0); setTeamFilter("");
                }}>Reset filters</button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 items-center">
                <div className="col-span-full grid w-full grid-cols-5 gap-1 bg-white rounded-lg p-1">
                  {SLATES.map(s => (
                    <button
                      key={s}
                      aria-pressed={slate === s.toLowerCase()} onClick={() => setSlate(s.toLowerCase())}
                      style={{
                        minHeight: 44, padding: "5px 0", borderRadius: 7, border: "none", cursor: "pointer", fontSize: 12, fontWeight: 700,
                        background: slate === s.toLowerCase() ? NAVY : "transparent",
                        color: slate === s.toLowerCase() ? BG_COLOR : MUTED,
                        transition: "all 0.12s",
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>

                {/* Market filter */}
                <select
                  aria-label="Prop market" className="min-h-11 min-w-0" value={market}
                  onChange={e => setMarket(e.target.value)}
                  style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid rgba(19,35,58,0.15)", background: "#fff", fontSize: 12, fontWeight: 600, color: NAVY, cursor: "pointer" }}
                >
                  {MARKETS.map(m => <option key={m} value={m.toLowerCase()}>{m}</option>)}
                </select>

                {/* Min edge */}
                <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#fff", borderRadius: 8, padding: "5px 10px", border: "1px solid rgba(19,35,58,0.12)" }}>
                  <span className="text-xs font-bold">Min edge</span>
                  <input
                    aria-label="Minimum edge" className="min-w-0 min-h-8" type="number"
                    min={0}
                    max={30}
                    step={1}
                    value={minEdge}
                    onChange={e => setMinEdge(Number(e.target.value))}
                    style={{ width: 44, border: "none", fontSize: 12, fontWeight: 700, color: NAVY, background: "transparent", outline: "none" }}
                  />
                  <span style={{ fontSize: 11, color: MUTED }}>%</span>
                </div>

                {/* Team filter */}
                <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#fff", borderRadius: 8, padding: "5px 10px", border: "1px solid rgba(19,35,58,0.12)" }}>
                  <Filter size={13} color={MUTED} />
                  <input
                    type="text"
                    className="min-h-8 min-w-0" placeholder="Team..."
                    value={teamFilter}
                    onChange={e => setTeamFilter(e.target.value)}
                    style={{ width: 70, border: "none", fontSize: 12, fontWeight: 600, color: NAVY, background: "transparent", outline: "none" }}
                  />
                  {teamFilter && (
                    <button onClick={() => setTeamFilter("")} style={{ background: "none", border: "none", cursor: "pointer", display: "flex", padding: 0 }}>
                      <X size={12} color={MUTED} />
                    </button>
                  )}
                </div>
              </div>
            </div>


            {/* Loading */}
            {propsLoading && (
              <div style={{ textAlign: "center", padding: "40px 0", color: MUTED }}>
                <RefreshCw size={24} style={{ animation: "spin 1s linear infinite", margin: "0 auto 10px", display: "block" }} />
                <p style={{ fontSize: 13, fontWeight: 600 }}>Loading projections…</p>
              </div>
            )}

            {/* Off-season or empty */}
            {!propsLoading && !hasData && <OffSeasonCard />}

            {/* Props table */}
            {!propsLoading && hasData && (
              <>
              <p className="text-xs text-slate-700 font-semibold">Player projections only. PASS for new bets unless the exact offer qualifies in Best Bets.</p>
              <AnalysisInfo
                title="How projections are graded"
                items={[
                  { label: "Pick", desc: "The model side at this line, not an instruction to buy." },
                  { label: "Model %", desc: "An estimate for the displayed side from recent games and the posted line." },
                  { label: "Book %", desc: "Market estimate, not the break-even rate. Open the player to check the actual price." },
                  { label: "Edge %", desc: "Model minus market in percentage points. This gap alone cannot establish a profitable bet." },
                  { label: "Confidence", desc: "Tracking, Medium and Thin describe exploratory signals. Strong is reserved for reviewed strategies on Best Bets." },
                  { label: "Recent avg", desc: "Recent game performance can shift sharply when one game is unusual." },
                ]}
              />
              <PropsTable
                rows={rows}
                onSelect={setSelectedProp}
                lockedPick={lockedPick}
                onLock={handleLock}
              />
              </>
            )}

            <details className="mt-4 bg-white border rounded-xl">
              <summary className="cursor-pointer min-h-11 flex items-center px-3 text-sm font-bold" style={{ color: NAVY }}>Prop results and streak</summary>
              <PropsTrackRecord />
            <div style={{ marginTop: 24 }}>
              <p style={{ fontWeight: 800, fontSize: 14, color: NAVY, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                <Trophy size={16} color={GOLD_COLOR} /> Streak Tracker
              </p>
              <StreakTracker data={streakData} />
            </div>
            </details>
          </div>
        )}

        {/* ════ TAB 2: Fantasy News ════ */}
        {activeTab === "news" && (
          <div style={{ marginTop: 20 }}>
            {/* Pre-season notice */}
            <div style={{ background: "rgba(212,168,67,0.10)", border: "1px solid rgba(212,168,67,0.30)", borderRadius: 10, padding: "8px 14px", marginBottom: 12, display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 13 }}>📰</span>
              <span style={{ fontSize: 12, color: "#92680a", fontWeight: 600 }}>Showing NFL news relevant to the upcoming 2026 season — free agency, training camp, and depth chart updates.</span>
            </div>

            {/* ── Search + Sort controls ── */}
            <div style={{ display: "flex", gap: 10, marginBottom: 12, alignItems: "center" }}>
              {/* Search bar */}
              <div style={{ position: "relative", flex: 1 }}>
                <Search size={15} color={MUTED} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
                <input
                  type="text"
                  placeholder="Filter by player or team…"
                  value={newsQuery}
                  onChange={e => setNewsQuery(e.target.value)}
                  style={{
                    width: "100%", paddingLeft: 38, paddingRight: newsQuery ? 36 : 12,
                    paddingTop: 10, paddingBottom: 10,
                    borderRadius: 10, border: "1px solid rgba(19,35,58,0.15)", background: "#fff",
                    fontSize: 13, fontWeight: 500, color: NAVY, outline: "none", boxSizing: "border-box",
                  }}
                />
                {newsQuery && (
                  <button
                    onClick={() => setNewsQuery("")}
                    style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", display: "flex", padding: 2 }}
                  >
                    <X size={14} color={MUTED} />
                  </button>
                )}
              </div>

              {/* Sort toggle */}
              <div style={{ display: "flex", borderRadius: 10, border: "1px solid rgba(19,35,58,0.15)", overflow: "hidden", flexShrink: 0 }}>
                {(["recent", "popular"] as const).map(s => (
                  <button
                    key={s}
                    aria-pressed={newsSort === s} onClick={() => setNewsSort(s)}
                    style={{
                      padding: "9px 13px",
                      fontSize: 12,
                      fontWeight: 700,
                      border: "none",
                      cursor: "pointer",
                      background: newsSort === s ? NAVY : "#fff",
                      color: newsSort === s ? BG_COLOR : MUTED,
                      transition: "all 0.15s",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {s === "recent" ? "🕐 Recent" : "⭐ Top"}
                  </button>
                ))}
              </div>

              {/* Refresh */}
              <button
                onClick={() => refetchNews()}
                style={{ background: "none", border: "1px solid rgba(19,35,58,0.15)", borderRadius: 10, padding: "9px 10px", cursor: "pointer", display: "flex", alignItems: "center", flexShrink: 0 }}
                title="Refresh news"
              >
                <RefreshCw size={14} color={MUTED} style={newsLoading ? { animation: "spin 1s linear infinite" } : {}} />
              </button>
            </div>

            {/* ── Source + count summary ── */}
            <AnalysisInfo
              title="How news is ranked & filtered"
              items={[
                { label: "Sources", desc: "ESPN, CBS Sports, FantasyPros, NFL.com, Sleeper, and Yahoo Fantasy. Each card is tagged with its source." },
                { label: "Relevance score", desc: "Each headline is scored for fantasy/betting relevance. Injury, activation, and trade items score higher. Minimum threshold of 3 to appear." },
                { label: "Sort modes", desc: "Most Recent sorts by publish time. Most Relevant ranks by relevance score — injury reports and lineup changes appear first." },
                { label: "Player tags", desc: "Named players detected in the headline are shown as chips below each card for quick scanning." },
                { label: "Status badges", desc: "🚑 Injury · ✅ Activated · 🔄 Trade/Move · ⛔ Suspended — auto-detected from headline keywords." },
              ]}
            />
            {!newsLoading && newsData?.articles?.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <p style={{ fontSize: 11, color: MUTED, fontWeight: 600 }}>
                  {newsQueryDebounced ? `${newsData.articles.length} results for "${newsQueryDebounced}"` : `${newsData.articles.length} fantasy-relevant stories`}
                </p>
                <p style={{ fontSize: 11, color: MUTED }}>
                  Updated {newsData.cachedAt ? new Date(newsData.cachedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "just now"}
                </p>
              </div>
            )}

            {/* ── Loading ── */}
            {newsLoading && (
              <div style={{ textAlign: "center", padding: "36px 0", color: MUTED }}>
                <RefreshCw size={20} style={{ animation: "spin 1s linear infinite", margin: "0 auto 8px", display: "block" }} />
                <p style={{ fontSize: 13 }}>Loading fantasy news…</p>
              </div>
            )}

            {/* ── News cards ── */}
            {!newsLoading && newsData?.articles?.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {(newsData.articles as NewsItem[]).map((item, i) => (
                  <NewsCard key={(item as any).url ?? i} item={item} />
                ))}
              </div>
            )}

            {/* ── No results (search) ── */}
            {!newsLoading && newsQueryDebounced && newsData?.articles?.length === 0 && (
              <div style={{ textAlign: "center", padding: "40px 20px", color: MUTED }}>
                <AlertCircle size={28} style={{ margin: "0 auto 10px", display: "block", opacity: 0.4 }} />
                <p style={{ fontWeight: 700, color: NAVY, marginBottom: 4 }}>No news found for "{newsQueryDebounced}"</p>
                <p style={{ fontSize: 13 }}>Try a different player name or clear the filter to see all news.</p>
              </div>
            )}

            {/* ── Empty (no data at all) ── */}
            {!newsLoading && !newsData?.articles?.length && !newsQueryDebounced && (
              <div style={{ textAlign: "center", padding: "48px 20px", color: MUTED }}>
                <Newspaper size={36} style={{ margin: "0 auto 12px", display: "block", opacity: 0.35 }} />
                <p style={{ fontWeight: 700, fontSize: 14, color: NAVY, marginBottom: 4 }}>No news available</p>
                <p style={{ fontSize: 13 }}>Tap refresh to try again.</p>
              </div>
            )}
          </div>
        )}

        {/* ════ TAB 3: Radar ════ */}
        {activeTab === "draftlab" && (
          <div style={{ marginTop: 14 }}>
            <DraftLabTab />
          </div>
        )}

        {activeTab === "radar" && (
          <div style={{ marginTop: 20 }}>
            {/* Live data notice banner */}
            <div style={{ background: "rgba(212,168,67,0.10)", border: "1px solid rgba(212,168,67,0.30)", borderRadius: 10, padding: "8px 14px", marginBottom: 14, display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 14 }}>🏈</span>
              <span style={{ fontSize: 12, color: "#92680a", fontWeight: 600 }}>
                <b>Live Fantasy Analysis</b> — Panels below use real, currently-rostered players. Team assignments update live via Sleeper roster data. Betting Edge panels activate once real game lines are posted for that matchup.
              </span>
            </div>
            <label className="block mb-4 text-xs font-bold">Radar tool
              <select className="block mt-1 w-full bg-white border p-3 rounded-xl text-sm" value={radarPanel}
                onChange={event => setRadarPanel(event.target.value as typeof radarPanel)}>
                <optgroup label="Betting">
                  <option value="pickweek">Pick of the Week</option>
                  <option value="betting">Betting Edge</option>
                  <option value="matchup">Matchup Map</option>
                </optgroup>
                <optgroup label="Fantasy">
                  <option value="waiver">Waiver Wire</option>
                  <option value="snaps">Snap Trends</option>
                  <option value="handcuffs">Handcuffs</option>
                  <option value="fantasy">Fantasy Tools</option>
                </optgroup>
              </select>
            </label>

            {/* Waiver Wire */}
            {radarPanel === "waiver" && (
              <div>
                <div style={{ marginBottom: 12 }}>
                  <p style={{ fontWeight: 800, fontSize: 15, color: NAVY, marginBottom: 2 }}>📡 Waiver Wire Radar</p>
                  <p style={{ fontSize: 12, color: MUTED }}>Low-ownership players (≤50%) with rising value. Pickup scores are based on snap trends, injury context, and usage.</p>
                </div>
                {waiverLoading ? (
                  <div style={{ textAlign: "center", padding: "40px 0", color: MUTED }}>Loading waiver data…</div>
                ) : (
                  <WaiverRadarPanel data={waiverData?.data ?? []} />
                )}
              </div>
            )}

            {/* Snap Trends */}
            {radarPanel === "snaps" && (
              <div>
                <div style={{ marginBottom: 12 }}>
                  <p style={{ fontWeight: 800, fontSize: 15, color: NAVY, marginBottom: 2 }}>📊 Snap & Usage Trends</p>
                  <p style={{ fontSize: 12, color: MUTED }}>Week-over-week snap% and target share movement. Rising players are gaining roles; falling players are losing them.</p>
                </div>
                {snapLoading ? (
                  <div style={{ textAlign: "center", padding: "40px 0", color: MUTED }}>Loading snap data…</div>
                ) : (
                  <SnapTrendsPanel data={snapData?.data ?? []} />
                )}
              </div>
            )}

            {/* Handcuffs */}
            {radarPanel === "handcuffs" && (
              <div>
                <div style={{ marginBottom: 12 }}>
                  <p style={{ fontWeight: 800, fontSize: 15, color: NAVY, marginBottom: 2 }}>🔗 Handcuff Alert Board</p>
                  <p style={{ fontSize: 12, color: MUTED }}>Backup RBs most likely to become startable if their starter misses time. Sorted by priority and injury risk.</p>
                </div>
                {handcuffLoading ? (
                  <div style={{ textAlign: "center", padding: "40px 0", color: MUTED }}>Loading handcuff data…</div>
                ) : (
                  <HandcuffPanel data={handcuffData?.data ?? []} />
                )}
              </div>
            )}

            {/* Matchup Heatmap */}
            {radarPanel === "matchup" && (
              <div>
                <div style={{ marginBottom: 12 }}>
                  <p style={{ fontWeight: 800, fontSize: 15, color: NAVY, marginBottom: 2 }}>🗺️ Matchup Heat Map</p>
                  <p style={{ fontSize: 12, color: MUTED }}>Defensive rankings vs each position. A = best matchup for fantasy, D = toughest. Select a position to sort.</p>
                </div>
                {matchupLoading ? (
                  <div style={{ textAlign: "center", padding: "40px 0", color: MUTED }}>Loading matchup data…</div>
                ) : (
                  <MatchupHeatmapPanel data={matchupData?.data ?? []} />
                )}
              </div>
            )}

            {/* Betting Edge */}
            {radarPanel === "betting" && (
              <BettingEdgePanel
                lineMovement={lineMovementData}
                injuryImpact={injuryImpactData}
                weather={weatherData}
                firstHalf={firstHalfData}
              />
            )}

            {/* Fantasy Tools */}
            {radarPanel === "fantasy" && (
              <FantasyToolsPanel
                gameScript={gameScriptData}
                redZone={redZoneData}
                dvpSplits={dvpSplitsData}
                playoffGrader={playoffGraderData}
                adpValue={adpValueData}
                byeWeeks={byeWeekData}
                streamingDST={streamingDSTData}
                ssPlayer1={ssPlayer1} setSsPlayer1={setSsPlayer1}
                ssPlayer2={ssPlayer2} setSsPlayer2={setSsPlayer2}
                ssResult={ssResult} setSsResult={setSsResult}
                ssLoading={ssLoading} setSsLoading={setSsLoading}
              />
            )}

            {/* Pick of the Week */}
            {radarPanel === "pickweek" && (
              <div>
                <div style={{ marginBottom: 14 }}>
                  <p style={{ fontWeight: 800, fontSize: 15, color: NAVY, marginBottom: 2 }}>🏆 NFL Pick of the Week</p>
                  <p style={{ fontSize: 12, color: MUTED }}>Top weekly projections and their historical record. A likely winner is not necessarily worth its price.</p>
                </div>
                <NflPickOfWeekPanel />
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Detail Drawer ── */}
      {selectedProp && (
        <DetailDrawer
          prop={selectedProp}
          onClose={() => setSelectedProp(null)}
          onLock={p => { handleLock(p); setSelectedProp(null); }}
          lockedPick={lockedPick}
        />
      )}

      {/* ── Spin keyframe ── */}
      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

// ── Graded NFL props track record (Phase C) ──
function PropsTrackRecord() {
  const { data } = useQuery<any>({
    queryKey: ["/api/nfl/props/graded"],
    queryFn: () => fetch("/api/nfl/props/graded").then(r => r.json()),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  if (!data?.total) return null;
  const t = data.total;
  const fmt = (r: any) => `${r.w}-${r.l}${r.p ? `-${r.p}` : ""}${r.pct != null ? ` (${r.pct}%)` : ""}`;
  const col = (pct: number | null) => pct == null ? MUTED : pct >= 55 ? "#15803D" : pct >= 50 ? "#b8930a" : "#dc2626";
  return (
    <div data-testid="props-track-record" style={{ margin: "0 0 12px", padding: "10px 12px", borderRadius: 12, background: "rgba(19,35,58,0.04)", border: "1px solid rgba(19,35,58,0.10)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 6 }}>
        <span style={{ fontSize: 10, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 1 }}>Props Track Record · edge 5+</span>
        <span data-testid="props-track-total" style={{ fontSize: 13, fontWeight: 900, color: col(t.pct) }}>
          {t.w + t.l + t.p === 0 ? "No graded props yet" : fmt(t)}
        </span>
      </div>
      {(data.byTier?.length > 0 || data.byMarket?.length > 0) && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 7 }}>
          {[...(data.byTier ?? []), ...(data.byMarket ?? [])].map((g: any) => (
            <span key={g.label} style={{ fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 7, background: "#fff", border: "1px solid rgba(19,35,58,0.12)", color: col(g.pct) }}>
              {g.label.replace(" O/U", "")}: {fmt(g)}
            </span>
          ))}
        </div>
      )}
      <div style={{ fontSize: 9.5, color: MUTED, marginTop: 6 }}>
        Picks are logged before kickoff and graded automatically from box scores. Each player, market and side counts once per game, at the first logged line.{data.pending ? ` ${data.pending} pending.` : ""}
      </div>
    </div>
  );
}
