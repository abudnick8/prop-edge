import { Link } from "wouter";
import type { EdgeChip, GameEdges } from "@/lib/nflEdges";
import { useNflGameEdges } from "@/lib/nflEdges";

const KIND_STYLE: Record<EdgeChip["kind"], { icon: string; color: string; bg: string; border: string }> = {
  matchup: { icon: "🎯", color: "#7c3aed", bg: "rgba(124,58,237,0.08)", border: "rgba(124,58,237,0.25)" },
  weather: { icon: "🌧️", color: "#0369a1", bg: "rgba(3,105,161,0.08)",  border: "rgba(3,105,161,0.25)" },
  script:  { icon: "📋", color: "#a16207", bg: "rgba(161,98,7,0.08)",   border: "rgba(161,98,7,0.25)" },
  sharp:   { icon: "💰", color: "#15803D", bg: "rgba(21,128,61,0.08)",  border: "rgba(21,128,61,0.28)" },
};

export function EdgeChipView({ chip }: { chip: EdgeChip }) {
  const k = KIND_STYLE[chip.kind];
  return (
    <Link href={chip.link}>
      <span
        data-testid={`edge-chip-${chip.kind}`}
        title={chip.detail}
        onClick={e => e.stopPropagation()}
        style={{ display: "inline-flex", alignItems: "center", gap: 4, maxWidth: "100%", fontSize: 10.5, fontWeight: 700, padding: "3px 8px", borderRadius: 8, color: k.color, background: k.bg, border: `1px solid ${k.border}`, cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
      >
        <span aria-hidden>{k.icon}</span>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{chip.text}</span>
      </span>
    </Link>
  );
}

export function EdgeChipRow({ chips, max = 3 }: { chips: EdgeChip[]; max?: number }) {
  if (!chips.length) return null;
  return (
    <div data-testid="edge-chip-row" style={{ display: "flex", flexWrap: "wrap", gap: 5, minWidth: 0 }}>
      {chips.slice(0, max).map((c, i) => <EdgeChipView key={i} chip={c} />)}
    </div>
  );
}

/** Line Movement helper: chips for an NFL game by full team names. */
export function NflGameEdgeChips({ awayTeam, homeTeam, max = 3, exclude = [] }: { awayTeam: string; homeTeam: string; max?: number; exclude?: EdgeChip["kind"][] }) {
  const { byNames } = useNflGameEdges();
  const g = byNames.get(`${awayTeam}@${homeTeam}`);
  if (!g) return null;
  return <EdgeChipRow chips={g.chips.filter(c => !exclude.includes(c.kind))} max={max} />;
}

/** "Today's Edges" strip: every NFL game this week with its strongest edges. */
export function TodaysEdges({ limit = 6, title = "This Week's Matchup Edges" }: { limit?: number; title?: string }) {
  const { games, isLoading } = useNflGameEdges();
  const sorted = [...games].sort((a, b) => (b.chips[0]?.strength ?? 0) - (a.chips[0]?.strength ?? 0));
  return (
    <section data-testid="todays-edges" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <h2 style={{ fontSize: 14, fontWeight: 900, color: "#131A24", margin: 0 }}>🏈 {title}</h2>
        <Link href="/data-breakdown"><span style={{ fontSize: 11, fontWeight: 700, color: "#3b82f6", cursor: "pointer" }}>Data Breakdown →</span></Link>
      </div>
      <p style={{ fontSize: 11, color: "#64748b", margin: 0 }}>
        Team and player advantages on this week's NFL games: soft defenses by position, weather, projected game script and sharp money. Tap a tag for the data behind it.
      </p>
      {isLoading ? <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>Loading edges…</p>
        : sorted.length === 0 ? <p style={{ fontSize: 12, color: "#94a3b8", margin: 0 }}>No standout edges on this week's slate yet.</p>
        : sorted.slice(0, limit).map((g: GameEdges) => (
          <div key={g.key} data-testid="todays-edges-game" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.08)", borderRadius: 12, padding: "9px 11px", display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 900, color: "#131A24" }}>{g.away} @ {g.home}</span>
              {g.gameTime && <span style={{ fontSize: 10.5, color: "#94a3b8", whiteSpace: "nowrap" }}>{g.gameTime}</span>}
            </div>
            <EdgeChipRow chips={g.chips} max={4} />
          </div>
        ))}
    </section>
  );
}
