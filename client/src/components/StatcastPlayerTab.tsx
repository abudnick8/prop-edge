/**
 * StatcastPlayerTab — Baseball Savant–powered player view for Player Intel.
 *
 * Hitters: prop signals, percentile sliders, Luck Meter, hitting signature (EV × LA),
 * zone heat map, swing/take run value, results by pitch type + pitcher matchup tool,
 * bat tracking / swing path / timing, expected HR, speed, form (15d/30d), rolling
 * xwOBA and year-over-year.
 *
 * Pitchers: prop signals, Luck Meter, velocity distributions, pitch mix by count,
 * location texture heat map, zone heat map, running game, swing/take, rolling xwOBA
 * allowed and year-over-year.
 *
 * Data: /api/intel/statcast/{hitter|pitcher}/:mlbamId (server/savant-statcast.ts).
 * The server resolves the latest season with data automatically, so the tab keeps
 * updating as Savant publishes new games.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

// ─── Styling tokens (match PlayerIntel light theme) ─────────────────────────
const INK = "#131A24";
const MUTED = "#3D4B58";
const NAVY = "#13233A";
const GOLD = "#D4A843";
const GREEN = "#15803d";
const RED = "#b91c1c";
const LINE = "rgba(19,35,58,0.10)";

const CARD: React.CSSProperties = {
  background: "#fff",
  border: `1px solid ${LINE}`,
  borderRadius: "1rem",
  boxShadow: "0 2px 12px rgba(19,35,58,0.06)",
  padding: "1.25rem",
};

/** Savant-style percentile color: deep blue (poor) → grey (avg) → deep red (elite). */
function pctlColor(p: number): string {
  const t = Math.max(0, Math.min(100, p)) / 100;
  const lerp = (a: number, b: number, k: number) => Math.round(a + (b - a) * k);
  const [lo, mid, hi] = [[50, 95, 210], [180, 180, 180], [214, 40, 40]];
  const [a, b, k] = t < 0.5 ? [lo, mid, t / 0.5] : [mid, hi, (t - 0.5) / 0.5];
  return `rgb(${lerp(a[0], b[0], k)},${lerp(a[1], b[1], k)},${lerp(a[2], b[2], k)})`;
}
/** Text color that stays readable on a pctlColor background. */
function onPctl(p: number): string {
  return p > 30 && p < 70 ? INK : "#fff";
}

const PITCH_COLORS: Record<string, string> = {
  FF: "#d22d49", SI: "#fe9d00", FC: "#933f2c", SL: "#eee716", ST: "#ddb33a", SV: "#93afd4",
  CU: "#00d1ed", KC: "#6236cd", CS: "#0068ff", CH: "#1dbe3a", FS: "#3bacac", FO: "#55ccab",
  SC: "#60db33", KN: "#3c44cd", EP: "#888", FA: "#888",
};
const pitchColor = (t: string) => PITCH_COLORS[t] ?? "#94a3b8";

// ─── Formatting ─────────────────────────────────────────────────────────────
const isNum = (v: any): v is number => typeof v === "number" && Number.isFinite(v);
function fmtAvg(v: any): string {
  if (!isNum(v)) return "—";
  const s = v.toFixed(3);
  return v < 1 && v >= 0 ? s.replace(/^0/, "") : s;
}
function fmtBy(v: any, fmt?: string): string {
  if (!isNum(v)) return "—";
  switch (fmt) {
    case "avg": return fmtAvg(v);
    case "era": return v.toFixed(2);
    case "pct": return `${v}%`;
    case "mph": return `${v} mph`;
    case "fts": return `${v} ft/s`;
    case "deg": return `${v}°`;
    default: return String(v);
  }
}
function ord(v: number): string {
  const x = Math.round(v), m100 = x % 100, m10 = x % 10;
  return `${x}${m100 >= 11 && m100 <= 13 ? "th" : m10 === 1 ? "st" : m10 === 2 ? "nd" : m10 === 3 ? "rd" : "th"}`;
}
function signed(v: any, digits = 1): string {
  if (!isNum(v)) return "—";
  const s = v.toFixed(digits);
  return v > 0 ? `+${s}` : s;
}
function signedAvg(v: any): string {
  if (!isNum(v)) return "—";
  const s = Math.abs(v).toFixed(3).replace(/^0/, "");
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s;
}

// ─── Small building blocks ──────────────────────────────────────────────────
function Section({ title, subtitle, right, children }: { title: string; subtitle?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={{ ...CARD, minWidth: 0 }}>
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

function Pills<T extends string>({ value, options, onChange, ariaLabel }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; ariaLabel: string }) {
  return (
    <div role="group" aria-label={ariaLabel} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {options.map(o => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          aria-pressed={value === o.key}
          style={{
            padding: "5px 11px", borderRadius: 999, fontSize: 12, fontWeight: value === o.key ? 800 : 600, cursor: "pointer",
            border: `1px solid ${value === o.key ? NAVY : "rgba(19,35,58,0.18)"}`,
            background: value === o.key ? NAVY : "#fff", color: value === o.key ? "#F6F1E7" : MUTED,
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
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

function Empty({ text }: { text: string }) {
  return <p style={{ margin: 0, fontSize: 13, color: MUTED }}>{text}</p>;
}

function Legend({ items }: { items: { color: string; label: string; ring?: boolean }[] }) {
  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
      {items.map(i => (
        <span key={i.label} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: MUTED, fontWeight: 600 }}>
          <span style={{ width: 10, height: 10, borderRadius: 999, background: i.ring ? "transparent" : i.color, border: i.ring ? `2px solid ${i.color}` : "none" }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

const th: React.CSSProperties = { textAlign: "left", padding: "7px 8px", fontSize: 11, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 0.3, borderBottom: `1px solid ${LINE}`, whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "7px 8px", fontSize: 12.5, color: INK, borderBottom: `1px solid rgba(19,35,58,0.06)`, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };

// ─── Prop signals ───────────────────────────────────────────────────────────
interface Signal { key: string; label: string; score: number; grade: string; prop: string; reasons: string[]; inverse?: boolean }

function SignalCards({ signals, group }: { signals: Signal[]; group: "hitter" | "pitcher" }) {
  if (!signals?.length) return null;
  return (
    <Section
      title="Prop Signals"
      subtitle={group === "hitter"
        ? "0–100 scores built from Statcast quality of contact, discipline, speed and recent form. Higher K Risk means more likely to strike out."
        : "0–100 scores built from Statcast bat-missing, contact allowed and run-game data. Higher HR / run-game scores mean more risk for the pitcher."}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
        {signals.map(s => {
          const color = s.score >= 65 ? (s.inverse ? RED : GREEN) : s.score <= 35 ? (s.inverse ? GREEN : RED) : "#a16207";
          return (
            <div key={s.key} data-testid={`signal-${s.key}`} style={{ border: `1px solid ${LINE}`, borderRadius: 14, padding: 12, background: "#FCFBF8" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: INK }}>{s.label}</div>
                  <div style={{ fontSize: 11, color: MUTED, marginTop: 1 }}>{s.prop}</div>
                </div>
                <div style={{ fontSize: 22, fontWeight: 900, color, fontVariantNumeric: "tabular-nums" }}>{s.score}</div>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: "rgba(19,35,58,0.08)", marginTop: 8, overflow: "hidden" }}>
                <div style={{ width: `${Math.max(3, Math.min(100, s.score))}%`, height: "100%", background: color, borderRadius: 999 }} />
              </div>
              <div style={{ fontSize: 11.5, fontWeight: 800, color, marginTop: 6 }}>{s.grade}</div>
              <ul style={{ margin: "6px 0 0", paddingLeft: 16, fontSize: 11.5, color: MUTED, lineHeight: 1.5 }}>
                {s.reasons.slice(0, 4).map((r, i) => <li key={i}>{r}</li>)}
              </ul>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

// ─── Percentile sliders ─────────────────────────────────────────────────────
function PercentileSliders({ metrics }: { metrics: { label: string; value: number | null; percentile: number | null; fmt: string }[] }) {
  const rows = (metrics ?? []).filter(m => isNum(m.percentile));
  if (!rows.length) return null;
  return (
    <Section title="Savant Percentile Rankings" subtitle="Red = elite, gray = league average, blue = below average. Ranked against qualified MLB hitters.">
      <div style={{ display: "grid", gap: 9 }}>
        {rows.map(m => (
          <div key={m.label} style={{ display: "grid", gridTemplateColumns: "minmax(92px, 120px) 1fr 66px", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: INK }}>{m.label}</span>
            <div style={{ position: "relative", height: 8, borderRadius: 999, background: "rgba(19,35,58,0.08)" }}>
              <div style={{ position: "absolute", left: "50%", top: -2, bottom: -2, width: 1, background: "rgba(19,35,58,0.25)" }} />
              <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${Math.max(3, m.percentile!)}%`, borderRadius: 999, background: pctlColor(m.percentile!) }} />
              <div style={{
                position: "absolute", left: `calc(${Math.max(3, m.percentile!)}% - 11px)`, top: -7, width: 22, height: 22, borderRadius: 999,
                background: pctlColor(m.percentile!), border: "2px solid #fff", color: onPctl(m.percentile!), fontSize: 9.5, fontWeight: 800,
                display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
              }}>{m.percentile}</div>
            </div>
            <span style={{ fontSize: 12, color: MUTED, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{fmtBy(m.value, m.fmt)}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

// ─── Luck meter ─────────────────────────────────────────────────────────────
interface Luck { rows: { label: string; actual: number | null; expected: number | null; diff: number | null; fmt?: string }[]; gap: number | null; verdict: string; tone: "buy" | "sell" | "neutral" }

function LuckMeter({ luck, group }: { luck: Luck | null; group: "hitter" | "pitcher" }) {
  if (!luck) return null;
  const toneColor = luck.tone === "buy" ? GREEN : luck.tone === "sell" ? RED : "#a16207";
  const toneBg = luck.tone === "buy" ? "rgba(21,128,61,0.10)" : luck.tone === "sell" ? "rgba(185,28,28,0.10)" : "rgba(161,98,7,0.10)";
  return (
    <Section
      title="Luck Meter"
      subtitle={group === "hitter"
        ? "Actual results vs Statcast expected stats. Expected above actual means the hitter has been unlucky and is due to rise."
        : "Actual results allowed vs expected. An ERA well below xERA points to regression risk."}
      right={<span style={{ fontSize: 12, fontWeight: 800, color: toneColor, background: toneBg, padding: "4px 10px", borderRadius: 999 }}>{luck.verdict}</span>}
    >
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
        {luck.rows.map(r => {
          const fmt = r.fmt ?? "avg";
          const max = fmt === "era" ? Math.max(6, (r.actual ?? 0), (r.expected ?? 0)) : Math.max(0.6, (r.actual ?? 0), (r.expected ?? 0));
          const pa = isNum(r.actual) ? (r.actual / max) * 100 : 0;
          const pe = isNum(r.expected) ? (r.expected / max) * 100 : 0;
          const diffColor = !isNum(r.diff) || Math.abs(r.diff) < (fmt === "era" ? 0.25 : 0.01) ? MUTED
            : (group === "hitter" ? (r.diff > 0 ? GREEN : RED) : (r.diff > 0 ? GREEN : RED));
          return (
            <div key={r.label}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4, gap: 8 }}>
                <span style={{ fontWeight: 800, color: INK }}>{r.label}</span>
                <span style={{ color: MUTED, fontVariantNumeric: "tabular-nums" }}>
                  Actual <b style={{ color: INK }}>{fmtBy(r.actual, fmt)}</b> · Expected <b style={{ color: INK }}>{fmtBy(r.expected, fmt)}</b> ·{" "}
                  <b style={{ color: diffColor }}>{fmt === "era" ? signed(r.diff, 2) : signedAvg(r.diff)}</b>
                </span>
              </div>
              <div style={{ position: "relative", height: 14, borderRadius: 6, background: "rgba(19,35,58,0.06)" }}>
                <div style={{ position: "absolute", left: 0, top: 0, height: 6, width: `${pa}%`, background: NAVY, borderRadius: 4 }} />
                <div style={{ position: "absolute", left: 0, bottom: 0, height: 6, width: `${pe}%`, background: GOLD, borderRadius: 4 }} />
              </div>
            </div>
          );
        })}
      </div>
      <Legend items={[{ color: NAVY, label: "Actual" }, { color: GOLD, label: "Expected (Statcast)" }]} />
    </Section>
  );
}

// ─── Hitting signature (polar EV × LA) ──────────────────────────────────────
function HittingSignature({ sig }: { sig: { count: number; points: [number, number, string, number][] } | null }) {
  const [filter, setFilter] = useState<"all" | "hits" | "barrels">("all");
  if (!sig || !sig.points?.length) return null;
  const W = 250, H = 410, cx = 16, cy = 205, R = 190; // radius at 120 mph
  const LA_MIN = -75, LA_MAX = 90;
  const EV0 = 30; // radius 0 = 30 mph, so the 80–115 mph band gets most of the chart
  const rOf = (ev: number) => ((Math.max(EV0, Math.min(125, ev)) - EV0) / (120 - EV0)) * R;
  const pt = (ev: number, la: number): [number, number] => {
    const rad = (Math.max(LA_MIN, Math.min(LA_MAX, la)) * Math.PI) / 180;
    const r = rOf(ev);
    return [cx + r * Math.cos(rad), cy - r * Math.sin(rad)];
  };
  // Statcast barrel zone: 98 mph needs 26–30° LA; window widens ~1°/mph down to 8° and up to 50° by 116 mph.
  const barrelPoly: [number, number][] = [];
  for (let ev = 98; ev <= 120; ev += 1) barrelPoly.push(pt(ev, Math.max(8, 26 - (ev - 98))));
  for (let ev = 120; ev >= 98; ev -= 1) barrelPoly.push(pt(ev, Math.min(50, 30 + (ev - 98) * (20 / 18))));
  const shown = sig.points.filter(p => filter === "all" ? true : filter === "hits" ? p[2] !== "out" : p[3] === 1);
  const counts = { hr: sig.points.filter(p => p[2] === "hr").length, hit: sig.points.filter(p => p[2] === "hit").length, out: sig.points.filter(p => p[2] === "out").length, brl: sig.points.filter(p => p[3] === 1).length };
  const colorOf = (p: [number, number, string, number]) => p[2] === "hr" ? "#dc2626" : p[2] === "hit" ? "#f97316" : "rgba(19,35,58,0.35)";
  return (
    <Section
      title="Hitting Signature"
      subtitle="Every batted ball by exit velocity (distance from the corner) and launch angle (direction). The gold wedge is the Statcast barrel zone."
      right={<Pills ariaLabel="Batted ball filter" value={filter} onChange={setFilter} options={[{ key: "all", label: "All" }, { key: "hits", label: "Hits" }, { key: "barrels", label: "Barrels" }]} />}
    >
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ flex: "1 1 240px", maxWidth: 300, minWidth: 0 }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label="Hitting signature chart">
          {[60, 80, 100, 120].map(ev => (
            <g key={ev}>
              <path d={`M ${pt(ev, LA_MIN)[0]} ${pt(ev, LA_MIN)[1]} A ${rOf(ev)} ${rOf(ev)} 0 0 0 ${pt(ev, LA_MAX)[0]} ${pt(ev, LA_MAX)[1]}`} fill="none" stroke="rgba(19,35,58,0.10)" />
              <text x={pt(ev, -6)[0] - 2} y={pt(ev, -6)[1] + 4} fontSize={9} fontWeight={700} fill={MUTED} textAnchor="end" stroke="#fff" strokeWidth={3} paintOrder="stroke">{ev}</text>
            </g>
          ))}
          {[-45, 0, 10, 25, 50, 75].map(la => (
            <g key={la}>
              <line x1={cx} y1={cy} x2={pt(121, la)[0]} y2={pt(121, la)[1]} stroke="rgba(19,35,58,0.10)" strokeDasharray={la === 0 ? undefined : "3 3"} />
              <text x={pt(123, la)[0] + 2} y={pt(123, la)[1] + 3} fontSize={9} fill={MUTED}>{la}°</text>
            </g>
          ))}
          <polygon points={barrelPoly.map(p => p.join(",")).join(" ")} fill="rgba(212,168,67,0.28)" stroke={GOLD} strokeWidth={1} />
          {shown.map((p, i) => { const [x, y] = pt(p[0], p[1]); return <circle key={i} cx={x} cy={y} r={p[2] === "hr" ? 3.4 : 2.6} fill={colorOf(p)} stroke={p[3] === 1 ? "#7c5a0d" : "none"} strokeWidth={p[3] === 1 ? 0.8 : 0} />; })}
          <text x={cx} y={H - 4} fontSize={9.5} fill={MUTED}>Rings = exit velo (mph) · spokes = launch angle</text>
        </svg>
        </div>
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
        <ChipGrid min={110}>
          <Chip label="Batted balls" value={String(sig.count)} />
          <Chip label="Barrels" value={String(counts.brl)} sub={sig.count ? `${((counts.brl / sig.count) * 100).toFixed(1)}% of BBE` : undefined} />
          <Chip label="Home runs" value={String(counts.hr)} />
          <Chip label="Other hits" value={String(counts.hit)} />
        </ChipGrid>
        </div>
      </div>
      <Legend items={[{ color: "#dc2626", label: "Home run" }, { color: "#f97316", label: "Hit" }, { color: "rgba(19,35,58,0.35)", label: "Out" }, { color: GOLD, label: "Barrel zone" }]} />
    </Section>
  );
}

// ─── Zone heat map (Savant 13-zone layout) ──────────────────────────────────
interface Zone { zone: number; pitches: number; pitchPct: number | null; swingPct: number | null; whiffPct: number | null; xwobacon: number | null; runValue: number | null }
type ZoneMetric = "pitchPct" | "swingPct" | "whiffPct" | "xwobacon" | "runValue";

function ZoneHeatMap({ zones, group }: { zones: Zone[]; group: "hitter" | "pitcher" }) {
  const [metric, setMetric] = useState<ZoneMetric>("swingPct");
  if (!zones?.length) return null;
  const byZone = new Map(zones.map(z => [z.zone, z]));
  const vals = zones.map(z => z[metric]).filter(isNum) as number[];
  const lo = Math.min(...vals), hi = Math.max(...vals);
  // Which direction is "good for the hitter"? Run value is stored from the hitter's side for
  // hitters and the pitcher's side for pitchers, so red always = good for the player viewed.
  const higherIsRed = metric === "whiffPct" ? group === "pitcher" : metric === "xwobacon" ? group === "hitter" : true;
  const colorFor = (v: number | null) => {
    if (!isNum(v) || hi === lo) return "#e5e7eb";
    const t = (v - lo) / (hi - lo);
    return pctlColor((higherIsRed ? t : 1 - t) * 100);
  };
  const label = (v: number | null) => !isNum(v) ? "—" : metric === "xwobacon" ? fmtAvg(v) : metric === "runValue" ? signed(v) : `${v}%`;
  const S = 56, O = 30, W = S * 3 + O * 2;
  const outer: Record<number, { x: number; y: number; w: number; h: number; tx: number; ty: number; a: "start" | "end" }> = {
    11: { x: 0, y: 0, w: W / 2, h: W / 2, tx: 4, ty: O / 2 + 4, a: "start" },
    12: { x: W / 2, y: 0, w: W / 2, h: W / 2, tx: W - 4, ty: O / 2 + 4, a: "end" },
    13: { x: 0, y: W / 2, w: W / 2, h: W / 2, tx: 4, ty: W - O / 2 + 4, a: "start" },
    14: { x: W / 2, y: W / 2, w: W / 2, h: W / 2, tx: W - 4, ty: W - O / 2 + 4, a: "end" },
  };
  const textOn = (v: number | null) => {
    if (!isNum(v) || hi === lo) return INK;
    const t = (v - lo) / (hi - lo); const p = (higherIsRed ? t : 1 - t) * 100;
    return onPctl(p);
  };
  return (
    <Section
      title={group === "hitter" ? "Swing & Miss Zones" : "Zone Profile"}
      subtitle={`Strike zone split into Savant's 9 heart zones plus 4 chase quadrants (catcher's view). Red = better for the ${group}.`}
      right={<Pills ariaLabel="Zone metric" value={metric} onChange={setMetric} options={[
        { key: "swingPct", label: "Swing %" }, { key: "whiffPct", label: "Whiff %" }, { key: "xwobacon", label: "xwOBAcon" },
        { key: "runValue", label: "Run Value" }, { key: "pitchPct", label: "Pitch %" },
      ]} />}
    >
      <div style={{ display: "flex", justifyContent: "center" }}>
        <svg viewBox={`-2 -2 ${W + 4} ${W + 4}`} style={{ width: "100%", maxWidth: 300 }} role="img" aria-label="Zone heat map">
          {[11, 12, 13, 14].map(z => { const r = outer[z]; const v = byZone.get(z)?.[metric] ?? null; return (
            <g key={z}>
              <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={colorFor(v)} stroke="#fff" strokeWidth={2} />
              <text x={r.tx} y={r.ty} fontSize={10} fontWeight={800} textAnchor={r.a} fill={textOn(v)}>{label(v)}</text>
            </g>
          ); })}
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(z => {
            const c = (z - 1) % 3, r = Math.floor((z - 1) / 3);
            const v = byZone.get(z)?.[metric] ?? null;
            return (
              <g key={z}>
                <rect x={O + c * S} y={O + r * S} width={S} height={S} fill={colorFor(v)} stroke="#fff" strokeWidth={2} />
                <text x={O + c * S + S / 2} y={O + r * S + S / 2 + 4} fontSize={12} fontWeight={800} textAnchor="middle" fill={textOn(v)}>{label(v)}</text>
              </g>
            );
          })}
          <rect x={O} y={O} width={S * 3} height={S * 3} fill="none" stroke={NAVY} strokeWidth={2} />
        </svg>
      </div>
    </Section>
  );
}

// ─── Swing / take run value bars ────────────────────────────────────────────
function SwingTakeBars({ st, group }: { st: { heart: number | null; shadow: number | null; chase: number | null; waste: number | null; all: number | null } | null; group: "hitter" | "pitcher" }) {
  if (!st) return null;
  const rows = [
    { key: "heart", label: "Heart", desc: "middle of the zone", v: st.heart },
    { key: "shadow", label: "Shadow", desc: "edges of the zone", v: st.shadow },
    { key: "chase", label: "Chase", desc: "just off the plate", v: st.chase },
    { key: "waste", label: "Waste", desc: "well outside", v: st.waste },
  ];
  const max = Math.max(5, ...rows.map(r => Math.abs(r.v ?? 0)));
  return (
    <Section
      title="Swing / Take Run Value"
      subtitle={group === "hitter"
        ? "Runs created by swing decisions in each attack region. Positive = the hitter gained value."
        : "Runs saved by attacking each region. Positive = the pitcher gained value."}
      right={<span style={{ fontSize: 13, fontWeight: 900, color: (st.all ?? 0) >= 0 ? GREEN : RED }}>Total {signed(st.all)} runs</span>}
    >
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10 }}>
        {rows.map(r => {
          const v = r.v ?? 0; const w = (Math.abs(v) / max) * 50;
          return (
            <div key={r.key} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 150px) 1fr 52px", gap: 10, alignItems: "center" }}>
              <div><div style={{ fontSize: 12.5, fontWeight: 800, color: INK }}>{r.label}</div><div style={{ fontSize: 11, color: MUTED }}>{r.desc}</div></div>
              <div style={{ position: "relative", height: 16, background: "rgba(19,35,58,0.05)", borderRadius: 4 }}>
                <div style={{ position: "absolute", left: "50%", top: -3, bottom: -3, width: 1, background: "rgba(19,35,58,0.3)" }} />
                <div style={{ position: "absolute", top: 2, bottom: 2, borderRadius: 3, background: v >= 0 ? GREEN : RED, left: v >= 0 ? "50%" : `${50 - w}%`, width: `${w}%` }} />
              </div>
              <span style={{ fontSize: 12.5, fontWeight: 800, textAlign: "right", color: v >= 0 ? GREEN : RED }}>{signed(r.v)}</span>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

// ─── Rolling xwOBA line ─────────────────────────────────────────────────────
function RollingChart({ rolling, group, seasonX }: { rolling: { i: number; date: string; xwoba: number; woba: number }[]; group: "hitter" | "pitcher"; seasonX?: number | null }) {
  if (!rolling?.length || rolling.length < 3) return null;
  const W = 640, H = 200, P = { l: 38, r: 10, t: 12, b: 26 };
  const ys = rolling.flatMap(r => [r.xwoba, r.woba]).filter(isNum);
  const lo = Math.max(0, Math.min(...ys, seasonX ?? 1) - 0.02), hi = Math.max(...ys, seasonX ?? 0) + 0.02;
  const x = (k: number) => P.l + (k / (rolling.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const path = (key: "xwoba" | "woba") => rolling.map((r, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(r[key]).toFixed(1)}`).join(" ");
  const ticks = [lo, (lo + hi) / 2, hi];
  const dateTicks = [0, Math.floor(rolling.length / 2), rolling.length - 1];
  const league = 0.315;
  return (
    <Section
      title={group === "hitter" ? "Rolling xwOBA" : "Rolling xwOBA Allowed"}
      subtitle={`${group === "hitter" ? "50" : "75"}-PA rolling window across the season. The dashed line is roughly league average (.315).`}
    >
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="Rolling xwOBA chart">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="rgba(19,35,58,0.08)" />
            <text x={P.l - 6} y={y(t) + 3} fontSize={10} fill={MUTED} textAnchor="end">{fmtAvg(t)}</text>
          </g>
        ))}
        {league > lo && league < hi && <line x1={P.l} x2={W - P.r} y1={y(league)} y2={y(league)} stroke={MUTED} strokeDasharray="5 4" />}
        <path d={path("woba")} fill="none" stroke={GOLD} strokeWidth={2} />
        <path d={path("xwoba")} fill="none" stroke={NAVY} strokeWidth={2.4} />
        {dateTicks.map(k => (
          <text key={k} x={x(k)} y={H - 8} fontSize={10} fill={MUTED} textAnchor={k === 0 ? "start" : k === rolling.length - 1 ? "end" : "middle"}>{rolling[k]?.date?.slice(5)}</text>
        ))}
      </svg>
      <Legend items={[{ color: NAVY, label: "xwOBA" }, { color: GOLD, label: "wOBA" }, { color: MUTED, label: "League avg", ring: true }]} />
    </Section>
  );
}

// ─── Form (season / 30d / 15d) ──────────────────────────────────────────────
function FormTable({ form, group }: { form: any; group: "hitter" | "pitcher" }) {
  if (!form) return null;
  const cols: { key: string; label: string; fmt: string }[] = [
    { key: "pa", label: "PA", fmt: "num" }, { key: "xwoba", label: "xwOBA", fmt: "avg" }, { key: "woba", label: "wOBA", fmt: "avg" },
    { key: "avg", label: "AVG", fmt: "avg" }, { key: "hardHitPct", label: "Hard-Hit", fmt: "pct" }, { key: "barrelPct", label: "Barrel", fmt: "pct" },
    { key: "avgEV", label: "Avg EV", fmt: "num" }, { key: "whiffPct", label: "Whiff", fmt: "pct" }, { key: "kPct", label: "K%", fmt: "pct" },
  ];
  const rows = [{ k: "season", label: "Season" }, { k: "d30", label: "Last 30 days" }, { k: "d15", label: "Last 15 days" }];
  const trendColor = form.trend === "hot" ? (group === "hitter" ? RED : RED) : form.trend === "cold" ? "#1d4ed8" : MUTED;
  const trendLabel = form.trend === "hot" ? "Hot" : form.trend === "cold" ? "Cold" : "Steady";
  return (
    <Section
      title="Hot / Cold Form"
      subtitle={`Windows are counted back from the last game played (${form.lastGame ?? "—"}). ${group === "pitcher" ? "Numbers are what hitters did against him." : ""}`}
      right={<span style={{ fontSize: 12, fontWeight: 800, color: trendColor, border: `1px solid ${trendColor}`, padding: "3px 10px", borderRadius: 999 }}>{trendLabel}{isNum(form.delta15) ? ` · ${signedAvg(form.delta15)} xwOBA (15d)` : ""}</span>}
    >
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Window</th>{cols.map(c => <th key={c.key} style={{ ...th, textAlign: "right" }}>{c.label}</th>)}</tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.k}>
                <td style={{ ...td, fontWeight: 800 }}>{r.label}</td>
                {cols.map(c => <td key={c.key} style={{ ...td, textAlign: "right" }}>{fmtBy(form[r.k]?.[c.key], c.fmt)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ─── Year over year ─────────────────────────────────────────────────────────
function YearOverYear({ yoy, group }: { yoy: { seasons: number[]; metrics: { key: string; label: string; fmt: string; lowerIsBetter?: boolean; values: (number | null)[]; delta: number | null }[] } | null; group: "hitter" | "pitcher" }) {
  if (!yoy?.seasons?.length) return null;
  return (
    <Section title="Year over Year" subtitle={`Season-by-season Statcast trend. Change compares the two most recent seasons; green = improvement for the ${group}.`}>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Metric</th>{yoy.seasons.map(s => <th key={s} style={{ ...th, textAlign: "right" }}>{s}</th>)}<th style={{ ...th, textAlign: "right" }}>Change</th></tr></thead>
          <tbody>
            {yoy.metrics.map(m => {
              const good = isNum(m.delta) ? (m.lowerIsBetter ? m.delta < 0 : m.delta > 0) : null;
              const tiny = isNum(m.delta) && Math.abs(m.delta) < (m.fmt === "avg" ? 0.005 : m.fmt === "era" ? 0.1 : 0.3);
              return (
                <tr key={m.key}>
                  <td style={{ ...td, fontWeight: 800 }}>{m.label}</td>
                  {m.values.map((v, i) => <td key={i} style={{ ...td, textAlign: "right" }}>{fmtBy(v, m.fmt === "mph" ? "num" : m.fmt)}</td>)}
                  <td style={{ ...td, textAlign: "right", fontWeight: 800, color: tiny || good == null ? MUTED : good ? GREEN : RED }}>
                    {m.fmt === "avg" ? signedAvg(m.delta) : m.fmt === "era" ? signed(m.delta, 2) : signed(m.delta)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ─── Hitter: pitch-type results + matchup tool ──────────────────────────────
interface PitchTypeRow { type: string; name: string; pitches: number; usage: number; pa: number; rv: number; rv100: number; ba: number; slg: number; woba: number; xwoba: number; whiffPct: number; kPct: number; hardHitPct: number; putAway: number }

function PitchTypeTable({ rows }: { rows: PitchTypeRow[] }) {
  if (!rows?.length) return <Empty text="No pitch-type results yet this season." />;
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>
          {["Pitch", "Seen", "RV/100", "BA", "SLG", "xwOBA", "Whiff", "K%", "Hard-Hit"].map((h, i) => <th key={h} style={{ ...th, textAlign: i ? "right" : "left" }}>{h}</th>)}
        </tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.type}>
              <td style={td}><span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 800 }}><span style={{ width: 9, height: 9, borderRadius: 999, background: pitchColor(r.type) }} />{r.name}</span></td>
              <td style={{ ...td, textAlign: "right" }}>{r.usage}%</td>
              <td style={{ ...td, textAlign: "right", fontWeight: 800, color: (r.rv100 ?? 0) > 0.3 ? GREEN : (r.rv100 ?? 0) < -0.3 ? RED : INK }}>{signed(r.rv100)}</td>
              <td style={{ ...td, textAlign: "right" }}>{fmtAvg(r.ba)}</td>
              <td style={{ ...td, textAlign: "right" }}>{fmtAvg(r.slg)}</td>
              <td style={{ ...td, textAlign: "right" }}>{fmtAvg(r.xwoba)}</td>
              <td style={{ ...td, textAlign: "right" }}>{fmtBy(r.whiffPct, "pct")}</td>
              <td style={{ ...td, textAlign: "right" }}>{fmtBy(r.kPct, "pct")}</td>
              <td style={{ ...td, textAlign: "right" }}>{fmtBy(r.hardHitPct, "pct")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MatchupTool({ batterId, nextOpponent }: { batterId: string; nextOpponent: { id: string; name: string; team?: string; gameDate?: string } | null }) {
  const { data: list } = useQuery<{ season: number; pitchers: { id: string; name: string; team: string; pitches: number }[] }>({
    queryKey: ["statcast-pitchers"],
    queryFn: () => fetch("/api/intel/statcast/pitchers").then(r => r.json()),
    staleTime: 1000 * 60 * 60 * 6,
  });
  const [text, setText] = useState("");
  const [pitcherId, setPitcherId] = useState<string | null>(null);
  useEffect(() => {
    if (nextOpponent?.id && !pitcherId) { setPitcherId(String(nextOpponent.id)); setText(nextOpponent.name); }
  }, [nextOpponent?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (p: { name: string }) => p.name;
  const onText = (v: string) => {
    setText(v);
    const hit = list?.pitchers.find(p => label(p) === v || p.name.toLowerCase() === v.trim().toLowerCase());
    if (hit) setPitcherId(String(hit.id));
  };
  const { data: m, isFetching, error } = useQuery<any>({
    queryKey: ["statcast-matchup", batterId, pitcherId],
    queryFn: () => fetch(`/api/intel/statcast/matchup/${batterId}/${pitcherId}`, { signal: AbortSignal.timeout(90000) }).then(r => { if (!r.ok) throw new Error("matchup"); return r.json(); }),
    enabled: !!pitcherId,
    staleTime: 1000 * 60 * 30,
  });
  const verdictColor = m?.score > 0.4 ? GREEN : m?.score < -0.4 ? RED : "#a16207";
  return (
    <div style={{ marginTop: 16, borderTop: `1px solid ${LINE}`, paddingTop: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: INK }}>Pitcher Matchup Tool</div>
          <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>
            Weighs the pitcher's arsenal usage against this hitter's run value on each pitch type.
            {nextOpponent ? ` Preloaded with the next probable starter${nextOpponent.gameDate ? ` (${nextOpponent.gameDate})` : ""}.` : ""}
          </div>
        </div>
        <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11, fontWeight: 700, color: MUTED, minWidth: 220, flex: "0 1 280px" }}>
          Opposing pitcher
          <input
            list="statcast-pitcher-list"
            value={text}
            onChange={e => onText(e.target.value)}
            placeholder={list ? `Search ${list.pitchers.length} pitchers…` : "Loading pitchers…"}
            aria-label="Opposing pitcher"
            style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid rgba(19,35,58,0.2)", fontSize: 13, color: INK, background: "#fff" }}
          />
          <datalist id="statcast-pitcher-list">
            {list?.pitchers.slice(0, 900).map(p => <option key={p.id} value={label(p)} />)}
          </datalist>
        </label>
      </div>
      {!pitcherId && <p style={{ fontSize: 12, color: MUTED, margin: "10px 0 0" }}>Pick a pitcher to see how his pitch mix lines up with this hitter.</p>}
      {pitcherId && isFetching && !m && <p style={{ fontSize: 12, color: MUTED, margin: "10px 0 0" }}>Loading matchup…</p>}
      {error && <p style={{ fontSize: 12, color: RED, margin: "10px 0 0" }}>Could not load this matchup.</p>}
      {m && m.found === false && <p style={{ fontSize: 12, color: MUTED, margin: "10px 0 0" }}>No Statcast pitch mix for that pitcher yet.</p>}
      {m?.found && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 900, color: verdictColor }}>{m.verdict}</span>
            <span style={{ fontSize: 12, color: MUTED }}>Edge score {signed(m.score, 2)} (+ favors {m.batter}, − favors {m.pitcher})</span>
          </div>
          {/* usage bar */}
          <div style={{ display: "flex", height: 14, borderRadius: 6, overflow: "hidden", marginBottom: 10 }} aria-label="Pitcher usage">
            {m.rows.map((r: any) => <div key={r.type} title={`${r.name} ${r.usage}%`} style={{ width: `${r.usage}%`, background: pitchColor(r.type) }} />)}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>
                {["Pitch", "Usage", "Pitcher RV/100", "Pitcher xwOBA", "Hitter RV/100", "Hitter xwOBA", "Hitter Whiff", "Edge"].map((h, i) => <th key={h} style={{ ...th, textAlign: i ? "right" : "left" }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {m.rows.map((r: any) => (
                  <tr key={r.type}>
                    <td style={td}><span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 800 }}><span style={{ width: 9, height: 9, borderRadius: 999, background: pitchColor(r.type) }} />{r.name}</span></td>
                    <td style={{ ...td, textAlign: "right" }}>{r.usage}%</td>
                    <td style={{ ...td, textAlign: "right" }}>{signed(r.pitcherRv100)}</td>
                    <td style={{ ...td, textAlign: "right" }}>{fmtAvg(r.pitcherXwoba)}</td>
                    <td style={{ ...td, textAlign: "right" }}>{r.batterRv100 == null ? "—" : signed(r.batterRv100)}{r.batterPitches ? <span style={{ color: MUTED, fontSize: 10.5 }}> ({r.batterPitches})</span> : null}</td>
                    <td style={{ ...td, textAlign: "right" }}>{fmtAvg(r.batterXwoba)}</td>
                    <td style={{ ...td, textAlign: "right" }}>{fmtBy(r.batterWhiff, "pct")}</td>
                    <td style={{ ...td, textAlign: "right", fontWeight: 800, color: r.edge > 0.3 ? GREEN : r.edge < -0.3 ? RED : MUTED }}>{signed(r.edge)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Hitter: bat tracking, HR, speed ────────────────────────────────────────
function BatTracking({ bt, sp, timing }: { bt: any; sp: any; timing: any }) {
  if (!bt && !sp && !timing) return null;
  const segs = timing ? [
    { label: "Early", v: timing.earlyPct, c: "#60a5fa" }, { label: "On time", v: timing.onTimePct, c: GREEN }, { label: "Late", v: timing.latePct, c: "#f97316" },
  ].filter(s => isNum(s.v)) : [];
  const total = segs.reduce((a, s) => a + (s.v as number), 0) || 1;
  return (
    <Section title="Bat Tracking & Swing Path" subtitle="Hawk-Eye bat tracking: how fast, how long and on what plane the bat travels, plus how often contact is squared up.">
      <ChipGrid>
        {bt && <>
          <Chip label="Bat speed" value={fmtBy(bt.batSpeed, "mph")} />
          <Chip label="Fast-swing %" value={fmtBy(bt.fastSwingPct, "pct")} sub="75+ mph swings" />
          <Chip label="Swing length" value={isNum(bt.swingLength) ? `${bt.swingLength} ft` : "—"} />
          <Chip label="Squared-up %" value={fmtBy(bt.squaredUpPct, "pct")} />
          <Chip label="Blast %" value={fmtBy(bt.blastPct, "pct")} sub="fast + squared up" />
          <Chip label="Swords" value={fmtBy(bt.swords)} sub="defensive check swings" />
        </>}
        {sp && <>
          <Chip label="Attack angle" value={fmtBy(sp.attackAngle, "deg")} />
          <Chip label="Ideal AA %" value={fmtBy(sp.idealAttackAnglePct, "pct")} sub="5°–20° window" />
          <Chip label="Attack direction" value={isNum(sp.attackDirection) ? `${Math.abs(sp.attackDirection)}° ${sp.attackDirection >= 0 ? "oppo" : "pull"}` : "—"} />
          <Chip label="Swing tilt" value={fmtBy(sp.swingTilt, "deg")} />
        </>}
        {timing && <Chip label="Miss distance" value={isNum(timing.missDistance) ? `${timing.missDistance} in` : "—"} sub="avg on whiffs" />}
      </ChipGrid>
      {segs.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: INK, marginBottom: 5 }}>Swing timing on contact</div>
          <div style={{ display: "flex", height: 18, borderRadius: 6, overflow: "hidden" }}>
            {segs.map(s => <div key={s.label} style={{ width: `${((s.v as number) / total) * 100}%`, background: s.c, color: "#fff", fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{(s.v as number) >= 9 ? `${s.v}%` : ""}</div>)}
          </div>
          <Legend items={segs.map(s => ({ color: s.c, label: `${s.label} ${s.v}%` }))} />
        </div>
      )}
    </Section>
  );
}

function HomeRunQuality({ hr }: { hr: any }) {
  if (!hr) return null;
  const segs = [
    { label: "No-doubters", v: hr.noDoubters ?? 0, c: "#b91c1c", d: "gone in all 30 parks" },
    { label: "Mostly gone", v: Math.max(0, (hr.mostlyGone ?? 0) - (hr.noDoubters ?? 0)), c: "#f97316", d: "gone in 8–29 parks" },
    { label: "Doubters", v: hr.doubters ?? 0, c: "#facc15", d: "gone in 7 or fewer" },
  ];
  const total = segs.reduce((a, s) => a + s.v, 0);
  return (
    <Section title="Expected Home Runs" subtitle="Each homer re-played in all 30 parks. HR above xHR suggests some park or wall luck; below suggests more power is coming.">
      <ChipGrid>
        <Chip label="Home runs" value={fmtBy(hr.hr)} />
        <Chip label="Expected HR" value={fmtBy(hr.xhr)} />
        <Chip label="HR − xHR" value={signed(hr.diff)} tone={isNum(hr.diff) ? (hr.diff < -1 ? "good" : hr.diff > 1 ? "bad" : "neutral") : undefined} sub={isNum(hr.diff) ? (hr.diff < -1 ? "due for more" : hr.diff > 1 ? "running hot" : "in line") : undefined} />
        <Chip label="No-doubter %" value={fmtBy(hr.noDoubterPct, "pct")} />
        <Chip label="Avg HR trot" value={isNum(hr.avgTrot) ? `${hr.avgTrot}s` : "—"} />
      </ChipGrid>
      {total > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: "flex", height: 18, borderRadius: 6, overflow: "hidden" }}>
            {segs.filter(s => s.v > 0).map(s => <div key={s.label} style={{ width: `${(s.v / total) * 100}%`, background: s.c, color: s.c === "#facc15" ? INK : "#fff", fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{s.v}</div>)}
          </div>
          <Legend items={segs.map(s => ({ color: s.c, label: `${s.label} (${s.d})` }))} />
        </div>
      )}
    </Section>
  );
}

function SpeedCard({ speed }: { speed: any }) {
  if (!speed) return null;
  return (
    <Section title="Speed & Baserunning" subtitle="Sprint speed, home-to-first time and the run value of steals and extra bases taken.">
      <ChipGrid>
        <Chip label="Sprint speed" value={fmtBy(speed.sprintSpeed, "fts")} sub="MLB avg ≈ 27 ft/s" />
        <Chip label="Home to 1st" value={isNum(speed.hpTo1b) ? `${speed.hpTo1b}s` : "—"} />
        <Chip label="Bolts" value={fmtBy(speed.bolts)} sub="30+ ft/s runs" />
        <Chip label="SB / CS" value={`${speed.sb ?? "—"} / ${speed.cs ?? "—"}`} />
        <Chip label="Steal runs" value={signed(speed.stealRuns)} tone={isNum(speed.stealRuns) ? (speed.stealRuns > 0.5 ? "good" : speed.stealRuns < -0.5 ? "bad" : "neutral") : undefined} />
        <Chip label="Extra-base runs" value={signed(speed.extraBaseRuns)} />
        <Chip label="Total baserunning" value={signed(speed.baserunningRuns)} />
        <Chip label="Avg lead" value={isNum(speed.leadDistance) ? `${speed.leadDistance} ft` : "—"} />
      </ChipGrid>
    </Section>
  );
}

function ContactDiscipline({ bb, d }: { bb: any; d: any }) {
  if (!bb && !d) return null;
  return (
    <Section title="Contact & Plate Discipline" subtitle="Batted-ball shape and swing decisions for the season.">
      <ChipGrid min={120}>
        {d && <>
          <Chip label="Zone swing" value={fmtBy(d.zoneSwingPct, "pct")} />
          <Chip label="Chase" value={fmtBy(d.chasePct, "pct")} />
          <Chip label="Whiff" value={fmtBy(d.whiffPct, "pct")} />
          <Chip label="K% / BB%" value={`${d.kPct ?? "—"} / ${d.bbPct ?? "—"}`} />
          <Chip label="1st-pitch strike" value={fmtBy(d.firstStrikePct, "pct")} />
          <Chip label="Meatball swing" value={fmtBy(d.meatballSwingPct, "pct")} />
        </>}
        {bb && <>
          <Chip label="Launch angle" value={fmtBy(bb.launchAngle, "deg")} />
          <Chip label="Sweet spot" value={fmtBy(bb.sweetSpotPct, "pct")} sub="8°–32° LA" />
          <Chip label="GB / LD / FB" value={`${bb.gbPct ?? "—"} / ${bb.ldPct ?? "—"} / ${bb.fbPct ?? "—"}`} />
          <Chip label="Pull / Oppo" value={`${bb.pullPct ?? "—"} / ${bb.oppoPct ?? "—"}`} />
        </>}
      </ChipGrid>
    </Section>
  );
}

// ─── Pitcher visuals ────────────────────────────────────────────────────────
function VelocityDistributions({ velo }: { velo: any[] }) {
  if (!velo?.length) return null;
  const allMph = velo.flatMap(v => v.bins.map((b: any) => b.mph));
  const lo = Math.min(...allMph) - 1, hi = Math.max(...allMph) + 1;
  const W = 560, rowH = 46, P = { l: 120, r: 70 };
  const x = (mph: number) => P.l + ((mph - lo) / (hi - lo)) * (W - P.l - P.r);
  const H = velo.length * rowH + 22;
  return (
    <Section title="Velocity Distributions" subtitle="How spread out each pitch's velocity is. Tight peaks = consistent; wide humps = he adds and subtracts.">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="Velocity distributions">
        {velo.map((v, k) => {
          const max = Math.max(...v.bins.map((b: any) => b.count));
          const base = k * rowH + rowH - 8;
          const bw = Math.max(2, (W - P.l - P.r) / (hi - lo) - 1);
          return (
            <g key={v.type}>
              <text x={0} y={base - 18} fontSize={12} fontWeight={800} fill={INK}>{v.name}</text>
              <text x={0} y={base - 4} fontSize={10.5} fill={MUTED}>{v.usage}% · {v.spin ? `${v.spin} rpm` : ""}</text>
              <line x1={P.l} x2={W - P.r} y1={base} y2={base} stroke="rgba(19,35,58,0.15)" />
              {v.bins.map((b: any) => <rect key={b.mph} x={x(b.mph) - bw / 2} y={base - (b.count / max) * (rowH - 14)} width={bw} height={(b.count / max) * (rowH - 14)} fill={pitchColor(v.type)} opacity={0.85} />)}
              <line x1={x(v.avg)} x2={x(v.avg)} y1={base - rowH + 12} y2={base} stroke={INK} strokeWidth={1.4} strokeDasharray="3 2" />
              <text x={W - P.r + 6} y={base - 12} fontSize={12} fontWeight={800} fill={INK}>{v.avg}</text>
              <text x={W - P.r + 6} y={base} fontSize={10} fill={MUTED}>{v.min}–{v.max}</text>
            </g>
          );
        })}
        {Array.from({ length: Math.floor((hi - lo) / 5) + 1 }, (_, i) => Math.ceil(lo / 5) * 5 + i * 5).filter(m => m <= hi).map(m => (
          <text key={m} x={x(m)} y={H - 4} fontSize={10} fill={MUTED} textAnchor="middle">{m}</text>
        ))}
      </svg>
    </Section>
  );
}

function CountMix({ mix }: { mix: any[] }) {
  if (!mix?.length) return null;
  const types: { type: string; name: string }[] = [];
  for (const c of mix) for (const m of c.mix) if (!types.find(t => t.type === m.type)) types.push({ type: m.type, name: m.name });
  return (
    <Section title="Pitch Mix by Count" subtitle="What he throws in each count situation (a simplified Savant Plinko). Useful for strikeout and two-strike props.">
      <div style={{ display: "grid", gap: 9 }}>
        {mix.map(c => (
          <div key={c.key} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 150px) 1fr", gap: 10, alignItems: "center" }}>
            <div><div style={{ fontSize: 12.5, fontWeight: 800, color: INK }}>{c.label}</div><div style={{ fontSize: 10.5, color: MUTED }}>{c.pitches} pitches</div></div>
            <div style={{ display: "flex", height: 22, borderRadius: 6, overflow: "hidden" }}>
              {c.mix.map((m: any) => (
                <div key={m.type} title={`${m.name} ${m.pct}%`} style={{ width: `${m.pct}%`, background: pitchColor(m.type), color: ["SL", "ST", "SI", "FS", "CU", "FO", "SC"].includes(m.type) ? INK : "#fff", fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                  {m.pct >= 10 ? `${Math.round(m.pct)}%` : ""}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <Legend items={types.map(t => ({ color: pitchColor(t.type), label: t.name }))} />
    </Section>
  );
}

function TextureHeatMap({ tex }: { tex: any }) {
  const keys = tex ? Object.keys(tex.byType) : [];
  const [type, setType] = useState<string>("ALL");
  if (!tex || !keys.length) return null;
  const cur = tex.byType[type] ?? tex.byType.ALL;
  const C = 18, W = tex.cols * C, H = tex.rows * C;
  const xPx = (ft: number) => ((ft - tex.x0) / tex.cell) * C;
  const zPx = (ft: number) => H - ((ft - tex.z0) / tex.cell) * C;
  const heat = (v: number) => {
    if (!v || !cur.max) return "rgba(19,35,58,0.03)";
    const t = Math.sqrt(v / cur.max);
    const r = Math.round(255 - t * 41), g = Math.round(245 - t * 205), b = Math.round(225 - t * 185);
    return `rgb(${r},${g},${b})`;
  };
  return (
    <Section
      title="Location Texture"
      subtitle="Where his pitches land from the catcher's view. Darker red = more pitches in that spot. Pick a pitch type to isolate it."
      right={<Pills ariaLabel="Pitch type" value={type} onChange={setType} options={keys.map(k => ({ key: k, label: k === "ALL" ? "All" : k }))} />}
    >
      <div style={{ display: "flex", justifyContent: "center" }}>
        <svg viewBox={`-4 -4 ${W + 8} ${H + 8}`} style={{ width: "100%", maxWidth: 300 }} role="img" aria-label="Location texture heat map">
          {cur.grid.map((row: number[], k: number) => row.map((v: number, c: number) => (
            <rect key={`${k}-${c}`} x={c * C} y={H - (k + 1) * C} width={C} height={C} fill={heat(v)} />
          )))}
          <rect x={xPx(-0.83)} y={zPx(tex.szTop)} width={xPx(0.83) - xPx(-0.83)} height={zPx(tex.szBot) - zPx(tex.szTop)} fill="none" stroke={NAVY} strokeWidth={2} />
          <path d={`M ${xPx(-0.71)} ${H - 2} L ${xPx(0.71)} ${H - 2}`} stroke={MUTED} strokeWidth={3} />
        </svg>
      </div>
      <p style={{ textAlign: "center", fontSize: 11.5, color: MUTED, margin: "6px 0 0" }}>{cur.n} pitches</p>
    </Section>
  );
}

function RunningGame({ rg }: { rg: any }) {
  if (!rg) return null;
  return (
    <Section title="Running Game" subtitle="How often runners test him and how he controls them. Useful for opponent stolen-base props.">
      <ChipGrid>
        <Chip label="SB allowed" value={fmtBy(rg.sb)} />
        <Chip label="Caught stealing" value={fmtBy(rg.cs)} />
        <Chip label="Pickoffs" value={fmtBy(rg.pickoffs)} />
        <Chip label="Runs prevented" value={signed(rg.runsPrevented)} tone={isNum(rg.runsPrevented) ? (rg.runsPrevented > 0.5 ? "good" : rg.runsPrevented < -0.5 ? "bad" : "neutral") : undefined} />
        <Chip label="Attempt rate" value={isNum(rg.attemptRateAllowedPctl) ? `${ord(rg.attemptRateAllowedPctl)} pct` : "—"} sub="higher = run on more" />
        <Chip label="Avg lead allowed" value={isNum(rg.leadAllowed) ? `${rg.leadAllowed} ft` : "—"} />
      </ChipGrid>
    </Section>
  );
}

// ─── Views ──────────────────────────────────────────────────────────────────
function HitterView({ d, batterId }: { d: any; batterId: string }) {
  const v = d.visuals ?? {};
  return (
    <>
      <SignalCards signals={d.signals} group="hitter" />
      <PercentileSliders metrics={d.percentiles} />
      <LuckMeter luck={d.luck} group="hitter" />
      <HittingSignature sig={v.signature} />
      <ZoneHeatMap zones={v.zones} group="hitter" />
      <SwingTakeBars st={d.swingTake} group="hitter" />
      <Section title="Results by Pitch Type" subtitle="How he performs against each pitch type this season. RV/100 = runs gained per 100 pitches seen (+ is good for the hitter).">
        <PitchTypeTable rows={d.pitchTypes} />
        <MatchupTool batterId={batterId} nextOpponent={d.nextOpponent} />
      </Section>
      <ContactDiscipline bb={d.battedBall} d={d.discipline} />
      <BatTracking bt={d.batTracking} sp={d.swingPath} timing={d.swingTiming} />
      <HomeRunQuality hr={d.homeRuns} />
      <SpeedCard speed={d.speed} />
      <FormTable form={d.form} group="hitter" />
      <RollingChart rolling={v.rolling} group="hitter" seasonX={d.form?.season?.xwoba} />
      <YearOverYear yoy={d.yoy} group="hitter" />
    </>
  );
}

function PitcherView({ d }: { d: any }) {
  const v = d.visuals ?? {};
  return (
    <>
      <SignalCards signals={d.signals} group="pitcher" />
      <LuckMeter luck={d.luck} group="pitcher" />
      <VelocityDistributions velo={v.velocity} />
      <CountMix mix={v.countMix} />
      <TextureHeatMap tex={v.texture} />
      <ZoneHeatMap zones={v.zones} group="pitcher" />
      <SwingTakeBars st={d.swingTake} group="pitcher" />
      <RunningGame rg={d.runningGame} />
      <FormTable form={d.form} group="pitcher" />
      <RollingChart rolling={v.rolling} group="pitcher" seasonX={d.form?.season?.xwoba} />
      <YearOverYear yoy={d.yoy} group="pitcher" />
    </>
  );
}

// ─── Main tab ───────────────────────────────────────────────────────────────
export default function StatcastPlayerTab({ player, isPitcher }: { player: { name: string; mlbamId?: string | null; sport?: string }; isPitcher: boolean }) {
  const [mode, setMode] = useState<"hitter" | "pitcher">(isPitcher ? "pitcher" : "hitter");
  useEffect(() => { setMode(isPitcher ? "pitcher" : "hitter"); }, [player.mlbamId, isPitcher]);
  const id = player.mlbamId ? String(player.mlbamId) : null;
  const { data, isFetching, error, refetch } = useQuery<any>({
    queryKey: ["statcast-profile", mode, id],
    queryFn: () => fetch(`/api/intel/statcast/${mode}/${id}`, { signal: AbortSignal.timeout(120000) }).then(r => { if (!r.ok) throw new Error("statcast"); return r.json(); }),
    enabled: !!id,
    staleTime: 1000 * 60 * 30,
    refetchInterval: 1000 * 60 * 60,
  });

  const updated = useMemo(() => data?.updatedAt ? new Date(data.updatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null, [data?.updatedAt]);

  if (!id) return <div style={CARD}><Empty text="MLB ID not resolved for this player, so Statcast data is unavailable." /></div>;

  return (
    <div data-testid="statcast-tab" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14, minWidth: 0 }}>
      <div style={{ ...CARD, padding: "0.9rem 1.1rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: INK }}>Statcast · {player.name}</div>
          <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>
            {data?.found ? `${data.season} season · ${mode === "hitter" ? `${data.pa ?? "—"} PA` : `${data.ip ?? "—"} IP`} · ${data.visuals?.pitches ?? 0} pitches tracked` : "Baseball Savant data"}
            {updated ? ` · updated ${updated}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Pills ariaLabel="Statcast view" value={mode} onChange={setMode} options={[{ key: "hitter", label: "Hitting" }, { key: "pitcher", label: "Pitching" }]} />
          <button type="button" onClick={() => refetch()} aria-label="Refresh Statcast data" style={{ border: `1px solid rgba(19,35,58,0.18)`, background: "#fff", borderRadius: 999, width: 30, height: 30, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: MUTED }}>
            <RefreshCw size={14} style={{ animation: isFetching ? "spin 1s linear infinite" : undefined }} />
          </button>
        </div>
      </div>

      {isFetching && !data && (
        <div style={{ ...CARD, textAlign: "center" }}>
          <RefreshCw size={20} style={{ color: GOLD, animation: "spin 1s linear infinite" }} />
          <p style={{ fontSize: 12.5, color: MUTED, margin: "8px 0 0" }}>Loading Baseball Savant data (first load can take up to 20 seconds)…</p>
        </div>
      )}
      {error && !data && (
        <div style={CARD}>
          <p style={{ margin: 0, fontSize: 13, color: RED }}>Could not load Statcast data right now.</p>
          <button type="button" onClick={() => refetch()} style={{ marginTop: 8, padding: "6px 12px", borderRadius: 999, border: `1px solid ${NAVY}`, background: NAVY, color: "#F6F1E7", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Retry</button>
        </div>
      )}
      {data && data.found === false && (
        <div style={CARD}><Empty text={`No Statcast ${mode === "hitter" ? "hitting" : "pitching"} data for ${player.name} in ${data.season ?? "recent seasons"}.${mode === "hitter" && isPitcher ? " Try the Pitching view." : mode === "pitcher" && !isPitcher ? " Try the Hitting view." : ""}`} /></div>
      )}
      {data?.found && (mode === "hitter" ? <HitterView d={data} batterId={id} /> : <PitcherView d={data} />)}
      {data?.found && <p style={{ fontSize: 11, color: MUTED, textAlign: "center", margin: 0 }}>Source: Baseball Savant (Statcast). Season resolves automatically to the latest one with data.</p>}
    </div>
  );
}
