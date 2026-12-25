export const labs = {
  bts: "Beat the Streak", moneyball: "Moneyball", streak: "CIQ Streak",
  teams: "Team wins", pod: "Pick of the Day",
};
export type Lab = keyof typeof labs;

export function baseballSource(lab: Lab, archive: boolean) {
  if (lab === "teams") return "/api/mlb/team-wins-today";
  if (lab === "pod") return "/api/mlb/pick-of-day";
  if (lab === "streak") return "/api/bts/ciq-streak";
  return archive ? "/api/bts-history" : "/api/bts-picks";
}

export type Card = {
  name?: string; team?: string; playerId?: number | string;
  hitProbability?: number; hits?: number; ab?: number;
  snapshot?: Card; _mbExtraSlot?: boolean;
  stats?: { avg7?: number; avg14?: number; avgSeason?: number; xba?: number };
  lineupSlot?: number; lineupSource?: string; isScratched?: boolean;
  opponentPitcher?: { name?: string }; pitcherStats?: { era?: number };
  topDrivers?: { name: string; label?: string }[];
  pickTeam?: string; oppTeam?: string; pickML?: number;
  expectedRuns?: { pickRpg?: number; oppRpg?: number };
  winnerScore?: number; reasons?: string[];
  edgeDrivers?: { name: string; gap: number }[]; finalScore?: string;
  result?: string; grade?: string; score?: number; mbGrade?: string; mbScore?: number;
  lockedAt?: string; gradedAt?: string; slot?: string;
};
type Entry = {
  date?: string; picks?: Card[]; mbPicks?: Card[]; result?: string;
  primary?: Card | null; runnerUp?: Card | null; pick1?: Card | null; pick2?: Card | null;
  isDouble?: boolean; streakBefore?: number; streakAfter?: number;
};
export type BaseballFeed = Entry & {
  error?:string;
  days?: Entry[]; history?: Entry[] | Record<string, Entry>; today?: Entry | null;
  currentStreak?: number; bestStreak?: number; goal?: number;
};

function cards(lab: Lab, entry: Entry, archive: boolean): Card[] {
  const picks = Array.isArray(entry.picks) ? entry.picks : [];
  if (lab === "streak") return picks;
  if (lab === "teams" || lab === "pod") {
    const keys = lab === "teams" ? ["pick1","pick2"] as const : ["primary","runnerUp"] as const;
    return keys.flatMap(key => {
      const card = entry[key];
      return card?.pickTeam ? [{...card, slot: key === "runnerUp" ? "Runner-up" : key}] : [];
    });
  }
  if (archive) return picks
    .filter(p => (p.snapshot?._mbExtraSlot === true) === (lab === "moneyball"))
    .map(p => ({...p.snapshot, ...p}));
  const extra = Array.isArray(entry.mbPicks) ? entry.mbPicks : [];
  if (lab === "moneyball") return extra;
  return picks.filter(p => !p._mbExtraSlot && !extra.some(m =>
    p.playerId != null && String(p.playerId) === String(m.playerId)));
}

/** Dates are CT calendar keys, never UTC instants. Never substitute yesterday for today. */
export function baseballDays(feed: BaseballFeed, lab: Lab, today: string, archive: boolean) {
  const history = feed.history;
  const teamHistory = history && !Array.isArray(history) ? history : {};
  let entries: Entry[];
  if (lab === "teams" || lab === "pod") {
    // Today's saved record, when present, carries grades and may differ from a refreshed slate.
    entries = Object.keys(teamHistory).map(date => ({...teamHistory[date], date}));
    if (!archive && !teamHistory[today]) entries = [feed];
  } else if (lab === "streak") {
    entries = Array.isArray(history) ? history : [];
    if (!archive && feed.today?.date === today) entries = [feed.today];
  } else {
    entries = archive ? feed.days ?? [] : [feed];
  }
  return entries.flatMap(entry => {
    const date = entry?.date;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(archive ? date < today : date === today)) return [];
    const rows = cards(lab, entry, archive);
    return rows.length ? [{date, rows, entry}] : [];
  }).sort((a,b) => b.date.localeCompare(a.date));
}

export function recordOf(rows: Card[]) {
  const wins = rows.filter(p => p.result === "win").length;
  const losses = rows.filter(p => p.result === "loss").length;
  return { wins, losses, rate: wins + losses ? Math.round(100 * wins / (wins + losses)) : null };
}
