/**
 * NflAdvancedTab — Player Intel view for NFL players.
 *
 * QB:     passing zone grid (his throws vs next opponent's defense), throw map, pressure & blitz
 *         splits, weekly EPA / CPOE trend, team play-style tendencies.
 * RB:     rushing lane chart (his runs vs what the next opponent allows), usage, weekly trend.
 * WR/TE:  usage (target share, air-yards share, WOPR, RACR, aDOT), weekly trend,
 *         ball skills (catchable / drops / contested), target zones vs next opponent.
 *
 * Data: /api/intel/nfl-advanced/:espnId (server/nfl-advanced.ts) — nflverse play-by-play,
 * FTN Data via nflverse and weekly player stats. The server refreshes hourly so new games
 * flow in automatically.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import {
  INK, MUTED, NAVY, GOLD, GREEN, RED, LINE, isNum, sgn, pctS,
  ZoneGrid, ZONE_METRICS, LaneChart, LANE_METRICS, LineChart, MetricPills, CompareBar,
  type Zone, type ZoneMetric, type LaneMetric,
} from "@/components/nfl/NflVisuals";

const CARD: React.CSSProperties = { background: "#fff", border: `1px solid ${LINE}`, borderRadius: "1rem", boxShadow: "0 2px 12px rgba(19,35,58,0.06)", padding: "1.25rem" };

function Section({ title, subtitle, right, children, testId }: { title: string; subtitle?: string; right?: React.ReactNode; children: React.ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} style={{ ...CARD, minWidth: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: INK }}>{title}</h3>
          {subtitle && <p style={{ margin: "3px 0 0", fontSize: 12, color: MUTED, lineHeight: 1.45 }}>{subtitle}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}
function Chip({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" | "neutral" }) {
  const color = tone === "good" ? GREEN : tone === "bad" ? RED : INK;
  return (
    <div style={{ background: "#F8F6F1", border: `1px solid ${LINE}`, borderRadius: 12, padding: "10px 12px", minWidth: 0 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 800, color, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: MUTED, marginTop: 1 }}>{sub}</div>}
    </div>
  );
}
const ChipGrid = ({ children, min = 130 }: { children: React.ReactNode; min?: number }) => (
  <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 8 }}>{children}</div>
);
const Empty = ({ text }: { text: string }) => <p style={{ margin: 0, fontSize: 13, color: MUTED }}>{text}</p>;
const tone = (v: number | null | undefined, lg: number | null | undefined, higherIsGood = true, eps = 0.01): "good" | "bad" | "neutral" =>
  !isNum(v) || !isNum(lg) || Math.abs(v - lg) < eps ? "neutral" : (v > lg) === higherIsGood ? "good" : "bad";

/** Build zone cells client-side from a receiver's target list ([ay, w, result, week, opp, yds, passer]). */
function zonesFromThrows(throws: any[]): Zone[] {
  const D = ["Behind LOS", "0–9 yds", "10–19 yds", "20+ yds"], Wd = ["Left", "Middle", "Right"];
  const z = Array.from({ length: 12 }, (_, i) => ({ depth: D[Math.floor(i / 3)], width: Wd[i % 3], att: 0, cmp: 0, yds: 0, td: 0, int: 0 }));
  for (const t of throws) {
    const ay = t[0], w = t[1], r = t[2], yds = t[5];
    const d = ay < 0 ? 0 : ay < 10 ? 1 : ay < 20 ? 2 : 3;
    const c = z[d * 3 + w]; if (!c) continue;
    c.att++; if (r === "C" || r === "TD") { c.cmp++; c.yds += yds; } if (r === "TD") c.td++; if (r === "INT") c.int++;
  }
  return z.map(c => ({ depth: c.depth, width: c.width, att: c.att, cmp: c.cmp, td: c.td, int: c.int,
    cmpPct: c.att ? Math.round((c.cmp / c.att) * 1000) / 10 : null, ypa: c.att ? Math.round((c.yds / c.att) * 10) / 10 : null, epa: null }));
}

// ─── Sections ───────────────────────────────────────────────────────────────
function PassingZones({ data, mode }: { data: any; mode: "qb" | "rec" }) {
  const opp = data.opponent;
  const [view, setView] = useState<"self" | "opp">("self");
  const [metric, setMetric] = useState<ZoneMetric>(mode === "qb" ? "epa" : "share");
  const self: Zone[] | null = mode === "qb" ? data.qb?.zones ?? null : data.receiving ? zonesFromThrows(data.receiving.throws) : null;
  const zones = view === "opp" && opp ? opp.zones : self;
  const metrics = view === "self" && mode === "rec" ? ZONE_METRICS.filter(m => m.key !== "epa") : ZONE_METRICS;
  const m = metrics.some(x => x.key === metric) ? metric : metrics[0].key;
  if (!zones) return null;
  return (
    <Section testId="nfl-zone-grid"
      title={mode === "qb" ? "Passing Zones" : "Target Zones"}
      subtitle={view === "opp"
        ? `What ${opp.team}'s defense has allowed by depth and direction (all opponents). Green cells are soft spots for an offense.`
        : mode === "qb" ? "Every pass attempt split by air yards and field side, compared with the league in the same zone." : "Where his targets come from by depth and field side, compared with the league."}
      right={opp ? <MetricPills ariaLabel="Zone view" value={view} onChange={setView} options={[{ key: "self", label: mode === "qb" ? "His throws" : "His targets" }, { key: "opp", label: `${opp.team} defense` }]} /> : undefined}>
      <div style={{ marginBottom: 10 }}><MetricPills ariaLabel="Zone metric" value={m} onChange={setMetric} options={metrics} /></div>
      <ZoneGrid zones={zones} league={data.league.zones} metric={m} minAtt={view === "opp" ? 8 : mode === "qb" ? 5 : 3} />
    </Section>
  );
}

// ─── Throw map ─────────────────────────────────────────────────────────────
// Each throw/target from play-by-play: [airYards, lane (0 L, 1 M, 2 R), result C|I|TD|INT, week, opp, yds, who].
// The field is drawn from behind the offense: line of scrimmage at the bottom, downfield up.
const RES_LABEL: Record<string, string> = { C: "Complete", I: "Incomplete", TD: "Touchdown", INT: "Interception" };
const RES_COLOR: Record<string, string> = { C: "#1d4ed8", I: "#94a3b8", TD: "#15803d", INT: "#b91c1c" };
function ThrowMap({ data, mode }: { data: any; mode: "qb" | "rec" }) {
  const raw: any[] = (mode === "qb" ? data.qb?.throws : data.receiving?.throws) ?? [];
  const [res, setRes] = useState<"all" | "C" | "I" | "big">("all");
  const [win, setWin] = useState<"season" | "last4">("season");
  const [who, setWho] = useState("all");
  const [sel, setSel] = useState<number | null>(null);
  const weeks = useMemo(() => Array.from(new Set<number>(raw.map(t => t[3]))).sort((a, b) => a - b), [raw]);
  const last4 = new Set(weeks.slice(-4));
  const people = useMemo(() => {
    const m = new Map<string, number>(); for (const t of raw) if (t[6]) m.set(t[6], (m.get(t[6]) ?? 0) + 1);
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  }, [raw]);
  const rows = raw.map((t, i) => ({ t, i })).filter(({ t }) =>
    (win === "season" || last4.has(t[3])) && (who === "all" || t[6] === who) &&
    (res === "all" || (res === "C" ? t[2] === "C" || t[2] === "TD" : res === "I" ? t[2] === "I" || t[2] === "INT" : t[2] === "TD" || t[2] === "INT")));
  if (raw.length < 5) return null;
  const base = raw.map((t, i) => ({ t, i })).filter(({ t }) => (win === "season" || last4.has(t[3])) && (who === "all" || t[6] === who)).map(x => x.t);
  const n = base.length, cmp = base.filter(t => t[2] === "C" || t[2] === "TD").length;
  const td = base.filter(t => t[2] === "TD").length, ints = base.filter(t => t[2] === "INT").length;
  const adot = n ? base.reduce((s, t) => s + t[0], 0) / n : null;
  const deep = base.filter(t => t[0] >= 20), deepC = deep.filter(t => t[2] === "C" || t[2] === "TD").length;
  const lanes = [0, 1, 2].map(w => { const l = base.filter(t => t[1] === w); const c = l.filter(t => t[2] === "C" || t[2] === "TD").length; return { n: l.length, share: n ? (l.length / n) * 100 : 0, cmpPct: l.length ? (c / l.length) * 100 : null, yds: l.reduce((s, t) => s + (t[5] ?? 0), 0) }; });
  // geometry
  const W = 300, PX = 6, TOP = 14, MAXY = 50, MINY = -10, H = TOP + (MAXY - MINY) * PX + 16;
  const yOf = (ay: number) => TOP + (MAXY - Math.max(MINY + 0.5, Math.min(MAXY, ay))) * PX;
  const LOS = yOf(0);
  const jit = (i: number, ay: number) => { const f = (i * 0.6180339 + ay * 0.137) % 1; return f; };
  const xOf = (w: number, i: number, ay: number) => w * 100 + 12 + jit(i, ay) * 76;
  const s = sel != null ? raw[sel] : null;
  const subject = mode === "qb" ? "pass attempt" : "target";
  return (
    <Section testId="nfl-throw-map" title={mode === "qb" ? "Throw Map" : "Target Map"}
      subtitle={`Every ${subject} placed by air yards (depth past the line of scrimmage) and field side, from behind the offense. Play-by-play only gives left / middle / right, so dots are spread within each lane.`}
      right={<MetricPills ariaLabel="Throw map window" value={win} onChange={(v: any) => { setWin(v); setSel(null); }} options={[{ key: "season", label: "Season" }, { key: "last4", label: "Last 4 games" }]} />}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <MetricPills ariaLabel="Throw result" value={res} onChange={(v: any) => { setRes(v); setSel(null); }} options={[{ key: "all", label: "All" }, { key: "C", label: "Completions" }, { key: "I", label: "Incomplete" }, { key: "big", label: "TD / INT" }]} />
        {people.length > 1 && (
          <select aria-label={mode === "qb" ? "Receiver" : "Passer"} value={who} onChange={e => { setWho(e.target.value); setSel(null); }}
            style={{ border: `1px solid rgba(19,35,58,0.18)`, borderRadius: 999, padding: "5px 10px", fontSize: 12, fontWeight: 700, color: INK, background: "#fff", maxWidth: 200 }}>
            <option value="all">{mode === "qb" ? "All receivers" : "All passers"}</option>
            {people.slice(0, 12).map(([p, c]) => <option key={p} value={p}>{p} ({c})</option>)}
          </select>
        )}
      </div>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 260px", maxWidth: 360, minWidth: 0 }}>
          <svg viewBox={`-26 0 ${W + 30} ${H}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label={`${mode === "qb" ? "Throw" : "Target"} map`}>
            <rect x={0} y={TOP} width={W} height={(MAXY - MINY) * PX} fill="rgba(21,128,61,0.08)" stroke="rgba(19,35,58,0.2)" />
            <rect x={0} y={LOS} width={W} height={(0 - MINY) * PX} fill="rgba(19,35,58,0.05)" />
            {[100, 200].map(x => <line key={x} x1={x} y1={TOP} x2={x} y2={TOP + (MAXY - MINY) * PX} stroke="rgba(19,35,58,0.14)" strokeDasharray="3 3" />)}
            {[-10, 0, 10, 20, 30, 40, 50].map(y => (
              <g key={y}>
                <line x1={0} y1={yOf(y)} x2={W} y2={yOf(y)} stroke={y === 0 ? NAVY : "rgba(19,35,58,0.14)"} strokeWidth={y === 0 ? 1.6 : 0.8} />
                <text x={-4} y={yOf(y) + 3} fontSize={8.5} fontWeight={700} fill={MUTED} textAnchor="end">{y === 0 ? "LOS" : y === 50 ? "50+" : y > 0 ? `+${y}` : y}</text>
              </g>
            ))}
            {rows.map(({ t, i }) => {
              const cx = xOf(t[1], i, t[0]), cy = yOf(t[0] + (((i * 0.7548777) % 1) - 0.5) * 0.9), on = sel === i;
              if (t[2] === "INT") return <g key={i} onClick={() => setSel(on ? null : i)} style={{ cursor: "pointer" }}><path d={`M ${cx - 4} ${cy - 4} L ${cx + 4} ${cy + 4} M ${cx + 4} ${cy - 4} L ${cx - 4} ${cy + 4}`} stroke={RES_COLOR.INT} strokeWidth={on ? 3.2 : 2.2} strokeLinecap="round" /><circle cx={cx} cy={cy} r={6} fill="transparent" /></g>;
              return <circle key={i} cx={cx} cy={cy} r={on ? 6 : t[2] === "TD" ? 4.6 : 3.6} onClick={() => setSel(on ? null : i)} style={{ cursor: "pointer" }}
                fill={t[2] === "I" ? "#fff" : RES_COLOR[t[2]]} fillOpacity={t[2] === "C" ? 0.75 : 1} stroke={on ? GOLD : t[2] === "I" ? RES_COLOR.I : "#fff"} strokeWidth={on ? 2.4 : t[2] === "I" ? 1.3 : 0.8} />;
            })}
            {["Left", "Middle", "Right"].map((l, w) => <text key={l} x={w * 100 + 50} y={H - 3} fontSize={9} fontWeight={800} fill={MUTED} textAnchor="middle">{l} · {Math.round(lanes[w].share)}%</text>)}
          </svg>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 11, color: MUTED, marginTop: 6 }}>
            {(["C", "I", "TD", "INT"] as const).map(k => (
              <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                {k === "INT" ? <span style={{ color: RES_COLOR.INT, fontWeight: 900 }}>×</span> : <span style={{ width: 9, height: 9, borderRadius: 999, background: k === "I" ? "#fff" : RES_COLOR[k], border: `1.5px solid ${RES_COLOR[k]}` }} />}
                {RES_LABEL[k]}
              </span>
            ))}
          </div>
        </div>
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
          {s ? (
            <div data-testid="throw-detail" style={{ background: "rgba(212,168,67,0.1)", border: `1px solid rgba(212,168,67,0.45)`, borderRadius: 12, padding: "10px 12px", marginBottom: 10, fontSize: 12.5, color: INK }}>
              <b>Week {s[3]} vs {s[4]}</b> · {s[0] >= 0 ? `${s[0]} air yards` : `${Math.abs(s[0])} yards behind the line`} to the {["left", "middle", "right"][s[1]]}
              <div style={{ marginTop: 3 }}><span style={{ color: RES_COLOR[s[2]] === RES_COLOR.I ? MUTED : RES_COLOR[s[2]], fontWeight: 800 }}>{RES_LABEL[s[2]]}</span>{s[5] ? ` · ${s[5]} yards` : ""}{s[6] ? ` · ${mode === "qb" ? "to" : "from"} ${s[6]}` : ""}</div>
              <button type="button" onClick={() => setSel(null)} style={{ marginTop: 6, border: "none", background: "none", padding: 0, color: MUTED, fontSize: 11, fontWeight: 700, cursor: "pointer", textDecoration: "underline" }}>Clear selection</button>
            </div>
          ) : <p style={{ margin: "0 0 10px", fontSize: 11.5, color: MUTED }}>Tap a dot for the play's week, opponent, yards and {mode === "qb" ? "receiver" : "passer"}.</p>}
          <ChipGrid min={110}>
            <Chip label={mode === "qb" ? "Attempts" : "Targets"} value={String(n)} sub={`${rows.length} shown`} />
            <Chip label="Comp %" value={n ? `${((cmp / n) * 100).toFixed(1)}%` : "—"} sub={`${cmp} of ${n}`} />
            <Chip label="aDOT" value={adot == null ? "—" : `${adot.toFixed(1)} yds`} sub="average depth of target" />
            <Chip label="Deep 20+" value={String(deep.length)} sub={deep.length ? `${Math.round((deep.length / n) * 100)}% of ${subject}s · ${Math.round((deepC / deep.length) * 100)}% caught` : undefined} />
            <Chip label="TD / INT" value={`${td} / ${ints}`} tone={td > ints ? "good" : ints > td ? "bad" : "neutral"} />
          </ChipGrid>
          <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
            {["Left", "Middle", "Right"].map((l, w) => (
              <div key={l} style={{ display: "grid", gridTemplateColumns: "3.6rem 1fr 6.4rem", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                <span style={{ fontWeight: 800, color: INK }}>{l}</span>
                <span style={{ height: 8, background: "rgba(19,35,58,0.08)", borderRadius: 999, overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${lanes[w].share}%`, background: NAVY, borderRadius: 999 }} /></span>
                <span style={{ color: MUTED, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{lanes[w].n} · {lanes[w].cmpPct == null ? "—" : `${Math.round(lanes[w].cmpPct)}%`} comp</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

function PressureCard({ data }: { data: any }) {
  const qb = data.qb, L = data.league.pressure, opp = data.opponent?.pressure;
  if (!qb || !data.charted) return null;
  return (
    <Section testId="nfl-pressure" title="Pressure & Blitz"
      subtitle="EPA per dropback when the defense sends extra rushers or gets pressure. Pressure is a proxy: sack, QB hit or QB forced out of the pocket (FTN charting).">
      <ChipGrid min={140}>
        <Chip label="vs Blitz" value={sgn(qb.blitz.epa)} sub={`${qb.blitz.dropbacks} db · lg ${sgn(L.blitz.epa)}`} tone={tone(qb.blitz.epa, L.blitz.epa, true, 0.03)} />
        <Chip label="No Blitz" value={sgn(qb.noBlitz.epa)} sub={`${qb.noBlitz.dropbacks} db · lg ${sgn(L.noBlitz.epa)}`} tone={tone(qb.noBlitz.epa, L.noBlitz.epa, true, 0.03)} />
        <Chip label="Pressured" value={sgn(qb.pressured.epa)} sub={`${qb.pressured.dropbacks} db · lg ${sgn(L.pressured.epa)}`} tone={tone(qb.pressured.epa, L.pressured.epa, true, 0.03)} />
        <Chip label="Clean Pocket" value={sgn(qb.clean.epa)} sub={`${qb.clean.dropbacks} db · lg ${sgn(L.clean.epa)}`} tone={tone(qb.clean.epa, L.clean.epa, true, 0.03)} />
        <Chip label="Sack % Pressured" value={pctS(qb.pressured.sackPct)} sub={`lg ${pctS(L.pressured.sackPct)}`} tone={tone(qb.pressured.sackPct, L.pressured.sackPct, false, 1)} />
      </ChipGrid>
      {opp && (
        <div style={{ marginTop: 14, display: "grid", gap: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: INK }}>Next opponent: {opp.team} pass rush</div>
          <CompareBar label="Blitz rate" value={opp.blitzPct} league={L.blitzPct} max={60} fmt={v => `${v.toFixed(1)}%`} higherIsGood={null} />
          <CompareBar label="Pressure rate (proxy)" value={opp.pressurePct} league={L.pressurePct} max={60} fmt={v => `${v.toFixed(1)}%`} higherIsGood={false} />
          <CompareBar label="Avg pass rushers" value={opp.avgRushers} league={L.avgRushers} max={6} fmt={v => v.toFixed(2)} higherIsGood={null} />
          <CompareBar label="EPA / dropback allowed" value={opp.epaAllowed} league={0} min={-0.3} max={0.3} fmt={v => sgn(v)} higherIsGood={true} refLabel="avg" />
          <p style={{ margin: 0, fontSize: 11.5, color: MUTED }}>
            {isNum(opp.blitzPct) && isNum(L.blitzPct) && isNum(qb.blitz.epa) && isNum(qb.noBlitz.epa)
              ? `${opp.team} blitzes ${opp.blitzPct > L.blitzPct ? "more" : "less"} than average (${pctS(opp.blitzPct)}). ${data.player.name} is ${qb.blitz.epa > qb.noBlitz.epa ? "better" : "worse"} against the blitz (${sgn(qb.blitz.epa)} vs ${sgn(qb.noBlitz.epa)} EPA/db).`
              : ""}
          </p>
        </div>
      )}
    </Section>
  );
}

function QbWeekly({ data }: { data: any }) {
  const [m, setM] = useState<"epa" | "cpoe">("epa");
  const wk: any[] = data.qb?.weekly ?? [];
  if (wk.length < 2) return null;
  return (
    <Section testId="nfl-qb-weekly" title="Weekly Efficiency" subtitle="EPA per dropback and completion % over expected (CPOE) game by game."
      right={<MetricPills ariaLabel="Weekly metric" value={m} onChange={setM} options={[{ key: "epa", label: "EPA / db" }, { key: "cpoe", label: "CPOE" }]} />}>
      <LineChart refY={0} refLabel={m === "epa" ? "Zero EPA (average play)" : "Expected completion rate"}
        yFmt={v => m === "epa" ? v.toFixed(2) : `${v.toFixed(0)}`}
        series={[{ label: m === "epa" ? "EPA / dropback" : "CPOE", color: NAVY, points: wk.map(w => ({ x: w.week, y: m === "epa" ? w.epa : w.cpoe, tip: `W${w.week} vs ${w.opp}: ${m === "epa" ? `${sgn(w.epa)} EPA/db` : `${sgn(w.cpoe, 1)} CPOE`} · ${w.cmp}/${w.att}, ${w.yds} yds, ${w.td} TD, ${w.int} INT` })) }]} />
    </Section>
  );
}

function RushLanes({ data }: { data: any }) {
  const [metric, setMetric] = useState<LaneMetric>("ypc");
  const r = data.rushing;
  if (!r || r.att < 5) return null;
  const opp = data.opponent;
  return (
    <Section testId="nfl-rush-lanes" title="Rushing Lanes"
      subtitle={`His designed runs by gap${opp ? `, next to what ${opp.team}'s defense allows in the same gap` : ""}. The red dashed line is the league average.`}>
      <div style={{ marginBottom: 10 }}><MetricPills ariaLabel="Lane metric" value={metric} onChange={setMetric} options={LANE_METRICS} /></div>
      <LaneChart lanes={r.lanes} compare={opp?.lanes ?? null} league={data.league.lanes} metric={metric} labels={[data.player.name, opp ? `${opp.team} defense allowed` : undefined]} />
    </Section>
  );
}

function UsageCard({ data }: { data: any }) {
  const u = data.usage;
  if (!u) return null;
  const isRb = data.player.role === "RB";
  return (
    <Section testId="nfl-usage" title="Usage & Air Yards"
      subtitle="Season averages from weekly nflverse stats. WOPR = 1.5 × target share + 0.7 × air-yards share; RACR = receiving yards per air yard.">
      <ChipGrid>
        {isRb && <Chip label="Carries" value={String(u.carries)} sub={`${u.rushYds} yds · ${u.rushTd} TD`} />}
        <Chip label="Target Share" value={pctS(u.targetShare)} sub={`${u.targets} targets`} tone={isRb ? (isNum(u.targetShare) && u.targetShare >= 12 ? "good" : "neutral") : isNum(u.targetShare) ? (u.targetShare >= 22 ? "good" : u.targetShare < 10 ? "bad" : "neutral") : "neutral"} />
        <Chip label="Air-Yards Share" value={pctS(u.airShare)} />
        <Chip label="WOPR" value={isNum(u.wopr) ? u.wopr.toFixed(2) : "—"} sub={isRb ? "receiving opportunity" : "0.60+ = WR1 usage"} tone={isRb ? "neutral" : isNum(u.wopr) ? (u.wopr >= 0.6 ? "good" : u.wopr < 0.3 ? "bad" : "neutral") : "neutral"} />
        <Chip label="RACR" value={isNum(u.racr) ? u.racr.toFixed(2) : "—"} sub={isNum(u.racr) ? "1.00 = yards match air yards" : "n/a — targets mostly behind the line"} />
        <Chip label="aDOT" value={isNum(u.adot) ? u.adot.toFixed(1) : "—"} sub="avg depth of target" />
        <Chip label="Receiving" value={`${u.rec}-${u.recYds}`} sub={`${u.recTd} TD · ${u.games} games`} />
      </ChipGrid>
      {u.weekly?.length >= 2 && (
        <div style={{ marginTop: 14 }}>
          {isRb ? (
            <LineChart yFmt={v => v.toFixed(0)} series={[
              { label: "Carries", color: NAVY, points: u.weekly.map((w: any) => ({ x: w.wk, y: w.carries, tip: `W${w.wk} vs ${w.opp}: ${w.carries} car, ${w.rushYds} yds` })) },
              { label: "Targets", color: GOLD, points: u.weekly.map((w: any) => ({ x: w.wk, y: w.tgt, tip: `W${w.wk} vs ${w.opp}: ${w.tgt} tgt, ${w.rec} rec, ${w.yds} yds` })) },
            ]} />
          ) : (
            <LineChart yFmt={v => `${v.toFixed(0)}%`} series={[
              { label: "Target share", color: NAVY, points: u.weekly.map((w: any) => ({ x: w.wk, y: isNum(w.ts) ? w.ts * 100 : null, tip: `W${w.wk} vs ${w.opp}: ${isNum(w.ts) ? (w.ts * 100).toFixed(0) : "—"}% tgt share · ${w.tgt} tgt, ${w.rec}-${w.yds}` })) },
              { label: "Air-yards share", color: GOLD, points: u.weekly.map((w: any) => ({ x: w.wk, y: isNum(w.ays) ? w.ays * 100 : null, tip: `W${w.wk} vs ${w.opp}: ${isNum(w.ays) ? (w.ays * 100).toFixed(0) : "—"}% air-yards share` })) },
            ]} />
          )}
        </div>
      )}
    </Section>
  );
}

function BallSkills({ data }: { data: any }) {
  const r = data.receiving;
  if (!r || !data.charted || r.charted < 10) return null;
  return (
    <Section testId="nfl-ball-skills" title="Ball Skills (FTN charting)" subtitle="Charted targets only. Drop rate is drops per catchable ball.">
      <ChipGrid>
        <Chip label="Catchable %" value={pctS(r.catchablePct)} sub={`${r.charted} charted targets`} />
        <Chip label="Drops" value={String(r.drops)} sub={`${pctS(r.dropPct)} of catchable`} tone={isNum(r.dropPct) ? (r.dropPct >= 8 ? "bad" : r.dropPct <= 3 ? "good" : "neutral") : "neutral"} />
        <Chip label="Contested %" value={pctS(r.contestedPct)} />
        <Chip label="Created Catches" value={String(r.created)} sub="catches on off-target balls" />
      </ChipGrid>
    </Section>
  );
}

function Tendencies({ data }: { data: any }) {
  const t = data.team?.tendencies, L = data.league.tendencies;
  if (!t || !data.charted) return null;
  const row = (label: string, k: string, max: number) => <CompareBar key={k} label={label} value={t[k]} league={L[k]} max={max} fmt={v => `${v.toFixed(1)}%`} higherIsGood={null} />;
  return (
    <Section testId="nfl-tendencies" title={`${data.player.team} Play-Style Tendencies`} subtitle="How often this offense uses each look, against the league average (black tick).">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
        {row("Play-action (of dropbacks)", "playActionPct", 40)}
        {row("Pre-snap motion", "motionPct", 80)}
        {row("RPO", "rpoPct", 20)}
        {row("Screen (of passes)", "screenPct", 20)}
        {row("Shotgun", "shotgunPct", 100)}
        {row("No-huddle", "noHuddlePct", 40)}
        <CompareBar label="Avg defenders in box" value={t.avgBox} league={L.avgBox} max={9} fmt={v => v.toFixed(2)} higherIsGood={null} />
        <CompareBar label="EPA/db with play-action" value={t.paEpa} league={t.nonPaEpa} min={-0.4} max={0.4} fmt={v => sgn(v)} higherIsGood={true} refLabel="w/o PA" />
      </div>
      <p style={{ margin: "8px 0 0", fontSize: 11.5, color: MUTED }}>The last bar compares this offense with play-action against its own dropbacks without play-action.</p>
    </Section>
  );
}

function TeamWeekly({ data }: { data: any }) {
  const wk: any[] = data.team?.weekly ?? [];
  if (wk.length < 2) return null;
  return (
    <Section testId="nfl-team-weekly" title={`${data.player.team} Offense vs Defense EPA`} subtitle="EPA per play each week. Higher offense line is better; lower defense line is better.">
      <LineChart refY={0} refLabel="Zero EPA" yFmt={v => v.toFixed(2)} series={[
        { label: "Offense EPA/play", color: NAVY, points: wk.map(w => ({ x: w.week, y: w.offEpa, tip: `W${w.week} vs ${w.opp}: offense ${sgn(w.offEpa)} · ${pctS(w.offSuccess, 0)} success` })) },
        { label: "Defense EPA/play allowed", color: GOLD, dashed: true, points: wk.map(w => ({ x: w.week, y: w.defEpa, tip: `W${w.week} vs ${w.opp}: defense ${sgn(w.defEpa)} allowed` })) },
      ]} />
    </Section>
  );
}

function DraftHistoryChip({ pos, name }: { pos?: string; name: string }) {
  const cleanPos = (pos ?? "").toUpperCase();
  const valid = ["QB", "RB", "WR", "TE"].includes(cleanPos);
  const { data } = useQuery<any>({
    queryKey: ["/api/draft-lab/player-history", cleanPos, name],
    queryFn: () => fetch(`/api/draft-lab/player-history?pos=${encodeURIComponent(cleanPos)}&name=${encodeURIComponent(name)}`).then(r => r.json()),
    enabled: valid,
    staleTime: 60 * 60 * 1000,
  });
  if (!valid || !data?.available) return null;
  const rdLabel = data.adpMatched ? `Round ${data.round} (ADP ${data.adp})` : `Round ${data.round} ${cleanPos}s`;
  return (
    <div
      data-testid="nfl-draft-history-chip"
      style={{
        ...CARD,
        padding: "0.75rem 1.05rem",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        flexWrap: "wrap",
        background: "#F8F6F1",
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: NAVY, textTransform: "uppercase", letterSpacing: 0.4 }}>
          Fantasy Draft History ({data.span} PPR · {rdLabel})
        </div>
        <div style={{ fontSize: 12, color: INK, marginTop: 2 }}>
          Historical {cleanPos}s in Round {data.round} finished Top-12{" "}
          <strong style={{ color: GREEN }}>{data.top12}%</strong> of the time
          {(cleanPos === "RB" || cleanPos === "WR") && (
            <> · Top-24 <strong>{data.top24}%</strong></>
          )}
          {" "}· Bust rate <strong style={{ color: RED }}>{data.bust}%</strong>
          {" "}· Avg VOR <strong>{data.avgVor != null ? (data.avgVor >= 0 ? `+${data.avgVor}` : data.avgVor) : "—"}</strong>
          <span style={{ color: MUTED }}> (n={data.n})</span>
        </div>
      </div>
    </div>
  );
}

// ─── Main ───────────────────────────────────────────────────────────────────
export default function NflAdvancedTab({ player }: { player: { espnId: string; name: string; team?: string; teamAbbr?: string; position?: string } }) {
  const url = `/api/intel/nfl-advanced/${encodeURIComponent(player.espnId)}?name=${encodeURIComponent(player.name)}&team=${encodeURIComponent(player.teamAbbr ?? "")}&pos=${encodeURIComponent(player.position ?? "")}`;
  const { data, isFetching, error, refetch } = useQuery<any>({
    queryKey: ["nfl-advanced", player.espnId],
    queryFn: () => fetch(url, { signal: AbortSignal.timeout(120000) }).then(r => { if (!r.ok) throw new Error("nfl-advanced"); return r.json(); }),
    staleTime: 1000 * 60 * 30,
    refetchInterval: 1000 * 60 * 60,
  });
  const updated = useMemo(() => data?.updatedAt ? new Date(data.updatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null, [data?.updatedAt]);
  const role: string = data?.player?.role ?? "";
  const next = data?.nextOpponent;

  return (
    <div data-testid="nfl-advanced-tab" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14, minWidth: 0 }}>
      <div style={{ ...CARD, padding: "0.9rem 1.1rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: INK }}>NFL Advanced · {player.name}</div>
          <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>
            {data?.found ? `${data.season} season through week ${data.lastWeek}${next ? ` · next: ${next.home ? "vs" : "at"} ${next.opp} (W${next.week}, ${next.gameday})` : ""}` : "nflverse play-by-play"}
            {updated ? ` · updated ${updated}` : ""}
          </div>
        </div>
        <button type="button" onClick={() => refetch()} aria-label="Refresh NFL advanced data" style={{ border: `1px solid rgba(19,35,58,0.18)`, background: "#fff", borderRadius: 999, width: 30, height: 30, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: MUTED }}>
          <RefreshCw size={14} style={{ animation: isFetching ? "spin 1s linear infinite" : undefined }} />
        </button>
      </div>

      <DraftHistoryChip pos={role || player.position} name={player.name} />

      {isFetching && !data && (
        <div style={{ ...CARD, textAlign: "center" }}>
          <RefreshCw size={20} style={{ color: GOLD, animation: "spin 1s linear infinite" }} />
          <p style={{ fontSize: 12.5, color: MUTED, margin: "8px 0 0" }}>Loading NFL play-by-play (first load can take up to 20 seconds)…</p>
        </div>
      )}
      {error && !data && <div style={CARD}><Empty text="NFL advanced data could not be loaded right now. Try refreshing in a moment." /></div>}
      {data && !data.found && <div style={CARD}><Empty text={data.message ?? data.error ?? "No play-by-play record for this player this season."} /></div>}

      {data?.found && role === "QB" && <>
        <PassingZones data={data} mode="qb" />
        <ThrowMap data={data} mode="qb" />
        <PressureCard data={data} />
        <QbWeekly data={data} />
        <Tendencies data={data} />
        <TeamWeekly data={data} />
      </>}
      {data?.found && role === "RB" && <>
        <RushLanes data={data} />
        <UsageCard data={data} />
        <ThrowMap data={data} mode="rec" />
        <Tendencies data={data} />
        <TeamWeekly data={data} />
      </>}
      {data?.found && (role === "WR" || role === "TE") && <>
        <UsageCard data={data} />
        <PassingZones data={data} mode="rec" />
        <ThrowMap data={data} mode="rec" />
        <BallSkills data={data} />
        <Tendencies data={data} />
      </>}
      {data?.found && !data.qb && !data.rushing && !data.usage && <div style={CARD}><Empty text="This player has no offensive snaps recorded in nflverse play-by-play yet this season." /></div>}

      {data?.found && (
        <p style={{ margin: 0, fontSize: 11, color: MUTED }}>
          Source: {data.source}. Play-by-play, EPA and win probability from nflverse; charting (blitz, pass rushers, play-action, motion, drops) is FTN Data via nflverse (CC-BY-SA 4.0). Refreshes hourly.
        </p>
      )}
    </div>
  );
}
