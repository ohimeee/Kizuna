// Android's native manga reader (ReaderActivity; src-tauri/src/native_reader.rs). The chapter order
// is worked out here, with the web reader's own next / previous rules, and handed over as a list.
import { invoke } from "@tauri-apps/api/core";
import { api, type Chapter } from "$lib/api";
import { missingBetween, neighbour, type SkipRules } from "./chapterNav";
import { dayKey } from "$lib/stats";
import type { settings } from "$lib/settings.svelte";

type Row = { id: number; read: boolean; chapterNumber: number };

/** The chapters reached from `currentId` by going next and previous over and over, in order, and
 *  where the current one is among them. */
export function chapterTrail<T extends Row>(order: T[], currentId: number, rules: SkipRules, hidden: (c: T) => boolean): { trail: T[]; start: number } {
  const current = order.find((c) => c.id === currentId);
  if (!current) return { trail: [], start: 0 };
  // Each way looks only at what's left that way, so a long title doesn't search it all every step.
  const walk = (list: T[], dir: 1 | -1) => {
    const out: T[] = [];
    let rest = list;
    for (;;) {
      const at = dir > 0 ? rest[0] : rest[rest.length - 1];
      const n = at && neighbour(rest, at.id, dir, rules, hidden);
      if (!n) return out;
      out.push(n);
      const i = rest.indexOf(n);
      rest = dir > 0 ? rest.slice(i) : rest.slice(0, i + 1);
    }
  };
  const i = order.indexOf(current);
  const before = walk(order.slice(0, i + 1), -1).reverse();
  return { trail: [...before, current, ...walk(order.slice(i), 1)], start: before.length };
}

export function nativeSession(
  title: string,
  chapter: Chapter,
  order: Chapter[],
  rules: SkipRules,
  hidden: (c: Chapter) => boolean,
  s: typeof settings.values,
) {
  const { trail, start } = chapterTrail(order, chapter.id, rules, hidden);
  const list = trail.length ? trail : [chapter];
  return {
    title,
    novelId: chapter.novelId,
    start,
    chapters: list.map((c, i) => ({ id: c.id, name: c.name, missing: list[i + 1] ? missingBetween(c, list[i + 1]) : 0 })),
    settings: {
      background: s.mangaBackground,
      pageGap: s.mangaPageGap,
      maxWidth: s.mangaMaxWidth,
      incognito: s.incognito,
      secure: s.secureScreen,
      orientation: s.mangaOrientation,
      volumeKeys: s.volumeKeys,
      volumeKeysInverted: s.volumeKeysInverted,
      lockAfterMinutes: s.appLock ? s.appLockAfter : -1,
    },
  };
}

export interface NativeReaderResult {
  reason: "back" | "web" | "locked" | "cleared";
  /** The chapter that was open last. */
  chapterId: number;
  /** Every chapter opened. */
  visited: number[];
  /** Reading time, for the statistics. */
  seconds: number;
}

/** Opens the native reader; resolves when it closes. */
export async function openNativeReader(session: ReturnType<typeof nativeSession>): Promise<NativeReaderResult> {
  const result = await invoke<NativeReaderResult>("native_reader_open", { session });
  // usage.svelte.ts only counts while the page is in front.
  if (!session.settings.incognito && result.seconds > 0) api.usageAdd(dayKey(new Date()), 0, result.seconds, 0).catch(() => {});
  return result;
}
