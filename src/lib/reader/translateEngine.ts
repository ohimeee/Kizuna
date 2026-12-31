// The page's side of static/translate/worker.js. The translator takes a few hundred MB while it
// runs, so it starts with the first text and is let go when the reader closes.
import { api } from "$lib/api";

type Reply = { id: number; ok?: true; texts?: string[]; error?: string };

let worker: Worker | null = null;
let loaded: { pair: string; ready: Promise<unknown> } | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();

function ask(message: object, transfer: Transferable[] = []): Promise<Reply> {
  if (!worker) {
    worker = new Worker("/translate/worker.js");
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) w?.reject(new Error(data.error));
      else w?.resolve(data);
    };
    worker.onerror = (e) => stopTranslator(e.message || "The translator stopped");
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, ...message }, transfer);
  });
}

async function load(from: string, to: string) {
  const file = (kind: string) => api.translateFile(from, to, kind);
  const [model, lex, ...some] = await Promise.all(["model", "lex", "vocab", "srcvocab", "trgvocab"].map(file));
  const vocabs = some.filter((v) => v.byteLength);
  await ask({ load: [{ from, to, model, lex, vocabs }] }, [model, lex, ...vocabs]);
}

/** Translates pieces of HTML (bold, italic, line breaks), in order. */
export async function translateTexts(from: string, to: string, texts: string[]): Promise<string[]> {
  const pair = `${from}-${to}`;
  if (loaded?.pair !== pair) {
    const mine = { pair, ready: load(from, to) };
    loaded = mine;
    mine.ready.catch(() => { if (loaded === mine) loaded = null; }); // the next try loads it again
  }
  await loaded.ready;
  return (await ask({ texts })).texts ?? [];
}

/** Frees the translator's memory. Work still waiting fails. */
export function stopTranslator(why = "The translator was closed") {
  worker?.terminate();
  worker = null;
  loaded = null;
  for (const w of waiting.values()) w.reject(new Error(why));
  waiting.clear();
}
