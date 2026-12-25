import type { BestBet } from "@shared/best-bets-board";
import type { TierCard } from "./pickTier";

const central = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });
export const gameDay = (ms: number) => central.format(ms);

type SavedPick = PickFields & TierCard & {
  id?:string;
  source?:string;
  result: "pending" | "won" | "lost" | "push" | "void";
  detail?: string;
  dropped?: boolean;
  boardStatus?: string;
};
type PickFields = Pick<BestBet, "permanentId" | "gameTime" | "pick" | "matchup" | "odds" | "sport" | "grade" | "privateTracking">;
type Team = { displayName: string; abbr: string; homeAway: string; score: string };
type Game = { id: string; date: string; teams: Team[]; status: { state: string; completed?: boolean; description?: string } };
export type ScoreFeed = { sports: Record<string, Game[]> };
export type SavedLog = { rows: SavedPick[] };

// Never associate a score by one team alone, or guess between doubleheaders.
function findGame(p: PickFields, games: Game[], day: string) {
  const matches = games.filter(g => {
    const start = Date.parse(g.date);
    if (!Number.isFinite(start) || gameDay(start) !== day) return false;
    if (p.grade?.fixtureId && String(p.grade.fixtureId) === String(g.id)) return true;
    const sides = p.matchup?.split(/ @ | vs /) ?? [];
    const is = (team: Team, name: string) => !!name && [team.displayName, team.abbr].includes(name);
    if (sides.length === 1 && p.grade?.kind === "bts")
      return start === Date.parse(p.gameTime!) && g.teams.some(t => is(t, sides[0]));
    return sides.length === 2 && g.teams.some(a => is(a, sides[0]) &&
      g.teams.some(b => b !== a && is(b, sides[1])));
  });
  if (matches.length === 1 && (p.sport !== "MLB" || Math.abs(Date.parse(matches[0].date) - Date.parse(p.gameTime!)) <= 30 * 60_000)) return matches[0];
  const exact = matches.filter(g => Date.parse(g.date) === Date.parse(p.gameTime!));
  return exact.length === 1 ? exact[0] : undefined;
}

/** Response-only view. Never publish, rank or grade a card from the scoreboard. */
export function dayBoard(bets: BestBet[], rows: SavedPick[], scores: ScoreFeed | undefined, now: number) {
  const day = gameDay(now);
  const saved = new Map<string, SavedPick>();
  const isToday = (p: PickFields) => {
    const start = Date.parse(p.gameTime ?? "");
    return Number.isFinite(start) && gameDay(start) === day;
  };
  for (const b of bets) {
    if (b.permanentId && !b.privateTracking && isToday(b))
      saved.set(b.permanentId, { ...b, result: "pending", boardStatus: b.status?.lastState ?? b.status?.state });
  }
  for (const p of rows) {
    if (!p.permanentId || !isToday(p)) continue;
    if (p.privateTracking || p.dropped) saved.delete(p.permanentId);
    else saved.set(p.permanentId, p);
  }
  const started = new Set<string>();
  const cards = Array.from(saved.values()).flatMap(p => {
    const game = findGame(p, scores?.sports?.[p.sport.toLowerCase()] ?? [], day);
    const live = game?.status.state === "in";
    const graded = ["won", "lost", "push"].includes(p.result);
    const final = graded || game?.status.completed === true ||
      (game?.status.state === "post" && /final/i.test(game.status.description ?? ""));
    if (!live && !final && p.result !== "void" && Date.parse(p.gameTime!) > now) return [];
    started.add(p.permanentId!);
    const away = game?.teams.find(t => t.homeAway === "away");
    const home = game?.teams.find(t => t.homeAway === "home");
    const score = (live && !graded || game?.status.state === "post" || game?.status.completed) &&
      away && home && /^\d+$/.test(away.score) && /^\d+$/.test(home.score)
      ? `${away.abbr} ${away.score} · ${home.abbr} ${home.score}` : undefined;
    const label = p.result === "void" ? "VOID" : final ? "FINAL" : live ? "LIVE · LOCKED" : "LOCKED";
    return [{ p, label, score, graded }];
  }).sort((a,b) => Date.parse(a.p.gameTime!) - Date.parse(b.p.gameTime!));
  const upcoming = bets.filter(b => !b.privateTracking && b.status?.state !== "started" &&
    !(b.permanentId && started.has(b.permanentId)) && !(Date.parse(b.gameTime ?? "") <= now));
  return { upcoming, cards };
}
