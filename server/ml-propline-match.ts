import { club, decimal, iso, minute, validPrice, type Fixture } from "./ml-evidence";
import { quotes } from "./ml-model";
import { team } from "./club-directory";
export { team } from "./club-directory";
import { etDay } from "./odds-snapshots";

export const sports = { nfl: "football_nfl", nba: "basketball_nba", mlb: "baseball_mlb" } as const;
export type League = keyof typeof sports;
export type Game = Fixture & { sport: League; event: string };
export type Official = { gamePk: number; gameNumber: number; gameType: string; homeId: string; awayId: string };

const nameOf = (s: unknown) => typeof s === "string" ? club(s) : "";
const positive = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const timestamp = (v: unknown) => {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(v)) return NaN;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && iso(ms).slice(0,19) === v.slice(0,19) ? ms : NaN;
};
export function sameTeams(a: Fixture, b: Fixture) {
  return a.sport === b.sport && club(a.home) === club(b.home) && club(a.away) === club(b.away);
}

// Never order doubleheaders by list position or choose the nearest start.
// An exact, current MLB schedule time must identify one official game.
export function officialGame(g: Game, schedule: any): Official | null {
  const day = etDay(Date.parse(g.start));
  const games: any[] = Array.isArray(schedule?.dates) ? schedule.dates.flatMap((d:any) =>
    d?.date === day && Array.isArray(d.games) ? d.games : []) : [];
  const pair = games.filter(r => nameOf(r?.teams?.home?.team?.name) === club(g.home) &&
    nameOf(r?.teams?.away?.team?.name) === club(g.away));
  const exact = pair.filter(r => timestamp(r.gameDate) === Date.parse(g.start));
  if (exact.length !== 1) return null;
  const r = exact[0], home = r.teams.home.team.id, away = r.teams.away.team.id;
  if (!positive(home) || !positive(away) || home === away || !positive(r.gamePk) ||
      games.filter(x => x?.gamePk === r.gamePk).length !== 1 || r.officialDate !== day ||
      !["R","F","D","L","W"].includes(r.gameType) || r.status?.abstractGameState !== "Preview" ||
      !["Scheduled","Pre-Game"].includes(r.status?.detailedState) || r.status?.startTimeTBD !== false ||
      r.resumeDate || r.resumedFrom || r.rescheduleDate || r.rescheduledFrom || r.isTie || r.isSuspended) return null;
  if (r.doubleHeader === "N") {
    if (pair.length !== 1 || r.gameNumber !== 1) return null;
  } else if (!["Y","S"].includes(r.doubleHeader) || pair.length !== 2 ||
      ![1,2].every(n => pair.filter(x => x.gameNumber === n && x.doubleHeader === r.doubleHeader &&
        x.teams.home.team.id === home && x.teams.away.team.id === away && positive(x.gamePk)).length === 1)) return null;
  return {gamePk:r.gamePk, gameNumber:r.gameNumber, gameType:r.gameType, homeId:"mlb:"+home, awayId:"mlb:"+away};
}

export function quoteAt(g: Game, snap: any, now: number) {
  const captured = +new Date(snap.captured_at), before = (Date.parse(g.start)-captured)/minute;
  const window = before >= 5 && before <= 10 ? "close" : before >= 30 && before <= 245 ? "early" : null;
  if (!window || !Array.isArray(snap.bookmakers) || !g.event || !club(g.away) || !club(g.home) ||
      club(g.home) === club(g.away) || (g.sport !== "mlb" && (!team(g.sport,g.home) || !team(g.sport,g.away)))) return null;
  // The independent price must be a full-game two-sided quote from the same book.
  const book = snap.bookmakers.filter((b:any) => b?.key === "draftkings");
  if (book.length !== 1 || !Array.isArray(book[0].markets) || book[0].markets.some((m:any) =>
    !m || (m.key === "h2h" && (!Array.isArray(m.outcomes) || m.outcomes.some((o:any) => typeof o?.name !== "string"))))) return null;
  const [quote] = quotes(g,book,captured,now);
  if (!quote || !Number.isFinite(timestamp(quote.updated))) return null;
  return {window, quote, captured:iso(captured), snapshot:String(snap.id), plan:snap.plan_key};
}
export type Price = NonNullable<ReturnType<typeof quoteAt>>;

function readSide(r: any, side: "home"|"away", fetched: number) {
  const s = r.markets.moneyline.find((m:any) => m?.side === side);
  const changed = timestamp(s?.last_change_at);
  if (!s || s.team_id !== r[side+"_team_id"] || s.point != null || !validPrice(s.price) ||
      !Number.isSafeInteger(s.price) || !(changed > 0 && changed <= fetched) ||
      ![s.bets_pct,s.handle_pct].every(x => Number.isFinite(x) && x >= 0 && x <= 100)) return null;
  return {teamId:s.team_id, price:s.price, tickets:s.bets_pct, handle:s.handle_pct, lastChange:s.last_change_at as string};
}

export function validateSlate(g: Game, price: Price, official: Official|null, payload: any, received: number, now: number,
    cutoff = Date.parse(g.start)) {
  if (payload?.sport !== sports[g.sport] || payload.source !== "draftkings" ||
      !Array.isArray(payload.games) || payload.games.length !== payload.count) return {reason:"invalid slate"} as const;
  if (!payload.count) return {reason:"empty slate"} as const;
  const source = timestamp(payload.source_updated_at), fetched = timestamp(payload.fetched_at), start = Date.parse(g.start);
  if (!(source <= fetched && fetched <= received && received <= now && now-source <= 30*minute &&
      received >= Date.parse(price.captured) && now-Date.parse(price.captured) <= 10*minute &&
      now-timestamp(price.quote.updated) <= 30*minute && now < cutoff && cutoff <= start)) return {reason:"clock or freshness"} as const;
  const home = g.sport === "mlb" ? official?.homeId : team(g.sport,g.home);
  const away = g.sport === "mlb" ? official?.awayId : team(g.sport,g.away);
  if (!home || !away || home === away) return {reason:"missing team identity"} as const;
  const games: any[] = payload.games;
  const candidates = games.filter(r => {
    const t = timestamp(r?.commence_time);
    return r?.home_team_id === home && r?.away_team_id === away && Number.isFinite(t) &&
      (g.sport === "mlb" ? t === start : etDay(t) === etDay(start));
  });
  if (candidates.length !== 1) return {reason:"no unique event"} as const;
  const r = candidates[0], time = timestamp(r.commence_time);
  const names = g.sport === "mlb" ? nameOf(r.home_team) === club(g.home) && nameOf(r.away_team) === club(g.away) :
    team(g.sport,r.home_team) === home && team(g.sport,r.away_team) === away;
  if (!names || !positive(r.event_id) || typeof r.dk_event_id !== "string" || !/^[1-9]\d*$/.test(r.dk_event_id) ||
      games.filter(x => String(x?.event_id) === String(r.event_id) || String(x?.dk_event_id) === r.dk_event_id).length !== 1 ||
      (time !== start && !(g.sport === "nba" && time === start+10*minute)) || time-cutoff>10*minute ||
      r.live === true || r.is_live === true || r.isLive === true) return {reason:"event conflict"} as const;
  if (!Array.isArray(r.markets?.moneyline) || r.markets.moneyline.length !== 2) return {reason:"incomplete moneyline"} as const;
  // Selection changes are PropLine observations; they may follow the source
  // board clock, but can never follow PropLine's own fetch.
  const h = readSide(r,"home",fetched), a = readSide(r,"away",fetched);
  if (!h || !a || Math.abs(h.tickets+a.tickets-100)>1 || Math.abs(h.handle+a.handle-100)>1)
    return {reason:"invalid sides"} as const;
  if (h.price !== price.quote.home || a.price !== price.quote.away || decimal(h.price) === decimal(a.price))
    return {reason:"price mismatch or pick'em"} as const;
  return {reason:"captured", evidence:{
    provider:"PropLine", book:"draftkings", market:"moneyline", version:"propline-capture-v1",
    eventId:r.event_id as number, bookEventId:r.dk_event_id as string, providerStart:iso(time),
    official, odds:price, side:decimal(h.price)<decimal(a.price) ? "home" : "away", home:h, away:a,
    price:decimal(h.price)<decimal(a.price) ? h.price : a.price,
    sourceUpdated:payload.source_updated_at as string, fetched:payload.fetched_at as string, received:iso(received),
    checked:iso(now), bothRecentlyChanged:[h,a].every(s => now-timestamp(s.lastChange)<=30*minute)
  }} as const;
}
