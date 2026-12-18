// Whether the Public Fade tracker can add new games, and the last date it graded.
// New games are graded only from betting splits saved before kickoff. Saving
// Action Network data stays off until Action Network gives written consent.
export interface FadeCaptureStatus {
  enabled: boolean;
  lastGameDate: string | null; // YYYY-MM-DD of the newest graded game
  note: string | null;         // shown on the page when no new games are being added
}

function isoDay(d: string): string | null {
  return /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null;
}

export function formatFadeDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1];
  return `${mon} ${d}, ${y}`;
}

export function fadeCaptureStatus(gameDates: string[], authorized: boolean): FadeCaptureStatus {
  let max = "";
  for (const d of gameDates) if (d > max) max = d;
  const lastGameDate = isoDay(max);
  if (authorized) return { enabled: true, lastGameDate, note: null };
  const since = lastGameDate ? ` since ${formatFadeDay(lastGameDate)}` : "";
  return {
    enabled: false,
    lastGameDate,
    note: `Frozen${since}. No new games are being added, because pregame betting splits can't be saved under Action Network's terms. The record below covers games through that date.`,
  };
}
