import type {
  Matchup,
  MatchupGrade,
  MatchupMetric,
  MatchupSide,
  MatchupSport,
  MatchupVerdict,
} from "@shared/matchup";
import { matchupUnit } from "@shared/matchup";

export type ReviewTone = "supports" | "neutral" | "against" | "context" | "unavailable";

export interface VerdictView {
  tone: ReviewTone;
  word: string;
  summaryText: string;
}

export interface FormattedFactor {
  label: string;
  offense: string;
  defense: string;
  lean: "offense" | "defense" | "even";
}

export interface FormattedSide {
  team: string;
  shortTeam: string;
  oppTeam: string;
  shortOpp: string;
  headline: string;
  offenseText: string;
  defenseText: string;
  expectedText: string | null;
  grade: MatchupGrade | null;
  factors: FormattedFactor[];
}

export interface FormattedProjection {
  awayScore: string;
  homeScore: string;
  scoreLine: string;
  marginLine: string;
  totalLine: string;
}

export interface FormattedSource {
  label: string;
  href: string | null;
}

const ctFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function shortTeamName(name: string): string {
  const clean = name.trim();
  if (!clean) return "";
  const parts = clean.split(/\s+/);
  // Keep multi-word nicknames like "Red Sox", "Blue Jays", "White Sox", "Trail Blazers", "Golden Knights", "Maple Leafs", "Blue Jackets", "Red Wings"
  if (parts.length >= 3) {
    const lastTwo = parts.slice(-2).join(" ");
    if (/^(Red Sox|White Sox|Blue Jays|Trail Blazers|Golden Knights|Maple Leafs|Blue Jackets|Red Wings)$/i.test(lastTwo)) {
      return lastTwo;
    }
  }
  return parts[parts.length - 1] || clean;
}

export function ordinal(rank: number | null | undefined): string | null {
  if (typeof rank !== "number" || !Number.isFinite(rank) || rank < 1) return null;
  const n = Math.round(rank);
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

function fmtNum(v: number | null | undefined, digits = 1): string | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Number(v.toFixed(digits)).toString();
}

export function formatMetric(metric: MatchupMetric | null | undefined): string {
  if (!metric) return "Unavailable";
  const parts: string[] = [];
  const val = fmtNum(metric.value, 2);
  if (val !== null) {
    parts.push(metric.label ? `${val} ${metric.label}` : val);
  }
  const ord = ordinal(metric.rank);
  if (ord !== null) {
    parts.push(metric.of > 0 ? `${ord} of ${metric.of}` : ord);
  }
  return parts.length ? parts.join(" · ") : "Unavailable";
}

export function formatSideComparison(
  side: MatchupSide,
  oppTeam: string,
  sport: MatchupSport,
): FormattedSide {
  const shortTeam = shortTeamName(side.team);
  const shortOpp = shortTeamName(oppTeam);
  const offOrd = ordinal(side.offense?.rank);
  const defOrd = ordinal(side.opposingDefense?.rank);
  const offPart = offOrd ? `${shortTeam} offense (${offOrd})` : `${shortTeam} offense`;
  const defPart = defOrd ? `${shortOpp} defense (${defOrd})` : `${shortOpp} defense`;
  const headline = side.grade ? `${offPart} vs ${defPart}: ${side.grade}` : `${offPart} vs ${defPart}`;

  const expectedVal = fmtNum(side.expected, 1);
  const unit = matchupUnit(sport);
  const expectedText = expectedVal !== null ? `Projected ${expectedVal} ${unit}` : null;

  const factors: FormattedFactor[] = Array.isArray(side.factors)
    ? side.factors
        .filter((f) => f && typeof f.label === "string")
        .map((f) => ({
          label: f.label,
          offense: typeof f.offense === "number" && Number.isFinite(f.offense) ? fmtNum(f.offense, 2) ?? "—" : String(f.offense ?? "—"),
          defense: typeof f.defense === "number" && Number.isFinite(f.defense) ? fmtNum(f.defense, 2) ?? "—" : String(f.defense ?? "—"),
          lean: f.lean === "offense" || f.lean === "defense" ? f.lean : "even",
        }))
    : [];

  return {
    team: side.team,
    shortTeam,
    oppTeam,
    shortOpp,
    headline,
    offenseText: formatMetric(side.offense),
    defenseText: formatMetric(side.opposingDefense),
    expectedText,
    grade: side.grade ?? null,
    factors,
  };
}

export function formatProjection(m: Matchup | null | undefined): FormattedProjection | null {
  if (!m?.projected) return null;
  const { away, home, margin, total } = m.projected;
  if (![away, home, margin, total].every((n) => typeof n === "number" && Number.isFinite(n))) {
    return null;
  }
  const awayShort = shortTeamName(m.away.team);
  const homeShort = shortTeamName(m.home.team);
  const digits = m.sport === "NHL" || m.sport === "MLB" ? 2 : 1;
  const awayScore = away.toFixed(digits);
  const homeScore = home.toFixed(digits);
  const unit = matchupUnit(m.sport);
  // Contract: projected.margin = HOME minus AWAY.
  const absMargin = Math.abs(margin);
  const marginLine =
    absMargin < 0.005
      ? `Even (${(0).toFixed(digits)})`
      : margin > 0
        ? `${homeShort} +${absMargin.toFixed(digits)}`
        : `${awayShort} +${absMargin.toFixed(digits)}`;

  return {
    awayScore,
    homeScore,
    scoreLine: `${awayShort} ${awayScore} – ${homeShort} ${homeScore}`,
    marginLine,
    totalLine: `${total.toFixed(digits)} ${unit}`,
  };
}

export function formatGamesSampled(m: Matchup | null | undefined): string | null {
  if (!m?.games) return null;
  const awayG = m.games.away;
  const homeG = m.games.home;
  if (!Number.isFinite(awayG) || !Number.isFinite(homeG)) return null;
  return `${shortTeamName(m.away.team)} ${awayG}g · ${shortTeamName(m.home.team)} ${homeG}g`;
}

export function formatAsOf(asOf: string | null | undefined): string | null {
  if (!asOf) return null;
  const ms = Date.parse(asOf);
  if (!Number.isFinite(ms)) return null;
  return `${ctFormatter.format(ms)} CT`;
}

export function friendlySourceName(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("nflverse")) return "nflverse";
  if (lower.includes("espn")) return "ESPN";
  if (lower.includes("nhle.com") || lower.includes("nhl.com")) return "NHL.com";
  if (lower.includes("mlb.com")) return "MLB.com";
  if (/^https?:\/\//i.test(raw)) {
    try {
      return new URL(raw).hostname.replace(/^www\./i, "");
    } catch {
      return raw;
    }
  }
  return raw;
}

export function formatSources(sources: string[] | null | undefined): FormattedSource[] {
  if (!Array.isArray(sources) || !sources.length) return [];
  const seenLabels = new Set<string>();
  const out: FormattedSource[] = [];
  for (const raw of sources) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const label = friendlySourceName(trimmed);
    const key = label.toLowerCase();
    if (seenLabels.has(key)) continue;
    seenLabels.add(key);
    const href = /^https?:\/\//i.test(trimmed) ? trimmed : null;
    out.push({ label, href });
  }
  return out;
}

/**
 * Display-only verdict view. Reads verdict and text directly from backend matchupDecision
 * and NEVER recomputes thresholds client-side.
 */
export function resolveVerdictView(
  decision?: MatchupVerdict | null,
  matchup?: Matchup | null,
  opts?: { isProp?: boolean; unavailableNote?: string },
): VerdictView {
  if (decision) {
    switch (decision.verdict) {
      case "supports":
        return { tone: "supports", word: "Supports", summaryText: decision.text };
      case "against":
        return { tone: "against", word: "Against", summaryText: decision.text };
      case "neutral":
        return { tone: "neutral", word: "No clear edge", summaryText: decision.text };
      case "unavailable":
      default:
        if (opts?.isProp && matchup?.status === "ok") {
          return {
            tone: "context",
            word: "Team context only",
            summaryText: decision.text || "Team scoring is context only, not a player projection.",
          };
        }
        return {
          tone: "unavailable",
          word: "Not available",
          summaryText: decision.text || matchup?.note || opts?.unavailableNote || "Offense vs defense comparison is not available.",
        };
    }
  }

  if (opts?.isProp) {
    if (matchup?.status === "ok") {
      return {
        tone: "context",
        word: "Team context only",
        summaryText: "Team scoring is context only, not a player projection.",
      };
    }
    return {
      tone: "unavailable",
      word: "Not available",
      summaryText: matchup?.note || opts?.unavailableNote || "Team scoring is context only, not a player projection.",
    };
  }

  if (matchup?.status === "ok") {
    const proj = formatProjection(matchup);
    return {
      tone: "context",
      word: "Available",
      summaryText: proj
        ? `Projected ${proj.scoreLine} (total ${proj.totalLine}).`
        : "Pregame offense vs defense comparison available.",
    };
  }

  if (matchup?.status === "limited") {
    return {
      tone: "unavailable",
      word: "Not available",
      summaryText: matchup.note || "Limited sample size. Not enough games for a reliable matchup comparison.",
    };
  }

  return {
    tone: "unavailable",
    word: "Not available",
    summaryText: matchup?.note || opts?.unavailableNote || "Offense vs defense comparison is not available.",
  };
}

export function hasUnitDetails(matchup?: Matchup | null): boolean {
  if (!matchup) return false;
  if (matchup.status === "unavailable") return false;
  const sideHasData = (s?: MatchupSide) =>
    Boolean(
      s &&
        (s.offense?.value != null ||
          s.offense?.rank != null ||
          s.opposingDefense?.value != null ||
          s.opposingDefense?.rank != null ||
          s.expected != null),
    );
  return sideHasData(matchup.away) || sideHasData(matchup.home);
}
