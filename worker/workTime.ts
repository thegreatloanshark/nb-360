/**
 * Working time. The hours, the DSA cut-off and the holiday calendar live only in the D1 `settings` table, edited by
 * super admins on the Settings screen. Nothing here holds their values: with no hours saved, every hour counts.
 * Targets (acknowledge, first action, deadline minimums, L2/L3) count only working time; replies can come at any time.
 */

const IST = 5.5 * 3_600_000;
const DAY = 86_400_000;
const local = (ms: number) => ms + IST;
const dayStart = (ms: number) => Math.floor(local(ms) / DAY) * DAY - IST; // that India day's 00:00, as UTC ms
const minuteOf = (ms: number) => Math.floor((local(ms) % DAY) / 60_000);
const isoOf = (ms: number) => new Date(local(ms)).toISOString().slice(0, 10);
const weekday = (ms: number) => new Date(local(ms)).getUTCDay();

/** "HH:MM" to minutes after midnight; null if it isn't a time. */
export function toMinutes(s: unknown): number | null {
  const m = typeof s === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s.trim()) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** One team's working week: days 0 (Sunday) to 6, open and close as "HH:MM", and an optional late cut-off. */
export type Hours = { days: number[]; open: string; close: string; lateAfter?: string };
export type Holiday = { date: string; name: string; type: "holiday" | "optional"; placeholder?: boolean };

export type Calendar = { days: Set<number>; open: number; close: number; lateAfter: number | null; off: Set<string> };

/** Every hour of every day counts (no hours saved), less the holidays. */
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], open: 0, close: 24 * 60, lateAfter: null };

export function calendar(hours: Hours | null | undefined, holidays: Holiday[]): Calendar {
  const open = toMinutes(hours?.open);
  const close = toMinutes(hours?.close);
  const ok = hours && open !== null && close !== null && open < close && hours.days?.length;
  const base = ok ? { days: hours.days, open: open!, close: close!, lateAfter: toMinutes(hours.lateAfter) } : ALWAYS;
  return { days: new Set(base.days), open: base.open, close: base.close, lateAfter: base.lateAfter, off: new Set(holidays.map((h) => h.date)) };
}

const isWorkingDay = (c: Calendar, d: number) => c.days.has(weekday(d)) && !c.off.has(isoOf(d));
function nextWorkingDay(c: Calendar, d: number) {
  let n = dayStart(d) + DAY;
  for (let i = 0; i < 400 && !isWorkingDay(c, n); i++) n += DAY;
  return n;
}

/** When work raised at `ms` starts counting: now if within working time, else the next opening. */
export function nextOpen(c: Calendar, ms: number): number {
  const d = dayStart(ms);
  if (isWorkingDay(c, d)) {
    const m = minuteOf(ms);
    if (m < c.open) return d + c.open * 60_000;
    if (m < c.close && (c.lateAfter === null || m < c.lateAfter)) return ms;
  }
  return nextWorkingDay(c, d) + c.open * 60_000;
}

export function addWorkingHours(c: Calendar, ms: number, hours: number): number {
  let t = nextOpen(c, ms);
  let left = hours * 60;
  for (let i = 0; i < 1000; i++) {
    const room = c.close - minuteOf(t);
    if (left <= room) return t + left * 60_000;
    left -= room;
    t = nextWorkingDay(c, t) + c.open * 60_000;
  }
  return t;
}

/** The same time of day, n working days later, counting from the next working moment. */
export function addWorkingDays(c: Calendar, ms: number, days: number): number {
  const t = nextOpen(c, ms);
  let d = dayStart(t);
  for (let i = 0; i < days; i++) d = nextWorkingDay(c, d);
  return d + (t - dayStart(t));
}

export type Target = { n: number; unit: "hours" | "days" };
export const targetAt = (c: Calendar, start: number, t: Target) => (t.unit === "hours" ? addWorkingHours(c, start, t.n) : addWorkingDays(c, start, t.n));

/** Same-day queries: due at closing that working day if raised before the cut-off, else at closing the next working day. */
export function sameDayDue(c: Calendar, now: number, cutoff: number | null): number {
  const d = dayStart(now);
  const today = isWorkingDay(c, d) && minuteOf(now) < (cutoff ?? c.close);
  const day = today ? d : nextWorkingDay(c, d);
  return day + Math.min(c.close, 24 * 60 - 1) * 60_000;
}
