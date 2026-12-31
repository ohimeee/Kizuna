// Runs Mozilla's translator off the page's thread, for the novel reader.
// In:  { id, load: [{ from, to, model, lex, vocabs }, ...] }   (ArrayBuffers; two = through English)
//      { id, texts: [html, ...] }
// Out: { id, ok } | { id, texts } | { id, error }
importScripts("/translate/mt.js");

const mt = new MozillaTranslator();
// One at a time, in order.
let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.load) {
        await mt.load(data.load);
        postMessage({ id: data.id, ok: true });
      } else postMessage({ id: data.id, texts: await mt.translate(data.texts, true) });
    } catch (e) {
      postMessage({ id: data.id, error: String(e?.message ?? e) });
    }
  });
};
