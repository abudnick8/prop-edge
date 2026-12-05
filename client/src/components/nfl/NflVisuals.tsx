/**
 * Shared NFL visuals (inline SVG, no chart library) used by the Player Intel
 * "NFL Advanced" tab and the NFL Data Breakdown modules.
 *
 * Color convention everywhere: green = good for the OFFENSE (the passer / rusher),
 * red = bad for the offense. When a defense is shown, green therefore marks a soft
 * spot that defense allows.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

/** Measures a container so SVG charts draw at true pixel width (labels stay readable on phones). */
function useWidth(fallback = 640): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const set = () => { const cw = Math.round(el.getBoundingClientRect().width); if (cw > 0) setW(Math.max(300, Math.min(900, cw))); };
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  return [ref, w];
}

export const INK = "#131A24";
export const MUTED = "#3D4B58";
export const NAVY = "#13233A";
export const GOLD = "#B8862B";
export const GREEN = "#15803d";
export const RED = "#b91c1c";
export const LINE = "rgba(19,35,58,0.12)";

export const isNum = (v: any): v is number => typeof v === "number" && Number.isFinite(v);
export const sgn = (v: any, d = 2) => (!isNum(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}`);
export const pctS = (v: any, d = 1) => (!isNum(v) ? "—" : `${v.toFixed(d)}%`);

export interface Zone { depth: string; width: string; att: number; cmp: number; cmpPct: number | null; ypa: number | null; epa: number | null; td: number; int: number }
export interface Lane { lane: string; att: number; yds: number; ypc: number | null; td: number; successPct: number | null; epa: number | null; explosivePct: number | null }

/** Diverging fill: −1 → red, 0 → near-white, +1 → green. */
export function divergeFill(t: number): string {
  const k = Math.max(-1, Math.min(1, t));
  const base = [246, 244, 239];
  const to = k >= 0 ? [21, 128, 61] : [185, 28, 28];
  const a = Math.abs(k) * 0.85;
  const c = base.map((b, i) => Math.round(b + (to[i] - b) * a));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
export const onDiverge = (t: number) => (Math.abs(t) > 0.55 ? "#fff" : INK);
/** Sequential fill for volume metrics (share): 0 → near-white, 1 → navy. */
export function seqFill(t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const base = [246, 244, 239], to = [30, 58, 95];
  const a = k * 0.9;
  const c = base.map((b, i) => Math.round(b + (to[i] - b) * a));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// ─── Passing zone grid ──────────────────────────────────────────────────────
export type ZoneMetric = "epa" | "cmpPct" | "ypa" | "share";
export const ZONE_METRICS: { key: ZoneMetric; label: string }[] = [
  { key: "epa", label: "EPA / att" },
  { key: "cmpPct", label: "Comp %" },
  { key: "ypa", label: "Yds / att" },
  { key: "share", label: "Target share" },
];
const ZONE_SCALE: Record<ZoneMetric, number> = { epa: 0.45, cmpPct: 14, ypa: 3, share: 8 };

function zoneValue(z: Zone, m: ZoneMetric, total: number): number | null {
  if (m === "share") return total ? (z.att / total) * 100 : null;
  return z[m];
}
function fmtZone(v: number | null, m: ZoneMetric) {
  if (!isNum(v)) return "—";
  return m === "epa" ? sgn(v, 2) : m === "ypa" ? v.toFixed(1) : `${v.toFixed(0)}%`;
}

export function ZoneGrid({ zones, league, metric, minAtt = 5, caption, testId }: { zones: Zone[]; league: Zone[]; metric: ZoneMetric; minAtt?: number; caption?: string; testId?: string }) {
  const total = zones.reduce((s, z) => s + z.att, 0);
  const lTotal = league.reduce((s, z) => s + z.att, 0);
  const rows = [3, 2, 1, 0];
  const isShare = metric === "share";
  const maxShare = isShare && total ? Math.max(...zones.map(z => (z.att / total) * 100), 1) : 1;
  return (
    <div data-testid={testId} style={{ minWidth: 0 }}>
      <div style={{ display: "grid", gridTemplateColumns: "64px repeat(3, minmax(0, 1fr))", gap: 4 }}>
        <div />
        {["Left", "Middle", "Right"].map(w => (
          <div key={w} style={{ textAlign: "center", fontSize: 11, fontWeight: 800, color: MUTED, textTransform: "uppercase", letterSpacing: 0.4 }}>{w}</div>
        ))}
        {rows.map(d => (
          <Row key={d}>
            <div style={{ display: "flex", alignItems: "center", fontSize: 11, fontWeight: 700, color: MUTED, lineHeight: 1.2 }}>{zones[d * 3]?.depth}</div>
            {[0, 1, 2].map(w => {
              const z = zones[d * 3 + w], lz = league[d * 3 + w];
              const v = z ? zoneValue(z, metric, total) : null;
              const lv = lz ? zoneValue(lz, metric, lTotal) : null;
              const enough = z && (isShare ? z.att > 0 : z.att >= minAtt);
              const t = isShare ? (enough && isNum(v) ? v / maxShare : 0) : enough && isNum(v) && isNum(lv) ? (v - lv) / ZONE_SCALE[metric] : 0;
              const bg = enough ? (isShare ? seqFill(t) : divergeFill(t)) : "#F1EFEA";
              return (
                <div key={w} title={z ? `${z.depth} ${z.width}: ${z.att} att · ${z.cmp} cmp · ${z.td} TD · ${z.int} INT · EPA/att ${sgn(z.epa)} (league ${sgn(lz?.epa)})` : ""}
                  style={{ background: bg, borderRadius: 8, padding: "10px 4px", textAlign: "center", border: `1px solid ${LINE}`, minWidth: 0 }}>
                  <div style={{ fontSize: 17, fontWeight: 900, color: enough ? onDiverge(t) : MUTED, fontVariantNumeric: "tabular-nums" }}>{enough ? fmtZone(v, metric) : "—"}</div>
                  <div style={{ fontSize: 10.5, fontWeight: 600, color: enough ? onDiverge(t) : MUTED, opacity: 0.9 }}>
                    {z ? `${z.att} att${z.td || z.int ? ` · ${z.td}TD/${z.int}INT` : ""}` : ""}
                  </div>
                  <div style={{ fontSize: 10, color: enough ? onDiverge(t) : MUTED, opacity: 0.8 }}>lg {fmtZone(lv, metric)}</div>
                </div>
              );
            })}
          </Row>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 11, color: MUTED, flexWrap: "wrap" }}>
        <span style={{ width: 54, height: 8, borderRadius: 4, background: isShare ? `linear-gradient(90deg, ${seqFill(0)}, ${seqFill(1)})` : `linear-gradient(90deg, ${divergeFill(-1)}, ${divergeFill(0)}, ${divergeFill(1)})` }} />
        <span>{isShare ? "Darker = larger share of his attempts in that zone" : "Red = worse than league in that zone · green = better for the offense"}{caption ? ` · ${caption}` : ""}</span>
      </div>
      <div style={{ textAlign: "center", fontSize: 10.5, fontWeight: 700, color: MUTED, marginTop: 4, letterSpacing: 0.4 }}>▲ downfield · line of scrimmage ▼</div>
    </div>
  );
}
const Row = ({ children }: { children: React.ReactNode }) => <>{children}</>;

// ─── Rush lane chart ────────────────────────────────────────────────────────
export type LaneMetric = "ypc" | "successPct" | "share" | "explosivePct";
export const LANE_METRICS: { key: LaneMetric; label: string }[] = [
  { key: "ypc", label: "Yds / carry" },
  { key: "successPct", label: "Success %" },
  { key: "explosivePct", label: "10+ yd %" },
  { key: "share", label: "Carry share" },
];
const SHORT = ["L End", "L Tackle", "L Guard", "Middle", "R Guard", "R Tackle", "R End"];
function laneVal(l: Lane, m: LaneMetric, total: number) {
  return m === "share" ? (total ? (l.att / total) * 100 : null) : l[m];
}
const fmtLane = (v: number | null, m: LaneMetric) => (!isNum(v) ? "—" : m === "ypc" ? v.toFixed(1) : `${v.toFixed(0)}%`);

export function LaneChart({ lanes, compare, league, metric, labels, minAtt = 3, testId }: {
  lanes: Lane[]; compare?: Lane[] | null; league: Lane[]; metric: LaneMetric; labels: [string, string?]; minAtt?: number; testId?: string;
}) {
  const [ref, W] = useWidth();
  const narrow = W < 520;
  const H = narrow ? 230 : 250, P = { l: 4, r: 4, t: 22, b: 64 };
  const fs = narrow ? 10 : 11;
  const tot = (a?: Lane[] | null) => (a ?? []).reduce((s, l) => s + l.att, 0);
  const T = tot(lanes), C = tot(compare), L = tot(league);
  const vals = [...lanes.map(l => laneVal(l, metric, T)), ...(compare ?? []).map(l => laneVal(l, metric, C)), ...league.map(l => laneVal(l, metric, L))].filter(isNum) as number[];
  const max = Math.max(1, ...vals) * 1.12;
  const colW = (W - P.l - P.r) / 7;
  const base = H - P.b;
  const y = (v: number) => base - (Math.max(0, v) / max) * (base - P.t);
  const barW = compare ? colW * 0.32 : colW * 0.5;
  const linemen = [{ x: 1, l: "LT" }, { x: 2, l: "LG" }, { x: 3.5, l: "C" }, { x: 5, l: "RG" }, { x: 6, l: "RT" }];
  return (
    <div ref={ref} data-testid={testId} style={{ minWidth: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="Rushing lanes chart">
        {[0.5, 1].map(f => <line key={f} x1={P.l} x2={W - P.r} y1={y(max * f / 1.12)} y2={y(max * f / 1.12)} stroke="rgba(19,35,58,0.07)" />)}
        {lanes.map((l, i) => {
          const cx = P.l + colW * (i + 0.5);
          const v = laneVal(l, metric, T);
          const cv = compare ? laneVal(compare[i], metric, C) : null;
          const lv = laneVal(league[i], metric, L);
          const ok = l.att >= minAtt, cok = compare ? compare[i].att >= minAtt : false;
          const x1 = compare ? cx - barW - 2 : cx - barW / 2;
          return (
            <g key={i}>
              {ok && isNum(v) && <>
                <rect x={x1} y={y(v)} width={barW} height={base - y(v)} rx={3} fill={NAVY} />
                <text x={x1 + barW / 2} y={y(v) - 5} fontSize={fs} fontWeight={800} fill={INK} textAnchor="middle">{fmtLane(v, metric)}</text>
              </>}
              {compare && cok && isNum(cv) && <>
                <rect x={cx + 2} y={y(cv)} width={barW} height={base - y(cv)} rx={3} fill={GOLD} />
                <text x={cx + 2 + barW / 2} y={y(cv) - 5} fontSize={fs} fontWeight={800} fill={INK} textAnchor="middle">{fmtLane(cv, metric)}</text>
              </>}
              {isNum(lv) && <line x1={cx - colW * 0.42} x2={cx + colW * 0.42} y1={y(lv)} y2={y(lv)} stroke={RED} strokeWidth={2} strokeDasharray="5 3" />}
              <text x={cx} y={base + 40} fontSize={fs} fontWeight={700} fill={MUTED} textAnchor="middle">{narrow ? SHORT[i].replace("Middle", "Mid") : SHORT[i]}</text>
              <text x={cx} y={base + 54} fontSize={fs - 1} fill={MUTED} textAnchor="middle">{l.att}{compare ? `/${compare[i].att}` : ""}{narrow ? "" : " att"}</text>
            </g>
          );
        })}
        <line x1={P.l} x2={W - P.r} y1={base} y2={base} stroke={INK} strokeWidth={1.5} />
        {linemen.map(o => {
          const x = P.l + colW * o.x;
          return (
            <g key={o.l}>
              <rect x={x - 11} y={base + 6} width={22} height={18} rx={4} fill="#fff" stroke={NAVY} strokeWidth={1.5} />
              <text x={x} y={base + 19} fontSize={9.5} fontWeight={800} fill={NAVY} textAnchor="middle">{o.l}</text>
            </g>
          );
        })}
      </svg>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 11.5, color: MUTED, fontWeight: 600 }}>
        <Key color={NAVY} label={labels[0]} />
        {compare && labels[1] && <Key color={GOLD} label={labels[1]} />}
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 16, borderTop: `2px dashed ${RED}` }} />League average</span>
      </div>
    </div>
  );
}
const Key = ({ color, label }: { color: string; label: string }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: color }} />{label}</span>
);

// ─── Generic weekly line chart ──────────────────────────────────────────────
export interface Series { label: string; color: string; dashed?: boolean; points: { x: number; y: number | null; tip?: string }[] }
export function LineChart({ series, yFmt, refY, refLabel, xLabel = "Week", height = 210, testId }: {
  series: Series[]; yFmt: (v: number) => string; refY?: number | null; refLabel?: string; xLabel?: string; height?: number; testId?: string;
}) {
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const [ref, W] = useWidth();
  const H = W < 520 ? Math.round(height * 0.95) : height, P = { l: 44, r: 12, t: 12, b: 28 };
  const all = series.flatMap(s => s.points).filter(p => isNum(p.y));
  if (all.length < 2) return <div ref={ref}><p style={{ margin: 0, fontSize: 12.5, color: MUTED }}>Not enough games yet for a trend line.</p></div>;
  const xs = all.map(p => p.x);
  const ys = all.map(p => p.y as number).concat(isNum(refY) ? [refY] : []);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.2 || 1;
  lo -= pad; hi += pad;
  const X = (v: number) => P.l + (x1 === x0 ? 0.5 : (v - x0) / (x1 - x0)) * (W - P.l - P.r);
  const Y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
  const xTicks = Array.from(new Set(xs)).sort((a, b) => a - b);
  const step = Math.max(1, Math.ceil(xTicks.length / (W < 520 ? 6 : 9)));
  return (
    <div ref={ref} data-testid={testId} style={{ position: "relative", minWidth: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="Weekly trend chart" onMouseLeave={() => setHover(null)}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={Y(t)} y2={Y(t)} stroke="rgba(19,35,58,0.08)" />
            <text x={P.l - 6} y={Y(t) + 3} fontSize={10} fill={MUTED} textAnchor="end">{yFmt(t)}</text>
          </g>
        ))}
        {isNum(refY) && <line x1={P.l} x2={W - P.r} y1={Y(refY)} y2={Y(refY)} stroke={MUTED} strokeDasharray="5 4" />}
        {series.map(s => {
          const pts = s.points.filter(p => isNum(p.y));
          const d = pts.map((p, k) => `${k ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y as number).toFixed(1)}`).join(" ");
          return (
            <g key={s.label}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={2.4} strokeDasharray={s.dashed ? "6 4" : undefined} />
              {pts.map(p => (
                <circle key={p.x} cx={X(p.x)} cy={Y(p.y as number)} r={3.6} fill="#fff" stroke={s.color} strokeWidth={2}
                  onMouseEnter={() => setHover({ x: X(p.x), y: Y(p.y as number), text: p.tip ?? `${s.label} · ${xLabel} ${p.x}: ${yFmt(p.y as number)}` })} />
              ))}
            </g>
          );
        })}
        {xTicks.filter((_, i) => i % step === 0).map(t => (
          <text key={t} x={X(t)} y={H - 8} fontSize={10} fill={MUTED} textAnchor="middle">{xLabel === "Week" ? `W${t}` : t}</text>
        ))}
      </svg>
      {hover && (
        <div style={{ position: "absolute", left: `${(hover.x / W) * 100}%`, top: `${(hover.y / H) * 100}%`, transform: "translate(-50%, -120%)", background: NAVY, color: "#F6F1E7", fontSize: 11, padding: "4px 8px", borderRadius: 6, pointerEvents: "none", whiteSpace: "nowrap", zIndex: 2 }}>{hover.text}</div>
      )}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 11.5, color: MUTED, fontWeight: 600, marginTop: 4 }}>
        {series.map(s => <Key key={s.label} color={s.color} label={s.label} />)}
        {isNum(refY) && <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ width: 16, borderTop: `2px dashed ${MUTED}` }} />{refLabel ?? "League average"}</span>}
      </div>
    </div>
  );
}

// ─── Win-probability chart ──────────────────────────────────────────────────
export function WpChart({ wp, home, away, bigPlays, testId }: { wp: [number, number][]; home: string; away: string; bigPlays?: { t: number; swing: number; desc: string; team: string }[]; testId?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth();
  const H = W < 520 ? 220 : 240, P = { l: 40, r: 12, t: 14, b: 26 };
  const tMax = Math.max(3600, ...wp.map(p => p[0]));
  const X = (t: number) => P.l + (t / tMax) * (W - P.l - P.r);
  const Y = (v: number) => P.t + (1 - v) * (H - P.t - P.b);
  const line = useMemo(() => wp.map((p, k) => `${k ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" "), [wp, tMax, W]);
  if (wp.length < 5) return <div ref={ref}><p style={{ margin: 0, fontSize: 12.5, color: MUTED }}>Win probability is not available for this game.</p></div>;
  const area = `${line} L${X(wp[wp.length - 1][0]).toFixed(1)},${Y(0.5)} L${X(wp[0][0]).toFixed(1)},${Y(0.5)} Z`;
  const wpAt = (t: number) => { let v = wp[0][1]; for (const p of wp) { if (p[0] > t) break; v = p[1]; } return v; };
  return (
    <div ref={ref} data-testid={testId} style={{ minWidth: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }} role="img" aria-label={`${away} at ${home} win probability`}>
        <defs>
          <clipPath id="wp-top"><rect x={0} y={0} width={W} height={Y(0.5)} /></clipPath>
          <clipPath id="wp-bot"><rect x={0} y={Y(0.5)} width={W} height={H} /></clipPath>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map(v => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={Y(v)} y2={Y(v)} stroke={v === 0.5 ? "rgba(19,35,58,0.35)" : "rgba(19,35,58,0.07)"} strokeDasharray={v === 0.5 ? "4 4" : undefined} />
            <text x={P.l - 6} y={Y(v) + 3} fontSize={10} fill={MUTED} textAnchor="end">{Math.round(v * 100)}%</text>
          </g>
        ))}
        {[900, 1800, 2700, 3600].map(t => <line key={t} x1={X(t)} x2={X(t)} y1={P.t} y2={H - P.b} stroke="rgba(19,35,58,0.07)" />)}
        {["Q1", "Q2", "Q3", "Q4"].map((q, i) => <text key={q} x={X(450 + i * 900)} y={H - 8} fontSize={10} fill={MUTED} textAnchor="middle">{q}</text>)}
        {tMax > 3600 && <text x={X((3600 + tMax) / 2)} y={H - 8} fontSize={10} fill={MUTED} textAnchor="middle">OT</text>}
        <path d={area} fill="rgba(19,35,58,0.18)" clipPath="url(#wp-top)" />
        <path d={area} fill="rgba(184,134,43,0.25)" clipPath="url(#wp-bot)" />
        <path d={line} fill="none" stroke={NAVY} strokeWidth={2} />
        <text x={P.l + 6} y={P.t + 12} fontSize={11} fontWeight={800} fill={NAVY}>{home} (home) favored ↑</text>
        <text x={P.l + 6} y={H - P.b - 6} fontSize={11} fontWeight={800} fill={GOLD}>{away} favored ↓</text>
        {(bigPlays ?? []).map((b, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer" }}>
            <circle cx={X(b.t)} cy={Y(wpAt(b.t))} r={hover === i ? 7 : 5.5} fill={b.swing > 0 ? NAVY : GOLD} stroke="#fff" strokeWidth={2} />
            <text x={X(b.t)} y={Y(wpAt(b.t)) + 3.5} fontSize={8.5} fontWeight={900} fill="#fff" textAnchor="middle">{i + 1}</text>
          </g>
        ))}
      </svg>
      {bigPlays && bigPlays.length > 0 && (
        <ol style={{ margin: "8px 0 0", padding: 0, listStyle: "none", display: "grid", gap: 4 }}>
          {bigPlays.map((b, i) => (
            <li key={i} style={{ fontSize: 12, color: hover === i ? INK : MUTED, fontWeight: hover === i ? 700 : 500, lineHeight: 1.4 }}>
              <span style={{ fontWeight: 800, color: b.swing > 0 ? NAVY : GOLD }}>{i + 1}. {b.swing > 0 ? home : away} +{Math.round(Math.abs(b.swing) * 100)}% win prob.</span> — {b.desc}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ─── Small helpers shared by the tab ────────────────────────────────────────
export function MetricPills<T extends string>({ value, options, onChange, ariaLabel }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; ariaLabel: string }) {
  return (
    <div role="group" aria-label={ariaLabel} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {options.map(o => (
        <button key={o.key} type="button" onClick={() => onChange(o.key)} aria-pressed={value === o.key}
          style={{ padding: "5px 11px", borderRadius: 999, fontSize: 12, fontWeight: value === o.key ? 800 : 600, cursor: "pointer",
            border: `1px solid ${value === o.key ? NAVY : "rgba(19,35,58,0.18)"}`, background: value === o.key ? NAVY : "#fff", color: value === o.key ? "#F6F1E7" : MUTED }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Horizontal compare bar: value vs league, used in the tendency and pressure cards. */
export function CompareBar({ label, value, league, max, min = 0, fmt, higherIsGood = true, refLabel = "lg" }: { label: string; value: number | null; league: number | null; max: number; min?: number; fmt: (v: number) => string; higherIsGood?: boolean | null; refLabel?: string }) {
  const w = (v: number | null) => `${Math.max(0, Math.min(100, (((v ?? min) - min) / (max - min)) * 100))}%`;
  const diff = isNum(value) && isNum(league) ? value - league : null;
  const color = higherIsGood == null || diff == null || Math.abs(diff) < (max - min) * 0.02 ? NAVY : (diff > 0) === higherIsGood ? GREEN : RED;
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3, gap: 8 }}>
        <span style={{ fontWeight: 700, color: INK }}>{label}</span>
        <span style={{ color: MUTED, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}><b style={{ color }}>{isNum(value) ? fmt(value) : "—"}</b> · {refLabel} {isNum(league) ? fmt(league) : "—"}</span>
      </div>
      <div style={{ position: "relative", height: 8, borderRadius: 4, background: "#EEEBE4" }}>
        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: w(value), borderRadius: 4, background: color }} />
        {isNum(league) && <div style={{ position: "absolute", left: w(league), top: -3, bottom: -3, width: 2, background: INK }} />}
      </div>
    </div>
  );
}
