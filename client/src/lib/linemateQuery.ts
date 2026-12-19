import { apiRequest } from "./queryClient";

// Both pages cache the original response. Only the Top Plays observer
// selects a flat list; Props needs the grouped picks and market metadata.
export function linemateQuery(sport: string) {
  return {
    queryKey: ["/api/linemate-props", sport],
    queryFn: () => apiRequest("GET", `/api/linemate-props?sport=${sport}`).then(r => r.json()),
    staleTime: 5 * 60_000,
  };
}

export function selectLinematePicks(data: { picks?: Record<string, unknown>; markets?: unknown } | null) {
  const picks = data?.picks;
  return [picks?.SAFE, picks?.RISKY, picks?.["100_CLUB"], data?.markets]
    .flatMap(group => Array.isArray(group) ? group : []);
}
