import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine, Legend } from "recharts";
import { ShieldCheck, ShieldAlert, ShieldQuestion, LineChart as LineChartIcon, DollarSign } from "lucide-react";

// ── Types (mirror server/an-board.ts + server/line-verify.ts) ───────────────
export interface SharpSideRead { side: string | null; strength: "sharp" | "lean" | null; divergence: number | null; rlm: boolean; reason: string | null; mixed?: string | null }
export interface SharpReadData { spread: SharpSideRead; total: SharpSideRead; moneyline: SharpSideRead; hasSplits: boolean; headline: string | null }
export interface VerifySource { source: string; awaySpread: number | null; total: number | null; mlAway: number | null; mlHome: number | null }
export interface VerifyData {
  status: "verified" | "minor" | "conflict" | "unverified";
  sources: VerifySource[]; spreadRange: number | null; totalRange: number | null; notes: string[];
  agreeing?: number; checked?: number; outliers?: string[]; pinnacleLean?: "away" | "home";
}
export interface EndZoneCheck { awaySpread: number | null; total: number | null; sharpSide: string | null; rlm: boolean; note: string | null; linesMatch: boolean; sharpMatch: boolean }

const fmtSpread = (n: number | null | undefined) => (n == null ? "—" : n === 0 ? "PK" : n > 0 ? `+${n}` : `${n}`);
const fmtOdds = (n: number | null | undefined) => (n == null ? "—" : n > 0 ? `+${n}` : `${n}`);
const shortTeam = (t: string) => t.split(" ").pop() ?? t;

const STATUS_STYLE: Record<VerifyData["status"], { label: string; color: string; bg: string; Icon: any }> = {
  verified:   { label: "Lines verified", color: "#16a34a", bg: "rgba(22,163,74,0.10)", Icon: ShieldCheck },
  minor:      { label: "Mostly verified", color: "#d97706", bg: "rgba(217,119,6,0.10)", Icon: ShieldCheck },
  conflict:   { label: "Sources disagree", color: "#dc2626", bg: "rgba(220,38,38,0.10)", Icon: ShieldAlert },
  unverified: { label: "Single source", color: "#64748b", bg: "rgba(100,116,139,0.10)", Icon: ShieldQuestion },
};

export function VerifyBadge({ verify }: { verify?: VerifyData | null }) {
  if (!verify) return null;
  const st = STATUS_STYLE[verify.status];
  const n = verify.checked ?? verify.sources.length - 1;
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ color: st.color, background: st.bg }}
      title={verify.notes.join("\n") || `${n} sources checked`} data-testid="verify-badge">
      <st.Icon size={10} /> {st.label}{verify.status !== "unverified" ? ` · ${verify.agreeing ?? n}/${n}` : ""}
    </span>
  );
}

export function SharpHeadlineChip({ sharp }: { sharp?: SharpReadData | null }) {
  if (!sharp?.headline) return null;
  const strong = sharp.headline.startsWith("Sharp");
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded"
      style={{ color: strong ? "#15803d" : "#0f766e", background: strong ? "rgba(21,128,61,0.12)" : "rgba(15,118,110,0.10)" }}
      data-testid="sharp-headline">
      <DollarSign size={10} /> {sharp.headline}
    </span>
  );
}

// ── Sharp vs public read ─────────────────────────────────────────────────────
export function SharpReadPanel({ sharp, awayTeam, homeTeam }: { sharp?: SharpReadData | null; awayTeam: string; homeTeam: string }) {
  if (!sharp) return null;
  const name = (side: string | null, market: "spread" | "total" | "moneyline") =>
    side == null ? null : market === "total" ? (side === "over" ? "Over" : "Under") : side === "away" ? awayTeam : homeTeam;
  const rows: { label: string; r: SharpSideRead; market: "spread" | "total" | "moneyline" }[] = [
    { label: "Spread", r: sharp.spread, market: "spread" },
    { label: "Total", r: sharp.total, market: "total" },
    { label: "Moneyline", r: sharp.moneyline, market: "moneyline" },
  ];
  return (
    <div className="rounded-xl border border-border p-3 space-y-2" data-testid="sharp-read-panel">
      <div className="flex items-center gap-1.5">
        <DollarSign size={13} className="text-green-600" />
        <p className="text-xs font-bold text-foreground">Public vs sharp money</p>
        <span className="text-[10px] text-muted-foreground">same rules as End Zone · money % vs ticket % + reverse line moves</span>
      </div>
      {!sharp.hasSplits ? (
        <p className="text-[11px] text-muted-foreground">Betting splits aren't published for this game yet.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {rows.map(({ label, r, market }) => (
            <div key={label} className="rounded-lg px-2.5 py-2" style={{ background: r.side ? "rgba(22,163,74,0.06)" : "rgba(100,116,139,0.06)" }}>
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wide">{label}</p>
              {r.side ? (
                <>
                  <p className="text-xs font-bold text-foreground mt-0.5">
                    {r.strength === "sharp" ? "Sharp" : "Lean"}: {name(r.side, market)}
                    {r.rlm && <span className="ml-1 text-[9px] font-black px-1 py-0.5 rounded bg-purple-500/15 text-purple-600">RLM</span>}
                  </p>
                  <p className="text-[10px] text-foreground/70 leading-snug mt-0.5">{r.reason}</p>
                </>
              ) : (
                r.mixed
                  ? <p className="text-[11px] text-amber-700 mt-0.5 leading-snug" data-testid={`sharp-mixed-${market}`}>{r.mixed}</p>
                  : <p className="text-[11px] text-foreground/60 mt-0.5">No sharp edge — money and tickets are in line</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Cross-source verification ────────────────────────────────────────────────
export function SourceCheckPanel({ verify, endZone, awayTeam, sport }: { verify?: VerifyData | null; endZone?: EndZoneCheck | null; awayTeam: string; sport: string }) {
  if (!verify) return null;
  const st = STATUS_STYLE[verify.status];
  const app = verify.sources[0];
  const outliers = new Set(verify.outliers ?? []);
  return (
    <div className="rounded-xl border border-border p-3 space-y-2" data-testid="source-check-panel">
      <div className="flex items-center gap-1.5 flex-wrap">
        <st.Icon size={13} style={{ color: st.color }} />
        <p className="text-xs font-bold text-foreground">Source check</p>
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ color: st.color, background: st.bg }}>{st.label}</span>
        <span className="text-[10px] text-muted-foreground">spread shown for {shortTeam(awayTeam)}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-muted-foreground text-left">
              <th className="font-semibold py-1 pr-2">Source</th>
              <th className="font-semibold py-1 pr-2 text-right">Spread</th>
              <th className="font-semibold py-1 pr-2 text-right">Total</th>
              <th className="font-semibold py-1 text-right">ML (away/home)</th>
            </tr>
          </thead>
          <tbody>
            {verify.sources.map((s, i) => {
              const off = outliers.has(s.source);
              return (
                <tr key={s.source + i} className={`border-t border-border/60 ${i === 0 ? "font-bold" : ""}`} style={off ? { color: "#b45309" } : undefined}>
                  <td className="py-1 pr-2 whitespace-nowrap">{s.source}{off ? " ⚠" : ""}</td>
                  <td className="py-1 pr-2 text-right font-mono">{fmtSpread(s.awaySpread)}</td>
                  <td className="py-1 pr-2 text-right font-mono">{s.total ?? "—"}</td>
                  <td className="py-1 text-right font-mono whitespace-nowrap">{fmtOdds(s.mlAway)} / {fmtOdds(s.mlHome)}</td>
                </tr>
              );
            })}
            {sport === "NFL" && endZone && (
              <tr className="border-t border-border/60" style={!endZone.linesMatch ? { color: "#b45309" } : undefined}>
                <td className="py-1 pr-2 whitespace-nowrap">End Zone tab {endZone.linesMatch ? "✓" : "⚠"}</td>
                <td className="py-1 pr-2 text-right font-mono">{fmtSpread(endZone.awaySpread)}</td>
                <td className="py-1 pr-2 text-right font-mono">{endZone.total ?? "—"}</td>
                <td className="py-1 text-right text-[10px]">{endZone.sharpSide ? `sharp: ${shortTeam(endZone.sharpSide)}` : "no sharp side"}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {sport === "NFL" && endZone && (
        <p className="text-[10px]" style={{ color: endZone.linesMatch && endZone.sharpMatch ? "#15803d" : "#b45309" }}>
          {endZone.linesMatch && endZone.sharpMatch
            ? "End Zone analysis matches this line and sharp read."
            : `End Zone ${!endZone.linesMatch ? "line differs" : ""}${!endZone.linesMatch && !endZone.sharpMatch ? " and " : ""}${!endZone.sharpMatch ? "sharp side differs" : ""} — refresh both tabs.`}
        </p>
      )}
      {sport === "NFL" && !endZone && (
        <p className="text-[10px] text-muted-foreground">End Zone analysis covers the current NFL week — this game isn't on its board yet.</p>
      )}
      {verify.notes.length > 0 && (
        <ul className="text-[10px] text-foreground/70 space-y-0.5 list-disc pl-4">
          {verify.notes.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}
      {app && verify.sources.length > 1 && (
        <p className="text-[10px] text-muted-foreground">
          Range across sources: spread {verify.spreadRange ?? "—"} pts · total {verify.totalRange ?? "—"} pts
        </p>
      )}
    </div>
  );
}

// ── Line history chart ───────────────────────────────────────────────────────
type Market = "spreadAway" | "total" | "mlAway";
const BOOK_COLORS: Record<string, string> = { Consensus: "#0f172a", DraftKings: "#16a34a", FanDuel: "#2563eb" };

export function LineHistoryChart({ gameId, awayTeam, homeTeam }: { gameId: string; awayTeam: string; homeTeam: string }) {
  const [market, setMarket] = useState<Market>("spreadAway");
  const { data, isLoading, isError } = useQuery<any>({
    queryKey: ["/api/line-movement/history", gameId],
    queryFn: async () => {
      const r = await fetch(`/api/line-movement/history/${encodeURIComponent(gameId)}`);
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });
  const books: any[] = data?.books ?? [];
  const now = Date.now();
  const series = books.map(b => {
    const pts = (b[market] ?? []).filter((p: any) => p.v != null).map((p: any) => ({ ts: new Date(p.t).getTime(), v: p.v }));
    if (pts.length) pts.push({ ts: now, v: pts[pts.length - 1].v });
    return { book: b.book, pts };
  }).filter(s => s.pts.length);
  const allTs = series.flatMap(s => s.pts.map((p: any) => p.ts));
  const minTs = allTs.length ? Math.min(...allTs) : now;
  const openVal = market === "spreadAway" ? data?.opening?.awaySpread : market === "total" ? data?.opening?.total : data?.opening?.mlAway;
  const fmtTick = (ts: number) => new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const label = market === "spreadAway" ? `${shortTeam(awayTeam)} spread` : market === "total" ? "Total" : `${shortTeam(awayTeam)} moneyline`;

  return (
    <div className="rounded-xl border border-border p-3 space-y-2" data-testid="line-history-chart">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <LineChartIcon size={13} className="text-primary" />
          <p className="text-xs font-bold text-foreground">Line history</p>
          <span className="text-[10px] text-muted-foreground">open → now · {shortTeam(awayTeam)} @ {shortTeam(homeTeam)}</span>
        </div>
        <div className="flex gap-1">
          {([["spreadAway", "Spread"], ["total", "Total"], ["mlAway", "Moneyline"]] as [Market, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setMarket(k)}
              className={`text-[10px] font-bold px-2 py-1 rounded-md border ${market === k ? "bg-primary/10 text-primary border-primary/30" : "border-border text-muted-foreground"}`}
              data-testid={`history-market-${k}`}>{l}</button>
          ))}
        </div>
      </div>
      {isLoading ? (
        <div className="h-44 rounded-lg bg-muted animate-pulse" />
      ) : isError || !series.length ? (
        <p className="text-[11px] text-muted-foreground py-6 text-center">No line history available for this game yet.</p>
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart margin={{ top: 12, right: 14, bottom: 4, left: -8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.16)" />
              <XAxis
                dataKey="ts"
                type="number"
                domain={[minTs, now]}
                scale="time"
                tickFormatter={fmtTick}
                tick={{ fontSize: 11, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={{ stroke: "rgba(148,163,184,0.2)" }}
                minTickGap={28}
              />
              <YAxis
                dataKey="v"
                type="number"
                domain={["auto", "auto"]}
                tick={{ fontSize: 11, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => (market === "total" ? `${v}` : fmtSpread(v))}
                allowDecimals
                width={44}
              />
              <Tooltip
                labelFormatter={(ts: number) => new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                formatter={(v: number, name: string) => [market === "total" ? v : market === "mlAway" ? fmtOdds(v) : fmtSpread(v), name]}
                contentStyle={{
                  backgroundColor: "#0f172a",
                  border: "1px solid rgba(148,163,184,0.28)",
                  borderRadius: 10,
                  fontSize: 12,
                  color: "#f8fafc",
                  boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
                }}
                labelStyle={{ color: "#94a3b8", fontWeight: 600, marginBottom: 4 }}
              />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} iconType="circle" iconSize={8} />
              {openVal != null && (
                <ReferenceLine
                  y={openVal}
                  stroke="#94a3b8"
                  strokeDasharray="5 4"
                  strokeWidth={1.3}
                  label={{
                    value: `Open ${market === "total" ? openVal : fmtSpread(openVal)}`,
                    fontSize: 10,
                    fontWeight: 700,
                    position: "insideTopLeft",
                    fill: "#94a3b8",
                  }}
                />
              )}
              {series.map(s => (
                <Line
                  key={s.book}
                  data={s.pts}
                  dataKey="v"
                  name={s.book}
                  type="stepAfter"
                  dot={false}
                  activeDot={{ r: 4.5, strokeWidth: 2, stroke: "#0f172a" }}
                  strokeWidth={s.book === "Consensus" ? 2.6 : 1.8}
                  stroke={BOOK_COLORS[s.book] ?? "#a855f7"}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="text-[10px] text-muted-foreground">{label} by book. Dashed line = opening number. Source: Action Network line history.</p>
    </div>
  );
}
