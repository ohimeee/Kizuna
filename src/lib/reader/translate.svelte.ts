// The novel reader's Translate (Android): the chapter is translated on the phone by Mozilla's
// translator (the one in Firefox; static/translate), paragraph by paragraph, from the one being read. The paragraphs keep their order and count, so progress,
// search and the seek bar work the same on a translation.
import { api } from "$lib/api";
import { listen } from "@tauri-apps/api/event";
import { paragraphHtml, paragraphText } from "./richtext";
import { translateTexts } from "./translateEngine";

/** Paragraphs per call: small enough to show up quickly, and to stop when the reader moves on. */
const BATCH = 6;
/** High quality takes seconds per paragraph: show each as it's done. */
const HIGH_BATCH = 1;
/** Chapters whose work so far is remembered (the open one, the next, and a couple left halfway). */
const MAX_JOBS = 4;

export const RTL = new Set(["ar", "fa", "he", "ug", "ur"]);

const names = new Intl.DisplayNames(["en"], { type: "language" });
export function languageName(code: string): string {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

export { baseLanguage } from "./language";

/** Whether a saved translation belongs to this text (the site may have edited the chapter). */
export function fingerprint(paragraphs: string[]): string {
  let h = 0x811c9dc5;
  for (const p of paragraphs) {
    for (let i = 0; i < p.length; i++) h = Math.imul(h ^ p.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ 10, 0x01000193);
  }
  return `${paragraphs.length}-${(h >>> 0).toString(36)}`;
}

/** The paragraphs still to do, from the one being read to the end, then the ones above it. */
export function workOrder(total: number, from: number, done: (i: number) => boolean): number[] {
  const start = Math.max(0, Math.min(from, total));
  const all = Array.from({ length: total }, (_, i) => (i + start) % Math.max(1, total));
  return all.filter((i) => !done(i));
}

/** Translates some paragraphs in one call, keeping bold, italic and line breaks. Decoration
 *  without letters ("***") is left as it is. */
export async function translateBatch(paragraphs: string[], run: (texts: string[]) => Promise<string[]>): Promise<string[]> {
  const words = paragraphs.map((p) => /\p{L}/u.test(paragraphText(p)));
  const wanted = paragraphs.filter((_, i) => words[i]).map((p) => paragraphHtml(p));
  const out = wanted.length ? await run(wanted) : [];
  if (out.length !== wanted.length) throw new Error("Translation came back incomplete");
  let n = 0;
  return paragraphs.map((p, i) => (words[i] ? out[n++] : p));
}

type Job = { key: string; print: string; out: (string | undefined)[] };
const jobs = new Map<string, Job>();

function jobFor(chapterId: number, to: string, paragraphs: string[]): Job {
  const key = `${chapterId}-${to}`;
  const print = fingerprint(paragraphs);
  let job = jobs.get(key);
  jobs.delete(key);
  if (!job || job.print !== print) job = { key, print, out: new Array(paragraphs.length).fill(undefined) };
  jobs.set(key, job);
  while (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value!);
  return job;
}

/** The name a language's translations are kept under: the two translators don't share. */
export const keptAs = (to: string, high: boolean) => (high ? `${to}-hq` : to);

/** What's already translated of a chapter (`to` from `keptAs`): all of it when it was finished before. */
export async function translationSoFar(chapterId: number, to: string, paragraphs: string[]): Promise<(string | undefined)[]> {
  const job = jobFor(chapterId, to, paragraphs);
  if (job.out.every((t) => t !== undefined)) return job.out;
  const saved = await api.translationGet(chapterId, to).catch(() => null);
  if (saved) {
    try {
      const v = JSON.parse(saved) as { print: string; out: string[] };
      if (v.print === job.print && v.out.length === paragraphs.length) job.out = v.out;
    } catch { /* unreadable: translated again */ }
  }
  return job.out;
}

/**
 * Translates what's left of a chapter. `from` = the paragraph being read, asked again before every
 * batch, so scrolling on moves the work along. `wanted` false stops it (what's done is kept).
 */
export async function translateRest(
  o: { chapterId: number; source: string; to: string; high: boolean; paragraphs: string[]; from: () => number; wanted: () => boolean; onDone?: (i: number, text: string) => void },
): Promise<void> {
  const kind = keptAs(o.to, o.high), run = (texts: string[]) => (o.high ? api.translateHigh(o.to, texts) : translateTexts(o.source, o.to, texts));
  const job = jobFor(o.chapterId, kind, o.paragraphs);
  let worked = false;
  while (o.wanted()) {
    const batch = workOrder(o.paragraphs.length, o.from(), (i) => job.out[i] !== undefined).slice(0, o.high ? HIGH_BATCH : BATCH);
    if (!batch.length) {
      if (worked) await api.translationPut(o.chapterId, kind, JSON.stringify({ print: job.print, out: job.out })).catch(() => {});
      return;
    }
    const done = await translateBatch(batch.map((i) => o.paragraphs[i]), run);
    worked = true;
    batch.forEach((i, n) => {
      job.out[i] = done[n];
      if (o.wanted()) o.onDone?.(i, done[n]);
    });
  }
}

/** What a novel's language can be translated to, shared by the reader and its Translate sheet. */
class Languages {
  from = $state("en");
  all = $state<{ code: string; size: number; here: boolean }[] | null>(null);
  downloading = $state<string | null>(null);
  /** 0..1 */
  progress = $state(0);
  high = $state<Awaited<ReturnType<typeof api.translateHighStatus>> | null>(null);

  async refresh(from: string) {
    const all = await api.translateLanguages(from);
    this.from = from;
    this.all = all;
    this.high = await api.translateHighStatus().catch(() => null);
  }

  get(code: string) {
    return this.all?.find((l) => l.code === code);
  }

  /** Whether High quality can be picked for a language. */
  highFor(code: string) {
    return !!this.high?.offered && this.high.languages.includes(code);
  }

  /** A language's small translator, or with "high" the big one. */
  async download(to: string) {
    this.downloading = to;
    this.progress = 0;
    const stop = await listen<[number, number]>("translate-progress", (e) => (this.progress = e.payload[0] / Math.max(1, e.payload[1])));
    try {
      if (to === "high") await api.translateHighDownload();
      else await api.translateDownload(this.from, to);
      await this.refresh(this.from);
    } finally {
      stop();
      this.downloading = null;
    }
  }

  async remove(to: string) {
    if (to === "high") await api.translateHighDelete();
    else await api.translateDelete(this.from, to);
    await this.refresh(this.from);
  }
}
export const languages = new Languages();
