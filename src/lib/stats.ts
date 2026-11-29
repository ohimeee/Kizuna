// Pure helpers behind the statistics: local-day keys, the activity calendar, streaks, and time
// formatting. Kept free of Svelte and Tauri so they're unit-tested (stats.test.ts).

/** Local calendar day "YYYY-MM-DD" (not UTC: a chapter read at 1 am belongs to that local day). */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

/** Chapters read per local day. */
export function countByDay(times: number[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of times) {
    const k = dayKey(new Date(t));
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

export interface CalendarCell { day: string; date: Date; count: number; future: boolean }
export interface Calendar { weeks: CalendarCell[][]; months: { col: number; label: string }[] }

/** `weeks` columns of Sunday..Saturday ending with the week that contains `today`. */
export function calendar(counts: Map<string, number>, weeks: number, today: Date): Calendar {
  const end = addDays(today, 6 - today.getDay()); // this week's Saturday
  const start = addDays(end, -(weeks * 7 - 1)); // a Sunday
  const todayKey = dayKey(today);
  const cols: CalendarCell[][] = [];
  const months: { col: number; label: string }[] = [];
  let lastMonth = -1;
  for (let w = 0; w < weeks; w++) {
    const col: CalendarCell[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, w * 7 + d);
      const day = dayKey(date);
      col.push({ day, date, count: counts.get(day) ?? 0, future: day > todayKey });
    }
    // label a month at the first column whose Sunday falls in it, but not when the next
    // label would land within two columns (the first, partial week would crowd it)
    const m = col[0].date.getMonth();
    if (m !== lastMonth) {
      if (months.length && w - months[months.length - 1].col < 2) months.pop();
      months.push({ col: w, label: col[0].date.toLocaleString(undefined, { month: "short" }) });
      lastMonth = m;
    }
    cols.push(col);
  }
  if (months.length > 1 && months[1].col - months[0].col < 2) months.shift();
  return { weeks: cols, months };
}

/** 0..4 shade for a day's count (0 = nothing read). */
export function level(n: number): number {
  return n <= 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : n < 10 ? 3 : 4;
}

/** Current streak (days in a row up to today, or up to yesterday if today has nothing yet) and best streak. */
export function streaks(activeDays: Set<string>, today: Date): { current: number; best: number } {
  let current = 0;
  let d = activeDays.has(dayKey(today)) ? today : addDays(today, -1);
  while (activeDays.has(dayKey(d))) {
    current++;
    d = addDays(d, -1);
  }
  const sorted = [...activeDays].sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const k of sorted) {
    const [y, m, dd] = k.split("-").map(Number);
    run = prev !== null && dayKey(addDays(new Date(y, m - 1, dd), -1)) === prev ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  return { current, best: Math.max(best, current) };
}

/** Weekday (0 = Sunday) with the most chapters, or null when nothing was read. */
export function busiestWeekday(counts: Map<string, number>): number | null {
  const totals = [0, 0, 0, 0, 0, 0, 0];
  for (const [k, n] of counts) {
    const [y, m, d] = k.split("-").map(Number);
    totals[new Date(y, m - 1, d).getDay()] += n;
  }
  const max = Math.max(...totals);
  return max > 0 ? totals.indexOf(max) : null;
}

/** "1h 23m", "45m", "<1m". */
export function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  if (m < 1) return seconds > 0 ? "<1m" : "0m";
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

/** A tidy axis maximum for minutes: the next 15/30/60-minute step above the largest value. */
export function niceMinutes(maxMinutes: number): number {
  if (maxMinutes <= 0) return 30;
  const step = maxMinutes <= 60 ? 15 : maxMinutes <= 180 ? 30 : 60;
  return Math.ceil(maxMinutes / step) * step;
}
