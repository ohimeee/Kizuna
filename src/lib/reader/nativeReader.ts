// Android's native manga reader (ReaderActivity; src-tauri/src/native_reader.rs). The chapter order
// is worked out here, with the web reader's own next / previous rules, and handed over as a list.
import { invoke } from "@tauri-apps/api/core";
import { api, type Chapter } from "$lib/api";
import { missingBetween, neighbour, type SkipRules } from "./chapterNav";
import { dayKey } from "$lib/stats";
import type { settings } from "$lib/settings.svelte";

type Settings = typeof settings.values;
export type NativeMode = Settings["mangaReaderMode"];

/** Whether the native reader can show a title as it's set up. What it can't do yet stays in the web
 *  reader, so turning it on never drops a setting. */
export function nativeCanShow(mode: NativeMode, s: Settings): boolean {
  if (s.mangaDim || s.mangaGrayscale || s.mangaInvert || s.mangaColorFilter) return false;
  // The strip has no height or original fit there; the other fits mean width in a strip.
  if (mode === "webtoon") return s.mangaFit !== "height" && s.mangaFit !== "original";
  return !s.mangaCropBorders && s.mangaWidePages === "normal" && s.mangaFlash === "off";
}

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
  s: Settings,
  mode: NativeMode,
) {
  const { trail, start } = chapterTrail(order, chapter.id, rules, hidden);
  const list = trail.length ? trail : [chapter];
  return {
    title,
    novelId: chapter.novelId,
    start,
    chapters: list.map((c, i) => ({ id: c.id, name: c.name, missing: list[i + 1] ? missingBetween(c, list[i + 1]) : 0 })),
    settings: {
      mode,
      fit: s.mangaFit,
      zoomStart: s.mangaZoomStart,
      tapLayout: mode === "webtoon" ? s.mangaTapWebtoon : s.mangaTapPaged,
      tapInvert: s.mangaTapInvert,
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
