import type { Bet } from "@shared/schema";

type Market = Pick<Bet, "title" | "line" | "betType" | "teamStats" | "overOdds" | "underOdds">;

// A market is not a locked Best Bet. Never infer a team or side from the
// cheaper quote, or pair the best price from another book with this line.
export function marketRow(bet: Market) {
  const tagged = bet.title.match(/^\[TAKE (OVER|UNDER)\s+([+-]?[\d.]+)\s+@\s*([+-]?\d+)\]\s*/i);
  const side = String(bet.teamStats?.pickSide ?? tagged?.[1] ?? "").toUpperCase();
  const prop = bet.betType === "player_prop" && (side === "OVER" || side === "UNDER");
  const line = bet.line ?? (tagged ? Number(tagged[2]) : null);
  const conflict = prop && tagged && (side !== tagged[1].toUpperCase() || line !== Number(tagged[2]) ||
    (bet.teamStats?.pickedOdds != null && bet.teamStats.pickedOdds !== Number(tagged[3])));
  const price = bet.teamStats?.pickedOdds ?? (tagged ? Number(tagged[3]) : null)
    ?? (side === "OVER" ? bet.overOdds : side === "UNDER" ? bet.underOdds : null);
  const validPrice = typeof price === "number" && Number.isFinite(price) && Math.abs(price) >= 100;
  if (conflict) return { title: bet.title, selection: "", price: "", warning: "Conflicting terms. Check the source." };
  if (prop) {
    return {
      title: tagged ? bet.title.slice(tagged[0].length) : bet.title,
      selection: Number.isFinite(line) ? `${side} ${line}` : side,
      price: validPrice ? (price > 0 ? "+" : "") + price : "",
      warning: !Number.isFinite(line) ? "Line unavailable" : !validPrice ? "Price unavailable" : "",
    };
  }
  // Team totals, spreads and moneylines can carry both teams' prices.
  // Only separate an explicit selection price, keeping the full team name.
  const suffix = bet.title.match(/\s+\(([+-]\d{3,})\)$/);
  return {
    title: suffix ? bet.title.slice(0, -suffix[0].length) : bet.title,
    selection: "", price: suffix?.[1] ?? "", warning: "",
  };
}
