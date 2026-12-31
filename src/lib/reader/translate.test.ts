import { beforeEach, describe, expect, it, vi } from "vitest";

const saved = new Map<string, string>();
const texts = vi.fn(async (_from: string, to: string, list: string[]) => list.map((t) => `${to}:${t}`));
const high = vi.fn(async (_job: number, _to: string, list: string[], ..._rest: unknown[]) => list);
vi.mock("$lib/api", () => ({
  api: {
    translateHigh: (...a: [number, string, string[]]) => high(...a),
    translationGet: async (id: number, to: string) => saved.get(`${id}-${to}`) ?? null,
    translationPut: async (id: number, to: string, body: string) => void saved.set(`${id}-${to}`, body),
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("./translateEngine", () => ({ translateTexts: (f: string, t: string, l: string[]) => texts(f, t, l) }));
const { baseLanguage, findTerms, fingerprint, together, translateBatch, translateRest, translationSoFar, workOrder } = await import("./translate.svelte");

beforeEach(() => {
  saved.clear();
  texts.mockClear();
});

describe("translate", () => {
  it("starts at the paragraph being read, then does the ones above", () => {
    expect(workOrder(5, 2, () => false)).toEqual([2, 3, 4, 0, 1]);
    expect(workOrder(5, 2, (i) => i === 3)).toEqual([2, 4, 0, 1]);
    expect(workOrder(0, 0, () => false)).toEqual([]);
  });

  it("sends safe HTML with its bold and italic, and leaves decoration alone", async () => {
    const run = vi.fn(async (l: string[]) => l.map((t) => t.toUpperCase()));
    expect(await translateBatch(["<em class='x'>One</em><br>Two &amp; <script>3", "***"], run)).toEqual(["<I>ONE</I><BR>TWO &AMP; 3", "***"]);
    expect(run).toHaveBeenCalledWith(["<i>One</i><br>Two &amp; 3"], [expect.any(Number)]);
  });

  it("refuses an answer with lines missing", async () => {
    await expect(translateBatch(["One", "Two"], async () => ["Uno"])).rejects.toThrow();
  });

  it("keeps four requests under way with several at once, the first alone when it's waited for", async () => {
    const paragraphs = Array.from({ length: 8 }, (_, i) => `P${i} ${"x".repeat(1300)}`);
    let now = 0, most = 0;
    const began: number[] = [];
    high.mockImplementation(async (_job: number, _to: string, t: string[]) => {
      began.push(++now);
      most = Math.max(most, now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return t.map((x) => `hq:${x.slice(0, 2)}`);
    });
    await translateRest({ chapterId: 7, source: "en", to: "es", high: true, several: () => true, waited: true, paragraphs, from: () => 0, wanted: () => true });
    expect(most).toBe(4);
    expect(began.slice(0, 2)).toEqual([1, 1]); // the second starts when the first is back
    expect(JSON.parse(saved.get("7-es-hq")!).out).toEqual(paragraphs.map((p) => `hq:${p.slice(0, 2)}`));
  });

  it("stops when the reader moves on, carries on later, and saves the finished chapter", async () => {
    const paragraphs = Array.from({ length: 20 }, (_, i) => `P${i}`);
    const o = { chapterId: 1, source: "en", to: "es", high: false, paragraphs, from: () => 0 };
    let calls = 0;
    await translateRest({ ...o, wanted: () => calls++ < 1 });
    expect(saved.size).toBe(0);
    const first = texts.mock.calls.flatMap((c) => c[2]).length;
    expect(first).toBeGreaterThan(0);
    const seen: number[] = [];
    await translateRest({ ...o, wanted: () => true, onDone: (i) => seen.push(i) });
    expect(seen.length).toBe(20 - first); // nothing is translated twice
    expect(JSON.parse(saved.get("1-es")!).out[19]).toBe("es:P19");
  });

  it("uses a saved translation only for the same text", async () => {
    saved.set("7-es", JSON.stringify({ print: fingerprint(["a"]), out: ["es:a"] }));
    expect(await translationSoFar(7, "es", ["a"])).toEqual(["es:a"]);
    expect(await translationSoFar(7, "es", ["b"])).toEqual([undefined]);
  });

  it("finds a chapter's names and terms, not the words that only start sentences", () => {
    const text = ["Han Sen looked up. The Heavenly Devourer System was silent.", "“Han Sen, run!” But Han Sen’s legs wouldn’t move.", "Then he saw it: the Heavenly Devourer System had woken up. Nobody spoke.", "Nobody moved. Run, he thought."];
    expect(findTerms(text)).toEqual(["Han Sen", "Heavenly Devourer System"]);
  });

  it("sends neighbours together, up to a length", () => {
    const p = ["a".repeat(700), "b".repeat(400), "c".repeat(400), "d"];
    expect(together([0, 1, 2, 3], p)).toEqual([0, 1]);
    expect(together([1, 3], p)).toEqual([1]);
    expect(together([0], ["x".repeat(5000)])).toEqual([0]);
  });

  it("reads a source's language", () => {
    expect(baseLanguage("pt-BR")).toBe("pt");
    expect(baseLanguage("fil-PH")).toBe("tl");
    expect(baseLanguage("zh-TW")).toBe("zh-Hant");
    expect(baseLanguage("all")).toBe("en");
    expect(baseLanguage(null)).toBe("en");
  });
});
