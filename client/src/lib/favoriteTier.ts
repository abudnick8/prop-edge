import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/**
 * Moneyline favorite price bands. Graded on the last 7 days of completed games
 * (records come live from /api/line-movement/analytics so they keep updating):
 *  - "value":    -150 to -199 favorites (non-NHL), the best-hitting band
 *  - "nhl":      any NHL moneyline favorite
 *  - "coinflip": -101 to -149 favorites (non-NHL), roughly 50/50
 *  - "heavy":    -200 or shorter, wins often but the price eats the profit
 */
export type FavBand = "value" | "nhl" | "coinflip" | "heavy";

export interface FavPick {
  side: "away" | "home";
  team: string;
  odds: number;
  band: FavBand;
}

type LineLike = {
  sport?: string | null;
  awayTeam: string;
  homeTeam: string;
  moneyline?: { awayCurrent?: number | null; homeCurrent?: number | null; awayOpen?: number | null; homeOpen?: number | null } | null;
};

export function favBandFor(sport: string | null | undefined, odds: number): FavBand | null {
  if (!Number.isFinite(odds) || odds > -101) return null;
  if (String(sport ?? "").toUpperCase() === "NHL") return "nhl";
  if (odds <= -200) return "heavy";
  if (odds <= -150) return "value";
  return "coinflip";
}

/** The moneyline favorite for a game using current odds (falls back to the open). */
export function mlFavorite(game: LineLike): FavPick | null {
  const ml = game.moneyline ?? {};
  const a = ml.awayCurrent ?? ml.awayOpen;
  const h = ml.homeCurrent ?? ml.homeOpen;
  if (a == null || h == null) return null;
  const side: "away" | "home" = a < h ? "away" : "home";
  const odds = side === "away" ? a : h;
  const band = favBandFor(game.sport, odds);
  if (!band) return null;
  return { side, team: side === "away" ? game.awayTeam : game.homeTeam, odds, band };
}

export const FAV_BAND_META: Record<FavBand, { label: string; short: string; icon: string; color: string; bg: string; bet: boolean }> = {
  value:    { label: "Value Favorite (-150 to -199)", short: "Value Fav", icon: "⭐", color: "#15803D", bg: "rgba(21,128,61,0.10)", bet: true },
  nhl:      { label: "NHL Favorite",                  short: "NHL Fav",   icon: "⭐", color: "#15803D", bg: "rgba(21,128,61,0.10)", bet: true },
  coinflip: { label: "Coin Flip (-101 to -149)",      short: "Coin Flip", icon: "🪙", color: "#B45309", bg: "rgba(180,83,9,0.10)",  bet: false },
  heavy:    { label: "Heavy Chalk (-200+)",           short: "Heavy Chalk", icon: "⚖️", color: "#475569", bg: "rgba(71,85,105,0.10)", bet: false },
};

export interface BandRecord { w: number; l: number; pct: number | null }
export interface FavBandRecords {
  bands: Record<FavBand, BandRecord>;
  sharp: BandRecord;
  days: number;
  loaded: boolean;
}

const emptyRec = (): BandRecord => ({ w: 0, l: 0, pct: null });

/** Live 7-day records for each favorite band plus raw sharp-signal record. */
export function useFavBandRecords(): FavBandRecords {
  const { data } = useQuery<{ days: number; games: any[] }>({
    queryKey: ["/api/line-movement/analytics", 7],
    queryFn: () => apiRequest("GET", "/api/line-movement/analytics?days=7").then(r => r.json()),
    staleTime: 15 * 60 * 1000,
  });
  return useMemo(() => {
    const bands: Record<FavBand, BandRecord> = { value: emptyRec(), nhl: emptyRec(), coinflip: emptyRec(), heavy: emptyRec() };
    const sharp = emptyRec();
    for (const g of data?.games ?? []) {
      const gr = g?.grading;
      if (!gr) continue;
      const fav = mlFavorite(g);
      if (fav && (gr.mlResult === "away" || gr.mlResult === "home")) {
        const r = bands[fav.band];
        if (gr.mlResult === fav.side) r.w++; else r.l++;
      }
      for (const k of ["spreadSharpWon", "totalSharpWon", "mlSharpWon"]) {
        if (gr[k] === true) sharp.w++;
        else if (gr[k] === false) sharp.l++;
      }
    }
    const fin = (r: BandRecord) => { const n = r.w + r.l; r.pct = n ? Math.round((r.w / n) * 100) : null; };
    Object.values(bands).forEach(fin);
    fin(sharp);
    return { bands, sharp, days: data?.days ?? 7, loaded: !!data };
  }, [data]);
}

export const fmtRec = (r: BandRecord | undefined) =>
  r && r.w + r.l > 0 ? `${r.w}-${r.l} (${r.pct}%)` : "no graded games yet";
