// The Brain owns the official publisher's input contract. Only reference
// feeds have a TTL; live selections are read again on every refresh.
type Feed = { key: string; label: string; path: string; ttl?: number };
const feeds: readonly Feed[] = [
  { key: "fade", label: "Fade the Public", path: "/api/line-movement/fade-public?sport=all", ttl: 300_000 },
  { key: "lm", label: "Line movement", path: "/api/line-movement?day=today" },
  { key: "pow", label: "NFL Pick of the Week", path: "/api/nfl/pick-of-week" },
  { key: "props", label: "NFL player props", path: "/api/nfl/props" },
  { key: "bts", label: "Beat the Streak picks", path: "/api/bts-picks" },
  { key: "btsStreak", label: "Clubhouse IQ streak", path: "/api/bts/ciq-streak", ttl: 900_000 },
  { key: "btsAnalytics", label: "Beat the Streak analytics", path: "/api/bts-analytics", ttl: 1_800_000 },
  { key: "propsGraded", label: "Graded NFL props", path: "/api/nfl/props/graded", ttl: 1_800_000 },
  { key: "matchup", label: "Offense vs defense", path: "/api/matchup/board" },
];

export type BrainInput = { key: string; label: string; readAt: string; cached: boolean };

// These public GETs can also create official records. Let research observe the
// publisher's successful inputs without triggering those writes a second time.
const observed=new Map<string,{at:number; data:unknown}>();
export function observedFeed(path:string,now=Date.now()){
  const item=observed.get("/api/"+path);
  if(!item||now<item.at||now-item.at>=180_000)throw Error("Awaiting fresh publisher input");
  return item.data;
}

export function createBoardBrain(track: () => unknown, now = Date.now) {
  const cache = new Map<string, { data: unknown; readAt: string; until: number }>();
  return async function readBoardInputs() {
    const readStarted = now();
    const base = "http://127.0.0.1:" + Number(process.env.PORT || 5000);
    const rows = await Promise.all(feeds.map(async ({ key, label, path, ttl }) => {
      const prev = cache.get(key);
      if (prev && now() < prev.until) {
        return { data: prev.data, input: { key, label, readAt: prev.readAt, cached: true } };
      }
      let data:unknown;
      try {
        const res = await fetch(base + path, { signal: AbortSignal.timeout(key==="matchup"?5000:90_000),
          // Never let a public response-only comparison enter a new capture.
          headers:key==="pow"?{"X-CIQ-Capture":"original"}:undefined });
        if (!res.ok) throw Error(key + " returned " + res.status);
        data = await res.json();
      } catch(error) {
        // Context alone can fail without blocking capture of a real ticket.
        if(key!=="matchup")throw error;
        data={leagues:{},notes:{}};
      }
      const at = now();
      if(["lm","pow","props","bts","matchup"].includes(key))observed.set(path,{at,data});
      const readAt = new Date(at).toISOString();
      if (ttl) cache.set(key, { data, readAt, until: at + ttl });
      return { data, input: { key, label, readAt, cached: false } };
    }));
    // Fail the entire refresh on a required read error. Never publish a partial
    // manifest or include private payloads or request paths in public metadata.
    const data = { ...Object.fromEntries(rows.map(r => [r.input.key, r.data])), track: track() };
    const inputs: BrainInput[] = rows.map(r => r.input);
    inputs.push({ key: "track", label: "Best Bets track record", readAt: new Date(now()).toISOString(), cached: false });
    return { data, inputs, readStarted };
  };
}
