import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useBestBets } from "@/lib/bestBets";
import { EdgeCard } from "@/components/EdgeCard";
import { useNflGameEdges } from "@/lib/nflEdges";
import { EdgeChipRow } from "@/components/EdgeChips";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/** Player Intel: lead with the player's current edges before the stat tables (NFL). */
export function PlayerEdges({ name, teamAbbr, position }: { name: string; teamAbbr: string; position: string }) {
  const { bets,brain } = useBestBets();
  const { games, defenseFor } = useNflGameEdges();
  const { data: rz } = useQuery<any>({
    queryKey: ["/api/nfl/red-zone"],
    queryFn: () => apiRequest("GET", "/api/nfl/red-zone").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
  });

  const n = norm(name);
  const myBets = bets.filter(b => b.source === "NFL Prop" && norm(b.pick).startsWith(n)).slice(0, 3);
  const game = games.find(g => g.away === teamAbbr || g.home === teamAbbr);
  const opp = game ? (game.away === teamAbbr ? game.home : game.away) : null;
  const pos = ["QB", "RB", "WR", "TE"].includes(position) ? position : null;
  const def = opp ? defenseFor(opp) : null;
  const defRank = def && pos ? Number(def[pos]) : null;
  const rzRow = (rz?.players ?? []).find((p: any) => norm(p.playerName) === n);
  const gameChips = game ? game.chips.filter(c => c.kind === "matchup" ? c.text.startsWith(`${teamAbbr} ${pos}`) : c.kind === "script" ? c.text.startsWith(`${teamAbbr}:`) : true) : [];

  if (!myBets.length && !defRank && !rzRow && !gameChips.length) return null;

  const rankColor = defRank == null ? "#64748b" : defRank >= 25 ? "#15803D" : defRank <= 8 ? "#b91c1c" : "#a16207";
  return (
    <section data-testid="player-edges" style={{ background: "rgba(21,128,61,0.05)", border: "1px solid rgba(21,128,61,0.2)", borderRadius: 12, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
      <p style={{ fontSize: 13, fontWeight: 900, margin: 0 }}>🎯 Current Edges</p>
      {opp && pos && defRank != null && (
        <p style={{ fontSize: 12, margin: 0 }}>
          This week vs <b>{opp}</b>: defense ranks <b style={{ color: rankColor }}>#{defRank} of 32</b> vs {pos}s
          {def?.ptsAllowed?.[pos] != null && <> ({def.ptsAllowed[pos]} PPR pts/gm allowed)</>}
          {defRank >= 25 ? " — favorable matchup" : defRank <= 8 ? " — tough matchup" : ""}
        </p>
      )}
      {rzRow && <p style={{ fontSize: 12, margin: 0, color: "#334155" }}>Red zone: {rzRow.note}</p>}
      {gameChips.length > 0 && <EdgeChipRow chips={gameChips} max={3} />}
      {myBets.map(b => <EdgeCard key={b.id} bet={b} decision={brain.actionFor(b)} compact />)}
    </section>
  );
}
