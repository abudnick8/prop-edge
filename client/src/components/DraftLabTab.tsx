import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Search, Trophy, AlertCircle, Layers, FlaskConical } from "lucide-react";

const POS_STYLE: Record<string, { bg: string; fg: string }> = {
  RB: { bg: "#dcfce7", fg: "#166534" },
  WR: { bg: "#dbeafe", fg: "#1e40af" },
  QB: { bg: "#fee2e2", fg: "#991b1b" },
  TE: { bg: "#fef3c7", fg: "#92400e" },
  K: { bg: "#f1f5f9", fg: "#475569" },
  DEF: { bg: "#f1f5f9", fg: "#475569" },
  FLEX: { bg: "#f3e8ff", fg: "#6b21a8" },
};

const BUILD_COLORS: Record<string, string> = {
  "RB-RB": "#15803d",
  "WR-WR": "#1d4ed8",
  "Zero RB": "#7c3aed",
  "RB-WR": "#0f766e",
  "WR-RB": "#0369a1",
  "Hero RB": "#b45309",
  "Robust RB": "#4d7c0f",
  "Early QB": "#b91c1c",
  "Early TE": "#c2410c",
};

const SAMPLE_SLEEPER_LEAGUE = "1263960557162090496";

function SimTrendChart({
  builds,
  seasons,
  baseline,
  highlight,
}: {
  builds: any[];
  seasons: number[];
  baseline: number;
  highlight: string[];
}) {
  const W = 620, H = 220, L = 36, R = 14, T = 14, B = 28;
  const lines = builds.filter(b => highlight.includes(b.build));
  const vals = lines.flatMap(b => seasons.map(s => b.bySeason?.[s]?.title).filter((v: any) => v != null)) as number[];
  const max = Math.max(16, Math.ceil(Math.max(...vals, baseline) / 2) * 2);
  const x = (i: number) => L + (seasons.length > 1 ? (i * (W - L - R)) / (seasons.length - 1) : (W - L - R) / 2);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="16-year simulated title rate" data-testid="sim-trend-chart">
      {Array.from({ length: max / 4 + 1 }, (_, i) => i * 4).map(v => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="rgba(19,35,58,0.08)" />
          <text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize="9.5" fill="#475569">{v}%</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={y(baseline)} y2={y(baseline)} stroke="#64748b" strokeDasharray="4 4" />
      <text x={W - R} y={y(baseline) - 4} textAnchor="end" fontSize="9.5" fill="#475569">8.3% baseline</text>
      {seasons.map((s, i) =>
        i % 3 === 0 || i === seasons.length - 1 ? (
          <text key={s} x={x(i)} y={H - 8} textAnchor="middle" fontSize="9.5" fill="#475569">{s}</text>
        ) : null,
      )}
      {lines.map(b => {
        const pts = seasons.map((s, i) => [x(i), b.bySeason?.[s]?.title] as const).filter(p => p[1] != null);
        const c = BUILD_COLORS[b.build] ?? "#334155";
        return (
          <g key={b.build}>
            <polyline points={pts.map(p => `${p[0]},${y(p[1] as number)}`).join(" ")} fill="none" stroke={c} strokeWidth={2.2} />
            {pts.map(p => (
              <circle key={p[0]} cx={p[0]} cy={y(p[1] as number)} r={2.5} fill={c}>
                <title>{`${b.build}: ${p[1]}%`}</title>
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function StrategySimulatorPanel() {
  const [fmt, setFmt] = useState("ppr");
  const [slot, setSlot] = useState("all");
  const [era, setEra] = useState("all");
  const [sel, setSel] = useState<string | null>(null);

  const { data, isLoading } = useQuery<any>({
    queryKey: ["/api/draft-lab/simulator", fmt, slot, era],
    queryFn: () => apiRequest("GET", `/api/draft-lab/simulator?fmt=${fmt}&slot=${slot}&era=${era}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });

  const all: any[] = data?.builds ?? [];
  const builds = all.filter(b => b.build !== "All teams").sort((a, b) => (b.title ?? -1) - (a.title ?? -1));
  const seasons: number[] = data?.seasons ?? [];
  const highlight = Array.from(new Set(["Hero RB", "RB-RB", "WR-WR", "Zero RB", ...(sel ? [sel] : [])]));

  const pill = (active: boolean) =>
    `px-2.5 py-1 rounded-full text-xs font-bold border transition-colors ${
      active
        ? "bg-primary text-primary-foreground border-primary"
        : "bg-card text-foreground/80 border-border hover:bg-accent/40"
    }`;

  return (
    <div className="space-y-4" data-testid="strategy-simulator">
      <div className="bg-card border border-border rounded-xl p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-base font-extrabold text-foreground">16-Year Draft Strategy Simulator (2010–2025)</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Simulates {data?.draftsPerSeason ?? 250} 12-team snake drafts per season using historical ADP + actual nflverse weekly/season scoring, cross-checked with real Sleeper leagues.
            </p>
          </div>
          {data && (
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 border border-emerald-500/30">
              {(data.totalTeams ?? 0).toLocaleString()} simulated teams
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-14">Scoring</span>
          {([["ppr", "PPR"], ["half", "Half-PPR"], ["std", "Standard"]] as const).map(([v, l]) => (
            <button key={v} type="button" className={pill(fmt === v)} onClick={() => setFmt(v)} data-testid={`sim-fmt-${v}`}>
              {l}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-14">Slot</span>
          {([["all", "All slots"], ["1-4", "Picks 1–4"], ["5-8", "Picks 5–8"], ["9-12", "Picks 9–12"]] as const).map(([v, l]) => (
            <button key={v} type="button" className={pill(slot === v)} onClick={() => setSlot(v)} data-testid={`sim-slot-${v}`}>
              {l}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-muted-foreground w-14">Era</span>
          <select
            value={era}
            onChange={e => setEra(e.target.value)}
            aria-label="Simulator era"
            data-testid="sim-era-select"
            className="px-2.5 py-1 rounded-lg bg-background border border-border text-foreground font-semibold text-xs"
          >
            <option value="all">All 16 seasons (2010–2025)</option>
            <option value="2021-2025">Modern Sleeper era (2021–2025)</option>
            <option value="2010-2020">Earlier era (2010–2020)</option>
            {seasons.slice().reverse().map(s => (
              <option key={s} value={String(s)}>{s}</option>
            ))}
          </select>
        </div>
      </div>

      {isLoading ? (
        <div className="bg-card border border-border rounded-xl p-6 text-xs text-muted-foreground">Running simulator view…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5" data-testid="sim-build-cards">
            {builds.map(b => {
              const d = b.title != null ? b.title - (data?.baseline ?? 8.33) : null;
              const active = sel === b.build;
              return (
                <button
                  key={b.build}
                  type="button"
                  onClick={() => setSel(active ? null : b.build)}
                  className={`text-left bg-card border rounded-xl p-3 min-w-0 transition ${
                    active ? "border-primary ring-2 ring-primary/30" : "border-border hover:bg-accent/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-extrabold truncate" style={{ color: BUILD_COLORS[b.build] ?? "#334155" }}>
                      {b.build}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">{b.n.toLocaleString()}</span>
                  </div>
                  <p className="text-xl font-extrabold text-foreground leading-tight mt-1">{b.title ?? "—"}%</p>
                  <p className={`text-[11px] font-bold ${d == null ? "text-muted-foreground" : d >= 0.5 ? "text-emerald-700" : d <= -0.5 ? "text-red-700" : "text-foreground/70"}`}>
                    {d == null ? "—" : `${d >= 0 ? "+" : ""}${d.toFixed(1)} pts vs 8.3%`}
                  </p>
                  <div className="mt-1.5 text-[11px] font-mono text-foreground/75 space-y-0.5">
                    <p>Playoffs {b.playoff ?? "—"}% · Finish {b.finish ?? "—"}</p>
                    {b.realLeagueTitle != null && (
                      <p className="text-muted-foreground">Real Sleeper (21–25): {b.realLeagueTitle}%</p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="bg-card border border-border rounded-xl p-4 space-y-2">
            <div>
              <h4 className="text-sm font-bold text-foreground">Simulated Title Rate by Season (2010–2025)</h4>
              <p className="text-[11px] text-muted-foreground">
                Tap any build card above to add it to the chart. Dashed line = 8.3% random baseline.
              </p>
            </div>
            <SimTrendChart builds={builds} seasons={seasons} baseline={data?.baseline ?? 8.33} highlight={highlight} />
            <div className="flex flex-wrap gap-3 text-[11px] font-semibold">
              {highlight.map(h => (
                <span key={h} className="inline-flex items-center gap-1">
                  <span className="w-3 h-1.5 rounded" style={{ background: BUILD_COLORS[h] ?? "#334155" }} />
                  {h}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MyLeagueReportPanel() {
  const [platform, setPlatform] = useState<"sleeper" | "espn">("sleeper");
  const [inputId, setInputId] = useState("");
  const [season, setSeason] = useState(2025);
  const [queryParams, setQueryParams] = useState<{ platform: "sleeper" | "espn"; id: string; season: number } | null>(null);

  const { data, isFetching } = useQuery<any>({
    queryKey: ["/api/draft-lab/my-league", queryParams?.platform, queryParams?.id, queryParams?.season],
    queryFn: () =>
      apiRequest(
        "GET",
        `/api/draft-lab/my-league?platform=${queryParams!.platform}&id=${encodeURIComponent(queryParams!.id)}&season=${queryParams!.season}`,
      ).then(r => r.json()),
    enabled: !!queryParams?.id,
    staleTime: 60 * 60 * 1000,
  });

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inputId.trim()) return;
    setQueryParams({ platform, id: inputId.trim(), season });
  };

  const loadSample = () => {
    setPlatform("sleeper");
    setInputId(SAMPLE_SLEEPER_LEAGUE);
    setSeason(2025);
    setQueryParams({ platform: "sleeper", id: SAMPLE_SLEEPER_LEAGUE, season: 2025 });
  };

  const gradeBadge = (g: string) =>
    g.startsWith("A")
      ? "bg-emerald-500/15 text-emerald-700 border-emerald-500/40"
      : g.startsWith("B")
        ? "bg-sky-500/15 text-sky-700 border-sky-500/40"
        : g === "C"
          ? "bg-amber-500/15 text-amber-700 border-amber-500/40"
          : "bg-red-500/10 text-red-700 border-red-500/40";

  return (
    <div className="space-y-4" data-testid="my-league-report">
      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-base font-extrabold text-foreground">My League Draft Report (Sleeper &amp; ESPN)</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Grade every manager&apos;s draft build, compare against real Sleeper title rates, and inspect the color-coded draft board.
            </p>
          </div>
          <button
            type="button"
            onClick={loadSample}
            data-testid="btn-load-sample-league"
            className="px-3 py-1.5 rounded-lg text-xs font-bold border border-primary/40 bg-primary/10 text-primary hover:bg-primary/15"
          >
            Try Sample 2025 League
          </button>
        </div>

        <form onSubmit={submit} className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {(["sleeper", "espn"] as const).map(p => (
              <button
                key={p}
                type="button"
                onClick={() => setPlatform(p)}
                data-testid={`myleague-platform-${p}`}
                className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  platform === p
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-background text-foreground/80 border-border hover:bg-accent/40"
                }`}
              >
                {p === "sleeper" ? "Sleeper" : "ESPN"}
              </button>
            ))}
            <select
              value={season}
              onChange={e => setSeason(Number(e.target.value))}
              aria-label="League season"
              className="px-2.5 py-1 rounded-lg bg-background border border-border text-xs font-semibold text-foreground"
            >
              {[2026, 2025, 2024, 2023, 2022, 2021].map(y => (
                <option key={y} value={y}>{y} Season</option>
              ))}
            </select>
          </div>

          <div className="flex gap-2 flex-wrap sm:flex-nowrap">
            <input
              type="text"
              value={inputId}
              onChange={e => setInputId(e.target.value)}
              placeholder={
                platform === "sleeper"
                  ? "Paste Sleeper League ID or Username..."
                  : "Paste ESPN League ID (from leagueId= in URL)..."
              }
              data-testid="input-league-id"
              className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-background border border-border text-xs text-foreground"
            />
            <button
              type="submit"
              disabled={isFetching || !inputId.trim()}
              data-testid="btn-fetch-league"
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Search size={13} />
              {isFetching ? "Loading…" : "Grade Draft"}
            </button>
          </div>
          {platform === "espn" && (
            <p className="text-[11px] text-muted-foreground">
              Public ESPN leagues load directly. Clubhouse IQ never asks for ESPN passwords or login cookies.
            </p>
          )}
        </form>
      </div>

      {data?.privateLeague && (
        <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-4 space-y-1.5 text-xs text-amber-900" data-testid="espn-private-guide">
          <div className="flex items-center gap-1.5 font-extrabold text-amber-800">
            <AlertCircle size={15} /> {data.error}
          </div>
          <ul className="list-disc pl-5 space-y-1 text-foreground/85">
            {(data.instructions ?? []).map((line: string, i: number) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {data?.error && !data?.privateLeague && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 text-xs text-red-700 font-semibold">
          {data.error}
        </div>
      )}

      {data?.chooseLeague && (
        <div className="bg-card border border-border rounded-xl p-4 space-y-2">
          <p className="text-xs font-bold text-foreground">
            Found {data.leagues.length} {data.season} Sleeper leagues for {data.username}. Pick one:
          </p>
          <div className="grid sm:grid-cols-2 gap-2">
            {data.leagues.map((l: any) => (
              <button
                key={l.id}
                type="button"
                onClick={() => {
                  setInputId(l.id);
                  setQueryParams({ platform: "sleeper", id: l.id, season: data.season });
                }}
                className="text-left p-2.5 rounded-lg border border-border bg-background hover:bg-accent/40"
              >
                <p className="text-xs font-bold text-foreground">{l.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {l.teams} teams · {l.ppr >= 1 ? "PPR" : l.ppr >= 0.5 ? "Half-PPR" : "Standard"} · {l.status}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {data?.managers && (
        <div className="space-y-4" data-testid="league-report-results">
          {/* Header + Champion vs Worst */}
          <div className="bg-card border border-border rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-foreground">
                  {data.leagueName} ({data.season} · {data.scoring} · {data.teams} teams)
                </h4>
                <p className="text-[11px] text-muted-foreground">
                  Source: {data.platform === "espn" ? "ESPN Fantasy API" : "Sleeper Public API"} · Historical title rates from Clubhouse IQ&apos;s real-league database
                </p>
              </div>
            </div>

            {data.comparison && (
              <div className="grid sm:grid-cols-2 gap-3">
                {[
                  { title: "League Champion", mgr: data.comparison.champ, cls: "border-emerald-500/40 bg-emerald-500/5" },
                  { title: "Last Place", mgr: data.comparison.worst, cls: "border-red-500/35 bg-red-500/5" },
                ].map(({ title, mgr, cls }) => (
                  <div key={title} className={`rounded-xl border p-3 space-y-1.5 ${cls}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-foreground/70">{title}</span>
                      <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${gradeBadge(mgr.grade)}`}>
                        Grade {mgr.grade}
                      </span>
                    </div>
                    <p className="text-sm font-extrabold text-foreground">
                      {mgr.name} <span className="font-normal text-xs text-muted-foreground">(Pick {mgr.slot} · {mgr.w}-{mgr.l} · {mgr.pts} pts)</span>
                    </p>
                    <p className="text-xs font-semibold text-foreground/85">
                      Build: <span className="font-extrabold">{mgr.primaryBuild}</span>
                      {mgr.histTitleRate != null && (
                        <span className="text-muted-foreground font-normal"> · historical title rate {mgr.histTitleRate}%</span>
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {(mgr.earlyPicks ?? []).map((pk: any) => {
                        const st = POS_STYLE[pk.pos] ?? POS_STYLE.K;
                        return (
                          <span
                            key={pk.pickNo}
                            className="text-[10px] px-1.5 py-0.5 rounded font-semibold"
                            style={{ background: st.bg, color: st.fg }}
                          >
                            R{pk.round} {pk.pos} {String(pk.name).split(" ").slice(-1)[0]}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Manager Grades Table */}
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-3 border-b border-border">
              <h4 className="text-sm font-bold text-foreground">Manager Draft Grades</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-accent/40 text-foreground/75">
                  <tr>
                    <th className="text-left px-3 py-2">Slot</th>
                    <th className="text-left px-3 py-2">Manager</th>
                    <th className="text-left px-3 py-2">Build</th>
                    <th className="text-right px-3 py-2">Hist Title %</th>
                    <th className="text-right px-3 py-2">Record</th>
                    <th className="text-right px-3 py-2">Points</th>
                    <th className="text-center px-3 py-2">Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {data.managers.map((m: any) => (
                    <tr key={m.rid} className={m.champ ? "bg-amber-500/5" : ""}>
                      <td className="px-3 py-1.5 font-mono text-muted-foreground">#{m.slot}</td>
                      <td className="px-3 py-1.5 font-bold text-foreground whitespace-nowrap">
                        {m.name} {m.champ && <Trophy size={11} className="inline text-amber-600 ml-0.5" />}
                      </td>
                      <td className="px-3 py-1.5 font-semibold whitespace-nowrap">{m.builds?.length ? m.builds.join(", ") : "Balanced"}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{m.histTitleRate != null ? `${m.histTitleRate}%` : "—"}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{m.w}-{m.l}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{m.pts}</td>
                      <td className="px-3 py-1.5 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${gradeBadge(m.grade)}`}>{m.grade}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Color-Coded Draft Board */}
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-3 border-b border-border">
              <h4 className="text-sm font-bold text-foreground">Draft Board (Rounds 1–{data.rounds})</h4>
              <p className="text-[11px] text-muted-foreground">
                Gold border = Champion (Pick {data.champSlot}) · Red border = Last Place (Pick {data.worstSlot})
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="text-[10px] border-separate border-spacing-0.5 p-1.5">
                <thead>
                  <tr>
                    <th className="px-1 text-muted-foreground">Rd</th>
                    {data.managers.map((m: any) => (
                      <th
                        key={m.slot}
                        className={`px-1 py-1 rounded font-bold min-w-[4.6rem] ${
                          m.slot === data.champSlot
                            ? "bg-amber-100 text-amber-800"
                            : m.slot === data.worstSlot
                              ? "bg-red-100 text-red-800"
                              : "text-foreground/80"
                        }`}
                      >
                        <div className="truncate max-w-[5.2rem]">#{m.slot} {m.name}</div>
                        <div className="font-mono font-normal">{m.w}-{m.l} · {m.grade}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(data.grid ?? []).map((row: any[], rIdx: number) => (
                    <tr key={rIdx}>
                      <td className="px-1 font-bold text-muted-foreground text-center">{rIdx + 1}</td>
                      {row.map((c: any, cIdx: number) => {
                        const st = POS_STYLE[c?.pos] ?? POS_STYLE.K;
                        const slotNo = cIdx + 1;
                        const ring =
                          slotNo === data.champSlot
                            ? "0 0 0 2px #d97706 inset"
                            : slotNo === data.worstSlot
                              ? "0 0 0 2px #dc2626 inset"
                              : "none";
                        return (
                          <td
                            key={cIdx}
                            className="px-1 py-0.5 rounded whitespace-nowrap max-w-[5.5rem] truncate"
                            style={{ background: st.bg, color: st.fg, boxShadow: ring }}
                            title={c ? `${c.name} (${c.pos}) · pick ${c.pickNo}` : ""}
                          >
                            {c ? (
                              <>
                                <b>{c.pos}</b> {String(c.name).split(" ").slice(-1)[0]}
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function DraftLabTab() {
  const [sub, setSub] = useState<"simulator" | "myleague">("simulator");

  return (
    <div className="space-y-4 py-2" data-testid="endzone-draft-lab">
      <div className="inline-flex rounded-lg border border-border bg-card p-0.5">
        <button
          type="button"
          onClick={() => setSub("simulator")}
          data-testid="draftlab-sub-simulator"
          className={`px-3 py-1.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 ${
            sub === "simulator" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <FlaskConical size={13} /> Strategy Simulator (2010–2025)
        </button>
        <button
          type="button"
          onClick={() => setSub("myleague")}
          data-testid="draftlab-sub-myleague"
          className={`px-3 py-1.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 ${
            sub === "myleague" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Layers size={13} /> My League Draft Report
        </button>
      </div>

      {sub === "simulator" ? <StrategySimulatorPanel /> : <MyLeagueReportPanel />}
    </div>
  );
}
