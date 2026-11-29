// Loads everything the stats screens show and turns it into display data. Used by the summary
// on More and by the full Statistics page.
import { api, type LibraryStats, type UsageDay } from "./api";
import { mangaApi } from "./manga";
import { pendingToday } from "./usage.svelte";
import { addDays, busiestWeekday, countByDay, dayKey, streaks } from "./stats";

/** Weeks of reading activity loaded; the page shows as many as fit (at least MIN_WEEKS). */
export const CAL_WEEKS_MAX = 53;
export const MIN_WEEKS = 13;
export const USAGE_DAYS = 14;
const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export interface StatsView {
  lib: LibraryStats;
  counts: Map<string, number>;
  streak: { current: number; best: number };
  daysThisMonth: number;
  daysInMonthSoFar: number;
  busiest: string | null;
  usage: UsageDay[]; // the last USAGE_DAYS days, oldest first, zero-filled
  today: UsageDay;
  usageTotal: number;
  usageSince: string | null;
  sourceName: (id: string) => string;
}

export async function loadStats(): Promise<StatsView> {
  const now = new Date();
  const calStart = addDays(now, -(CAL_WEEKS_MAX * 7 + 7));
  const usageStart = addDays(now, -(USAGE_DAYS - 1));
  const [lib, usage, novelSources, mangaSources] = await Promise.all([
    api.libraryStats(calStart.getTime()),
    api.usageGet(dayKey(usageStart)),
    api.sourcesInstalled().catch(() => []),
    mangaApi.sourcesCached().catch(() => ({})),
  ]);

  const counts = countByDay(lib.activity);
  const active = new Set([...counts.keys()]);
  const monthPrefix = dayKey(now).slice(0, 8);

  // zero-filled screen time, with today's unsaved seconds added so it's current
  const byDay = new Map(usage.days.map((d) => [d.day, d]));
  const days: UsageDay[] = [];
  for (let i = 0; i < USAGE_DAYS; i++) {
    const day = dayKey(addDays(usageStart, i));
    days.push({ ...(byDay.get(day) ?? { day, novel: 0, manga: 0, other: 0 }) });
  }
  const p = pendingToday();
  const today = days[days.length - 1];
  today.novel += Math.round(p.novel);
  today.manga += Math.round(p.manga);
  today.other += Math.round(p.other);

  const names = new Map<string, string>();
  for (const s of novelSources) {
    if (s.name && s.id) names.set(s.id, s.name);
    if (s.name && s.pluginId) names.set(s.pluginId, s.name);
  }
  for (const [id, s] of Object.entries(mangaSources)) names.set(id, s.name);

  const weekday = busiestWeekday(counts);
  return {
    lib,
    counts,
    streak: streaks(active, now),
    daysThisMonth: [...active].filter((d) => d.startsWith(monthPrefix)).length,
    daysInMonthSoFar: now.getDate(),
    busiest: weekday === null ? null : WEEKDAYS[weekday],
    usage: days,
    today,
    usageTotal: usage.total + Math.round(p.novel + p.manga + p.other),
    usageSince: usage.firstDay,
    sourceName: (id) => names.get(id) ?? id,
  };
}

export const usageTotal = (d: UsageDay) => d.novel + d.manga + d.other;
