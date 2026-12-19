/** Pure helpers that turn a pick and today's game data into chart-ready reasoning. Display only: never changes a pick. */

export type Side = "away" | "home" | "over" | "under";
export type SplitMarket = "spread" | "total" | "ml";

export interface SplitGame {
  id: string;
  awayTeam: string;
  homeTeam: string;
  spread: { open: number | null; current: number | null; awayPublic?: number | null; awayMoney?: number | null; homePublic?: number | null; homeMoney?: number | null };
  total: { open: number | null; current: number | null; overPublic?: number | null; overMoney?: number | null; underPublic?: number | null; underMoney?: number | null };
  moneyline: { awayOpen: number | null; awayCurrent: number | null; homeOpen: number | null; homeCurrent: number | null; awayPublic?: number | null; awayMoney?: number | null; homePublic?: number | null; homeMoney?: number | null };
}

export interface SplitRow { side: Side; label: string; tickets: number | null; money: number | null }

const nick = (team: string) => team.split(" ").pop() || team;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Tickets and money for both sides of one market. Null when the market has no split data. */
export function splitRows(game: SplitGame, market: SplitMarket): SplitRow[] | null {
  const rows: SplitRow[] = market === "total"
    ? [
        { side: "over", label: "Over", tickets: num(game.total.overPublic), money: num(game.total.overMoney) },
        { side: "under", label: "Under", tickets: num(game.total.underPublic), money: num(game.total.underMoney) },
      ]
    : (["away", "home"] as const).map(side => {
        const src = market === "spread" ? game.spread : game.moneyline;
        return {
          side,
          label: nick(side === "away" ? game.awayTeam : game.homeTeam),
          tickets: num(side === "away" ? src.awayPublic : src.homePublic),
          money: num(side === "away" ? src.awayMoney : src.homeMoney),
        };
      });
  return rows.some(r => r.tickets != null || r.money != null) ? rows : null;
}

/** One plain sentence about where the money is compared with the tickets. */
export function splitSentence(rows: SplitRow[]): string {
  const withBoth = rows.filter(r => r.tickets != null && r.money != null) as (SplitRow & { tickets: number; money: number })[];
  if (!withBoth.length) return "Only partial split data is posted for this market.";
  const top = [...withBoth].sort((a, b) => (b.money - b.tickets) - (a.money - a.tickets))[0];
  const gap = top.money - top.tickets;
  if (gap >= 10) return `${top.label} has ${top.money}% of the money from ${top.tickets}% of the bets, so bigger bettors lean ${top.label}.`;
  const fav = [...withBoth].sort((a, b) => b.tickets - a.tickets)[0];
  return `Money and tickets roughly agree. ${fav.label} is the more popular side at ${fav.tickets}% of bets.`;
}

/** Opening and current number for the picked side, as display strings plus a short sentence. */
export function lineMove(game: SplitGame, market: SplitMarket, side: Side): { open: number | null; now: number | null; text: string } | null {
  let open: number | null = null;
  let now: number | null = null;
  if (market === "total") { open = num(game.total.open); now = num(game.total.current); }
  else if (market === "spread") {
    const flip = side === "home" ? -1 : 1;
    open = num(game.spread.open) == null ? null : (game.spread.open as number) * flip;
    now = num(game.spread.current) == null ? null : (game.spread.current as number) * flip;
  } else {
    open = num(side === "home" ? game.moneyline.homeOpen : game.moneyline.awayOpen);
    now = num(side === "home" ? game.moneyline.homeCurrent : game.moneyline.awayCurrent);
  }
  if (open == null && now == null) return null;
  const fmt = (n: number | null) => n == null ? "n/a" : market === "total" ? `${n}` : n > 0 ? `+${n}` : n === 0 ? "PK" : `${n}`;
  const text = open == null || now == null || open === now
    ? `The number has held at ${fmt(now ?? open)} since it opened.`
    : `Opened at ${fmt(open)}, now ${fmt(now)}.`;
  return { open, now, text };
}

/** Recent game values from a reason like "Last 5: 56, 12, 0, 24, 0". Oldest first is not assumed; order is as written. */
export function parseLastGames(reasons: string[]): number[] | null {
  for (const r of reasons) {
    const m = /Last\s+\d+:\s*([-\d.,\s]+)/i.exec(r);
    if (m) {
      const vals = m[1].split(",").map(s => Number(s.trim())).filter(n => Number.isFinite(n));
      if (vals.length) return vals;
    }
  }
  return null;
}

/** Wins and losses from a record string like "Archive 88-84 · +24.1u" or "ML record 10-4". */
export function parseRecord(record?: string): { w: number; l: number; pct: number } | null {
  if (!record) return null;
  const m = /(\d+)-(\d+)/.exec(record);
  if (!m) return null;
  const w = Number(m[1]);
  const l = Number(m[2]);
  if (w + l === 0) return null;
  return { w, l, pct: Math.round((w / (w + l)) * 1000) / 10 };
}

/** Break-even win rate for American odds, in percent. */
export function breakEven(odds?: string | number | null): number | null {
  const n = typeof odds === "number" ? odds : odds == null ? NaN : Number(String(odds).replace("+", ""));
  if (!Number.isFinite(n) || n === 0) return null;
  const p = n > 0 ? 100 / (n + 100) : -n / (-n + 100);
  return Math.round(p * 1000) / 10;
}

/** Which side a team pick is on, read from the server's grading info. */
export function pickTarget(grade?: Record<string, any>): { gameId: string; market: SplitMarket; side: Side } | null {
  if (!grade || grade.kind !== "team" || typeof grade.gameId !== "string") return null;
  const market = grade.market === "ml" || grade.market === "spread" || grade.market === "total" ? grade.market : null;
  const side = ["away", "home", "over", "under"].includes(grade.side) ? grade.side as Side : null;
  return market && side ? { gameId: grade.gameId, market, side } : null;
}
