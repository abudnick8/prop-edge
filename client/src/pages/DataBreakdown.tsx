import { useState, useMemo, useEffect } from "react";
import { reportFromLink } from "@/lib/researchNavigation";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { BarChart3, Filter, Flame, RefreshCw, Shield, Layers, Calendar, ArrowUpRight, X, Clock, ChevronDown, BookOpen, ArrowUpDown, Search } from "lucide-react";
import { DataBreakdownModuleRenderer, type NewBreakdownModuleId } from "@/components/DataBreakdownModules";
import { BreakdownSummaryGuide, LiveDataSummaryCard } from "@/components/BreakdownSummaryGuide";

type MetricKey = "runs" | "hits" | "scoringFreq" | "hitFreq";
type MainView = "explorer" | "slate" | "summary";
type ExplorerMode = "radial" | "teams" | "split";
type BreakdownModuleId = "mlb-innings" | NewBreakdownModuleId;
type BreakdownCategory = "Fantasy & Draft" | "Betting & Matchups" | "Player Analytics" | "Team & Strategy";
type BreakdownSort = "newest" | "alpha-asc" | "alpha-desc" | "sport-nfl" | "sport-mlb" | "sport-nhl" | "oldest";

interface BreakdownModuleDef {
  id: BreakdownModuleId;
  sport: "MLB" | "NFL" | "NHL" | "ALL";
  category: BreakdownCategory;
  addedOrder: number;
  title: string;
  subtitle: string;
}

const BREAKDOWN_CATEGORIES: BreakdownCategory[] = [
  "Fantasy & Draft",
  "Betting & Matchups",
  "Player Analytics",
  "Team & Strategy",
];

/**
 * Registry of live Data Breakdown views. Each new breakdown idea added to the
 * app registers here and appears automatically in the top title dropdown.
 */
export const BREAKDOWN_MODULES: BreakdownModuleDef[] = [
  {
    id: "mlb-innings",
    sport: "MLB",
    category: "Betting & Matchups",
    addedOrder: 1,
    title: "MLB — Runs & Hits by Inning",
    subtitle: "Every MLB run & hit by inning · home vs. road splits · linked with Beat the Streak",
  },
  {
    id: "nfl-qb-betrayal",
    sport: "NFL",
    category: "Player Analytics",
    addedOrder: 2,
    title: "NFL — QB Betrayal Index",
    subtitle: "QB EPA per dropback vs. defensive & special-teams support · nflverse live play-by-play",
  },
  {
    id: "nfl-punter-epa",
    sport: "NFL",
    category: "Player Analytics",
    addedOrder: 3,
    title: "NFL — Punter Field Position & EPA",
    subtitle: "Punt EPA, inside-20 pinning, opponent starting yardline & post-punt TD rate",
  },
  {
    id: "nfl-qb-zones",
    sport: "NFL",
    category: "Player Analytics",
    addedOrder: 4,
    title: "NFL — QB Passing Zones",
    subtitle: "Every pass by depth and field side · QB vs. defense heat maps compared with the league · nflverse play-by-play",
  },
  {
    id: "nfl-rush-direction",
    sport: "NFL",
    category: "Player Analytics",
    addedOrder: 5,
    title: "NFL — Rush Direction",
    subtitle: "Yards, success and explosive runs by gap for every rusher and run defense · nflverse play-by-play",
  },
  {
    id: "nfl-usage",
    sport: "NFL",
    category: "Fantasy & Draft",
    addedOrder: 6,
    title: "NFL — Usage & Air Yards",
    subtitle: "Target share, air-yards share, WOPR, RACR and aDOT for every pass catcher · nflverse weekly stats",
  },
  {
    id: "nfl-pressure-blitz",
    sport: "NFL",
    category: "Betting & Matchups",
    addedOrder: 7,
    title: "NFL — Pressure & Blitz",
    subtitle: "Defense blitz and pressure rates, and how every QB performs blitzed vs. not · FTN Data via nflverse",
  },
  {
    id: "nfl-play-style",
    sport: "NFL",
    category: "Team & Strategy",
    addedOrder: 8,
    title: "NFL — Play-Style Tendencies",
    subtitle: "Play-action, motion, RPO, screens, shotgun, box counts and receiver drops · FTN Data via nflverse",
  },
  {
    id: "nfl-epa-wp",
    sport: "NFL",
    category: "Team & Strategy",
    addedOrder: 9,
    title: "NFL — EPA & Win Probability",
    subtitle: "Offense vs. defense EPA map, weekly trends and win-probability charts for every game · nflverse play-by-play",
  },
  {
    id: "mlb-swing-profiles",
    sport: "MLB",
    category: "Player Analytics",
    addedOrder: 10,
    title: "MLB — Hitter Swing Profiles (Bat Tracking)",
    subtitle: "Statcast bat speed vs. swing length map · Compact Whip, Power Lever & Blast % archetypes",
  },
  {
    id: "mlb-pitch-movement",
    sport: "MLB",
    category: "Player Analytics",
    addedOrder: 11,
    title: "MLB — Pitcher Movement Fingerprints",
    subtitle: "Interactive horizontal break vs. induced vertical break arsenal fingerprints · Baseball Savant",
  },
  {
    id: "mlb-october-shifts",
    sport: "MLB",
    category: "Team & Strategy",
    addedOrder: 12,
    title: "MLB — October Shifts (Reg vs. Postseason)",
    subtitle: "Regular-season vs. postseason OPS, K%, ERA & K/9 risers and fallers · MLB Stats API",
  },
  {
    id: "mlb-postseason-pool",
    sport: "MLB",
    category: "Team & Strategy",
    addedOrder: 13,
    title: "MLB — Postseason Bonus Pool & Pay Leverage",
    subtitle: "Live playoff bracket finishes, CBA full-share payouts & interactive rookie vs. veteran pay boost calculator",
  },
  {
    id: "mlb-luck-meter",
    sport: "MLB",
    category: "Betting & Matchups",
    addedOrder: 14,
    title: "MLB — Luck Meter (Actual vs. Expected)",
    subtitle: "wOBA vs. xwOBA for hitters and ERA vs. xERA for pitchers · buy-low and sell-high regression targets · Baseball Savant",
  },
  {
    id: "mlb-hr-quality",
    sport: "MLB",
    category: "Betting & Matchups",
    addedOrder: 15,
    title: "MLB — Home Run Quality (HR vs. xHR)",
    subtitle: "Every homer replayed in all 30 parks · no-doubters, doubters & who is due for more power · Baseball Savant",
  },
  {
    id: "mlb-speed-steals",
    sport: "MLB",
    category: "Player Analytics",
    addedOrder: 16,
    title: "MLB — Speed & Stolen Base Edges",
    subtitle: "Sprint speed, basestealing run value and the pitchers easiest to run on · Baseball Savant",
  },
  {
    id: "mlb-swing-take",
    sport: "MLB",
    category: "Player Analytics",
    addedOrder: 17,
    title: "MLB — Swing / Take Run Value",
    subtitle: "Runs gained by swing decisions in the heart, shadow, chase and waste regions · Baseball Savant",
  },
  {
    id: "mlb-plate-discipline",
    sport: "MLB",
    category: "Player Analytics",
    addedOrder: 18,
    title: "MLB — Plate Discipline Archetypes",
    subtitle: "Chase % vs. whiff % map · Elite Eye, Patient Power, Contact Chaser & Free Swinger profiles · Baseball Savant",
  },
  {
    id: "mlb-park-factors",
    sport: "MLB",
    category: "Betting & Matchups",
    addedOrder: 19,
    title: "MLB — Park Factors",
    subtitle: "Every ballpark's effect on HR, runs, hits and more · lefty vs. righty splits · 1-year or 3-year rolling · Baseball Savant",
  },
  {
    id: "mlb-umpire-zones",
    sport: "MLB",
    category: "Betting & Matchups",
    addedOrder: 20,
    title: "MLB — Umpire Zones",
    subtitle: "Home-plate umpire accuracy, consistency, hitter vs. pitcher lean and ABS overturns · UmpScorecards",
  },
  {
    id: "mlb-bullpen-fatigue",
    sport: "MLB",
    category: "Betting & Matchups",
    addedOrder: 21,
    title: "MLB — Bullpen Fatigue",
    subtitle: "Reliever pitch counts over the last 5 days · availability status and team freshness scores · MLB box scores",
  },
  {
    id: "nfl-draft-strategy",
    sport: "NFL",
    category: "Fantasy & Draft",
    addedOrder: 22,
    title: "NFL — Draft Strategy Outcomes",
    subtitle: "How RB-RB, WR-WR, Zero RB and other builds finished in thousands of real Sleeper leagues · PPR default · by season and draft slot",
  },
  {
    id: "nfl-adp-history",
    sport: "NFL",
    category: "Fantasy & Draft",
    addedOrder: 23,
    title: "NFL — ADP vs. Finish History",
    subtitle: "16 years (2010–2025) of ADP hit/bust rates by round, positional cliff curves, VOR and Sleeper vs. ESPN pricing gaps · PPR default",
  },
  {
    id: "nhl-parlay-check",
    sport: "NHL",
    category: "Betting & Matchups",
    addedOrder: 24,
    title: "NHL — Parlay Check: Favorites +2.5",
    subtitle: "How often NHL favorites +2.5 win, the break-even price, a BET / CLOSE / PASS check on tonight's price and a 1–2 year history · NHL API and ESPN odds",
  },
];

/**
 * All-sports Parlay Check. Kept out of BREAKDOWN_MODULES so it only appears when the server says the
 * PARLAY_CHECK_ALL_SPORTS flag is on.
 */
export const PARLAY_CHECK_MODULE: BreakdownModuleDef = {
  id: "parlay-check",
  sport: "ALL",
  category: "Betting & Matchups",
  addedOrder: 25,
  title: "All Sports · Parlay Check",
  subtitle: "Chance a 1 to 10 leg NFL, NBA, MLB or NHL parlay wins, break-even after Kalshi, Polymarket or sportsbook fees, and BET / CLOSE / PASS on your price · props as a market check",
};

interface InningBucket {
  inning: number;
  label: string;
  runs: number;
  hits: number;
  lob: number;
  topRuns: number;
  botRuns: number;
  topHits: number;
  botHits: number;
  scoringFreq: number;
  topScoringFreq: number;
  botScoringFreq: number;
  hitFreq: number;
  topHitFreq: number;
  botHitFreq: number;
  gamesCount: number;
}

interface TeamRow {
  id: number;
  name: string;
  abbr: string;
  division: string;
  color: string;
  color2: string;
  games: number;
  homeGames: number;
  awayGames: number;
  totalRuns: number;
  totalHits: number;
  totalLob: number;
  f5Runs: number;
  bpRuns: number;
  f5Allowed: number;
  bpAllowed: number;
  f5RunsPerG: number;
  bpRunsPerG: number;
  f5AllowedPerG: number;
  bpAllowedPerG: number;
  yrfiTopPct: number;
  yrfiBotPct: number;
  yrfiOverallPct: number;
  lineupTrafficScore: number;
  lineupTrafficTier: "High" | "Avg" | "Low";
  peakInning: number;
  peakInningRuns: number;
  weakestPitchInning: number;
  innings: Record<string, {
    runs: number; hits: number; lob: number;
    allowedRuns: number; allowedHits: number;
    scoringFreq: number; hitFreq: number;
    topRuns: number; botRuns: number; topHits: number; botHits: number;
  }>;
}

interface BreakdownResponse {
  meta: {
    season: number;
    activeSeason?: number;
    availableSeasons?: number[];
    isLiveSeason?: boolean;
    autoRefreshMinutes?: number;
    lastUpdated?: string;
    gameType: string;
    window: string;
    split: string;
    team: string | null;
    division: string | null;
    totalGames: number;
    regGames: number;
    postGames: number;
    dateRange: string;
    totalRuns: number;
    totalHits: number;
    totalLob: number;
    source: string;
  };
  innings: InningBucket[];
  teams: TeamRow[];
  highlights: {
    topInning: { label: string; runs: number; hits: number } | null;
    firstInning: { runs: number; topRuns: number; botRuns: number; yrfiPct: number; topYrfiPct: number; botYrfiPct: number } | null;
    ninthInning: { topRuns: number; botRuns: number; homeRatioPct: number } | null;
    topTeamSpike: { team: string; abbr: string; inning: string; runs: number } | null;
  };
}

interface SlateMatchup {
  gamePk: number;
  gameDate: string;
  dateOnly?: string;
  gameType?: string;
  stageLabel?: string;
  venue: string;
  awayPitcher: string | null;
  homePitcher: string | null;
  away: { abbr: string; name: string; color: string; f5RunsPerG: number; bpRunsPerG: number; f5AllowedPerG: number; bpAllowedPerG: number; yrfiTopPct: number; lineupTrafficTier: "High" | "Avg" | "Low"; peakInning: number };
  home: { abbr: string; name: string; color: string; f5RunsPerG: number; bpRunsPerG: number; f5AllowedPerG: number; bpAllowedPerG: number; yrfiBotPct: number; lineupTrafficTier: "High" | "Avg" | "Low"; peakInning: number };
  yrfi: { top1stPct: number; bot1stPct: number; combinedProb: number; lean: "YRFI" | "NRFI" | "PASS"; reason: string };
  f5VsFull: { projectedF5Total: number; projectedLateTotal: number; lean: string };
  innings: Array<{ inning: number; label: string; awayRunRate: number; homeRunRate: number; awayHitRate: number; homeHitRate: number; combinedHeat: number }>;
  tags: string[];
}

interface SlateResponse {
  season: number;
  slateDate: string;
  slateKind?: "today" | "next_game" | "offseason_upcoming";
  slateLabel?: string;
  isOffseasonFallback: boolean;
  count: number;
  matchups: SlateMatchup[];
}

const DIVISIONS = ["All", "AL East", "AL Central", "AL West", "NL East", "NL Central", "NL West"];
const METRIC_LABELS: Record<MetricKey, string> = {
  runs: "Runs",
  hits: "Hits",
  scoringFreq: "Scoring Freq %",
  hitFreq: "Hit Freq %",
};

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, rInner: number, rOuter: number, startAngle: number, endAngle: number): string {
  const p1 = polarToCartesian(cx, cy, rOuter, startAngle);
  const p2 = polarToCartesian(cx, cy, rOuter, endAngle);
  const p3 = polarToCartesian(cx, cy, rInner, endAngle);
  const p4 = polarToCartesian(cx, cy, rInner, startAngle);
  const large = endAngle - startAngle > 180 ? 1 : 0;
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter.toFixed(2)} ${rOuter.toFixed(2)} 0 ${large} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner.toFixed(2)} ${rInner.toFixed(2)} 0 ${large} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function metricValue(b: InningBucket, metric: MetricKey): number {
  if (metric === "runs") return b.runs;
  if (metric === "hits") return b.hits;
  if (metric === "scoringFreq") return b.scoringFreq;
  return b.hitFreq;
}

function ord(n: number): string {
  return n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}

function fmtMetric(v: number, metric: MetricKey): string {
  if (metric === "scoringFreq" || metric === "hitFreq") return `${v.toFixed(1)}%`;
  return v.toLocaleString();
}

// ── Video-Style League Radial Chart ──────────────────────────────────────────
function LeagueRadialChart({
  innings,
  teams,
  metric,
  selectedInning,
  onSelectInning,
  splitMode,
  centerLabel,
  centerSub,
}: {
  innings: InningBucket[];
  teams: TeamRow[];
  metric: MetricKey;
  selectedInning: number | null;
  onSelectInning: (inn: number) => void;
  splitMode: boolean;
  centerLabel: string;
  centerSub: string;
}) {
  const cx = 250, cy = 250, rMin = 62, rMax = 186;
  const maxVal = Math.max(
    1,
    ...innings.map(b =>
      splitMode
        ? Math.max(
            metric === "hits" ? b.topHits : metric === "scoringFreq" ? b.topScoringFreq : metric === "hitFreq" ? b.topHitFreq : b.topRuns,
            metric === "hits" ? b.botHits : metric === "scoringFreq" ? b.botScoringFreq : metric === "hitFreq" ? b.botHitFreq : b.botRuns,
          )
        : metricValue(b, metric),
    ),
  );

  // Use concentric team-colored bands when showing counts in non-split mode
  const useTeamBands = !splitMode && (metric === "runs" || metric === "hits") && teams.length > 1;
  const sortedTeams = useMemo(() => [...teams].sort((a, b) => b.totalRuns - a.totalRuns), [teams]);

  return (
    <svg viewBox="0 0 500 500" className="w-full max-w-[460px] mx-auto select-none" data-testid="league-radial-chart">
      {/* Subtle circular grid rings */}
      {[0.25, 0.5, 0.75, 1].map(f => (
        <circle
          key={f}
          cx={cx}
          cy={cy}
          r={rMin + (rMax - rMin) * f}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.1}
          strokeDasharray="3 3"
        />
      ))}

      {innings.map((b, idx) => {
        const sliceDeg = 360 / innings.length;
        const start = idx * sliceDeg + 1.5;
        const end = (idx + 1) * sliceDeg - 1.5;
        const mid = (start + end) / 2;
        const isSel = selectedInning === b.inning;
        const dim = selectedInning != null && !isSel;

        if (splitMode) {
          const topVal = metric === "hits" ? b.topHits : metric === "scoringFreq" ? b.topScoringFreq : metric === "hitFreq" ? b.topHitFreq : b.topRuns;
          const botVal = metric === "hits" ? b.botHits : metric === "scoringFreq" ? b.botScoringFreq : metric === "hitFreq" ? b.botHitFreq : b.botRuns;
          const rTop = rMin + ((topVal / maxVal) * (rMax - rMin));
          const rBot = rMin + ((botVal / maxVal) * (rMax - rMin));
          const half = (start + end) / 2;
          const lblPos = polarToCartesian(cx, cy, rMax + 26, mid);
          return (
            <g
              key={b.inning}
              onClick={() => onSelectInning(b.inning)}
              className="cursor-pointer transition-opacity"
              opacity={dim ? 0.3 : 1}
            >
              <path d={arcPath(cx, cy, rMin, Math.max(rMin + 4, rTop), start, half - 0.5)} fill="#3b82f6" fillOpacity={0.85}>
                <title>{`${b.label} Top (Road): ${fmtMetric(topVal, metric)}`}</title>
              </path>
              <path d={arcPath(cx, cy, rMin, Math.max(rMin + 4, rBot), half + 0.5, end)} fill="#ea580c" fillOpacity={0.9}>
                <title>{`${b.label} Bottom (Home): ${fmtMetric(botVal, metric)}`}</title>
              </path>
              <text x={lblPos.x} y={lblPos.y - 5} textAnchor="middle" dominantBaseline="middle" className="fill-foreground text-[11px] font-bold">
                {b.label}
              </text>
              <text x={lblPos.x} y={lblPos.y + 8} textAnchor="middle" dominantBaseline="middle" className="fill-muted-foreground text-[9px] font-mono">
                {fmtMetric(topVal, metric)}/{fmtMetric(botVal, metric)}
              </text>
            </g>
          );
        }

        const val = metricValue(b, metric);
        const rOuter = rMin + (val / maxVal) * (rMax - rMin);
        const lblPos = polarToCartesian(cx, cy, rMax + 26, mid);

        if (useTeamBands) {
          const innKey = String(b.inning);
          const teamSum = sortedTeams.reduce((s, t) => s + (metric === "hits" ? (t.innings[innKey]?.hits ?? 0) : (t.innings[innKey]?.runs ?? 0)), 0) || 1;
          let curR = rMin;
          return (
            <g
              key={b.inning}
              onClick={() => onSelectInning(b.inning)}
              className="cursor-pointer transition-opacity"
              opacity={dim ? 0.28 : 1}
            >
              {sortedTeams.map(t => {
                const tv = metric === "hits" ? (t.innings[innKey]?.hits ?? 0) : (t.innings[innKey]?.runs ?? 0);
                if (!tv) return null;
                const band = ((tv / teamSum) * (rOuter - rMin));
                const nextR = curR + band;
                const dPath = arcPath(cx, cy, curR, nextR, start, end);
                curR = nextR;
                return (
                  <path key={t.id} d={dPath} fill={t.color} stroke="#ffffff" strokeWidth={0.25} strokeOpacity={0.4}>
                    <title>{`${b.label} · ${t.name}: ${tv.toLocaleString()} ${METRIC_LABELS[metric]}`}</title>
                  </path>
                );
              })}
              {isSel && (
                <path d={arcPath(cx, cy, rMin, rOuter, start, end)} fill="none" stroke="#f59e0b" strokeWidth={2.5} />
              )}
              <text x={lblPos.x} y={lblPos.y - 5} textAnchor="middle" dominantBaseline="middle" className="fill-foreground text-[11px] font-bold">
                {b.label}
              </text>
              <text x={lblPos.x} y={lblPos.y + 8} textAnchor="middle" dominantBaseline="middle" className="fill-muted-foreground text-[9.5px] font-mono">
                {fmtMetric(val, metric)}
              </text>
            </g>
          );
        }

        return (
          <g
            key={b.inning}
            onClick={() => onSelectInning(b.inning)}
            className="cursor-pointer transition-opacity"
            opacity={dim ? 0.3 : 1}
          >
            <path
              d={arcPath(cx, cy, rMin, Math.max(rMin + 4, rOuter), start, end)}
              fill={isSel ? "#ea580c" : "#0f4c81"}
              fillOpacity={isSel ? 0.94 : 0.8}
              stroke={isSel ? "#f59e0b" : "none"}
              strokeWidth={isSel ? 2 : 0}
            >
              <title>{`${b.label}: ${fmtMetric(val, metric)}`}</title>
            </path>
            <text x={lblPos.x} y={lblPos.y - 5} textAnchor="middle" dominantBaseline="middle" className="fill-foreground text-[11px] font-bold">
              {b.label}
            </text>
            <text x={lblPos.x} y={lblPos.y + 8} textAnchor="middle" dominantBaseline="middle" className="fill-muted-foreground text-[9.5px] font-mono">
              {fmtMetric(val, metric)}
            </text>
          </g>
        );
      })}

      {/* Center summary circle */}
      <circle cx={cx} cy={cy} r={rMin - 4} className="fill-card stroke-border" strokeWidth={2} />
      <text x={cx} y={cy - 6} textAnchor="middle" className="fill-foreground text-[20px] font-black font-mono">
        {centerLabel}
      </text>
      <text x={cx} y={cy + 14} textAnchor="middle" className="fill-muted-foreground text-[11px] font-semibold">
        {centerSub}
      </text>
    </svg>
  );
}

// ── Mini Team Radial Card (30-Team Small Multiples) ──────────────────────────
function MiniTeamRadial({
  team,
  metric,
  selected,
  onClick,
}: {
  team: TeamRow;
  metric: MetricKey;
  selected: boolean;
  onClick: () => void;
}) {
  const cx = 46, cy = 46, rMin = 14, rMax = 41;
  const vals = Array.from({ length: 9 }, (_, i) => {
    const x = team.innings[String(i + 1)];
    if (!x) return 0;
    if (metric === "hits") return x.hits;
    if (metric === "scoringFreq") return x.scoringFreq;
    if (metric === "hitFreq") return x.hitFreq;
    return x.runs;
  });
  const maxV = Math.max(1, ...vals);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border p-2.5 text-center transition-all hover:shadow-sm ${
        selected ? "border-primary bg-primary/5 ring-1 ring-primary/40" : "border-border bg-card hover:bg-accent/40"
      }`}
      data-testid={`team-radial-${team.abbr}`}
    >
      <svg viewBox="0 0 92 92" className="w-20 h-20 mx-auto">
        {vals.map((v, i) => {
          const s = i * 40 + 2;
          const e = (i + 1) * 40 - 2;
          const rO = rMin + (v / maxV) * (rMax - rMin);
          const isPeak = i + 1 === team.peakInning;
          return (
            <path
              key={i}
              d={arcPath(cx, cy, rMin, Math.max(rMin + 2, rO), s, e)}
              fill={team.color}
              fillOpacity={isPeak ? 1 : 0.65}
            />
          );
        })}
        <circle cx={cx} cy={cy} r={rMin - 1} className="fill-card" />
        <text x={cx} y={cy + 3} textAnchor="middle" className="fill-foreground text-[10px] font-black">
          {team.abbr}
        </text>
      </svg>
      <div className="text-[11px] font-bold text-foreground truncate">{team.name.split(" ").pop()}</div>
      <div className="text-[10px] text-muted-foreground font-mono">
        {metric === "hits" ? `${team.totalHits} H` : `${team.totalRuns} R`} · Peak {ord(team.peakInning)}
      </div>
      <div className="mt-1">
        <span
          className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
            team.lineupTrafficTier === "High"
              ? "bg-green-500/15 text-green-700"
              : team.lineupTrafficTier === "Low"
              ? "bg-slate-500/15 text-slate-600"
              : "bg-amber-500/15 text-amber-700"
          }`}
        >
          {team.lineupTrafficTier} Traffic
        </span>
      </div>
    </button>
  );
}

// ── Main Page ────────────────────────────────────────────────────────────────
export default function DataBreakdown() {
  const initParams = useMemo(() => {
    const hash = window.location.hash || "";
    const qs = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : window.location.search.slice(1);
    return new URLSearchParams(qs);
  }, []);

  const { data: parlayFlag } = useQuery<any>({
    queryKey: ["/api/data-breakdown/parlay-check"],
    queryFn: () => apiRequest("GET", "/api/data-breakdown/parlay-check").then(r => r.json()),
    staleTime: 5 * 60 * 1000,
  });
  const MODULES = useMemo(() => (parlayFlag?.enabled ? [...BREAKDOWN_MODULES, PARLAY_CHECK_MODULE] : BREAKDOWN_MODULES), [parlayFlag?.enabled]);
  const validInitModule = reportFromLink(BREAKDOWN_MODULES, initParams);

  const [activeModuleId, setActiveModuleId] = useState<BreakdownModuleId>(validInitModule);
  const [moduleSort, setModuleSort] = useState<BreakdownSort>("newest");
  const [moduleSportFilter, setModuleSportFilter] = useState<"ALL" | "NFL" | "MLB" | "NHL">("ALL");
  const [moduleCategoryFilter, setModuleCategoryFilter] = useState<"ALL" | BreakdownCategory>("ALL");
  const [moduleSearch, setModuleSearch] = useState<string>("");

  const filteredModules = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    const list = MODULES.filter(m => {
      if (moduleSportFilter !== "ALL" && m.sport !== moduleSportFilter && m.sport !== "ALL") return false;
      if (moduleCategoryFilter !== "ALL" && m.category !== moduleCategoryFilter) return false;
      if (q && !m.title.toLowerCase().includes(q) && !m.subtitle.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    const stripPrefix = (t: string) => t.replace(/^(MLB|NFL|NHL)\s*—\s*/i, "");
    return [...list].sort((a, b) => {
      if (moduleSort === "newest") return b.addedOrder - a.addedOrder;
      if (moduleSort === "oldest") return a.addedOrder - b.addedOrder;
      if (moduleSort === "alpha-asc") return stripPrefix(a.title).localeCompare(stripPrefix(b.title));
      if (moduleSort === "alpha-desc") return stripPrefix(b.title).localeCompare(stripPrefix(a.title));
      if (moduleSort === "sport-nfl") {
        if (a.sport !== b.sport) return a.sport === "NFL" ? -1 : 1;
        return b.addedOrder - a.addedOrder;
      }
      if (moduleSort === "sport-mlb") {
        if (a.sport !== b.sport) return a.sport === "MLB" ? -1 : 1;
        return b.addedOrder - a.addedOrder;
      }
      if (moduleSort === "sport-nhl") {
        if (a.sport !== b.sport) return a.sport === "NHL" ? -1 : b.sport === "NHL" ? 1 : 0;
        return b.addedOrder - a.addedOrder;
      }
      return b.addedOrder - a.addedOrder;
    });
  }, [moduleSort, moduleSportFilter, moduleCategoryFilter, moduleSearch, MODULES]);

  useEffect(() => {
    if (filteredModules.length > 0 && !filteredModules.some(m => m.id === activeModuleId)) {
      setActiveModuleId(filteredModules[0].id);
    }
  }, [filteredModules, activeModuleId]);
  const [mainView, setMainView] = useState<MainView>(initParams.get("view") === "slate" ? "slate" : "explorer");
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>("radial");
  const [metric, setMetric] = useState<MetricKey>("runs");
  const [season, setSeason] = useState<string>(initParams.get("season") || "auto");
  const [refreshNonce, setRefreshNonce] = useState<number>(0);
  const [gameType, setGameType] = useState<"all" | "regular" | "postseason">("all");
  const [windowRange, setWindowRange] = useState<"full" | "30d" | "14d">("full");
  const [split, setSplit] = useState<"all" | "home" | "away">("all");
  const [division, setDivision] = useState<string>("All");
  const [teamFilter, setTeamFilter] = useState<string>(initParams.get("team") || "");
  const [selectedInning, setSelectedInning] = useState<number | null>(null);
  const [drillTeamAbbr, setDrillTeamAbbr] = useState<string | null>(initParams.get("team") || null);
  const [slateTag, setSlateTag] = useState<string>("all");
  const [expandedGame, setExpandedGame] = useState<number | null>(null);

  const activeModule = useMemo(
    () => MODULES.find(m => m.id === activeModuleId) ?? BREAKDOWN_MODULES[0],
    [activeModuleId, MODULES],
  );

  useEffect(() => {
    if (parlayFlag?.enabled && initParams.get("module") === "parlay-check") setActiveModuleId("parlay-check");
    if (parlayFlag && !parlayFlag.enabled && activeModuleId === "parlay-check") setActiveModuleId(BREAKDOWN_MODULES[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parlayFlag?.enabled]);

  useEffect(() => {
    if (teamFilter) setDrillTeamAbbr(teamFilter);
  }, [teamFilter]);

  const queryParams = new URLSearchParams({
    ...(season !== "auto" ? { season } : {}),
    gameType,
    window: windowRange,
    split,
    ...(division !== "All" ? { division } : {}),
    ...(teamFilter ? { team: teamFilter } : {}),
    ...(refreshNonce > 0 ? { refresh: "1" } : {}),
  }).toString();

  const { data, isLoading, isFetching } = useQuery<BreakdownResponse>({
    queryKey: ["/api/mlb/inning-breakdown", queryParams, refreshNonce],
    queryFn: () => apiRequest("GET", `/api/mlb/inning-breakdown?${queryParams}`).then(r => r.json()),
    enabled: activeModuleId === "mlb-innings",
    staleTime: 15 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
  });

  const { data: slateData, isLoading: slateLoading } = useQuery<SlateResponse>({
    queryKey: ["/api/mlb/inning-slate", season, refreshNonce],
    queryFn: () => apiRequest("GET", `/api/mlb/inning-slate${season !== "auto" ? `?season=${season}` : ""}`).then(r => r.json()),
    enabled: activeModuleId === "mlb-innings" && mainView === "slate",
    staleTime: 10 * 60 * 1000,
  });

  // Optional BTS picks cross-link for Today's Slate
  const { data: btsData } = useQuery<any>({
    queryKey: ["/api/bts-picks"],
    queryFn: () => apiRequest("GET", "/api/bts-picks").then(r => r.json()),
    enabled: activeModuleId === "mlb-innings" && mainView === "slate",
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const availableSeasons = useMemo(() => {
    if (data?.meta.availableSeasons && data.meta.availableSeasons.length > 0) {
      return data.meta.availableSeasons;
    }
    const y = new Date().getFullYear();
    return [y, y - 1, y - 2];
  }, [data]);

  const lastUpdatedLabel = useMemo(() => {
    if (!data?.meta.lastUpdated) return null;
    try {
      return new Date(data.meta.lastUpdated).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    } catch {
      return null;
    }
  }, [data]);

  const activeTeam = useMemo(
    () => (drillTeamAbbr ? data?.teams.find(t => t.abbr.toLowerCase() === drillTeamAbbr.toLowerCase()) ?? null : null),
    [data, drillTeamAbbr],
  );

  const activeInning = useMemo(
    () => (selectedInning != null ? data?.innings.find(i => i.inning === selectedInning) ?? null : null),
    [data, selectedInning],
  );

  const filteredSlate = useMemo(() => {
    const list = slateData?.matchups ?? [];
    return list.filter(m => {
      if (teamFilter && m.away.abbr !== teamFilter && m.home.abbr !== teamFilter) return false;
      if (slateTag !== "all" && !m.tags.includes(slateTag)) return false;
      return true;
    });
  }, [slateData, slateTag, teamFilter]);

  const centerLabel = useMemo(() => {
    if (!data) return "—";
    if (metric === "runs") return data.meta.totalRuns.toLocaleString();
    if (metric === "hits") return data.meta.totalHits.toLocaleString();
    const avg = data.innings.slice(0, 9).reduce((s, i) => s + metricValue(i, metric), 0) / 9;
    return `${avg.toFixed(1)}%`;
  }, [data, metric]);

  const centerSub =
    metric === "runs" ? "total runs" :
    metric === "hits" ? "total hits" :
    metric === "scoringFreq" ? "avg score %" : "avg hit %";

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-5" data-testid="data-breakdown-page">
      {/* Header with Breakdown Title Dropdown */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0 w-full md:w-auto">
          <div className="flex items-start gap-2 min-w-0">
            <BarChart3 size={22} className="text-primary shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Data Breakdown · {activeModule.category}</p>
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground leading-tight">{activeModule.title}</h1>
            </div>
          </div>
          <details className="border border-border bg-card rounded-xl" data-testid="select-breakdown-module">
            <summary className="cursor-pointer min-h-11 flex items-center px-3 text-sm font-bold text-foreground">Choose report ({MODULES.length})</summary>
            <div className="px-3 pb-3 space-y-2">

          {/* Sort, Sport, Category & Search filters for Data Breakdown tabs */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5" data-testid="breakdown-tab-filters">
            <div className="inline-flex items-center gap-1 bg-card border border-border rounded-lg px-2 py-1 text-[11px]">
              <ArrowUpDown size={12} className="text-muted-foreground shrink-0" />
              <select
                aria-label="Sort Data Breakdown tabs"
                value={moduleSort}
                onChange={e => setModuleSort(e.target.value as BreakdownSort)}
                className="bg-transparent text-foreground font-semibold focus:outline-none cursor-pointer"
                data-testid="select-breakdown-sort"
              >
                <option value="newest">Sort: Newly Added</option>
                <option value="alpha-asc">Sort: Alphabetical (A–Z)</option>
                <option value="alpha-desc">Sort: Alphabetical (Z–A)</option>
                <option value="sport-nfl">Sort: Sport (NFL First)</option>
                <option value="sport-mlb">Sort: Sport (MLB First)</option>
                <option value="sport-nhl">Sort: Sport (NHL First)</option>
                <option value="oldest">Sort: Original Order</option>
              </select>
            </div>

            <div className="inline-flex rounded-lg border border-border bg-card p-0.5" data-testid="breakdown-sport-filter">
              {(["ALL", "NFL", "MLB", "NHL"] as const).map(sp => {
                const cnt = sp === "ALL" ? MODULES.length : MODULES.filter(m => m.sport === sp || m.sport === "ALL").length;
                const active = moduleSportFilter === sp;
                return (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setModuleSportFilter(sp)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {sp === "ALL" ? `All (${cnt})` : `${sp} (${cnt})`}
                  </button>
                );
              })}
            </div>

            <div className="order-last w-full flex gap-1 overflow-x-auto pb-0.5" data-testid="breakdown-category-filter">
              <button
                type="button"
                onClick={() => setModuleCategoryFilter("ALL")}
                className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-[11px] font-semibold border transition-colors ${
                  moduleCategoryFilter === "ALL"
                    ? "bg-primary/15 text-primary border-primary/40"
                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                All Topics
              </button>
              {BREAKDOWN_CATEGORIES.map(cat => {
                const active = moduleCategoryFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setModuleCategoryFilter(active ? "ALL" : cat)}
                    className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-[11px] font-semibold border transition-colors ${
                      active
                        ? "bg-primary/15 text-primary border-primary/40"
                        : "bg-card text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            <div className="relative inline-flex items-center">
              <Search size={12} className="absolute left-2 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                value={moduleSearch}
                onChange={e => setModuleSearch(e.target.value)}
                placeholder="Filter tabs..."
                aria-label="Filter Data Breakdown tabs"
                data-testid="input-breakdown-search"
                className="w-32 sm:w-40 bg-card border border-border rounded-lg pl-6 pr-6 py-1 text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/40"
              />
              {moduleSearch && (
                <button
                  type="button"
                  onClick={() => setModuleSearch("")}
                  aria-label="Clear tab search"
                  className="absolute right-1.5 text-muted-foreground hover:text-foreground"
                >
                  <X size={11} />
                </button>
              )}
            </div>

            <span className="text-[11px] font-mono text-muted-foreground" data-testid="breakdown-filtered-count">
              {filteredModules.length}/{MODULES.length} tabs
            </span>

            {(moduleSportFilter !== "ALL" || moduleCategoryFilter !== "ALL" || moduleSearch.trim() !== "" || moduleSort !== "newest") && (
              <button
                type="button"
                onClick={() => {
                  setModuleSort("newest");
                  setModuleSportFilter("ALL");
                  setModuleCategoryFilter("ALL");
                  setModuleSearch("");
                }}
                className="text-[11px] font-semibold text-primary hover:underline"
              >
                Reset
              </button>
            )}
          </div>
              <div className="max-h-72 overflow-y-auto rounded-lg border border-border" data-testid="breakdown-report-list">
                {!filteredModules.length && <p className="p-3 text-sm text-muted-foreground">No matching reports. Try another search.</p>}
                {filteredModules.map(m => (
                  <button key={m.id} type="button"
                    aria-current={m.id === activeModuleId ? "page" : undefined}
                    onClick={event => {
                      setActiveModuleId(m.id);
                      const picker = event.currentTarget.closest("details");
                      if (picker) picker.open = false;
                    }}
                    className={`w-full text-left flex items-center justify-between gap-2 border-b border-border last:border-b-0 px-3 py-2.5 text-sm hover:bg-muted ${m.id === activeModuleId ? "font-bold text-primary bg-primary/5" : "text-foreground"}`}>
                    <span className="min-w-0">{m.title.replace(/^(NFL|MLB)\s*—\s*/, "")}</span>
                    <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">{m.sport} · {m.category}</span>
                  </button>
                ))}
              </div>
            </div>
          </details>

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              {activeModuleId === "mlb-innings" && data
                ? `${data.meta.season} MLB · ${data.meta.totalGames.toLocaleString()} games (${data.meta.regGames.toLocaleString()} reg + ${data.meta.postGames} post) · ${data.meta.dateRange}`
                : activeModule.subtitle}
            </span>
            {activeModuleId === "mlb-innings" && data && (
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                  data.meta.isLiveSeason
                    ? "bg-green-500/10 text-green-700 border-green-500/30"
                    : "bg-blue-500/10 text-blue-700 border-blue-500/30"
                }`}
                data-testid="auto-update-status"
              >
                <span className={`w-1.5 h-1.5 rounded-full ${data.meta.isLiveSeason ? "bg-green-500 animate-pulse" : "bg-blue-500"}`} />
                {data.meta.isLiveSeason
                  ? `Live ${data.meta.activeSeason} · Auto-updates every ${data.meta.autoRefreshMinutes ?? 30}m`
                  : `Offseason · Auto-updates when ${(data.meta.activeSeason ?? 2026) + 1} season starts`}
              </span>
            )}
            {lastUpdatedLabel && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                <Clock size={11} /> Synced {lastUpdatedLabel}
              </span>
            )}
          </div>
        </div>

        {activeModuleId === "mlb-innings" && (
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <div className="inline-flex flex-wrap rounded-lg border border-border bg-card p-0.5 max-w-full">
              <button
                type="button"
                onClick={() => setMainView("explorer")}
                className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-bold flex items-center gap-1.5 ${
                  mainView === "explorer" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid="view-explorer"
              >
                <Layers size={13} /> Season Explorer
              </button>
              <button
                type="button"
                onClick={() => setMainView("slate")}
                className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-bold flex items-center gap-1.5 ${
                  mainView === "slate" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid="view-slate"
              >
                <Calendar size={13} /> Today&apos;s Slate
              </button>
              <button
                type="button"
                onClick={() => setMainView("summary")}
                className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-bold flex items-center gap-1.5 ${
                  mainView === "summary" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid="view-summary"
              >
                <BookOpen size={13} /> Summary &amp; Guide
              </button>
            </div>
            <button
              type="button"
              onClick={() => setRefreshNonce(n => n + 1)}
              className="px-2.5 sm:px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-semibold text-foreground hover:bg-accent inline-flex items-center gap-1.5 shrink-0"
              data-testid="btn-refresh-breakdown"
            >
              <RefreshCw size={13} className={isFetching ? "animate-spin" : ""} /> Refresh
            </button>
          </div>
        )}
      </div>

      {/* ── MODULE 1: MLB RUNS & HITS BY INNING ───────────────────────────── */}
      {activeModuleId === "mlb-innings" && (
        <>

      {/* Highlights Stat Bar */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] text-muted-foreground font-semibold">Highest-Scoring Inning</p>
            <p className="text-xl font-black font-mono text-foreground mt-0.5">
              {data.highlights.topInning?.label ?? "—"} <span className="text-sm font-bold text-primary">({data.highlights.topInning?.runs.toLocaleString()})</span>
            </p>
            <p className="text-[10px] text-muted-foreground mt-0.5">1st inning: {data.highlights.firstInning?.runs.toLocaleString()} runs</p>
          </div>

          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] text-muted-foreground font-semibold">1st-Inning Home Edge (YRFI)</p>
            <p className="text-xl font-black font-mono text-green-700 mt-0.5">
              {data.highlights.firstInning?.botYrfiPct}% <span className="text-xs text-muted-foreground font-normal">vs {data.highlights.firstInning?.topYrfiPct}% top</span>
            </p>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              Bot 1st: {data.highlights.firstInning?.botRuns.toLocaleString()} R · Top 1st: {data.highlights.firstInning?.topRuns.toLocaleString()} R
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] text-muted-foreground font-semibold">9th-Inning Home Drop-Off</p>
            <p className="text-xl font-black font-mono text-amber-700 mt-0.5">
              {data.highlights.ninthInning?.homeRatioPct}% <span className="text-xs text-muted-foreground font-normal">of road 9th runs</span>
            </p>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              Home teams skip bot 9th when ahead — BTS road PA edge
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] text-muted-foreground font-semibold">Top Single-Team Inning</p>
            <p className="text-xl font-black font-mono text-foreground mt-0.5">
              {data.highlights.topTeamSpike?.abbr ?? "—"} {data.highlights.topTeamSpike?.inning} <span className="text-sm font-bold text-primary">({data.highlights.topTeamSpike?.runs})</span>
            </p>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              {data.highlights.topTeamSpike?.team} · click any team to inspect
            </p>
          </div>
        </div>
      )}

      {/* Shared Filter Bar for Explorer + Summary & Guide */}
      {(mainView === "explorer" || mainView === "summary") && (
          <div className="rounded-xl border border-border bg-card p-3.5 space-y-3" data-testid="breakdown-filters">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold text-muted-foreground mr-1 inline-flex items-center gap-1">
                  <Filter size={12} /> Visual:
                </span>
                {([
                  ["radial", "League Radial"],
                  ["teams", "30-Team Grid"],
                  ["split", "Home vs. Road Split"],
                ] as [ExplorerMode, string][]).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setExplorerMode(k)}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold border ${
                      explorerMode === k ? "bg-primary/10 text-primary border-primary/30" : "border-border text-muted-foreground hover:bg-accent"
                    }`}
                    data-testid={`mode-${k}`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {(Object.keys(METRIC_LABELS) as MetricKey[]).map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMetric(m)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${
                      metric === m ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground hover:bg-accent"
                    }`}
                    data-testid={`metric-${m}`}
                  >
                    {METRIC_LABELS[m]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/60 text-xs">
              <select
                value={season}
                onChange={e => setSeason(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold"
                data-testid="filter-season"
              >
                <option value="auto">
                  Auto ({data?.meta.activeSeason ?? availableSeasons[0]} — Current)
                </option>
                {availableSeasons.map(y => (
                  <option key={y} value={String(y)}>{y} Season</option>
                ))}
              </select>

              <select
                value={gameType}
                onChange={e => setGameType(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold"
              >
                <option value="all">Regular + Playoffs</option>
                <option value="regular">Regular Season Only</option>
                <option value="postseason">Postseason Only</option>
              </select>

              <select
                value={windowRange}
                onChange={e => setWindowRange(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold"
              >
                <option value="full">Full Season</option>
                <option value="30d">Last 30 Days</option>
                <option value="14d">Last 14 Days</option>
              </select>

              <select
                value={split}
                onChange={e => setSplit(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold"
              >
                <option value="all">All Halves (Home + Road)</option>
                <option value="home">Home (Bottom Half)</option>
                <option value="away">Road (Top Half)</option>
              </select>

              <select
                value={division}
                onChange={e => { setDivision(e.target.value); setTeamFilter(""); }}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold"
              >
                {DIVISIONS.map(d => <option key={d} value={d}>{d === "All" ? "All Divisions" : d}</option>)}
              </select>

              <select
                value={teamFilter}
                onChange={e => setTeamFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground font-semibold"
                data-testid="filter-team"
              >
                <option value="">All 30 Teams</option>
                {(data?.teams ?? []).map(t => (
                  <option key={t.id} value={t.abbr}>{t.name} ({t.abbr})</option>
                ))}
              </select>

              {(teamFilter || division !== "All" || split !== "all" || windowRange !== "full" || gameType !== "all") && (
                <button
                  type="button"
                  onClick={() => {
                    setTeamFilter(""); setDivision("All"); setSplit("all");
                    setWindowRange("full"); setGameType("all");
                    setSelectedInning(null); setDrillTeamAbbr(null);
                  }}
                  className="px-2 py-1 rounded-md text-xs text-red-600 hover:bg-red-500/10 font-semibold inline-flex items-center gap-1"
                >
                  <X size={12} /> Reset
                </button>
              )}
            </div>
          </div>
      )}

      {/* ── VIEW 1: SEASON EXPLORER ────────────────────────────────────────── */}
      {mainView === "explorer" && (
        <>
          {data && (
            <LiveDataSummaryCard
              moduleId="mlb-innings"
              liveContext={{
                data,
                activeTeam,
                activeInning,
                selectedInning,
                metric,
                gameType,
                windowRange,
                split,
                division,
              }}
              onClearSelection={selectedInning != null ? () => setSelectedInning(null) : undefined}
            />
          )}
          {isLoading ? (
            <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
              Loading {season} MLB inning-by-inning data from the MLB Stats API...
            </div>
          ) : data && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left / Main visual panel */}
              <div className="lg:col-span-7 rounded-xl border border-border bg-card p-4">
                {explorerMode === "teams" ? (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="text-sm font-bold text-foreground">30-Team Inning Profiles ({METRIC_LABELS[metric]})</h2>
                      <span className="text-[11px] text-muted-foreground">Click any team for full breakdown</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                      {data.teams.map(t => (
                        <MiniTeamRadial
                          key={t.id}
                          team={t}
                          metric={metric}
                          selected={drillTeamAbbr === t.abbr}
                          onClick={() => { setDrillTeamAbbr(t.abbr); setSelectedInning(null); }}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <div>
                        <h2 className="text-sm font-bold text-foreground">
                          {explorerMode === "split"
                            ? `Home (Bottom) vs. Road (Top) by Inning — ${METRIC_LABELS[metric]}`
                            : `Every MLB ${METRIC_LABELS[metric]} by Inning${teamFilter ? ` · ${teamFilter}` : ""}`}
                        </h2>
                        <p className="text-[11px] text-muted-foreground">
                          {explorerMode === "split"
                            ? "Blue = Road (Top) · Orange = Home (Bottom) · Click any slice to inspect"
                            : "Each slice = 1 inning, colored by team · Click any slice to drill down"}
                        </p>
                      </div>
                      {selectedInning != null && (
                        <button
                          type="button"
                          onClick={() => setSelectedInning(null)}
                          className="text-xs text-primary font-semibold hover:underline"
                        >
                          Show all innings
                        </button>
                      )}
                    </div>

                    <LeagueRadialChart
                      innings={data.innings}
                      teams={data.teams}
                      metric={metric}
                      selectedInning={selectedInning}
                      onSelectInning={inn => { setSelectedInning(prev => prev === inn ? null : inn); setDrillTeamAbbr(null); }}
                      splitMode={explorerMode === "split"}
                      centerLabel={centerLabel}
                      centerSub={centerSub}
                    />
                  </div>
                )}
              </div>

              {/* Right Drill-Down Panel */}
              <div className="lg:col-span-5 rounded-xl border border-border bg-card p-4 space-y-4" data-testid="drilldown-panel">
                {activeTeam ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="w-3 h-3 rounded-full inline-block" style={{ background: activeTeam.color }} />
                          <h3 className="text-base font-black text-foreground">{activeTeam.name}</h3>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {activeTeam.division} · {activeTeam.games} games · {activeTeam.totalRuns} R / {activeTeam.totalHits} H
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => { setDrillTeamAbbr(null); setTeamFilter(""); }}
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        <X size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg border border-border bg-background/60 p-2">
                        <div className="text-[10px] text-muted-foreground">YRFI Top / Bot</div>
                        <div className="text-xs font-mono font-bold text-foreground mt-0.5">
                          {activeTeam.yrfiTopPct}% / {activeTeam.yrfiBotPct}%
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-2">
                        <div className="text-[10px] text-muted-foreground">F5 vs BP Off</div>
                        <div className="text-xs font-mono font-bold text-foreground mt-0.5">
                          {activeTeam.f5RunsPerG} / {activeTeam.bpRunsPerG}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/60 p-2">
                        <div className="text-[10px] text-muted-foreground">BTS Traffic</div>
                        <div className="text-xs font-bold text-primary mt-0.5">
                          {activeTeam.lineupTrafficTier} ({activeTeam.lineupTrafficScore})
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="text-[10px] uppercase text-muted-foreground border-b border-border">
                          <tr>
                            <th className="text-left py-1.5">Inn</th>
                            <th className="text-right py-1.5">Runs</th>
                            <th className="text-right py-1.5">Hits</th>
                            <th className="text-right py-1.5">Score %</th>
                            <th className="text-right py-1.5">Allow R</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => {
                            const x = activeTeam.innings[String(i)];
                            if (!x) return null;
                            const isPeak = i === activeTeam.peakInning;
                            return (
                              <tr key={i} className={`border-b border-border/50 last:border-0 ${isPeak ? "bg-primary/5 font-bold" : ""}`}>
                                <td className="py-1.5">{i === 10 ? "Extras" : `${i}`}</td>
                                <td className="py-1.5 text-right font-mono">{x.runs}</td>
                                <td className="py-1.5 text-right font-mono">{x.hits}</td>
                                <td className="py-1.5 text-right font-mono">{x.scoringFreq}%</td>
                                <td className="py-1.5 text-right font-mono text-muted-foreground">{x.allowedRuns}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-border/60">
                      <button
                        type="button"
                        onClick={() => { setTeamFilter(activeTeam.abbr); setMainView("slate"); }}
                        className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1"
                      >
                        See {activeTeam.abbr} in Slate Matrix <ArrowUpRight size={13} />
                      </button>
                      <a href="/#/bts" className="text-xs font-semibold text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
                        Open BTS Tab <ArrowUpRight size={12} />
                      </a>
                    </div>
                  </>
                ) : activeInning ? (
                  <>
                    <div className="flex items-start justify-between">
                      <div>
                        <h3 className="text-base font-black text-foreground">{activeInning.label} Inning Drill-Down</h3>
                        <p className="text-xs text-muted-foreground">
                          {activeInning.runs.toLocaleString()} runs · {activeInning.hits.toLocaleString()} hits · {activeInning.scoringFreq}% scoring freq
                        </p>
                      </div>
                      <button type="button" onClick={() => setSelectedInning(null)} className="text-muted-foreground hover:text-foreground">
                        <X size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-blue-700">Top (Road)</div>
                        <div className="text-base font-black font-mono text-foreground">{activeInning.topRuns.toLocaleString()} R</div>
                        <div className="text-[11px] text-muted-foreground font-mono">
                          {activeInning.topHits.toLocaleString()} H · {activeInning.topScoringFreq}% score
                        </div>
                      </div>
                      <div className="rounded-lg border border-orange-500/25 bg-orange-500/5 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-orange-700">Bottom (Home)</div>
                        <div className="text-base font-black font-mono text-foreground">{activeInning.botRuns.toLocaleString()} R</div>
                        <div className="text-[11px] text-muted-foreground font-mono">
                          {activeInning.botHits.toLocaleString()} H · {activeInning.botScoringFreq}% score
                        </div>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-[11px] font-bold uppercase text-muted-foreground mb-1.5">Top 6 Offenses in the {activeInning.label}</h4>
                      <div className="space-y-1">
                        {[...data.teams]
                          .sort((a, b) => (b.innings[String(activeInning.inning)]?.runs ?? 0) - (a.innings[String(activeInning.inning)]?.runs ?? 0))
                          .slice(0, 6)
                          .map(t => {
                            const x = t.innings[String(activeInning.inning)];
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => setDrillTeamAbbr(t.abbr)}
                                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-accent text-xs"
                              >
                                <span className="flex items-center gap-2 font-semibold">
                                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: t.color }} />
                                  {t.name}
                                </span>
                                <span className="font-mono text-foreground font-bold">
                                  {x?.runs ?? 0} R <span className="text-muted-foreground font-normal">({x?.hits ?? 0} H)</span>
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <h3 className="text-sm font-bold text-foreground">Inning-by-Inning Summary</h3>
                      <p className="text-[11px] text-muted-foreground">Click any inning row or radial slice to drill down</p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="text-[10px] uppercase text-muted-foreground border-b border-border">
                          <tr>
                            <th className="text-left py-1.5">Inning</th>
                            <th className="text-right py-1.5">Runs</th>
                            <th className="text-right py-1.5">Top / Bot</th>
                            <th className="text-right py-1.5">Hits</th>
                            <th className="text-right py-1.5">Score %</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.innings.map(b => (
                            <tr
                              key={b.inning}
                              onClick={() => setSelectedInning(b.inning)}
                              className="border-b border-border/50 last:border-0 hover:bg-accent/50 cursor-pointer"
                            >
                              <td className="py-1.5 font-bold">{b.label}</td>
                              <td className="py-1.5 text-right font-mono font-semibold">{b.runs.toLocaleString()}</td>
                              <td className="py-1.5 text-right font-mono text-muted-foreground">
                                {b.topRuns.toLocaleString()} / {b.botRuns.toLocaleString()}
                              </td>
                              <td className="py-1.5 text-right font-mono">{b.hits.toLocaleString()}</td>
                              <td className="py-1.5 text-right font-mono">{b.scoringFreq}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ── VIEW 2: TODAY'S SLATE INNING MATRIX ────────────────────────────── */}
      {mainView === "slate" && (
        <div className="space-y-4" data-testid="slate-matrix-view">
          <div className="rounded-xl border border-border bg-card p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {([
                ["all", "All Matchups"],
                ["top_1st", "Top 1st-Inning (YRFI)"],
                ["5th_fatigue", "5th-Inning Fatigue"],
                ["weak_bullpen", "Weak Bullpens (7th–9th)"],
                ["high_traffic", "Best for BTS (High Traffic)"],
              ] as [string, string][]).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSlateTag(k)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                    slateTag === k ? "bg-primary/10 text-primary border-primary/30" : "border-border text-muted-foreground hover:bg-accent"
                  }`}
                  data-testid={`slate-filter-${k}`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {slateData && (
              <span className="text-[11px] text-muted-foreground" data-testid="slate-header-label">
                <strong className="text-foreground">{slateData.slateLabel || `Slate date: ${slateData.slateDate}`}</strong>
                {slateData.isOffseasonFallback ? ` · projected with ${slateData.season} inning profiles` : ""}
              </span>
            )}
          </div>

          {slateLoading ? (
            <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
              Building matchup inning heat strips...
            </div>
          ) : !filteredSlate.length ? (
            <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
              No matchups match this filter. Try switching to All Matchups.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredSlate.map(m => {
                const isExp = expandedGame === m.gamePk;
                const btsPicks: any[] = (btsData?.picks ?? []).filter((p: any) => {
                  const pt = String(p.teamAbbr || p.team || "").toUpperCase();
                  return pt === m.away.abbr || pt === m.home.abbr;
                });
                const yrfiStyle =
                  m.yrfi.lean === "YRFI" ? "bg-green-500/15 text-green-700" :
                  m.yrfi.lean === "NRFI" ? "bg-blue-500/15 text-blue-700" :
                  "bg-slate-500/10 text-muted-foreground";

                return (
                  <div key={m.gamePk} className="rounded-xl border border-border bg-card overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedGame(isExp ? null : m.gamePk)}
                      className="w-full p-3.5 text-left hover:bg-accent/30 transition-colors"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="min-w-[210px]">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-black text-foreground">
                              {m.away.abbr} @ {m.home.abbr}
                            </span>
                            {m.stageLabel && (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  m.stageLabel === "Opening Day"
                                    ? "bg-primary/15 text-primary border border-primary/30"
                                    : m.stageLabel === "Postseason"
                                    ? "bg-purple-500/15 text-purple-700"
                                    : "bg-slate-500/10 text-muted-foreground"
                                }`}
                              >
                                {m.stageLabel}{m.dateOnly ? ` · ${m.dateOnly}` : ""}
                              </span>
                            )}
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${yrfiStyle}`}>
                              {m.yrfi.lean === "PASS" ? `YRFI ${m.yrfi.combinedProb}%` : `${m.yrfi.lean} ${m.yrfi.combinedProb}%`}
                            </span>
                            {(m.away.lineupTrafficTier === "High" || m.home.lineupTrafficTier === "High") && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700">
                                BTS Traffic
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            {m.venue || `${m.away.name} at ${m.home.name}`} · F5 {m.f5VsFull.projectedF5Total} · Late {m.f5VsFull.projectedLateTotal}
                          </div>
                        </div>

                        {/* 9-inning heat strip */}
                        <div className="grid grid-cols-9 gap-1 flex-1 max-w-xl">
                          {m.innings.map(inn => {
                            const bg =
                              inn.combinedHeat >= 75 ? "rgba(239,68,68,0.22)" :
                              inn.combinedHeat >= 60 ? "rgba(245,158,11,0.18)" :
                              "rgba(100,116,139,0.08)";
                            return (
                              <div
                                key={inn.inning}
                                className="rounded px-1 py-1 text-center border border-border/40"
                                style={{ background: bg }}
                                title={`${inn.label}: ${m.away.abbr} ${inn.awayRunRate} R/G · ${m.home.abbr} ${inn.homeRunRate} R/G`}
                              >
                                <div className="text-[9px] font-bold text-muted-foreground">{inn.inning}</div>
                                <div className="text-[10px] font-mono font-bold text-foreground">{inn.combinedHeat}</div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </button>

                    {isExp && (
                      <div className="px-4 pb-4 pt-3 border-t border-border bg-background/50 space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div className="rounded-lg border border-border bg-card p-3">
                            <div className="font-bold text-foreground flex items-center gap-1.5 mb-1">
                              <Flame size={13} className="text-orange-600" /> 1st-Inning Split
                            </div>
                            <p className="text-muted-foreground">{m.yrfi.reason}</p>
                            <p className="font-mono text-[11px] mt-1.5 text-foreground">
                              {m.away.abbr} Top 1st: {m.yrfi.top1stPct}% · {m.home.abbr} Bot 1st: {m.yrfi.bot1stPct}%
                            </p>
                          </div>
                          <div className="rounded-lg border border-border bg-card p-3">
                            <div className="font-bold text-foreground flex items-center gap-1.5 mb-1">
                              <Shield size={13} className="text-primary" /> F5 vs. Bullpen &amp; BTS Traffic
                            </div>
                            <p className="text-muted-foreground">{m.f5VsFull.lean}</p>
                            <p className="font-mono text-[11px] mt-1.5 text-foreground">
                              Road 9th PA edge: <strong>{m.away.abbr}</strong> ({m.away.lineupTrafficTier} traffic) · {m.home.abbr} ({m.home.lineupTrafficTier} traffic)
                            </p>
                          </div>
                        </div>

                        {btsPicks.length > 0 && (
                          <div className="rounded-lg border border-border bg-card p-3">
                            <div className="text-xs font-bold text-foreground mb-1.5">Active BTS Candidates in This Matchup</div>
                            <div className="flex flex-wrap gap-2">
                              {btsPicks.map((p: any) => (
                                <a
                                  key={p.playerId || p.name}
                                  href="/#/bts"
                                  className="px-2.5 py-1 rounded-lg border border-border bg-background text-xs font-semibold hover:bg-accent"
                                >
                                  {p.name} ({p.teamAbbr || p.team}) · {Math.round(p.hitProb || p.probability || 0)}% · ~{p.expectedPA} PA
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-4 text-xs">
                          <button
                            type="button"
                            onClick={() => { setDrillTeamAbbr(m.away.abbr); setMainView("explorer"); }}
                            className="font-semibold text-primary hover:underline"
                          >
                            Inspect {m.away.abbr} Full Season Profile
                          </button>
                          <button
                            type="button"
                            onClick={() => { setDrillTeamAbbr(m.home.abbr); setMainView("explorer"); }}
                            className="font-semibold text-primary hover:underline"
                          >
                            Inspect {m.home.abbr} Full Season Profile
                          </button>
                          <a href="/#/bts" className="font-semibold text-muted-foreground hover:text-foreground inline-flex items-center gap-1 ml-auto">
                            Open Beat the Streak <ArrowUpRight size={12} />
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {mainView === "summary" && (
        <BreakdownSummaryGuide
          moduleId="mlb-innings"
          liveContext={{
            data,
            activeTeam,
            activeInning,
            metric,
            gameType,
            windowRange,
            split,
            division,
          }}
        />
      )}
        </>
      )}

      {activeModuleId !== "mlb-innings" && (
        <DataBreakdownModuleRenderer moduleId={activeModuleId} />
      )}
    </div>
  );
}
