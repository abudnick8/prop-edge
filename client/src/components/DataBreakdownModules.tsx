import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { RefreshCw, Search, TrendingUp, TrendingDown, Shield, Target, DollarSign, Flame, Activity, Layers, BookOpen } from "lucide-react";
import { BreakdownSummaryGuide, LiveDataSummaryCard } from "@/components/BreakdownSummaryGuide";

export type NewBreakdownModuleId =
  | "nfl-qb-betrayal"
  | "nfl-punter-epa"
  | "mlb-swing-profiles"
  | "mlb-pitch-movement"
  | "mlb-october-shifts"
  | "mlb-postseason-pool";

function SeasonBar({
  season,
  setSeason,
  resolvedSeason,
  resolvedAuto,
  updatedAt,
  onRefresh,
  isFetching,
  sourceLabel,
}: {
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
        <span className="font-bold text-foreground/70">Season:</span>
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
        </select>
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
// DISPATCHER
// ============================================================================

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
