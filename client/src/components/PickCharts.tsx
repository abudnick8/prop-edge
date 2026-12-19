import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, ReferenceLine, Cell, LabelList } from "recharts";
import { BarChart3, ChevronDown, ChevronUp } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import type { BestBet } from "@/lib/bestBets";
import {
  splitRows, splitSentence, lineMove, parseLastGames, parseRecord, breakEven, pickTarget,
  type SplitGame, type SplitMarket, type SplitRow, type Side,
} from "@/lib/pickReasoning";

const TICKETS = "#94a3b8";
const MONEY = "#15803D";
const GOAL = 70;
const box: React.CSSProperties = { background: "#fff", border: "1px solid rgba(19,35,58,0.10)", borderRadius: 10, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 4, minWidth: 0 };
const title: React.CSSProperties = { fontSize: 11, fontWeight: 900, color: "#131A24", margin: 0 };
const note: React.CSSProperties = { fontSize: 11, color: "#475569", margin: 0, lineHeight: 1.35 };
const tip = { contentStyle: { fontSize: 11, borderRadius: 8, padding: "4px 8px" }, cursor: { fill: "rgba(19,35,58,0.05)" } };

function Legend() {
  return (
    <div style={{ display: "flex", gap: 10, fontSize: 10, color: "#475569", fontWeight: 700 }}>
      <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: TICKETS, marginRight: 4 }} />Bets (tickets)</span>
      <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: MONEY, marginRight: 4 }} />Money</span>
    </div>
  );
}

function GoalKey({ goal }: { goal: number }) {
  return (
    <span style={{ fontSize: 10, color: "#1d4ed8", fontWeight: 700 }}>
      <span style={{ display: "inline-block", width: 14, borderTop: "2px dashed #1d4ed8", verticalAlign: "middle", marginRight: 4 }} />{goal}% goal
    </span>
  );
}

/** Tickets vs money for both sides of one market. Tap a bar for exact numbers. */
export function SplitChart({ rows, pickSide }: { rows: SplitRow[]; pickSide?: Side }) {
  const data = rows.map(r => ({ name: r.side === pickSide ? `${r.label} (pick)` : r.label, Tickets: r.tickets ?? 0, Money: r.money ?? 0 }));
  return (
    <div data-testid="split-chart" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <Legend />
      <div style={{ width: "100%", height: 34 + rows.length * 38 }}>
        <ResponsiveContainer>
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 30, bottom: 0, left: 0 }} barGap={2}>
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis type="category" dataKey="name" width={86} tick={{ fontSize: 10.5, fontWeight: 700, fill: "#131A24" }} axisLine={false} tickLine={false} />
            <Tooltip {...tip} formatter={(v: number) => `${v}%`} />
            <Bar dataKey="Tickets" fill={TICKETS} barSize={11} radius={[0, 4, 4, 0]} isAnimationActive={false}>
              <LabelList dataKey="Tickets" position="right" formatter={(v: number) => `${v}%`} style={{ fontSize: 10, fill: "#475569" }} />
            </Bar>
            <Bar dataKey="Money" fill={MONEY} barSize={11} radius={[0, 4, 4, 0]} isAnimationActive={false}>
              <LabelList dataKey="Money" position="right" formatter={(v: number) => `${v}%`} style={{ fontSize: 10, fill: MONEY, fontWeight: 700 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p style={note}>{splitSentence(rows)}</p>
    </div>
  );
}

/** Lines page: tickets vs money with a market switch, plus a one-line read. */
export function GameSplitsChart({ game }: { game: SplitGame }) {
  const markets = (["spread", "total", "ml"] as SplitMarket[]).filter(m => splitRows(game, m));
  const [market, setMarket] = useState<SplitMarket | null>(null);
  const active = market && markets.includes(market) ? market : markets[0];
  if (!active) return null;
  const rows = splitRows(game, active)!;
  const move = lineMove(game, active, active === "total" ? "over" : "away");
  const names: Record<SplitMarket, string> = { spread: "Spread", total: "Total", ml: "Moneyline" };
  return (
    <section data-testid="game-splits-chart" style={box}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <p style={title}>Who is betting what</p>
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {markets.map(m => (
            <button key={m} type="button" aria-pressed={m === active} onClick={e => { e.stopPropagation(); setMarket(m); }}
              style={{ fontSize: 10, fontWeight: 800, padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(19,35,58,0.15)", background: m === active ? "#131A24" : "#fff", color: m === active ? "#fff" : "#334155", cursor: "pointer" }}>
              {names[m]}
            </button>
          ))}
        </div>
      </div>
      <SplitChart rows={rows} />
      {move && <p style={note}>{active === "total" ? "Total: " : active === "spread" ? `${game.awayTeam.split(" ").pop()} spread: ` : `${game.awayTeam.split(" ").pop()} moneyline: `}{move.text}</p>}
    </section>
  );
}

/** Rule win rate against the price's break-even and the 70% goal. */
function RecordChart({ record, odds, archive }: { record: { w: number; l: number; pct: number }; odds?: string; archive: boolean }) {
  const be = breakEven(odds);
  const data = [
    { name: "Won", value: record.pct, color: record.pct >= GOAL ? MONEY : be != null && record.pct > be ? "#b8930a" : "#dc2626" },
    ...(be != null ? [{ name: "Break-even", value: be, color: TICKETS }] : []),
  ];
  const verdict = be == null ? "" : record.pct > be
    ? ` That beats the ${be}% needed to profit at ${odds}`
    : ` That is below the ${be}% needed to profit at ${odds}`;
  return (
    <div data-testid="record-chart" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <p style={title}>{archive ? "How this rule has done (archive)" : "Graded record"}</p>
      <GoalKey goal={GOAL} />
      <div style={{ width: "100%", height: 34 + data.length * 30 }}>
        <ResponsiveContainer>
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 34, bottom: 0, left: 0 }}>
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis type="category" dataKey="name" width={86} tick={{ fontSize: 10.5, fontWeight: 700, fill: "#131A24" }} axisLine={false} tickLine={false} />
            <Tooltip {...tip} formatter={(v: number) => `${v}%`} />
            <ReferenceLine x={GOAL} stroke="#1d4ed8" strokeDasharray="3 3" />
            <Bar dataKey="value" barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false}>
              {data.map((d, i) => <Cell key={i} fill={d.color} />)}
              <LabelList dataKey="value" position="right" formatter={(v: number) => `${v}%`} style={{ fontSize: 10, fontWeight: 700, fill: "#131A24" }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p style={note}>Won {record.w} of {record.w + record.l} ({record.pct}%){archive ? " in the archive, graded on closing lines that may include post-start numbers" : ""}.{verdict}{be != null ? "." : ""} The goal is {GOAL}%.</p>
    </div>
  );
}

/** Player's recent games against the prop line, colored by whether the pick would have won. */
function PropGamesChart({ values, line, side }: { values: number[]; line: number; side: "Over" | "Under" }) {
  const hit = (v: number) => side === "Over" ? v > line : v < line;
  const hits = values.filter(hit).length;
  const data = values.map((v, i) => ({ name: `G${i + 1}`, value: v }));
  return (
    <div data-testid="prop-games-chart" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <p style={title}>Last {values.length} games vs the {line} line</p>
      <div style={{ width: "100%", height: 120 }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 14, right: 6, bottom: 0, left: -24 }}>
            <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#475569" }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
            <Tooltip {...tip} />
            <ReferenceLine y={line} stroke="#1d4ed8" strokeDasharray="3 3" label={{ value: `${line}`, position: "right", fontSize: 9.5, fill: "#1d4ed8" }} />
            <Bar dataKey="value" barSize={20} radius={[4, 4, 0, 0]} minPointSize={3} isAnimationActive={false}>
              {data.map((d, i) => <Cell key={i} fill={hit(d.value) ? MONEY : "#dc2626"} />)}
              <LabelList dataKey="value" position="top" style={{ fontSize: 10, fontWeight: 700, fill: "#131A24" }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p style={note}>The {side} would have won {hits} of the last {values.length}. Green bars are wins for this pick, red are losses. Games are listed in the order the source gives them.</p>
    </div>
  );
}

/** Model chance against the book's chance. */
function ModelChart({ model, book, odds }: { model: number; book: number | null; odds?: string }) {
  const data = [{ name: "Model", value: model, color: MONEY }, ...(book != null ? [{ name: "Book price", value: book, color: TICKETS }] : [])];
  const gap = book != null ? Math.round((model - book) * 10) / 10 : null;
  return (
    <div data-testid="model-chart" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <p style={title}>Model chance vs the price</p>
      <div style={{ width: "100%", height: 34 + data.length * 30 }}>
        <ResponsiveContainer>
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 34, bottom: 0, left: 0 }}>
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis type="category" dataKey="name" width={86} tick={{ fontSize: 10.5, fontWeight: 700, fill: "#131A24" }} axisLine={false} tickLine={false} />
            <Tooltip {...tip} formatter={(v: number) => `${v}%`} />
            <Bar dataKey="value" barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false}>
              {data.map((d, i) => <Cell key={i} fill={d.color} />)}
              <LabelList dataKey="value" position="right" formatter={(v: number) => `${v}%`} style={{ fontSize: 10, fontWeight: 700, fill: "#131A24" }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p style={note}>
        The model gives this a {model}% chance{book != null ? `; the ${odds ?? "book"} price implies ${book}%` : ""}.
        {gap != null && (gap > 0 ? ` That is a ${gap}-point edge for the pick.` : ` The price already reflects the model, so there is no edge.`)}
      </p>
    </div>
  );
}

function useTodayGames() {
  return useQuery<SplitGame[]>({
    queryKey: ["/api/line-movement"],
    queryFn: () => apiRequest("GET", "/api/line-movement").then(r => r.json()),
    staleTime: 60_000,
  });
}

/** "Why this pick" panel on a pick card: charts built from data the app already has, plus the written reasons. */
export function PickReasoning({ bet, includeReasons = true, bare = false }: { bet: BestBet; includeReasons?: boolean; bare?: boolean }) {
  const [toggled, setOpen] = useState(false);
  const open = bare || toggled;
  const target = pickTarget(bet.grade);
  const { data: games } = useTodayGames();
  const game = target && Array.isArray(games) ? games.find(g => g.id === target.gameId) : undefined;
  const rows = game && target ? splitRows(game, target.market) : null;
  const move = game && target ? lineMove(game, target.market, target.side) : null;
  const record = parseRecord(bet.record);
  const last = bet.grade?.kind === "prop" ? parseLastGames(bet.reasons) : null;
  const propLine = typeof bet.grade?.line === "number" ? bet.grade.line : null;
  const propSide = bet.grade?.pickSide === "Over" || bet.grade?.pickSide === "Under" ? bet.grade.pickSide : null;
  const model = typeof bet.edge?.model === "number" ? bet.edge.model : null;
  const book = typeof bet.edge?.book === "number" ? bet.edge.book : breakEven(bet.odds);
  const hasCharts = !!rows || !!record || (last && propLine != null && propSide) || model != null;
  if (!hasCharts && !(includeReasons && bet.reasons.length)) return null;

  return (
    <div data-testid="pick-reasoning" onClick={e => e.stopPropagation()} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {!bare && <button type="button" aria-expanded={open} onClick={e => { e.preventDefault(); e.stopPropagation(); setOpen(v => !v); }}
        data-testid="pick-reasoning-toggle"
        style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 800, color: "#1d4ed8", background: "rgba(29,78,216,0.06)", border: "1px solid rgba(29,78,216,0.22)", borderRadius: 8, padding: "4px 9px", cursor: "pointer" }}>
        <BarChart3 size={13} /> Why this pick {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>}
      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {rows && target && (
            <div style={box}>
              <p style={title}>Who is betting what ({target.market === "ml" ? "moneyline" : target.market})</p>
              <SplitChart rows={rows} pickSide={target.side} />
              {move && <p style={note}>Line: {move.text}</p>}
            </div>
          )}
          {last && propLine != null && propSide && <div style={box}><PropGamesChart values={last} line={propLine} side={propSide} /></div>}
          {model != null && <div style={box}><ModelChart model={model} book={book} odds={bet.odds} /></div>}
          {record && <div style={box}><RecordChart record={record} odds={bet.odds} archive={/archive/i.test(bet.record ?? "")} /></div>}
          {includeReasons && bet.reasons.length > 0 && (
            <div style={box}>
              <p style={title}>The reasoning</p>
              {bet.reasons.map((r, i) => <p key={i} style={note}>• {r}</p>)}
            </div>
          )}
          <p style={{ ...note, fontSize: 10, color: "#94a3b8" }}>Charts use the same data as the pick. They explain the pick and never change it.</p>
        </div>
      )}
    </div>
  );
}

/** Track record: win rate by tier for one window, against the goal. */
export function TrackRecordChart({ rows, target }: { rows: { label: string; color: string; d7?: any; d30?: any; season?: any }[]; target: number }) {
  const [win, setWin] = useState<"d7" | "d30" | "season">("d30");
  const names = { d7: "7 days", d30: "30 days", season: "Season" } as const;
  const data = rows.map(r => {
    const x = r[win];
    return { name: r.label, value: x?.pct ?? 0, has: x?.pct != null, rec: x ? `${x.w}-${x.l}${x.p ? `-${x.p}` : ""}` : "", units: x?.units, color: r.color };
  });
  const best = data.filter(d => d.has).sort((a, b) => b.value - a.value)[0];
  return (
    <div data-testid="track-record-chart" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {(Object.keys(names) as (keyof typeof names)[]).map(k => (
          <button key={k} type="button" aria-pressed={k === win} onClick={() => setWin(k)}
            style={{ fontSize: 10.5, fontWeight: 800, padding: "3px 9px", borderRadius: 6, border: "1px solid rgba(19,35,58,0.15)", background: k === win ? "#131A24" : "#fff", color: k === win ? "#fff" : "#334155", cursor: "pointer" }}>
            {names[k]}
          </button>
        ))}
      </div>
      <GoalKey goal={target} />
      <div style={{ width: "100%", height: 34 + data.length * 30 }}>
        <ResponsiveContainer>
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 40, bottom: 0, left: 0 }}>
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis type="category" dataKey="name" width={96} tick={{ fontSize: 10.5, fontWeight: 700, fill: "#131A24" }} axisLine={false} tickLine={false} />
            <Tooltip {...tip} formatter={(v: number, _n, p: any) => [`${v}% · ${p.payload.rec}${p.payload.units != null ? ` · ${p.payload.units >= 0 ? "+" : ""}${p.payload.units}u` : ""}`, "Win rate"]} />
            <ReferenceLine x={target} stroke="#1d4ed8" strokeDasharray="3 3" />
            <Bar dataKey="value" barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false}>
              {data.map((d, i) => <Cell key={i} fill={d.has ? (d.value >= target ? MONEY : d.value >= 55 ? "#b8930a" : "#dc2626") : "#e2e8f0"} />)}
              <LabelList dataKey="rec" position="right" style={{ fontSize: 10, fontWeight: 700, fill: "#475569" }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p style={note}>
        {best ? `Best over ${names[win].toLowerCase()}: ${best.name} at ${best.value}% (${best.rec}). ` : "No graded picks in this window yet. "}
        Green meets the {target}% goal, gold is 55% or better, red is below 55%. Tap a bar for the record and units.
      </p>
    </div>
  );
}
