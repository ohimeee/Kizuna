// Android: chapters picked in a title's chapter list are translated one after another, novels and manga,
// also while the app is in the background (the notification keeps it going). Downloaded first if they
// aren't yet. The queue is a setting, so it goes on after a restart.
import { listen } from "@tauri-apps/api/event";
import { api, errorText, type Chapter, type Novel } from "./api";
import { toast } from "./components/Toasts.svelte";
import { downloads } from "./downloads.svelte";
import { mangaApi } from "./manga";
import { isAndroid } from "./platform";
import { chapterText } from "./reader/chapterText";
import { baseLanguage } from "./reader/language";
import { splitNovelParagraphs, withChapterTitle } from "./reader/paragraphs";
import { keptAs, keptBody, languageName, translateRest, translationSoFar } from "./reader/translate.svelte";
import { settings, type QueuedTranslation } from "./settings.svelte";

/** What a translated manga chapter takes with its download, more or less, and what has to stay free. */
const MANGA_BYTES = 20e6;
const KEEP_FREE = 500e6;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Picked = { novel: Novel; chapters: Chapter[]; from: string };

class Translations {
  queue = $state<QueuedTranslation[]>([]);
  /** The chapter being worked on, and how far it is. */
  current = $state<number | null>(null);
  percent = $state(0);
  paused = $state(false);
  /** What each translated chapter was translated to (`keptAs`). */
  done = $state<Record<number, string[]>>({});
  failed = $state<Record<number, string>>({});
  private running = false;
  private started = false;

  async start() {
    if (this.started || !isAndroid) return;
    this.started = true;
    await this.refresh();
    await listen<number>("translate-chapter", (e) => this.show(e.payload));
    await listen("translate-paused", () => this.pause(true));
    this.queue = settings.values.translateQueue;
    await listen("translate-new", () => void this.takeNew());
    // A background update may have found some while the app slept.
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void this.takeNew(); });
    await this.takeNew();
    void this.run();
  }

  /** New chapters an update put aside ("Translate new chapters"). */
  private async takeNew() {
    const ids = (await api.settingsGet().catch(() => null))?.translatePending as number[] | undefined;
    if (!ids?.length) return;
    await settings.set("translatePending", []);
    const sources = await mangaApi.sourcesCached().catch(() => null);
    const byNovel = new Map<number, Chapter[]>();
    for (const id of ids) {
      const c = await api.chapterGet(id).catch(() => null);
      if (c && !c.read) byNovel.set(c.novelId, [...(byNovel.get(c.novelId) ?? []), c]);
    }
    for (const [id, chapters] of byNovel) {
      const view = await api.novelGet(id).catch(() => null);
      if (!view) continue;
      const from = baseLanguage(view.source?.lang ?? sources?.[view.novel.sourceId]?.lang);
      if (from !== settings.values.translateTo) this.add(view.novel, chapters, from);
    }
  }

  /** Whether `n` more manga chapters fit; null when that can't be told. */
  async fits(n: number): Promise<boolean | null> {
    const { free } = await api.phoneState().catch(() => ({ free: undefined }));
    return free === undefined ? null : free - KEEP_FREE > n * MANGA_BYTES;
  }

  /** A hot phone gets a rest (manga pages see to it themselves: ChapterTranslator.kt). */
  private looked = 0;
  private async rest(wanted: () => boolean) {
    if (Date.now() - this.looked < 15_000) return;
    while (wanted() && (await api.phoneState().catch(() => ({ hot: false }))).hot) await wait(5000);
    this.looked = Date.now();
  }

  async refresh() {
    this.done = await api.translatedChapters().catch(() => ({}));
  }

  /** What a chapter's row says about it. */
  state(id: number): string {
    if (this.current === id) return `Translating ${this.percent}%`;
    if (this.has(id)) return this.paused ? "Translation paused" : "Waiting to be translated";
    return this.failed[id] ? "Couldn't be translated" : this.done[id] ? `In ${[...new Set(this.done[id].map((k) => languageName(k.replace(/-hq$/, ""))))].join(", ")}` : "";
  }

  has(id: number) {
    return this.queue.some((q) => q.chapterId === id);
  }

  add(novel: Pick<Novel, "id" | "title" | "kind" | "sourceId">, chapters: Chapter[], from: string) {
    const { translateTo: to, translateQuality } = settings.values, high = translateQuality === "high";
    const fresh = chapters.filter((c) => !this.has(c.id) && !this.done[c.id]?.includes(keptAs(to, high)));
    for (const c of fresh) delete this.failed[c.id];
    this.save([...this.queue, ...fresh.map((c) => ({ chapterId: c.id, name: c.name, novelId: novel.id, title: novel.title, manga: novel.kind === "manga", local: novel.sourceId === "0", from, to, high }))]);
    this.paused = false;
    void this.run();
    return fresh.length;
  }

  /** Right after the chapter that's being worked on. */
  next(id: number) {
    const q = this.queue.find((x) => x.chapterId === id);
    if (!q) return;
    const rest = this.queue.filter((x) => x !== q);
    rest.splice(this.current === null ? 0 : 1, 0, q);
    this.save(rest);
  }

  /** The unread chapters of these titles that aren't translated yet, for the library's Translate. */
  async unreadOf(ids: number[]): Promise<Picked[]> {
    const sources = await mangaApi.sourcesCached().catch(() => null);
    const out: Picked[] = [];
    for (const id of ids) {
      const v = await api.novelGet(id);
      const chapters = v.chapters.filter((c) => !c.read && !c.locked && !this.has(c.id) && !this.done[c.id]);
      if (chapters.length) out.push({ novel: v.novel, chapters, from: baseLanguage(v.source?.lang ?? sources?.[v.novel.sourceId]?.lang) });
    }
    return out;
  }

  /** Queues them; their titles open translated from now on. Returns how many, or null when they don't fit. */
  async addAll(picked: Picked[]): Promise<number | null> {
    const manga = picked.filter((p) => p.novel.kind === "manga").reduce((n, p) => n + p.chapters.length, 0);
    if (manga && (await this.fits(manga)) === false) return null;
    const on = settings.values.translateNovels;
    await settings.set("translateNovels", [...on, ...picked.map((p) => p.novel.id).filter((id) => !on.includes(id))]);
    return picked.reduce((n, p) => n + this.add(p.novel, p.chapters, p.from), 0);
  }

  cancel(ids: number[]) {
    const stop = this.current !== null && ids.includes(this.current);
    this.save(this.queue.filter((q) => !ids.includes(q.chapterId)));
    if (stop) api.mangaTranslateStop(false).catch(() => {});
  }

  pause(on: boolean) {
    this.paused = on;
    if (on) {
      api.mangaTranslateStop(true).catch(() => {});
      if (this.queue.length) toast("Translating is paused. Go on in More → Translation queue.");
    } else void this.run();
  }

  private save(queue: QueuedTranslation[]) {
    this.queue = queue;
    void settings.set("translateQueue", queue);
  }

  private show(percent: number) {
    this.percent = percent;
    const q = this.queue[0];
    if (!q || this.paused) return;
    const left = this.queue.length - 1;
    const hide = settings.values.hideNotificationContent;
    api.translateNotice(`Translating to ${languageName(q.to)} (${percent}%)`, [hide ? "" : `${q.name} · ${q.title}`, left ? `${left} more` : ""].filter(Boolean).join(" · "), percent).catch(() => {});
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    let did = 0, missed = 0, last: QueuedTranslation | undefined;
    try {
      while (this.queue.length && !this.paused) {
        const q = (last = this.queue[0]);
        this.current = q.chapterId;
        this.show(0);
        const wanted = () => !this.paused && this.queue[0]?.chapterId === q.chapterId;
        try {
          if ((await this.fits(1)) === false) {
            this.pause(true);
            api.translateFinished("Translating is paused", "There's hardly any space left on your phone.").catch(() => {});
            break;
          }
          if (!q.local) await this.download(q, wanted);
          if (wanted() && (await (q.manga ? this.manga(q, wanted) : this.novel(q, wanted)))) {
            const kind = keptAs(q.to, q.high);
            await api.translatedMark(q.chapterId, kind);
            this.done[q.chapterId] = [...(this.done[q.chapterId] ?? []), kind];
            did++;
          }
        } catch (e) {
          if (wanted()) {
            this.failed[q.chapterId] = errorText(e);
            missed++;
          }
        }
        if (wanted()) this.save(this.queue.slice(1));
      }
    } finally {
      this.running = false;
      this.current = null;
      api.translateNotice("", "", 0).catch(() => {});
      if (!this.queue.length) api.mangaTranslateStop(true).catch(() => {});
    }
    if (did + missed && !this.queue.length) {
      const chapters = (n: number) => `${n} chapter${n === 1 ? "" : "s"}`;
      const title = missed ? `${chapters(did)} translated, ${missed} failed` : `${chapters(did)} translated`;
      api.translateFinished(title, settings.values.hideNotificationContent ? "" : (last?.title ?? "")).catch(() => {});
    }
  }

  /** The chapter on the phone: downloaded now if it isn't yet. */
  private async download(q: QueuedTranslation, wanted: () => boolean, again = true): Promise<void> {
    await api.downloadsEnqueue([q.chapterId]); // nothing happens if it's there
    for (;;) {
      const s = await api.downloadsState();
      if (![...s.active, ...s.queue].some((d) => d.chapterId === q.chapterId)) break;
      if (!wanted()) return;
      await wait(700);
    }
    if (downloads.status[q.chapterId] === "failed" && again) {
      // Often the site just didn't answer in time: once more, a little later.
      for (let s = 0; s < 20 && wanted(); s++) await wait(1000);
      if (wanted()) return this.download(q, wanted, false);
    }
    if (downloads.status[q.chapterId] === "failed") throw new Error(downloads.errors[q.chapterId] ?? "Couldn't download it");
  }

  private async manga(q: QueuedTranslation, wanted: () => boolean) {
    const stopped = await api.mangaTranslateChapter({
      chapterId: q.chapterId, title: q.title, from: q.from, to: q.to, high: q.high,
      several: settings.values.translateSeveral, dark: settings.values.mangaPanels === "dark",
    });
    return !stopped && wanted();
  }

  private async novel(q: QueuedTranslation, wanted: () => boolean) {
    const paragraphs = withChapterTitle(q.name, splitNovelParagraphs(await chapterText(q.chapterId)));
    const kind = keptAs(q.to, q.high);
    await translationSoFar(q.chapterId, kind, paragraphs);
    await translateRest({
      chapterId: q.chapterId, source: q.from, to: q.to, high: q.high, several: () => settings.values.translateSeveral, rest: () => this.rest(wanted),
      paragraphs, from: () => 0, wanted, onProgress: (p) => this.show(p),
    });
    const out = await translationSoFar(q.chapterId, kind, paragraphs);
    if (out.some((t) => t === undefined)) return false;
    await api.translationPut(q.chapterId, kind, keptBody(paragraphs, out as string[]), true);
    return true;
  }
}

export const translations = new Translations();
