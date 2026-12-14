// Streaks and score trends. Pure functions.

const DAY = 86400000;

/** Local calendar day number (days since epoch, in the user's time zone). */
export function dayIndex(ts = Date.now()) {
  const d = new Date(ts);
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / DAY);
}

/** Consecutive days with activity, ending today (or yesterday, so the streak survives until midnight). */
export function streak(timestamps, now = Date.now()) {
  const days = new Set(timestamps.map(dayIndex));
  let day = dayIndex(now);
  if (!days.has(day)) day -= 1;
  let n = 0;
  while (days.has(day)) { n++; day--; }
  return n;
}

/** Which of the last 7 days had activity, oldest first. */
export function lastWeek(timestamps, now = Date.now()) {
  const days = new Set(timestamps.map(dayIndex));
  const today = dayIndex(now);
  return Array.from({ length: 7 }, (_, i) => ({ day: today - 6 + i, active: days.has(today - 6 + i), today: i === 6 }));
}

export function trend(takes) {
  if (!takes.length) return null;
  const scores = takes.map((t) => t.overall);
  const first = takes[0], latest = takes[takes.length - 1];
  const withRange = takes.filter((t) => t.low != null);
  const firstSpan = withRange.length ? withRange[0].high - withRange[0].low : null;
  const bestSpan = withRange.length ? Math.max(...withRange.map((t) => t.high - t.low)) : null;
  return {
    first: first.overall,
    latest: latest.overall,
    best: Math.max(...scores),
    delta: latest.overall - first.overall,
    count: takes.length,
    rangeGain: firstSpan != null ? bestSpan - firstSpan : null,
  };
}
