import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { ShieldAlert, TrendingDown, ChevronDown, ChevronUp, Users } from "lucide-react";

type WindowKey = "season" | "last4" | "all";
type ChartWindow = "season" | "all";

interface BucketStat {
  w: number;
  l: number;
  p: number;
  n: number;
  winPct: number | null;
  units: number;
  roi: number | null;
}

interface TierRow {
  threshold: number;
  season: BucketStat;
  last4: BucketStat;
  all: BucketStat;
  guardrailPass: boolean;
}

interface SeriesPt {
  label: string;
  season: number;
  week: number;
  cumUnits: number;
  w: number;
  l: number;
}

export interface FadePublicData {
  latestSeason: number;
  latestWeek: number;
  last4Range: number[];
  totalGames: number;
  seasonGames: number;
  seasons: number[];
  markets: Record<
    "spread" | "total" | "moneyline",
    {
      key: string;
      label: string;
      tiers: TierRow[];
      chartThreshold: number;
      seriesSeason: SeriesPt[];
      seriesAll: SeriesPt[];
    }
  >;
  guardrail: {
    rule: string;
    passingTiers: Array<{
      market: string;
      threshold: number;
      allWinPct: number | null;
      allUnits: number;
      last4Units: number;
      n: number;
    }>;
    active: boolean;
    heavyPublicBacktest: {
      threshold: number;
      spread: { record: string; winPct: number };
      total: { record: string; winPct: number };
      action: string;
      note: string;
    };
  };
  source: string;
  updatedAt: string;
}

export function useFadePublicData() {
  return useQuery<FadePublicData>({
    queryKey: ["/api/line-movement/fade-public"],
    queryFn: () => apiRequest("GET", "/api/line-movement/fade-public").then(r => r.json()),
    staleTime: 10 * 60 * 1000,
  });
}

function RunningUnitsChart({
  data,
  chartWindow,
}: {
  data: FadePublicData;
  chartWindow: ChartWindow;
}) {
  const lines = [
    {
      id: "spread",
      label: `Spread ${data.markets.spread.chartThreshold}%+`,
      color: "#15803d",
      pts: chartWindow === "season" ? data.markets.spread.seriesSeason : data.markets.spread.seriesAll,
    },
    {
      id: "total",
      label: `Total ${data.markets.total.chartThreshold}%+`,
      color: "#1d4ed8",
      pts: chartWindow === "season" ? data.markets.total.seriesSeason : data.markets.total.seriesAll,
    },
    {
      id: "moneyline",
      label: `Moneyline ${data.markets.moneyline.chartThreshold}%+`,
      color: "#b45309",
      pts: chartWindow === "season" ? data.markets.moneyline.seriesSeason : data.markets.moneyline.seriesAll,
    },
  ];

  // Collect unified ordered x-axis labels
  const labelMap = new Map<string, { label: string; season: number; week: number }>();
  for (const l of lines) {
    for (const pt of l.pts) {
      const k = `${pt.season}-${String(pt.week).padStart(2, "0")}`;
      if (!labelMap.has(k)) labelMap.set(k, { label: pt.label, season: pt.season, week: pt.week });
    }
  }
  const axis = Array.from(labelMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => ({ key: k, ...v }));

  const allVals = [0, ...lines.flatMap(l => l.pts.map(p => p.cumUnits))];
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const pad = Math.max(2, (rawMax - rawMin) * 0.12);
  const minY = Math.floor(rawMin - pad);
  const maxY = Math.ceil(rawMax + pad);
  const spanY = Math.max(1, maxY - minY);

  const W = 640, H = 200, L = 42, R = 16, T = 12, B = 28;
  const xPos = (idx: number) => L + (axis.length > 1 ? (idx * (W - L - R)) / (axis.length - 1) : (W - L - R) / 2);
  const yPos = (v: number) => T + ((maxY - v) / spanY) * (H - T - B);
  const zeroY = yPos(0);

  const tickStep = Math.max(1, Math.ceil(axis.length / 7));

  return (
    <div className="space-y-1.5">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Public fade running units" data-testid="fade-running-chart">
        {[minY, Math.round((minY + maxY) / 2), maxY].map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={yPos(v)} y2={yPos(v)} stroke="rgba(19,35,58,0.08)" />
            <text x={L - 6} y={yPos(v) + 3} textAnchor="end" fontSize="10" fill="#475569">
              {v > 0 ? `+${v}u` : `${v}u`}
            </text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={zeroY} y2={zeroY} stroke="#64748b" strokeDasharray="4 4" />
        <text x={L + 4} y={zeroY + 11} textAnchor="start" fontSize="9.5" fill="#475569">0.0u break-even</text>
        {axis.map((a, i) =>
          i % tickStep === 0 || i === axis.length - 1 ? (
            <text key={a.key} x={xPos(i)} y={H - 8} textAnchor="middle" fontSize="9.5" fill="#475569">
              {chartWindow === "season" ? `W${a.week}` : a.label}
            </text>
          ) : null,
        )}
        {lines.map(l => {
          const byKey = new Map(l.pts.map(p => [`${p.season}-${String(p.week).padStart(2, "0")}`, p.cumUnits]));
          let lastVal = 0;
          const coords = axis.map((a, i) => {
            if (byKey.has(a.key)) lastVal = byKey.get(a.key)!;
            return { x: xPos(i), y: yPos(lastVal), val: lastVal, hasPt: byKey.has(a.key), label: a.label };
          });
          if (!coords.length) return null;
          return (
            <g key={l.id}>
              <polyline
                points={coords.map(c => `${c.x},${c.y}`).join(" ")}
                fill="none"
                stroke={l.color}
                strokeWidth={2.2}
              />
              {coords
                .filter(c => c.hasPt)
                .map((c, idx) => (
                  <circle key={idx} cx={c.x} cy={c.y} r={chartWindow === "season" ? 3 : 2} fill={l.color}>
                    <title>{`${l.label} · ${c.label}: ${c.val >= 0 ? "+" : ""}${c.val}u`}</title>
                  </circle>
                ))}
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-foreground/80">
        {lines.map(l => {
          const last = l.pts.length ? l.pts[l.pts.length - 1].cumUnits : 0;
          return (
            <span key={l.id} className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded" style={{ background: l.color }} />
              {l.label}:{" "}
              <span className={`font-mono ${last > 0 ? "text-emerald-700" : last < 0 ? "text-red-700" : "text-foreground"}`}>
                {last >= 0 ? `+${last.toFixed(1)}u` : `${last.toFixed(1)}u`}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function PublicFadeTracker({ currentSport }: { currentSport: string }) {
  const [open, setOpen] = useState(true);
  const [win, setWin] = useState<WindowKey>("all");
  const [chartWin, setChartWin] = useState<ChartWindow>("season");
  const { data, isLoading } = useFadePublicData();

  // Only relevant when viewing All sports or NFL
  if (currentSport !== "All" && currentSport !== "NFL") return null;

  const winLabel = (k: WindowKey) =>
    k === "season"
      ? `${data?.latestSeason ?? 2026} Season`
      : k === "last4"
        ? `Last 4 Weeks`
        : `2023–Present`;

  return (
    <section
      className="bg-card border border-border rounded-xl overflow-hidden"
      data-testid="public-fade-tracker"
    >
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-accent/30 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <Users size={15} className="text-indigo-700 shrink-0" />
          <h2 className="text-sm font-extrabold text-foreground">NFL Public Fade Tracker</h2>
          {data && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-accent/60 text-foreground/80">
              {data.totalGames.toLocaleString()} graded games · 2023–{data.latestSeason} W{data.latestWeek}
            </span>
          )}
          {data && (
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                data.guardrail.active
                  ? "bg-emerald-500/15 text-emerald-700 border-emerald-500/40"
                  : "bg-amber-500/10 text-amber-700 border-amber-500/40"
              }`}
              data-testid="fade-guardrail-badge"
            >
              {data.guardrail.active
                ? `Bet Now Booster: ${data.guardrail.passingTiers.length} tier active`
                : "Bet Now Booster: 0 tiers pass guardrail"}
            </span>
          )}
        </div>
        {open ? <ChevronUp size={16} className="text-muted-foreground shrink-0" /> : <ChevronDown size={16} className="text-muted-foreground shrink-0" />}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-1 border-t border-border space-y-3">
          {isLoading || !data ? (
            <p className="text-xs text-muted-foreground py-4">Loading NFL public fade history…</p>
          ) : (
            <>
              {/* Controls + Guardrail explanation */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-bold text-muted-foreground">Window</span>
                  {(["season", "last4", "all"] as const).map(k => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setWin(k)}
                      data-testid={`fade-win-${k}`}
                      className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-colors ${
                        win === k
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background text-foreground/80 border-border hover:bg-accent/40"
                      }`}
                    >
                      {winLabel(k)}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Graded off Action Network kickoff ticket splits (auto-updates weekly). Favorite-default grading is unchanged.
                </p>
              </div>

              {/* Guardrail & Heavy-Public Backtest Callout */}
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-foreground/85 space-y-1">
                <div className="flex items-start gap-2">
                  <ShieldAlert size={14} className="text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-amber-800">Bet Now Guardrail: </span>
                    {data.guardrail.rule}{" "}
                    <span className="font-semibold">
                      {data.guardrail.active
                        ? `Active tiers: ${data.guardrail.passingTiers.map(t => `${t.market} ${t.threshold}%+`).join(", ")}.`
                        : "Right now 0 tiers pass, so fade plays are not added to Bet Now."}
                    </span>
                  </div>
                </div>
                <p className="text-muted-foreground pl-5">
                  <span className="font-semibold text-foreground/80">Heavy-public warning (75%+): </span>
                  {data.guardrail.heavyPublicBacktest.note}
                </p>
              </div>

              {/* 3 Market Cards */}
              <div className="grid gap-3 md:grid-cols-3" data-testid="fade-market-cards">
                {(["spread", "total", "moneyline"] as const).map(mk => {
                  const m = data.markets[mk];
                  return (
                    <div key={mk} className="rounded-xl border border-border bg-background/60 p-3 min-w-0" data-testid={`fade-card-${mk}`}>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-foreground">
                          {m.label} Fade
                        </h3>
                        <span className="text-[10px] text-muted-foreground font-semibold">
                          {winLabel(win)}
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11px]">
                          <thead className="text-muted-foreground border-b border-border/60">
                            <tr>
                              <th className="text-left py-1 font-semibold">Tickets</th>
                              <th className="text-right py-1 font-semibold">Record</th>
                              <th className="text-right py-1 font-semibold">Win %</th>
                              <th className="text-right py-1 font-semibold">Units</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/40">
                            {m.tiers.map(t => {
                              const b = t[win];
                              const uCls = b.units > 0 ? "text-emerald-700" : b.units < 0 ? "text-red-700" : "text-muted-foreground";
                              const pctCls = b.winPct == null ? "text-muted-foreground" : b.winPct >= 52.4 ? "text-emerald-700 font-bold" : "text-foreground/80";
                              return (
                                <tr key={t.threshold}>
                                  <td className="py-1 font-bold text-foreground whitespace-nowrap">
                                    {t.threshold}%+
                                    {t.guardrailPass && (
                                      <span className="ml-1 text-[9px] px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-700 font-bold">
                                        PASS
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-1 text-right font-mono text-foreground/80 whitespace-nowrap">
                                    {b.w}-{b.l}{b.p > 0 ? `-${b.p}` : ""}
                                  </td>
                                  <td className={`py-1 text-right font-mono ${pctCls}`}>
                                    {b.winPct != null ? `${b.winPct.toFixed(1)}%` : "—"}
                                  </td>
                                  <td className={`py-1 text-right font-mono font-bold whitespace-nowrap ${uCls}`}>
                                    {b.n === 0 ? "—" : `${b.units >= 0 ? "+" : ""}${b.units.toFixed(1)}u`}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Running Units Chart */}
              <div className="rounded-xl border border-border bg-background/60 p-3 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5">
                    <TrendingDown size={14} className="text-emerald-700" />
                    <h3 className="text-xs font-extrabold text-foreground">Running Units (Cumulative)</h3>
                  </div>
                  <div className="flex items-center gap-1">
                    {([
                      ["season", `${data.latestSeason} Season`],
                      ["all", "2023–Present"],
                    ] as const).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setChartWin(k)}
                        data-testid={`fade-chart-${k}`}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                          chartWin === k
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-foreground/80 border-border hover:bg-accent/40"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <RunningUnitsChart data={data} chartWindow={chartWin} />
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
