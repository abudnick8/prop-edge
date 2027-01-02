import { conflict, CONFLICT, gameFor } from "./signal-conflict";
import {supportedSport} from "./matchup";
import { TIER_ORDER, fmtOdds, propsRecordText, type BestBet } from "./best-bets-board";
import { PULL_TEXT } from "./best-bets-v2";
import { PROP_RULE_REASONS, propRowVerdict, sameGame } from "./nfl-prop-rules";

/**
 * Best Bets lock: once a card is shown it stays on the board until its game is over.
 * Each minute every held card gets a status. A card the app no longer recommends
 * turns red with separate instructions for new entries and held tickets.
 * Slotted sources hold their slots, so a new card only
 * appears when a held one is no longer recommended.
 */
export type LockState = "recommended" | "not_recommended" | "switched" | "started";
export interface BoardStatus {
  state: LockState;
  /** For "started": the last pregame status, frozen at the start. */
  lastState?: Exclude<LockState, "started">;
  text: string;
  since: string;
  reason?: string;
  replaces?: string;
  switchTo?: string;
  /** A model flip alone is not a reviewed replacement offer. */
  reviewedSwitch?: boolean;
  now?: string;
}

/** The saved original plus the card as first shown. */
export interface HeldOriginal {
  id: string; event: string; sport: string; source: string; pick: string; matchup?: string | null;
  market: string; side: string; athlete: string | number | null; line: number | null;
  priceAmerican: number | null; gameTime: string; capturedAt: string; day: string;
  card?: BestBet;
}

/** Sources that show a fixed number of picks, so a re-rank would swap the card. */
export const SLOTTED_SOURCES = ["NFL Prop", "Beat the Streak", "Daily Minimum", "NFL Pick of the Week"] as const;
const isSlotted = (s: string) => (SLOTTED_SOURCES as readonly string[]).includes(s);

/** Hours after the start when a game with no final flag is treated as over. */
export const GAME_HOURS: Record<string, number> = { NFL: 4, NCAAF: 4.5, NBA: 3, NCAAB: 3, NHL: 3.5, MLB: 4 };
const HOUR = 3600_000;

export const PASS_OR_SELL = "If not bet yet: PASS. If already bet: HOLD. No verified better exit.";

const ct = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) + " CT";
const kindOf = (o: HeldOriginal) => o.card?.grade?.kind ?? (o.market === "hits" ? "bts" : o.source === "NFL Prop" ? "prop" : "team");
/** Same game, market and player, any side. */
export const switchKey = (o: { sport: string; event: string; market: string; athlete: unknown }) => JSON.stringify([o.sport, o.event, o.market, o.athlete ?? null]);

export function gameOver(o: HeldOriginal, data: Record<string, any>, now: number): boolean {
  const games: any[] = Array.isArray(data.lm) ? data.lm : data.lm?.games ?? [];
  const g = games.find(x => x.id === o.event) ?? (o.matchup ? games.find(x => `${x.awayTeam} @ ${x.homeTeam}` === o.matchup && Date.parse(x.gameTime) === Date.parse(o.gameTime)) : undefined);
  if (g && (g.finalScore || String(g.status ?? "").toLowerCase() === "final")) return true;
  const start = Date.parse(o.gameTime);
  return !Number.isFinite(start) || now > start + (GAME_HOURS[o.sport] ?? 4) * HOUR;
}

/** Kickoff has passed (unknown start = not started). */
export function gameStarted(gameTime: string | null | undefined, now: number): boolean {
  const start = Date.parse(gameTime ?? "");
  return Number.isFinite(start) && now >= start;
}
/** Past the usual game length after kickoff (unknown start = not finished). */
export function gameFinished(gameTime: string | null | undefined, sport: string, now: number): boolean {
  const start = Date.parse(gameTime ?? "");
  return Number.isFinite(start) && now > start + (GAME_HOURS[sport] ?? 4) * HOUR;
}
/** An unsaved card for a game that has started, or is final in the line feed, is not a bet to take. */
export function notActionable(b: BestBet, data: Record<string, any>, now: number): boolean {
  if (gameStarted(b.gameTime, now)) return true;
  const games: any[] = Array.isArray(data.lm) ? data.lm : data.lm?.games ?? [];
  const id = (b.grade as any)?.gameId;
  const g = (id != null ? games.find(x => x.id === id) : undefined)
    ?? (b.matchup ? games.find(x => `${x.awayTeam} @ ${x.homeTeam}` === b.matchup && Date.parse(x.gameTime) === Date.parse(b.gameTime ?? "")) : undefined);
  return !!g && (!!g.finalScore || String(g.status ?? "").toLowerCase() === "final");
}

/** Whether a held card that left the ranked list still qualifies, independent of rank. */
export function stillQualifies(o: HeldOriginal, data: Record<string, any>): { ok: boolean; reason?: string; switchTo?: string; now?: string } {
  if(data.reviewRequired&&supportedSport(o.sport.toUpperCase()))return {ok:false,reason:"no reviewed price for this market"};
  const kind = kindOf(o);
  if (kind === "prop") {
    const rows: any[] = (data.props?.rows ?? []).filter((r: any) => r.playerName === o.athlete && r.market === o.market);
    if (!rows.length) return { ok: false, reason: "the prop is no longer posted (player ruled out or market pulled)" };
    // Row-level Prop Rules (shared/nfl-prop-rules.ts): edge 5-10, Anytime TD no longer than +300 as a
    // single, market+side eligible. Game-level rules (one per game, same game) apply to new cards only.
    const sides = data.propsGraded?.byMarketSide ?? null;
    const same = rows.find(r => String(r.pickSide).toLowerCase() === o.side);
    // The TD hold applies to new entries, not a previously issued ticket.
    const verdict = (r: any) => propRowVerdict(r === same && r.priceAmerican == null ? { ...r, priceAmerican: o.priceAmerican } : r, sides,
      r===same&&o.market==="Anytime TD"&&o.card?.entryAction===undefined);
    const now = same && same.line !== o.line ? `Now ${same.line} (was ${o.line})` : undefined;
    if (same && verdict(same).ok) return { ok: true, now };
    const other = rows.find(r => String(r.pickSide).toLowerCase() !== o.side && verdict(r).ok);
    if (other) return { ok: false, reason: "the model switched sides", switchTo: `${other.playerName} ${other.pickSide} ${other.line} ${String(other.market ?? "").replace(/\s*O\/U$/, "")}`, now };
    return { ok: false, reason: same ? verdict(same).reason : "edge fell to 0.0%, under 5%", now };
  }
  if (kind === "bts") {
    const card = o.card?.grade;
    const hit = (data.bts?.picks ?? []).find((p: any) => (p.playerId ?? p.name) === (card?.playerId ?? card?.name ?? o.athlete));
    return hit ? { ok: true } : { ok: false, reason: "dropped from today's Beat the Streak picks (lineup or matchup change)" };
  }
  return { ok: false, reason: kind === "pow" ? "no longer the Pick of the Week" : "the signal no longer fires at the current line" };
}

export function statusText(s: Omit<BoardStatus, "text">): string {
  const since = `On the board since ${ct(s.since)}.`;
  const tail = [s.now ? `${s.now}.` : null, s.replaces ? `Replaces ${s.replaces}, which is no longer recommended.` : null].filter(Boolean).join(" ");
  const st = s.state === "started" ? s.lastState ?? "recommended" : s.state;
  let body: string;
  if (st === "recommended") body = `Still recommended. ${since}`;
  else if (st === "switched" && s.switchTo) body = `Not recommended anymore: model now leans ${s.switchTo}. ${PASS_OR_SELL} No verified switch. Never hold both sides.`;
  else if (s.reason && PROP_RULE_REASONS.has(s.reason)) body = `Not recommended anymore: ${s.reason}. ${PULL_TEXT}.${s.switchTo ? ` Switching to ${s.switchTo}.` : ""}`;
  else body = `Not recommended anymore${s.reason ? `: ${s.reason}` : ""}. ${PASS_OR_SELL}${s.switchTo ? ` Tracking ${s.switchTo}. No verified switch.` : ""}`;
  if (s.state === "started") body = `Game started, locked. ${body}`;
  return [body, tail].filter(Boolean).join(" ");
}

const mkStatus = (s: Omit<BoardStatus, "text">): BoardStatus => {
  const out = { ...s } as BoardStatus;
  for (const k of Object.keys(out) as (keyof BoardStatus)[]) if (out[k] === undefined) delete out[k];
  out.text = statusText(s);
  return out;
};
export const isRed = (s?: BoardStatus | null) => !!s && (s.state === "not_recommended" || s.state === "switched"
  || (s.state === "started" && (s.lastState === "not_recommended" || s.lastState === "switched")));
export const canSwitch = (s?: BoardStatus | null) =>
  s?.state === "switched" && s.reviewedSwitch === true && !!s.switchTo;

export interface CurrentCard { bet: BestBet; id: string | null; key: string | null }

// put() may return an existing row on a replica race. In either path the
// persisted row, including absence of evidence on older cards, wins.
function savedTerms(b:BestBet,o:HeldOriginal):BestBet{
  const terms=atSavedLine(b,o);
  const related=(s:string)=>s.startsWith("Matchup: ")||s.startsWith("Opp. defense rank ");
  const original=o.card?.reasons?.filter(related)??[];
  const reasons=terms.reasons===o.card?.reasons?terms.reasons:
    [...terms.reasons.filter(s=>!related(s)),...original];
  return {...terms,reasons,entryAction:o.card?.entryAction,matchupReview:o.card?.matchupReview,matchupDecision:o.card?.matchupDecision};
}

// A permanent ID deliberately survives a line move. Keep the original model
// and explanation with that line, not the estimate for a different number.
function atSavedLine(b: BestBet, o: HeldOriginal): BestBet {
  if (!["NFL", "NBA"].includes(o.sport) || (b.grade?.line ?? null) === o.line) return b;
  const saved = o.card;
  const match = saved?.grade?.market === o.market && saved?.grade?.line === o.line &&
    String(saved?.grade?.side ?? saved?.grade?.pickSide).toLowerCase() === o.side;
  return { ...b, edge: match ? saved?.edge : undefined, howTo: undefined,
    reasons: match && saved ? saved.reasons : ["No saved projection for this original line."] };
}

/**
 * Decide the board. `current` is this minute's ranked list with identities; `held` are saved
 * originals still within their game. Returns the cards allowed to be newly saved and a function
 * that builds the final board once those have permanent IDs.
 */
export function lockBoard(current: CurrentCard[], held: HeldOriginal[], data: Record<string, any>, now: number,
  lastStates: Map<string, Exclude<LockState, "started">>) {
  const live = held.filter(o => !gameOver(o, data, now));
  const games=Array.isArray(data.lm)?data.lm:data.lm?.games??[];
  const blocked=current.filter(({bet:b})=>!notActionable(b,data,now)&&
    conflict(gameFor(games,b.sport,b.grade?.gameId,b.matchup,b.gameTime),b.grade?.market));
  current=current.filter(c=>!blocked.includes(c));
  const heldIds = new Set(live.map(o => o.id));
  const byId = new Map(current.filter(c => c.id).map(c => [c.id!, c]));
  const curByKey = new Map<string, CurrentCard[]>();
  for (const c of current) if (c.key) curByKey.set(c.key, [...(curByKey.get(c.key) ?? []), c]);

  // 1. Status for every held card.
  const heldStatus = new Map<string, BoardStatus>();
  for (const o of live) {
    const cur = byId.get(o.id);
    let state: Exclude<LockState, "started">, reason: string | undefined, switchTo: string | undefined, nowTxt: string | undefined;
    if (cur) {
      state = "recommended";
      const odds = cur.bet.odds, saved = fmtOdds(o.priceAmerican);
      if (cur.bet.pick !== o.pick || (odds && saved && odds !== saved)) nowTxt = `Now ${cur.bet.pick}${odds ? ` ${odds}` : ""} (was ${o.pick}${saved ? ` ${saved}` : ""})`;
    } else {
      const flip = (curByKey.get(switchKey(o)) ?? []).find(c => c.id !== o.id);
      const q = stillQualifies(o, data);
      nowTxt = q.now;
      if (flip) { state = "switched"; switchTo = flip.bet.pick; }
      else if (q.ok) state = "recommended";
      else if (q.switchTo) { state = "switched"; switchTo = q.switchTo; }
      else { state = "not_recommended"; reason = q.reason; }
    }
    const started = now >= Date.parse(o.gameTime);
    if(!started&&conflict(gameFor(games,o.sport,o.card?.grade?.gameId??(kindOf(o)==="team"?o.event:undefined),o.matchup,o.gameTime),o.market)){
      state="not_recommended";reason=CONFLICT;switchTo=undefined;nowTxt=undefined;
    }
    if (started) {
      const last = lastStates.get(o.id) ?? state;
      heldStatus.set(o.id, mkStatus({ state: "started", lastState: last, since: o.capturedAt, reason: last === "not_recommended" ? reason : undefined, switchTo: last === "switched" ? switchTo : undefined }));
    } else {
      lastStates.set(o.id, state);
      heldStatus.set(o.id, mkStatus({ state, since: o.capturedAt, reason, switchTo, now: nowTxt }));
    }
  }

  // 2. Slots: a slotted source adds a new card only when a held card in that source is no longer recommended.
  const allowed: CurrentCard[] = [];
  const replaces = new Map<CurrentCard, HeldOriginal>();
  const sources = Array.from(new Set(current.map(c => c.bet.source)));
  for (const src of sources) {
    const cur = current.filter(c => c.bet.source === src);
    // Prop Rules: a new prop never joins a game that already has a team card on the board (held, any
    // state) or an active held prop. A red held prop in the same game can still be replaced.
    const fresh = cur.filter(c => !c.id || !heldIds.has(c.id)).filter(c => src !== "NFL Prop" || !live.some(o => o.sport === "NFL" &&
      (o.source !== "NFL Prop" || !isRed(heldStatus.get(o.id))) && sameGame({ matchup: o.matchup ?? undefined, gameTime: o.gameTime }, c.bet)));
    if (!isSlotted(src)) { allowed.push(...fresh); continue; }
    const heldSrc = live.filter(o => o.source === src);
    const active = heldSrc.filter(o => !isRed(heldStatus.get(o.id)));
    const open = Math.max(0, cur.length - active.length);
    const red = heldSrc.filter(o => isRed(heldStatus.get(o.id)) && now < Date.parse(o.gameTime))
      .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
    fresh.slice(0, open).forEach((c, i) => { allowed.push(c); if (red[i]) replaces.set(c, red[i]); });
  }

  /** Build the final board once allowed cards are saved (savedIds maps CurrentCard → permanent ID or null). */
  function finish(saved: Map<CurrentCard, HeldOriginal | null>): BestBet[] {
    const out: BestBet[] = [];
    for (const o of live) {
      const status = { ...heldStatus.get(o.id)! };
      for (const [c, old] of Array.from(replaces)) if (old.id === o.id && !status.switchTo && status.state !== "started" && status.reason!==CONFLICT) {
        status.switchTo = c.bet.pick; status.text = statusText(status);
      }
      const cur = byId.get(o.id);
      // A watch-only change must neither rewrite an older card nor lift a saved hold.
      const base: BestBet = cur && !(o.card&&(cur.bet.watchOnly||o.card.watchOnly)) ? cur.bet : o.card ?? { id: `held-${o.id}`, tier: "Lean", sport: o.sport, source: o.source as BestBet["source"],
        pick: o.pick, matchup: o.matchup ?? undefined, reasons: [], link: "/best-bets", score: 0 };
      // The Tracking rule (shared/best-bets-v2.ts) applies to new cards only. A card saved under an
      // earlier tier keeps that tier while it is held.
      const savedTier = cur && o.card && cur.bet.tier === "Tracking" && o.card.tier !== "Tracking"
        ? { tier: o.card.tier, rawTier: o.card.rawTier ?? o.card.tier, displayTier: o.card.displayTier, stakeUnits: o.card.stakeUnits, stakeNote: o.card.stakeNote, priceGate: o.card.priceGate } : {};
      // A held prop card's saved record line goes stale; show the live graded count (display only).
      const liveRecord = !cur && base.source === "NFL Prop" ? { record: propsRecordText(data.propsGraded) } : {};
      out.push({ ...savedTerms(base,o),...savedTier, ...liveRecord, pick: o.pick, odds: fmtOdds(o.priceAmerican), gameTime: o.gameTime, permanentId: o.id, status,
        ...(status.reason===CONFLICT?{priceGate:"PASS" as const,howTo:undefined,riskUnits:0,stakeUnits:0}:{}),
        grade: { ...base.grade, line: o.line } });
    }
    // Unsaved passes explain the veto but never become tickets or log entries.
    for(const c of blocked)if(!heldIds.has(c.id??"")&&!live.some(o=>c.key===switchKey(o))){
      out.push({...c.bet,permanentId:undefined,priceGate:"PASS",howTo:undefined,
        status:mkStatus({state:"not_recommended",since:new Date(now).toISOString(),reason:CONFLICT})});
    }
    for (const c of allowed) {
      const o = saved.get(c);
      if (c.id && heldIds.has(c.id)) continue;
      // No identity (not capturable): shown as before, never held. Once its game has started or is final
      // it is dropped: an unsaved card has no locked state, so it would still read as a bet to take.
      if (!o) { if (!notActionable(c.bet, data, now)) out.push(c.bet); continue; }
      const old = replaces.get(c);
      out.push({ ...savedTerms(o.card??c.bet,o), pick: o.pick, odds: fmtOdds(o.priceAmerican), gameTime: o.gameTime, permanentId: o.id,
        grade: { ...(o.card?.grade??c.bet.grade), line: o.line },
        status: mkStatus({ state: "recommended", since: o.capturedAt, replaces: old?.pick }) });
      lastStates.set(o.id, "recommended");
    }
    return out.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || Number(isRed(a.status)) - Number(isRed(b.status)) || b.score - a.score);
  }
  return { allowed, finish, live };
}
