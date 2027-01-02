import type {HuntBacktest,HuntMetrics,HuntBracket,HuntIdeaView,HuntReport} from "../../../shared/hunt-api";
export type {HuntBacktest,HuntMetrics,HuntBracket,HuntIdeaView,HuntReport} from "../../../shared/hunt-api";
export type HuntBracketMatch=HuntBracket["matches"][number];
export type HuntSurprise=HuntReport["surprises"][number];
type HuntEntry=HuntIdeaView["entries"][number];

export const EMPTY_DASH = "–";

export type HuntAction = "approve_ticket" | "fund" | "raise_risk" | "stop" | "resume" | "start_tournament";
export type HuntTarget = Pick<HuntIdeaView,"id"|"version"> & {nextRiskPct?:number|null};

export interface HuntEventBody {
  action: HuntAction;
  id?: string;
  version?: number;
  riskPct?: number;
  note?: string;
}

export const HUNT_GRADED_TARGET = 110;

export const FUNNEL_STAGES: { key: string; fallbackKey?: string; label: string }[] = [
  { key: "Inbox", label: "Ideas" },
  { key: "Collecting", fallbackKey: "Premortem", label: "Collecting" },
  { key: "Test", label: "Test" },
  { key: "Ticket", label: "Ticket" },
  { key: "Tournament", label: "Tournament" },
  { key: "Funded", label: "Funded on paper" },
];

const moneyFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const ctDateFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function formatPct(v: number | null | undefined, signed = false): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return EMPTY_DASH;
  const prefix = signed && v > 0 ? "+" : "";
  return `${prefix}${v.toFixed(1)}%`;
}

export function formatPf(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return EMPTY_DASH;
  return v.toFixed(2);
}

export function formatClv(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return EMPTY_DASH;
  const prefix = v > 0 ? "+" : "";
  return `${prefix}${v.toFixed(2)} pts`;
}

export function formatDrawdown(metrics: HuntMetrics | null | undefined): string {
  if (!metrics || gradedCount(metrics) === 0) return EMPTY_DASH;
  if (typeof metrics.drawdownPct === "number" && Number.isFinite(metrics.drawdownPct)) {
    return `${metrics.drawdownPct.toFixed(1)}%`;
  }
  if (typeof metrics.maxDrawdown === "number" && Number.isFinite(metrics.maxDrawdown)) {
    return `${metrics.maxDrawdown.toFixed(2)}u`;
  }
  return EMPTY_DASH;
}

export function formatRecord(m: HuntMetrics | null | undefined): string {
  if (!m) return "0-0-0";
  return `${m.w}-${m.l}-${m.p}`;
}

function formatUnits(v: number): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
}

export function formatBacktest(b: HuntBacktest) {
  const tone: "LEAN" | "WATCH" | "PASS" =
    b.result === "Passed" ? "LEAN" : b.result === "Did not pass" ? "WATCH" : "PASS";
  return {
    ruleLabel: b.rule + (b.live ? " (the live rule)" : " (stricter version)"),
    record: `${b.w}-${b.l}`,
    winRate: formatPct((b.w / (b.w + b.l)) * 100),
    needed: formatPct(b.needed),
    units: formatUnits(b.units),
    worseUnits: formatUnits(b.worseUnits),
    tone,
  };
}

export function formatMoney(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return EMPTY_DASH;
  return moneyFmt.format(v);
}

export function formatStamp(iso: string | null | undefined): string {
  if (!iso) return EMPTY_DASH;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return `${ctDateFmt.format(ms)} CT`;
}

export function formatScore(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "TBD";
  const prefix = v > 0 ? "+" : "";
  return `${prefix}${v.toFixed(2)}`;
}

export function gradedCount(m: HuntMetrics | null | undefined): number {
  if (!m) return 0;
  if (typeof m.bets === "number" && Number.isFinite(m.bets) && m.bets >= 0) return m.bets;
  return Math.max(0, (m.w || 0) + (m.l || 0) + (m.p || 0));
}

export function progressPct(graded: number, target = HUNT_GRADED_TARGET): number {
  if (target <= 0 || !Number.isFinite(graded) || graded <= 0) return 0;
  return Math.min(100, Math.round((graded / target) * 100));
}

export function filterIdeasBySport(ideas: HuntIdeaView[], sport: string): HuntIdeaView[] {
  if (!sport || sport === "All") return ideas;
  const target = sport.trim().toLowerCase();
  return ideas.filter((idea) => idea.sport.trim().toLowerCase() === target);
}

export function groupBracketRounds(bracket: HuntBracket | null | undefined): {
  quarterfinals: HuntBracketMatch[];
  semifinals: HuntBracketMatch[];
  other: HuntBracketMatch[];
} {
  const quarterfinals: HuntBracketMatch[] = [];
  const semifinals: HuntBracketMatch[] = [];
  const other: HuntBracketMatch[] = [];
  if (!bracket?.matches?.length) return { quarterfinals, semifinals, other };
  for (const m of bracket.matches) {
    const r = (m.round || "").toLowerCase();
    if (r.includes("quarter") || r === "qf") {
      quarterfinals.push(m);
    } else if (r.includes("semi") || r === "sf") {
      semifinals.push(m);
    } else {
      other.push(m);
    }
  }
  return { quarterfinals, semifinals, other };
}

export function entryBadgeState(result: HuntEntry["result"]): "LEAN" | "PASS" | "WATCH" | "" {
  const up = (result || "").toUpperCase();
  if (up === "WIN") return "LEAN";
  if (up === "LOSS") return "PASS";
  if (up === "PUSH") return "WATCH";
  return "";
}

export function entryBadgeLabel(result: HuntEntry["result"]): string {
  const up = (result || "").toUpperCase();
  if (up === "WIN" || up === "LOSS" || up === "PUSH" || up === "VOID") return up;
  return "Pending";
}

export function stageTone(stage: string): "LEAN" | "WATCH" | "PASS" | "" {
  const low = (stage || "").toLowerCase();
  if (low.includes("pause") || low.includes("stop") || low.includes("reject")) return "PASS";
  if (low.includes("needs owner") || low.includes("collect") || low.includes("premortem") || low.includes("test") || low.includes("study")) return "WATCH";
  if (low.includes("fund") || low.includes("approved") || low.includes("tournament") || low.includes("finalist") || low.includes("ticket")) return "LEAN";
  return "";
}

export function buildHuntEventBody(
  action: HuntAction,
  idea?: HuntTarget | null,
  note?: string,
): HuntEventBody {
  const body: HuntEventBody = { action };
  if (action === "approve_ticket" || action === "fund" || action === "raise_risk") {
    if (!idea?.id || typeof idea.version !== "number") {
      throw new Error(`Action ${action} requires idea id and version.`);
    }
    body.id = idea.id;
    body.version = idea.version;
    if (action === "raise_risk") {
      if (idea.nextRiskPct !== 0.4 && idea.nextRiskPct !== 0.5) throw new Error("Choose the paper risk level.");
      body.riskPct = idea.nextRiskPct;
    }
  }
  if (note && note.trim()) {
    body.note = note.trim();
  }
  return body;
}

export function resolveIdeaName(idOrName: string | null, ideas: HuntIdeaView[]): string {
  if (!idOrName) return "Open slot";
  const match = ideas.find((x) => x.id === idOrName || x.id+":"+x.version===idOrName);
  return match ? match.name : /:\d+$/.test(idOrName) ? "Archived idea" : idOrName;
}

const SURPRISE_LABELS: Record<string, string> = {
  "unpicked move": "Big move with no idea on it",
  "adverse close": "Price moved against a pick",
  "favorite upset": "Heavy favorite lost",
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const TWO_WORD_NICKNAMES = [
  "Red Sox", "White Sox", "Blue Jays", "Golden Knights",
  "Red Wings", "Maple Leafs", "Trail Blazers", "Blue Jackets",
];

export function plainSurpriseType(type: string): string {
  const key = (type || "").trim().toLowerCase();
  return SURPRISE_LABELS[key] ?? type;
}

export function formatShortDay(day: string | null | undefined): string {
  if (!day) return EMPTY_DASH;
  const m = day.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const monthIdx = Number(m[2]) - 1;
    const dayNum = Number(m[3]);
    if (monthIdx >= 0 && monthIdx < 12 && dayNum >= 1 && dayNum <= 31) {
      return `${SHORT_MONTHS[monthIdx]} ${dayNum}`;
    }
  }
  const ms = Date.parse(day);
  if (Number.isFinite(ms)) {
    const d = new Date(ms);
    return `${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }
  return day;
}

function teamNickname(fullName: string): string {
  const clean = fullName.trim();
  for (const nick of TWO_WORD_NICKNAMES) {
    if (clean.endsWith(nick)) return nick;
  }
  const parts = clean.split(/\s+/);
  return parts[parts.length - 1] || clean;
}

function possessive(name: string): string {
  return name.endsWith("s") || name.endsWith("S") ? `${name}'` : `${name}'s`;
}

function wordCount(n: number): string {
  return n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n);
}

function checkpointPhrase(checkpoint: string, isoTime?: string, compareIso?: string): string {
  const cp = checkpoint.trim().toLowerCase();
  if (cp === "close") return "at the close";
  if (cp === "morning") return "in the morning";
  if (cp === "t1") return "1 hour out";
  if (cp === "t6") return "6 hours out";
  if (cp === "t24") return "24 hours out";
  if (cp === "early" && isoTime && compareIso) {
    const t1 = Date.parse(isoTime);
    const t2 = Date.parse(compareIso);
    if (Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1) {
      const hours = Math.round((t2 - t1) / 3600000);
      if (hours >= 36) {
        const days = Math.round((t2 - t1) / 86400000);
        return `${wordCount(days)} ${days === 1 ? "day" : "days"} out`;
      }
      if (hours >= 1) {
        return `${wordCount(hours)} ${hours === 1 ? "hour" : "hours"} out`;
      }
    }
    return "early";
  }
  return cp || "earlier";
}

function parseEvidenceParts(evidence: string): { sport: string | null; matchup: string | null; source: string } {
  const parts = (evidence || "").split(" · ").map((p) => p.trim()).filter(Boolean);
  let sport: string | null = null;
  let matchup: string | null = null;
  const rest: string[] = [];

  for (const part of parts) {
    const eventMatch = part.match(/^([A-Za-z]+):[A-Za-z0-9_-]{6,}$/);
    if (!sport && eventMatch) {
      sport = eventMatch[1].toUpperCase();
      continue;
    }
    if (!matchup && /\s+at\s+/.test(part) && !/\d{4}-\d{2}-\d{2}T/.test(part)) {
      matchup = part;
      continue;
    }
    rest.push(part);
  }
  return { sport, matchup, source: rest.join(" · ") };
}

export interface FormattedSurprise {
  title: string;
  dateLabel: string;
  sentence: string;
  detail: string;
}

export function formatSurprise(s: HuntSurprise): FormattedSurprise {
  const title = plainSurpriseType(s.type);
  const dateLabel = formatShortDay(s.day);
  const detail = s.evidence || "";
  const { sport, matchup, source } = parseEvidenceParts(detail);
  const gamePrefix = matchup ? `${matchup}${sport ? ` (${sport})` : ""}: ` : sport ? `${sport}: ` : "";
  const kind = (s.type || "").trim().toLowerCase();

  if (kind === "unpicked move") {
    const exp = s.expected.match(/^(.+?)\s+at\s+([\d.]+%)$/i);
    const act = s.actual.match(/^([\d.]+%)/);
    const span = source.match(
      /^([A-Za-z0-9_-]+)\s+(\d{4}-\d{2}-\d{2}T[^\s)]+)(?:\s*\([^)]*\))?\s+to\s+([A-Za-z0-9_-]+)\s+(\d{4}-\d{2}-\d{2}T[^\s)]+)/i,
    );
    if (exp && act) {
      const nick = possessive(teamNickname(exp[1]));
      const fromWhen = span ? ` ${checkpointPhrase(span[1], span[2], span[4])}` : "";
      const toWhen = span ? ` ${checkpointPhrase(span[3], span[4], span[2])}` : "";
      return {
        title,
        dateLabel,
        sentence: `${gamePrefix}the ${nick} win chance went from ${exp[2]}${fromWhen} to ${act[1]}${toWhen}.`,
        detail,
      };
    }
  }

  if (kind === "adverse close") {
    const exp = s.expected.match(/^(.+?)\s+entered\s+at\s+([\d.]+%)$/i);
    const act = s.actual.match(/([\d.]+%)/);
    if (exp && act) {
      const nick = possessive(teamNickname(exp[1]));
      return {
        title,
        dateLabel,
        sentence: `${gamePrefix}the ${nick} win chance moved from ${exp[2]} at entry to ${act[1]} at the close.`,
        detail,
      };
    }
  }

  if (kind === "favorite upset") {
    const exp = s.expected.match(/^(.+?)\s+closed\s+at\s+([\d.]+%)$/i);
    if (exp) {
      const nick = teamNickname(exp[1]);
      return {
        title,
        dateLabel,
        sentence: `${gamePrefix}the ${nick} closed at ${exp[2]} win chance, final score ${s.actual}.`,
        detail,
      };
    }
  }

  const cleanFallback = `${gamePrefix}expected ${s.expected}, actual ${s.actual}.`;
  return { title, dateLabel, sentence: cleanFallback, detail };
}

function formatRuleTiming(raw: string): string {
  const t = raw.trim().toLowerCase();
  if (t === "one hour out" || t === "1 hour out") return "1 hour before the start";
  const hrs = t.match(/^(\d+)\s+hours?\s+out$/);
  if (hrs) {
    const n = Number(hrs[1]);
    return `${n} ${n === 1 ? "hour" : "hours"} before the start`;
  }
  return raw.trim();
}

function plainOperators(text: string): string {
  return text
    .replace(/\s*>=\s*/g, " at least ")
    .replace(/\s*<=\s*/g, " at most ")
    .replace(/\s*!=\s*/g, " not equal to ")
    .replace(/\s*==\s*/g, " equal to ")
    .replace(/\s*>\s*/g, " more than ")
    .replace(/\s*<\s*/g, " less than ");
}

export function formatRuleText(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();

  // Match the sharp-gap rule pattern generated by shared/hunt-rules.ts
  const sharpMatch = trimmed.match(
    /^Take the side rated higher by sharp books on the (moneyline|spread) ([^.]+?) when (.+?)(?:\.\s*Pause if (.+?))?\.?$/i,
  );
  if (sharpMatch) {
    const [, market, rawTiming, whenClause, pauseClause] = sharpMatch;
    const timing = formatRuleTiming(rawTiming);
    const clauses = whenClause.split(/\s+and\s+/i).map((c) => c.trim()).filter(Boolean);
    let gapText: string | null = null;
    let booksCount: number | null = null;
    const otherClauses: string[] = [];

    for (const clause of clauses) {
      const gap = clause.match(/^sharp minus retail chance \(points\)\s*(>=|>)\s*(-?\d+(?:\.\d+)?)$/i);
      if (gap) {
        const opWord = gap[1] === ">" ? "more than" : "at least";
        const val = Number(gap[2]);
        gapText = `${opWord} ${gap[2]} ${val === 1 ? "point" : "points"}`;
        continue;
      }
      const books = clause.match(/^books\s*(>=|>)\s*(\d+)$/i);
      if (books) {
        booksCount = books[1] === ">" ? Number(books[2]) + 1 : Number(books[2]);
        continue;
      }
      otherClauses.push(plainOperators(clause));
    }

    if (gapText) {
      const extraWhen = otherClauses.length ? ` when ${otherClauses.join(" and ")}` : "";
      const main = `Pick the team Pinnacle rates ${gapText} of win chance higher than the retail books, on the ${market.toLowerCase()}, ${timing}${extraWhen}.`;
      const booksSentence =
        booksCount !== null
          ? ` At least ${booksCount} ${booksCount === 1 ? "book" : "books"} must be posting.`
          : "";
      const pauseSentence = pauseClause ? ` Pause if ${plainOperators(pauseClause)}.` : "";
      return `${main}${booksSentence}${pauseSentence}`;
    }
  }

  return plainOperators(trimmed)
    .replace(/\bbooks at least (\d+)\b/gi, "at least $1 books posting")
    .replace(/\s{2,}/g, " ");
}
