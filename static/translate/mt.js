// Mozilla's translator (see README.md), used by worker.js (novels) and manga-worker.js (pages).
importScripts("/translate/bergamot-translator.js");

const MT_CONFIG = [
  "beam-size: 1", "normalize: 1.0", "word-penalty: 0", "max-length-break: 128", "mini-batch-words: 1024",
  "workspace: 128", "max-length-factor: 2.0", "skip-cost: true", "cpu-threads: 0", "quiet: true",
  "quiet-translation: true", "gemm-precision: int8shiftAlphaAll", "alignment: soft", "",
].join("\n");

class MozillaTranslator {
  #module;
  #models = [];
  #service;
  /** The app's High quality: texts go out through this port and come back. */
  #port;
  #asked = new Map();
  /** Which of the two does the next texts, when both are there. */
  high = false;

  #start() {
    this.#module ??= fetch("/translate/bergamot-translator.wasm")
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error("The translator is missing"))))
      .then((wasmBinary) => new Promise((resolve, reject) => {
        const module = loadBergamot({
          wasmBinary,
          INITIAL_MEMORY: 234291200, // what Firefox gives it
          print() {},
          printErr() {},
          onAbort: () => reject(new Error("Not enough memory to translate")),
          // Later: the module is only returned after this first runs.
          onRuntimeInitialized: () => setTimeout(() => resolve(module)),
        });
      }));
    return this.#module;
  }

  /** `steps`: one model, or two when the way goes through English, with ArrayBuffers in each; and
   *  `{ port }`: a MessagePort to a translator outside (the app's High quality). */
  async load(steps) {
    this.#port = steps.find((s) => s.port)?.port;
    this.high = !!this.#port;
    if (this.#port) this.#port.onmessage = ({ data }) => {
      const a = this.#asked.get(data.id);
      this.#asked.delete(data.id);
      if (data.error) a?.reject(new Error(data.error));
      else a?.resolve(data.texts);
    };
    steps = steps.filter((s) => !s.port);
    if (!steps.length) return;
    const m = await this.#start();
    const memory = (buffer, align) => {
      const a = new m.AlignedMemory(buffer.byteLength, align);
      a.getByteArrayView().set(new Uint8Array(buffer));
      return a;
    };
    for (const old of this.#models) old.delete();
    this.#models = [];
    for (const { from, to, model, lex, vocabs } of steps) {
      const list = new m.AlignedMemoryList();
      for (const v of vocabs) list.push_back(memory(v, 64));
      this.#models.push(new m.TranslationModel(from, to, MT_CONFIG, memory(model, 256), memory(lex, 64), list, null));
    }
    this.#service ??= new m.BlockingService({ cacheSize: 0 });
  }

  /** Whether the app's High quality is there. */
  get outside() { return !!this.#port; }

  /** `id`: the page the texts are of; several can be out at once. */
  async translate(texts, html, high = this.high, id = 0) {
    if (!texts.length) return [];
    if (this.#port && (high || !this.#models.length)) {
      return new Promise((resolve, reject) => {
        this.#asked.set(id, { resolve, reject });
        this.#port.postMessage({ id, texts });
      });
    }
    const m = await this.#start();
    const input = new m.VectorString(), options = new m.VectorResponseOptions();
    let out;
    try {
      for (const t of texts) {
        input.push_back(t);
        options.push_back({ qualityScores: false, alignment: html, html });
      }
      const [a, b] = this.#models;
      out = b ? this.#service.translateViaPivoting(a, b, input, options) : this.#service.translate(a, input, options);
      return texts.map((_, i) => out.get(i).getTranslatedText());
    } finally {
      input.delete();
      options.delete();
      out?.delete();
    }
  }
}
