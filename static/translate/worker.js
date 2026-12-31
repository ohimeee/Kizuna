// Runs Mozilla's translator (see README.md) off the page's thread. One language pair at a time.
// In:  { id, load: { from, to, model, lex, vocabs } }   (ArrayBuffers)
//      { id, texts: [html, ...] }
// Out: { id, ok } | { id, texts } | { id, error }
importScripts("bergamot-translator.js");

const CONFIG = [
  "beam-size: 1", "normalize: 1.0", "word-penalty: 0", "max-length-break: 128", "mini-batch-words: 1024",
  "workspace: 128", "max-length-factor: 2.0", "skip-cost: true", "cpu-threads: 0", "quiet: true",
  "quiet-translation: true", "gemm-precision: int8shiftAlphaAll", "alignment: soft", "",
].join("\n");

let engine;
function start() {
  engine ??= fetch("bergamot-translator.wasm")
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
  return engine;
}

let model, service;

async function load({ from, to, model: weights, lex, vocabs }) {
  const m = await start();
  const memory = (buffer, align) => {
    const a = new m.AlignedMemory(buffer.byteLength, align);
    a.getByteArrayView().set(new Uint8Array(buffer));
    return a;
  };
  model?.delete();
  model = undefined;
  const list = new m.AlignedMemoryList();
  for (const v of vocabs) list.push_back(memory(v, 64));
  model = new m.TranslationModel(from, to, CONFIG, memory(weights, 256), memory(lex, 64), list, null);
  service ??= new m.BlockingService({ cacheSize: 0 });
}

async function translate(texts) {
  const m = await start();
  const input = new m.VectorString(), options = new m.VectorResponseOptions();
  let out;
  try {
    for (const t of texts) {
      input.push_back(t);
      options.push_back({ qualityScores: false, alignment: true, html: true });
    }
    out = service.translate(model, input, options);
    return texts.map((_, i) => out.get(i).getTranslatedText());
  } finally {
    input.delete();
    options.delete();
    out?.delete();
  }
}

// One at a time, in order.
let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.load) {
        await load(data.load);
        postMessage({ id: data.id, ok: true });
      } else postMessage({ id: data.id, texts: await translate(data.texts) });
    } catch (e) {
      postMessage({ id: data.id, error: String(e?.message ?? e) });
    }
  });
};
