import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/**
 * Today's NFL edges: matchup weaknesses (defense vs. position), weather,
 * projected game script and sharp money, tied to this week's games.
 * Each chip links to the page or Data Breakdown view behind it.
 */

export type EdgeKind = "matchup" | "weather" | "script" | "sharp";
export interface EdgeChip {
  kind: EdgeKind;
  text: string;
  detail?: string;
  link: string;
  strength: number; // higher = stronger edge (for sorting)
}
export interface GameEdges {
  key: string; // "AWAY@HOME" (abbrev)
  away: string;
  home: string;
  awayName?: string;
  homeName?: string;
  gameTime?: string;
  chips: EdgeChip[];
}

const POS_MODULE: Record<string, string> = {
  QB: "nfl-qb-zones",
  WR: "nfl-qb-zones",
  RB: "nfl-rush-direction",
  TE: "nfl-usage",
};

function useJson<T = any>(key: unknown[], url: string, ms: number) {
  return useQuery<T>({
    queryKey: key,
    queryFn: () => apiRequest("GET", url).then(r => r.json()),
    refetchInterval: ms,
    staleTime: Math.min(ms, 10 * 60 * 1000),
    retry: 1,
  });
}

export function useNflGameEdges() {
  const lm = useJson<any>(["/api/nfl/line-movement"], "/api/nfl/line-movement", 10 * 60 * 1000);
  const heat = useJson<any>(["/api/nfl/matchup-heatmap"], "/api/nfl/matchup-heatmap", 60 * 60 * 1000);
  const wx = useJson<any>(["/api/nfl/weather"], "/api/nfl/weather", 30 * 60 * 1000);
  const gs = useJson<any>(["/api/nfl/game-script"], "/api/nfl/game-script", 30 * 60 * 1000);

  const games = useMemo<GameEdges[]>(() => {
    const lmGames: any[] = lm.data?.games ?? [];
    const defByTeam = new Map<string, any>();
    for (const d of (heat.data?.data ?? []) as any[]) defByTeam.set(d.team, d);
    const wxByKey = new Map<string, any>();
    for (const w of (wx.data?.games ?? []) as any[]) wxByKey.set(`${w.away}@${w.home}`, w);
    const gsByKey = new Map<string, any>();
    for (const g of (gs.data?.games ?? []) as any[]) gsByKey.set(`${g.away}@${g.home}`, g);

    return lmGames.map(g => {
      const key = `${g.away}@${g.home}`;
      const chips: EdgeChip[] = [];

      // Matchup: offense vs. a bottom-5 defense at a position (rank 28–32 = allows the most)
      for (const [off, def] of [[g.away, g.home], [g.home, g.away]] as const) {
        const d = defByTeam.get(def);
        if (!d) continue;
        for (const pos of ["QB", "RB", "WR", "TE"]) {
          const rank = Number(d[pos]);
          if (rank >= 28) {
            const pts = d.ptsAllowed?.[pos];
            chips.push({
              kind: "matchup",
              text: `${off} ${pos}s vs ${def} D (#${rank} of 32)`,
              detail: `${def} allows ${pts != null ? `${pts} PPR pts/gm` : "among the most points"} to ${pos}s`,
              link: `/data-breakdown?module=${POS_MODULE[pos]}`,
              strength: 40 + rank,
            });
          }
        }
      }

      // Weather concerns
      const w = wxByKey.get(key);
      if (w?.hasConcern && !w.isDome) {
        const parts = [
          w.windSpeed >= 12 ? `Wind ${w.windSpeed} mph${w.windGusts ? ` (gusts ${w.windGusts})` : ""}` : null,
          w.precipitation >= 50 ? `${w.precipitation}% ${String(w.condition ?? "rain").toLowerCase()}` : null,
          w.tempF != null && w.tempF <= 32 ? `${w.tempF}°F` : null,
        ].filter(Boolean);
        chips.push({ kind: "weather", text: parts.length ? parts.join(" · ") : "Weather concern", detail: w.bettingNote, link: "/endzone", strength: 60 });
      }

      // Game script: lopsided projected pass rates
      const s = gsByKey.get(key);
      for (const side of [s?.awayScript, s?.homeScript]) {
        if (!side) continue;
        if (side.passRatePct >= 62 || side.passRatePct <= 48) {
          chips.push({
            kind: "script",
            text: `${side.team}: ${side.script} (${side.passRatePct}% pass)`,
            detail: side.snapNote,
            link: "/endzone",
            strength: 30 + Math.abs(side.passRatePct - 55),
          });
        }
      }

      // Sharp money / reverse line movement
      if (g.sharpHeadline) {
        chips.push({
          kind: "sharp",
          text: `${g.sharpHeadline}${g.reverseLineMovement ? " · RLM" : ""}`,
          detail: g.sharpNote,
          link: "/line-movement",
          strength: g.reverseLineMovement ? 70 : 50,
        });
      }

      chips.sort((a, b) => b.strength - a.strength);
      return { key, away: g.away, home: g.home, awayName: g.awayName, homeName: g.homeName, gameTime: g.gameTime, chips };
    }).filter(x => x.chips.length > 0);
  }, [lm.data, heat.data, wx.data, gs.data]);

  /** Look up edges by full team names (as used on Line Movement cards). */
  const byNames = useMemo(() => {
    const m = new Map<string, GameEdges>();
    for (const g of games) if (g.awayName && g.homeName) m.set(`${g.awayName}@${g.homeName}`, g);
    return m;
  }, [games]);

  /** Defense-vs-position grade for a team's opponent this week. */
  const defenseFor = (team: string) => (heat.data?.data ?? []).find((d: any) => d.team === team);

  return { games, byNames, defenseFor, isLoading: lm.isLoading || heat.isLoading };
}
