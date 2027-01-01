import { matchVerifiedStrategies } from "./verified-match";
import { TRACKING_LABEL, VERIFIED_LABEL } from "./strategy-evidence";
import { gameFinished, type BoardStatus } from "./board-lock";
import { americanOf, cardCategory, hitRateFor, priceCheckFor, sourceBelowMinimum, stakeFor, strongEligible, type PriceCheck, type Rec } from "./best-bets-v2";
import { selectBoardProps } from "./nfl-prop-rules";
/**
 * Best Bets — one ranked list of today's bets to take, pulled from every
 * signal source in the app. Ranking is "proven record first":
 *   Verified  → line-movement strategy hit. Shown as "Tracking – not verified" until
 *               its rule passes on lines frozen before start (shared/strategy-evidence.ts).
 *               The internal tier key stays "Verified" so order and saved picks do not change.
 *   Strong    → NFL/NBA display requires a separate evidence review
 *   Lean      → single signal
 *   Unverified→ model edge too large to trust (e.g. 98% vs 50%) — shown last
 * All sources refresh on their own intervals, so the board stays live.
 */

/** Tracking: shown below Lean until its strategy or source earns Strong (shared/best-bets-v2.ts). */
export type BetTier = "Verified" | "Strong" | "Lean" | "Tracking" | "Unverified";
export const TIER_ORDER: Record<BetTier, number> = { Verified: 0, Strong: 1, Lean: 2, Tracking: 2.5, Unverified: 3 };
export const TRACKING_TIER_LABEL = "Tracking";

import {matchupLookup,reviewMatchup,supportedSport,type MatchupEvidence} from "./matchup";
export interface BestBet extends MatchupEvidence {
  /** Frozen Brain classification at first capture, absent on legacy cards. */
  entryAction?:import("./bet-entry").Bucket;
  watchOnly?:boolean;
  riskUnits?:number;
  reviewPR?:number;
  mlQuote?: {id:string;book:string;updated:string;checked:string;price:number;limit:number};
  permanentId?: string;
  id: string;
  tier: BetTier;
  sport: string;
  source: "Verified Strategy" | "Favorite" | "Sharp Money" | "NFL Pick of the Week" | "NFL Prop" | "Beat the Streak" | "Top Play" | "Daily Minimum" | "Parlay Check Model";
  pick: string;
  odds?: string;
  matchup?: string;
  gameTime?: string | null;
  edge?: { model?: number | null; book?: number | null; pct?: number | null; label?: string };
  record?: string;
  reasons: string[];
  /** Plain-English instruction: what to bet, at what price, and when it wins. */
  howTo?: string;
  link: string;
  score: number; // secondary sort within tier (higher = better)
  rawTier?: BetTier; // tier before auto-demotion (what the track record measures)
  /** Display label for the tier. Verified Strategy cards read "Tracking – not verified" until pregame evidence passes. */
  displayTier?: string;
  /** True only when the card's strategy passed the pregame evidence check. */
  pregameVerified?: boolean;
  grade?: Record<string, any>; // how the server grades this card after the game
  /** Lock status: held on the board until the game is over; red when no longer recommended. */
  status?: BoardStatus;
  /** Break-even for the card's price next to its expected hit rate (display; a gate only with BEST_BETS_V2). */
  priceCheck?: PriceCheck;
  /** Source group used for the goal tracker and private Tracking. */
  category?: string;
  /** Suggested stake in units and a short note (Tracking 0.5u; with BEST_BETS_V2 also heavy prices and the per-game cap). */
  stakeUnits?: number;
  stakeNote?: string;
  /** BEST_BETS_V2 only: "PASS" when the price is too short for the expected hit rate. */
  priceGate?: "PASS";
  /** BEST_BETS_V2 only: logged but kept off the public board until the source earns its way back. */
  privateTracking?: boolean;
}

/** Edges above this are almost always a calibration problem, not a real bet. */
export const MAX_CREDIBLE_EDGE = 10;
/** Keep issued terms in the log. An old label or a tier downgrade is not a review. */
export function displayCard(b:BestBet):BestBet{
  if(!["NBA","NFL"].includes(b.sport)||b.reviewPR)return b;
  const status=b.status;
  const tracking=b.tier==="Strong"||b.tier==="Verified";
  const converted=b.grade?.market==="ml"&&(/-sp-/.test(b.id)||b.reasons.some(s=>s.startsWith("The signal is on the spread;")));
  const caution=status?.state==="started"&&(!status.lastState||status.lastState==="recommended")
    ? {...status,text:"Game started. Original signal locked for grading."}
    : status?.state==="recommended"
    ? {...status,text:"Original signal still active. PASS for a new entry without a reviewed price. If bought, HOLD. Do not double up."+
      (status.now?" "+status.now+".":"")} : status;
  return {...b,howTo:undefined,status:caution,
    reasons:b.reasons.filter(s=>!s.includes("Shown as Strong until it recovers.")&&
      !(s.startsWith("Sharp money agrees:")&&(converted||b.reasons.some(other=>other.startsWith("Sharp money:")))))
      .map(s=>s.startsWith("The signal is on the spread;")?"This was a spread signal, not a reviewed moneyline forecast.":
        s.replace(/, best used as a parlay leg/i,". A likely win does not establish value.")),
    ...(tracking?{tier:"Verified" as const,displayTier:TRACKING_LABEL}:{})};
}
/** Max props promoted to Strong so one source can't flood the board. */
const MAX_STRONG_PROPS = 5;

export const fmtOdds = (n: number | null | undefined) => (n == null ? undefined : n > 0 ? `+${n}` : `${n}`);
export const fmtLine = (n: number | null | undefined) => (n == null ? "" : n === 0 ? "PK" : n > 0 ? `+${n}` : `${n}`);
export const short = (t: string) => t.split(" ").pop() || t;

/**
 * Turn a strategy label like "Commanders ML (95% tix)" into the actual bet to place,
 * e.g. { pick: "Washington Commanders ML", odds: "-210", note: "95% tix" }.
 */
export function cleanTeamBet(g: any, label: string): { pick: string; odds?: string; note?: string } {
  const note = (label.match(/\(([^)]*)\)/)?.[1] ?? "").trim() || undefined;
  const base = label.replace(/\s*\([^)]*\)/g, "").trim();
  const away = String(g.awayTeam ?? ""), home = String(g.homeTeam ?? "");
  const total = g.total?.current;
  if (/^over\b/i.test(base)) return { pick: `Over ${total ?? ""}`.trim(), note };
  if (/^under\b/i.test(base)) return { pick: `Under ${total ?? ""}`.trim(), note };
  const isAway = away && base.startsWith(short(away)) ? true : home && base.startsWith(short(home)) ? false : null;
  if (isAway == null) return { pick: base, note };
  const team = isAway ? away : home;
  if (/\bML\b/.test(base)) return { pick: `${team} ML`, odds: fmtOdds(isAway ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent), note };
  // Spread / puck line — line API reports the away side's spread
  const cur = g.spread?.current;
  if (typeof cur === "number") return { pick: `${team} ${fmtLine(isAway ? cur : -cur)}`, note };
  return { pick: base, note };
}


/** "−210" → "risk $210 to win $100"; "+114" → "risk $100 to win $114". */
function payoutText(odds: number | null | undefined): string {
  if (typeof odds !== "number" || odds === 0) return "";
  return odds < 0 ? `risk $${Math.abs(odds)} to win $100` : `risk $100 to win $${odds}`;
}

/** Plain-English "how to bet" line for a team card. */
export function betInstruction(g: any, market: "ml" | "spread" | "total", side: string): string {
  const team = side === "away" ? g.awayTeam : side === "home" ? g.homeTeam : "";
  const sp = String(g.sport ?? "").toLowerCase();
  const unit = sp === "nhl" ? "goals" : sp === "mlb" ? "runs" : "points";
  if (market === "total") {
    const t = g.total?.current;
    const dir = side === "over" ? "Over" : "Under";
    const win = typeof t === "number" ? (side === "over" ? `the teams combine for more than ${t} ${unit}` : `the teams combine for fewer than ${t} ${unit}`) : "";
    return `Bet the ${dir}${typeof t === "number" ? ` ${t}` : ""} on the game total.${win ? ` Wins if ${win}.` : ""}`;
  }
  if (market === "spread") {
    const cur = g.spread?.current;
    const line = typeof cur === "number" ? (side === "away" ? cur : -cur) : null;
    const lineTxt = sp === "nhl" ? "puck line" : sp === "mlb" ? "run line" : "spread";
    if (line != null && line > 0) {
      const lose = Number.isInteger(line) ? `${line - 1}` : `${Math.floor(line)}`;
      return `Bet ${team} +${line} on the ${lineTxt}. Wins if they win the game or lose by ${lose === "1" ? "1" : `${lose} or fewer`} ${lose === "1" ? unit.replace(/s$/, "") : unit}.`;
    }
    return `Bet ${team} ${line ?? ""} on the ${lineTxt}.`;
  }
  const ml = side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent;
  const pay = payoutText(ml);
  const heavy = typeof ml === "number" && ml <= -400 ? " A likely win does not establish value." : "";
  return `Bet ${team} to win the game (moneyline)${typeof ml === "number" ? ` at ${fmtOdds(ml)}` : ""}${pay ? `: ${pay}` : ""}.${heavy}`;
}

/** Plain-English reason for a Verified Strategy hit, using the game's betting splits. */
function strategyReason(id: string, g: any, side: string, fromSpread: boolean): string {
  const team = side === "away" ? g.awayTeam : side === "home" ? g.homeTeam : "";
  const other = side === "away" ? g.homeTeam : g.awayTeam;
  const mlTix = side === "away" ? g.moneyline?.awayPublic : g.moneyline?.homePublic;
  const mlMoney = side === "away" ? g.moneyline?.awayMoney : g.moneyline?.homeMoney;
  const spTix = side === "away" ? g.spread?.awayPublic : g.spread?.homePublic;
  const spOtherTix = side === "away" ? g.spread?.homePublic : g.spread?.awayPublic;
  switch (id) {
    case "nfl-ml-fav80":
      return `${mlTix ?? "80+"}% of moneyline bets are on ${team}, a moderate favorite. NFL favorites at −105 to −220 with this much public support have won at a high rate.`;
    case "nfl-ml-sharp15":
    case "nba-ml-sharp15":
      return `Sharp money: ${team} has ${mlMoney ?? "?"}% of the moneyline dollars from only ${mlTix ?? "?"}% of the bets, so bigger bettors are on them.`;
    case "nba-sp-fade-dog70":
      return `${spOtherTix ?? "65+"}% of spread bets are on the underdog ${other}. Betting against a heavily backed NBA underdog when the favorite is −200 or shorter has paid off.`;
    case "nhl-puck-follow75":
      return fromSpread
        ? `${spTix ?? "75+"}% of puck-line bets are on ${team} −1.5. Recommended as the moneyline instead, so they only need to win, not win by 2.`
        : `${spTix ?? "70+"}% of puck-line bets are on ${team} +1.5. Following the public on the NHL +1.5 side has hit at a high rate.`;
    case "all-tot-contrarian-sharp20": {
      const o = side === "over";
      const t = o ? g.total?.overPublic : g.total?.underPublic, m = o ? g.total?.overMoney : g.total?.underMoney;
      return `Sharp money on the ${o ? "Over" : "Under"}: only ${t ?? "?"}% of bets but ${m ?? "?"}% of the money.`;
    }
    case "nfl-tot-fade-under80":
      return `${g.total?.underPublic ?? "80+"}% of bets are on the Under. Going against the public to the Over has paid off in the NFL.`;
    default:
      return "";
  }
}

/** Only a sharp-money note for the SAME market as the pick: agrees → support, opposes → caution. */
function sharpNote(g: any, market: "ml" | "spread" | "total", side: string): string | null {
  const sh = g?.sharp;
  if (!sh) return null;
  const mk = [market === "ml" ? "moneyline" : market];
  for (const k of mk) {
    const sig = sh[k];
    if (!sig?.side || !sig?.reason) continue;
    return sig.side === side ? `Sharp money agrees: ${sig.reason}.` : `Heads up, sharp money leans the other way: ${sig.reason}.`;
  }
  return null;
}


/** Daily-minimum fill candidates from a day's games, best first:
 *  NHL/MLB +1.5 underdog with ≥50% of tickets (dog ML +150 or shorter), then the heaviest ML favorite (−150 or shorter). */
export type MinCand = { g: any; market: "ml" | "spread"; side: "away" | "home"; rank: number; why: string };
export function dailyMinimumCands(games: any[]): MinCand[] {
  const dogs: MinCand[] = [], favs: MinCand[] = [];
  for (const g of games) {
    const sp = String(g.sport ?? "").toLowerCase();
    for (const side of ["away", "home"] as const) {
      const ml = side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent;
      const tix = side === "away" ? g.spread?.awayPublic : g.spread?.homePublic;
      if (typeof ml !== "number") continue;
      if ((sp === "nhl" || sp === "mlb") && isPlusSpread(g, side) && typeof tix === "number" && tix >= 50 && ml <= 150)
        dogs.push({ g, market: "spread", side, rank: tix, why: `${tix}% of tickets on the +1.5 underdog, ML ${fmtOdds(ml)}` });
      if (ml <= -150) favs.push({ g, market: "ml", side, rank: -ml, why: `Heaviest favorite on the board (${fmtOdds(ml)})` });
    }
  }
  dogs.sort((a, b) => b.rank - a.rank); favs.sort((a, b) => b.rank - a.rank);
  return [...dogs, ...favs];
}

/** True when the team is getting points (e.g. +3.5, puck line +1.5). Line API reports the away side's spread. */
export function isPlusSpread(g: any, side: string): boolean {
  const cur = g?.spread?.current;
  if (typeof cur !== "number") return false;
  return (side === "away" ? cur : -cur) > 0;
}

/**
 * One-year backtest filters (Dec 2025–Dec 2026, 5,036 games): 451-240 (65%) → 294-113 (72%), +51u → +57u.
 * Returns false when a Verified Strategy hit should be skipped on Best Bets.
 */
export function passesBestBetFilter(stratId: string, g: any, side: string): boolean {
  const mlOdds = side === "away" ? g?.moneyline?.awayCurrent : side === "home" ? g?.moneyline?.homeCurrent : null;
  const sport = String(g?.sport ?? "").toLowerCase();
  switch (stratId) {
    case "nhl-puck-follow75": return isPlusSpread(g, side) || (typeof mlOdds === "number" && mlOdds <= -250); // +1.5 side, or −1.5 favorite at ML −250 or shorter (bet as ML)
    case "nba-ml-sharp15": return typeof mlOdds === "number" && mlOdds <= 120; // favorites + short dogs (≤ +120)
    case "nba-sp-fade-dog70": return typeof mlOdds === "number" && mlOdds <= -200; // favorite −200 or shorter
    case "nfl-ml-sharp15": return typeof mlOdds === "number" && mlOdds <= 150;     // no dogs above +150
    case "all-tot-contrarian-sharp20": return sport !== "nhl";           // no NHL totals
    default: return true;
  }
}

/**
 * Slightly wider Best Bets entry points (backtest: days with a game pick in the NBA/NHL
 * season 103 → 133 of 159, win rate 72.2% → 71.3%, +56.7u → +57.5u). Best Bets only; the
 * Verified Strategy badges elsewhere keep their original thresholds.
 *   • NHL puck line: +1.5 side at ≥70% of tickets (was ≥75%)
 *   • NHL ≥75% on the −1.5 favorite: bet the favorite ML when it is −250 or shorter
 *   • NBA fade public dog: ≥65% of tickets on the dog (was ≥70%)
 */
export function widenedHits(g: any, existing: Array<{ id: string }>): Array<{ id: string; label: string; detail: string }> {
  const out: Array<{ id: string; label: string; detail: string }> = [];
  const sport = String(g?.sport ?? "").toLowerCase();
  const awayShort = String(g?.awayTeam ?? "").split(" ").pop() || g?.awayTeam;
  const homeShort = String(g?.homeTeam ?? "").split(" ").pop() || g?.homeTeam;
  const at = g?.spread?.awayPublic, ht = g?.spread?.homePublic, cur = g?.spread?.current;
  const has = (id: string) => existing.some(h => h.id === id);
  if (sport === "nhl" && !has("nhl-puck-follow75") && typeof cur === "number") {
    if (typeof at === "number" && at >= 70 && cur > 0) out.push({ id: "nhl-puck-follow75", label: `${awayShort} Puck Line (${at}% tix)`, detail: "NHL Follow ≥70% public on +1.5" });
    else if (typeof ht === "number" && ht >= 70 && cur < 0) out.push({ id: "nhl-puck-follow75", label: `${homeShort} Puck Line (${ht}% tix)`, detail: "NHL Follow ≥70% public on +1.5" });
  }
  if (sport === "nba" && !has("nba-sp-fade-dog70") && typeof cur === "number") {
    if (typeof at === "number" && at >= 65 && cur > 0) out.push({ id: "nba-sp-fade-dog70", label: `${homeShort} ATS (fade ${at}% dog)`, detail: "NBA Fade ≥65% Public Dog" });
    else if (typeof ht === "number" && ht >= 65 && cur < 0) out.push({ id: "nba-sp-fade-dog70", label: `${awayShort} ATS (fade ${ht}% dog)`, detail: "NBA Fade ≥65% Public Dog" });
  }
  return out;
}

/** Moneyline version of a spread / puck-line pick on the same team. */
export function spreadToMl(g: any, side: string): { pick: string; odds?: string; note?: string } {
  const team = side === "away" ? g.awayTeam : g.homeTeam;
  const odds = side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent;
  return { pick: `${team} ML`, odds: fmtOdds(typeof odds === "number" ? odds : null) };
}


// Baseline is the issued board. The owner comparison and reviewed path use
// strictMoneylines; neither is allowed to create fillers or cross-market bets.
/** Prop card record line from the live graded props feed. No feed, no count (never a stale saved one). */
export function propsRecordText(propsGraded: any): string | undefined {
  const pg = propsGraded?.total;
  if (!pg || !Number.isFinite(pg.w) || !Number.isFinite(pg.l)) return undefined;
  return pg.w + pg.l > 0 ? `Props graded ${pg.w}-${pg.l} (${pg.pct}%)` : "Props graded 0-0 so far";
}

export function buildBestBets({fade, lm, pow, props, bts, btsStreak, btsAnalytics, track, propsGraded,matchup:profiles}: Record<string, any>, strictMoneylines=false, now=Date.now()): BestBet[] {
    // Highest-confidence picks only:
    //   • every Verified Strategy hit (team bets)
    //   • NFL: Pick of the Week + Runner-Up (top 2)
    //   • NFL props: top 1–2 credible edges
    //   • BTS: top 1–2 (2nd only if it is also a Lock)
    // Favorites and Top Plays no longer appear as bets.
    const out: BestBet[] = [];
    const strategies: {id:string;w:number;l:number;n?:number;units:number;roi:number;pregame?:{passed?:boolean;n?:number;w?:number;l?:number;units?:number}}[] = fade?.verifiedStrategies?.strategies ?? [];
    const strategyOf = new Map<string, (typeof strategies)[number]>();
    const games: any[] = Array.isArray(lm) ? lm : (lm?.games ?? []);

    // 1. Verified Strategy alerts (Line Movement)
    for (const g of games) {
      if (g.finalScore) continue;
      const sport = String(g.sport ?? "").toUpperCase();
      const matchup = `${g.awayTeam} @ ${g.homeTeam}`;
      const awayShort = String(g.awayTeam).split(" ").pop() || g.awayTeam;
      const hits = matchVerifiedStrategies({
        sport: g.sport ?? "", awayTeam: g.awayTeam, homeTeam: g.homeTeam,
        spreadCurrent: g.spread?.current, spreadAwayTix: g.spread?.awayPublic, spreadHomeTix: g.spread?.homePublic,
        mlAwayOdds: g.moneyline?.awayCurrent, mlHomeOdds: g.moneyline?.homeCurrent,
        mlAwayTix: g.moneyline?.awayPublic, mlHomeTix: g.moneyline?.homePublic,
        mlAwayMoney: g.moneyline?.awayMoney, mlHomeMoney: g.moneyline?.homeMoney,
        overTix: g.total?.overPublic, underTix: g.total?.underPublic,
        overMoney: g.total?.overMoney, underMoney: g.total?.underMoney,
      }, strategies).concat([]);
      hits.push(...widenedHits(g, hits));
      for (const h of hits) {
        const s = strategies.find(x => x.id === h.id);
        const reasons: string[] = [];
        let market: "ml" | "spread" | "total" = "ml";
        let side = h.label.startsWith(awayShort) ? "away" : "home";
        if (/^Over/.test(h.label)) { market = "total"; side = "over"; }
        else if (/^Under/.test(h.label)) { market = "total"; side = "under"; }
        else if (/Puck Line|ATS|Spread|Run Line/i.test(h.label)) market = "spread";
        if (!passesBestBetFilter(h.id, g, side)) continue;
        // Best Bets: moneylines, totals, and + spreads only — a minus spread / puck-line signal becomes a ML bet on the same team.
        const fromSpread = market === "spread" && !isPlusSpread(g, side);
        if (fromSpread && strictMoneylines) continue;
        const cb = fromSpread ? spreadToMl(g, side) : cleanTeamBet(g, h.label);
        if (fromSpread) market = "ml";
        const why = strategyReason(h.id, g, side, fromSpread);
        if (why) reasons.push(why);
        else reasons.push(h.detail.replace(/\s*\([^)]*ROI[^)]*\)/, ""));
        if (fromSpread && h.id !== "nhl-puck-follow75") reasons.push(`The signal is on the spread; recommended as a moneyline so ${side === "away" ? g.awayTeam : g.homeTeam} only needs to win.`);
        const sn = sharpNote(g, market, side);
        if (sn && !/sharp15|contrarian-sharp20/.test(h.id) && !reasons.includes(sn)) reasons.push(sn);
        const howTo = betInstruction(g, market, side);
        const record = s ? `Archive ${s.w}-${s.l} · ${s.units >= 0 ? "+" : ""}${s.units.toFixed(1)}u · ${s.roi >= 0 ? "+" : ""}${s.roi.toFixed(1)}% ROI (unverified closes)` : undefined;
        // Negative long-run holdouts. A second signal on the same ticket
        // cannot lift this restriction, regardless of match order.
        const watchOnly=h.id==="nhl-puck-follow75"||h.id==="nfl-ml-fav80";
        const pregameVerified = s?.pregame?.passed === true;
        const dup = out.find(o => o.source === "Verified Strategy" && o.matchup === matchup && o.pick === cb.pick);
        if (dup) {
          if(watchOnly)dup.watchOnly=true;
          dup.reasons = Array.from(new Set([...dup.reasons, ...reasons])); dup.score = Math.max(dup.score, s?.roi ?? 0); dup.pregameVerified = dup.pregameVerified || pregameVerified;
          if (s && strongEligible(s.pregame) && !strongEligible(strategyOf.get(dup.id)?.pregame)) strategyOf.set(dup.id, s);
          continue;
        }
        if (s) strategyOf.set(`vs-${g.id}-${h.id}`, s);
        out.push({
          id: `vs-${g.id}-${h.id}`, tier: "Verified", sport, source: "Verified Strategy",
          ...(watchOnly?{watchOnly:true}:{}),
          pick: cb.pick, odds: cb.odds, matchup, gameTime: g.gameTime,
          record, reasons, howTo, link: "/line-movement", score: s?.roi ?? 0, pregameVerified,
          grade: { kind: "team", gameId: g.id, market, side, line: market === "total" ? g.total?.current : market === "spread" && typeof g.spread?.current === "number" ? g.spread.current * (side === "home" ? -1 : 1) : null },
        });
      }
    }

    // 2. NFL Pick of the Week + Runner-Up (top 2 NFL game picks)
    const cr = pow?.chalkReport;
    const powPicks: Array<[any, "primary" | "runnerUp"]> = [[pow?.primary, "primary"], [pow?.runnerUp, "runnerUp"]];
    for (const [p, which] of powPicks) {
      if (!p?.pickTeam) continue;
      // A finished game is never offered as a bet. The weekly pick itself stays frozen in its own history
      // (/api/nfl/pick-of-week); only the Best Bets card is left off. Started games go through the lock
      // (shared/board-lock.ts): held cards show as locked, unsaved cards are dropped.
      if (gameFinished(p.gameTime ?? p.commenceTime, "NFL", now)) continue;
      const gradeTop = !strictMoneylines && /^A|^B\+/.test(p.grade ?? "");
      const heavyChalk = typeof p.pickML === "number" && p.pickML <= -400;
      const powReasons = (p.reasons ?? []).slice(0, 2);
      if (heavyChalk) powReasons.unshift(`Heavy price (${p.pickML}): risk $${Math.abs(p.pickML)} to win $100, check the break-even probability`);
      out.push({
        id: `pow-${pow?.week}-${which}`, tier: gradeTop && !heavyChalk && which === "primary" ? "Strong" : "Lean", sport: "NFL",
        source: "NFL Pick of the Week",
        pick: `${p.pickTeam} ML`, odds: fmtOdds(p.pickML), matchup: `${p.awayTeam} @ ${p.homeTeam}`,
        gameTime: p.gameTime ?? p.commenceTime ?? null,
        record: which === "primary" && cr ? `ML record ${cr.ml.w}-${cr.ml.l} (${cr.ml.units >= 0 ? "+" : ""}${cr.ml.units}u)` : undefined,
        edge: { model: p.modelWinPct ?? null, label: `${which === "primary" ? "Pick of the Week" : "Runner-Up"}${p.grade ? ` · Grade ${p.grade}` : ""}` },
        reasons: powReasons.slice(0, 2), link: "/endzone", score: p.score ?? 0,
        howTo: `Bet ${p.pickTeam} to win the game (moneyline)${typeof p.pickML === "number" ? ` at ${fmtOdds(p.pickML)}: ${payoutText(p.pickML)}` : ""}.${typeof p.pickML === "number" && p.pickML <= -400 ? " A likely win does not establish value." : ""}`,
        grade: { kind: "pow", week: pow?.week, which, side: p.pickSide ?? (p.pickTeam===p.awayTeam?"away":p.pickTeam===p.homeTeam?"home":null), market: "ml", line: null },
      });
    }

    // 3. NFL props (Prop Rules Phase 1): rank by price-aware expected value from the calibrated hit
    //    chance; edge over 10 is a PASS; only eligible market+sides; no Anytime TD longer than +300;
    //    one prop per game; no prop in a game that already has a team card. Top 1, 2nd only if Strong.
    const propPick = selectBoardProps((props?.rows ?? []) as any[], {
      sides: (propsGraded as any)?.byMarketSide ?? null,
      teamCards: out.filter(c => c.sport === "NFL"), max: 2,
    });
    const topProps = propPick.chosen.slice(0, 1).concat(propPick.chosen.slice(1, 2).filter(r => r.confidence === "Strong"));
    // Props stay Lean until the graded record proves them: 30+ graded at 55%+.
    const pg = propsGraded?.total;
    const propsProven = !strictMoneylines && !!pg && pg.w + pg.l >= 30 && (pg.pct ?? 0) >= 55;
    const propsRec = propsRecordText(propsGraded);
    for (const r of topProps) {
      const e = Number(r.edge ?? 0);
      out.push({
        id: `prop-${r.id}`, tier: propsProven && r.confidence === "Strong" ? "Strong" : "Lean", sport: "NFL", source: "NFL Prop",
        record: propsRec,
        pick: `${r.playerName} ${r.pickSide} ${r.line} ${String(r.market ?? "").replace(/\s*O\/U$/, "")}`,
        matchup: `${r.team} vs ${r.opponent}`, gameTime: r.gameTime,
        edge: { model: r.modelPct, book: r.bookPct, pct: e },
        reasons: [
          Array.isArray(r.lastNGames) && r.lastNGames.length ? `Last ${r.lastNGames.length}: ${r.lastNGames.join(", ")}` : null,
          r.defRank ? `Opp. defense rank ${r.defRank}` : null,
          r.weather ? String(r.weather) : null,
          (() => { const ev = propPick.ev.get(r); return ev == null ? null : `Expected value ${ev >= 0 ? "+" : ""}${(ev * 100).toFixed(1)}% per unit${americanOf(r.priceAmerican) == null ? " (price assumed -110)" : ""}`; })(),
        ].filter(Boolean) as string[],
        ...(americanOf(r.priceAmerican) != null ? { odds: fmtOdds(americanOf(r.priceAmerican)!) } : {}),
        link: "/endzone", score: e,
        grade: { kind: "prop", fixtureId:r.fixtureId, homeAway:r.homeAway, playerName: r.playerName, market: r.market, line: r.line, pickSide: r.pickSide },
      });
    }

    // 4. Beat the Streak — top 1–2 (2nd only if it is also a Lock)
    const st = btsStreak;
    const btsRec = st && (st.totalWins ?? 0) + (st.totalLosses ?? 0) > 0
      ? `${st.totalWins}-${st.totalLosses} (${Math.round((st.totalWins / (st.totalWins + st.totalLosses)) * 100)}%)` : undefined;
    const lk = (btsAnalytics?.byLock ?? []).find((x: any) => String(x.label).startsWith("Lock"));
    const lockRec = lk && lk.total ? `${lk.wins}-${lk.total - lk.wins} (${lk.pct}%)` : undefined;
    const btsSorted = [...((bts?.picks ?? []) as any[])].sort((a, b) => (b.hitProbability ?? 0) - (a.hitProbability ?? 0));
    const btsTop = btsSorted.slice(0, 1).concat(btsSorted.slice(1, 2).filter(b => Math.round(b.hitProbability ?? 0) >= 75));
    for (const b of btsTop) {
      const hp = Math.round(b.hitProbability ?? 0);
      const isLock = hp >= 75;
      out.push({
        id: `bts-${b.playerId ?? b.name}`, tier: isLock ? "Strong" : "Lean", sport: "MLB", source: "Beat the Streak",
        pick: `${b.name} 1+ Hit`, matchup: b.team, edge: { model: hp, label: isLock ? "🔒 BTS Lock" : undefined },
        record: isLock && lockRec ? `Lock picks ${lockRec}` : btsRec ? `BTS record ${btsRec}` : undefined, reasons: [], link: "/bts", score: hp,
        grade: { kind: "bts", playerId: b.playerId ?? null, name: b.name },
      });
    }

    // 5. Daily minimum: fill empty slots for observation, never force a play.
    //    Backtest (Dec 2025–Dec 2026) fill order on short days:
    //      a) next Beat the Streak pick (slot 2 hits 66%)
    //      b) +1.5 puck / run line underdog with ≥50% of tickets, dog ML +150 or shorter
    //      c) heaviest moneyline favorite (−150 or shorter)
    const MIN_PLAYS = 2;
    if (!strictMoneylines && out.length < MIN_PLAYS) {
      const used = new Set(out.map(b => b.matchup));
      const nowMs = Date.now();
      const open = games.filter(g => !g.finalScore && g.status !== "final" && (!g.gameTime || new Date(g.gameTime).getTime() > nowMs));
      const btsNext = btsSorted.filter(b => !btsTop.includes(b));
      for (const b of btsNext) {
        if (out.length >= MIN_PLAYS) break;
        const hp = Math.round(b.hitProbability ?? 0);
        out.push({
          id: `bts-${b.playerId ?? b.name}`, tier: "Tracking", watchOnly:true, sport: "MLB", source: "Daily Minimum",
          pick: `${b.name} 1+ Hit`, matchup: b.team, edge: { model: hp, label: "Next BTS pick" },
          record: btsRec ? `BTS record ${btsRec}` : undefined,
          reasons: ["Watch only. Next Beat the Streak candidate, not a recommended bet."],
          link: "/bts", score: hp,
          grade: { kind: "bts", playerId: b.playerId ?? null, name: b.name },
        });
      }
      for (const c of dailyMinimumCands(open)) {
        if (out.length >= MIN_PLAYS) break;
        const g = c.g; const matchup = `${g.awayTeam} @ ${g.homeTeam}`;
        if (used.has(matchup)) continue;
        used.add(matchup);
        const team = c.side === "away" ? g.awayTeam : g.homeTeam;
        const isSpread = c.market === "spread";
        const line = c.side === "away" ? g.spread?.current : (typeof g.spread?.current === "number" ? -g.spread.current : null);
        const odds = isSpread ? (c.side === "away" ? g.spread?.awayOdds : g.spread?.homeOdds) : (c.side === "away" ? g.moneyline?.awayCurrent : g.moneyline?.homeCurrent);
        const lineTxt = String(g.sport ?? "").toLowerCase() === "mlb" ? "Run Line" : "Puck Line";
        out.push({
          id: `min-${g.id}-${c.market}-${c.side}`, tier: "Tracking", watchOnly:true, sport: String(g.sport ?? "").toUpperCase(), source: "Daily Minimum",
          pick: isSpread ? `${team} +${Math.abs(Number(line ?? 1.5))} ${lineTxt}` : `${team} ML`,
          odds: typeof odds === "number" ? fmtOdds(odds) : undefined, matchup, gameTime: g.gameTime,
          reasons: [c.why, "Watch only. Not a recommended bet."],
          link: "/line-movement", score: c.rank,
          grade: { kind: "team", gameId: g.id, market: c.market, side: c.side, line: isSpread ? line : null },
        });
      }
    }

    // Auto-demotion: a tier running under the 70% target (and losing units) over 30 days drops one level.
    const tr = track;
    for (const b of out) {
      if(b.watchOnly){
        b.tier=b.rawTier="Tracking";
        b.displayTier=b.source==="Verified Strategy"?TRACKING_LABEL:TRACKING_TIER_LABEL;
        b.pregameVerified=false;
        b.howTo=undefined;
        continue;
      }
      b.rawTier = b.tier;
      if (tr?.demote?.[b.tier]) {
        const d30 = tr.byTier?.[b.tier]?.d30;
        const next: BetTier = b.tier === "Verified" && !strictMoneylines ? "Strong" : "Lean";
        b.reasons = [`${b.tier === "Verified" ? TRACKING_LABEL : b.tier} tier is ${d30 ? `${d30.w}-${d30.l} (${d30.pct}%)` : "below target"} over 30 days, under the ${tr.target}% target. Shown as ${next} until it recovers.`, ...b.reasons];
        b.tier = next;
      }
      if (b.tier === "Verified") b.displayTier = b.source === "Verified Strategy" && !b.pregameVerified ? TRACKING_LABEL : VERIFIED_LABEL;
    }

    // Tier rule (plan item 0 and 7). Strong and Verified need a strategy that passed the pregame check with
    // 30+ graded picks at 70%+ and positive units; a source under 70% after 30 graded picks cannot be Strong.
    // Applies to cards built now. Saved originals keep their recorded tier (shared/board-lock.ts).
    const byCategory: Record<string, Rec> = tr?.byCategory ?? {};
    const compare=matchupLookup(profiles,now);
    for (const b of out) {
      const cat = cardCategory(b);
      b.category = cat.key;
      const strat = b.source === "Verified Strategy" ? strategyOf.get(b.id) : undefined;
      const top = b.tier === "Strong" || b.tier === "Verified";
      const tracking = top && (b.source === "Verified Strategy" ? !strongEligible(strat?.pregame) : sourceBelowMinimum(byCategory[cat.key]));
      if (tracking) {
        b.reasons = b.reasons.filter(r => !/Shown as (Strong|Lean) until it recovers\./.test(r));
        b.tier = "Tracking"; b.rawTier = "Tracking"; b.displayTier = b.source === "Verified Strategy" && !b.pregameVerified ? TRACKING_LABEL : TRACKING_TIER_LABEL;
      }
      b.priceCheck = priceCheckFor(b.odds, b.grade?.market, hitRateFor(b, { byCategory, pregame: strat?.pregame, archive: strat ? { w: strat.w, l: strat.l } : null }));
      const stake = stakeFor(b, false);
      if (stake.note) { b.stakeUnits = stake.units; b.stakeNote = stake.note; }
      if(!profiles||!supportedSport(b.sport)||!b.grade)continue;
      const g=b.grade,prop=g.kind==="prop",hitter=g.kind==="bts";
      const player=hitter?btsSorted.find(p=>p.playerId===g.playerId):undefined;
      const start=hitter&&Number.isFinite(player?.game?.gameStartMs)?
        new Date(player.game.gameStartMs).toISOString():b.gameTime;
      if(g.kind==="pow"&&pow.locked){
        const saved=pow[g.which];
        if(saved?.matchupReview&&saved?.matchupDecision)
          Object.assign(b,{matchupReview:saved.matchupReview,matchupDecision:saved.matchupDecision});
        continue;
      }
      if(!start||!(Date.parse(start)>now)||player?.locked)continue;
      const names=String(hitter?player?.game?.matchup:b.matchup).split(prop?" vs ":" @ ");
      if(prop&&g.homeAway==="home")names.reverse();
      const market=prop||hitter?"prop":g.market==="ml"?"moneyline":g.market;
      if(names.length!==2||prop&&!["away","home"].includes(g.homeAway)||
        !["moneyline","spread","total","prop"].includes(market))continue;
      Object.assign(b,reviewMatchup(compare,b.sport,names[0],names[1],start,
        {market,side:g.side??"over",line:g.line}));
    }

    return out.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.score - a.score);
}
