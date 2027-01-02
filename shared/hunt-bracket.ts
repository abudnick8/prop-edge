type Slot = string | null;
type Bet = { key: string; day: string; gradedDay: string; units: number; worseUnits: number };
type Breach = { key: string; day: string };
type Match = {
  left: Slot; right: Slot; winner: Slot; round: string;
  leftScore: number | null; rightScore: number | null;
};

function validate(keys: string[]) {
  if (keys.length < 2 || keys.length > 8 || keys.some(k => !k.trim()) ||
      new Set(keys).size !== keys.length) throw new Error("Expected 2 to 8 distinct entrant keys");
}

export function draw(keys: string[], random: () => number): Slot[] {
  validate(keys);
  const order = [...keys];
  for (let i = order.length - 1; i > 0; i--) {
    const u = random();
    if (!(u >= 0 && u < 1)) throw new RangeError("Expected randomness in [0, 1)");
    const j = Math.floor(u * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // Alternate halves, filling one seat per matchup before assigning opponents.
  const positions = [0, 4, 2, 6, 1, 5, 3, 7];
  const slots = Array<Slot>(8).fill(null);
  order.forEach((key, i) => { slots[positions[i]] = key; });
  return slots;
}

// Inputs are already ET calendar dates. UTC here only counts calendar days.
function serial(day: string): number {
  const ms = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day
    ? ms / 86_400_000 : NaN;
}

const r = (x: number) => Number(x.toFixed(10));

export function tournament(slots: Slot[], startDay: string, today: string, bets: Bet[], breaches: Breach[]) {
  if (slots.length !== 8) throw new Error("Expected eight bracket slots");
  validate(slots.filter((s): s is string => s !== null));
  const start = serial(startDay);
  const day = Math.max(0, Math.min(29, serial(today) - start + 1));
  if (!Number.isFinite(day)) throw new Error("Expected ISO calendar dates");
  const round = day === 0 ? "upcoming" : day <= 14 ? "quarterfinals" : day <= 28 ? "semifinals" : "complete";
  const matches: Match[] = [];

  function play(entries: Slot[], label: string, offset: number): Slot[] {
    const from = start + offset, until = start + Math.min(day, offset + 14);
    function record(key: Slot) {
      if (key === null || day <= offset) return null;
      const rows = bets.filter(b => {
        if (b.key !== key || !Number.isFinite(b.units) || !Number.isFinite(b.worseUnits)) return false;
        const entered = serial(b.day), graded = serial(b.gradedDay);
        return entered >= from && graded >= entered && graded < until;
      }).sort((a, b) => a.gradedDay.localeCompare(b.gradedDay));
      // Stable sort retains ledger order for multiple settlements on one day.
      let net = 0, peak = 0, drawdown = 0, worse = 0;
      for (const b of rows) {
        net += b.units;
        worse += b.worseUnits;
        peak = Math.max(peak, net);
        drawdown = Math.max(drawdown, peak - net);
      }
      const breached = breaches.some(b => b.key === key && serial(b.day) >= from && serial(b.day) < until);
      return { score: r(net - drawdown), drawdown: r(drawdown),
        eligible: rows.length >= 10 && r(worse) > 0 && !breached };
    }
    const winners: Slot[] = [];
    for (let i = 0; i < entries.length; i += 2) {
      const left = entries[i], right = entries[i + 1];
      const a = record(left), b = record(right);
      let winner: Slot = null;
      if (day > offset + 14 && !(a && b && a.score < 0 && b.score < 0)) {
        if (a?.eligible && b?.eligible) {
          const edge = a.score - b.score || b.drawdown - a.drawdown;
          winner = edge > 0 ? left : edge < 0 ? right : null;
        } else if (a?.eligible) winner = left;
        else if (b?.eligible) winner = right;
      }
      matches.push({ left, right, winner, round: label, leftScore: a?.score ?? null, rightScore: b?.score ?? null });
      winners.push(winner);
    }
    return winners;
  }

  const semis = play(slots, "quarterfinals", 0);
  const finalists = day > 14 ? play(semis, "semifinals", 14).filter((s): s is string => s !== null) : [];
  return { startDay, day, round, matches, finalists };
}
