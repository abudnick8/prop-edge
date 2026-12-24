import { lineDay } from "./line-day";

export interface ScheduledGame {
  id: string;
  sport: string;
  awayTeam: string;
  homeTeam: string;
  gameTime: string | null;
  status: string;
  finalScore?: {away: number; home: number} | null;
}

type Market = Pick<ScheduledGame, "sport" | "awayTeam" | "homeTeam"> & {startTime: string | null};
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// The day-scoped Games feed owns membership. Book times can differ by a few
// minutes; never reuse a quote for the other game of a doubleheader.
export function sharpSchedule<T extends Market>(schedule: ScheduledGame[], markets: T[], date: string, now: number) {
  const used = new Set<T>();
  return schedule.map(game => {
    const start = Date.parse(game.gameTime ?? "");
    const closed = !!game.finalScore || start <= now ||
      /final|live|progress|postpon|cancel|suspend|delay|completed/i.test(game.status);
    const matches = closed ? [] : markets.filter(m => {
      const at = Date.parse(m.startTime ?? "");
      return !used.has(m) && at > now && lineDay(at) === date &&
        Math.abs(at - start) <= 45 * 60000 && m.sport === game.sport &&
        normalize(m.homeTeam) === normalize(game.homeTeam) &&
        normalize(m.awayTeam) === normalize(game.awayTeam);
    });
    const market = matches.length === 1 ? matches[0] : undefined;
    if (market) used.add(market);
    const label = game.finalScore ? `Final · ${game.finalScore.away}–${game.finalScore.home}`
      : /final|completed/i.test(game.status) ? "Final"
      : /postpon|cancel|suspend|delay/i.test(game.status) ? game.status
      : closed ? "Started" : Number.isFinite(start)
        ? new Date(start).toLocaleTimeString("en-US", {timeZone:"America/Chicago", hour:"numeric", minute:"2-digit"}) + " CT"
        : "Time pending";
    return {game, market, label, closed};
  });
}
