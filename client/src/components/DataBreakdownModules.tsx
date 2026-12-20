import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { RefreshCw, Search, TrendingUp, TrendingDown, Shield, Target, DollarSign, Flame, Activity, Layers, BookOpen } from "lucide-react";
import { BreakdownSummaryGuide, LiveDataSummaryCard, type AllBreakdownId } from "@/components/BreakdownSummaryGuide";
import { NhlParlayCheckBody } from "@/components/NhlParlayCheck";
import { ParlayCheckBody } from "@/components/ParlayCheck";
import { ZoneGrid, ZONE_METRICS, LaneChart, LANE_METRICS, LineChart, WpChart, MetricPills, type ZoneMetric, type LaneMetric } from "@/components/nfl/NflVisuals";

export type NewBreakdownModuleId =
  | "nfl-qb-betrayal"
  | "nfl-punter-epa"
  | "mlb-swing-profiles"
  | "mlb-pitch-movement"
  | "mlb-october-shifts"
  | "mlb-postseason-pool"
  | "mlb-luck-meter"
  | "mlb-hr-quality"
  | "mlb-speed-steals"
  | "mlb-swing-take"
  | "mlb-plate-discipline"
  | "nfl-qb-zones"
  | "nfl-rush-direction"
  | "nfl-usage"
  | "nfl-pressure-blitz"
  | "nfl-play-style"
  | "nfl-epa-wp"
  | "mlb-park-factors"
  | "mlb-umpire-zones"
  | "mlb-bullpen-fatigue"
  | "nfl-draft-strategy"
  | "nfl-adp-history"
  | "nhl-parlay-check"
  | "parlay-check";

function SeasonBar({
  season,
  setSeason,
  resolvedSeason,
  resolvedAuto,
  updatedAt,
  onRefresh,
  isFetching,
  sourceLabel,
  hideSelect,
}: {
  hideSelect?: boolean;
  season: string;
  setSeason: (s: string) => void;
  resolvedSeason?: number;
  resolvedAuto?: boolean;
  updatedAt?: string;
  onRefresh: () => void;
  isFetching: boolean;
  sourceLabel: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-card border border-border rounded-xl px-4 py-2.5 text-xs">
      <div className="flex items-center gap-2 flex-wrap">
        {!hideSelect && <><span className="font-bold text-foreground/70">Season:</span>
        <select
          value={season}
          onChange={e => setSeason(e.target.value)}
          className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs"
          data-testid="module-season-select"
        >
          <option value="auto">Auto ({resolvedSeason ?? "Current"} — Latest)</option>
          <option value="2026">2026</option>
          <option value="2025">2025</option>
          <option value="2024">2024</option>
        </select></>}
        {resolvedAuto && resolvedSeason && (
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold">
            Auto-updates for {resolvedSeason}+
          </span>
        )}
        <span className="text-[11px] text-muted-foreground">Source: {sourceLabel}</span>
      </div>
      <div className="flex items-center gap-2">
        {updatedAt && (
          <span className="text-[10px] text-muted-foreground font-mono">
            Updated {new Date(updatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
          </span>
        )}
        <button
          onClick={onRefresh}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border text-xs font-semibold hover:bg-accent"
        >
          <RefreshCw size={12} className={isFetching ? "animate-spin" : ""} /> Refresh
        </button>
      </div>
    </div>
  );
}

function LoadingPanel({ label }: { label: string }) {
  return (
    <div className="bg-card border border-border rounded-xl p-10 text-center space-y-2">
      <RefreshCw size={22} className="mx-auto animate-spin text-primary" />
      <p className="text-sm font-semibold text-foreground">{label}</p>
      <p className="text-xs text-muted-foreground">Fetching live season data and computing splits...</p>
    </div>
  );
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="bg-card border border-red-500/30 rounded-xl p-6 text-center space-y-2">
      <p className="text-sm font-bold text-red-400">Could not load breakdown data</p>
      <p className="text-xs text-muted-foreground">{message}</p>
      <button onClick={onRetry} className="px-3 py-1.5 rounded-lg bg-primary/15 text-primary text-xs font-bold">
        Try Again
      </button>
    </div>
  );
}

interface LabelCandidate {
  key: string;
  cx: number;
  cy: number;
  text: string;
  priority: number;
  highlight?: boolean;
  force?: boolean;
}

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlacedLabel {
  key: string;
  cx: number;
  cy: number;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  highlight?: boolean;
}

function boxesOverlap(a: RectBox, b: RectBox, pad = 4): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/**
 * Greedily places non-overlapping SVG label pills around scatter dots.
 * Guarantees zero text overlap with quadrant badges or other labels.
 */
function placeCleanLabels(
  candidates: LabelCandidate[],
  bounds: { left: number; right: number; top: number; bottom: number },
  obstacles: RectBox[],
  maxLabels = 6,
): PlacedLabel[] {
  const sorted = [...candidates].sort((a, b) => b.priority - a.priority);
  const placed: PlacedLabel[] = [];
  const occupied: RectBox[] = [...obstacles];

  for (const c of sorted) {
    if (!c.force && placed.length >= maxLabels) continue;
    const w = Math.max(46, Math.round(c.text.length * 5.9 + 12));
    const h = 17;
    const attempts: Array<{ x: number; y: number }> = [
      { x: c.cx + 9, y: c.cy - h / 2 },           // right
      { x: c.cx - 9 - w, y: c.cy - h / 2 },       // left
      { x: c.cx - w / 2, y: c.cy - h - 9 },       // above
      { x: c.cx - w / 2, y: c.cy + 9 },           // below
      { x: c.cx + 9, y: c.cy - h - 5 },           // top-right
      { x: c.cx - 9 - w, y: c.cy - h - 5 },       // top-left
    ];

    let chosen: RectBox | null = null;
    for (const pos of attempts) {
      const box: RectBox = {
        x: Math.max(bounds.left, Math.min(bounds.right - w, pos.x)),
        y: Math.max(bounds.top, Math.min(bounds.bottom - h, pos.y)),
        w,
        h,
      };
      if (!occupied.some(o => boxesOverlap(box, o, 4))) {
        chosen = box;
        break;
      }
    }

    if (!chosen && c.force) {
      chosen = {
        x: Math.max(bounds.left, Math.min(bounds.right - w, c.cx > (bounds.left + bounds.right) / 2 ? c.cx - 9 - w : c.cx + 9)),
        y: Math.max(bounds.top, Math.min(bounds.bottom - h, c.cy - h / 2)),
        w,
        h,
      };
    }

    if (chosen) {
      occupied.push(chosen);
      placed.push({
        key: c.key,
        cx: c.cx,
        cy: c.cy,
        x: chosen.x,
        y: chosen.y,
        w: chosen.w,
        h: chosen.h,
        text: c.text,
        highlight: c.highlight,
      });
    }
  }
  return placed;
}

// ============================================================================
// 1. NFL — QB BETRAYAL INDEX
// ============================================================================

function NflQbBetrayalView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [search, setSearch] = useState("");
  const [selectedQb, setSelectedQb] = useState<any | null>(null);
  const [hoveredQb, setHoveredQb] = useState<any | null>(null);
  const { data, isLoading, error, refetch, isFetching } = useQuery<any>({
    queryKey: ["/api/data-breakdown/nfl-qb-betrayal", season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/nfl-qb-betrayal?season=${season}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const rows: any[] = data?.rows ?? [];
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r => r.player.toLowerCase().includes(q) || r.team.toLowerCase().includes(q));
  }, [rows, search]);

  const tierStyle = (tier: string) => {
    if (tier === "Severely Betrayed") return "bg-red-500/15 text-red-400 border-red-500/30";
    if (tier === "Under-Supported") return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    if (tier === "Balanced") return "bg-slate-500/15 text-foreground/80 border-border";
    if (tier === "Well-Supported") return "bg-sky-500/15 text-sky-400 border-sky-500/30";
    return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  };

  return (
    <div className="space-y-4" data-testid="module-nfl-qb-betrayal">
      <SeasonBar
        season={season}
        setSeason={setSeason}
        resolvedSeason={data?.season}
        resolvedAuto={data?.resolvedAutomatically}
        updatedAt={data?.updatedAt}
        onRefresh={() => refetch()}
        isFetching={isFetching}
        sourceLabel="nflverse Live Play-by-Play"
      />

      {showSummary ? (
        <BreakdownSummaryGuide moduleId="nfl-qb-betrayal" />
      ) : isLoading ? (
        <LoadingPanel label="Computing NFL QB Betrayal Index..." />
      ) : error || data?.error ? (
        <ErrorPanel message={data?.error ?? (error as Error)?.message ?? "Request failed"} onRetry={() => refetch()} />
      ) : (
        <>
          <LiveDataSummaryCard
            moduleId="nfl-qb-betrayal"
            liveContext={{ data, selectedQb }}
            onClearSelection={selectedQb ? () => setSelectedQb(null) : undefined}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-card border border-red-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Most Betrayed QB</p>
              <p className="text-lg font-extrabold text-red-400 mt-0.5 truncate">
                {data.summary?.mostBetrayed ? `${data.summary.mostBetrayed.player} (${data.summary.mostBetrayed.team})` : "—"}
              </p>
              <p className="text-[11px] font-mono text-foreground/70">
                Index: {data.summary?.mostBetrayed ? `+${data.summary.mostBetrayed.betrayalIndex}` : "—"}
              </p>
            </div>
            <div className="bg-card border border-emerald-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Most Supported QB</p>
              <p className="text-lg font-extrabold text-emerald-400 mt-0.5 truncate">
                {data.summary?.mostSupported ? `${data.summary.mostSupported.player} (${data.summary.mostSupported.team})` : "—"}
              </p>
              <p className="text-[11px] font-mono text-foreground/70">
                Index: {data.summary?.mostSupported?.betrayalIndex ?? "—"}
              </p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Qualified QBs (60+ DB)</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5">{data.summary?.totalQbs ?? 0}</p>
              <p className="text-[11px] text-muted-foreground">Thru Week {data.maxWeek} · {data.gamesAnalyzed} games</p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">League Avg QB EPA / Play</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5 font-mono">
                {data.summary?.avgPassEpaPerPlay >= 0 ? "+" : ""}{data.summary?.avgPassEpaPerPlay}
              </p>
              <p className="text-[11px] text-muted-foreground">Regular season dropbacks</p>
            </div>
          </div>

          {/* Scatter Plot: QB EPA/Dropback vs Defense EPA Allowed/Game */}
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
              <div>
                <h3 className="text-sm font-bold text-foreground">QB Performance vs. Defensive Support</h3>
                <p className="text-xs text-muted-foreground">
                  Top-right = elite QB play betrayed by a leaky defense · Bottom-right = elite contenders · Click any dot to inspect
                </p>
              </div>
              <div className="flex items-center gap-2.5 text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-400 inline-block" /> Betrayed</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Mild</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-400 inline-block" /> Neutral</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Supported</span>
              </div>
            </div>
            <svg viewBox="0 0 680 300" className="w-full h-auto max-h-[320px]">
              {/* Plot area */}
              <rect x="64" y="20" width="588" height="224" rx="8" fill="rgba(15,23,42,0.22)" stroke="rgba(148,163,184,0.22)" />
              {/* Subtle vertical & horizontal gridlines + numeric ticks */}
              {[-0.2, -0.1, 0, 0.1, 0.2, 0.3].map(val => {
                const gx = 64 + ((val + 0.3) / 0.65) * 588;
                return (
                  <g key={val}>
                    <line x1={gx} y1="20" x2={gx} y2="244" stroke={val === 0 ? "rgba(148,163,184,0.45)" : "rgba(148,163,184,0.12)"} strokeDasharray={val === 0 ? "4 4" : undefined} />
                    <text x={gx} y="260" textAnchor="middle" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                      {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                    </text>
                  </g>
                );
              })}
              {[-8, -4, 0, 4, 8].map(val => {
                const gy = 132 - (val / 12) * 102;
                return (
                  <g key={val}>
                    <line x1="64" y1={gy} x2="652" y2={gy} stroke={val === 0 ? "rgba(148,163,184,0.45)" : "rgba(148,163,184,0.12)"} strokeDasharray={val === 0 ? "4 4" : undefined} />
                    <text x="56" y={gy + 3} textAnchor="end" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                      {val > 0 ? `+${val}` : val}
                    </text>
                  </g>
                );
              })}
              {/* Quadrant pill badges */}
              <rect x="526" y="28" width="118" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="585" y="40" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#f87171">BETRAYED STARS</text>
              <rect x="72" y="28" width="126" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="135" y="40" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#fb923c">STRUGGLING TEAMS</text>
              <rect x="520" y="218" width="124" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="582" y="230" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#4ade80">ELITE CONTENDERS</text>
              <rect x="72" y="218" width="132" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="138" y="230" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#60a5fa">CARRIED BY DEFENSE</text>
              {(() => {
                const activeQb = hoveredQb ?? selectedQb;
                const qbCoords = rows.map(r => ({
                  r,
                  cx: Math.max(72, Math.min(644, 64 + ((r.qbEpaPerDropback + 0.3) / 0.65) * 588)),
                  cy: Math.max(28, Math.min(236, 132 - (r.defEpaPerGame / 12) * 102)),
                  isSel: Boolean(selectedQb && selectedQb.playerId === r.playerId && selectedQb.team === r.team),
                  isHov: Boolean(hoveredQb && hoveredQb.playerId === r.playerId && hoveredQb.team === r.team),
                }));
                const qbLabels = placeCleanLabels(
                  qbCoords.map(({ r, cx, cy, isSel, isHov }) => ({
                    key: `${r.playerId}-${r.team}`,
                    cx,
                    cy,
                    text: `${r.player} (${r.team})`,
                    priority: isHov ? 1000 : isSel ? 900 : Math.abs(r.betrayalIndex) * 10 + (r.qbEpaPerDropback >= 0.2 ? 30 : 0),
                    highlight: isSel || isHov,
                    force: isSel || isHov,
                  })),
                  { left: 68, right: 648, top: 48, bottom: 214 },
                  [
                    { x: 524, y: 26, w: 122, h: 22 },
                    { x: 70, y: 26, w: 130, h: 22 },
                    { x: 518, y: 216, w: 128, h: 22 },
                    { x: 70, y: 216, w: 136, h: 22 },
                  ],
                  6,
                );
                return (
                  <>
                    {qbCoords.map(({ r, cx, cy, isSel, isHov }) => {
                      const color = r.betrayalIndex >= 6 ? "#f87171" : r.betrayalIndex >= 2 ? "#fbbf24" : r.betrayalIndex <= -4 ? "#4ade80" : "#60a5fa";
                      const active = isSel || isHov;
                      return (
                        <g
                          key={`${r.playerId}-${r.team}`}
                          onClick={() => setSelectedQb((prev: any) => (prev?.playerId === r.playerId && prev?.team === r.team ? null : r))}
                          onMouseEnter={() => setHoveredQb(r)}
                          onMouseLeave={() => setHoveredQb((prev: any) => (prev?.playerId === r.playerId && prev?.team === r.team ? null : prev))}
                          className="cursor-pointer"
                          data-testid={`qb-dot-${r.team}`}
                        >
                          <title>{`${r.player} (${r.team}) — QB EPA/DB: ${r.qbEpaPerDropback >= 0 ? "+" : ""}${r.qbEpaPerDropback.toFixed(3)}, Def EPA/G: ${r.defEpaPerGame >= 0 ? "+" : ""}${r.defEpaPerGame.toFixed(2)} — Click to break down`}</title>
                          {active && <circle cx={cx} cy={cy} r={11} fill="rgba(245,158,11,0.22)" stroke="#f59e0b" strokeWidth={2} />}
                          <circle cx={cx} cy={cy} r={active ? 6.5 : 5} fill={color} fillOpacity={active ? 1 : 0.88} stroke={active ? "#ffffff" : "#0f172a"} strokeWidth={active ? 1.8 : 1.1} />
                        </g>
                      );
                    })}
                    {/* Collision-free label pills rendered above dots */}
                    {qbLabels.map(lbl => (
                      <g key={`lbl-${lbl.key}`} className="pointer-events-none">
                        <rect
                          x={lbl.x}
                          y={lbl.y}
                          width={lbl.w}
                          height={lbl.h}
                          rx="4"
                          fill={lbl.highlight ? "rgba(15,23,42,0.95)" : "rgba(15,23,42,0.82)"}
                          stroke={lbl.highlight ? "#f59e0b" : "rgba(148,163,184,0.35)"}
                          strokeWidth={lbl.highlight ? 1.2 : 0.7}
                        />
                        <text
                          x={lbl.x + lbl.w / 2}
                          y={lbl.y + 11.5}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight={lbl.highlight ? "800" : "600"}
                          fill={lbl.highlight ? "#fbbf24" : "#f8fafc"}
                        >
                          {lbl.text}
                        </text>
                      </g>
                    ))}
                    {activeQb && (
                      <g className="pointer-events-none">
                        <rect x="210" y="2" width="296" height="16" rx="4" fill="rgba(15,23,42,0.92)" stroke="rgba(245,158,11,0.5)" strokeWidth="0.8" />
                        <text x="358" y="13" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#fbbf24">
                          {activeQb.player} ({activeQb.team}) · QB {activeQb.qbEpaPerDropback >= 0 ? "+" : ""}{activeQb.qbEpaPerDropback.toFixed(3)} · Def {activeQb.defEpaPerGame >= 0 ? "+" : ""}{activeQb.defEpaPerGame.toFixed(1)}
                        </text>
                      </g>
                    )}
                  </>
                );
              })()}
              {/* Axis titles */}
              <text x="358" y="284" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="currentColor" opacity={0.75}>
                QB EPA per Dropback → (Higher = Better QB Play)
              </text>
              <text x="16" y="132" textAnchor="middle" fontSize="10" fontWeight="600" fill="currentColor" opacity={0.72} transform="rotate(-90 16 132)">
                Def EPA Allowed / Game (↑ Worse Defense)
              </text>
            </svg>
          </div>

          {/* Search + Leaderboard */}
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-foreground">QB Betrayal Leaderboard</h3>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2 text-muted-foreground" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Filter QB or team..."
                  className="pl-8 pr-3 py-1 rounded-lg bg-background border border-border text-xs"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-accent/40 text-foreground/70">
                  <tr>
                    <th className="text-left px-3 py-2">QB</th>
                    <th className="text-left px-2 py-2">Team</th>
                    <th className="text-right px-2 py-2">Rec</th>
                    <th className="text-right px-2 py-2">DB</th>
                    <th className="text-right px-2 py-2">QB EPA/DB</th>
                    <th className="text-right px-2 py-2">Def EPA/G</th>
                    <th className="text-right px-2 py-2">Pts Allowed/G</th>
                    <th className="text-right px-2 py-2">Betrayal Idx</th>
                    <th className="text-left px-3 py-2">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filtered.map(r => (
                    <tr key={`${r.playerId}-${r.team}`} className="hover:bg-accent/25">
                      <td className="px-3 py-2 font-bold text-foreground">{r.player}</td>
                      <td className="px-2 py-2 font-mono">{r.team}</td>
                      <td className="px-2 py-2 text-right font-mono">{r.wins}-{r.losses}{r.ties ? `-${r.ties}` : ""}</td>
                      <td className="px-2 py-2 text-right font-mono">{r.dropbacks}</td>
                      <td className={`px-2 py-2 text-right font-mono font-bold ${r.qbEpaPerDropback >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {r.qbEpaPerDropback >= 0 ? "+" : ""}{r.qbEpaPerDropback.toFixed(3)}
                      </td>
                      <td className={`px-2 py-2 text-right font-mono ${r.defEpaPerGame > 0 ? "text-red-400" : "text-emerald-400"}`}>
                        {r.defEpaPerGame >= 0 ? "+" : ""}{r.defEpaPerGame.toFixed(2)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono">{r.ptsAllowedPerGame.toFixed(1)}</td>
                      <td className={`px-2 py-2 text-right font-mono font-extrabold ${r.betrayalIndex >= 2 ? "text-red-400" : r.betrayalIndex <= -2 ? "text-emerald-400" : "text-foreground"}`}>
                        {r.betrayalIndex >= 0 ? "+" : ""}{r.betrayalIndex.toFixed(2)}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${tierStyle(r.tier)}`}>
                          {r.tier}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 2. NFL — PUNTER FIELD POSITION & EPA
// ============================================================================

function NflPunterEpaView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [selectedPunter, setSelectedPunter] = useState<any | null>(null);
  const [hoveredPunter, setHoveredPunter] = useState<any | null>(null);
  const { data, isLoading, error, refetch, isFetching } = useQuery<any>({
    queryKey: ["/api/data-breakdown/nfl-punter-epa", season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/nfl-punter-epa?season=${season}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const rows: any[] = data?.rows ?? [];
  const leagueOppYl = Number(data?.summary?.avgOppStartYardline ?? 27.0);
  const minYl = rows.length ? Math.min(20, Math.floor(Math.min(...rows.map(r => r.avgOppStartYardline)) - 1)) : 20;
  const maxYl = rows.length ? Math.max(33, Math.ceil(Math.max(...rows.map(r => r.avgOppStartYardline)) + 1)) : 34;
  const maxAbsEpa = rows.length ? Math.max(8, Math.ceil(Math.max(...rows.map(r => Math.abs(r.puntEpaTotal))) + 2)) : 12;

  return (
    <div className="space-y-4" data-testid="module-nfl-punter-epa">
      <SeasonBar
        season={season}
        setSeason={setSeason}
        resolvedSeason={data?.season}
        resolvedAuto={data?.resolvedAutomatically}
        updatedAt={data?.updatedAt}
        onRefresh={() => refetch()}
        isFetching={isFetching}
        sourceLabel="nflverse Live Play-by-Play"
      />

      {showSummary ? (
        <BreakdownSummaryGuide moduleId="nfl-punter-epa" />
      ) : isLoading ? (
        <LoadingPanel label="Computing NFL Punter Field Position & EPA..." />
      ) : error || data?.error ? (
        <ErrorPanel message={data?.error ?? (error as Error)?.message ?? "Request failed"} onRetry={() => refetch()} />
      ) : (
        <>
          <LiveDataSummaryCard
            moduleId="nfl-punter-epa"
            liveContext={{ data, selectedPunter }}
            onClearSelection={selectedPunter ? () => setSelectedPunter(null) : undefined}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-card border border-emerald-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Top EPA Punter</p>
              <p className="text-lg font-extrabold text-emerald-400 mt-0.5 truncate">
                {data.summary?.topEpaPunter ? `${data.summary.topEpaPunter.player} (${data.summary.topEpaPunter.team})` : "—"}
              </p>
              <p className="text-[11px] font-mono text-foreground/70">
                Total EPA: {data.summary?.topEpaPunter ? `+${data.summary.topEpaPunter.totalEpa}` : "—"}
              </p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Qualified Punters (15+)</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5">{data.summary?.totalPunters ?? 0}</p>
              <p className="text-[11px] text-muted-foreground">Thru Week {data.maxWeek}</p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Total Punts Tracked</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5">{(data.summary?.totalPunts ?? 0).toLocaleString()}</p>
              <p className="text-[11px] text-muted-foreground">{data.gamesAnalyzed} regular-season games</p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Avg Opp Starting YL</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5 font-mono">Own {data.summary?.avgOppStartYardline}</p>
              <p className="text-[11px] text-muted-foreground">Lower = deeper pinned</p>
            </div>
          </div>

          {/* Interactive Field Position vs. Total Punt EPA Quadrant Chart */}
          <div className="bg-card border border-border rounded-xl p-4" data-testid="punter-field-position-chart">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <div>
                <h3 className="text-sm font-bold text-foreground">Field Position Pinning vs. Total Punt EPA</h3>
                <p className="text-xs text-muted-foreground">
                  Top-left = Elite Field Flippers (deepest opponent starting yardline + highest Punt EPA). Click any dot to break down that punter above.
                </p>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Elite Weapon</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-400 inline-block" /> Above Avg</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Steady</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-400 inline-block" /> Below Avg</span>
              </div>
            </div>
            <svg viewBox="0 0 680 300" className="w-full h-auto max-h-[320px]">
              <rect x="64" y="20" width="588" height="224" rx="8" fill="rgba(15,23,42,0.22)" stroke="rgba(148,163,184,0.22)" />
              {/* Numeric X ticks (Own YL) & subtle gridlines */}
              {[0, 0.25, 0.5, 0.75, 1].map(frac => {
                const ylVal = minYl + frac * (maxYl - minYl);
                const gx = 64 + frac * 588;
                return (
                  <g key={frac}>
                    {frac > 0 && frac < 1 && <line x1={gx} y1="20" x2={gx} y2="244" stroke="rgba(148,163,184,0.12)" />}
                    <text x={gx} y="260" textAnchor="middle" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                      Own {ylVal.toFixed(0)}
                    </text>
                  </g>
                );
              })}
              {/* Numeric Y ticks (Total Punt EPA) & subtle gridlines */}
              {[-1, -0.5, 0, 0.5, 1].map(frac => {
                const epaVal = frac * maxAbsEpa;
                const gy = 132 - frac * 100;
                return (
                  <g key={frac}>
                    <line x1="64" y1={gy} x2="652" y2={gy} stroke={frac === 0 ? "rgba(148,163,184,0.45)" : "rgba(148,163,184,0.12)"} strokeDasharray={frac === 0 ? "4 4" : undefined} />
                    <text x="56" y={gy + 3} textAnchor="end" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                      {epaVal > 0 ? `+${epaVal.toFixed(0)}` : epaVal.toFixed(0)}
                    </text>
                  </g>
                );
              })}
              {/* League Avg Opp Start YL vertical divider */}
              {(() => {
                const avgX = Math.max(72, Math.min(644, 64 + ((leagueOppYl - minYl) / Math.max(1, maxYl - minYl)) * 588));
                return (
                  <>
                    <line x1={avgX} y1="20" x2={avgX} y2="244" stroke="rgba(56,189,248,0.5)" strokeDasharray="4 4" />
                    <rect x={avgX - 42} y="2" width="84" height="15" rx="4" fill="rgba(15,23,42,0.85)" />
                    <text x={avgX} y="12.5" textAnchor="middle" fontSize="9" fontWeight="700" fill="#38bdf8">
                      Avg Own {leagueOppYl.toFixed(1)}
                    </text>
                  </>
                );
              })()}
              {/* Quadrant pill badges */}
              <rect x="72" y="28" width="136" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="140" y="40" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#4ade80">ELITE FIELD FLIPPERS</text>
              <rect x="536" y="28" width="108" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="590" y="40" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#60a5fa">HIGH-EPA LEGS</text>
              <rect x="72" y="218" width="128" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="136" y="230" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#fbbf24">DEEP PIN / LOW EPA</text>
              <rect x="498" y="218" width="146" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="571" y="230" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#f87171">SHORT FIELD / LIABILITY</text>
              {(() => {
                const activePunter = hoveredPunter ?? selectedPunter;
                const punterCoords = rows.map(r => ({
                  r,
                  cx: Math.max(72, Math.min(644, 64 + ((r.avgOppStartYardline - minYl) / Math.max(1, maxYl - minYl)) * 588)),
                  cy: Math.max(28, Math.min(236, 132 - (r.puntEpaTotal / maxAbsEpa) * 100)),
                  isSel: Boolean(selectedPunter && selectedPunter.playerId === r.playerId && selectedPunter.team === r.team),
                  isHov: Boolean(hoveredPunter && hoveredPunter.playerId === r.playerId && hoveredPunter.team === r.team),
                }));
                const punterLabels = placeCleanLabels(
                  punterCoords.map(({ r, cx, cy, isSel, isHov }) => ({
                    key: `${r.playerId}-${r.team}`,
                    cx,
                    cy,
                    text: `${r.player} (${r.team})`,
                    priority: isHov
                      ? 1000
                      : isSel
                        ? 900
                        : (r.tier === "Elite Weapon" ? 120 : 0) + Math.abs(r.puntEpaTotal) * 8 + (r.avgOppStartYardline <= minYl + 2 ? 40 : 0),
                    highlight: isSel || isHov,
                    force: isSel || isHov,
                  })),
                  { left: 68, right: 648, top: 48, bottom: 214 },
                  [
                    { x: 70, y: 26, w: 140, h: 22 },
                    { x: 534, y: 26, w: 112, h: 22 },
                    { x: 70, y: 216, w: 132, h: 22 },
                    { x: 496, y: 216, w: 150, h: 22 },
                  ],
                  6,
                );
                return (
                  <>
                    {punterCoords.map(({ r, cx, cy, isSel, isHov }) => {
                      const color =
                        r.tier === "Elite Weapon" ? "#4ade80"
                        : r.tier === "Above Average" ? "#60a5fa"
                        : r.tier === "Steady" ? "#fbbf24"
                        : "#f87171";
                      const active = isSel || isHov;
                      const rad = active ? 7 : Math.max(4.5, Math.min(6.8, 3.8 + (r.punts ?? 30) / 26));
                      return (
                        <g
                          key={`${r.playerId}-${r.team}`}
                          onClick={() => setSelectedPunter((prev: any) => (prev?.playerId === r.playerId && prev?.team === r.team ? null : r))}
                          onMouseEnter={() => setHoveredPunter(r)}
                          onMouseLeave={() => setHoveredPunter((prev: any) => (prev?.playerId === r.playerId && prev?.team === r.team ? null : prev))}
                          className="cursor-pointer"
                          data-testid={`punter-dot-${r.team}`}
                        >
                          <title>{`${r.player} (${r.team}) — Opp Start: Own ${r.avgOppStartYardline.toFixed(1)}, Punt EPA: ${r.puntEpaTotal >= 0 ? "+" : ""}${r.puntEpaTotal.toFixed(2)} — Click to break down`}</title>
                          {active && <circle cx={cx} cy={cy} r={rad + 4.5} fill="rgba(245,158,11,0.22)" stroke="#f59e0b" strokeWidth={2} />}
                          <circle cx={cx} cy={cy} r={rad} fill={color} fillOpacity={active ? 1 : 0.88} stroke={active ? "#ffffff" : "#0f172a"} strokeWidth={active ? 1.8 : 1.1} />
                        </g>
                      );
                    })}
                    {/* Collision-free label pills rendered above dots */}
                    {punterLabels.map(lbl => (
                      <g key={`lbl-${lbl.key}`} className="pointer-events-none">
                        <rect
                          x={lbl.x}
                          y={lbl.y}
                          width={lbl.w}
                          height={lbl.h}
                          rx="4"
                          fill={lbl.highlight ? "rgba(15,23,42,0.95)" : "rgba(15,23,42,0.82)"}
                          stroke={lbl.highlight ? "#f59e0b" : "rgba(148,163,184,0.35)"}
                          strokeWidth={lbl.highlight ? 1.2 : 0.7}
                        />
                        <text
                          x={lbl.x + lbl.w / 2}
                          y={lbl.y + 11.5}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight={lbl.highlight ? "800" : "600"}
                          fill={lbl.highlight ? "#fbbf24" : "#f8fafc"}
                        >
                          {lbl.text}
                        </text>
                      </g>
                    ))}
                    {activePunter && (
                      <g className="pointer-events-none">
                        <rect x="444" y="2" width="208" height="16" rx="4" fill="rgba(15,23,42,0.92)" stroke="rgba(245,158,11,0.5)" strokeWidth="0.8" />
                        <text x="548" y="13" textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#fbbf24">
                          {activePunter.player} ({activePunter.team}) · Own {activePunter.avgOppStartYardline.toFixed(1)} · {activePunter.puntEpaTotal >= 0 ? "+" : ""}{activePunter.puntEpaTotal.toFixed(2)} EPA
                        </text>
                      </g>
                    )}
                  </>
                );
              })()}
              <text x="358" y="284" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="currentColor" opacity={0.75}>
                ← Deeper Pinned · Avg Opponent Starting Yardline · Shorter Field →
              </text>
              <text x="16" y="132" textAnchor="middle" fontSize="10" fontWeight="600" fill="currentColor" opacity={0.72} transform="rotate(-90 16 132)">
                Total Punt EPA (↑ More Field-Position Value)
              </text>
            </svg>
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-3 border-b border-border flex items-center justify-between">
              <h3 className="text-sm font-bold text-foreground">Punter Field Position &amp; EPA Leaderboard</h3>
              <span className="text-[11px] text-muted-foreground">Sorted by Total Punt EPA · Click any row to break down</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-accent/40 text-foreground/70">
                  <tr>
                    <th className="text-left px-3 py-2">Punter</th>
                    <th className="text-left px-2 py-2">Team</th>
                    <th className="text-right px-2 py-2">Punts</th>
                    <th className="text-right px-2 py-2">Avg Kick</th>
                    <th className="text-right px-2 py-2">Inside 20%</th>
                    <th className="text-right px-2 py-2">TB%</th>
                    <th className="text-right px-2 py-2">Opp Start YL</th>
                    <th className="text-right px-2 py-2">Opp TD%</th>
                    <th className="text-right px-2 py-2">Total EPA</th>
                    <th className="text-right px-2 py-2">EPA/Punt</th>
                    <th className="text-left px-3 py-2">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {rows.map(r => {
                    const isSel = selectedPunter && selectedPunter.playerId === r.playerId && selectedPunter.team === r.team;
                    return (
                    <tr
                      key={`${r.playerId}-${r.team}`}
                      onClick={() => setSelectedPunter((prev: any) => (prev?.playerId === r.playerId && prev?.team === r.team ? null : r))}
                      className={`cursor-pointer transition-colors ${isSel ? "bg-amber-500/10" : "hover:bg-accent/25"}`}
                    >
                      <td className="px-3 py-2 font-bold text-foreground">{r.player}</td>
                      <td className="px-2 py-2 font-mono">{r.team}</td>
                      <td className="px-2 py-2 text-right font-mono">{r.punts}</td>
                      <td className="px-2 py-2 text-right font-mono">{r.avgKickYards.toFixed(1)}</td>
                      <td className="px-2 py-2 text-right font-mono font-semibold text-emerald-400">{r.inside20Pct.toFixed(1)}%</td>
                      <td className="px-2 py-2 text-right font-mono">{r.touchbackPct.toFixed(1)}%</td>
                      <td className="px-2 py-2 text-right font-mono">Own {r.avgOppStartYardline.toFixed(1)}</td>
                      <td className="px-2 py-2 text-right font-mono">{r.oppTdRateAfterPunt.toFixed(1)}%</td>
                      <td className={`px-2 py-2 text-right font-mono font-extrabold ${r.puntEpaTotal >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {r.puntEpaTotal >= 0 ? "+" : ""}{r.puntEpaTotal.toFixed(2)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono">{r.puntEpaPerPunt >= 0 ? "+" : ""}{r.puntEpaPerPunt.toFixed(3)}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          r.tier === "Elite Weapon" ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                          : r.tier === "Above Average" ? "bg-sky-500/15 text-sky-400 border-sky-500/30"
                          : r.tier === "Steady" ? "bg-slate-500/15 text-foreground/80 border-border"
                          : "bg-red-500/15 text-red-400 border-red-500/30"
                        }`}>
                          {r.tier}
                        </span>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 3. MLB — HITTER SWING PROFILES (BAT TRACKING)
// ============================================================================

function MlbSwingProfilesView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [search, setSearch] = useState("");
  const [archetype, setArchetype] = useState("All");
  const [selectedHitter, setSelectedHitter] = useState<any | null>(null);
  const [hoveredHitter, setHoveredHitter] = useState<any | null>(null);
  const { data, isLoading, error, refetch, isFetching } = useQuery<any>({
    queryKey: ["/api/data-breakdown/mlb-swing-profiles", season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/mlb-swing-profiles?season=${season}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const rows: any[] = data?.rows ?? [];
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (archetype !== "All" && r.archetype !== archetype) return false;
      if (q && !r.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, search, archetype]);

  const archColor = (a: string) =>
    a === "Compact Whip" ? "#4ade80" : a === "Power Lever" ? "#f87171" : a === "Contact Precision" ? "#60a5fa" : "#fbbf24";

  return (
    <div className="space-y-4" data-testid="module-mlb-swing-profiles">
      <SeasonBar
        season={season}
        setSeason={setSeason}
        resolvedSeason={data?.season}
        resolvedAuto={data?.resolvedAutomatically}
        updatedAt={data?.updatedAt}
        onRefresh={() => refetch()}
        isFetching={isFetching}
        sourceLabel="Baseball Savant Statcast Bat Tracking"
      />

      {showSummary ? (
        <BreakdownSummaryGuide moduleId="mlb-swing-profiles" />
      ) : isLoading ? (
        <LoadingPanel label="Loading Statcast Bat Tracking Swing Profiles..." />
      ) : error || data?.error ? (
        <ErrorPanel message={data?.error ?? (error as Error)?.message ?? "Request failed"} onRetry={() => refetch()} />
      ) : (
        <>
          <LiveDataSummaryCard
            moduleId="mlb-swing-profiles"
            liveContext={{ data, archetype, selectedHitter }}
            onClearSelection={selectedHitter ? () => setSelectedHitter(null) : undefined}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-card border border-red-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Fastest Bat Speed</p>
              <p className="text-lg font-extrabold text-red-400 mt-0.5 truncate">{data.summary?.fastestSwing?.name ?? "—"}</p>
              <p className="text-[11px] font-mono text-foreground/70">{data.summary?.fastestSwing?.batSpeed} mph avg</p>
            </div>
            <div className="bg-card border border-emerald-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Top Blast %</p>
              <p className="text-lg font-extrabold text-emerald-400 mt-0.5 truncate">{data.summary?.topBlast?.name ?? "—"}</p>
              <p className="text-[11px] font-mono text-foreground/70">{data.summary?.topBlast?.blastPct}% blasts/swing</p>
            </div>
            <div className="bg-card border border-sky-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Most Compact Swing</p>
              <p className="text-lg font-extrabold text-sky-400 mt-0.5 truncate">{data.summary?.mostCompact?.name ?? "—"}</p>
              <p className="text-[11px] font-mono text-foreground/70">{data.summary?.mostCompact?.swingLength} ft length</p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">League Avg Profile</p>
              <p className="text-lg font-extrabold text-foreground mt-0.5 font-mono">
                {data.summary?.avgBatSpeed} mph · {data.summary?.avgSwingLength} ft
              </p>
              <p className="text-[11px] text-muted-foreground">{data.summary?.totalHitters} qualified hitters</p>
            </div>
          </div>

          {/* Scatter Plot: Swing Length vs Bat Speed */}
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
              <div>
                <h3 className="text-sm font-bold text-foreground">Bat Speed vs. Swing Length Map</h3>
                <p className="text-xs text-muted-foreground">
                  Top-left = Compact Whip (fast + short path) · Top-right = Power Lever · Click any dot to inspect
                </p>
              </div>
              <div className="flex items-center gap-2.5 text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Compact Whip</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-400 inline-block" /> Power Lever</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-400 inline-block" /> Contact</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Balanced</span>
              </div>
            </div>
            <svg viewBox="0 0 680 296" className="w-full h-auto max-h-[320px]">
              <rect x="64" y="18" width="588" height="220" rx="8" fill="rgba(15,23,42,0.22)" stroke="rgba(148,163,184,0.22)" />
              {/* Numeric X ticks (Swing Length ft) */}
              {[6.0, 6.6, 7.2, 7.8, 8.4].map(val => {
                const gx = 64 + ((val - 5.8) / 2.8) * 588;
                const isMid = val === 7.2;
                return (
                  <g key={val}>
                    <line x1={gx} y1="18" x2={gx} y2="238" stroke={isMid ? "rgba(148,163,184,0.45)" : "rgba(148,163,184,0.12)"} strokeDasharray={isMid ? "4 4" : undefined} />
                    <text x={gx} y="254" textAnchor="middle" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                      {val.toFixed(1)} ft
                    </text>
                  </g>
                );
              })}
              {/* Numeric Y ticks (Bat Speed mph) */}
              {[65, 69, 72, 76, 80].map(val => {
                const gy = 238 - ((val - 63) / 18) * 220;
                const isMid = val === 72;
                return (
                  <g key={val}>
                    <line x1="64" y1={gy} x2="652" y2={gy} stroke={isMid ? "rgba(148,163,184,0.45)" : "rgba(148,163,184,0.12)"} strokeDasharray={isMid ? "4 4" : undefined} />
                    <text x="56" y={gy + 3} textAnchor="end" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                      {val}
                    </text>
                  </g>
                );
              })}
              {/* Quadrant pill badges */}
              <rect x="72" y="26" width="104" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="124" y="38" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#4ade80">COMPACT WHIP</text>
              <rect x="546" y="26" width="98" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="595" y="38" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#f87171">POWER LEVER</text>
              <rect x="72" y="212" width="128" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="136" y="224" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#60a5fa">CONTACT PRECISION</text>
              <rect x="536" y="212" width="108" height="18" rx="4" fill="rgba(15,23,42,0.72)" />
              <text x="590" y="224" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#fbbf24">BALANCED PATH</text>
              {(() => {
                const activeHitter = hoveredHitter ?? selectedHitter;
                return (
                  <>
                    {rows.slice(0, 260).map(r => {
                      const cx = Math.max(70, Math.min(646, 64 + ((r.swingLength - 5.8) / 2.8) * 588));
                      const cy = Math.max(24, Math.min(232, 238 - ((r.batSpeed - 63) / 18) * 220));
                      const isSel = selectedHitter && selectedHitter.playerId === r.playerId;
                      const isHov = hoveredHitter && hoveredHitter.playerId === r.playerId;
                      const active = isSel || isHov;
                      return (
                        <g
                          key={r.playerId}
                          onClick={() => setSelectedHitter((prev: any) => (prev?.playerId === r.playerId ? null : r))}
                          onMouseEnter={() => setHoveredHitter(r)}
                          onMouseLeave={() => setHoveredHitter((prev: any) => (prev?.playerId === r.playerId ? null : prev))}
                          className="cursor-pointer"
                        >
                          <title>{`${r.name} — ${r.batSpeed} mph bat speed, ${r.swingLength} ft swing length — Click to break down`}</title>
                          {active && <circle cx={cx} cy={cy} r={9.5} fill="rgba(245,158,11,0.22)" stroke="#f59e0b" strokeWidth={2} />}
                          <circle cx={cx} cy={cy} r={active ? 5.8 : 4} fill={archColor(r.archetype)} fillOpacity={active ? 1 : 0.82} stroke={active ? "#ffffff" : "#0f172a"} strokeWidth={active ? 1.6 : 0.8} />
                        </g>
                      );
                    })}
                    {activeHitter && (() => {
                      const cx = Math.max(70, Math.min(646, 64 + ((activeHitter.swingLength - 5.8) / 2.8) * 588));
                      const cy = Math.max(24, Math.min(232, 238 - ((activeHitter.batSpeed - 63) / 18) * 220));
                      const text = `${activeHitter.name} · ${activeHitter.batSpeed.toFixed(1)} mph · ${activeHitter.swingLength.toFixed(2)} ft`;
                      const w = Math.max(120, Math.round(text.length * 5.8 + 14));
                      const bx = Math.max(68, Math.min(648 - w, cx > 460 ? cx - 10 - w : cx + 10));
                      const by = Math.max(22, Math.min(216, cy - 9));
                      return (
                        <g className="pointer-events-none">
                          <rect x={bx} y={by} width={w} height="18" rx="4" fill="rgba(15,23,42,0.95)" stroke="#f59e0b" strokeWidth="1.2" />
                          <text x={bx + w / 2} y={by + 12.2} textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#fbbf24">
                            {text}
                          </text>
                        </g>
                      );
                    })()}
                  </>
                );
              })()}
              <text x="358" y="280" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="currentColor" opacity={0.75}>
                Swing Length (ft) → (Left = Shorter / More Compact)
              </text>
              <text x="16" y="128" textAnchor="middle" fontSize="10" fontWeight="600" fill="currentColor" opacity={0.72} transform="rotate(-90 16 128)">
                Bat Speed (mph) ↑
              </text>
            </svg>
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {["All", "Compact Whip", "Power Lever", "Contact Precision", "Balanced Path"].map(a => (
                  <button
                    key={a}
                    onClick={() => setArchetype(a)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                      archetype === a ? "bg-primary/15 text-primary border-primary/40" : "border-border text-muted-foreground hover:bg-accent"
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2 text-muted-foreground" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search hitter..."
                  className="pl-8 pr-3 py-1 rounded-lg bg-background border border-border text-xs"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-accent/40 text-foreground/70">
                  <tr>
                    <th className="text-left px-3 py-2">Hitter</th>
                    <th className="text-right px-2 py-2">Bat Speed</th>
                    <th className="text-right px-2 py-2">Swing Len</th>
                    <th className="text-right px-2 py-2">Fast Swing%</th>
                    <th className="text-right px-2 py-2">Sq-Up%</th>
                    <th className="text-right px-2 py-2">Blast%</th>
                    <th className="text-right px-2 py-2">Whiff%</th>
                    <th className="text-right px-2 py-2">Run Val</th>
                    <th className="text-left px-3 py-2">Archetype</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filtered.slice(0, 60).map(r => (
                    <tr key={r.playerId} className="hover:bg-accent/25">
                      <td className="px-3 py-2 font-bold text-foreground">{r.name}</td>
                      <td className="px-2 py-2 text-right font-mono font-bold text-foreground">{r.batSpeed.toFixed(1)}</td>
                      <td className="px-2 py-2 text-right font-mono">{r.swingLength.toFixed(2)} ft</td>
                      <td className="px-2 py-2 text-right font-mono">{r.fastSwingRate.toFixed(1)}%</td>
                      <td className="px-2 py-2 text-right font-mono">{r.squaredUpPct.toFixed(1)}%</td>
                      <td className="px-2 py-2 text-right font-mono font-bold text-emerald-400">{r.blastPct.toFixed(1)}%</td>
                      <td className="px-2 py-2 text-right font-mono">{r.whiffPct.toFixed(1)}%</td>
                      <td className={`px-2 py-2 text-right font-mono font-bold ${r.runValue >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {r.runValue >= 0 ? "+" : ""}{r.runValue}
                      </td>
                      <td className="px-3 py-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border border-border" style={{ color: archColor(r.archetype) }}>
                          {r.archetype}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 4. MLB — PITCHER MOVEMENT FINGERPRINTS
// ============================================================================

const PITCH_COLOR: Record<string, string> = {
  FF: "#f87171",
  SI: "#fb923c",
  FC: "#fbbf24",
  SL: "#60a5fa",
  ST: "#38bdf8",
  CU: "#a78bfa",
  KC: "#c084fc",
  CH: "#4ade80",
  FS: "#2dd4bf",
};

function MlbPitchMovementView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [selectedPitcherId, setSelectedPitcherId] = useState<string>("");
  const [selectedPitchType, setSelectedPitchType] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const { data, isLoading, error, refetch, isFetching } = useQuery<any>({
    queryKey: ["/api/data-breakdown/mlb-pitch-movement", season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/mlb-pitch-movement?season=${season}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const pitchers: any[] = data?.pitchers ?? [];
  const filteredPitchers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pitchers;
    return pitchers.filter(p => p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q));
  }, [pitchers, search]);

  const activePitcher = useMemo(() => {
    if (selectedPitcherId) {
      const found = pitchers.find(p => p.pitcherId === selectedPitcherId);
      if (found) return found;
    }
    return pitchers[0] ?? null;
  }, [pitchers, selectedPitcherId]);

  const selectedPitch = useMemo(() => {
    if (!selectedPitchType || !activePitcher?.pitches) return null;
    return activePitcher.pitches.find((pt: any) => pt.pitchType === selectedPitchType) ?? null;
  }, [activePitcher, selectedPitchType]);

  return (
    <div className="space-y-4" data-testid="module-mlb-pitch-movement">
      <SeasonBar
        season={season}
        setSeason={setSeason}
        resolvedSeason={data?.season}
        resolvedAuto={data?.resolvedAutomatically}
        updatedAt={data?.updatedAt}
        onRefresh={() => refetch()}
        isFetching={isFetching}
        sourceLabel="Baseball Savant Pitch Movement"
      />

      {showSummary ? (
        <BreakdownSummaryGuide moduleId="mlb-pitch-movement" />
      ) : isLoading ? (
        <LoadingPanel label="Loading Statcast Pitch Movement Fingerprints..." />
      ) : error || data?.error ? (
        <ErrorPanel message={data?.error ?? (error as Error)?.message ?? "Request failed"} onRetry={() => refetch()} />
      ) : (
        <>
          <LiveDataSummaryCard
            moduleId="mlb-pitch-movement"
            liveContext={{ data, activePitcher, selectedPitch }}
            onClearSelection={selectedPitch ? () => setSelectedPitchType(null) : undefined}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-card border border-sky-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Widest Movement Arsenal</p>
              <p className="text-lg font-extrabold text-sky-400 mt-0.5 truncate">
                {data.summary?.widestArsenal ? `${data.summary.widestArsenal.name} (${data.summary.widestArsenal.team})` : "—"}
              </p>
              <p className="text-[11px] font-mono text-foreground/70">{data.summary?.widestArsenal?.arsenalScore}" total spread</p>
            </div>
            <div className="bg-card border border-red-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Hardest Qualified Pitch</p>
              <p className="text-lg font-extrabold text-red-400 mt-0.5 truncate">{data.summary?.hardestPitch?.name ?? "—"}</p>
              <p className="text-[11px] font-mono text-foreground/70">
                {data.summary?.hardestPitch?.avgSpeed} mph ({data.summary?.hardestPitch?.pitchName})
              </p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Qualified Pitchers</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5">{data.summary?.totalPitchers ?? 0}</p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Pitch Offerings Mapped</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5">{data.summary?.totalPitchOfferings ?? 0}</p>
            </div>
          </div>

          {/* Pitcher Movement Fingerprint Explorer */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-card border border-border rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-foreground">Select Pitcher</h3>
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search pitcher/team..."
                  className="px-2.5 py-1 rounded-lg bg-background border border-border text-xs w-40"
                />
              </div>
              <div className="max-h-[320px] overflow-y-auto divide-y divide-border/50">
                {filteredPitchers.slice(0, 80).map(p => (
                  <button
                    key={p.pitcherId}
                    onClick={() => { setSelectedPitcherId(p.pitcherId); setSelectedPitchType(null); }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 text-left text-xs transition-colors ${
                      activePitcher?.pitcherId === p.pitcherId ? "bg-primary/15 text-primary font-bold" : "hover:bg-accent/40 text-foreground"
                    }`}
                  >
                    <span>
                      {p.name} <span className="text-muted-foreground font-mono">({p.team} · {p.hand}HP)</span>
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">{p.pitchCount}p · {p.maxVelo} mph</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 bg-card border border-border rounded-xl p-4 space-y-3">
              {activePitcher ? (
                <>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <h3 className="text-base font-extrabold text-foreground">
                        {activePitcher.name} <span className="text-xs font-mono text-muted-foreground">({activePitcher.team} · {activePitcher.hand}HP)</span>
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Movement Fingerprint · Horizontal Break vs. Induced Vertical Break (inches)
                      </p>
                    </div>
                    <span className="text-xs font-mono font-bold text-sky-400">
                      Arsenal Spread: {activePitcher.arsenalScore}"
                    </span>
                  </div>

                  {/* SVG Movement Plot (-24..+24 in X, -24..+24 in Y) */}
                  <svg viewBox="0 0 440 286" className="w-full h-auto max-h-[290px]">
                    <rect x="54" y="16" width="364" height="222" rx="8" fill="rgba(15,23,42,0.22)" stroke="rgba(148,163,184,0.22)" />
                    {/* Concentric reference rings at 12" and 20" break */}
                    <circle cx="236" cy="127" r="52" fill="none" stroke="rgba(148,163,184,0.12)" strokeDasharray="3 3" />
                    <circle cx="236" cy="127" r="96" fill="none" stroke="rgba(148,163,184,0.12)" strokeDasharray="3 3" />
                    {/* Numeric X ticks (Horizontal Break) */}
                    {[-24, -12, 0, 12, 24].map(val => {
                      const gx = 236 + (val / 24) * 172;
                      return (
                        <g key={val}>
                          <line x1={gx} y1="16" x2={gx} y2="238" stroke={val === 0 ? "rgba(148,163,184,0.45)" : "rgba(148,163,184,0.12)"} strokeDasharray={val === 0 ? "4 4" : undefined} />
                          <text x={gx} y="254" textAnchor="middle" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                            {val > 0 ? `+${val}"` : `${val}"`}
                          </text>
                        </g>
                      );
                    })}
                    {/* Numeric Y ticks (Induced Vertical Break) */}
                    {[-24, -12, 0, 12, 24].map(val => {
                      const gy = 127 - (val / 24) * 102;
                      return (
                        <g key={val}>
                          <line x1="54" y1={gy} x2="418" y2={gy} stroke={val === 0 ? "rgba(148,163,184,0.45)" : "rgba(148,163,184,0.12)"} strokeDasharray={val === 0 ? "4 4" : undefined} />
                          <text x="46" y={gy + 3} textAnchor="end" fontSize="9.5" fill="currentColor" opacity={0.65} fontFamily="monospace">
                            {val > 0 ? `+${val}"` : `${val}"`}
                          </text>
                        </g>
                      );
                    })}
                    {/* Edge labels */}
                    <rect x="196" y="21" width="80" height="15" rx="4" fill="rgba(15,23,42,0.72)" />
                    <text x="236" y="31.5" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#38bdf8">↑ RISE (IVB)</text>
                    <rect x="196" y="218" width="80" height="15" rx="4" fill="rgba(15,23,42,0.72)" />
                    <text x="236" y="228.5" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#f87171">↓ DROP (IVB)</text>
                    {activePitcher.pitches.map((pt: any) => {
                      const cx = Math.max(64, Math.min(408, 236 + (pt.horizBreak / 24) * 172));
                      const cy = Math.max(26, Math.min(228, 127 - (pt.ivb / 24) * 102));
                      const r = Math.max(8, Math.min(19, 6 + pt.usagePct / 4));
                      const col = PITCH_COLOR[pt.pitchType] ?? "#94a3b8";
                      const isSel = selectedPitchType === pt.pitchType;
                      return (
                        <g
                          key={pt.pitchType}
                          onClick={() => setSelectedPitchType(prev => (prev === pt.pitchType ? null : pt.pitchType))}
                          className="cursor-pointer"
                          data-testid={`pitch-bubble-${pt.pitchType}`}
                        >
                          <title>{`${pt.pitchName} (${pt.avgSpeed} mph, ${pt.usagePct}% usage, IVB ${pt.ivb}", HB ${pt.horizBreak}") — Click to break down`}</title>
                          {isSel && <circle cx={cx} cy={cy} r={r + 4.5} fill="rgba(245,158,11,0.18)" stroke="#f59e0b" strokeWidth={2.2} />}
                          <circle cx={cx} cy={cy} r={r} fill={col} fillOpacity={isSel ? 0.98 : 0.86} stroke={isSel ? "#ffffff" : "#0f172a"} strokeWidth={isSel ? 2 : 1.5} />
                          <text x={cx} y={cy + 3.2} textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#0f172a">
                            {pt.pitchType}
                          </text>
                        </g>
                      );
                    })}
                    <text x="236" y="276" textAnchor="middle" fontSize="10" fontWeight="600" fill="currentColor" opacity={0.75}>
                      ← Glove/Arm Break · Horizontal Break (in) · Opposite Break →
                    </text>
                    <text x="14" y="127" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="currentColor" opacity={0.72} transform="rotate(-90 14 127)">
                      Induced Vertical Break (in)
                    </text>
                  </svg>

                  {/* Pitch Arsenal Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-accent/40 text-foreground/70">
                        <tr>
                          <th className="text-left px-2.5 py-1.5">Pitch</th>
                          <th className="text-right px-2 py-1.5">Usage</th>
                          <th className="text-right px-2 py-1.5">Velo</th>
                          <th className="text-right px-2 py-1.5">IVB (in)</th>
                          <th className="text-right px-2 py-1.5">HB (in)</th>
                          <th className="text-right px-2 py-1.5">vs Avg Z</th>
                          <th className="text-right px-2 py-1.5">vs Avg X</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {activePitcher.pitches.map((pt: any) => (
                          <tr key={pt.pitchType}>
                            <td className="px-2.5 py-1.5 font-bold flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: PITCH_COLOR[pt.pitchType] ?? "#94a3b8" }} />
                              {pt.pitchName}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono">{pt.usagePct.toFixed(1)}%</td>
                            <td className="px-2 py-1.5 text-right font-mono font-bold">{pt.avgSpeed.toFixed(1)}</td>
                            <td className="px-2 py-1.5 text-right font-mono">{pt.ivb >= 0 ? "+" : ""}{pt.ivb}"</td>
                            <td className="px-2 py-1.5 text-right font-mono">{pt.horizBreak >= 0 ? "+" : ""}{pt.horizBreak}"</td>
                            <td className="px-2 py-1.5 text-right font-mono">{pt.diffZ >= 0 ? "+" : ""}{pt.diffZ}"</td>
                            <td className="px-2 py-1.5 text-right font-mono">{pt.diffX >= 0 ? "+" : ""}{pt.diffX}"</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 5. MLB — OCTOBER SHIFTS (REGULAR SEASON VS POSTSEASON)
// ============================================================================

function MlbOctoberShiftsView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [tab, setTab] = useState<"hitters" | "pitchers">("hitters");
  const [search, setSearch] = useState("");
  const { data, isLoading, error, refetch, isFetching } = useQuery<any>({
    queryKey: ["/api/data-breakdown/mlb-october-shifts", season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/mlb-october-shifts?season=${season}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const hitters: any[] = data?.hitters ?? [];
  const pitchers: any[] = data?.pitchers ?? [];
  const q = search.trim().toLowerCase();
  const filteredHitters = hitters.filter(h => !q || h.name.toLowerCase().includes(q) || h.team.toLowerCase().includes(q));
  const filteredPitchers = pitchers.filter(p => !q || p.name.toLowerCase().includes(q) || p.team.toLowerCase().includes(q));

  return (
    <div className="space-y-4" data-testid="module-mlb-october-shifts">
      <SeasonBar
        season={season}
        setSeason={setSeason}
        resolvedSeason={data?.season}
        resolvedAuto={data?.resolvedAutomatically}
        updatedAt={data?.updatedAt}
        onRefresh={() => refetch()}
        isFetching={isFetching}
        sourceLabel="Official MLB Stats API (Reg vs. Postseason)"
      />

      {showSummary ? (
        <BreakdownSummaryGuide moduleId="mlb-october-shifts" />
      ) : isLoading ? (
        <LoadingPanel label="Comparing Regular Season vs. October Postseason..." />
      ) : error || data?.error ? (
        <ErrorPanel message={data?.error ?? (error as Error)?.message ?? "Request failed"} onRetry={() => refetch()} />
      ) : (
        <>
          <LiveDataSummaryCard moduleId="mlb-october-shifts" liveContext={{ data }} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">League OPS Shift (Oct)</p>
              <p className={`text-2xl font-extrabold mt-0.5 font-mono ${(data.summary?.leagueOpsShift ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                {(data.summary?.leagueOpsShift ?? 0) >= 0 ? "+" : ""}{(data.summary?.leagueOpsShift ?? 0).toFixed(3)}
              </p>
              <p className="text-[11px] text-muted-foreground font-mono">
                {data.summary?.avgRegOps?.toFixed(3)} → {data.summary?.avgPostOps?.toFixed(3)}
              </p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">League ERA Shift (Oct)</p>
              <p className={`text-2xl font-extrabold mt-0.5 font-mono ${(data.summary?.leagueEraShift ?? 0) <= 0 ? "text-emerald-400" : "text-red-400"}`}>
                {(data.summary?.leagueEraShift ?? 0) >= 0 ? "+" : ""}{(data.summary?.leagueEraShift ?? 0).toFixed(2)}
              </p>
              <p className="text-[11px] text-muted-foreground font-mono">
                {data.summary?.avgRegEra?.toFixed(2)} → {data.summary?.avgPostEra?.toFixed(2)}
              </p>
            </div>
            <div className="bg-card border border-emerald-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Biggest October Riser</p>
              <p className="text-lg font-extrabold text-emerald-400 mt-0.5 truncate">{data.summary?.biggestRiser?.name ?? "—"}</p>
              <p className="text-[11px] font-mono text-foreground/70">
                +{data.summary?.biggestRiser?.opsDelta?.toFixed(3)} OPS ({data.summary?.biggestRiser?.postOps?.toFixed(3)} Oct)
              </p>
            </div>
            <div className="bg-card border border-red-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Biggest October Faller</p>
              <p className="text-lg font-extrabold text-red-400 mt-0.5 truncate">{data.summary?.biggestFaller?.name ?? "—"}</p>
              <p className="text-[11px] font-mono text-foreground/70">
                {data.summary?.biggestFaller?.opsDelta?.toFixed(3)} OPS ({data.summary?.biggestFaller?.postOps?.toFixed(3)} Oct)
              </p>
            </div>
          </div>

          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setTab("hitters")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${tab === "hitters" ? "bg-primary/15 text-primary border-primary/40" : "border-border text-muted-foreground"}`}
                >
                  Hitters ({hitters.length})
                </button>
                <button
                  onClick={() => setTab("pitchers")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${tab === "pitchers" ? "bg-primary/15 text-primary border-primary/40" : "border-border text-muted-foreground"}`}
                >
                  Pitchers ({pitchers.length})
                </button>
              </div>
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search player or team..."
                className="px-2.5 py-1 rounded-lg bg-background border border-border text-xs"
              />
            </div>

            {tab === "hitters" ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-accent/40 text-foreground/70">
                    <tr>
                      <th className="text-left px-3 py-2">Hitter</th>
                      <th className="text-left px-2 py-2">Team</th>
                      <th className="text-right px-2 py-2">Oct PA</th>
                      <th className="text-right px-2 py-2">Oct HR</th>
                      <th className="text-right px-2 py-2">Reg OPS</th>
                      <th className="text-right px-2 py-2">Oct OPS</th>
                      <th className="text-right px-2 py-2">OPS Shift</th>
                      <th className="text-right px-3 py-2">K% Shift</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredHitters.map(h => (
                      <tr key={h.playerId} className="hover:bg-accent/25">
                        <td className="px-3 py-2 font-bold text-foreground">{h.name}</td>
                        <td className="px-2 py-2 text-muted-foreground">{h.team}</td>
                        <td className="px-2 py-2 text-right font-mono">{h.postPa}</td>
                        <td className="px-2 py-2 text-right font-mono">{h.postHr}</td>
                        <td className="px-2 py-2 text-right font-mono">{h.regOps.toFixed(3)}</td>
                        <td className="px-2 py-2 text-right font-mono font-bold">{h.postOps.toFixed(3)}</td>
                        <td className={`px-2 py-2 text-right font-mono font-extrabold ${h.opsDelta >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                          {h.opsDelta >= 0 ? "+" : ""}{h.opsDelta.toFixed(3)}
                        </td>
                        <td className={`px-3 py-2 text-right font-mono ${h.kPctDelta <= 0 ? "text-emerald-400" : "text-red-400"}`}>
                          {h.kPctDelta >= 0 ? "+" : ""}{h.kPctDelta.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-accent/40 text-foreground/70">
                    <tr>
                      <th className="text-left px-3 py-2">Pitcher</th>
                      <th className="text-left px-2 py-2">Team</th>
                      <th className="text-right px-2 py-2">Oct IP</th>
                      <th className="text-right px-2 py-2">Reg ERA</th>
                      <th className="text-right px-2 py-2">Oct ERA</th>
                      <th className="text-right px-2 py-2">ERA Shift</th>
                      <th className="text-right px-2 py-2">Reg K/9</th>
                      <th className="text-right px-3 py-2">Oct K/9</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredPitchers.map(p => (
                      <tr key={p.playerId} className="hover:bg-accent/25">
                        <td className="px-3 py-2 font-bold text-foreground">{p.name}</td>
                        <td className="px-2 py-2 text-muted-foreground">{p.team}</td>
                        <td className="px-2 py-2 text-right font-mono">{p.postIp}</td>
                        <td className="px-2 py-2 text-right font-mono">{p.regEra.toFixed(2)}</td>
                        <td className="px-2 py-2 text-right font-mono font-bold">{p.postEra.toFixed(2)}</td>
                        <td className={`px-2 py-2 text-right font-mono font-extrabold ${p.eraDelta <= 0 ? "text-emerald-400" : "text-red-400"}`}>
                          {p.eraDelta >= 0 ? "+" : ""}{p.eraDelta.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">{p.regK9.toFixed(1)}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold">{p.postK9.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 6. MLB — POSTSEASON BONUS POOL & ROSTER PAY LEVERAGE
// ============================================================================

function MlbPostseasonPoolView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [selectedTierIdx, setSelectedTierIdx] = useState(0);
  const [baseSalary, setBaseSalary] = useState(780000);
  const { data, isLoading, error, refetch, isFetching } = useQuery<any>({
    queryKey: ["/api/data-breakdown/mlb-postseason-pool", season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/mlb-postseason-pool?season=${season}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const cbaTiers: any[] = data?.cbaTiers ?? [];
  const activeTier = cbaTiers[selectedTierIdx] ?? cbaTiers[0];
  const bonusPayout = activeTier?.fullShare ?? 0;
  const salaryBoostPct = baseSalary > 0 ? (bonusPayout / baseSalary) * 100 : 0;

  return (
    <div className="space-y-4" data-testid="module-mlb-postseason-pool">
      <SeasonBar
        season={season}
        setSeason={setSeason}
        resolvedSeason={data?.season}
        resolvedAuto={data?.resolvedAutomatically}
        updatedAt={data?.updatedAt}
        onRefresh={() => refetch()}
        isFetching={isFetching}
        sourceLabel="MLB Stats API Postseason Bracket + CBA Pool Formula"
      />

      {showSummary ? (
        <BreakdownSummaryGuide moduleId="mlb-postseason-pool" />
      ) : isLoading ? (
        <LoadingPanel label="Loading MLB Postseason Pool & Roster Pay Leverage..." />
      ) : error || data?.error ? (
        <ErrorPanel message={data?.error ?? (error as Error)?.message ?? "Request failed"} onRetry={() => refetch()} />
      ) : (
        <>
          <LiveDataSummaryCard moduleId="mlb-postseason-pool" liveContext={{ data }} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-card border border-amber-500/30 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">World Series Champion</p>
              <p className="text-lg font-extrabold text-amber-400 mt-0.5 truncate">{data.summary?.champion ?? "TBD"}</p>
              <p className="text-[11px] font-mono text-foreground/70">{data.season} Postseason</p>
            </div>
            <div className="bg-card border border-emerald-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Est. Champ Full Share</p>
              <p className="text-2xl font-extrabold text-emerald-400 mt-0.5 font-mono">
                ${(data.summary?.championFullShare ?? 0).toLocaleString()}
              </p>
              <p className="text-[11px] text-muted-foreground">36% of total players' pool</p>
            </div>
            <div className="bg-card border border-sky-500/25 rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Pre-Arb Pay Boost</p>
              <p className="text-2xl font-extrabold text-sky-400 mt-0.5 font-mono">
                +{data.summary?.minSalaryBoostPct ?? 0}%
              </p>
              <p className="text-[11px] text-muted-foreground">On ${(data.mlbMinSalary ?? 780000).toLocaleString()} MLB min</p>
            </div>
            <div className="bg-card border border-border rounded-xl p-3.5">
              <p className="text-[11px] text-muted-foreground font-semibold">Est. Total Players' Pool</p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5 font-mono">
                ${((data.totalPool ?? 0) / 1e6).toFixed(1)}M
              </p>
              <p className="text-[11px] text-muted-foreground">{data.summary?.playoffTeams ?? 12} playoff clubs</p>
            </div>
          </div>

          {/* Interactive Roster Pay Leverage Calculator */}
          <div className="bg-card border border-border rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h3 className="text-sm font-bold text-foreground">Interactive Roster Pay Leverage Calculator</h3>
                <p className="text-xs text-muted-foreground">
                  Compare how much a single postseason full share boosts a pre-arb rookie vs. a veteran star.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-foreground/70 mb-1">Team Postseason Finish</label>
                <select
                  value={selectedTierIdx}
                  onChange={e => setSelectedTierIdx(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-background border border-border text-xs font-semibold"
                >
                  {cbaTiers.map((t, i) => (
                    <option key={t.round} value={i}>{t.round} ({t.perTeamPct}% pool)</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-foreground/70 mb-1">Player Base Salary</label>
                <div className="flex gap-1.5 flex-wrap">
                  {[
                    { label: "$780K Min", val: 780000 },
                    { label: "$2.5M Arb", val: 2500000 },
                    { label: "$12M Vet", val: 12000000 },
                    { label: "$35M Star", val: 35000000 },
                  ].map(preset => (
                    <button
                      key={preset.val}
                      onClick={() => setBaseSalary(preset.val)}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border ${
                        baseSalary === preset.val ? "bg-primary/15 text-primary border-primary/40" : "border-border text-muted-foreground"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase text-emerald-400">Effective Pay Boost</p>
                <p className="text-xl font-extrabold font-mono text-emerald-400">
                  +{salaryBoostPct.toFixed(1)}% <span className="text-xs font-normal text-foreground/75">(${bonusPayout.toLocaleString()})</span>
                </p>
              </div>
            </div>
          </div>

          {/* Playoff Teams Payout Table */}
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-3 border-b border-border flex items-center justify-between">
              <h3 className="text-sm font-bold text-foreground">{data.season} Postseason Clubs &amp; Estimated Shares</h3>
              <span className="text-[11px] text-muted-foreground">Live MLB bracket results × CBA share rules</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-accent/40 text-foreground/70">
                  <tr>
                    <th className="text-left px-3 py-2">Club</th>
                    <th className="text-left px-2 py-2">Finish</th>
                    <th className="text-right px-2 py-2">Pool %</th>
                    <th className="text-right px-2 py-2">Team Pool</th>
                    <th className="text-right px-2 py-2">Est. Full Share</th>
                    <th className="text-right px-3 py-2">Min-Salary Boost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {(data.teams ?? []).map((t: any) => (
                    <tr key={t.id} className="hover:bg-accent/25">
                      <td className="px-3 py-2 font-bold text-foreground">{t.name}</td>
                      <td className="px-2 py-2 text-muted-foreground">{t.round}</td>
                      <td className="px-2 py-2 text-right font-mono">{t.poolPct}%</td>
                      <td className="px-2 py-2 text-right font-mono">${t.teamPool.toLocaleString()}</td>
                      <td className="px-2 py-2 text-right font-mono font-bold text-emerald-400">${t.estFullSharePayout.toLocaleString()}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-sky-400">+{t.minSalaryBoostPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 7–11. BASEBALL SAVANT STATCAST MODULES (Luck Meter, HR Quality, Speed &
//        Steals, Swing/Take Run Value, Plate Discipline)
// ============================================================================

interface ScatterPoint { id: string; x: number; y: number; color: string; tip: string; row: any }

/** Shared light-theme scatter used by the Savant modules. */
function SavantScatter({
  points, xLabel, yLabel, xFmt, yFmt, refX, refY, diagonal, quadrants, selectedId, onSelect, invertY,
}: {
  points: ScatterPoint[];
  xLabel: string;
  yLabel: string;
  xFmt: (v: number) => string;
  yFmt: (v: number) => string;
  refX?: number | null;
  refY?: number | null;
  diagonal?: boolean;
  quadrants?: { pos: "tl" | "tr" | "bl" | "br"; text: string; color: string }[];
  selectedId?: string | null;
  onSelect: (row: any | null) => void;
  invertY?: boolean;
}) {
  const [hover, setHover] = useState<ScatterPoint | null>(null);
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 640);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  if (!points.length) return <p className="text-xs text-muted-foreground p-4">No players match this view.</p>;
  // Phones get a narrower drawing area so labels stay legible instead of shrinking with a wide viewBox.
  const W = narrow ? 360 : 680, H = narrow ? 320 : 300, L = narrow ? 48 : 60, R = 12, T = 16, B = 44;
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (diagonal) { x0 = y0 = Math.min(x0, y0); x1 = y1 = Math.max(x1, y1); }
  const px = (x1 - x0) * 0.05 || 1, py = (y1 - y0) * 0.06 || 1;
  x0 -= px; x1 += px; y0 -= py; y1 += py;
  const sx = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const sy = (v: number) => invertY ? T + ((v - y0) / (y1 - y0)) * (H - T - B) : H - B - ((v - y0) / (y1 - y0)) * (H - T - B);
  const ticks = (a: number, b: number) => [0, 0.25, 0.5, 0.75, 1].map(k => a + (b - a) * k);
  const active = hover ?? points.find(p => p.id === selectedId) ?? null;
  const qPos = { tl: [L + 8, T + 14, "start"], tr: [W - R - 8, T + 14, "end"], bl: [L + 8, H - B - 8, "start"], br: [W - R - 8, H - B - 8, "end"] } as const;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${yLabel} vs ${xLabel}`}>
      <rect x={L} y={T} width={W - L - R} height={H - T - B} rx={8} fill="rgba(19,35,58,0.03)" stroke="rgba(19,35,58,0.12)" />
      {ticks(x0, x1).map((v, i) => (
        <g key={`x${i}`}>
          <line x1={sx(v)} x2={sx(v)} y1={T} y2={H - B} stroke="rgba(19,35,58,0.07)" />
          <text x={sx(v)} y={H - B + 14} fontSize={10} textAnchor="middle" fill="#3D4B58" fontFamily="monospace">{xFmt(v)}</text>
        </g>
      ))}
      {ticks(y0, y1).map((v, i) => (
        <g key={`y${i}`}>
          <line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} stroke="rgba(19,35,58,0.07)" />
          <text x={L - 6} y={sy(v) + 3} fontSize={10} textAnchor="end" fill="#3D4B58" fontFamily="monospace">{yFmt(v)}</text>
        </g>
      ))}
      {diagonal && <line x1={sx(x0)} y1={sy(y0)} x2={sx(x1)} y2={sy(y1)} stroke="#D4A843" strokeWidth={1.5} strokeDasharray="6 4" />}
      {refX != null && <line x1={sx(refX)} x2={sx(refX)} y1={T} y2={H - B} stroke="rgba(19,35,58,0.35)" strokeDasharray="4 4" />}
      {refY != null && <line x1={L} x2={W - R} y1={sy(refY)} y2={sy(refY)} stroke="rgba(19,35,58,0.35)" strokeDasharray="4 4" />}
      {quadrants?.map(q => { const [x, y, a] = qPos[q.pos]; return <text key={q.pos} x={x} y={y} fontSize={10} fontWeight={800} textAnchor={a} fill={q.color}>{q.text}</text>; })}
      {points.map(p => {
        const on = active?.id === p.id;
        return (
          <g key={p.id} className="cursor-pointer"
            onClick={() => onSelect(selectedId === p.id ? null : p.row)}
            onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)}>
            <title>{p.tip}</title>
            {on && <circle cx={sx(p.x)} cy={sy(p.y)} r={9} fill="rgba(212,168,67,0.25)" stroke="#D4A843" strokeWidth={2} />}
            <circle cx={sx(p.x)} cy={sy(p.y)} r={on ? 5.5 : 3.8} fill={p.color} fillOpacity={on ? 1 : 0.78} stroke="#fff" strokeWidth={0.8} />
          </g>
        );
      })}
      {active && (() => {
        const w = Math.min(W - L - R - 4, Math.max(120, Math.round(active.tip.length * 5.6 + 14)));
        const bx = Math.max(L + 2, Math.min(W - R - w - 2, sx(active.x) > W / 2 ? sx(active.x) - 12 - w : sx(active.x) + 12));
        const by = Math.max(T + 2, Math.min(H - B - 20, sy(active.y) - 10));
        return (
          <g className="pointer-events-none">
            <rect x={bx} y={by} width={w} height={19} rx={4} fill="#13233A" />
            <text x={bx + w / 2} y={by + 13} textAnchor="middle" fontSize={10} fontWeight={700} fill="#F6F1E7">{active.tip}</text>
          </g>
        );
      })()}
      <text x={(L + W - R) / 2} y={H - 8} textAnchor="middle" fontSize={11} fontWeight={700} fill="#3D4B58">{xLabel}</text>
      <text x={14} y={(T + H - B) / 2} textAnchor="middle" fontSize={11} fontWeight={700} fill="#3D4B58" transform={`rotate(-90 14 ${(T + H - B) / 2})`}>{yLabel}</text>
    </svg>
  );
}

function KpiCard({ label, name, detail, tone }: { label: string; name?: string | null; detail?: string; tone: "red" | "green" | "blue" | "amber" | "neutral" }) {
  const border = { red: "border-red-500/30", green: "border-emerald-500/30", blue: "border-sky-500/30", amber: "border-amber-500/30", neutral: "border-border" }[tone];
  const text = { red: "text-red-700", green: "text-emerald-700", blue: "text-sky-700", amber: "text-amber-700", neutral: "text-foreground" }[tone];
  return (
    <div className={`bg-card border ${border} rounded-xl p-3.5 min-w-0`}>
      <p className="text-[11px] text-muted-foreground font-semibold">{label}</p>
      <p className={`text-base sm:text-lg font-extrabold ${text} mt-0.5 truncate`}>{name ?? "—"}</p>
      {detail && <p className="text-[11px] font-mono text-foreground/70 truncate">{detail}</p>}
    </div>
  );
}

function FilterPills({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {options.map(o => (
        <button key={o} type="button" onClick={() => onChange(o)}
          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${value === o ? "bg-primary/15 text-primary border-primary/40" : "border-border text-muted-foreground hover:bg-accent"}`}>
          {o}
        </button>
      ))}
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <Search size={13} className="absolute left-2.5 top-2 text-muted-foreground" />
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="pl-8 pr-3 py-1 rounded-lg bg-background border border-border text-xs w-44" />
    </div>
  );
}

const avg3 = (v: any) => (v == null || !Number.isFinite(+v) ? "—" : (+v).toFixed(3).replace(/^0\./, "."));
const sgn = (v: any, d = 1) => (v == null || !Number.isFinite(+v) ? "—" : `${+v > 0 ? "+" : ""}${(+v).toFixed(d)}`);
const sgnAvg = (v: any) => (v == null || !Number.isFinite(+v) ? "—" : `${+v > 0 ? "+" : +v < 0 ? "−" : ""}${Math.abs(+v).toFixed(3).replace(/^0\./, ".")}`);
const toneCls = (v: any, good = 0) => (v == null ? "" : +v > good ? "text-emerald-700" : +v < -good ? "text-red-700" : "text-foreground");

function useSavantModule(key: string, season: string) {
  return useQuery<any>({
    queryKey: [`/api/data-breakdown/${key}`, season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/${key}?season=${season}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
    refetchInterval: 60 * 60 * 1000,
  });
}

function ModuleShell({ moduleKey, season, setSeason, q, showSummary, loadingLabel, children, sourceLabel = "Baseball Savant (Statcast)", hideSeason }: {
  moduleKey: AllBreakdownId; season: string; setSeason: (s: string) => void; q: ReturnType<typeof useSavantModule>;
  showSummary: boolean; loadingLabel: string; children: React.ReactNode; sourceLabel?: string; hideSeason?: boolean;
}) {
  const { data, isLoading, error, refetch, isFetching } = q;
  return (
    <div className="space-y-4" data-testid={`module-${moduleKey}`}>
      <SeasonBar season={season} setSeason={setSeason} resolvedSeason={data?.season} resolvedAuto={data?.resolvedAutomatically}
        updatedAt={data?.updatedAt} onRefresh={() => refetch()} isFetching={isFetching} sourceLabel={data?.source ?? sourceLabel} hideSelect={hideSeason} />
      {showSummary ? <BreakdownSummaryGuide moduleId={moduleKey} />
        : isLoading ? <LoadingPanel label={loadingLabel} />
        : error || data?.error ? <ErrorPanel message={data?.error ?? (error as Error)?.message ?? "Request failed"} onRetry={() => refetch()} />
        : children}
    </div>
  );
}

// ── 7. Luck Meter ───────────────────────────────────────────────────────────
function MlbLuckMeterView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [group, setGroup] = useState("Hitters");
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("mlb-luck-meter", season);
  const data = q.data;
  const isHit = group === "Hitters";
  useEffect(() => { setSelected(null); setFilter("All"); }, [group]);
  const all: any[] = (isHit ? data?.batters : data?.pitchers) ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    const thr = isHit ? 0.02 : 0.5;
    return all.filter(r => {
      if (filter === "Unlucky (Buy)" && !((r.gap ?? 0) >= thr)) return false;
      if (filter === "Lucky (Sell)" && !((r.gap ?? 0) <= -thr)) return false;
      if (s && !r.name.toLowerCase().includes(s)) return false;
      return true;
    }).sort((a, b) => Math.abs(b.gap ?? 0) - Math.abs(a.gap ?? 0));
  }, [all, filter, search, isHit]);
  const color = (g: number) => (g >= (isHit ? 0.02 : 0.5) ? "#15803d" : g <= -(isHit ? 0.02 : 0.5) ? "#b91c1c" : "#94a3b8");
  const points: ScatterPoint[] = rows.slice(0, 400).map(r => isHit
    ? { id: r.id, x: r.woba, y: r.xwoba, color: color(r.gap ?? 0), tip: `${r.name} · wOBA ${avg3(r.woba)} · xwOBA ${avg3(r.xwoba)}`, row: r }
    : { id: r.id, x: r.era, y: r.xera, color: color(r.gap ?? 0), tip: `${r.name} · ERA ${r.era?.toFixed(2)} · xERA ${r.xera?.toFixed(2)}`, row: r });
  const s = data?.summary ?? {};
  return (
    <ModuleShell moduleKey="mlb-luck-meter" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading Statcast expected stats...">
      <LiveDataSummaryCard moduleId="mlb-luck-meter" liveContext={{ data, group, filter, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Unluckiest Hitter" name={s.unluckiestHitter?.name} detail={`xwOBA ${sgnAvg(s.unluckiestHitter?.gap)} vs actual`} />
        <KpiCard tone="red" label="Luckiest Hitter" name={s.luckiestHitter?.name} detail={`xwOBA ${sgnAvg(s.luckiestHitter?.gap)} vs actual`} />
        <KpiCard tone="green" label="Unluckiest Pitcher" name={s.unluckiestPitcher?.name} detail={`ERA ${sgn(s.unluckiestPitcher?.gap, 2)} vs xERA`} />
        <KpiCard tone="red" label="Luckiest Pitcher" name={s.luckiestPitcher?.name} detail={`ERA ${sgn(s.luckiestPitcher?.gap, 2)} vs xERA`} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-foreground">{isHit ? "wOBA vs. Expected wOBA" : "ERA vs. Expected ERA"}</h3>
            <p className="text-xs text-muted-foreground">
              {isHit ? "Above the gold line = hitting into bad luck (buy). Below = results outrunning contact (sell)." : "Below the gold line = ERA worse than contact allowed (buy). Above = ERA better than expected (sell)."} Click a dot to break it down.
            </p>
          </div>
          <FilterPills value={group} options={["Hitters", "Pitchers"]} onChange={setGroup} />
        </div>
        <SavantScatter points={points} diagonal selectedId={selected?.id} onSelect={setSelected}
          xLabel={isHit ? "Actual wOBA →" : "Actual ERA →"} yLabel={isHit ? "Expected wOBA (xwOBA) ↑" : "Expected ERA (xERA) ↑"}
          xFmt={isHit ? avg3 : v => v.toFixed(2)} yFmt={isHit ? avg3 : v => v.toFixed(2)}
          quadrants={isHit ? [{ pos: "tl", text: "UNLUCKY · BUY", color: "#15803d" }, { pos: "br", text: "LUCKY · SELL", color: "#b91c1c" }]
            : [{ pos: "br", text: "UNLUCKY · BUY", color: "#15803d" }, { pos: "tl", text: "LUCKY · SELL", color: "#b91c1c" }]} />
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <FilterPills value={filter} options={["All", "Unlucky (Buy)", "Lucky (Sell)"]} onChange={setFilter} />
          <SearchBox value={search} onChange={setSearch} placeholder={isHit ? "Search hitter..." : "Search pitcher..."} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">{isHit ? "Hitter" : "Pitcher"}</th>
              <th className="text-right px-2 py-2">PA</th>
              {isHit ? <>
                <th className="text-right px-2 py-2">BA / xBA</th><th className="text-right px-2 py-2">SLG / xSLG</th>
                <th className="text-right px-2 py-2">wOBA / xwOBA</th><th className="text-right px-3 py-2">Gap</th>
              </> : <>
                <th className="text-right px-2 py-2">ERA / xERA</th><th className="text-right px-2 py-2">wOBA / xwOBA</th><th className="text-right px-3 py-2">ERA − xERA</th>
              </>}
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 60).map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{r.name}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.pa ?? "—"}</td>
                  {isHit ? <>
                    <td className="px-2 py-2 text-right font-mono">{avg3(r.ba)} / {avg3(r.xba)}</td>
                    <td className="px-2 py-2 text-right font-mono">{avg3(r.slg)} / {avg3(r.xslg)}</td>
                    <td className="px-2 py-2 text-right font-mono">{avg3(r.woba)} / {avg3(r.xwoba)}</td>
                    <td className={`px-3 py-2 text-right font-mono font-bold ${toneCls(r.gap, 0.015)}`}>{sgnAvg(r.gap)}</td>
                  </> : <>
                    <td className="px-2 py-2 text-right font-mono">{r.era?.toFixed(2)} / {r.xera?.toFixed(2)}</td>
                    <td className="px-2 py-2 text-right font-mono">{avg3(r.woba)} / {avg3(r.xwoba)}</td>
                    <td className={`px-3 py-2 text-right font-mono font-bold ${toneCls(r.gap, 0.3)}`}>{sgn(r.gap, 2)}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ── 8. Home Run Quality ─────────────────────────────────────────────────────
function MlbHrQualityView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("mlb-hr-quality", season);
  const data = q.data;
  const all: any[] = data?.rows ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all.filter(r => {
      if (filter === "Due for More" && !((r.diff ?? 0) <= -2)) return false;
      if (filter === "Running Hot" && !((r.diff ?? 0) >= 2)) return false;
      if (s && !r.name.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [all, filter, search]);
  const color = (d: number) => (d <= -2 ? "#15803d" : d >= 2 ? "#b91c1c" : "#94a3b8");
  const points: ScatterPoint[] = rows.map(r => ({ id: r.id, x: r.xhr, y: r.hr, color: color(r.diff ?? 0), tip: `${r.name} · ${r.hr} HR · ${r.xhr} xHR`, row: r }));
  const s = data?.summary ?? {};
  return (
    <ModuleShell moduleKey="mlb-hr-quality" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading Statcast home run tracking...">
      <LiveDataSummaryCard moduleId="mlb-hr-quality" liveContext={{ data, filter, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="neutral" label="HR Leader" name={s.leader?.name} detail={`${s.leader?.hr ?? "—"} HR · ${s.leader?.xhr ?? "—"} xHR`} />
        <KpiCard tone="green" label="Most Due for Power" name={s.mostDue?.name} detail={`${sgn(s.mostDue?.diff)} HR vs xHR`} />
        <KpiCard tone="red" label="Most Fortunate" name={s.mostFortunate?.name} detail={`${sgn(s.mostFortunate?.diff)} HR vs xHR`} />
        <KpiCard tone="amber" label="Top No-Doubter %" name={s.topNoDoubter?.name} detail={`${s.topNoDoubter?.noDoubterPct ?? "—"}% (lg ${s.leagueNoDoubterPct ?? "—"}%)`} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-foreground">Home Runs vs. Expected Home Runs</h3>
          <p className="text-xs text-muted-foreground">Every homer replayed in all 30 parks. Below the gold line = power is due (buy HR props). Above = park or wall luck (fade).</p>
        </div>
        <SavantScatter points={points} diagonal selectedId={selected?.id} onSelect={setSelected}
          xLabel="Expected HR (xHR) →" yLabel="Actual HR ↑" xFmt={v => v.toFixed(0)} yFmt={v => v.toFixed(0)}
          quadrants={[{ pos: "tl", text: "RUNNING HOT", color: "#b91c1c" }, { pos: "br", text: "DUE FOR MORE", color: "#15803d" }]} />
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <FilterPills value={filter} options={["All", "Due for More", "Running Hot"]} onChange={setFilter} />
          <SearchBox value={search} onChange={setSearch} placeholder="Search hitter..." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">Hitter</th><th className="text-right px-2 py-2">HR</th><th className="text-right px-2 py-2">xHR</th>
              <th className="text-right px-2 py-2">HR − xHR</th><th className="text-left px-3 py-2 min-w-[160px]">No-Doubt / Mostly / Doubter</th><th className="text-right px-3 py-2">Trot</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 60).map(r => {
                const nd = r.noDoubters ?? 0, mg = Math.max(0, (r.mostlyGone ?? 0) - nd), db = r.doubters ?? 0, tot = nd + mg + db || 1;
                return (
                  <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                    <td className="px-3 py-2 font-bold text-foreground">{r.name} <span className="text-muted-foreground font-normal">{r.team}</span></td>
                    <td className="px-2 py-2 text-right font-mono font-bold">{r.hr}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.xhr}</td>
                    <td className={`px-2 py-2 text-right font-mono font-bold ${(r.diff ?? 0) <= -2 ? "text-emerald-700" : (r.diff ?? 0) >= 2 ? "text-red-700" : ""}`}>{sgn(r.diff)}</td>
                    <td className="px-3 py-2">
                      <div className="flex h-3 rounded overflow-hidden" title={`${nd} no-doubters · ${mg} mostly gone · ${db} doubters`}>
                        <div style={{ width: `${(nd / tot) * 100}%`, background: "#b91c1c" }} />
                        <div style={{ width: `${(mg / tot) * 100}%`, background: "#f97316" }} />
                        <div style={{ width: `${(db / tot) * 100}%`, background: "#facc15" }} />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{r.trot != null ? `${r.trot}s` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-2 border-t border-border flex gap-3 flex-wrap text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: "#b91c1c" }} /> No-doubter (30/30 parks)</span>
          <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: "#f97316" }} /> Mostly gone (8–29)</span>
          <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: "#facc15" }} /> Doubter (≤7)</span>
        </div>
      </div>
    </ModuleShell>
  );
}

// ── 9. Speed & Steals ───────────────────────────────────────────────────────
function MlbSpeedStealsView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [group, setGroup] = useState("Runners");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("mlb-speed-steals", season);
  const data = q.data;
  const isRun = group === "Runners";
  useEffect(() => { setSelected(null); }, [group]);
  const all: any[] = (isRun ? data?.runners : data?.pitchers) ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    const base = s ? all.filter(r => r.name.toLowerCase().includes(s)) : all;
    return isRun ? base : [...base].sort((a, b) => (a.runsPrevented ?? 0) - (b.runsPrevented ?? 0));
  }, [all, search, isRun]);
  const lgSprint = data?.summary?.leagueAvgSprint ?? 27;
  const points: ScatterPoint[] = isRun
    ? rows.filter(r => r.stealRuns != null && (r.sb ?? 0) + (r.cs ?? 0) >= 3).map(r => ({
      id: r.id, x: r.sprintSpeed, y: r.stealRuns, color: (r.stealRuns ?? 0) > 0.5 ? "#15803d" : (r.stealRuns ?? 0) < -0.5 ? "#b91c1c" : "#94a3b8",
      tip: `${r.name} · ${r.sprintSpeed} ft/s · ${sgn(r.stealRuns)} steal runs`, row: r,
    }))
    : rows.filter(r => r.attemptRate != null).map(r => ({
      id: r.id, x: r.attemptRate, y: r.runsPrevented, color: (r.runsPrevented ?? 0) < -0.5 ? "#b91c1c" : (r.runsPrevented ?? 0) > 0.5 ? "#15803d" : "#94a3b8",
      tip: `${r.name} · ${r.attemptRate}% attempts · ${sgn(r.runsPrevented)} runs`, row: r,
    }));
  const s = data?.summary ?? {};
  return (
    <ModuleShell moduleKey="mlb-speed-steals" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading sprint speed and basestealing data...">
      <LiveDataSummaryCard moduleId="mlb-speed-steals" liveContext={{ data, group, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="blue" label="Fastest Runner" name={s.fastest?.name} detail={`${s.fastest?.sprintSpeed ?? "—"} ft/s (lg ${lgSprint})`} />
        <KpiCard tone="green" label="Top Steal Runs" name={s.topStealRuns?.name} detail={`${sgn(s.topStealRuns?.stealRuns)} runs · ${s.topStealRuns?.sb ?? 0} SB`} />
        <KpiCard tone="red" label="Easiest to Run On" name={s.easiestToRunOn?.name} detail={`${sgn(s.easiestToRunOn?.runsPrevented)} runs · ${s.easiestToRunOn?.sb ?? 0} SB`} />
        <KpiCard tone="amber" label="Toughest to Run On" name={s.toughestToRunOn?.name} detail={`${sgn(s.toughestToRunOn?.runsPrevented)} runs · ${s.toughestToRunOn?.pickoffs ?? 0} PK`} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-foreground">{isRun ? "Sprint Speed vs. Basestealing Runs" : "Attempt Rate vs. Run-Game Runs Prevented"}</h3>
            <p className="text-xs text-muted-foreground">
              {isRun ? "Fast and productive runners sit top-right. Dashed line = league-average sprint speed. Runners with 3+ attempts shown."
                : "Bottom = pitchers runners exploit (target opponent SB overs). Right = runners test him most often."}
            </p>
          </div>
          <FilterPills value={group} options={["Runners", "Pitchers"]} onChange={setGroup} />
        </div>
        <SavantScatter points={points} selectedId={selected?.id} onSelect={setSelected}
          refX={isRun ? lgSprint : null} refY={0}
          xLabel={isRun ? "Sprint speed (ft/s) →" : "Steal attempt rate allowed (%) →"} yLabel={isRun ? "Basestealing runs ↑" : "Runs prevented ↑"}
          xFmt={v => v.toFixed(1)} yFmt={v => v.toFixed(1)} />
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-end gap-2 flex-wrap">
          <SearchBox value={search} onChange={setSearch} placeholder={isRun ? "Search runner..." : "Search pitcher..."} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              {isRun ? <>
                <th className="text-left px-3 py-2">Runner</th><th className="text-right px-2 py-2">Sprint</th><th className="text-right px-2 py-2">HP→1B</th>
                <th className="text-right px-2 py-2">Bolts</th><th className="text-right px-2 py-2">SB / CS</th><th className="text-right px-2 py-2">Attempt %</th>
                <th className="text-right px-2 py-2">Lead</th><th className="text-right px-3 py-2">Steal Runs</th>
              </> : <>
                <th className="text-left px-3 py-2">Pitcher</th><th className="text-right px-2 py-2">SB / CS</th><th className="text-right px-2 py-2">Pickoffs</th>
                <th className="text-right px-2 py-2">Attempt %</th><th className="text-right px-3 py-2">Runs Prevented</th>
              </>}
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 60).map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{r.name} <span className="text-muted-foreground font-normal">{r.team ?? ""}</span></td>
                  {isRun ? <>
                    <td className="px-2 py-2 text-right font-mono font-bold">{r.sprintSpeed}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.hpTo1b ?? "—"}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.bolts ?? "—"}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.sb ?? "—"} / {r.cs ?? "—"}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.attemptRate != null ? `${r.attemptRate}%` : "—"}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.lead != null ? `${r.lead} ft` : "—"}</td>
                    <td className={`px-3 py-2 text-right font-mono font-bold ${toneCls(r.stealRuns, 0.3)}`}>{sgn(r.stealRuns)}</td>
                  </> : <>
                    <td className="px-2 py-2 text-right font-mono">{r.sb ?? "—"} / {r.cs ?? "—"}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.pickoffs ?? "—"}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.attemptRate != null ? `${r.attemptRate}%` : "—"}</td>
                    <td className={`px-3 py-2 text-right font-mono font-bold ${toneCls(r.runsPrevented, 0.3)}`}>{sgn(r.runsPrevented)}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ── 10. Swing / Take Run Value ──────────────────────────────────────────────
const REGIONS = [
  { key: "heart", label: "Heart", color: "#b91c1c" },
  { key: "shadow", label: "Shadow", color: "#f97316" },
  { key: "chase", label: "Chase", color: "#0284c7" },
  { key: "waste", label: "Waste", color: "#64748b" },
] as const;

function MlbSwingTakeView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [group, setGroup] = useState("Hitters");
  const [sortKey, setSortKey] = useState("Total");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("mlb-swing-take", season);
  const data = q.data;
  const isHit = group === "Hitters";
  useEffect(() => { setSelected(null); }, [group]);
  const all: any[] = (isHit ? data?.batters : data?.pitchers) ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    const k = sortKey === "Total" ? "all" : sortKey.toLowerCase();
    return all.filter(r => !s || r.name.toLowerCase().includes(s)).sort((a, b) => (b[k] ?? -99) - (a[k] ?? -99));
  }, [all, search, sortKey]);
  const top = rows.slice(0, 15);
  const maxAbs = Math.max(5, ...top.map(r => REGIONS.reduce((m, g) => Math.max(m, Math.abs(r[g.key] ?? 0)), 0)), ...top.map(r => Math.abs(r.all ?? 0) / 2));
  const s = data?.summary ?? {};
  return (
    <ModuleShell moduleKey="mlb-swing-take" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading swing/take run values...">
      <LiveDataSummaryCard moduleId="mlb-swing-take" liveContext={{ data, group, sortKey, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Top Hitter (Total)" name={s.topBatter?.name} detail={`${sgn(s.topBatter?.all)} runs`} />
        <KpiCard tone="blue" label="Top Pitcher (Total)" name={s.topPitcher?.name} detail={`${sgn(s.topPitcher?.all)} runs`} />
        <KpiCard tone="amber" label="Best Chase Discipline" name={s.bestChaseDiscipline?.name} detail={`${sgn(s.bestChaseDiscipline?.chase)} chase runs`} />
        <KpiCard tone="red" label="Most Heart Damage" name={s.bestHeartDamage?.name} detail={`${sgn(s.bestHeartDamage?.heart)} heart runs`} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-foreground">Run Value by Attack Region (Top 15)</h3>
            <p className="text-xs text-muted-foreground">{isHit ? "Runs a hitter gains from swing decisions in each region." : "Runs a pitcher saves attacking each region."} Bars right of center = positive value. Click a row to break it down.</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <FilterPills value={group} options={["Hitters", "Pitchers"]} onChange={setGroup} />
          </div>
        </div>
        <div className="mb-3"><FilterPills value={sortKey} options={["Total", "Heart", "Shadow", "Chase", "Waste"]} onChange={setSortKey} /></div>
        <div className="space-y-2">
          {top.map(r => (
            <button key={r.id} type="button" onClick={() => setSelected(selected?.id === r.id ? null : r)}
              className={`w-full text-left grid grid-cols-[minmax(96px,150px)_1fr_48px] items-center gap-2 rounded-lg px-1.5 py-1 ${selected?.id === r.id ? "bg-amber-500/10" : "hover:bg-accent/25"}`}>
              <span className="text-xs font-bold text-foreground truncate">{r.name}</span>
              <span className="grid grid-cols-4 gap-1">
                {REGIONS.map(g => {
                  const v = r[g.key] ?? 0, w = (Math.abs(v) / maxAbs) * 50;
                  return (
                    <span key={g.key} className="relative h-3.5 rounded-sm bg-accent/40" title={`${g.label} ${sgn(v)}`}>
                      <span className="absolute top-0 bottom-0 w-px bg-foreground/30" style={{ left: "50%" }} />
                      <span className="absolute top-0.5 bottom-0.5 rounded-sm" style={{ background: g.color, left: v >= 0 ? "50%" : `${50 - w}%`, width: `${w}%` }} />
                    </span>
                  );
                })}
              </span>
              <span className={`text-xs font-mono font-bold text-right ${toneCls(r.all, 0)}`}>{sgn(r.all)}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-3 flex-wrap mt-3 text-[11px] text-muted-foreground">
          {REGIONS.map(g => <span key={g.key} className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: g.color }} /> {g.label}</span>)}
          <span>· columns left → right</span>
        </div>
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-end gap-2">
          <SearchBox value={search} onChange={setSearch} placeholder={isHit ? "Search hitter..." : "Search pitcher..."} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">{isHit ? "Hitter" : "Pitcher"}</th><th className="text-right px-2 py-2">PA</th>
              {REGIONS.map(g => <th key={g.key} className="text-right px-2 py-2">{g.label}</th>)}<th className="text-right px-3 py-2">Total</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 60).map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{r.name}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.pa ?? "—"}</td>
                  {REGIONS.map(g => <td key={g.key} className={`px-2 py-2 text-right font-mono ${toneCls(r[g.key], 0.5)}`}>{sgn(r[g.key])}</td>)}
                  <td className={`px-3 py-2 text-right font-mono font-bold ${toneCls(r.all, 0)}`}>{sgn(r.all)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ── 11. Plate Discipline ────────────────────────────────────────────────────
const DISC_COLORS: Record<string, string> = {
  "Elite Eye": "#15803d", "Patient Power": "#0284c7", "Bat-to-Ball": "#7c3aed", "Contact Chaser": "#a16207", "Free Swinger": "#b91c1c", Balanced: "#64748b",
};

function MlbPlateDisciplineView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [archetype, setArchetype] = useState("All");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("mlb-plate-discipline", season);
  const data = q.data;
  const all: any[] = data?.rows ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all.filter(r => (archetype === "All" || r.archetype === archetype) && (!s || r.name.toLowerCase().includes(s)));
  }, [all, archetype, search]);
  const points: ScatterPoint[] = rows.map(r => ({ id: r.id, x: r.chasePct, y: r.whiffPct, color: DISC_COLORS[r.archetype] ?? "#64748b", tip: `${r.name} · ${r.chasePct}% chase · ${r.whiffPct}% whiff`, row: r }));
  const s = data?.summary ?? {};
  return (
    <ModuleShell moduleKey="mlb-plate-discipline" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading plate discipline data...">
      <LiveDataSummaryCard moduleId="mlb-plate-discipline" liveContext={{ data, archetype, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Lowest Chase %" name={s.lowestChase?.name} detail={`${s.lowestChase?.chasePct ?? "—"}% chase`} />
        <KpiCard tone="blue" label="Lowest Whiff %" name={s.lowestWhiff?.name} detail={`${s.lowestWhiff?.whiffPct ?? "—"}% whiff`} />
        <KpiCard tone="neutral" label="League Chase / Whiff" name={`${s.leagueChase ?? "—"}% / ${s.leagueWhiff ?? "—"}%`} detail={`${s.hitters ?? 0} hitters (200+ PA)`} />
        <KpiCard tone="amber" label="Elite Eye Hitters" name={String(all.filter(r => r.archetype === "Elite Eye").length)} detail="3+ pts below league chase & whiff" />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-foreground">Chase % vs. Whiff %</h3>
          <p className="text-xs text-muted-foreground">Bottom-left = rarely chases and rarely misses (Elite Eye). Top-right = Free Swingers who feed strikeout props. Dashed lines = league average; archetypes use a 3-point cushion around them.</p>
        </div>
        <SavantScatter points={points} selectedId={selected?.id} onSelect={setSelected} refX={s.leagueChase} refY={s.leagueWhiff}
          xLabel="Chase % (swings at pitches outside the zone) →" yLabel="Whiff % ↑" xFmt={v => `${v.toFixed(0)}%`} yFmt={v => `${v.toFixed(0)}%`}
          quadrants={[{ pos: "bl", text: "ELITE EYE", color: "#15803d" }, { pos: "tr", text: "FREE SWINGER", color: "#b91c1c" }, { pos: "tl", text: "PATIENT POWER", color: "#0284c7" }, { pos: "br", text: "CONTACT CHASER", color: "#a16207" }]} />
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <FilterPills value={archetype} options={["All", "Elite Eye", "Patient Power", "Bat-to-Ball", "Contact Chaser", "Free Swinger", "Balanced"]} onChange={setArchetype} />
          <SearchBox value={search} onChange={setSearch} placeholder="Search hitter..." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">Hitter</th><th className="text-right px-2 py-2">PA</th><th className="text-right px-2 py-2">Chase%</th>
              <th className="text-right px-2 py-2">Zone Swing%</th><th className="text-right px-2 py-2">Whiff%</th><th className="text-right px-2 py-2">K% / BB%</th>
              <th className="text-right px-2 py-2">xwOBA</th><th className="text-right px-2 py-2">Barrel%</th><th className="text-left px-3 py-2">Archetype</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 60).map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{r.name}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.pa}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.chasePct}%</td>
                  <td className="px-2 py-2 text-right font-mono">{r.zoneSwingPct ?? "—"}%</td>
                  <td className="px-2 py-2 text-right font-mono">{r.whiffPct}%</td>
                  <td className="px-2 py-2 text-right font-mono">{r.kPct ?? "—"} / {r.bbPct ?? "—"}</td>
                  <td className="px-2 py-2 text-right font-mono font-bold">{avg3(r.xwoba)}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.barrelPct ?? "—"}%</td>
                  <td className="px-3 py-2"><span className="px-2 py-0.5 rounded-full text-[10px] font-bold border border-border" style={{ color: DISC_COLORS[r.archetype] }}>{r.archetype}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ============================================================================
// NFL ADVANCED MODULES (nflverse play-by-play · FTN Data via nflverse)
// ============================================================================

const NFL_SRC = "nflverse play-by-play";
const NFL_POS_COLOR: Record<string, string> = { WR: "#13233A", TE: "#a16207", RB: "#15803d" };
const sg2 = (v: any) => sgn(v, 2);
const pc = (v: any, d = 1) => (v == null || !Number.isFinite(+v) ? "—" : `${(+v).toFixed(d)}%`);
const zoneAt = (zones: any[], depth: number, width?: number) => {
  const cells = width == null ? zones.slice(depth * 3, depth * 3 + 3) : [zones[depth * 3 + width]];
  const att = cells.reduce((s, c) => s + (c?.att ?? 0), 0);
  const epaSum = cells.reduce((s, c) => s + (c?.epa ?? 0) * (c?.att ?? 0), 0);
  const cmp = cells.reduce((s, c) => s + (c?.cmp ?? 0), 0);
  return { att, epa: att ? epaSum / att : null, cmpPct: att ? (cmp / att) * 100 : null };
};

function NflPickList({ items, value, onChange, label }: { items: { id: string; label: string }[]; value: string | null; onChange: (id: string) => void; label: string }) {
  return (
    <select value={value ?? ""} onChange={e => onChange(e.target.value)} aria-label={label}
      className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs max-w-[220px]">
      {items.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}
    </select>
  );
}

// ── QB Passing Zones ────────────────────────────────────────────────────────
function NflQbZonesView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [view, setView] = useState("Quarterbacks");
  const [metric, setMetric] = useState<ZoneMetric>("epa");
  const [selected, setSelected] = useState<any | null>(null);
  const [search, setSearch] = useState("");
  const q = useSavantModule("nfl-qb-zones", season);
  const data = q.data;
  const list: any[] = (view === "Quarterbacks" ? data?.qbs : data?.defenses) ?? [];
  const active = selected && list.some(r => r.id === selected.id) ? selected : list[0] ?? null;
  const league: any[] = data?.league ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return list.map(r => ({ ...r, deep: zoneAt(r.zones, 3), short: zoneAt(r.zones, 1), mid: zoneAt(r.zones, 2), middle: [0, 1, 2, 3].reduce((a, d) => a + (r.zones[d * 3 + 1]?.att ?? 0), 0) }))
      .filter(r => !s || r.name.toLowerCase().includes(s) || r.team.toLowerCase().includes(s));
  }, [list, search]);
  const qbs = (data?.qbs ?? []).map((r: any) => ({ ...r, deep: zoneAt(r.zones, 3) }));
  const bestDeep = [...qbs].filter(r => r.deep.att >= 15).sort((a, b) => (b.deep.epa ?? -9) - (a.deep.epa ?? -9))[0];
  const defs = (data?.defenses ?? []).map((r: any) => ({ ...r, deep: zoneAt(r.zones, 3), short: zoneAt(r.zones, 1) }));
  const softDeep = [...defs].sort((a, b) => (b.deep.epa ?? -9) - (a.deep.epa ?? -9))[0];
  const stingyShort = [...defs].sort((a, b) => (a.short.epa ?? 9) - (b.short.epa ?? 9))[0];
  const lgDeep = league.length ? zoneAt(league, 3) : null;
  return (
    <ModuleShell moduleKey="nfl-qb-zones" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading NFL passing zones..." sourceLabel={NFL_SRC}>
      <LiveDataSummaryCard moduleId="nfl-qb-zones" liveContext={{ data, view, selected: selected ? active : null }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Best Deep Passer (20+ yds)" name={bestDeep?.name} detail={bestDeep ? `${sg2(bestDeep.deep.epa)} EPA/att · ${bestDeep.deep.att} att` : undefined} />
        <KpiCard tone="red" label="Softest Deep Defense" name={softDeep?.team} detail={softDeep ? `${sg2(softDeep.deep.epa)} EPA/att allowed` : undefined} />
        <KpiCard tone="blue" label="Stingiest Short Defense" name={stingyShort?.team} detail={stingyShort ? `${sg2(stingyShort.short.epa)} EPA/att on 0–9 yd throws` : undefined} />
        <KpiCard tone="neutral" label="League Deep Comp %" name={pc(lgDeep?.cmpPct)} detail={lgDeep ? `${lgDeep.att} deep attempts · ${sg2(lgDeep.epa)} EPA/att` : undefined} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-foreground">{active ? `${active.name}${view === "Defenses" ? " defense — allowed" : ` (${active.team})`}` : "Passing zones"}</h3>
            <p className="text-xs text-muted-foreground">4 depth bands × 3 field sides. Each cell is compared with the league in that same zone; green is good for the offense.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <FilterPills value={view} options={["Quarterbacks", "Defenses"]} onChange={v => { setView(v); setSelected(null); }} />
            <NflPickList label="Choose player or defense" value={active?.id ?? null} onChange={id => setSelected(list.find(r => r.id === id) ?? null)}
              items={list.map(r => ({ id: r.id, label: view === "Quarterbacks" ? `${r.name} (${r.team})` : r.team }))} />
          </div>
        </div>
        <MetricPills ariaLabel="Zone metric" value={metric} onChange={setMetric} options={ZONE_METRICS} />
        {active && <div className="max-w-[560px]"><ZoneGrid zones={active.zones} league={league} metric={metric} minAtt={view === "Defenses" ? 8 : 5} testId="module-zone-grid" /></div>}
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-bold text-foreground">{view === "Quarterbacks" ? "Quarterbacks (100+ located attempts)" : "Pass defenses (allowed)"} · click a row to map it</p>
          <SearchBox value={search} onChange={setSearch} placeholder={view === "Quarterbacks" ? "Search QB..." : "Search team..."} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">{view === "Quarterbacks" ? "QB" : "Defense"}</th><th className="text-right px-2 py-2">Att</th>
              {view === "Quarterbacks" && <th className="text-right px-2 py-2">EPA/db</th>}
              <th className="text-right px-2 py-2">0–9 EPA</th><th className="text-right px-2 py-2">10–19 EPA</th><th className="text-right px-2 py-2">20+ EPA</th>
              <th className="text-right px-2 py-2">20+ Comp%</th><th className="text-right px-2 py-2">Deep Att %</th><th className="text-right px-2 py-2">Middle %</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 70).map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${active?.id === r.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{view === "Quarterbacks" ? <>{r.name} <span className="text-muted-foreground font-normal">{r.team}</span></> : r.team}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.att}</td>
                  {view === "Quarterbacks" && <td className={`px-2 py-2 text-right font-mono font-bold ${toneCls(r.epa, 0.02)}`}>{sg2(r.epa)}</td>}
                  <td className={`px-2 py-2 text-right font-mono ${toneCls(r.short.epa, 0.02)}`}>{sg2(r.short.epa)}</td>
                  <td className={`px-2 py-2 text-right font-mono ${toneCls(r.mid.epa, 0.02)}`}>{sg2(r.mid.epa)}</td>
                  <td className={`px-2 py-2 text-right font-mono ${toneCls(r.deep.epa, 0.02)}`}>{sg2(r.deep.epa)}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(r.deep.cmpPct)}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(r.att ? (r.deep.att / r.att) * 100 : null)}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(r.att ? (r.middle / r.att) * 100 : null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ── Rush Direction ──────────────────────────────────────────────────────────
function NflRushDirectionView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [view, setView] = useState("Rushers");
  const [metric, setMetric] = useState<LaneMetric>("ypc");
  const [selected, setSelected] = useState<any | null>(null);
  const [compareId, setCompareId] = useState<string>("");
  const [search, setSearch] = useState("");
  const q = useSavantModule("nfl-rush-direction", season);
  const data = q.data;
  const list: any[] = (view === "Rushers" ? data?.rushers : data?.defenses) ?? [];
  const active = selected && list.some(r => r.id === selected.id) ? selected : list[0] ?? null;
  const defenses: any[] = data?.defenses ?? [];
  const compare = view === "Rushers" && compareId ? defenses.find(d => d.id === compareId) : null;
  const outside = (lanes: any[]) => { const ls = [lanes[0], lanes[6]]; const a = ls.reduce((s, l) => s + l.att, 0); return { att: a, ypc: a ? ls.reduce((s, l) => s + l.yds, 0) / a : null }; };
  const inside = (lanes: any[]) => { const ls = [lanes[2], lanes[3], lanes[4]]; const a = ls.reduce((s, l) => s + l.att, 0); return { att: a, ypc: a ? ls.reduce((s, l) => s + l.yds, 0) / a : null }; };
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return list.map(r => {
      const yds = r.lanes.reduce((a: number, l: any) => a + l.yds, 0), succ = r.lanes.reduce((a: number, l: any) => a + (l.successPct ?? 0) * l.att / 100, 0);
      const expl = r.lanes.reduce((a: number, l: any) => a + (l.explosivePct ?? 0) * l.att / 100, 0);
      const best = [...r.lanes].filter((l: any) => l.att >= (view === "Rushers" ? 8 : 15)).sort((a: any, b: any) => (b.ypc ?? 0) - (a.ypc ?? 0))[0];
      return { ...r, ypc: r.att ? yds / r.att : null, successPct: r.att ? (succ / r.att) * 100 : null, explPct: r.att ? (expl / r.att) * 100 : null, out: outside(r.lanes), ins: inside(r.lanes), best };
    }).filter(r => !s || r.name.toLowerCase().includes(s) || r.team.toLowerCase().includes(s));
  }, [list, search, view]);
  const rushRows = (data?.rushers ?? []).map((r: any) => ({ ...r, out: outside(r.lanes), ins: inside(r.lanes) }));
  const bestOut = [...rushRows].filter(r => r.out.att >= 20).sort((a, b) => (b.out.ypc ?? 0) - (a.out.ypc ?? 0))[0];
  const bestIn = [...rushRows].filter(r => r.ins.att >= 40).sort((a, b) => (b.ins.ypc ?? 0) - (a.ins.ypc ?? 0))[0];
  const defRows = defenses.map(d => ({ ...d, out: outside(d.lanes), ins: inside(d.lanes) }));
  const leakyOut = [...defRows].sort((a, b) => (b.out.ypc ?? 0) - (a.out.ypc ?? 0))[0];
  const wallIn = [...defRows].sort((a, b) => (a.ins.ypc ?? 9) - (b.ins.ypc ?? 9))[0];
  return (
    <ModuleShell moduleKey="nfl-rush-direction" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading NFL rush direction..." sourceLabel={NFL_SRC}>
      <LiveDataSummaryCard moduleId="nfl-rush-direction" liveContext={{ data, view, selected: selected ? active : null, compare }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Best Outside Runner" name={bestOut?.name} detail={bestOut ? `${bestOut.out.ypc?.toFixed(1)} YPC on ${bestOut.out.att} end runs` : undefined} />
        <KpiCard tone="blue" label="Best Inside Runner" name={bestIn?.name} detail={bestIn ? `${bestIn.ins.ypc?.toFixed(1)} YPC between the guards` : undefined} />
        <KpiCard tone="red" label="Leakiest Edge Defense" name={leakyOut?.team} detail={leakyOut ? `${leakyOut.out.ypc?.toFixed(1)} YPC allowed outside` : undefined} />
        <KpiCard tone="amber" label="Best Interior Run D" name={wallIn?.team} detail={wallIn ? `${wallIn.ins.ypc?.toFixed(1)} YPC allowed inside` : undefined} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-foreground">{active ? `${active.name}${view === "Defenses" ? " run defense — allowed" : ` (${active.team})`}` : "Rush lanes"}</h3>
            <p className="text-xs text-muted-foreground">Designed runs by gap (scrambles excluded). Red dashed line = league average in that gap.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <FilterPills value={view} options={["Rushers", "Defenses"]} onChange={v => { setView(v); setSelected(null); }} />
            <NflPickList label="Choose rusher or defense" value={active?.id ?? null} onChange={id => setSelected(list.find(r => r.id === id) ?? null)}
              items={list.map(r => ({ id: r.id, label: view === "Rushers" ? `${r.name} (${r.team})` : r.team }))} />
            {view === "Rushers" && (
              <select value={compareId} onChange={e => setCompareId(e.target.value)} aria-label="Compare with defense" className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs">
                <option value="">Compare vs defense…</option>
                {defenses.map(d => <option key={d.id} value={d.id}>{d.team} defense</option>)}
              </select>
            )}
          </div>
        </div>
        <MetricPills ariaLabel="Lane metric" value={metric} onChange={setMetric} options={LANE_METRICS} />
        {active && <LaneChart lanes={active.lanes} compare={compare?.lanes ?? null} league={data?.league ?? []} metric={metric} minAtt={view === "Rushers" ? 3 : 8}
          labels={[view === "Rushers" ? active.name : `${active.team} allowed`, compare ? `${compare.team} defense allowed` : undefined]} testId="module-lane-chart" />}
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-bold text-foreground">{view === "Rushers" ? "Rushers (40+ designed runs)" : "Run defenses (allowed)"} · click a row to chart it</p>
          <SearchBox value={search} onChange={setSearch} placeholder={view === "Rushers" ? "Search rusher..." : "Search team..."} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">{view === "Rushers" ? "Rusher" : "Defense"}</th><th className="text-right px-2 py-2">Att</th><th className="text-right px-2 py-2">YPC</th>
              <th className="text-right px-2 py-2">Success%</th><th className="text-right px-2 py-2">10+ %</th><th className="text-right px-2 py-2">Inside YPC</th>
              <th className="text-right px-2 py-2">Outside YPC</th><th className="text-right px-2 py-2">Outside %</th><th className="text-left px-3 py-2">{view === "Rushers" ? "Best gap" : "Weakest gap"}</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 70).map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${active?.id === r.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{view === "Rushers" ? <>{r.name} <span className="text-muted-foreground font-normal">{r.team}</span></> : r.team}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.att}</td>
                  <td className="px-2 py-2 text-right font-mono font-bold">{r.ypc?.toFixed(1) ?? "—"}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(r.successPct)}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(r.explPct)}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.ins.ypc?.toFixed(1) ?? "—"}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.out.ypc?.toFixed(1) ?? "—"}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(r.att ? (r.out.att / r.att) * 100 : null)}</td>
                  <td className="px-3 py-2">{r.best ? `${r.best.lane} (${r.best.ypc?.toFixed(1)})` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ── Usage & Air Yards ───────────────────────────────────────────────────────
function NflUsageView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [pos, setPos] = useState("All");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("nfl-usage", season);
  const data = q.data;
  const all: any[] = data?.rows ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all.filter(r => (pos === "All" || r.pos === pos) && (!s || r.name.toLowerCase().includes(s) || r.team.toLowerCase().includes(s)));
  }, [all, pos, search]);
  const points: ScatterPoint[] = rows.filter(r => r.targetShare != null && r.airShare != null).map(r => ({ id: r.id, x: r.targetShare, y: r.airShare, color: NFL_POS_COLOR[r.pos] ?? "#64748b", tip: `${r.name} (${r.team} ${r.pos}) · ${r.targetShare}% tgt · ${r.airShare}% air · WOPR ${r.wopr ?? "—"}`, row: r }));
  const topW = [...all].sort((a, b) => (b.wopr ?? 0) - (a.wopr ?? 0))[0];
  const topTs = [...all].sort((a, b) => (b.targetShare ?? 0) - (a.targetShare ?? 0))[0];
  const topRacr = [...all].filter(r => r.targets >= 40).sort((a, b) => (b.racr ?? 0) - (a.racr ?? 0))[0];
  const topTe = [...all].filter(r => r.pos === "TE").sort((a, b) => (b.wopr ?? 0) - (a.wopr ?? 0))[0];
  return (
    <ModuleShell moduleKey="nfl-usage" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading NFL usage data..." sourceLabel="nflverse weekly player stats">
      <LiveDataSummaryCard moduleId="nfl-usage" liveContext={{ data, pos, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Highest WOPR" name={topW?.name} detail={topW ? `${topW.wopr?.toFixed(2)} · ${topW.team} ${topW.pos}` : undefined} />
        <KpiCard tone="blue" label="Top Target Share" name={topTs?.name} detail={topTs ? `${topTs.targetShare}% of team targets` : undefined} />
        <KpiCard tone="amber" label="Most Efficient (RACR)" name={topRacr?.name} detail={topRacr ? `${topRacr.racr?.toFixed(2)} yds per air yard (40+ tgt)` : undefined} />
        <KpiCard tone="neutral" label="Top TE by WOPR" name={topTe?.name} detail={topTe ? `${topTe.wopr?.toFixed(2)} WOPR · ${topTe.targetShare}% tgt` : undefined} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-foreground">Target Share vs. Air-Yards Share</h3>
          <p className="text-xs text-muted-foreground">Top-right = the true No. 1 options who own both volume and downfield looks. Above the diagonal = deep threats; below it = short-area volume. Navy WR · gold TE · green RB.</p>
        </div>
        <SavantScatter points={points} selectedId={selected?.id} onSelect={setSelected} diagonal
          xLabel="Target share % →" yLabel="Air-yards share % ↑" xFmt={v => `${v.toFixed(0)}%`} yFmt={v => `${v.toFixed(0)}%`}
          quadrants={[{ pos: "tr", text: "ALPHA OPTION", color: "#15803d" }, { pos: "tl", text: "DEEP THREAT", color: "#0284c7" }, { pos: "br", text: "SHORT VOLUME", color: "#a16207" }]} />
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <FilterPills value={pos} options={["All", "WR", "TE", "RB"]} onChange={setPos} />
          <SearchBox value={search} onChange={setSearch} placeholder="Search player or team..." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">Player</th><th className="text-right px-2 py-2">G</th><th className="text-right px-2 py-2">Tgt</th>
              <th className="text-right px-2 py-2">Tgt Share</th><th className="text-right px-2 py-2">Air Share</th><th className="text-right px-2 py-2">WOPR</th>
              <th className="text-right px-2 py-2">RACR</th><th className="text-right px-2 py-2">aDOT</th><th className="text-right px-2 py-2">Rec-Yds-TD</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 80).map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{r.name} <span className="text-muted-foreground font-normal">{r.team} {r.pos}</span></td>
                  <td className="px-2 py-2 text-right font-mono">{r.games}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.targets}</td>
                  <td className="px-2 py-2 text-right font-mono font-bold">{pc(r.targetShare)}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(r.airShare)}</td>
                  <td className="px-2 py-2 text-right font-mono font-bold">{r.wopr?.toFixed(2) ?? "—"}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.racr?.toFixed(2) ?? "—"}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.adot?.toFixed(1) ?? "—"}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.rec}-{r.recYds}-{r.recTd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ── Pressure & Blitz ────────────────────────────────────────────────────────
function NflPressureBlitzView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [view, setView] = useState("Defenses");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("nfl-pressure-blitz", season);
  const data = q.data;
  const L = data?.league ?? {};
  const defs: any[] = data?.defenses ?? [];
  const qbs: any[] = data?.qbs ?? [];
  const s = search.trim().toLowerCase();
  const defRows = defs.filter(r => !s || r.team.toLowerCase().includes(s));
  const qbRows = qbs.filter(r => !s || r.name.toLowerCase().includes(s) || r.team.toLowerCase().includes(s));
  const defPts: ScatterPoint[] = defRows.filter(r => r.blitzPct != null && r.pressurePct != null).map(r => ({ id: r.team, x: r.blitzPct, y: r.pressurePct, color: (r.epaAllowed ?? 0) < 0 ? "#15803d" : "#b91c1c", tip: `${r.team} · ${r.blitzPct}% blitz · ${r.pressurePct}% pressure · ${sg2(r.epaAllowed)} EPA/db allowed`, row: { ...r, id: r.team, kind: "def" } }));
  const qbPts: ScatterPoint[] = qbRows.filter(r => r.blitz?.epa != null && r.noBlitz?.epa != null).map(r => ({ id: r.id, x: r.noBlitz.epa, y: r.blitz.epa, color: r.blitz.epa >= r.noBlitz.epa ? "#15803d" : "#b91c1c", tip: `${r.name} · ${sg2(r.blitz.epa)} vs blitz · ${sg2(r.noBlitz.epa)} no blitz`, row: { ...r, kind: "qb" } }));
  const mostBlitz = defs[0];
  const bestPress = [...defs].sort((a, b) => (b.pressurePct ?? 0) - (a.pressurePct ?? 0))[0];
  const blitzBeater = [...qbs].filter(r => r.blitz.dropbacks >= 40).sort((a, b) => (b.blitz.epa ?? -9) - (a.blitz.epa ?? -9))[0];
  const pressureProof = [...qbs].filter(r => r.pressured.dropbacks >= 40).sort((a, b) => (b.pressured.epa ?? -9) - (a.pressured.epa ?? -9))[0];
  const charted = data?.charted !== false;
  return (
    <ModuleShell moduleKey="nfl-pressure-blitz" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading pressure & blitz data..." sourceLabel="FTN Data via nflverse">
      <LiveDataSummaryCard moduleId="nfl-pressure-blitz" liveContext={{ data, view, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      {!charted && <div className="bg-card border border-amber-500/30 rounded-xl p-3 text-xs text-amber-700">FTN charting is not published yet for this season, so blitz and pressure splits are unavailable.</div>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="amber" label="Blitz-Heaviest Defense" name={mostBlitz?.team} detail={mostBlitz ? `${mostBlitz.blitzPct}% blitz · lg ${L.blitzPct ?? "—"}%` : undefined} />
        <KpiCard tone="red" label="Top Pressure Rate (proxy)" name={bestPress?.team} detail={bestPress ? `${bestPress.pressurePct}% · lg ${L.pressurePct ?? "—"}%` : undefined} />
        <KpiCard tone="green" label="Best QB vs Blitz" name={blitzBeater?.name} detail={blitzBeater ? `${sg2(blitzBeater.blitz.epa)} EPA/db · lg ${sg2(L.blitz?.epa)}` : undefined} />
        <KpiCard tone="blue" label="Best QB Under Pressure" name={pressureProof?.name} detail={pressureProof ? `${sg2(pressureProof.pressured.epa)} EPA/db · lg ${sg2(L.pressured?.epa)}` : undefined} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <div>
            <h3 className="text-sm font-bold text-foreground">{view === "Defenses" ? "Blitz % vs. Pressure %" : "EPA vs. Blitz vs. No Blitz"}</h3>
            <p className="text-xs text-muted-foreground">{view === "Defenses"
              ? "Top-left = gets home without blitzing (the most dangerous rush). Green dots allow negative EPA per dropback. Pressure = sack, QB hit or QB forced out of the pocket."
              : "Above the diagonal = QB is better when blitzed. Dots right of center are efficient against a standard rush."}</p>
          </div>
          <FilterPills value={view} options={["Defenses", "Quarterbacks"]} onChange={v => { setView(v); setSelected(null); }} />
        </div>
        {view === "Defenses"
          ? <SavantScatter points={defPts} selectedId={selected?.id} onSelect={setSelected} refX={L.blitzPct} refY={L.pressurePct} xLabel="Blitz rate % →" yLabel="Pressure rate % ↑" xFmt={v => `${v.toFixed(0)}%`} yFmt={v => `${v.toFixed(0)}%`}
              quadrants={[{ pos: "tl", text: "4-MAN HEAT", color: "#15803d" }, { pos: "tr", text: "BLITZ & GET THERE", color: "#a16207" }, { pos: "br", text: "BLITZ, NO HOME", color: "#b91c1c" }]} />
          : <SavantScatter points={qbPts} selectedId={selected?.id} onSelect={setSelected} diagonal refX={L.noBlitz?.epa} refY={L.blitz?.epa} xLabel="EPA/db, no blitz →" yLabel="EPA/db vs blitz ↑" xFmt={v => v.toFixed(2)} yFmt={v => v.toFixed(2)}
              quadrants={[{ pos: "tr", text: "BEATS EVERYTHING", color: "#15803d" }, { pos: "bl", text: "STRUGGLES", color: "#b91c1c" }]} />}
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-bold text-foreground">{view === "Defenses" ? "Pass rush by defense" : "Quarterbacks (150+ dropbacks)"}</p>
          <SearchBox value={search} onChange={setSearch} placeholder={view === "Defenses" ? "Search team..." : "Search QB..."} />
        </div>
        <div className="overflow-x-auto">
          {view === "Defenses" ? (
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-accent/40 text-foreground/70"><tr>
                <th className="text-left px-3 py-2">Defense</th><th className="text-right px-2 py-2">Blitz%</th><th className="text-right px-2 py-2">Avg Rushers</th>
                <th className="text-right px-2 py-2">Pressure%</th><th className="text-right px-2 py-2">Sack%</th><th className="text-right px-2 py-2">EPA/db</th>
                <th className="text-right px-2 py-2">EPA vs Blitz</th><th className="text-right px-2 py-2">EPA no Blitz</th>
              </tr></thead>
              <tbody className="divide-y divide-border/60">
                {defRows.map(r => (
                  <tr key={r.team} onClick={() => setSelected({ ...r, id: r.team, kind: "def" })} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.team ? "bg-amber-500/10" : ""}`}>
                    <td className="px-3 py-2 font-bold text-foreground">{r.team}</td>
                    <td className="px-2 py-2 text-right font-mono font-bold">{pc(r.blitzPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.avgRushers?.toFixed(2) ?? "—"}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.pressurePct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.sackPct)}</td>
                    <td className={`px-2 py-2 text-right font-mono font-bold ${toneCls(r.epaAllowed == null ? null : -r.epaAllowed, 0.02)}`}>{sg2(r.epaAllowed)}</td>
                    <td className="px-2 py-2 text-right font-mono">{sg2(r.epaVsBlitz)}</td>
                    <td className="px-2 py-2 text-right font-mono">{sg2(r.epaVsNoBlitz)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-accent/40 text-foreground/70"><tr>
                <th className="text-left px-3 py-2">QB</th><th className="text-right px-2 py-2">Dropbacks</th><th className="text-right px-2 py-2">EPA/db</th>
                <th className="text-right px-2 py-2">vs Blitz</th><th className="text-right px-2 py-2">No Blitz</th><th className="text-right px-2 py-2">Pressured</th>
                <th className="text-right px-2 py-2">Clean</th><th className="text-right px-2 py-2">Sack% Pressured</th>
              </tr></thead>
              <tbody className="divide-y divide-border/60">
                {qbRows.map(r => (
                  <tr key={r.id} onClick={() => setSelected({ ...r, kind: "qb" })} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                    <td className="px-3 py-2 font-bold text-foreground">{r.name} <span className="text-muted-foreground font-normal">{r.team}</span></td>
                    <td className="px-2 py-2 text-right font-mono">{r.dropbacks}</td>
                    <td className={`px-2 py-2 text-right font-mono font-bold ${toneCls(r.epa, 0.02)}`}>{sg2(r.epa)}</td>
                    <td className={`px-2 py-2 text-right font-mono ${toneCls(r.blitz.epa, 0.02)}`}>{sg2(r.blitz.epa)}</td>
                    <td className={`px-2 py-2 text-right font-mono ${toneCls(r.noBlitz.epa, 0.02)}`}>{sg2(r.noBlitz.epa)}</td>
                    <td className={`px-2 py-2 text-right font-mono ${toneCls(r.pressured.epa, 0.02)}`}>{sg2(r.pressured.epa)}</td>
                    <td className={`px-2 py-2 text-right font-mono ${toneCls(r.clean.epa, 0.02)}`}>{sg2(r.clean.epa)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.pressured.sackPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </ModuleShell>
  );
}

// ── Play-Style Tendencies ───────────────────────────────────────────────────
function NflPlayStyleView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [view, setView] = useState("Offenses");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("nfl-play-style", season);
  const data = q.data;
  const L = data?.league ?? {};
  const teams: any[] = data?.teams ?? [];
  const recs: any[] = data?.receivers ?? [];
  const s = search.trim().toLowerCase();
  const teamRows = teams.filter(r => !s || r.team.toLowerCase().includes(s));
  const recRows = recs.filter(r => !s || r.name.toLowerCase().includes(s) || r.team.toLowerCase().includes(s));
  const pts: ScatterPoint[] = teamRows.filter(r => r.playActionPct != null && r.motionPct != null).map(r => ({ id: r.team, x: r.motionPct, y: r.playActionPct, color: (r.paEpa ?? 0) > (r.nonPaEpa ?? 0) ? "#15803d" : "#b91c1c", tip: `${r.team} · ${r.motionPct}% motion · ${r.playActionPct}% play-action · PA EPA ${sg2(r.paEpa)}`, row: { ...r, id: r.team, kind: "team" } }));
  const topPa = [...teams].sort((a, b) => (b.playActionPct ?? 0) - (a.playActionPct ?? 0))[0];
  const topMo = [...teams].sort((a, b) => (b.motionPct ?? 0) - (a.motionPct ?? 0))[0];
  const paGain = [...teams].filter(t => t.paEpa != null && t.nonPaEpa != null).sort((a, b) => (b.paEpa - b.nonPaEpa) - (a.paEpa - a.nonPaEpa))[0];
  const dropper = [...recs].filter(r => r.drops >= 3).sort((a, b) => (b.dropPct ?? 0) - (a.dropPct ?? 0))[0];
  return (
    <ModuleShell moduleKey="nfl-play-style" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading play-style tendencies..." sourceLabel="FTN Data via nflverse">
      <LiveDataSummaryCard moduleId="nfl-play-style" liveContext={{ data, view, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="blue" label="Most Play-Action" name={topPa?.team} detail={topPa ? `${topPa.playActionPct}% of dropbacks · lg ${L.playActionPct ?? "—"}%` : undefined} />
        <KpiCard tone="amber" label="Most Pre-Snap Motion" name={topMo?.team} detail={topMo ? `${topMo.motionPct}% of plays · lg ${L.motionPct ?? "—"}%` : undefined} />
        <KpiCard tone="green" label="Biggest Play-Action Boost" name={paGain?.team} detail={paGain ? `${sg2(paGain.paEpa)} vs ${sg2(paGain.nonPaEpa)} EPA/db` : undefined} />
        <KpiCard tone="red" label="Highest Drop Rate (3+ drops)" name={dropper?.name} detail={dropper ? `${dropper.dropPct}% of catchable · ${dropper.drops} drops` : undefined} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <div>
            <h3 className="text-sm font-bold text-foreground">Motion % vs. Play-Action %</h3>
            <p className="text-xs text-muted-foreground">Top-right = the most schemed-up offenses. Green dots gain EPA on play-action compared with their own straight dropbacks.</p>
          </div>
          <FilterPills value={view} options={["Offenses", "Receivers"]} onChange={v => { setView(v); setSelected(null); }} />
        </div>
        <SavantScatter points={pts} selectedId={selected?.id} onSelect={setSelected} refX={L.motionPct} refY={L.playActionPct} xLabel="Pre-snap motion % →" yLabel="Play-action % of dropbacks ↑" xFmt={v => `${v.toFixed(0)}%`} yFmt={v => `${v.toFixed(0)}%`}
          quadrants={[{ pos: "tr", text: "SCHEME-HEAVY", color: "#15803d" }, { pos: "bl", text: "STRAIGHT-AHEAD", color: "#64748b" }]} />
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-bold text-foreground">{view === "Offenses" ? "Offensive tendencies (FTN charted plays)" : "Receiver ball skills (30+ charted targets)"}</p>
          <SearchBox value={search} onChange={setSearch} placeholder={view === "Offenses" ? "Search team..." : "Search receiver..."} />
        </div>
        <div className="overflow-x-auto">
          {view === "Offenses" ? (
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-accent/40 text-foreground/70"><tr>
                <th className="text-left px-3 py-2">Offense</th><th className="text-right px-2 py-2">Play-Action%</th><th className="text-right px-2 py-2">Motion%</th>
                <th className="text-right px-2 py-2">RPO%</th><th className="text-right px-2 py-2">Screen%</th><th className="text-right px-2 py-2">Shotgun%</th>
                <th className="text-right px-2 py-2">No-Huddle%</th><th className="text-right px-2 py-2">Avg Box</th><th className="text-right px-2 py-2">PA EPA</th><th className="text-right px-2 py-2">Non-PA EPA</th>
              </tr></thead>
              <tbody className="divide-y divide-border/60">
                {teamRows.map(r => (
                  <tr key={r.team} onClick={() => setSelected({ ...r, id: r.team, kind: "team" })} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.team ? "bg-amber-500/10" : ""}`}>
                    <td className="px-3 py-2 font-bold text-foreground">{r.team}</td>
                    <td className="px-2 py-2 text-right font-mono font-bold">{pc(r.playActionPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.motionPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.rpoPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.screenPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.shotgunPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.noHuddlePct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.avgBox?.toFixed(2) ?? "—"}</td>
                    <td className={`px-2 py-2 text-right font-mono ${toneCls(r.paEpa, 0.02)}`}>{sg2(r.paEpa)}</td>
                    <td className={`px-2 py-2 text-right font-mono ${toneCls(r.nonPaEpa, 0.02)}`}>{sg2(r.nonPaEpa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="bg-accent/40 text-foreground/70"><tr>
                <th className="text-left px-3 py-2">Receiver</th><th className="text-right px-2 py-2">Targets</th><th className="text-right px-2 py-2">Charted</th>
                <th className="text-right px-2 py-2">Catchable%</th><th className="text-right px-2 py-2">Drops</th><th className="text-right px-2 py-2">Drop%</th>
                <th className="text-right px-2 py-2">Contested%</th><th className="text-right px-2 py-2">Created</th>
              </tr></thead>
              <tbody className="divide-y divide-border/60">
                {recRows.slice(0, 80).map(r => (
                  <tr key={r.id} onClick={() => setSelected({ ...r, kind: "rec" })} className={`cursor-pointer hover:bg-accent/25 ${selected?.id === r.id ? "bg-amber-500/10" : ""}`}>
                    <td className="px-3 py-2 font-bold text-foreground">{r.name} <span className="text-muted-foreground font-normal">{r.team}</span></td>
                    <td className="px-2 py-2 text-right font-mono">{r.targets}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.charted}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.catchablePct)}</td>
                    <td className="px-2 py-2 text-right font-mono font-bold">{r.drops}</td>
                    <td className={`px-2 py-2 text-right font-mono ${r.dropPct >= 8 ? "text-red-700" : r.dropPct <= 3 ? "text-emerald-700" : ""}`}>{pc(r.dropPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{pc(r.contestedPct)}</td>
                    <td className="px-2 py-2 text-right font-mono">{r.created}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </ModuleShell>
  );
}

// ── EPA & Win Probability ───────────────────────────────────────────────────
function NflEpaWpView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [selected, setSelected] = useState<any | null>(null);
  const [gameId, setGameId] = useState<string>("");
  const [week, setWeek] = useState<string>("");
  const q = useSavantModule("nfl-epa-wp", season);
  const data = q.data;
  const teams: any[] = data?.teams ?? [];
  const games: any[] = data?.games ?? [];
  const weeks = useMemo(() => Array.from(new Set(games.map(g => g.week))).sort((a, b) => b - a), [games]);
  const wk = week || String(weeks[0] ?? "");
  const weekGames = games.filter(g => String(g.week) === wk);
  const gid = gameId && weekGames.some(g => g.id === gameId) ? gameId : weekGames[0]?.id ?? "";
  const gq = useQuery<any>({
    queryKey: ["/api/data-breakdown/nfl-epa-wp/game", gid, season],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/nfl-epa-wp/game/${gid}?season=${season}`).then(r => r.json()),
    enabled: !!gid && !showSummary,
    staleTime: 30 * 60 * 1000,
  });
  const game = gq.data?.game;
  const pts: ScatterPoint[] = teams.filter(t => t.offEpa != null && t.defEpa != null).map(t => ({ id: t.team, x: t.offEpa, y: t.defEpa, color: t.offEpa - t.defEpa > 0 ? "#15803d" : "#b91c1c", tip: `${t.team} · offense ${sg2(t.offEpa)} · defense ${sg2(t.defEpa)} allowed · net ${sg2(t.offEpa - t.defEpa)}`, row: t }));
  const best = teams[0], worst = teams[teams.length - 1];
  const bestO = [...teams].sort((a, b) => (b.offEpa ?? 0) - (a.offEpa ?? 0))[0];
  const bestD = [...teams].sort((a, b) => (a.defEpa ?? 9) - (b.defEpa ?? 9))[0];
  const sel = selected ? teams.find(t => t.id === selected.id) ?? selected : null;
  return (
    <ModuleShell moduleKey="nfl-epa-wp" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading EPA & win probability..." sourceLabel={NFL_SRC}>
      <LiveDataSummaryCard moduleId="nfl-epa-wp" liveContext={{ data, selected: sel, game }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Best Net EPA" name={best?.team} detail={best ? `${sg2((best.offEpa ?? 0) - (best.defEpa ?? 0))} per play` : undefined} />
        <KpiCard tone="blue" label="Best Offense" name={bestO?.team} detail={bestO ? `${sg2(bestO.offEpa)} EPA/play · ${pc(bestO.offSuccess)} success` : undefined} />
        <KpiCard tone="amber" label="Best Defense" name={bestD?.team} detail={bestD ? `${sg2(bestD.defEpa)} EPA/play allowed` : undefined} />
        <KpiCard tone="red" label="Worst Net EPA" name={worst?.team} detail={worst ? `${sg2((worst.offEpa ?? 0) - (worst.defEpa ?? 0))} per play` : undefined} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-foreground">Offense EPA vs. Defense EPA Allowed</h3>
          <p className="text-xs text-muted-foreground">Top-right = good offense and good defense (the defense axis is flipped so up is better). Click a team for its week-by-week trend.</p>
        </div>
        <SavantScatter points={pts} selectedId={sel?.id} onSelect={setSelected} invertY refX={0} refY={0} xLabel="Offense EPA / play →" yLabel="Defense EPA / play allowed (up = better) ↑" xFmt={v => v.toFixed(2)} yFmt={v => v.toFixed(2)}
          quadrants={[{ pos: "tr", text: "CONTENDERS", color: "#15803d" }, { pos: "bl", text: "STRUGGLING", color: "#b91c1c" }, { pos: "tl", text: "DEFENSE-LED", color: "#0284c7" }, { pos: "br", text: "OFFENSE-LED", color: "#a16207" }]} />
        {sel && (
          <div className="mt-4" data-testid="module-team-weekly">
            <h4 className="text-xs font-bold text-foreground mb-1">{sel.team} — weekly EPA per play</h4>
            <LineChart refY={0} refLabel="Zero EPA" yFmt={v => v.toFixed(2)} series={[
              { label: "Offense", color: "#13233A", points: sel.weekly.map((w: any) => ({ x: w.week, y: w.offEpa, tip: `W${w.week} vs ${w.opp}: offense ${sg2(w.offEpa)}` })) },
              { label: "Defense allowed", color: "#B8862B", dashed: true, points: sel.weekly.map((w: any) => ({ x: w.week, y: w.defEpa, tip: `W${w.week} vs ${w.opp}: defense ${sg2(w.defEpa)} allowed` })) },
            ]} />
          </div>
        )}
      </div>
      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-foreground">Win Probability</h3>
            <p className="text-xs text-muted-foreground">Home win probability after every play (nflverse model). Numbered dots mark the six biggest swings.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select value={wk} onChange={e => { setWeek(e.target.value); setGameId(""); }} aria-label="Week" className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs">
              {weeks.map(w => <option key={w} value={String(w)}>Week {w}</option>)}
            </select>
            <select value={gid} onChange={e => setGameId(e.target.value)} aria-label="Game" data-testid="select-wp-game" className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs max-w-[220px]">
              {weekGames.map(g => <option key={g.id} value={g.id}>{g.away} {g.awayScore ?? ""} @ {g.home} {g.homeScore ?? ""}</option>)}
            </select>
          </div>
        </div>
        {gq.isLoading ? <p className="text-xs text-muted-foreground">Loading game…</p>
          : game ? <WpChart wp={game.wp} home={game.home} away={game.away} bigPlays={game.bigPlays} testId="module-wp-chart" />
          : <p className="text-xs text-muted-foreground">Pick a game to see its win-probability chart.</p>}
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">#</th><th className="text-left px-3 py-2">Team</th><th className="text-right px-2 py-2">Net EPA</th>
              <th className="text-right px-2 py-2">Off EPA</th><th className="text-right px-2 py-2">Off Success%</th><th className="text-right px-2 py-2">Def EPA</th><th className="text-right px-2 py-2">Def Success%</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {teams.map((t, i) => (
                <tr key={t.team} onClick={() => setSelected(t)} className={`cursor-pointer hover:bg-accent/25 ${sel?.id === t.id ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-mono text-muted-foreground">{i + 1}</td>
                  <td className="px-3 py-2 font-bold text-foreground">{t.team}</td>
                  <td className={`px-2 py-2 text-right font-mono font-bold ${toneCls((t.offEpa ?? 0) - (t.defEpa ?? 0), 0.02)}`}>{sg2((t.offEpa ?? 0) - (t.defEpa ?? 0))}</td>
                  <td className={`px-2 py-2 text-right font-mono ${toneCls(t.offEpa, 0.02)}`}>{sg2(t.offEpa)}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(t.offSuccess)}</td>
                  <td className={`px-2 py-2 text-right font-mono ${toneCls(t.defEpa == null ? null : -t.defEpa, 0.02)}`}>{sg2(t.defEpa)}</td>
                  <td className="px-2 py-2 text-right font-mono">{pc(t.defSuccess)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </ModuleShell>
  );
}

// ============================================================================
// MLB PHASE 2 MODULES (park factors · umpires · bullpen fatigue)
// ============================================================================

const PARK_STATS: { key: string; label: string; invert?: boolean }[] = [
  { key: "hr", label: "HR" }, { key: "runs", label: "Runs" }, { key: "hits", label: "Hits" }, { key: "2b", label: "2B" }, { key: "3b", label: "3B" },
  { key: "woba", label: "wOBA" }, { key: "xwobacon", label: "xwOBAcon" }, { key: "hardhit", label: "Hard-hit" }, { key: "so", label: "K", invert: true }, { key: "bb", label: "BB" },
];
const factorCls = (v: any) => (v == null ? "text-muted-foreground" : v >= 105 ? "text-red-700 font-bold" : v <= 95 ? "text-sky-700 font-bold" : "text-foreground");

function MlbParkFactorsView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [rolling, setRolling] = useState("3-year");
  const [side, setSide] = useState("All hitters");
  const [stat, setStat] = useState("hr");
  const [selected, setSelected] = useState<any | null>(null);
  const roll = rolling === "1-year" ? 1 : 3;
  const q = useQuery<any>({
    queryKey: ["/api/data-breakdown/mlb-park-factors", season, roll],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/mlb-park-factors?season=${season}&rolling=${roll}`).then(r => r.json()),
    staleTime: 6 * 60 * 60 * 1000,
    refetchInterval: 12 * 60 * 60 * 1000,
  });
  const data = q.data;
  const sk = side === "LHB" ? "L" : side === "RHB" ? "R" : "all";
  const parks: any[] = data?.parks ?? [];
  const rows = useMemo(() => [...parks].filter(p => p[sk]?.[stat] != null).sort((a, b) => b[sk][stat] - a[sk][stat]), [parks, sk, stat]);
  const vals = rows.map(r => r[sk][stat] as number);
  const lo = Math.min(80, ...vals), hi = Math.max(120, ...vals);
  const statLabel = PARK_STATS.find(s => s.key === stat)?.label ?? stat;
  const s = data?.summary ?? {};
  return (
    <ModuleShell moduleKey="mlb-park-factors" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading Statcast park factors..." sourceLabel="Baseball Savant (Statcast park factors)">
      <LiveDataSummaryCard moduleId="mlb-park-factors" liveContext={{ data, side: sk, stat, statLabel, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="red" label="Best run park" name={s.topRuns?.venue} detail={`Runs ${s.topRuns?.all?.runs ?? "—"}`} />
        <KpiCard tone="amber" label="Best HR park · LHB" name={s.topHrL?.venue} detail={`HR ${s.topHrL?.L?.hr ?? "—"}`} />
        <KpiCard tone="amber" label="Best HR park · RHB" name={s.topHrR?.venue} detail={`HR ${s.topHrR?.R?.hr ?? "—"}`} />
        <KpiCard tone="blue" label="Biggest L/R HR split" name={s.biggestHrSplit?.venue} detail={`LHB ${s.biggestHrSplit?.L ?? "—"} · RHB ${s.biggestHrSplit?.R ?? "—"}`} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-foreground">{statLabel} park factor · {side} · {data?.yearRange}</h3>
            <p className="text-xs text-muted-foreground">100 = league average. 110 means 10% more {statLabel === "K" ? "strikeouts" : statLabel} than a neutral park for the same hitters. Tap a park for its left/right split.</p>
          </div>
          <div className="flex flex-col gap-2 items-start">
            <FilterPills value={rolling} options={["3-year", "1-year"]} onChange={setRolling} />
            <FilterPills value={side} options={["All hitters", "LHB", "RHB"]} onChange={setSide} />
          </div>
        </div>
        <div className="mb-3"><FilterPills value={statLabel} options={PARK_STATS.map(p => p.label)} onChange={l => setStat(PARK_STATS.find(p => p.label === l)?.key ?? "hr")} /></div>
        <div className="space-y-1" data-testid="park-factor-bars">
          {rows.map(r => {
            const v = r[sk][stat] as number;
            const pos = (x: number) => ((x - lo) / (hi - lo)) * 100;
            const left = Math.min(pos(v), pos(100)), width = Math.abs(pos(v) - pos(100));
            const good = PARK_STATS.find(p => p.key === stat)?.invert ? v < 100 : v > 100;
            return (
              <button key={r.venueId} type="button" onClick={() => setSelected(r)}
                className={`w-full grid grid-cols-[minmax(0,9rem)_1fr_2.5rem] sm:grid-cols-[minmax(0,14rem)_1fr_3rem] items-center gap-2 text-left rounded-md px-1 py-0.5 hover:bg-accent/40 ${selected?.venueId === r.venueId ? "bg-amber-500/10" : ""}`}>
                <span className="text-[11px] sm:text-xs font-semibold text-foreground truncate">{r.venue}<span className="text-muted-foreground font-normal"> · {r.team}</span></span>
                <span className="relative h-3.5 rounded bg-accent/40">
                  <span className="absolute top-0 bottom-0 w-px bg-foreground/40" style={{ left: `${pos(100)}%` }} />
                  <span className="absolute top-0.5 bottom-0.5 rounded" style={{ left: `${left}%`, width: `${Math.max(width, 0.8)}%`, background: good ? "#b91c1c" : "#0369a1", opacity: 0.85 }} />
                </span>
                <span className={`text-xs font-mono text-right ${factorCls(v)}`}>{v}</span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-muted-foreground mt-2">Red bars help hitters for this stat; blue bars help pitchers. Bars start at 100.</p>
      </div>
      {selected && (
        <div className="bg-card border border-amber-500/30 rounded-xl p-4" data-testid="park-selected">
          <h3 className="text-sm font-bold text-foreground">{selected.venue} · {selected.team}</h3>
          <div className="overflow-x-auto mt-2">
            <table className="w-full text-xs whitespace-nowrap">
              <thead className="text-foreground/70"><tr><th className="text-left px-2 py-1">Hitters</th>{PARK_STATS.map(p => <th key={p.key} className="text-right px-2 py-1">{p.label}</th>)}<th className="text-right px-2 py-1">PA</th></tr></thead>
              <tbody className="divide-y divide-border/60">
                {(["L", "R", "all"] as const).map(k => selected[k] && (
                  <tr key={k}><td className="px-2 py-1 font-bold">{k === "L" ? "LHB" : k === "R" ? "RHB" : "All"}</td>{PARK_STATS.map(p => <td key={p.key} className={`px-2 py-1 text-right font-mono ${factorCls(p.invert ? 200 - selected[k][p.key] : selected[k][p.key])}`}>{selected[k][p.key] ?? "—"}</td>)}<td className="px-2 py-1 text-right font-mono text-muted-foreground">{selected[k].pa?.toLocaleString()}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ModuleShell>
  );
}

function MlbUmpireZonesView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [minGames, setMinGames] = useState("10+ games");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("Accuracy");
  const [selected, setSelected] = useState<any | null>(null);
  const q = useSavantModule("mlb-umpire-zones", season);
  const data = q.data;
  const min = minGames === "All" ? 0 : 10;
  const all: any[] = data?.rows ?? [];
  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    const f = all.filter(r => r.games >= min && (!t || r.name.toLowerCase().includes(t)));
    const key = sort === "Accuracy" ? "aboveExpected" : sort === "Hitter-friendly" ? "hitterFavor" : sort === "Pitcher-friendly" ? "hitterFavor" : sort === "Run impact" ? "runImpact" : "overturnPct";
    const dir = sort === "Pitcher-friendly" ? 1 : -1;
    return [...f].sort((a, b) => dir * ((a[key] ?? 0) - (b[key] ?? 0)));
  }, [all, min, search, sort]);
  const s = data?.summary ?? {};
  const points: ScatterPoint[] = rows.filter(r => r.aboveExpected != null && r.hitterFavor != null).map(r => ({
    id: r.name, x: r.aboveExpected, y: r.hitterFavor, row: r,
    color: r.hitterFavor >= 0.15 ? "#b91c1c" : r.hitterFavor <= -0.15 ? "#0369a1" : "#64748b",
    tip: `${r.name} · ${sgn(r.aboveExpected, 2)} acc · ${sgn(r.hitterFavor, 2)} R/g`,
  }));
  return (
    <ModuleShell moduleKey="mlb-umpire-zones" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading umpire scorecards..." sourceLabel="UmpScorecards · MLB Stats API">
      <LiveDataSummaryCard moduleId="mlb-umpire-zones" liveContext={{ data, selected }} onClearSelection={selected ? () => setSelected(null) : undefined} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="green" label="Most accurate (vs expected)" name={s.mostAccurate?.name} detail={`${sgn(s.mostAccurate?.aboveExpected, 2)} pts · ${s.mostAccurate?.accuracy ?? "—"}%`} />
        <KpiCard tone="red" label="Most hitter-friendly" name={s.mostHitterFriendly?.name} detail={`${sgn(s.mostHitterFriendly?.hitterFavor, 2)} runs/game`} />
        <KpiCard tone="blue" label="Most pitcher-friendly" name={s.mostPitcherFriendly?.name} detail={`${sgn(s.mostPitcherFriendly?.hitterFavor, 2)} runs/game`} />
        <KpiCard tone="neutral" label="League accuracy / ABS overturns" name={`${s.leagueAccuracy ?? "—"}% / ${s.leagueOverturnPct ?? "—"}%`} detail={`${s.umpires ?? 0} umpires · ${s.games ?? 0} games`} />
      </div>
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-foreground">Accuracy vs. who the misses help</h3>
          <p className="text-xs text-muted-foreground">Right = more accurate than expected for the pitches he saw. Up = missed calls added runs for hitters; down = they helped pitchers. Dashed lines = league average.</p>
        </div>
        <SavantScatter points={points} selectedId={selected?.name} onSelect={setSelected} refX={0} refY={0}
          xLabel="Accuracy above expected (pts) →" yLabel="Runs to hitters per game ↑" xFmt={v => sgn(v, 1)} yFmt={v => sgn(v, 2)}
          quadrants={[{ pos: "tr", text: "ACCURATE · HITTER LEAN", color: "#b91c1c" }, { pos: "br", text: "ACCURATE · PITCHER LEAN", color: "#0369a1" }, { pos: "tl", text: "MISSES · HITTER LEAN", color: "#a16207" }, { pos: "bl", text: "MISSES · PITCHER LEAN", color: "#3D4B58" }]} />
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
          <div className="flex flex-col gap-2">
            <FilterPills value={sort} options={["Accuracy", "Hitter-friendly", "Pitcher-friendly", "Run impact", "ABS overturns"]} onChange={setSort} />
            <FilterPills value={minGames} options={["10+ games", "All"]} onChange={setMinGames} />
          </div>
          <SearchBox value={search} onChange={setSearch} placeholder="Search umpire..." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="text-left px-3 py-2">Umpire</th><th className="text-right px-2 py-2">G</th><th className="text-right px-2 py-2">Accuracy</th>
              <th className="text-right px-2 py-2">vs Exp</th><th className="text-right px-2 py-2">Consistency</th><th className="text-right px-2 py-2">Run impact/g</th>
              <th className="text-right px-2 py-2">Hitter favor/g</th><th className="text-right px-2 py-2">ABS ch/g</th><th className="text-right px-2 py-2">Overturned</th>
            </tr></thead>
            <tbody className="divide-y divide-border/60">
              {rows.slice(0, 100).map(r => (
                <tr key={r.name} onClick={() => setSelected(r)} className={`cursor-pointer hover:bg-accent/25 ${selected?.name === r.name ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2 font-bold text-foreground">{r.name}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.games}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.accuracy}%</td>
                  <td className={`px-2 py-2 text-right font-mono ${toneCls(r.aboveExpected, 0.3)}`}>{sgn(r.aboveExpected, 2)}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.consistency}%</td>
                  <td className="px-2 py-2 text-right font-mono">{r.runImpact}</td>
                  <td className={`px-2 py-2 text-right font-mono ${r.hitterFavor >= 0.15 ? "text-red-700 font-bold" : r.hitterFavor <= -0.15 ? "text-sky-700 font-bold" : ""}`}>{sgn(r.hitterFavor, 2)}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.challengesPerGame}</td>
                  <td className="px-2 py-2 text-right font-mono">{r.overturnPct ?? "—"}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-muted-foreground px-3 py-2 border-t border-border">Grades by UmpScorecards against the official ABS zone. Hitter favor = net runs that missed calls added for batters per game.</p>
      </div>
    </ModuleShell>
  );
}

const statusCls: Record<string, string> = {
  Available: "text-emerald-700 border-emerald-500/40 bg-emerald-500/10",
  Limited: "text-amber-700 border-amber-500/40 bg-amber-500/10",
  Unavailable: "text-red-700 border-red-500/40 bg-red-500/10",
};
const pitchHeat = (p: number) => (p <= 0 ? "transparent" : p >= 35 ? "#b91c1c" : p >= 25 ? "#dc2626" : p >= 15 ? "#f97316" : "#fdba74");

function MlbBullpenFatigueView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [teamId, setTeamId] = useState<string | null>(null);
  const q = useQuery<any>({
    queryKey: ["/api/data-breakdown/mlb-bullpen-fatigue"],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/mlb-bullpen-fatigue`).then(r => r.json()),
    staleTime: 10 * 60 * 1000,
    refetchInterval: 15 * 60 * 1000,
  });
  const data = q.data;
  const teams: any[] = data?.teams ?? [];
  const team = teams.find(t => String(t.teamId) === teamId) ?? teams[0] ?? null;
  const days: string[] = data?.days ?? [];
  const dLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" });
  const s = data?.summary ?? {};
  return (
    <ModuleShell moduleKey="mlb-bullpen-fatigue" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading reliever workloads from box scores..." sourceLabel="MLB Stats API box scores" hideSeason>
      <LiveDataSummaryCard moduleId="mlb-bullpen-fatigue" liveContext={{ data, team: teamId ? team : null }} onClearSelection={teamId ? () => setTeamId(null) : undefined} />
      {data?.mode === "offseason" && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-2 text-xs text-amber-700 font-semibold">
          Offseason: showing the final 5 days of the {data.season} regular season ({dLabel(days[0])}–{dLabel(days[4])}). Live workloads return on Opening Day and refresh every 15 minutes.
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <KpiCard tone="red" label="Most taxed (last 3 days)" name={s.mostTaxed?.name} detail={`${s.mostTaxed?.last3 ?? "—"} reliever pitches`} />
        <KpiCard tone="green" label="Freshest bullpen" name={s.freshest?.name} detail={`Freshness ${s.freshest?.freshness ?? "—"}/100`} />
        <KpiCard tone="amber" label="Arms unavailable" name={String(s.unavailableArms ?? "—")} detail="back-to-back, 30+ pitches or 3 of 4 days" />
        <KpiCard tone="neutral" label="League avg (last 3 days)" name={`${s.leagueLast3 ?? "—"} pitches`} detail={`${s.games ?? 0} games in window`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div className="bg-card border border-border rounded-xl p-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground mb-1">Bullpen freshness</h3>
          <p className="text-[11px] text-muted-foreground mb-2">Lowest score = most tired. Tap a team.</p>
          <div className="space-y-1 max-h-[26rem] overflow-y-auto pr-1" data-testid="bullpen-team-list">
            {teams.map(t => (
              <button key={t.teamId} type="button" onClick={() => setTeamId(String(t.teamId))}
                className={`w-full grid grid-cols-[2.75rem_1fr_2rem] items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-accent/40 ${team?.teamId === t.teamId ? "bg-amber-500/10" : ""}`}>
                <span className="text-xs font-bold text-foreground">{t.abbr}</span>
                <span className="h-2.5 rounded bg-accent/50 relative overflow-hidden"><span className="absolute inset-y-0 left-0 rounded" style={{ width: `${t.freshness ?? 0}%`, background: (t.freshness ?? 0) < 50 ? "#b91c1c" : (t.freshness ?? 0) < 70 ? "#d97706" : "#15803d" }} /></span>
                <span className="text-[11px] font-mono text-right">{t.freshness ?? "—"}</span>
              </button>
            ))}
          </div>
        </div>
        {team && (
          <div className="bg-card border border-border rounded-xl overflow-hidden min-w-0">
            <div className="p-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-foreground">{team.name} relievers · last 5 days</h3>
                <p className="text-[11px] text-muted-foreground">{team.available} available · {team.limited} limited · {team.unavailable} unavailable · {team.last3} pitches in the last 3 days</p>
              </div>
              <select value={String(team.teamId)} onChange={e => setTeamId(e.target.value)} aria-label="Team"
                className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs">
                {[...teams].sort((a, b) => a.name.localeCompare(b.name)).map(t => <option key={t.teamId} value={t.teamId}>{t.name}</option>)}
              </select>
            </div>
            <div className="overflow-x-auto" data-testid="bullpen-grid">
              <table className="w-full text-xs whitespace-nowrap">
                <thead className="bg-accent/40 text-foreground/70"><tr>
                  <th className="text-left px-3 py-2">Reliever</th>
                  {days.map((d, i) => <th key={d} className="text-center px-1.5 py-2">{dLabel(d)}{team.games[i] === 0 ? <span className="block text-[9px] font-normal">off</span> : team.games[i] > 1 ? <span className="block text-[9px] font-normal">DH</span> : null}</th>)}
                  <th className="text-right px-2 py-2">Last 3</th><th className="text-left px-3 py-2">Status</th>
                </tr></thead>
                <tbody className="divide-y divide-border/60">
                  {team.arms.map((a: any) => (
                    <tr key={a.id}>
                      <td className="px-3 py-1.5 font-semibold text-foreground">{a.name}</td>
                      {days.map(d => { const p = a.days[d] ?? 0; return (
                        <td key={d} className="px-1 py-1 text-center">
                          <span className="inline-flex items-center justify-center w-8 h-6 rounded font-mono text-[11px] font-bold" style={{ background: pitchHeat(p), color: p >= 25 ? "#fff" : p > 0 ? "#131A24" : "#94a3b8", border: p ? "none" : "1px dashed rgba(19,35,58,0.15)" }}>{p || "·"}</span>
                        </td>); })}
                      <td className="px-2 py-1.5 text-right font-mono">{a.last3}</td>
                      <td className="px-3 py-1.5"><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusCls[a.status]}`}>{a.status}</span>
                        {a.flags.b2b && <span className="ml-1 text-[10px] text-red-700 font-semibold">B2B</span>}
                        {a.flags.heavy && <span className="ml-1 text-[10px] text-amber-700 font-semibold">30+</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-muted-foreground px-3 py-2 border-t border-border">Unavailable = pitched the last two days, 30+ pitches yesterday, or 3 of the last 4 days. Limited = 20+ yesterday, 30+ two days ago, or 40+ over 3 days. Starters are excluded; only relievers used in the window are listed.</p>
          </div>
        )}
      </div>
    </ModuleShell>
  );
}

// ── NFL — Draft Strategy Outcomes ───────────────────────────────────────────
const POS_STYLE: Record<string, { bg: string; fg: string }> = {
  RB: { bg: "#dcfce7", fg: "#166534" }, WR: { bg: "#dbeafe", fg: "#1e40af" }, QB: { bg: "#fee2e2", fg: "#991b1b" },
  TE: { bg: "#fef3c7", fg: "#92400e" }, K: { bg: "#f1f5f9", fg: "#475569" }, DEF: { bg: "#f1f5f9", fg: "#475569" },
};
const BUILD_COLORS: Record<string, string> = {
  "RB-RB": "#15803d", "WR-WR": "#1d4ed8", "Zero RB": "#7c3aed", "RB-WR": "#0f766e", "WR-RB": "#0369a1",
  "Hero RB": "#b45309", "Robust RB": "#4d7c0f", "Early QB": "#b91c1c", "Early TE": "#c2410c",
};
const FMT_OPTS = [["ppr", "PPR"], ["half", "Half-PPR"], ["std", "Standard"], ["all", "All formats"]] as const;
const SLOT_OPTS = [["all", "All slots"], ["1-4", "Picks 1–4"], ["5-8", "Picks 5–8"], ["9-12", "Picks 9–12"]] as const;

function DraftTrendChart({ builds, seasons, baseline, highlight }: { builds: any[]; seasons: number[]; baseline: number; highlight: string[] }) {
  const W = 560, H = 220, L = 36, R = 12, T = 12, B = 26;
  const lines = builds.filter(b => highlight.includes(b.build));
  const vals = lines.flatMap(b => seasons.map(s => b.bySeason[s]?.title).filter((v: any) => v != null)) as number[];
  const max = Math.max(16, Math.ceil(Math.max(...vals, baseline) / 2) * 2);
  const x = (i: number) => L + (seasons.length > 1 ? (i * (W - L - R)) / (seasons.length - 1) : (W - L - R) / 2);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Title rate by season" data-testid="draft-trend-chart">
      {Array.from({ length: max / 4 + 1 }, (_, i) => i * 4).map(v => (
        <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="rgba(19,35,58,0.08)" /><text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#475569">{v}%</text></g>
      ))}
      <line x1={L} x2={W - R} y1={y(baseline)} y2={y(baseline)} stroke="#64748b" strokeDasharray="4 4" />
      <text x={W - R} y={y(baseline) - 4} textAnchor="end" fontSize="10" fill="#475569">1-in-12 baseline {baseline}%</text>
      {seasons.map((s, i) => <text key={s} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="#475569">{s}</text>)}
      {lines.map(b => {
        const pts = seasons.map((s, i) => [x(i), b.bySeason[s]?.title] as const).filter(p => p[1] != null);
        const c = BUILD_COLORS[b.build] ?? "#334155";
        return (
          <g key={b.build}>
            <polyline points={pts.map(p => `${p[0]},${y(p[1] as number)}`).join(" ")} fill="none" stroke={c} strokeWidth={2.5} />
            {pts.map(p => <circle key={p[0]} cx={p[0]} cy={y(p[1] as number)} r={3.5} fill={c}><title>{`${b.build}: ${p[1]}%`}</title></circle>)}
          </g>
        );
      })}
    </svg>
  );
}

function NflDraftStrategyView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [fmt, setFmt] = useState("ppr");
  const [slot, setSlot] = useState("all");
  const [range, setRange] = useState("all");
  const [sel, setSel] = useState<string | null>(null);
  const q = useQuery<any>({
    queryKey: ["/api/data-breakdown/nfl-draft-strategy", fmt, slot, range],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/nfl-draft-strategy?fmt=${fmt}&slot=${slot}&range=${range}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });
  const data = q.data;
  const all: any[] = data?.builds ?? [];
  const base = all.find(b => b.build === "All teams");
  const builds = all.filter(b => b.build !== "All teams").sort((a, b) => (b.title ?? -1) - (a.title ?? -1));
  const chosen = builds.find(b => b.build === sel) ?? null;
  const seasons: number[] = data?.seasons ?? [];
  const highlight = Array.from(new Set(["RB-RB", "WR-WR", "Zero RB", ...(sel ? [sel] : [])]));
  const board = data?.board;
  const small = (n: number) => n < 150;
  const rangeOpts = [["all", `All (${seasons[0] ?? 2021}–${seasons[seasons.length - 1] ?? 2025})`], ["2023-2025", "2023–2025"], ...seasons.slice().reverse().map(s => [String(s), String(s)])];
  const pill = (active: boolean) => `px-2.5 py-1 rounded-full text-xs font-bold border ${active ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground/80 border-border hover:bg-accent/40"}`;
  return (
    <ModuleShell moduleKey="nfl-draft-strategy" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading real league results from Sleeper..." sourceLabel="Sleeper public API" hideSeason>
      <LiveDataSummaryCard moduleId="nfl-draft-strategy" liveContext={{ data, build: chosen }} onClearSelection={chosen ? () => setSel(null) : undefined} />
      <div className="bg-card border border-border rounded-xl p-3 space-y-2" data-testid="draft-strategy-filters">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-16">Scoring</span>
          {FMT_OPTS.map(([v, l]) => <button key={v} type="button" className={pill(fmt === v)} onClick={() => setFmt(v)} data-testid={`fmt-${v}`}>{l}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-16">Draft slot</span>
          {SLOT_OPTS.map(([v, l]) => <button key={v} type="button" className={pill(slot === v)} onClick={() => setSlot(v)} data-testid={`slot-${v}`}>{l}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-16">Seasons</span>
          <select value={range} onChange={e => setRange(e.target.value)} aria-label="Seasons" data-testid="select-draft-range"
            className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs">
            {rangeOpts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <span className={`ml-auto px-2 py-0.5 rounded-full text-[10px] font-bold border ${small(base?.n ?? 0) ? "text-amber-700 border-amber-500/40 bg-amber-500/10" : "text-emerald-700 border-emerald-500/40 bg-emerald-500/10"}`} data-testid="draft-sample-badge">
            {(base?.n ?? 0).toLocaleString()} teams{slot === "all" ? ` · ${Math.round((base?.n ?? 0) / 12).toLocaleString()} leagues` : ` drafting ${slot}`}{small(base?.n ?? 0) ? " · small sample" : ""}
          </span>
        </div>
        {fmt === "std" && <p className="text-[11px] text-amber-700 font-semibold">Few public Sleeper leagues use standard scoring, so these numbers are noisy. PPR is the default.</p>}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5" data-testid="draft-build-cards">
        {builds.map(b => {
          const d = b.title == null ? null : b.title - (data?.baseline ?? 8.33);
          const active = sel === b.build;
          return (
            <button key={b.build} type="button" onClick={() => setSel(active ? null : b.build)} data-testid={`build-card-${b.build.replace(/\s+/g, "-").toLowerCase()}`}
              className={`text-left bg-card border rounded-xl p-3 min-w-0 transition ${active ? "border-primary ring-2 ring-primary/30" : "border-border hover:bg-accent/30"}`}>
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-extrabold truncate" style={{ color: BUILD_COLORS[b.build] ?? "#334155" }}>{b.build}</span>
                {small(b.n) && <span className="text-[9px] font-bold text-amber-700">small n</span>}
              </div>
              <p className="text-xl font-extrabold text-foreground leading-tight mt-1">{b.title ?? "—"}%</p>
              <p className={`text-[11px] font-bold ${d == null ? "text-muted-foreground" : d >= 0.5 ? "text-emerald-700" : d <= -0.5 ? "text-red-700" : "text-foreground/70"}`}>
                {d == null ? "no teams in this filter" : `${Math.abs(d) < 0.05 ? "±" : d > 0 ? "+" : ""}${Math.abs(d) < 0.05 ? "0.0" : d.toFixed(1)} pts vs 8.3% title rate`}
              </p>
              <div className="mt-1.5 text-[11px] text-foreground/70 font-mono space-y-0.5">
                <p>Playoffs {b.playoff ?? "—"}%</p>
                <p>Avg finish {b.finish ?? "—"} · Pts {b.ptsIdx ?? "—"}</p>
                <p className="text-muted-foreground">{b.n.toLocaleString()} {b.n === 1 ? "team" : "teams"}</p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="bg-card border border-border rounded-xl p-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">Title rate by season</h3>
          <p className="text-[11px] text-muted-foreground mb-1">RB-RB, WR-WR and Zero RB{sel && !["RB-RB", "WR-WR", "Zero RB"].includes(sel) ? ` plus ${sel}` : ""}. The dashed line is a 1-in-12 coin flip.</p>
          <DraftTrendChart builds={builds} seasons={seasons} baseline={data?.baseline ?? 8.33} highlight={highlight} />
          <div className="flex flex-wrap gap-3 text-[11px] font-semibold">
            {highlight.map(h => <span key={h} className="inline-flex items-center gap-1"><span className="w-3 h-1.5 rounded" style={{ background: BUILD_COLORS[h] }} />{h}</span>)}
          </div>
        </div>
        <div className="bg-card border border-border rounded-xl p-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">Title rate by draft slot</h3>
          <p className="text-[11px] text-muted-foreground mb-2">Same seasons and scoring. Green beats 8.3%, red trails it.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="draft-slot-table">
              <thead className="text-foreground/70"><tr><th className="text-left py-1">Build</th>{["1-4", "5-8", "9-12"].map(s => <th key={s} className="text-right py-1 px-1">Picks {s}</th>)}</tr></thead>
              <tbody className="divide-y divide-border/60">
                {builds.map(b => (
                  <tr key={b.build}>
                    <td className="py-1 font-semibold text-foreground whitespace-nowrap">{b.build}</td>
                    {["1-4", "5-8", "9-12"].map(s => { const c = b.bySlot?.[s]; const v = c?.title; return (
                      <td key={s} className="py-1 px-1 text-right font-mono">
                        <span className={`px-1.5 py-0.5 rounded ${v == null || c.n < 60 ? "text-muted-foreground" : v >= 9.5 ? "bg-emerald-500/15 text-emerald-700" : v <= 7 ? "bg-red-500/10 text-red-700" : "text-foreground"}`} title={`${c?.n ?? 0} teams`}>{v == null ? "—" : `${v.toFixed(1)}%`}</span>
                      </td>); })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="bg-card border border-border rounded-xl p-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">What managers took, round by round</h3>
          <p className="text-[11px] text-muted-foreground mb-2">Share of PPR teams taking each position in rounds 1–6. Running backs dry up fast.</p>
          <div className="space-y-1.5" data-testid="draft-position-mix">
            {(data?.mix ?? []).map((m: any) => (
              <div key={m.round} className="grid grid-cols-[3.5rem_1fr] items-center gap-2">
                <span className="text-[11px] font-bold text-foreground">Round {m.round}</span>
                <div className="flex h-5 rounded overflow-hidden text-[10px] font-bold">
                  {["RB", "WR", "TE", "QB"].map(p => m[p] > 0 && (
                    <span key={p} className="flex items-center justify-center" style={{ width: `${m[p]}%`, background: POS_STYLE[p].bg, color: POS_STYLE[p].fg }} title={`${p} ${m[p]}%`}>{m[p] >= 9 ? `${p} ${Math.round(m[p])}%` : ""}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="bg-card border border-border rounded-xl p-3 min-w-0" data-testid="draft-video-check">
          <h3 className="text-sm font-bold text-foreground">Check against League Logs</h3>
          <p className="text-[11px] text-muted-foreground mb-2">The TikTok video reported 2023–2025 title rates. Ours, from our own Sleeper sample (all formats, all slots):</p>
          <table className="w-full text-xs">
            <thead className="text-foreground/70"><tr><th className="text-left py-1">Build</th><th className="text-right">Video</th><th className="text-right">Clubhouse IQ</th><th className="text-right">Teams</th></tr></thead>
            <tbody className="divide-y divide-border/60">
              {(data?.videoCheck ?? []).map((v: any) => {
                const vid = v.build === "Zero RB" ? data?.video?.zeroRb : v.build === "RB-RB" ? data?.video?.rbRb : data?.video?.wrWr;
                return (
                  <tr key={v.build}><td className="py-1 font-semibold">{v.build}</td><td className="text-right font-mono">{vid != null ? Number(vid).toFixed(1) : "—"}%</td><td className="text-right font-mono font-bold">{v.ours != null ? Number(v.ours).toFixed(1) : "—"}%</td><td className="text-right font-mono text-muted-foreground">{v.n.toLocaleString()}</td></tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-[11px] text-foreground/70 mt-2">Same direction every season: WR-WR fell and RB-RB rose from 2023 to 2025. Zero RB teams missed the playoffs {data?.videoCheck?.[0]?.oursMissPlayoffs ?? "—"}% of the time (video: 56%).</p>
        </div>
      </div>

      {board && (
        <div className="bg-card border border-border rounded-xl overflow-hidden min-w-0" data-testid="draft-board">
          <div className="p-3 border-b border-border">
            <h3 className="text-sm font-bold text-foreground">Real {board.season} PPR draft board</h3>
            <p className="text-[11px] text-muted-foreground">One completed Sleeper league. <span className="font-bold text-amber-700">Gold</span> = champion (pick {board.champSlot}); <span className="font-bold text-violet-700">purple</span> = a Zero RB team (pick {board.zeroSlot}).</p>
          </div>
          <div className="overflow-x-auto">
            <table className="text-[10px] border-separate border-spacing-0.5 p-1.5">
              <thead><tr>
                <th className="px-1 text-muted-foreground">Rd</th>
                {(board.managers ?? []).map((m: any) => (
                  <th key={m.slot} className={`px-1 py-1 rounded font-bold min-w-[4.6rem] ${m.slot === board.champSlot ? "bg-amber-100 text-amber-800" : m.slot === board.zeroSlot ? "bg-violet-100 text-violet-800" : "text-foreground/80"}`}>
                    <div>Pick {m.slot}{m.champ ? " · Champ" : ""}</div>
                    <div className="font-mono font-normal">{m.w}-{m.l} · #{m.rank}{m.playoff ? "" : " · out"}</div>
                  </th>
                ))}
              </tr></thead>
              <tbody>
                {(board.grid ?? []).map((row: any[], r: number) => (
                  <tr key={r}>
                    <td className="px-1 font-bold text-muted-foreground text-center">{r + 1}</td>
                    {row.map((c: any, i: number) => {
                      const st = POS_STYLE[c?.[0]] ?? POS_STYLE.K; const slotNo = i + 1;
                      const ring = slotNo === board.champSlot ? "0 0 0 2px #d97706 inset" : slotNo === board.zeroSlot ? "0 0 0 2px #7c3aed inset" : "none";
                      return (
                        <td key={i} className="px-1 py-0.5 rounded whitespace-nowrap max-w-[5.5rem] truncate" style={{ background: st.bg, color: st.fg, boxShadow: ring }} title={c ? `${c[1]} (${c[0]}) · pick ${c[2]}` : ""}>
                          {c ? <><b>{c[0]}</b> {String(c[1]).split(" ").slice(-1)[0]}</> : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-card border border-border rounded-xl p-3 text-[11px] text-foreground/70 space-y-1" data-testid="draft-method">
        <p className="font-bold text-foreground text-xs">How this is built</p>
        {(data?.method ?? []).map((m: string, i: number) => <p key={i}>{m}</p>)}
        <p>{data?.live?.added?.length ? `Added automatically: ${data.live.added.join(", ")}.` : `New seasons are added automatically once Sleeper marks the fantasy season finished (the 2026 season joins after the fantasy playoffs).`}</p>
      </div>
    </ModuleShell>
  );
}

// ── NFL — ADP vs. Finish History (2010–2025) ────────────────────────────────
const ADP_POS_COLORS: Record<string, string> = { RB: "#15803d", WR: "#1d4ed8", QB: "#b91c1c", TE: "#b45309" };

function PositionalCliffChart({ cliffs }: { cliffs: Record<string, number[]> }) {
  const rb: number[] = cliffs?.RB ?? [];
  const wr: number[] = cliffs?.WR ?? [];
  const qb: number[] = cliffs?.QB ?? [];
  const te: number[] = cliffs?.TE ?? [];
  const maxX = Math.max(rb.length, wr.length, 36);
  const allVals = [...rb, ...wr, ...qb, ...te];
  const maxY = Math.max(300, Math.ceil(Math.max(...allVals, 300) / 50) * 50);
  const W = 580, H = 220, L = 40, R = 14, T = 12, B = 28;
  const x = (rank: number) => L + ((rank - 1) / Math.max(1, maxX - 1)) * (W - L - R);
  const y = (v: number) => T + (H - T - B) * (1 - v / maxY);

  const series = [
    { pos: "RB", arr: rb, color: ADP_POS_COLORS.RB },
    { pos: "WR", arr: wr, color: ADP_POS_COLORS.WR },
    { pos: "QB", arr: qb, color: ADP_POS_COLORS.QB },
    { pos: "TE", arr: te, color: ADP_POS_COLORS.TE },
  ];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Positional cliff curves" data-testid="adp-cliff-chart">
      {[0, Math.round(maxY / 3), Math.round((2 * maxY) / 3), maxY].map(v => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="rgba(19,35,58,0.08)" />
          <text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="9.5" fill="#475569">{v}</text>
        </g>
      ))}
      {[1, 12, 24, 36, 48].filter(rk => rk <= maxX).map(rk => (
        <g key={rk}>
          <line x1={x(rk)} x2={x(rk)} y1={T} y2={H - B} stroke="rgba(19,35,58,0.06)" strokeDasharray="3 3" />
          <text x={x(rk)} y={H - 8} textAnchor="middle" fontSize="9.5" fill="#475569">#{rk}</text>
        </g>
      ))}
      {series.map(s => (
        <polyline
          key={s.pos}
          points={s.arr.map((v, i) => `${x(i + 1)},${y(v)}`).join(" ")}
          fill="none"
          stroke={s.color}
          strokeWidth={2.2}
        />
      ))}
    </svg>
  );
}

function NflAdpHistoryView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const [fmt, setFmt] = useState<"ppr" | "half" | "std">("ppr");
  const [era, setEra] = useState<"all" | "recent" | "early">("all");
  const [pos, setPos] = useState<"RB" | "WR" | "QB" | "TE">("RB");
  const [gapTab, setGapTab] = useState<"espn26" | "sleeper25">("espn26");

  const q = useQuery<any>({
    queryKey: ["/api/data-breakdown/nfl-adp-history", fmt, era],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/nfl-adp-history?fmt=${fmt}&era=${era}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const data = q.data;
  const rows: any[] = data?.hitRates?.[pos] ?? [];
  const vorRows: any[] = data?.vorByRound ?? [];
  const gaps: any[] = gapTab === "espn26" ? (data?.espnLiveGaps ?? []) : (data?.platformGaps2025 ?? []);

  const pill = (active: boolean) =>
    `px-2.5 py-1 rounded-full text-xs font-bold border ${
      active ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground/80 border-border hover:bg-accent/40"
    }`;

  return (
    <ModuleShell
      moduleKey="nfl-adp-history"
      season={season}
      setSeason={setSeason}
      q={q}
      showSummary={showSummary}
      loadingLabel="Loading 2010–2025 ADP vs. Finish history..."
      sourceLabel="Fantasy Football Calculator + nflverse + Sleeper & ESPN"
      hideSeason
    >
      <LiveDataSummaryCard moduleId="nfl-adp-history" liveContext={{ data, pos }} />

      {/* Filters */}
      <div className="bg-card border border-border rounded-xl p-3 space-y-2" data-testid="adp-history-filters">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-16">Scoring</span>
          {([["ppr", "PPR"], ["half", "Half-PPR"], ["std", "Standard"]] as const).map(([v, l]) => (
            <button key={v} type="button" className={pill(fmt === v)} onClick={() => setFmt(v)} data-testid={`adp-fmt-${v}`}>{l}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-16">Position</span>
          {(["RB", "WR", "QB", "TE"] as const).map(p => (
            <button key={p} type="button" className={pill(pos === p)} onClick={() => setPos(p)} data-testid={`adp-pos-${p}`}>{p}</button>
          ))}
          <span className="ml-auto text-[11px] font-semibold text-muted-foreground">16 seasons (2010–2025)</span>
        </div>
      </div>

      {/* Hit & Bust Rates by Round + VOR by Round */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="bg-card border border-border rounded-xl p-3 min-w-0" data-testid="adp-hit-table">
          <h3 className="text-sm font-bold text-foreground">{pos} Hit &amp; Bust Rate by Draft Round</h3>
          <p className="text-[11px] text-muted-foreground mb-2">
            2010–2025 {fmt.toUpperCase()}. Hit = Top-12 finish{pos === "RB" || pos === "WR" ? " (or Top-24 starter)" : ""}; Bust = outside Top-{pos === "RB" || pos === "WR" ? "36" : "24"}.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-foreground/70 border-b border-border/60">
                <tr>
                  <th className="text-left py-1.5">Rd</th>
                  <th className="text-right py-1.5">Top-12</th>
                  {(pos === "RB" || pos === "WR") && <th className="text-right py-1.5">Top-24</th>}
                  <th className="text-right py-1.5">Bust</th>
                  <th className="text-right py-1.5">Avg Pts</th>
                  <th className="text-right py-1.5">Avg VOR</th>
                  <th className="text-right py-1.5">n</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {rows.map((r: any) => (
                  <tr key={r.round}>
                    <td className="py-1 font-bold text-foreground">Rd {r.round}</td>
                    <td className={`py-1 text-right font-mono font-bold ${(r.top12 ?? 0) >= 40 ? "text-emerald-700" : "text-foreground"}`}>
                      {r.top12 != null ? `${r.top12}%` : "—"}
                    </td>
                    {(pos === "RB" || pos === "WR") && (
                      <td className="py-1 text-right font-mono">{r.top24 != null ? `${r.top24}%` : "—"}</td>
                    )}
                    <td className={`py-1 text-right font-mono ${(r.bust ?? 0) >= 55 ? "text-red-700 font-semibold" : "text-foreground/80"}`}>
                      {r.bust != null ? `${r.bust}%` : "—"}
                    </td>
                    <td className="py-1 text-right font-mono">{r.avgPts ?? "—"}</td>
                    <td className={`py-1 text-right font-mono font-semibold ${(r.avgVor ?? 0) > 0 ? "text-emerald-700" : "text-red-700"}`}>
                      {r.avgVor != null ? (r.avgVor > 0 ? `+${r.avgVor}` : r.avgVor) : "—"}
                    </td>
                    <td className="py-1 text-right font-mono text-muted-foreground">{r.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-3 min-w-0" data-testid="adp-vor-table">
          <h3 className="text-sm font-bold text-foreground">Value Over Replacement (VOR) by Round</h3>
          <p className="text-[11px] text-muted-foreground mb-2">
            Points above replacement (RB25 / WR30 / QB13 / TE13). Green = highest-value position in that round.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-foreground/70 border-b border-border/60">
                <tr>
                  <th className="text-left py-1.5">Rd</th>
                  {["RB", "WR", "QB", "TE"].map(p => <th key={p} className="text-right py-1.5">{p}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {vorRows.map((r: any) => {
                  const vals = ["RB", "WR", "QB", "TE"].map(p => r[p]).filter((v: any) => v != null) as number[];
                  const best = vals.length ? Math.max(...vals) : null;
                  return (
                    <tr key={r.round}>
                      <td className="py-1 font-bold text-foreground">Rd {r.round}</td>
                      {["RB", "WR", "QB", "TE"].map(p => {
                        const v = r[p];
                        const isBest = v != null && best != null && v === best;
                        return (
                          <td key={p} className="py-1 text-right font-mono">
                            <span className={`px-1.5 py-0.5 rounded ${isBest ? "bg-emerald-500/15 text-emerald-700 font-bold" : v != null && v < 0 ? "text-red-700" : "text-foreground/80"}`}>
                              {v == null ? "—" : v > 0 ? `+${v}` : v}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Positional Cliff Curves + Sleeper vs ESPN Gaps */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="bg-card border border-border rounded-xl p-3 space-y-2 min-w-0">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground">Positional Cliff Curves</h3>
              <p className="text-[11px] text-muted-foreground">Avg season points by finish rank (RB1–36 vs. WR1–48). Shows why RBs dry up faster.</p>
            </div>
            <div className="flex items-center gap-1">
              {([["all", "2010–25"], ["recent", "2023–25"], ["early", "2010–16"]] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setEra(v)} data-testid={`adp-era-${v}`}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold border ${era === v ? "bg-primary text-primary-foreground border-primary" : "bg-background text-foreground/80 border-border"}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <PositionalCliffChart cliffs={data?.cliffs ?? {}} />
          <div className="flex flex-wrap gap-3 text-[11px] font-semibold">
            {(["RB", "WR", "QB", "TE"] as const).map(p => (
              <span key={p} className="inline-flex items-center gap-1">
                <span className="w-3 h-1.5 rounded" style={{ background: ADP_POS_COLORS[p] }} />
                {p}
              </span>
            ))}
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-3 space-y-2 min-w-0" data-testid="adp-platform-gaps">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground">Sleeper vs. ESPN ADP Gaps</h3>
              <p className="text-[11px] text-muted-foreground">Biggest pricing differences across platforms (PPR).</p>
            </div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setGapTab("espn26")}
                className={`px-2 py-0.5 rounded text-[11px] font-bold border ${gapTab === "espn26" ? "bg-primary text-primary-foreground border-primary" : "bg-background text-foreground/80 border-border"}`}>
                2026 ESPN Live
              </button>
              <button type="button" onClick={() => setGapTab("sleeper25")}
                className={`px-2 py-0.5 rounded text-[11px] font-bold border ${gapTab === "sleeper25" ? "bg-primary text-primary-foreground border-primary" : "bg-background text-foreground/80 border-border"}`}>
                2025 Sleeper
              </button>
            </div>
          </div>
          <div className="overflow-x-auto max-h-[16.5rem] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="text-foreground/70 border-b border-border/60 sticky top-0 bg-card">
                <tr>
                  <th className="text-left py-1">Player</th>
                  <th className="text-right py-1">{gapTab === "espn26" ? "ESPN" : "Sleeper"}</th>
                  <th className="text-right py-1">{gapTab === "espn26" ? "Market" : "FFC"}</th>
                  <th className="text-right py-1">Diff</th>
                  {gapTab === "sleeper25" && <th className="text-right py-1">Finish</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {gaps.slice(0, 14).map((g: any) => (
                  <tr key={g.name}>
                    <td className="py-1 font-semibold text-foreground whitespace-nowrap">
                      {g.name} <span className="text-[10px] text-muted-foreground">{g.pos}</span>
                    </td>
                    <td className="py-1 text-right font-mono">{gapTab === "espn26" ? g.espnAdp : g.sleeperAdp}</td>
                    <td className="py-1 text-right font-mono text-muted-foreground">{gapTab === "espn26" ? g.refAdp : g.ffcAdp}</td>
                    <td className={`py-1 text-right font-mono font-bold ${g.diff > 0 ? "text-emerald-700" : "text-red-700"}`}>
                      {g.diff > 0 ? `+${g.diff}` : g.diff}
                    </td>
                    {gapTab === "sleeper25" && <td className="py-1 text-right font-mono text-foreground/80">{g.finish}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[10.5px] text-muted-foreground">
            Positive diff = drafted later (cheaper) on {gapTab === "espn26" ? "ESPN" : "Sleeper"}.
          </p>
        </div>
      </div>
    </ModuleShell>
  );
}

// ============================================================================
// DISPATCHER
// ============================================================================

// ── NHL Parlay Check (favorites +2.5) ───────────────────────────────────────
function NhlParlayCheckView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const q = useQuery<any>({
    queryKey: ["/api/data-breakdown/nhl-parlay-check"],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/nhl-parlay-check`).then(r => r.json()),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
  });
  return (
    <ModuleShell moduleKey="nhl-parlay-check" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading NHL favorites and tonight's lines..." sourceLabel="NHL API · ESPN public odds feed" hideSeason>
      <LiveDataSummaryCard moduleId="nhl-parlay-check" liveContext={{ data: q.data }} />
      <NhlParlayCheckBody data={q.data} />
    </ModuleShell>
  );
}

// ── All-sports Parlay Check (flag PARLAY_CHECK_ALL_SPORTS) ──────────────────
function ParlayCheckView({ showSummary }: { showSummary: boolean }) {
  const [season, setSeason] = useState("auto");
  const q = useQuery<any>({
    queryKey: ["/api/data-breakdown/parlay-check"],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/parlay-check`).then(r => r.json()),
    staleTime: 5 * 60 * 1000,
  });
  return (
    <ModuleShell moduleKey="parlay-check" season={season} setSeason={setSeason} q={q} showSummary={showSummary} loadingLabel="Loading game history and tonight's lines..." sourceLabel="Action Network · ESPN · nflverse · Kalshi" hideSeason>
      {q.data?.enabled === false ? <p className="text-sm text-muted-foreground">The Parlay Check is turned off.</p> : <>
        <LiveDataSummaryCard moduleId="parlay-check" liveContext={{ data: q.data }} />
        <ParlayCheckBody data={q.data} />
      </>}
    </ModuleShell>
  );
}

export function DataBreakdownModuleRenderer({ moduleId }: { moduleId: NewBreakdownModuleId }) {
  const [subTab, setSubTab] = useState<"data" | "summary">("data");

  useEffect(() => {
    setSubTab("data");
  }, [moduleId]);

  const showSummary = subTab === "summary";

  const renderModule = () => {
    switch (moduleId) {
      case "nfl-qb-betrayal":
        return <NflQbBetrayalView showSummary={showSummary} />;
      case "nfl-punter-epa":
        return <NflPunterEpaView showSummary={showSummary} />;
      case "mlb-swing-profiles":
        return <MlbSwingProfilesView showSummary={showSummary} />;
      case "mlb-pitch-movement":
        return <MlbPitchMovementView showSummary={showSummary} />;
      case "mlb-october-shifts":
        return <MlbOctoberShiftsView showSummary={showSummary} />;
      case "mlb-postseason-pool":
        return <MlbPostseasonPoolView showSummary={showSummary} />;
      case "mlb-luck-meter":
        return <MlbLuckMeterView showSummary={showSummary} />;
      case "mlb-hr-quality":
        return <MlbHrQualityView showSummary={showSummary} />;
      case "mlb-speed-steals":
        return <MlbSpeedStealsView showSummary={showSummary} />;
      case "mlb-swing-take":
        return <MlbSwingTakeView showSummary={showSummary} />;
      case "mlb-plate-discipline":
        return <MlbPlateDisciplineView showSummary={showSummary} />;
      case "nfl-qb-zones":
        return <NflQbZonesView showSummary={showSummary} />;
      case "nfl-rush-direction":
        return <NflRushDirectionView showSummary={showSummary} />;
      case "nfl-usage":
        return <NflUsageView showSummary={showSummary} />;
      case "nfl-pressure-blitz":
        return <NflPressureBlitzView showSummary={showSummary} />;
      case "nfl-play-style":
        return <NflPlayStyleView showSummary={showSummary} />;
      case "nfl-epa-wp":
        return <NflEpaWpView showSummary={showSummary} />;
      case "mlb-park-factors":
        return <MlbParkFactorsView showSummary={showSummary} />;
      case "mlb-umpire-zones":
        return <MlbUmpireZonesView showSummary={showSummary} />;
      case "mlb-bullpen-fatigue":
        return <MlbBullpenFatigueView showSummary={showSummary} />;
      case "nfl-draft-strategy":
        return <NflDraftStrategyView showSummary={showSummary} />;
      case "nfl-adp-history":
        return <NflAdpHistoryView showSummary={showSummary} />;
      case "nhl-parlay-check":
        return <NhlParlayCheckView showSummary={showSummary} />;
      case "parlay-check":
        return <ParlayCheckView showSummary={showSummary} />;
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="inline-flex rounded-lg border border-border bg-card p-0.5">
          <button
            type="button"
            onClick={() => setSubTab("data")}
            className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 ${
              subTab === "data" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
            data-testid="module-tab-data"
          >
            <Layers size={13} /> Data Explorer
          </button>
          <button
            type="button"
            onClick={() => setSubTab("summary")}
            className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 ${
              subTab === "summary" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
            data-testid="module-tab-summary"
          >
            <BookOpen size={13} /> Summary &amp; Guide
          </button>
        </div>
      </div>

      {renderModule()}
    </div>
  );
}
