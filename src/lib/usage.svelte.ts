// Screen time: counts the seconds Kizuna is in front and in use, split into reading novels,
// reading manga and everything else, per local day. Stored only in the local database.
//
// A tick every 15 s adds time when the window is visible and focused and there was input
// recently (5 min; 15 min in the readers, where reading a long page needs no input). Incognito
// pauses it. Totals are saved once a minute and whenever the window is hidden or closed.

import { api } from "./api";
import { settings } from "./settings.svelte";
import { dayKey } from "./stats";

const TICK_MS = 15_000;
const FLUSH_MS = 60_000;
const IDLE_MS = 5 * 60_000;
const READER_IDLE_MS = 15 * 60_000;

type Kind = "novel" | "manga" | "other";
const kindOf = (path: string): Kind =>
  path.startsWith("/manga-reader") ? "manga" : path.startsWith("/reader") ? "novel" : "other";

let pending: Record<string, Record<Kind, number>> = {};
let lastInput = Date.now();
let lastTick = Date.now();
let started = false;

function tick() {
  const now = Date.now();
  const elapsed = Math.min(now - lastTick, TICK_MS * 2) / 1000; // a sleeping PC doesn't count
  lastTick = now;
  const kind = kindOf(location.pathname);
  const idle = now - lastInput > (kind === "other" ? IDLE_MS : READER_IDLE_MS);
  if (settings.values.incognito || document.visibilityState !== "visible" || !document.hasFocus() || idle) return;
  const day = dayKey(new Date(now));
  const bucket = (pending[day] ??= { novel: 0, manga: 0, other: 0 });
  bucket[kind] += elapsed;
}

export async function flushUsage() {
  const batch = pending;
  pending = {};
  for (const [day, b] of Object.entries(batch)) {
    const [n, m, o] = [Math.round(b.novel), Math.round(b.manga), Math.round(b.other)];
    if (n + m + o > 0) await api.usageAdd(day, n, m, o).catch(console.error);
  }
}

/** Unsaved seconds for today, so the stats screen can show an up-to-the-second total. */
export function pendingToday(): Record<Kind, number> {
  return pending[dayKey(new Date())] ?? { novel: 0, manga: 0, other: 0 };
}

export function startUsageTracking() {
  if (started) return;
  started = true;
  const mark = () => (lastInput = Date.now());
  for (const ev of ["mousemove", "mousedown", "keydown", "wheel", "touchstart"]) {
    window.addEventListener(ev, mark, { passive: true, capture: true });
  }
  setInterval(tick, TICK_MS);
  setInterval(flushUsage, FLUSH_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushUsage();
  });
  window.addEventListener("beforeunload", () => void flushUsage());
}
