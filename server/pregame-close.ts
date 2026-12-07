// A close proxy observed by this app, not an official or executable book close.
// The provider does not supply quote timestamps in this response.
export type Sport = "nfl" | "nba" | "nhl" | "mlb";
type Tuple = [number, number, number, number, number, number, null, number | null, number | null];
type Markets = Partial<Record<"sp" | "tot" | "ml", Tuple>>;
type Query = (sql: string, args: any[]) => Promise<{rows: any[]}>;
const MIN = 60_000;
const sports = new Set(["nfl", "nba", "nhl", "mlb"]);
const pct = (x: any): number | null => Number.isFinite(x) && x >= 0 && x <= 100 ? x : null;
const odds = (x: any) => Number.isSafeInteger(x) && Math.abs(x) >= 100;
const id = (x: any) => Number.isSafeInteger(x) && x > 0;

export const closeDDL = `CREATE TABLE IF NOT EXISTS fade_pregame_closes (
  sport text NOT NULL, event_id bigint NOT NULL, start_at timestamptz NOT NULL,
  away_id bigint NOT NULL, home_id bigint NOT NULL,
  observed_at timestamptz NOT NULL, captured_at timestamptz NOT NULL,
  markets jsonb NOT NULL,
  PRIMARY KEY(sport,event_id,start_at,away_id,home_id),
  CHECK (observed_at BETWEEN start_at - interval '10 minutes' AND start_at - interval '5 minutes'),
  CHECK (captured_at BETWEEN start_at - interval '10 minutes' AND start_at - interval '5 minutes')
)`;

function tuple(input: any, market: string): Tuple | undefined {
  if (!Array.isArray(input)) return;
  const rows = input.filter(o => o && o.is_live === false && !o.is_alt_market && o.line_status === "normal");
  const sides = market === "tot" ? ["over","under"] : ["away","home"];
  const [a,b] = sides.map(side => rows.filter(o => o.side === side));
  if (a.length !== 1 || b.length !== 1) return;
  const [x,y] = [a[0],b[0]];
  if (!odds(x.odds) || !odds(y.odds)) return;
  const [l,r] = market === "ml" ? [0,0] : [x.value,y.value];
  if (!Number.isFinite(l) || !Number.isFinite(r)) return;
  if (market === "sp" && l !== -r || market === "tot" && (l !== r || l <= 0)) return;
  const pair = (key: string) => {
    const u = pct(x.bet_info?.[key]?.percent), v = pct(y.bet_info?.[key]?.percent);
    return u !== null && v !== null && Math.abs(u+v-100) <= 1 ? [u,v] : null;
  };
  const t = pair("tickets"), m = pair("money");
  if (!t) return; // split grader cannot evaluate this market
  return [l,r,x.odds,y.odds,t[0],t[1],null,m?.[0] ?? null,m?.[1] ?? null];
}

export async function captureCloses(query: Query, sport: string, games: any[], received: number) {
  if (!sports.has(sport)) return;
  for (const g of games) {
    if (!g || !id(g.id) || !id(g.away_team_id) || !id(g.home_team_id) || g.away_team_id === g.home_team_id) continue;
    if (!["scheduled","pregame","pre","not_started"].includes(String(g.status).toLowerCase()) || g.is_live === true) continue;
    if ((g.boxscore?.total_home_points ?? 0) !== 0 || (g.boxscore?.total_away_points ?? 0) !== 0) continue;
    const remaining = Date.parse(g.start_time) - received;
    if (!(remaining >= 5*MIN && remaining <= 10*MIN)) continue;
    const e = g.markets?.["15"]?.event;
    const markets: Markets = {sp:tuple(e?.spread,"sp"),tot:tuple(e?.total,"tot"),ml:tuple(e?.moneyline,"ml")};
    if (!markets.sp && !markets.tot && !markets.ml) continue;
    await query(`WITH t AS MATERIALIZED (SELECT clock_timestamp() AS ts)
      INSERT INTO fade_pregame_closes (sport,event_id,start_at,away_id,home_id,observed_at,captured_at,markets)
      SELECT $1,$2,$3::timestamptz,$4,$5,$6::timestamptz,t.ts,$7::jsonb FROM t
      WHERE t.ts BETWEEN $3::timestamptz - interval '10 minutes' AND $3::timestamptz - interval '5 minutes'
      ON CONFLICT DO NOTHING`,[sport,g.id,g.start_time,g.away_team_id,g.home_team_id,new Date(received).toISOString(),JSON.stringify(markets)]);
  }
}

export async function settleFrozen(query: Query, sport: Sport, games: any[], season: number, date: string, week?: number) {
  const finals = games.filter(g => g?.status === "complete" && id(g.id) &&
    [g.boxscore?.total_away_points,g.boxscore?.total_home_points].every(p => Number.isSafeInteger(p) && p >= 0));
  if (!finals.length) return [];
  const {rows} = await query("SELECT * FROM fade_pregame_closes WHERE sport=$1 AND event_id=ANY($2::bigint[])",[sport,finals.map(g => g.id)]);
  const key = (i: any,s: any,a: any,h: any) => [i,new Date(s).getTime(),a,h].join("|");
  const frozen = new Map(rows.map(r => [key(r.event_id,r.start_at,r.away_id,r.home_id),r]));
  return finals.flatMap(g => {
    const r = frozen.get(key(g.id,g.start_time,g.away_team_id,g.home_team_id));
    if (!r) return [];
    const gameDay = new Date(r.start_at).toLocaleDateString("en-CA",{timeZone:"America/New_York"}).replace(/-/g,"");
    if (gameDay !== date) return [];
    return [{lg:sport,s:season,d:date,w:week ?? (Number.isInteger(g.week) ? g.week : undefined),id:g.id,ap:g.boxscore.total_away_points,hp:g.boxscore.total_home_points,
      ...r.markets, closeSource:"an15_observed_pregame_v1", observedAt:new Date(r.observed_at).toISOString(),
      capturedAt:new Date(r.captured_at).toISOString(), scheduledStart:new Date(r.start_at).toISOString()}];
  });
}
