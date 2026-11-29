import { describe, expect, it } from "vitest";
import { busiestWeekday, calendar, countByDay, dayKey, duration, level, niceMinutes, streaks } from "./stats";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe("stats helpers", () => {
  it("keys days in local time", () => {
    expect(dayKey(new Date(2026, 10, 28, 0, 30))).toBe("2026-11-28");
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("counts chapters per day", () => {
    const c = countByDay([at(2026, 11, 28, 9), at(2026, 11, 28, 22), at(2026, 11, 27)]);
    expect(c.get("2026-11-28")).toBe(2);
    expect(c.get("2026-11-27")).toBe(1);
  });

  it("builds Sunday-first week columns ending with this week", () => {
    const today = new Date(2026, 10, 28); // a Saturday
    const cal = calendar(new Map([["2026-11-28", 4]]), 26, today);
    expect(cal.weeks).toHaveLength(26);
    expect(cal.weeks.every((w) => w.length === 7 && w[0].date.getDay() === 0)).toBe(true);
    const last = cal.weeks[25];
    expect(last[6].day).toBe("2026-11-28");
    expect(last[6].count).toBe(4);
    expect(cal.months.every((m, i) => i === 0 || m.col - cal.months[i - 1].col >= 2)).toBe(true);
  });

  it("marks days after today as future", () => {
    const cal = calendar(new Map(), 1, new Date(2026, 10, 25)); // a Wednesday
    expect(cal.weeks[0].map((c) => c.future)).toEqual([false, false, false, false, true, true, true]);
  });

  it("works out current and best streaks", () => {
    const today = new Date(2026, 10, 28);
    const days = new Set(["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"]);
    expect(streaks(days, today)).toEqual({ current: 3, best: 4 });
    // nothing yet today: the streak still counts up to yesterday
    expect(streaks(new Set(["2026-11-26", "2026-11-27"]), today).current).toBe(2);
    expect(streaks(new Set(["2026-11-20"]), today).current).toBe(0);
  });

  it("finds the busiest weekday", () => {
    expect(busiestWeekday(new Map([["2026-11-29", 5], ["2026-11-28", 2]]))).toBe(0); // Sunday
    expect(busiestWeekday(new Map())).toBeNull();
  });

  it("formats durations and picks axis steps", () => {
    expect(duration(0)).toBe("0m");
    expect(duration(30)).toBe("<1m");
    expect(duration(45 * 60)).toBe("45m");
    expect(duration(83 * 60)).toBe("1h 23m");
    expect(niceMinutes(0)).toBe(30);
    expect(niceMinutes(50)).toBe(60);
    expect(niceMinutes(110)).toBe(120);
    expect(niceMinutes(200)).toBe(240);
    expect(level(0)).toBe(0);
    expect(level(12)).toBe(4);
  });
});
