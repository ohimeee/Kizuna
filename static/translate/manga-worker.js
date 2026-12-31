// Translates a comic page: finds the speech bubbles, reads their lines, translates them and letters
// the page again. Models: ogkalu's comic bubble detector and PaddleOCR (both Apache 2.0), downloaded
// by the app (src-tauri/src/translate.rs); translation by mt.js.
// In:  { id, load: { detect, lines, read, letters, from, to, steps } }
//      { id, page: ArrayBuffer }
// Out: { id, ok } | { id, page: ArrayBuffer | null, bubbles, ms } (null: nothing to translate) | { id, error }
importScripts("/translate/ort/ort.wasm.min.js", "/translate/mt.js");
ort.env.wasm.numThreads = 1; // more would need cross-origin isolation, which a WebView can't have
ort.env.wasm.wasmPaths = "/translate/ort/";
ort.env.logLevel = "fatal";

const DETECT = 640;
const BUBBLE = 0, TEXT_IN_BUBBLE = 1; // 2 = text on the art: sound effects, signs
const MIN_SCORE = 0.45;
/** Taller pages (webtoon strips) are looked at in windows of this height to width. */
const WINDOW = 1.45;
const OVERLAP = 0.35;

const mt = new MozillaTranslator();
let detect, lines, read, letters, from, to, font;

async function load(o) {
  const session = (model) => ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"], graphOptimizationLevel: "all", logSeverityLevel: 3 });
  if (o.detect) detect = await session(o.detect);
  if (o.lines) lines = await session(o.lines);
  if (o.read) {
    read = await session(o.read);
    letters = o.letters;
  }
  ({ from, to } = o);
  if (o.steps) await mt.load(o.steps);
  font ??= new FontFace("Lettering", "url(/fonts/ComicNeue-Bold.ttf)").load().then((f) => self.fonts.add(f)).catch(() => {});
  await font;
}

const canvas = (w, h) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));

/** Part of the page, scaled to w x h, as RGBA. */
function pixels(page, x, y, sw, sh, w, h, turn = false) {
  const c = canvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  if (turn) {
    // A column of text, laid on its side (anticlockwise), as the reader was taught.
    g.translate(0, h);
    g.rotate(-Math.PI / 2);
    g.drawImage(page, x, y, sw, sh, 0, 0, h, w);
  } else g.drawImage(page, x, y, sw, sh, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/** RGBA to a [1,3,h,w] tensor; `bgr` = the channel order PaddleOCR was taught with. */
function tensor(rgba, w, h, mean, std, bgr) {
  const n = w * h, out = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) {
    const k = bgr ? 2 - c : c, m = mean[c], s = std[c];
    for (let i = 0; i < n; i++) out[c * n + i] = (rgba[i * 4 + k] / 255 - m) / s;
  }
  return new ort.Tensor("float32", out, [1, 3, h, w]);
}

const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const overlap = (a, b) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);

async function findBubbles(page) {
  const W = page.width, H = page.height, found = [];
  const tall = H > W * 1.8, height = tall ? Math.min(H, W * WINDOW) : H, step = tall ? W * (WINDOW - OVERLAP) : H;
  for (let y = 0; ; y += step) {
    const top = Math.max(0, Math.min(y, H - height));
    const images = tensor(pixels(page, 0, top, W, height, DETECT, DETECT), DETECT, DETECT, [0, 0, 0], [1, 1, 1], false);
    const size = new ort.Tensor("int64", BigInt64Array.from([BigInt(W), BigInt(Math.round(height))]), [1, 2]);
    const r = await detect.run({ images, orig_target_sizes: size });
    for (let i = 0; i < r.scores.data.length; i++) {
      if (r.scores.data[i] < MIN_SCORE) continue;
      const [a, b, c, d] = r.boxes.data.slice(i * 4, i * 4 + 4);
      // Cut by the window's edge: the next window has all of it.
      if (tall && ((b < 4 && top > 0) || (d > height - 4 && top + height < H - 1))) continue;
      found.push({ kind: Number(r.labels.data[i]), score: r.scores.data[i], box: [Math.max(0, a), top + Math.max(0, b), Math.min(W, c), top + Math.min(height, d)] });
    }
    if (top + height >= H - 1) break;
  }
  // The same thing found twice (two windows, or two guesses): the surer one stays.
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of found) {
    const text = f.kind !== BUBBLE;
    if (!kept.some((k) => (k.kind !== BUBBLE) === text && overlap(k.box, f.box) > 0.6 * Math.min(area(k.box), area(f.box)))) kept.push(f);
  }
  return kept;
}

/** The lines of text in a region, as boxes on the page. */
async function findLines(page, box) {
  const pad = 10, x = Math.max(0, box[0] - pad), y = Math.max(0, box[1] - pad);
  const w = Math.min(page.width, box[2] + pad) - x, h = Math.min(page.height, box[3] + pad) - y;
  const scale = Math.min(1.5, 640 / Math.max(w, h));
  const tw = Math.max(32, Math.round((w * scale) / 32) * 32), th = Math.max(32, Math.round((h * scale) / 32) * 32);
  const input = tensor(pixels(page, x, y, w, h, tw, th), tw, th, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225], true);
  const map = Object.values(await lines.run({ [lines.inputNames[0]]: input }))[0].data;
  // Connected areas of the map; each is a shrunken line.
  const seen = new Uint8Array(tw * th), out = [], stack = [];
  for (let s = 0; s < map.length; s++) {
    if (seen[s] || map[s] < 0.3) continue;
    let x0 = tw, y0 = th, x1 = 0, y1 = 0, n = 0, sum = 0;
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop(), px = p % tw, py = (p / tw) | 0;
      n++;
      sum += map[p];
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (const q of [px > 0 ? p - 1 : -1, px < tw - 1 ? p + 1 : -1, p - tw, p + tw]) {
        if (q >= 0 && q < map.length && !seen[q] && map[q] >= 0.3) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (n < 12 || sum / n < 0.5 || Math.min(bw, bh) < 3) continue;
    const grow = ((bw * bh) / (2 * (bw + bh))) * 1.7;
    const sx = w / tw, sy = h / th;
    out.push([
      Math.max(0, x + (x0 - grow) * sx), Math.max(0, y + (y0 - grow) * sy),
      Math.min(page.width, x + (x1 + 1 + grow) * sx), Math.min(page.height, y + (y1 + 1 + grow) * sy),
    ]);
  }
  return out;
}

async function readLine(page, [x0, y0, x1, y1]) {
  const w = x1 - x0, h = y1 - y0, turn = h > w * 1.5;
  const long = turn ? h : w, short = turn ? w : h;
  const tw = Math.max(16, Math.min(1600, Math.round((48 * long) / short)));
  const input = tensor(pixels(page, x0, y0, w, h, tw, 48, turn), tw, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], true);
  const r = Object.values(await read.run({ [read.inputNames[0]]: input }))[0];
  const [, steps, classes] = r.dims;
  let text = "", last = 0, sum = 0, n = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, p = -1;
    for (let c = 0, o = t * classes; c < classes; c++) if (r.data[o + c] > p) { p = r.data[o + c]; best = c; }
    if (best && best !== last) {
      text += best > letters.length ? " " : letters[best - 1];
      sum += p;
      n++;
    }
    last = best;
  }
  return { text: text.trim(), sure: n ? sum / n : 0 };
}

const JOINED = /^(ja|zh|th)/; // written without spaces

/** Lettered in capitals, as most English comics: in normal case it translates far better. */
function fromCapitals(text) {
  const l = text.match(/\p{L}/gu) ?? [], up = l.filter((c) => c !== c.toLowerCase()).length;
  if (l.length < 2 || up < l.length * 0.7) return { text, capitals: false };
  const t = text.toLowerCase()
    .replace(/(^|[.!?…]["'”’)]*\s+)(["'“‘(]*)(\p{L})/gu, (_, a, q, c) => a + q + c.toUpperCase());
  return { text: from === "en" ? t.replace(/\bi\b(?=$|[\s'’.,!?…-])/g, "I") : t, capitals: true };
}

function join(parts) {
  if (JOINED.test(from)) return parts.join("");
  let out = "";
  for (const p of parts) {
    // "some-" / "thing": one word cut at the end of a line ("well-" / "known" would lose its hyphen: rarer).
    if (/\p{L}-$/u.test(out) && /^\p{L}/u.test(p)) out = out.slice(0, -1) + p;
    else out += (out ? " " : "") + p;
  }
  return out;
}

/** Top to bottom, and left to right within a row: one row can be found in pieces. */
function inRows(boxes) {
  boxes.sort((a, b) => a[1] + a[3] - b[1] - b[3]);
  const rows = [];
  for (const b of boxes) {
    const row = rows.at(-1), mid = (b[1] + b[3]) / 2;
    if (row && mid > row[0][1] && mid < row[0][3] && Math.abs(mid - (row[0][1] + row[0][3]) / 2) < (row[0][3] - row[0][1]) * 0.35) row.push(b);
    else rows.push([b]);
  }
  boxes.splice(0, boxes.length, ...rows.flatMap((x) => x.sort((a, b) => a[0] - b[0])));
}

/** A translator that got stuck: "y-y-y-y-y-y", "ha ha ha ha ha ha ha" where the page has no such thing. */
function stuck(said, out) {
  const again = /(.{1,12}?)\1{6,}/su;
  return (again.test(out) && !again.test(said)) || out.length > 60 + said.length * 6;
}

/** Paints over the letters in a line's box and leaves what only reaches into it: the bubble's outline. */
function erase(g, box, colour) {
  const x0 = Math.max(0, Math.floor(box[0])), y0 = Math.max(0, Math.floor(box[1]));
  const w = Math.min(g.canvas.width, Math.ceil(box[2])) - x0, h = Math.min(g.canvas.height, Math.ceil(box[3])) - y0;
  if (w < 1 || h < 1) return;
  const image = g.getImageData(x0, y0, w, h), d = image.data, ink = new Uint8Array(w * h), paint = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = Math.abs(d[i * 4] - colour[0]) + Math.abs(d[i * 4 + 1] - colour[1]) + Math.abs(d[i * 4 + 2] - colour[2]) > 36 ? 1 : 0;
  const short = Math.min(w, h);
  for (let s = 0; s < ink.length; s++) {
    if (ink[s] !== 1) continue;
    const part = [s];
    let sx = 0, sy = 0, edge = false, ax = w, bx = 0, ay = h, by = 0;
    ink[s] = 2;
    for (let k = 0; k < part.length; k++) {
      const p = part[k], x = p % w, y = (p / w) | 0;
      sx += x;
      sy += y;
      ax = Math.min(ax, x); bx = Math.max(bx, x); ay = Math.min(ay, y); by = Math.max(by, y);
      if (!x || !y || x === w - 1 || y === h - 1) edge = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || ink[ny * w + nx] !== 1) continue;
        ink[ny * w + nx] = 2;
        part.push(ny * w + nx);
      }
    }
    // Letters sit in the middle of their line; an outline comes in from the side or a corner.
    const cx = sx / part.length / w, cy = sy / part.length / h;
    const middle = w >= h ? cy > 0.25 && cy < 0.75 : cx > 0.25 && cx < 0.75;
    if (edge && (!middle || Math.max(bx - ax, by - ay) > short * 2.2 || (w >= h ? by - ay >= h - 2 && (cx < 0.04 || cx > 0.96) : bx - ax >= w - 2 && (cy < 0.04 || cy > 0.96)))) continue;
    for (const p of part) paint[p] = 1;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let near = 0;
    for (let a = -2; a <= 2 && !near; a++) for (let b = -2; b <= 2; b++) {
      const nx = x + b, ny = y + a;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && paint[ny * w + nx]) { near = 1; break; }
    }
    if (near) { const i = (y * w + x) * 4; d[i] = colour[0]; d[i + 1] = colour[1]; d[i + 2] = colour[2]; }
  }
  g.putImageData(image, x0, y0);
}

/** The colour behind the text, and how even it is (0..1 of the pixels close to it). */
function behind(page, b) {
  const w = Math.min(96, Math.round(b[2] - b[0])), h = Math.min(96, Math.round(b[3] - b[1]));
  if (w < 2 || h < 2) return { colour: [255, 255, 255], even: 0 };
  const d = pixels(page, b[0], b[1], b[2] - b[0], b[3] - b[1], w, h), count = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4), e = count.get(k) ?? [0, 0, 0, 0];
    e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2];
    count.set(k, e);
  }
  const [n, r, g, bl] = [...count.values()].sort((a, c) => c[0] - a[0])[0], colour = [r / n, g / n, bl / n].map(Math.round);
  let near = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - colour[0]) + Math.abs(d[i + 1] - colour[1]) + Math.abs(d[i + 2] - colour[2]) < 60) near++;
  return { colour, even: near / (d.length / 4) };
}

function wrap(g, text, width) {
  const words = JOINED.test(to) ? [...new Intl.Segmenter(to, { granularity: "word" }).segment(text)].map((s) => s.segment) : text.split(/\s+/).map((w, i) => (i ? " " : "") + w);
  const out = [];
  let line = "";
  for (const w of words) {
    if (line && g.measureText(line + w).width > width) {
      out.push(line.trim());
      line = w.trimStart();
    } else line += w;
  }
  if (line.trim()) out.push(line.trim());
  return out;
}

function letter(g, t) {
  const [x0, y0, x1, y1] = t.text, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let w = x1 - x0, h = y1 - y0;
  if (t.bubble) {
    // As wide as the round bubble allows around the text's middle.
    const [a, b, c, d] = t.bubble;
    w = Math.max(w, 2 * Math.min(cx - a, c - cx) * 0.8);
    h = Math.max(h, 2 * Math.min(cy - b, d - cy) * 0.76);
  }
  const lum = 0.3 * t.colour[0] + 0.59 * t.colour[1] + 0.11 * t.colour[2];
  g.fillStyle = lum > 120 ? "#000" : "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  let size = Math.max(10, t.size * 1.05), rows, gap;
  for (; ; size *= 0.94) {
    g.font = `700 ${size}px Lettering, "Comic Neue", "Noto Sans", sans-serif`;
    gap = size * 1.12;
    rows = wrap(g, t.out, w);
    if ((rows.length * gap <= h && rows.every((r) => g.measureText(r).width <= w)) || size < 7) break;
  }
  rows.forEach((r, i) => g.fillText(r, cx, cy + (i - (rows.length - 1) / 2) * gap));
}

async function translatePage(bytes) {
  const started = performance.now(), ms = {};
  const lap = (k) => { ms[k] = Math.round(performance.now() - started - Object.values(ms).reduce((a, b) => a + b, 0)); };
  const page = await createImageBitmap(new Blob([bytes]));
  const found = await findBubbles(page);
  lap("find");
  const texts = [];
  for (const f of found) {
    if (f.kind === BUBBLE) continue;
    const back = behind(page, f.box);
    // Text on the art stays as it is: covering it would leave a patch.
    if (f.kind !== TEXT_IN_BUBBLE && back.even < 0.55) continue;
    const boxes = await findLines(page, f.box);
    if (!boxes.length) continue;
    const upright = boxes.filter((b) => b[3] - b[1] > (b[2] - b[0]) * 1.5).length > boxes.length / 2;
    // Columns go right to left; rows top to bottom.
    if (upright) boxes.sort((a, b) => b[0] - a[0]);
    else inRows(boxes);
    const got = [];
    for (const b of boxes) {
      const r = await readLine(page, b);
      if (r.text && r.sure > 0.6) got.push({ ...r, box: b });
    }
    // Dots come out as any mix of "." and "…".
    const said = join(got.map((r) => r.text)).replace(/[.…]*…[.…]*|\.{2,}/g, "...").replace(/^\.\.\.\s*(?=\p{L})/u, "...");
    if (!/\p{L}/u.test(said)) continue;
    const { text, capitals } = fromCapitals(said);
    const inside = found.find((b) => b.kind === BUBBLE && overlap(b.box, f.box) > 0.7 * area(f.box));
    const all = got.map((r) => r.box);
    texts.push({
      said: text, capitals, colour: back.colour, bubble: inside?.box, lines: all,
      size: (all.reduce((s, b) => s + Math.min(b[2] - b[0], b[3] - b[1]), 0) / all.length) * 0.74,
      text: [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1])), Math.max(...all.map((b) => b[2])), Math.max(...all.map((b) => b[3]))],
    });
  }
  lap("read");
  if (!texts.length) return { page: null, bubbles: [], ms };
  const out = await mt.translate(texts.map((t) => t.said), false);
  lap("translate");
  const c = canvas(page.width, page.height), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(page, 0, 0);
  texts.forEach((t, i) => {
    const o = out[i].replace(/(\.\s*){3,}/g, "...").replace(/^\.\.\.\s+/, "...").replace(/\s+\.\.\./g, "...").replace(/(¡¿|¿¡){2,}/g, "¡¿").trim();
    t.out = t.capitals ? o.toLocaleUpperCase(to) : o;
  });
  const good = texts.filter((t) => t.out && !stuck(t.said, t.out));
  if (!good.length) return { page: null, bubbles: [], ms };
  for (const t of good) for (const b of t.lines) erase(g, b, t.colour);
  for (const t of good) letter(g, t);
  const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.92 });
  page.close();
  lap("draw");
  return { page: await blob.arrayBuffer(), bubbles: good.map((t) => ({ said: t.said, out: t.out })), ms };
}

let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.load) {
        await load(data.load);
        postMessage({ id: data.id, ok: true });
      } else {
        const r = await translatePage(data.page);
        postMessage({ id: data.id, ...r }, r.page ? [r.page] : []);
      }
    } catch (e) {
      postMessage({ id: data.id, error: String(e?.message ?? e) });
    }
  });
};
