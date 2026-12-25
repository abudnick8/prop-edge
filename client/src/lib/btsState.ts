type Feed = {
  date?: string; error?: string; message?: string;
  picks?: unknown[]; mbPicks?: unknown[]; slate?: unknown[];
};

export const releaseNote = "BTS opens at 8:00 AM CT. Picks depend on the MLB schedule and available lineups.";

export function beforeRelease(feed: Feed) {
  return typeof feed.message === "string" && feed.message.startsWith("BTS picks are available starting at 8:00 AM CT");
}

// The release gate returns empty arrays without consulting the schedule.
export function btsState(feed: Feed | undefined, day: string, moneyball: boolean) {
  if (!feed || (feed.date && feed.date !== day)) return "unavailable";
  if (feed.error === "No MLB games scheduled") return "off";
  if (feed.error) return "unavailable";
  if (beforeRelease(feed)) return "waiting";
  if (!Array.isArray(feed.picks) || !Array.isArray(feed.slate)) return "unavailable";
  if (moneyball && !Array.isArray(feed.mbPicks)) return "unavailable";
  return (moneyball ? feed.mbPicks : feed.picks)?.length ? "ready" : "empty";
}

export function gradedLabel(date?: string) {
  if (!date || !/^\d{4}-\d\d-\d\d$/.test(date)) return "Last graded";
  const day = new Date(date + "T12:00:00Z");
  return Number.isFinite(day.getTime()) ? "Last graded · " + day.toLocaleDateString("en-US", {
    month:"short", day:"numeric", year:"numeric", timeZone:"UTC",
  }) : "Last graded";
}

export function streakProgress(current: number, goal: number) {
  return Math.max(0, Math.min(100, Math.round(current / goal * 100)));
}

export function hasRecord(record: {wins?:number; losses?:number} | undefined) {
  return Number.isFinite(record?.wins) && Number.isFinite(record?.losses);
}

export function feedLabel(connected: boolean, active: boolean) {
  return !connected ? "Reconnecting" : active ? "Live" : "Idle";
}
