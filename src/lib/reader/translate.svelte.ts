// The novel reader's Translate (Android): the chapter is translated on the phone by Mozilla's
// translator (the one in Firefox; static/translate), paragraph by paragraph, from the one being read. The paragraphs keep their order and count, so progress,
// search and the seek bar work the same on a translation.
import { api } from "$lib/api";
import { listen } from "@tauri-apps/api/event";
import { paragraphHtml, paragraphText } from "./richtext";
import { translateTexts } from "./translateEngine";

/** Paragraphs per call: small enough to show up quickly, and to stop when the reader moves on. */
const BATCH = 6;
/** High quality keeps quotes and sense best with several paragraphs at once (translate_llm.rs
 *  `TOGETHER`); each shows as soon as it's written. */
const HIGH_CHARACTERS = 1200;
/** Requests under way with "Several at once" (translate_llm.rs `SEVERAL`): one goes out as soon as another is
 *  back, so that the translator never waits. */
const SEVERAL = 4;
/** Chapters whose work so far is remembered (the open one, the next, and a couple left halfway). */
const MAX_JOBS = 8; // each chapter can have two: Fast and High quality

export const RTL = new Set(["ar", "fa", "he", "ug", "ur"]);

/** Android's WebView leaves these without a name. */
const UNNAMED: Record<string, string> = { be: "Belarusian", bs: "Bosnian", nn: "Norwegian Nynorsk", sq: "Albanian", tl: "Filipino", ug: "Uyghur" };

const names = new Intl.DisplayNames(["en"], { type: "language" });
export function languageName(code: string): string {
  try {
    const name = names.of(code);
    return name && name !== code ? name : (UNNAMED[code] ?? code);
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
export async function translateBatch(paragraphs: string[], run: (texts: string[], which: number[]) => Promise<string[]>): Promise<string[]> {
  const words = paragraphs.map((p) => /\p{L}/u.test(paragraphText(p)));
  const wanted = paragraphs.filter((_, i) => words[i]).map((p) => paragraphHtml(p));
  const which = paragraphs.flatMap((_, i) => (words[i] ? [i] : []));
  const out = wanted.length ? await run(wanted, which) : [];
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

/** The next paragraphs that go to High quality together: neighbours, so that they make sense. */
export function together(left: number[], paragraphs: string[]): number[] {
  const out: number[] = [];
  let size = 0;
  for (const i of left) {
    size += paragraphs[i].length;
    if (out.length && (size > HIGH_CHARACTERS || i !== out[out.length - 1] + 1)) break;
    out.push(i);
  }
  return out;
}

const SMALL = new Set("a an the i i'm i've i'll i'd he she it we you they his her my your our their its this that these those and but or so if when then there here what who why how where no yes not as at by for from in into of on to with mr mrs ms after before while even just now oh ah well all one some".split(" "));

/** Names and invented terms of a chapter ("Han Sen", "Heavenly Devourer System"): capitalised at least
 *  twice, and at least once in the middle of a sentence. High quality keeps them as they are. */
export function findTerms(paragraphs: string[]): string[] {
  const seen = new Map<string, { times: number; inside: number }>();
  for (const p of paragraphs) {
    for (const m of p.matchAll(/\p{Lu}[\p{L}'’-]*(?:\s+(?:(?:of|the)\s+){0,2}\p{Lu}[\p{L}'’-]*)*/gu)) {
      let words = m[0].replace(/['’]s$/u, "").split(/\s+/), at = m.index;
      while (words.length && SMALL.has(words[0].toLowerCase().replace("’", "'"))) {
        at += words[0].length + 1;
        words = words.slice(1);
      }
      const term = words.join(" ");
      if (term.length < 3 || term === term.toUpperCase()) continue;
      const e = seen.get(term) ?? { times: 0, inside: 0 };
      e.times++;
      if (/[\p{L},;:]\s*$/u.test(p.slice(0, at))) e.inside++;
      seen.set(term, e);
    }
  }
  return [...seen].filter(([, e]) => e.times >= 2 && e.inside).sort((a, b) => b[1].times - a[1].times).map(([t]) => t).slice(0, 60);
}

let highJob = 0;
/** High quality; what it can't do goes to the small translator when that's here, else stays as it is. */
async function highTexts(source: string, to: string, texts: string[], terms: string[], several: boolean, onLine?: (n: number, text: string) => void): Promise<string[]> {
  const job = ++highJob;
  const stop = onLine && (await listen<[number, number, string]>("translate-high-line", ({ payload: [j, n, text] }) => { if (j === job) onLine(n, text); }));
  try {
    const out = await api.translateHigh(job, to, texts, terms, several);
    const missing = out.flatMap((t, i) => (t === null ? [i] : []));
    if (missing.length) {
      const other = await translateTexts(source, to, missing.map((i) => texts[i])).catch(() => missing.map((i) => texts[i]));
      missing.forEach((i, n) => (out[i] = other[n]));
    }
    return out as string[];
  } finally {
    stop?.();
  }
}

/** The name a language's translations are kept under: the two translators don't share. */
export const keptAs = (to: string, high: boolean) => (high ? `${to}-hq` : to);

/** A finished translation as it's saved. */
export const keptBody = (paragraphs: string[], out: string[]) => JSON.stringify({ print: fingerprint(paragraphs), out });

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
 * batch, so scrolling on moves the work along. `several`: High quality writes several parts at once;
 * with `waited` the first goes alone, as it's there sooner that way. `rest` is awaited before each. `wanted` false stops it (what's done is kept).
 */
export async function translateRest(
  o: { chapterId: number; source: string; to: string; high: boolean; several?: () => boolean; waited?: boolean; rest?: () => Promise<void>; paragraphs: string[]; from: () => number; wanted: () => boolean; onDone?: (i: number, text: string) => void; onProgress?: (percent: number) => void },
): Promise<void> {
  const kind = keptAs(o.to, o.high);
  const terms = o.high ? findTerms(o.paragraphs.map(paragraphText)) : [];
  const job = jobFor(o.chapterId, kind, o.paragraphs);
  let worked = false;
  /** Under way, and those of them that are already written. */
  const taken = new Set<number>(), written = new Set<number>();
  const progress = () => o.onProgress?.(Math.min(99, Math.floor(((job.out.filter((t) => t !== undefined).length + written.size) / Math.max(1, job.out.length)) * 100)));
  const one = async (batch: number[], several: boolean) => {
    for (const i of batch) taken.add(i);
    const show = (n: number, text: string) => {
      if (!o.wanted()) return;
      o.onDone?.(batch[n], text);
      written.add(batch[n]);
      progress();
    };
    try {
      const done = await translateBatch(
        batch.map((i) => o.paragraphs[i]),
        (t, which) => (o.high ? highTexts(o.source, o.to, t, terms, several, (n, text) => show(which[n], text)) : translateTexts(o.source, o.to, t)),
      );
      worked = true;
      batch.forEach((i, n) => {
        job.out[i] = done[n];
        if (o.wanted()) o.onDone?.(i, done[n]);
      });
    } finally {
      for (const i of batch) (taken.delete(i), written.delete(i));
    }
  };
  const going = new Set<Promise<void>>();
  try {
    while (o.wanted()) {
      await o.rest?.();
      progress();
      const left = workOrder(o.paragraphs.length, o.from(), (i) => job.out[i] !== undefined || taken.has(i));
      const several = o.high && !!o.several?.();
      if (left.length && going.size < (several && (worked || !o.waited) ? SEVERAL : 1)) {
        const p: Promise<void> = one(o.high ? together(left, o.paragraphs) : left.slice(0, BATCH), several).finally(() => going.delete(p));
        going.add(p);
        continue;
      }
      if (!going.size) {
        if (worked) await api.translationPut(o.chapterId, kind, JSON.stringify({ print: job.print, out: job.out })).catch(() => {});
        return;
      }
      await Promise.race(going);
    }
    await Promise.all(going); // moved on: what's being written is still kept
  } finally {
    // After one failed: the others mustn't fail unheard.
    for (const p of going) p.catch(() => {});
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
  /** For a manga's pages: what reads them counts too, and High quality has sizes of its own. */
  manga = $state(false);
  private allHigh = $state<{ code: string; size: number; here: boolean }[]>([]);

  async refresh(from: string, manga = this.manga) {
    const pages = (high: boolean) => api.translatePages<{ languages: { code: string; size: number; here: boolean }[] }>({ do: "languages", from, high }).then((r) => r.languages);
    const all = manga ? await pages(false) : await api.translateLanguages(from);
    this.from = from;
    this.manga = manga;
    this.all = all;
    this.high = await api.translateHighStatus().catch(() => null);
    this.allHigh = manga && this.high?.offered ? await pages(true) : [];
  }

  /** Whether everything for a language is on the phone. */
  here(code: string, high: boolean) {
    if (!high) return !!this.get(code)?.here;
    return this.manga ? !!this.allHigh.find((l) => l.code === code)?.here : !!this.high?.here;
  }

  /** What a manga's pages need, in one go. */
  async downloadPages(to: string, high: boolean) {
    this.downloading = to;
    this.progress = 0;
    const look = setInterval(() => void api.translatePages<{ percent: number }>({ do: "progress" }).then((r) => (this.progress = r.percent / 100)).catch(() => {}), 500);
    try {
      await api.translatePages({ do: "download", from: this.from, to, high });
      await this.refresh(this.from);
    } finally {
      clearInterval(look);
      this.downloading = null;
    }
  }

  get(code: string) {
    return this.all?.find((l) => l.code === code);
  }

  /** Whether High quality can be picked for a language. */
  highFor(code: string) {
    return !!this.high?.offered && this.high.languages.includes(code);
  }

  /** A language's small translator, or with "high" the big one. */
  async download(to: string, also = "") {
    this.downloading = to;
    this.progress = 0;
    const stop = await listen<[number, number]>("translate-progress", (e) => (this.progress = e.payload[0] / Math.max(1, e.payload[1])));
    try {
      if (to === "high") await api.translateHighDownload();
      // The small one too (some 25 MB): it shows the chapter while the big one works.
      if (to === "high" && also) await api.translateDownload(this.from, also);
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
