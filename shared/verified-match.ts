import { signedPct } from "./strategy-evidence";
export interface VerifiedMatchInput {
  sport: string;
  awayTeam: string;
  homeTeam: string;
  spreadCurrent?: number | null;
  spreadAwayTix?: number | null;
  spreadHomeTix?: number | null;
  mlAwayOdds?: number | null;
  mlHomeOdds?: number | null;
  mlAwayTix?: number | null;
  mlHomeTix?: number | null;
  mlAwayMoney?: number | null;
  mlHomeMoney?: number | null;
  overTix?: number | null;
  underTix?: number | null;
  overMoney?: number | null;
  underMoney?: number | null;
}

export interface VerifiedMatchHit {
  id: string;
  label: string;
  detail: string;
}

export function matchVerifiedStrategies(
  input: VerifiedMatchInput,
  strategies?: Array<{ id: string; roi: number; n?: number }>,
): VerifiedMatchHit[] {
  const spKey = (input.sport ?? "").toLowerCase();
  if (!["nfl", "nba", "nhl", "mlb"].includes(spKey)) return [];

  const awayShort = input.awayTeam.split(" ").pop() || input.awayTeam;
  const homeShort = input.homeTeam.split(" ").pop() || input.homeTeam;
  const strats = strategies ?? [];
  const roiOf = (id: string) => {
    const s = strats.find(x => x.id === id);
    // Archive ROI is in-sample and graded on unverified closes; print the real sign and sample.
    return s ? ` (${signedPct(s.roi)} archive ROI${s.n ? `, n=${s.n}` : ""})` : "";
  };

  const matches: VerifiedMatchHit[] = [];

  // 1. NHL Puck Line: Follow >=75% Public
  if (spKey === "nhl") {
    if (input.spreadAwayTix != null && input.spreadAwayTix >= 75) {
      matches.push({ id: "nhl-puck-follow75", label: `${awayShort} Puck Line (${input.spreadAwayTix}% tix)`, detail: `NHL Follow ≥75%${roiOf("nhl-puck-follow75")}` });
    } else if (input.spreadHomeTix != null && input.spreadHomeTix >= 75) {
      matches.push({ id: "nhl-puck-follow75", label: `${homeShort} Puck Line (${input.spreadHomeTix}% tix)`, detail: `NHL Follow ≥75%${roiOf("nhl-puck-follow75")}` });
    }
  }

  // 2. NFL or NBA ML: Sharp Handle Gap >= +15% (-220 to +220)
  if (spKey === "nfl" || spKey === "nba") {
    const id = spKey === "nfl" ? "nfl-ml-sharp15" : "nba-ml-sharp15";
    if (input.mlAwayTix != null && input.mlAwayMoney != null && input.mlAwayMoney - input.mlAwayTix >= 15 && input.mlAwayOdds != null && input.mlAwayOdds >= -220 && input.mlAwayOdds <= 220) {
      matches.push({ id, label: `${awayShort} ML (+${input.mlAwayMoney - input.mlAwayTix}% $ gap)`, detail: `${spKey.toUpperCase()} Sharp ML${roiOf(id)}` });
    } else if (input.mlHomeTix != null && input.mlHomeMoney != null && input.mlHomeMoney - input.mlHomeTix >= 15 && input.mlHomeOdds != null && input.mlHomeOdds >= -220 && input.mlHomeOdds <= 220) {
      matches.push({ id, label: `${homeShort} ML (+${input.mlHomeMoney - input.mlHomeTix}% $ gap)`, detail: `${spKey.toUpperCase()} Sharp ML${roiOf(id)}` });
    }
  }

  // 3. All Sports Total: Contrarian Sharp (<=45% Tix, >=+20% $ Gap)
  if (input.overTix != null && input.overMoney != null && input.overTix <= 45 && input.overMoney - input.overTix >= 20) {
    matches.push({ id: "all-tot-contrarian-sharp20", label: `Over (${input.overTix}% tix / ${input.overMoney}% $)`, detail: `Contrarian Sharp Total${roiOf("all-tot-contrarian-sharp20")}` });
  } else if (input.underTix != null && input.underMoney != null && input.underTix <= 45 && input.underMoney - input.underTix >= 20) {
    matches.push({ id: "all-tot-contrarian-sharp20", label: `Under (${input.underTix}% tix / ${input.underMoney}% $)`, detail: `Contrarian Sharp Total${roiOf("all-tot-contrarian-sharp20")}` });
  }

  // 4. NFL ML: Follow >=80% Public Moderate Fav (-105 to -220)
  if (spKey === "nfl") {
    if (input.mlAwayTix != null && input.mlAwayTix >= 80 && input.mlAwayOdds != null && input.mlAwayOdds >= -220 && input.mlAwayOdds <= -105) {
      matches.push({ id: "nfl-ml-fav80", label: `${awayShort} ML (${input.mlAwayTix}% tix)`, detail: `NFL Public Mod Fav${roiOf("nfl-ml-fav80")}` });
    } else if (input.mlHomeTix != null && input.mlHomeTix >= 80 && input.mlHomeOdds != null && input.mlHomeOdds >= -220 && input.mlHomeOdds <= -105) {
      matches.push({ id: "nfl-ml-fav80", label: `${homeShort} ML (${input.mlHomeTix}% tix)`, detail: `NFL Public Mod Fav${roiOf("nfl-ml-fav80")}` });
    }
  }

  // 5. NBA Spread: Fade >=70% Public Underdog -> Take Fav
  // spreadCurrent is the AWAY side's line: > 0 means the away team is the underdog.
  if (spKey === "nba" && input.spreadCurrent != null) {
    if (input.spreadAwayTix != null && input.spreadAwayTix >= 70 && input.spreadCurrent > 0) {
      matches.push({ id: "nba-sp-fade-dog70", label: `${homeShort} ATS (fade ${input.spreadAwayTix}% dog)`, detail: `NBA Fade Public Dog${roiOf("nba-sp-fade-dog70")}` });
    } else if (input.spreadHomeTix != null && input.spreadHomeTix >= 70 && input.spreadCurrent < 0) {
      matches.push({ id: "nba-sp-fade-dog70", label: `${awayShort} ATS (fade ${input.spreadHomeTix}% dog)`, detail: `NBA Fade Public Dog${roiOf("nba-sp-fade-dog70")}` });
    }
  }

  // 6. NFL Total: Fade >=80% Public Under -> Bet Over
  if (spKey === "nfl" && input.underTix != null && input.underTix >= 80) {
    matches.push({ id: "nfl-tot-fade-under80", label: `Over (fade ${input.underTix}% Under)`, detail: `NFL Fade Public Under${roiOf("nfl-tot-fade-under80")}` });
  }

  return matches;
}
