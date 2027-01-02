// Local mirror of shared/hunt-api.ts until backup_engineer pushes it;
// all field names and nullability match the exact GET /api/hunt and POST /api/hunt/event contract.

export interface HuntMetrics {
  bets: number;
  w: number;
  l: number;
  p: number;
  winPct: number | null;
  returnPct: number | null;
  pf: number | null;
  maxDrawdown: number;
  drawdownPct: number;
  averageClv: number | null;
  units: number;
}

export interface HuntWarning {
  text: string;
  quickCheck?: string;
  rejectIf?: string;
  assessment?: string;
}

export interface HuntPremortem {
  savedAt: string;
  likelyLoss: string;
  worstLoss: string;
  warnings: HuntWarning[];
}

export interface HuntEvidenceSample {
  bets: number;
  w: number;
  l: number;
  pf: number | null;
  maxDrawdown: number;
  returnPct: number;
}

export interface HuntEvidence {
  source: string;
  range: string;
  research: HuntEvidenceSample;
  hidden: HuntEvidenceSample;
  attempts: number;
  gates: { name: string; pass: boolean }[];
}

export interface HuntEntry {
  id: string;
  play: string;
  start: string;
  result: string | null;
  tier: "Tracking";
  stake: 0;
}

export interface HuntIdeaView {
  id: string;
  version: number;
  name: string;
  sport: string;
  description: string;
  stage: string;
  ruleText: string;
  reason: string;
  premortem: HuntPremortem;
  evidence: HuntEvidence | null;
  evidenceLine?: string;
  saved: HuntMetrics;
  worse: HuntMetrics;
  riskPct: number;
  account: number;
  blocked: number;
  canApprove: boolean;
  canFund: boolean;
  approved: boolean;
  entries: HuntEntry[];
}

export interface HuntBracketMatch {
  left: string | null;
  right: string | null;
  winner: string | null;
  round: string;
  leftScore: number | null;
  rightScore: number | null;
}

export interface HuntBracket {
  startDay: string;
  day: number;
  round: string;
  matches: HuntBracketMatch[];
  finalists: string[];
}

export interface HuntSurprise {
  day: string;
  type: string;
  expected: string;
  actual: string;
  evidence: string;
}

export interface HuntPattern {
  type: string;
  count: number;
}

export interface HuntMorning {
  surprises: HuntSurprise[];
  news: string[];
  paused: string[];
  decisions: string[];
}

export interface HuntFunnel {
  Inbox: number;
  Premortem: number;
  Test: number;
  Ticket: number;
  Tournament: number;
  Funded: number;
}

export interface HuntReport {
  stopped: boolean;
  hardStop: boolean;
  funnel: Record<string, number>;
  ideas: HuntIdeaView[];
  canStart: boolean;
  bracket: HuntBracket | null;
  surprises: HuntSurprise[];
  patterns: HuntPattern[];
  morning: HuntMorning;
  rejectedFamilies: string[];
  invalid: string[];
}

export type HuntAction = "approve_ticket" | "fund" | "stop" | "resume" | "start_tournament";

export interface HuntEventBody {
  action: HuntAction;
  id?: string;
  version?: number;
  note?: string;
}

export const HUNT_GRADED_TARGET = 110;

export const FUNNEL_STAGES: { key: string; fallbackKey?: string; label: string }[] = [
  { key: "Inbox", label: "Inbox" },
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
  if (typeof v !== "number" || !Number.isFinite(v)) return "N/A";
  const prefix = signed && v > 0 ? "+" : "";
  return `${prefix}${v.toFixed(1)}%`;
}

export function formatPf(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "N/A";
  return v.toFixed(2);
}

export function formatClv(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "N/A";
  const prefix = v > 0 ? "+" : "";
  return `${prefix}${v.toFixed(2)} pts`;
}

export function formatDrawdown(metrics: HuntMetrics | null | undefined): string {
  if (!metrics) return "N/A";
  if (typeof metrics.drawdownPct === "number" && Number.isFinite(metrics.drawdownPct)) {
    return `${metrics.drawdownPct.toFixed(1)}%`;
  }
  if (typeof metrics.maxDrawdown === "number" && Number.isFinite(metrics.maxDrawdown)) {
    return `${metrics.maxDrawdown.toFixed(2)}u`;
  }
  return "N/A";
}

export function formatRecord(m: HuntMetrics | null | undefined): string {
  if (!m) return "0-0-0";
  return `${m.w}-${m.l}-${m.p}`;
}

export function formatMoney(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "N/A";
  return moneyFmt.format(v);
}

export function formatStamp(iso: string | null | undefined): string {
  if (!iso) return "N/A";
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
  if (up === "WIN" || up === "LOSS" || up === "PUSH") return up;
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
  idea?: Pick<HuntIdeaView, "id" | "version"> | null,
  note?: string,
): HuntEventBody {
  const body: HuntEventBody = { action };
  if (action === "approve_ticket" || action === "fund") {
    if (!idea?.id || typeof idea.version !== "number") {
      throw new Error(`Action ${action} requires idea id and version.`);
    }
    body.id = idea.id;
    body.version = idea.version;
  }
  if (note && note.trim()) {
    body.note = note.trim();
  }
  return body;
}

export function resolveIdeaName(idOrName: string | null, ideas: HuntIdeaView[]): string {
  if (!idOrName) return "Open slot";
  const match = ideas.find((x) => x.id === idOrName);
  return match ? match.name : idOrName;
}
