/**
 * Cross-source line verification.
 * Compares each game's resolved Action Network line against the individual
 * sportsbooks (DraftKings / FanDuel / BetMGM / Caesars …), ESPN's posted line
 * (DraftKings feed) and Pinnacle (the sharp market reference).
 */
import axios from "axios";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const ESPN_PATH: Record<string, string> = { NFL: "football/nfl", NBA: "basketball/nba", NHL: "hockey/nhl", MLB: "baseball/mlb" };
const PIN_LEAGUE: Record<string, number> = { NFL: 889, NBA: 487, NHL: 1456, MLB: 246 };

export interface ExtLine { source: string; awaySpread: number | null; total: number | null; mlAway: number | null; mlHome: number | null }
interface ExtGame extends ExtLine { away: string; home: string; start: string | null }

const norm = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
const lastWord = (s: string) => norm(s).split(" ").pop() ?? "";
export function sameTeam(a: string, b: string): boolean {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  return lastWord(x).length >= 3 && lastWord(x) === lastWord(y);
}

const _espn = new Map<string, { ts: number; data: ExtGame[] }>();
export async function espnLines(sport: string, opts: { week?: number; season?: number; dates?: string[] } = {}): Promise<ExtGame[]> {
  const path = ESPN_PATH[sport];
  if (!path) return [];
  const key = `${sport}|${opts.week ?? ""}|${opts.season ?? ""}|${(opts.dates ?? []).join(",")}`;
  const c = _espn.get(key);
  if (c && Date.now() - c.ts < 5 * 60 * 1000) return c.data;
  const urls = opts.week != null
    ? [`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?week=${opts.week}&seasontype=2${opts.season ? `&dates=${opts.season}` : ""}`]
    : (opts.dates ?? []).map(d => `https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${d}`);
  const out: ExtGame[] = [];
  for (const url of urls) {
    const { data } = await axios.get(url, { timeout: 10000, headers: { "User-Agent": UA } }).catch(() => ({ data: {} as any }));
    for (const ev of (data?.events ?? [])) {
      const comp = ev.competitions?.[0] ?? {};
      const cs: any[] = comp.competitors ?? [];
      const h = cs.find(t => t.homeAway === "home"), a = cs.find(t => t.homeAway === "away");
      const o = comp.odds?.[0];
      if (!h || !a) continue;
      let awaySpread: number | null = null;
      const det: string = o?.details ?? "";
      const m = det.match(/^([A-Z]{2,4})\s+([+-]?\d+(?:\.\d+)?)$/);
      if (m) {
        const v = parseFloat(m[2]);
        awaySpread = m[1] === a.team?.abbreviation ? v : -v;
      } else if (/^(EVEN|PK|PICK)/i.test(det)) awaySpread = 0;
      else if (typeof o?.spread === "number") awaySpread = -o.spread;
      const mlA = o?.awayTeamOdds?.moneyLine ?? o?.moneyline?.away?.close?.odds ?? null;
      const mlH = o?.homeTeamOdds?.moneyLine ?? o?.moneyline?.home?.close?.odds ?? null;
      out.push({
        source: `ESPN (${o?.provider?.name ?? "book"})`, away: a.team?.displayName ?? "", home: h.team?.displayName ?? "", start: ev.date ?? null,
        awaySpread, total: typeof o?.overUnder === "number" ? o.overUnder : null,
        mlAway: mlA != null && !isNaN(Number(mlA)) ? Number(mlA) : null, mlHome: mlH != null && !isNaN(Number(mlH)) ? Number(mlH) : null,
      });
    }
  }
  _espn.set(key, { ts: Date.now(), data: out });
  return out;
}

const _pin = new Map<string, { ts: number; data: ExtGame[] }>();
export async function pinnacleLines(sport: string): Promise<ExtGame[]> {
  const lg = PIN_LEAGUE[sport];
  if (!lg) return [];
  const c = _pin.get(sport);
  if (c && Date.now() - c.ts < 5 * 60 * 1000) return c.data;
  const H = { headers: { "User-Agent": UA, Accept: "application/json" }, timeout: 10000 };
  const base = "https://guest.api.arcadia.pinnacle.com/0.1";
  const [mu, mk] = await Promise.all([
    axios.get(`${base}/leagues/${lg}/matchups?brandId=0`, H).then(r => r.data).catch(() => []),
    axios.get(`${base}/leagues/${lg}/markets/straight`, H).then(r => r.data).catch(() => []),
  ]);
  const out: ExtGame[] = [];
  for (const m of (Array.isArray(mu) ? mu : [])) {
    if (m.type !== "matchup" || m.parentId != null || m.units !== "Regular") continue;
    const ps: any[] = m.participants ?? [];
    const home = ps.find(p => p.alignment === "home")?.name, away = ps.find(p => p.alignment === "away")?.name;
    if (!home || !away) continue;
    const mine = (Array.isArray(mk) ? mk : []).filter((x: any) => x.matchupId === m.id && x.period === 0 && !x.isAlternate);
    const sp = mine.find((x: any) => x.type === "spread"), to = mine.find((x: any) => x.type === "total"), ml = mine.find((x: any) => x.type === "moneyline");
    const pr = (x: any, d: string) => x?.prices?.find((p: any) => p.designation === d);
    out.push({
      source: "Pinnacle", away, home, start: m.startTime ?? null,
      awaySpread: pr(sp, "away")?.points ?? null, total: pr(to, "over")?.points ?? null,
      mlAway: pr(ml, "away")?.price ?? null, mlHome: pr(ml, "home")?.price ?? null,
    });
  }
  _pin.set(sport, { ts: Date.now(), data: out });
  return out;
}

export interface Verification {
  status: "verified" | "minor" | "conflict" | "unverified";
  sources: ExtLine[];
  spreadRange: number | null; totalRange: number | null;
  notes: string[];
}

/** Compare the app's line (first entry) against every other source. */
export function verifyLines(app: ExtLine, others: ExtLine[], extraNotes: string[] = []): Verification & { agreeing: number; checked: number; outliers: string[] } {
  const all = [app, ...others];
  const rng = (k: "awaySpread" | "total") => {
    const xs = all.map(s => s[k]).filter((v): v is number => v != null);
    return xs.length >= 2 ? +(Math.max(...xs) - Math.min(...xs)).toFixed(1) : null;
  };
  const spreadRange = rng("awaySpread"), totalRange = rng("total");
  const notes = [...extraNotes];
  const fmt = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const checkedList = others.filter(o => (o.awaySpread != null && app.awaySpread != null) || (o.total != null && app.total != null));
  const outliers: string[] = [];
  let agreeing = 0;
  for (const o of checkedList) {
    const ds = o.awaySpread != null && app.awaySpread != null ? Math.abs(o.awaySpread - app.awaySpread) : 0;
    const dt = o.total != null && app.total != null ? Math.abs(o.total - app.total) : 0;
    if (ds <= 1 && dt <= 1.5) { agreeing++; continue; }
    outliers.push(o.source);
    const bits: string[] = [];
    if (ds > 1) bits.push(`spread ${fmt(o.awaySpread!)} vs ${fmt(app.awaySpread!)}`);
    if (dt > 1.5) bits.push(`total ${o.total} vs ${app.total}`);
    notes.push(`${o.source} is off the market (${bits.join(", ")}) — likely a stale or look-ahead number`);
  }
  const checked = checkedList.length;
  // Favourite check: does a majority of sources have the same favourite as the app?
  let favConflict = false;
  if (app.awaySpread != null && Math.abs(app.awaySpread) >= 1) {
    const withFav = checkedList.filter(o => o.awaySpread != null && Math.abs(o.awaySpread) >= 1);
    const disagree = withFav.filter(o => (o.awaySpread! < 0) !== (app.awaySpread! < 0)).length;
    if (withFav.length && disagree / withFav.length >= 0.34) {
      favConflict = true;
      notes.push(`${disagree} of ${withFav.length} sources have the other team favoured — treat as a pick'em`);
    }
  }
  let status: Verification["status"];
  if (checked === 0) status = "unverified";
  else if (favConflict || agreeing / checked < 0.6) status = "conflict";
  else if (outliers.length > 0) status = "minor";
  else status = "verified";
  return { status, sources: all, spreadRange, totalRange, notes, agreeing, checked, outliers };
}

export function findExt(list: ExtGame[], away: string, home: string): ExtGame | null {
  return list.find(g => sameTeam(g.away, away) && sameTeam(g.home, home)) ?? null;
}
