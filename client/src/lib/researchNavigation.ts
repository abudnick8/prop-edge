type Report = { sport: string; category: string; title: string; subtitle: string };

export function reportFromLink<T extends string>(reports: readonly { id: T }[], params: URLSearchParams) {
  const explicit = reports.find(report => report.id === params.get("module"));
  if (explicit) return explicit.id;
  const legacy = params.has("team") || params.get("view") === "slate";
  return legacy ? "mlb-innings" : "nfl-adp-history";
}

export function searchReports<T extends Report>(reports: readonly T[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return reports.filter(report => {
    const text = [report.sport, report.category, report.title, report.subtitle].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function scoreboardGroups<T extends { status: { state: string } }>(
  sports: Record<string, T[] | undefined>, selected: string,
) {
  const entries = Object.entries(sports).filter(([key]) => selected === "all" || key === selected);
  const states = [["in", "Live"], ["pre", "Upcoming"], ["post", "Final"]] as const;
  return states.map(([state, label]) => ({
    state, label,
    leagues: entries.map(([key, games]) => ({
      sport: key.toUpperCase(), games: (games ?? []).filter(game => game.status.state === state),
    })).filter(group => group.games.length > 0),
  })).filter(group => group.leagues.length > 0);
}
