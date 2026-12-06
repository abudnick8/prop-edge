import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { ShieldAlert, TrendingDown, ChevronDown, ChevronUp, Users } from "lucide-react";

type WindowKey = "season" | "last30" | "all";
type ChartWindow = "season" | "all";
type SportFilter = "all" | "nfl" | "nba" | "nhl" | "mlb";
type MarketKey = "spread" | "total" | "moneyline";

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
  last30: BucketStat;
  last4?: BucketStat;
  all: BucketStat;
  guardrailPass: boolean;
}

interface SeriesPt {
  label: string;
  cumUnits: number;
  w: number;
  l: number;
}

interface SportBreakdownRow {
  sport: SportFilter;
  label: string;
  games: number;
  seasonGames: number;
  last30Games: number;
  latestDate: string;
  markets: Record<MarketKey, Record<WindowKey, Record<number, BucketStat>>>;
}

export interface FadePublicData {
  sport: SportFilter;
  sportLabel: string;
  sports: SportFilter[];
  sportCounts: Record<SportFilter, number>;
  latestSeason: number;
  latestWeek: number;
  latestDate: string;
  totalGames: number;
  seasonGames: number;
  last30Games: number;
  seasons: number[];
  markets: Record<
    MarketKey,
    {
      key: string;
      label: string;
      tiers: TierRow[];
      chartThreshold: number;
      seriesSeason: SeriesPt[];
      seriesAll: SeriesPt[];
    }
  >;
  sportBreakdown: SportBreakdownRow[];
  verifiedStrategies?: {
    rule: string;
    portfolio: {
      w: number;
      l: number;
      n: number;
      winPct: number | null;
      units: number;
      roi: number | null;
      h1Units: number;
      h2Units: number;
      series: SeriesPt[];
    };
    strategies: Array<{
      id: string;
      sport: SportFilter;
      sportLabel: string;
      market: MarketKey;
      title: string;
      rule: string;
      w: number;
      l: number;
      n: number;
      winPct: number;
      units: number;
      roi: number;
      h1Units: number;
      h2Units: number;
      last30?: { w: number; l: number; n: number; winPct: number | null; units: number };
      series: SeriesPt[];
    }>;
  };
  guardrail: {
    rule: string;
    passingTiers: Array<{
      market: string;
      threshold: number;
      allWinPct: number | null;
      allUnits: number;
      last30Units: number;
      n: number;
    }>;
    active: boolean;
    heavyPublicBacktest: {
      threshold: number;
      spread: { w: number; l: number; winPct: number; note: string };
      total: { w: number; l: number; winPct: number; note: string };
    };
  };
  updatedAt: string | null;
  source: string;
}

const NAVY = "#13233A";
const GOLD = "#D4A843";
const GREEN = "#15803D";
const RED = "#B91C1C";
const MUTED = "#475569";

function fmtUnits(u: number) {
  return `${u >= 0 ? "+" : ""}${u.toFixed(1)}u`;
}

function fmtRoi(r: number | null) {
  if (r == null) return "—";
  return `${r >= 0 ? "+" : ""}${r.toFixed(1)}%`;
}

function FadeUnitsChart({ series, title }: { series: SeriesPt[]; title: string }) {
  if (!series || series.length < 2) {
    return (
      <div style={{ padding: "22px 12px", textAlign: "center", fontSize: 12, color: MUTED }}>
        Not enough graded 70%+ public games in this window yet.
      </div>
    );
  }
  const W = 560;
  const H = 175;
  const PAD = { t: 18, r: 22, b: 28, l: 46 };
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;

  const vals = series.map(s => s.cumUnits);
  const minV = Math.min(0, ...vals) - 2;
  const maxV = Math.max(0, ...vals) + 2;
  const span = Math.max(1, maxV - minV);

  const x = (i: number) => PAD.l + (i / Math.max(1, series.length - 1)) * iw;
  const y = (v: number) => PAD.t + ((maxV - v) / span) * ih;
  const y0 = y(0);

  const pts = series.map((s, i) => `${x(i).toFixed(1)},${y(s.cumUnits).toFixed(1)}`).join(" ");
  const last = series[series.length - 1];
  const stroke = last.cumUnits >= 0 ? GREEN : RED;
  const yTicks = [minV, 0, maxV].filter((v, idx, arr) => idx === 0 || Math.abs(v - arr[idx - 1]) > span * 0.18);
  const step = Math.max(1, Math.ceil(series.length / 6));

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: NAVY }}>{title}</span>
        <span style={{ fontSize: 11.5, fontWeight: 800, color: stroke }}>
          Net: {fmtUnits(last.cumUnits)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
        {yTicks.map((v, idx) => (
          <g key={idx}>
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={y(v)}
              y2={y(v)}
              stroke={v === 0 ? "rgba(19,35,58,0.35)" : "rgba(19,35,58,0.08)"}
              strokeDasharray={v === 0 ? "4 3" : undefined}
            />
            <text x={PAD.l - 6} y={y(v) + 3.5} textAnchor="end" fontSize="10" fill={MUTED}>
              {v === 0 ? "0u" : `${v > 0 ? "+" : ""}${Math.round(v)}u`}
            </text>
          </g>
        ))}
        <text x={W - PAD.r - 4} y={Math.max(PAD.t + 10, y0 - 5)} textAnchor="end" fontSize="9.5" fill={MUTED} fontWeight="600">
          0.0u break-even
        </text>
        <polyline fill="none" stroke={stroke} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" points={pts} />
        <circle cx={x(series.length - 1)} cy={y(last.cumUnits)} r="4" fill={stroke} />
        {series.map((s, i) => {
          if (i !== 0 && i !== series.length - 1 && i % step !== 0) return null;
          return (
            <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === series.length - 1 ? "end" : "middle"} fontSize="9.5" fill={MUTED}>
              {s.label}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

export interface VerifiedMatchInput {
  sport: string;
  awayTeam: string;
  homeTeam: string;
  spreadCurrent?: number | null;
  spreadAwayTix?: number | null;
  spreadHomeTix?: number | null;
  mlAwayOdds?: number | null;
  mlHomeOdds?: number | null;
  mlAwayTix?: number | null;
  mlHomeTix?: number | null;
  mlAwayMoney?: number | null;
  mlHomeMoney?: number | null;
  overTix?: number | null;
  underTix?: number | null;
  overMoney?: number | null;
  underMoney?: number | null;
}

export interface VerifiedMatchHit {
  id: string;
  label: string;
  detail: string;
}

export function matchVerifiedStrategies(
  input: VerifiedMatchInput,
  strategies?: NonNullable<FadePublicData["verifiedStrategies"]>["strategies"],
): VerifiedMatchHit[] {
  const spKey = (input.sport ?? "").toLowerCase();
  if (!["nfl", "nba", "nhl", "mlb"].includes(spKey)) return [];

  const awayShort = input.awayTeam.split(" ").pop() || input.awayTeam;
  const homeShort = input.homeTeam.split(" ").pop() || input.homeTeam;
  const strats = strategies ?? [];
  const roiOf = (id: string) => {
    const s = strats.find(x => x.id === id);
    return s ? ` (+${s.roi.toFixed(1)}% ROI)` : "";
  };

  const matches: VerifiedMatchHit[] = [];

  // 1. NHL Puck Line: Follow >=75% Public
  if (spKey === "nhl") {
    if (input.spreadAwayTix != null && input.spreadAwayTix >= 75) {
      matches.push({ id: "nhl-puck-follow75", label: `${awayShort} Puck Line (${input.spreadAwayTix}% tix)`, detail: `NHL Follow ≥75%${roiOf("nhl-puck-follow75")}` });
    } else if (input.spreadHomeTix != null && input.spreadHomeTix >= 75) {
      matches.push({ id: "nhl-puck-follow75", label: `${homeShort} Puck Line (${input.spreadHomeTix}% tix)`, detail: `NHL Follow ≥75%${roiOf("nhl-puck-follow75")}` });
    }
  }

  // 2. NFL or NBA ML: Sharp Handle Gap >= +15% (-220 to +220)
  if (spKey === "nfl" || spKey === "nba") {
    const id = spKey === "nfl" ? "nfl-ml-sharp15" : "nba-ml-sharp15";
    if (input.mlAwayTix != null && input.mlAwayMoney != null && input.mlAwayMoney - input.mlAwayTix >= 15 && input.mlAwayOdds != null && input.mlAwayOdds >= -220 && input.mlAwayOdds <= 220) {
      matches.push({ id, label: `${awayShort} ML (+${input.mlAwayMoney - input.mlAwayTix}% $ gap)`, detail: `${spKey.toUpperCase()} Sharp ML${roiOf(id)}` });
    } else if (input.mlHomeTix != null && input.mlHomeMoney != null && input.mlHomeMoney - input.mlHomeTix >= 15 && input.mlHomeOdds != null && input.mlHomeOdds >= -220 && input.mlHomeOdds <= 220) {
      matches.push({ id, label: `${homeShort} ML (+${input.mlHomeMoney - input.mlHomeTix}% $ gap)`, detail: `${spKey.toUpperCase()} Sharp ML${roiOf(id)}` });
    }
  }

  // 3. All Sports Total: Contrarian Sharp (<=45% Tix, >=+20% $ Gap)
  if (input.overTix != null && input.overMoney != null && input.overTix <= 45 && input.overMoney - input.overTix >= 20) {
    matches.push({ id: "all-tot-contrarian-sharp20", label: `Over (${input.overTix}% tix / ${input.overMoney}% $)`, detail: `Contrarian Sharp Total${roiOf("all-tot-contrarian-sharp20")}` });
  } else if (input.underTix != null && input.underMoney != null && input.underTix <= 45 && input.underMoney - input.underTix >= 20) {
    matches.push({ id: "all-tot-contrarian-sharp20", label: `Under (${input.underTix}% tix / ${input.underMoney}% $)`, detail: `Contrarian Sharp Total${roiOf("all-tot-contrarian-sharp20")}` });
  }

  // 4. NFL ML: Follow >=80% Public Moderate Fav (-105 to -220)
  if (spKey === "nfl") {
    if (input.mlAwayTix != null && input.mlAwayTix >= 80 && input.mlAwayOdds != null && input.mlAwayOdds >= -220 && input.mlAwayOdds <= -105) {
      matches.push({ id: "nfl-ml-fav80", label: `${awayShort} ML (${input.mlAwayTix}% tix)`, detail: `NFL Public Mod Fav${roiOf("nfl-ml-fav80")}` });
    } else if (input.mlHomeTix != null && input.mlHomeTix >= 80 && input.mlHomeOdds != null && input.mlHomeOdds >= -220 && input.mlHomeOdds <= -105) {
      matches.push({ id: "nfl-ml-fav80", label: `${homeShort} ML (${input.mlHomeTix}% tix)`, detail: `NFL Public Mod Fav${roiOf("nfl-ml-fav80")}` });
    }
  }

  // 5. NBA Spread: Fade >=70% Public Underdog -> Take Fav
  // spreadCurrent is the AWAY side's line: > 0 means the away team is the underdog.
  if (spKey === "nba" && input.spreadCurrent != null) {
    if (input.spreadAwayTix != null && input.spreadAwayTix >= 70 && input.spreadCurrent > 0) {
      matches.push({ id: "nba-sp-fade-dog70", label: `${homeShort} ATS (fade ${input.spreadAwayTix}% dog)`, detail: `NBA Fade Public Dog${roiOf("nba-sp-fade-dog70")}` });
    } else if (input.spreadHomeTix != null && input.spreadHomeTix >= 70 && input.spreadCurrent < 0) {
      matches.push({ id: "nba-sp-fade-dog70", label: `${awayShort} ATS (fade ${input.spreadHomeTix}% dog)`, detail: `NBA Fade Public Dog${roiOf("nba-sp-fade-dog70")}` });
    }
  }

  // 6. NFL Total: Fade >=80% Public Under -> Bet Over
  if (spKey === "nfl" && input.underTix != null && input.underTix >= 80) {
    matches.push({ id: "nfl-tot-fade-under80", label: `Over (fade ${input.underTix}% Under)`, detail: `NFL Fade Public Under${roiOf("nfl-tot-fade-under80")}` });
  }

  return matches;
}

export function VerifiedStrategyBadge({
  input,
  strategies,
  testId = "game-public-fade-tag",
}: {
  input: VerifiedMatchInput;
  strategies?: NonNullable<FadePublicData["verifiedStrategies"]>["strategies"];
  testId?: string;
}) {
  const matches = matchVerifiedStrategies(input, strategies);
  if (!matches.length) return null;
  const first = matches[0];
  return (
    <span
      data-testid={testId}
      style={{
        fontSize: 10,
        fontWeight: 800,
        padding: "3px 8px",
        borderRadius: 8,
        background: "rgba(21,128,61,0.10)",
        color: "#15803D",
        border: "1px solid rgba(21,128,61,0.32)",
        whiteSpace: "nowrap",
        display: "inline-flex",
        alignItems: "center",
      }}
      title={matches.map(m => `${m.label} · ${m.detail}`).join(" | ")}
    >
      Verified Strategy: {first.label} · {first.detail}
      {(() => {
        const r = strategies?.find(x => x.id === first.id)?.last30;
        if (!r || !r.n) return null;
        return <span data-testid="verified-badge-last30" style={{ marginLeft: 6, fontWeight: 700, opacity: 0.85 }}>· Last 30d {r.w}-{r.l}</span>;
      })()}
    </span>
  );
}

export function useFadePublicData(sport: SportFilter = "all") {
  return useQuery<FadePublicData>({
    queryKey: ["/api/line-movement/fade-public", sport],
    queryFn: () => apiRequest("GET", `/api/line-movement/fade-public?sport=${sport}`).then(r => r.json()),
    staleTime: 1000 * 60 * 15,
  });
}

export function PublicFadeTracker({ currentSport, defaultOpen = false }: { currentSport?: string; defaultOpen?: boolean }) {
  const initSport = ((): SportFilter => {
    const s = (currentSport ?? "all").toLowerCase();
    return (["nfl", "nba", "nhl", "mlb"].includes(s) ? s : "all") as SportFilter;
  })();
  const [open, setOpen] = useState(defaultOpen);
  const [viewMode, setViewMode] = useState<"verified" | "raw">("verified");
  const [selectedStratId, setSelectedStratId] = useState<string>("portfolio");
  const [sport, setSport] = useState<SportFilter>(initSport);
  const [market, setMarket] = useState<MarketKey>("spread");
  const [winKey, setWinKey] = useState<WindowKey>("all");
  const [chartWin, setChartWin] = useState<ChartWindow>("all");
  const [compareTh, setCompareTh] = useState<number>(70);

  const { data, isLoading } = useFadePublicData(sport);

  const mkt = data?.markets?.[market];
  const tiers = mkt?.tiers ?? [];
  const tier70 = tiers.find(t => t.threshold === 70);
  const active70 = tier70 ? tier70[winKey] : null;
  const vs = data?.verifiedStrategies;
  const activeStrat = selectedStratId === "portfolio"
    ? null
    : vs?.strategies?.find(s => s.id === selectedStratId) ?? null;

  const pillBtn = (active: boolean) => ({
    padding: "4px 10px",
    borderRadius: 999,
    fontSize: 11.5,
    fontWeight: 700,
    cursor: "pointer",
    border: active ? `1px solid ${NAVY}` : "1px solid rgba(19,35,58,0.16)",
    background: active ? NAVY : "#FFF",
    color: active ? "#F6F1E7" : NAVY,
  });

  return (
    <div
      data-testid="public-fade-tracker"
      style={{
        background: "#FFFFFF",
        border: "1px solid rgba(19,35,58,0.13)",
        borderRadius: 14,
        overflow: "hidden",
        marginBottom: 18,
        boxShadow: "0 2px 10px rgba(19,35,58,0.04)",
      }}
    >
      {/* Header */}
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        data-testid="fade-tracker-toggle"
        style={{
          width: "100%",
          background: "linear-gradient(90deg, rgba(19,35,58,0.04), rgba(212,168,67,0.08))",
          border: "none",
          borderBottom: open ? "1px solid rgba(19,35,58,0.10)" : "none",
          padding: "12px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flexWrap: "wrap" }}>
          <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 30, height: 30, borderRadius: 8, background: NAVY, color: GOLD, flexShrink: 0 }}>
            <Users size={15} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: NAVY, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span>{viewMode === "verified" ? "Verified Public & Sharp Strategies" : (data ? `${data.sportLabel} Public Fade Tracker` : "All-Sports Public Fade Tracker")}</span>
              {vs?.portfolio && vs.portfolio.n > 0 && (
                <span style={{ fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 999, background: "rgba(21,128,61,0.12)", color: GREEN }}>
                  Verified Portfolio: {vs.portfolio.w}-{vs.portfolio.l} ({fmtUnits(vs.portfolio.units)} · {fmtRoi(vs.portfolio.roi)} ROI)
                </span>
              )}
              {viewMode === "raw" && active70 && (
                <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: active70.units >= 0 ? "rgba(21,128,61,0.12)" : "rgba(185,28,28,0.10)", color: active70.units >= 0 ? GREEN : RED }}>
                  70%+ {market.toUpperCase()}: {active70.w}-{active70.l} ({active70.winPct ?? "—"}% · {fmtUnits(active70.units)})
                </span>
              )}
            </div>
            <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>
              {data
                ? `${data.totalGames.toLocaleString()} graded games (${data.sport === "all" ? "NFL · NBA · NHL · MLB combined" : `${data.sportLabel} only`}) · Auto-updates every 6h from Action Network`
                : "Loading multi-sport public betting fade history..."}
            </div>
          </div>
        </div>
        <span style={{ color: MUTED, flexShrink: 0 }}>{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
      </button>

      {open && (
        <div style={{ padding: "14px 16px", display: "grid", gap: 14 }}>
          {isLoading || !data ? (
            <div style={{ fontSize: 12.5, color: MUTED, padding: "14px 0" }}>Loading multi-sport public split grades...</div>
          ) : (
            <>
              {/* Mode Switcher: Verified Positive-ROI Strategies vs Raw Blind Public Fade */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    data-testid="fade-mode-verified"
                    onClick={() => setViewMode("verified")}
                    style={pillBtn(viewMode === "verified")}
                  >
                    Verified Strategies ({vs?.strategies?.length ?? 0} passing · {vs?.portfolio ? fmtUnits(vs.portfolio.units) : "+0.0u"})
                  </button>
                  <button
                    type="button"
                    data-testid="fade-mode-raw"
                    onClick={() => setViewMode("raw")}
                    style={pillBtn(viewMode === "raw")}
                  >
                    Raw Public Fade (All Sports &amp; By Sport)
                  </button>
                </div>
              </div>

              {viewMode === "verified" && vs ? (
                <div style={{ display: "grid", gap: 14 }} data-testid="verified-strategies-panel">
                  {/* Verified Portfolio + Individual Strategies Table */}
                  <div style={{ border: "1px solid rgba(21,128,61,0.22)", borderRadius: 10, padding: "10px 12px", background: "rgba(21,128,61,0.04)" }}>
                    <div style={{ fontSize: 11.5, fontWeight: 800, color: NAVY, marginBottom: 4 }}>
                      Out-of-Sample Verified Strategies (Positive in Both Early H1 &amp; Recent H2 · Actual Closing Odds)
                    </div>
                    <div style={{ fontSize: 11, color: MUTED, marginBottom: 8 }}>{vs.rule}</div>
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid rgba(19,35,58,0.14)", color: MUTED, fontSize: 10.5, textTransform: "uppercase" }}>
                            <th style={{ textAlign: "left", padding: "5px 6px" }}>Strategy</th>
                            <th style={{ textAlign: "right", padding: "5px 6px" }}>Record</th>
                            <th style={{ textAlign: "right", padding: "5px 6px" }}>Win %</th>
                            <th style={{ textAlign: "right", padding: "5px 6px" }}>Net Units</th>
                            <th style={{ textAlign: "right", padding: "5px 6px" }}>ROI</th>
                            <th style={{ textAlign: "right", padding: "5px 6px" }}>H1 / H2</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr
                            onClick={() => setSelectedStratId("portfolio")}
                            style={{
                              cursor: "pointer",
                              borderBottom: "1.5px solid rgba(19,35,58,0.18)",
                              background: selectedStratId === "portfolio" ? "rgba(21,128,61,0.14)" : "rgba(19,35,58,0.04)",
                            }}
                          >
                            <td style={{ padding: "7px 6px", fontWeight: 800, color: NAVY }}>
                              Combined Verified Portfolio ({vs.strategies.length} strategies)
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 700, whiteSpace: "nowrap", color: NAVY }}>
                              {vs.portfolio.w}-{vs.portfolio.l}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 700, color: GREEN }}>
                              {vs.portfolio.winPct != null ? `${vs.portfolio.winPct.toFixed(1)}%` : "—"}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 800, color: GREEN }}>
                              {fmtUnits(vs.portfolio.units)}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 700, color: GREEN }}>
                              {fmtRoi(vs.portfolio.roi)}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontSize: 11, whiteSpace: "nowrap", color: GREEN }}>
                              {fmtUnits(vs.portfolio.h1Units)} / {fmtUnits(vs.portfolio.h2Units)}
                            </td>
                          </tr>
                          {vs.strategies.map(st => {
                            const sel = selectedStratId === st.id;
                            return (
                              <tr
                                key={st.id}
                                onClick={() => setSelectedStratId(st.id)}
                                style={{
                                  cursor: "pointer",
                                  borderBottom: "1px solid rgba(19,35,58,0.07)",
                                  background: sel ? "rgba(212,168,67,0.16)" : "transparent",
                                }}
                              >
                                <td style={{ padding: "7px 6px", color: NAVY }}>
                                  <div style={{ fontWeight: sel ? 800 : 700 }}>{st.title}</div>
                                  <div style={{ fontSize: 10.5, color: MUTED }}>{st.rule}</div>
                                </td>
                                <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", whiteSpace: "nowrap", color: NAVY }}>
                                  {st.w}-{st.l}
                                  {st.last30 && (
                                    <div data-testid={`verified-last30-${st.id}`} style={{ fontSize: 10, fontWeight: 700, color: st.last30.n === 0 ? MUTED : (st.last30.winPct ?? 0) >= 55 ? GREEN : (st.last30.winPct ?? 0) >= 50 ? "#B45309" : RED }}>
                                      {st.last30.n === 0 ? "30d: no plays" : `30d: ${st.last30.w}-${st.last30.l} (${st.last30.units >= 0 ? "+" : ""}${st.last30.units.toFixed(1)}u)`}
                                    </div>
                                  )}
                                </td>
                                <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 700, color: NAVY }}>
                                  {st.winPct.toFixed(1)}%
                                </td>
                                <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 800, color: GREEN }}>
                                  {fmtUnits(st.units)}
                                </td>
                                <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 700, color: GREEN }}>
                                  {fmtRoi(st.roi)}
                                </td>
                                <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", fontSize: 11, whiteSpace: "nowrap", color: GREEN }}>
                                  {fmtUnits(st.h1Units)} / {fmtUnits(st.h2Units)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Cumulative Units Chart for Selected Verified Strategy / Portfolio */}
                  <div style={{ background: "#FAF8F3", border: "1px solid rgba(19,35,58,0.09)", borderRadius: 10, padding: "10px 12px" }}>
                    <FadeUnitsChart
                      series={activeStrat ? activeStrat.series : vs.portfolio.series}
                      title={activeStrat ? `${activeStrat.title} · Cumulative Units (monthly)` : "Combined Verified Portfolio · Cumulative Units (monthly)"}
                    />
                  </div>
                </div>
              ) : (
                <>
              {/* Sport Selector Pills (All Sports + Individual Sports) */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }} data-testid="fade-sport-pills">
                {(["all", "nfl", "nba", "nhl", "mlb"] as SportFilter[]).map(sp => {
                  const label = sp === "all" ? "All Sports (Total)" : sp.toUpperCase();
                  const count = data.sportCounts?.[sp] ?? 0;
                  return (
                    <button
                      key={sp}
                      type="button"
                      data-testid={`fade-sport-${sp}`}
                      onClick={() => setSport(sp)}
                      style={{
                        ...pillBtn(sport === sp),
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                      }}
                    >
                      <span>{label}</span>
                      <span style={{ fontSize: 10, opacity: sport === sp ? 0.85 : 0.65, fontWeight: 600 }}>
                        {count.toLocaleString()}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Market + Window Controls */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {(["spread", "total", "moneyline"] as const).map(m => (
                    <button key={m} type="button" data-testid={`fade-mkt-${m}`} onClick={() => setMarket(m)} style={pillBtn(market === m)}>
                      {m === "spread" ? "Spread" : m === "total" ? "Total (O/U)" : "Moneyline"}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {([
                    ["all", `All Tracked (${data.totalGames.toLocaleString()})`],
                    ["season", `Latest Season (${data.seasonGames.toLocaleString()})`],
                    ["last30", `Last 30 Days (${data.last30Games.toLocaleString()})`],
                  ] as [WindowKey, string][]).map(([k, lbl]) => (
                    <button key={k} type="button" data-testid={`fade-win-${k}`} onClick={() => setWinKey(k)} style={pillBtn(winKey === k)}>
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* All Sports Combined vs. By Sport Comparison Strip */}
              <div
                data-testid="fade-sport-breakdown"
                style={{
                  border: "1px solid rgba(19,35,58,0.10)",
                  borderRadius: 10,
                  padding: "10px 12px",
                  background: "#FAF8F3",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 800, color: NAVY }}>
                    All Sports Combined vs. Individual Sports ({market === "spread" ? "Spread" : market === "total" ? "Total" : "Moneyline"} · Fade ≥{compareTh}% Public)
                  </span>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {[55, 60, 65, 70, 75, 80].map(th => (
                      <button
                        key={th}
                        type="button"
                        onClick={() => setCompareTh(th)}
                        style={{
                          padding: "2px 7px",
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 700,
                          cursor: "pointer",
                          border: compareTh === th ? `1px solid ${NAVY}` : "1px solid rgba(19,35,58,0.15)",
                          background: compareTh === th ? NAVY : "#FFF",
                          color: compareTh === th ? "#F6F1E7" : NAVY,
                        }}
                      >
                        ≥{th}%
                      </button>
                    ))}
                  </div>
                </div>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid rgba(19,35,58,0.12)", color: MUTED, fontSize: 10.5, textTransform: "uppercase" }}>
                        <th style={{ textAlign: "left", padding: "5px 6px" }}>Sport</th>
                        <th style={{ textAlign: "right", padding: "5px 6px" }}>Record</th>
                        <th style={{ textAlign: "right", padding: "5px 6px" }}>Win %</th>
                        <th style={{ textAlign: "right", padding: "5px 6px" }}>Net Units</th>
                        <th style={{ textAlign: "right", padding: "5px 6px" }}>ROI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.sportBreakdown ?? []).map(row => {
                        const st = row.markets?.[market]?.[winKey]?.[compareTh];
                        const isTotal = row.sport === "all";
                        const isSel = row.sport === sport;
                        return (
                          <tr
                            key={row.sport}
                            onClick={() => setSport(row.sport)}
                            style={{
                              cursor: "pointer",
                              borderBottom: isTotal ? "1.5px solid rgba(19,35,58,0.18)" : "1px solid rgba(19,35,58,0.06)",
                              background: isSel ? "rgba(212,168,67,0.14)" : isTotal ? "rgba(19,35,58,0.04)" : "transparent",
                            }}
                          >
                            <td style={{ padding: "6px 6px", fontWeight: isTotal || isSel ? 800 : 600, color: NAVY }}>
                              {isTotal ? "All Sports (Total)" : row.label}
                              <span style={{ marginLeft: 6, fontSize: 10.5, color: MUTED, fontWeight: 500 }}>
                                ({row.games.toLocaleString()}g)
                              </span>
                            </td>
                            <td style={{ padding: "6px 6px", textAlign: "right", fontFamily: "monospace", color: NAVY, fontWeight: isTotal ? 700 : 500, whiteSpace: "nowrap" }}>
                              {st ? `${st.w}-${st.l}${st.p ? `-${st.p}` : ""}` : "—"}
                            </td>
                            <td style={{ padding: "6px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 700, color: st?.winPct != null && st.winPct >= 52.4 ? GREEN : st?.winPct != null && st.winPct < 48 ? RED : NAVY }}>
                              {st?.winPct != null ? `${st.winPct.toFixed(1)}%` : "—"}
                            </td>
                            <td style={{ padding: "6px 6px", textAlign: "right", fontFamily: "monospace", fontWeight: 700, color: st ? (st.units >= 0 ? GREEN : RED) : MUTED }}>
                              {st ? fmtUnits(st.units) : "—"}
                            </td>
                            <td style={{ padding: "6px 6px", textAlign: "right", fontFamily: "monospace", color: st?.roi != null ? (st.roi >= 0 ? GREEN : RED) : MUTED }}>
                              {st ? fmtRoi(st.roi) : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Tier Table + Cumulative Chart */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 14, alignItems: "start" }}>
                <div style={{ overflowX: "auto" }}>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: NAVY, marginBottom: 6 }}>
                    {data.sportLabel} · All Threshold Tiers ({market === "spread" ? "Spread" : market === "total" ? "Total" : "Moneyline"})
                  </div>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid rgba(19,35,58,0.14)", color: MUTED, fontSize: 11, textTransform: "uppercase" }}>
                        <th style={{ textAlign: "left", padding: "6px 6px" }}>Public %</th>
                        <th style={{ textAlign: "right", padding: "6px 6px" }}>Record</th>
                        <th style={{ textAlign: "right", padding: "6px 6px" }}>Win %</th>
                        <th style={{ textAlign: "right", padding: "6px 6px" }}>Units</th>
                        <th style={{ textAlign: "right", padding: "6px 6px" }}>ROI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tiers.map(t => {
                        const s = t[winKey];
                        const is70 = t.threshold === 70;
                        return (
                          <tr
                            key={t.threshold}
                            style={{
                              borderBottom: "1px solid rgba(19,35,58,0.07)",
                              background: is70 ? "rgba(212,168,67,0.09)" : "transparent",
                            }}
                          >
                            <td style={{ padding: "7px 6px", fontWeight: 800, color: NAVY }}>
                              ≥{t.threshold}%
                              {t.guardrailPass && (
                                <span style={{ marginLeft: 5, fontSize: 9.5, fontWeight: 800, padding: "1px 5px", borderRadius: 4, background: "rgba(21,128,61,0.14)", color: GREEN }}>
                                  PASS
                                </span>
                              )}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", color: NAVY, fontFamily: "monospace" }}>
                              {s.w}-{s.l}{s.p ? `-${s.p}` : ""}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontWeight: 700, fontFamily: "monospace", color: s.winPct != null && s.winPct >= 52.4 ? GREEN : s.winPct != null && s.winPct < 48 ? RED : NAVY }}>
                              {s.winPct != null ? `${s.winPct.toFixed(1)}%` : "—"}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontWeight: 700, fontFamily: "monospace", color: s.units >= 0 ? GREEN : RED }}>
                              {fmtUnits(s.units)}
                            </td>
                            <td style={{ padding: "7px 6px", textAlign: "right", fontFamily: "monospace", color: s.roi != null ? (s.roi >= 0 ? GREEN : RED) : MUTED }}>
                              {fmtRoi(s.roi)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div style={{ fontSize: 10.5, color: MUTED, marginTop: 6 }}>
                    All markets graded using actual closing odds (spread / run line / puck line, total, and moneyline). Click any sport row above to isolate or combine.
                  </div>
                </div>

                {/* Cumulative Units Chart */}
                <div style={{ background: "#FAF8F3", border: "1px solid rgba(19,35,58,0.09)", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, gap: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 11, fontWeight: 800, color: MUTED, display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <TrendingDown size={13} /> CUMULATIVE FADE UNITS (≥70% PUBLIC)
                    </span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button type="button" onClick={() => setChartWin("all")} style={{ ...pillBtn(chartWin === "all"), padding: "2px 8px", fontSize: 10.5 }}>
                        All Tracked
                      </button>
                      <button type="button" onClick={() => setChartWin("season")} style={{ ...pillBtn(chartWin === "season"), padding: "2px 8px", fontSize: 10.5 }}>
                        Latest Season
                      </button>
                    </div>
                  </div>
                  <FadeUnitsChart
                    series={chartWin === "season" ? (mkt?.seriesSeason ?? []) : (mkt?.seriesAll ?? [])}
                    title={`${data.sportLabel} ${mkt?.label ?? ""} · ${chartWin === "season" ? "Latest Season (weekly)" : "All Tracked (monthly)"}`}
                  />
                </div>
              </div>

              {/* Guardrail Explanation Banner */}
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 9,
                  padding: "9px 12px",
                  borderRadius: 10,
                  background: data.guardrail.active ? "rgba(21,128,61,0.07)" : "rgba(180,83,9,0.07)",
                  border: data.guardrail.active ? "1px solid rgba(21,128,61,0.22)" : "1px solid rgba(180,83,9,0.22)",
                  fontSize: 11.5,
                  color: NAVY,
                  lineHeight: 1.45,
                }}
              >
                <ShieldAlert size={15} style={{ color: data.guardrail.active ? GREEN : "#B45309", flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Bet Now Guardrail ({data.sportLabel}):</strong>{" "}
                  {data.guardrail.active
                    ? `${data.guardrail.passingTiers.length} fade tier(s) currently pass (${data.guardrail.rule}) and are eligible to boost Bet Now.`
                    : `No public-fade tier in ${data.sportLabel} currently passes (${data.guardrail.rule}). Blindly fading the public does NOT boost Bet Now plays; games with 75%+ public tickets still display a Heavy Public Side warning badge.`}
                </div>
              </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
