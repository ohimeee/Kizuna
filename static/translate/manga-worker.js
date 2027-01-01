// Translates a comic page: finds the speech bubbles, reads their lines, translates them and letters
// the page again. Models: ogkalu's comic bubble detector and PaddleOCR (both Apache 2.0), downloaded
// by the app (src-tauri/src/translate.rs); translation by mt.js.
// In:  { id, load: { detect, lines, read, letters, from, to, steps, title? } } (title: the series, so that its logo is left alone)
//      { id, page: ArrayBuffer, high?, key? }   (high: which translator, when both were loaded; null: only
//      reads the page; key: names the page, so that it's read once for both). Several can be under way at a time.
//      { id, progress } while a page is being worked on
// Out: { id, ok } | { id, page: ArrayBuffer | null, bubbles, ms } (null: nothing to translate) | { id, error }
importScripts("/translate/ort/ort.wasm.min.js", "/translate/mt.js", "/translate/lettering.js");
ort.env.wasm.numThreads = 1; // more would need cross-origin isolation, which a WebView can't have
ort.env.wasm.wasmPaths = "/translate/ort/";
ort.env.logLevel = "fatal";

const DETECT = 640;
const BUBBLE = 0, TEXT_IN_BUBBLE = 1; // 2 = text on the art: sound effects, signs
const MIN_SCORE = 0.35;
/** Webtoon strips are cut into pieces at most this many times as high as wide; the detector sees two side by side. */
const PIECE = 2;
const OVERLAP = 0.6;

const mt = new MozillaTranslator();
let detect, lines, read, letters, from, to, title = "", known;

async function load(o) {
  const session = (model) => ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"], graphOptimizationLevel: "all", logSeverityLevel: 3, enableCpuMemArena: false, enableMemPattern: false });
  if (o.lines) lines = await session(o.lines);
  if (o.read) {
    read = await session(o.read);
    letters = o.letters;
  }
  ({ from, to } = o);
  title = o.title ?? "";
  if (o.steps) {
    known = JOINED.test(from) || from === "ko" ? null : pieces(o.steps[0]?.vocabs?.[0]);
    await mt.load(o.steps);
  }
}

/** Only for a page the app couldn't look at itself (BubbleFinder.kt, several times as fast). */
async function finder() {
  const model = await fetch("/model/pages/detect");
  if (!model.ok) throw new Error("Missing: detect");
  return ort.InferenceSession.create(new Uint8Array(await model.arrayBuffer()), { executionProviders: ["wasm"], graphOptimizationLevel: "all", logSeverityLevel: 3, enableCpuMemArena: false, enableMemPattern: false });
}

const canvas = (w, h) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));

let desk;
/** An empty corner of one canvas kept for all the small pictures: a new one for each line fills the memory. */
function scratch(w, h) {
  if (!desk || desk.canvas.width < w || desk.canvas.height < h) {
    desk = canvas(Math.max(w, desk?.canvas.width ?? 640), Math.max(h, desk?.canvas.height ?? 640)).getContext("2d", { willReadFrequently: true });
    desk.imageSmoothingQuality = "high";
  }
  desk.setTransform(1, 0, 0, 1, 0, 0);
  desk.clearRect(0, 0, w, h);
  return desk;
}

/** Part of the page, scaled to w x h, as RGBA. */
function pixels(page, x, y, sw, sh, w, h, turn = false) {
  const g = scratch(w, h);
  if (turn) {
    // A column of text, laid on its side (anticlockwise), as the reader was taught.
    g.translate(0, h);
    g.rotate(-Math.PI / 2);
    g.drawImage(page, x, y, sw, sh, 0, 0, h, w);
    g.setTransform(1, 0, 0, 1, 0, 0);
  } else g.drawImage(page, x, y, sw, sh, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/** A slanted line set level. */
function level(page, t, w, h) {
  const g = scratch(w, h);
  g.scale(w / t.w, h / t.h);
  g.translate(t.w / 2, t.h / 2);
  g.rotate(-t.a);
  g.drawImage(page, -t.x, -t.y);
  g.setTransform(1, 0, 0, 1, 0, 0);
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

/** Where to cut a strip: at rows of one colour (between panels) where there are any, or else with an overlap. */
function cut(page) {
  const W = page.width, H = page.height;
  if (H <= W * 1.8) return [[0, H]];
  const w = 48, k = 8, h = Math.ceil(H / k), d = pixels(page, 0, 0, W, H, w, h), plain = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    let far = 0;
    for (let x = 1, o = y * w * 4; x < w; x++) for (let c = 0; c < 3; c++) far = Math.max(far, Math.abs(d[o + x * 4 + c] - d[o + c]));
    plain[y] = far < 14 ? 1 : 0;
  }
  const out = [], most = Math.floor((W * PIECE) / k);
  for (let y = 0; y < h; ) {
    while (y < h && plain[y]) y++;
    if (y >= h) break;
    const top = Math.max(0, y - 2);
    let end = Math.min(h, top + most), next = end;
    if (end < h) {
      let c = end;
      while (c > top + most * 0.4 && !plain[c]) c--;
      if (plain[c]) end = next = c;
      else next = end - Math.floor((W * OVERLAP) / k);
    }
    out.push([top * k, Math.min(H, end * k)]);
    y = next;
  }
  return out;
}

async function findBubbles(page) {
  detect ??= await finder();
  const W = page.width, H = page.height, found = [], cuts = cut(page), side = cuts.length > 1 ? 2 : 1;
  for (let n = 0; n < cuts.length; n += side) {
    const pair = cuts.slice(n, n + side), w = DETECT / pair.length, g = scratch(DETECT, DETECT);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, DETECT, DETECT);
    // Pieces keep their shape; a whole page is stretched to the square, as the detector was taught.
    const tall = pair.map(([a, b]) => (side === 1 ? DETECT : Math.min(DETECT, ((b - a) * w) / W)));
    pair.forEach(([a, b], i) => g.drawImage(page, 0, a, W, b - a, i * w, 0, w, tall[i]));
    const images = tensor(g.getImageData(0, 0, DETECT, DETECT).data, DETECT, DETECT, [0, 0, 0], [1, 1, 1], false);
    const r = await detect.run({ images, orig_target_sizes: new ort.Tensor("int64", BigInt64Array.from([BigInt(DETECT), BigInt(DETECT)]), [1, 2]) });
    for (let i = 0; i < r.scores.data.length; i++) {
      if (r.scores.data[i] < MIN_SCORE) continue;
      const [x0, y0, x1, y1] = r.boxes.data.slice(i * 4, i * 4 + 4), at = Math.min(pair.length - 1, Math.floor((x0 + x1) / 2 / w));
      const [top, end] = pair[at], sx = W / w, sy = (end - top) / tall[at], b = top + y0 * sy, d = top + y1 * sy;
      // Cut by the piece's edge: the next piece has all of it.
      if ((b < top + 4 && top > 0 && cuts.some((q) => q[0] < top && q[1] > top + 9)) || (d > end - 4 && end < H && cuts.some((q) => q[0] < end - 9 && q[1] > end))) continue;
      found.push({ kind: Number(r.labels.data[i]), score: r.scores.data[i], box: [Math.max(0, (x0 - at * w) * sx), Math.max(0, b), Math.min(W, (x1 - at * w) * sx), Math.min(H, d)] });
    }
  }
  // The same thing found twice (two pieces, or two guesses): the surer one stays.
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of found) {
    const text = f.kind !== BUBBLE;
    if (!kept.some((k) => (k.kind !== BUBBLE) === text && overlap(k.box, f.box) > 0.6 * Math.min(area(k.box), area(f.box)))) kept.push(f);
  }
  return kept;
}

/** The lines of text in a region, as boxes on the page. */
async function findLines(page, box, zoom = 1) {
  const pad = 10 + page.width * 0.004, x = Math.max(0, box[0] - pad), y = Math.max(0, box[1] - pad);
  const w = Math.min(page.width, box[2] + pad) - x, h = Math.min(page.height, box[3] + pad) - y;
  // Large letters are found as well in a smaller picture, in much less time; small bubbles have small letters.
  const scale = Math.min(1.5 * zoom, 640 / Math.max(w, h), zoom * Math.max(1200 / page.width, 240 / Math.min(w, h)));
  const tw = Math.max(32, Math.round((w * scale) / 32) * 32), th = Math.max(32, Math.round((h * scale) / 32) * 32);
  const input = tensor(pixels(page, x, y, w, h, tw, th), tw, th, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225], true);
  const map = Object.values(await lines.run({ [lines.inputNames[0]]: input }))[0].data;
  // Connected areas of the map; each is a shrunken line.
  const least = zoom > 1 ? 0.6 : 0.3, seen = new Uint8Array(tw * th), out = [], stack = [];
  for (let s = 0; s < map.length; s++) {
    if (seen[s] || map[s] < least) continue;
    let x0 = tw, y0 = th, x1 = 0, y1 = 0, n = 0, sum = 0, mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop(), px = p % tw, py = (p / tw) | 0;
      n++;
      sum += map[p];
      mx += px; my += py; xx += px * px; yy += py * py; xy += px * py;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      for (const q of [px > 0 ? p - 1 : -1, px < tw - 1 ? p + 1 : -1, p - tw, p + tw]) {
        if (q >= 0 && q < map.length && !seen[q] && map[q] >= least) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (n < 12 || sum / n < 0.5 || Math.min(bw, bh) < 3) continue;
    const sx = w / tw, sy = h / th;
    mx /= n; my /= n;
    const vx = xx / n - mx * mx, vy = yy / n - my * my, vxy = xy / n - mx * my;
    // A line on the slant: its own length, height and angle, from how its pixels lie.
    const turn = Math.atan2(2 * vxy, vx - vy) / 2, half = (vx + vy) / 2, off = Math.hypot((vx - vy) / 2, vxy);
    let tilt = null, grow = ((bw * bh) / (2 * (bw + bh))) * 1.7;
    if (Math.abs(turn) > 0.06 && Math.abs(turn) < 0.75 && half + off > 8 * (half - off)) {
      const long = Math.sqrt(12 * (half + off)), tall = Math.sqrt(12 * Math.max(0.5, half - off));
      const g = ((long * tall) / (2 * (long + tall))) * 1.7;
      if (Math.sin(Math.abs(turn)) * long > tall * 0.35) {
        tilt = { x: x + (mx + 0.5) * sx, y: y + (my + 0.5) * sy, w: (long + 2 * g) * sx, h: (tall + 2 * g) * sy, a: turn };
        grow = g;
      }
    }
    const line = [
      Math.max(0, x + (x0 - grow) * sx), Math.max(0, y + (y0 - grow) * sy),
      Math.min(page.width, x + (x1 + 1 + grow) * sx), Math.min(page.height, y + (y1 + 1 + grow) * sy),
    ];
    line.tilt = tilt;
    out.push(line);
  }
  return out;
}

/** Set from top to bottom. In Latin letters hardly ever: a short word in tall letters isn't. */
const column = (b) => !b.tilt && b[3] - b[1] > (b[2] - b[0]) * (JOINED.test(from) || from === "ko" ? 1.5 : 3);

/** The height of a line's letters, more or less. */
const height = (b) => b.tilt?.h ?? (column(b) ? b[2] - b[0] : Math.min(b[3] - b[1], (b[2] - b[0]) * 1.5));

async function readLine(page, line, more = 0, wider = 1) {
  // Wider than found by a little: the box tends to stop short of the last dot.
  const e = height(line) * more, wide = line[2] - line[0] > line[3] - line[1] ? height(line) * 0.1 : 0, tilt = line.tilt && { ...line.tilt, w: line.tilt.w + 2 * e, h: line.tilt.h + 2 * e };
  const [x0, y0, x1, y1] = [line[0] - e - wide, line[1] - e, line[2] + e + wide, line[3] + e];
  const w = tilt?.w ?? x1 - x0, h = tilt?.h ?? y1 - y0, turn = !tilt && column(line);
  const long = turn ? h : w, short = turn ? w : h;
  const tw = Math.max(16, Math.min(1600, Math.round((48 * long * wider) / short)));
  const input = tensor(tilt ? level(page, tilt, tw, 48) : pixels(page, x0, y0, w, h, tw, 48, turn), tw, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], true);
  const r = Object.values(await read.run({ [read.inputNames[0]]: input }))[0];
  const [, steps, classes] = r.dims, data = r.data; // (its getter is slow)
  let text = "", last = 0, sum = 0, n = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, p = -1;
    for (let c = 0, o = t * classes; c < classes; c++) if (data[o + c] > p) { p = data[o + c]; best = c; }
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

/** The translator's word list (a SentencePiece model): each piece with how common it is (log probability). */
function pieces(buffer) {
  if (!buffer) return null; // no word list: nothing is checked
  const u = new Uint8Array(buffer), v = new DataView(buffer), text = new TextDecoder(), out = new Map();
  let i = 0;
  const number = () => { let x = 0, s = 1, b; do { b = u[i++]; x += (b & 127) * s; s *= 128; } while (b & 128); return x; };
  const skip = (k) => { const t = k & 7; if (t === 0) number(); else if (t === 2) { const n = number(); i += n; } else i += t === 5 ? 4 : 8; };
  try {
    while (i < u.length) {
      const k = number();
      if (k !== 10) { skip(k); continue; }
      const n = number(), end = i + n;
      let piece = "", score = 0;
      while (i < end) {
        const f = number();
        if (f === 10) { const m = number(); piece = text.decode(u.subarray(i, i + m)); i += m; }
        else if (f === 21) { score = v.getFloat32(i, true); i += 4; }
        else skip(f);
      }
      i = end;
      out.set(piece, score);
    }
  } catch { return null; }
  return out.size > 1000 ? out : null;
}

/** How likely a word is, by the translator's word list: about -8 for a common word, below -20 for a misread one. */
function likely(word) {
  const w = "\u2581" + word, best = [0];
  for (let e = 1; e <= w.length; e++) {
    best[e] = best[e - 1] - 20;
    for (let s = Math.max(0, e - 16); s < e; s++) {
      const p = known.get(w.slice(s, e));
      if (p !== undefined && best[s] + p > best[e]) best[e] = best[s] + p;
    }
  }
  return best[w.length];
}

/** What comic lettering gets misread as: "GU4", "BEALITIFUL", "INSUILTED". */
const MISREAD = [["4", "y"], ["li", "u"], ["ui", "u"], ["iu", "u"], ["il", "u"], ["ll", "u"], ["l", "u"], ["u", "ll"], ["1", "i"], ["1", "l"], ["0", "o"], ["5", "s"], ["8", "b"], ["6", "g"], ["l", "i"], ["i", "l"], ["v", "y"], ["y", "v"], ["rn", "m"], ["mm", "my"], ["c", "g"], ["o", "d"], ["d", "o"], ["q", "g"]];

/** Whether a line reads as words the translator knows. */
const sane = (t) => (t.toLowerCase().match(/[\p{L}\d'’]+/gu) ?? []).every((w) => w.split(/['’]/).every((p, i) => (i ? p.length < 3 : !p || likely(p) > -17)));

/** "Fan-tas-tic!": said slowly, and one word all the same. */
const spelled = (t) => t.replace(/(?<![\p{L}-])\p{L}+(?:-\p{L}+)+(?![\p{L}-])/gu, (w) => {
  const one = w.replaceAll("-", "");
  return one.length > 5 && Math.max(likely(one), likely(one.toLowerCase())) > Math.max(-14, likely(w.toLowerCase()) + 6) ? one : w;
});

/** Words read as one, as slanted and brush letters stand close: "isn'tit", "artthat's". */
function apartWords(t) {
  if (from === "en") t = t.replace(/(?<![\p{L}'’])(isn|don|won|didn|doesn|wasn|couldn|wouldn|shouldn|aren|haven|hasn|weren)t(\p{L}*)(?![\p{L}'’])/gu, (m, a, b) => (likely(m) < -16 && (!b || likely(b) > -11) ? `${a}'t${b && " " + b}` : m));
  t = t.replace(/(n['’]t)(\p{L}{2,})/gu, (m, a, b) => (likely(b) > -11 ? a + " " + b : m));
  return t.replace(/(?<![\p{L}\d'’-])\p{L}{5,}/gu, (w) => {
    if (likely(w) > -18) return w;
    let best = w, most = -17;
    for (let k = 2; k <= w.length - 2; k++) {
      const a = likely(w.slice(0, k)), b = likely(w.slice(k));
      if (a > -10 && b > -10 && a + b > most) { most = a + b; best = w.slice(0, k) + " " + w.slice(k); }
    }
    return best;
  });
}

/** A word in lower case: misread letters put right, and a name given its capital back. */
function mend(word) {
  let is = likely(word);
  if (is < -14 && word.length > 1) {
    let best = word, score = is;
    for (const [a, b] of MISREAD) for (let i = word.indexOf(a); i >= 0; i = word.indexOf(a, i + 1)) {
      const w = word.slice(0, i) + b + word.slice(i + a.length), s = likely(w) - (/\d/.test(a) ? 0 : 1);
      if (s > score) { best = w; score = s; }
    }
    if (word.startsWith("ll") && likely("i" + word) - 1 > score) { best = "i" + word; score = likely(best) - 1; } // "ILLUSORY" without its first stroke
    // Only for a word that is surely better: a name is unlikely too.
    if (/\d/.test(word) ? score > is + 2 : score > is + 10 || (score > is + 4 && score > -13)) { word = best; is = score; }
  }
  const name = word[0].toUpperCase() + word.slice(1);
  const gain = likely(name) - is;
  return word.length > 2 && (gain > 9 || (is > -24 && is < -15 && gain > 1.2 && !/[sdgy]$/.test(word))) ? name : word;
}

// Letters that look the same small and large say nothing about which they are.
const SMALL = /[abdefghijlmnqrty]/g, LARGE = /\p{Lu}/gu;

/** Lettered in capitals, as most English comics: in normal case it translates far better. */
function fromCapitals(text) {
  const up = (text.match(LARGE) ?? []).length, low = (text.match(SMALL) ?? []).length;
  // Capitals inside words ("ChaPter"): a font of small capitals, read as a mix.
  const mixed = (text.match(/\p{Ll}\p{Lu}/gu) ?? []).length;
  if (up + low < 1 || (text.match(/\p{L}/gu) ?? []).length < 2 || (up < (up + low) * 0.7 && mixed < 2)) return { text: known ? spelled(text) : text, capitals: false };
  let t = text.toLowerCase();
  if (from === "en") t = t.replace(/\bmm(?= \p{L})/gu, "my") // a brushed Y
    .replace(/(?<![\p{L}\d.,]|\d )1(?= (?:\p{L}{2,}ed|am|was|have|had|can|can't|will|won't|don't|didn't|think|know|want|need|just|never|see|feel|hope|guess|thought|knew|would|could|should|must)\b)/gu, "i");
  if (known) t = apartWords(spelled(t)).replace(/[\p{L}\d]*\p{L}[\p{L}\d]*/gu, (w, i, all) => (/['’]/.test(all[i - 1] ?? "") ? w : mend(w)));
  // "easilyz": the question mark, read as a letter.
  if (known) t = t.replace(/(\p{L}{2,})z$/u, (w, a) => (likely(w) < -15 && likely(a) > -12 ? a + "?" : w));
  t = t.replace(/(^|[.!?…]["'”’)]*\s+)(["'“‘(]*)(\p{L})/gu, (_, a, q, c) => a + q + c.toUpperCase());
  return { text: from === "en" ? t.replace(/\bi\b(?=$|[\s'’.,!?…-])/g, "I") : t, capitals: true };
}

function join(parts) {
  if (JOINED.test(from)) return parts.join("");
  let out = "";
  for (const p of parts) {
    const a = /(\p{L}+)-$/u.exec(out), b = /^\p{L}+/u.exec(p);
    // "some-" / "thing" is one word cut at the end of a line; "well-" / "known", "Yuuji-" / "kun" keep the hyphen.
    if (a && b) {
      const x = a[1].toLowerCase(), y = b[0].toLowerCase();
      const whole = !known || likely(x + y) > likely(x) + likely(y) - 1.5 || (likely(x + y) > -20 && likely(y) < -12);
      out = (whole ? out.slice(0, -1) : out) + p;
    } else {
      // The hyphen itself went unread: "laby" / "rinth".
      const x = /(?:^|\s)(\p{L}+)$/u.exec(out)?.[1].toLowerCase(), y = b?.[0].toLowerCase();
      const cut = known && x && y && Math.min(likely(x), likely(y)) < -13 && likely(x + y) > Math.max(-16, likely(x) + likely(y) + 6);
      out += (out && !cut ? " " : "") + p;
    }
  }
  return out;
}

/** Marks as the translator knows them: one "!", no space before it, "?!" and "...". */
function tidy(text) {
  // Two pieces of one row that overlap: "the d" / "dungeon", "wall" / "l was".
  let t = text.replace(/(?<![\p{L}'’.-])(?:([b-hj-z]) )+(?=\1\p{L}{2})/giu, "").replace(/([b-hj-z]) \1(?= )/gi, "$1").replace(/\s+(?=[.…])/g, "").replace(/([.…]\s*|["”])[zZ](?=[\s!?]|$)/g, "$1?").replace(/([.…])[.…]*[oO0]{1,3}(?=\s|$)/g, "...").replace(/[.…]*…[.…]*|\.{2,}/g, "...").replace(/^\.+\s*(?=\p{L})/u, "...").replace(/\.\.\.(?=[\p{L}\d])(?!^)/gu, (m, i) => (i ? "... " : m));
  t = t.replace(/\s+([!?.,;:])/g, "$1").replace(/[!?]{2,}/g, (m) => (m.includes("?") ? (m.includes("!") ? "?!" : "?") : "!")).replace(/\.([!?])/g, (m, a, i) => (t[i - 1] === "." ? m : a));
  // A heart or a note after the last word, or the last dots read as a letter.
  t = t.replace(/\.[:;,]$/, ".");
  if (!t.includes("[")) t = t.replace(/\s*\]+$/, "");
  return t.replace(/([.!?])\s*[\p{L}0]$/u, "$1").replace(/(\p{L}{2})\s+[b-hj-zB-HJ-Z]$/u, "$1...");
}

/** "N-no way", "Th-this": the translator leaves these as they are, so it gets the word without its stutter. */
const STUTTER = /(?<![\p{L}'’-])(\p{L}{1,2})(?:-\1)*-(?=\1\p{L})/giu;
const stutter = (t) => t.replace(/\p{L}/u, (c) => c + "-" + c);

const sentences = (t) => t.match(/[^.!?。！？]+[.!?。！？]*\s*|[.!?。！？]+\s*/g) ?? [];
const bare = (s) => s.replace(/[^\p{L}\d]/gu, "").toLowerCase();

/** The translator's own slips: a sentence said twice, doubled Spanish marks, spaces lost or gained around "...". */
function polish(said, out) {
  let t = out.replace(/(\.\s*){2,}\./g, "...").replace(/^\.\.\.\s+/, "...").replace(/\s+\.\.\./g, "...").replace(/[¡¿](?:\s*[¡¿])+/g, (m) => (m.includes("¡") && m.includes("¿") ? "¡¿" : m[0])).trim();
  t = t.replace(/([?!])\.\.\.([?!])/g, "...$1$2");
  t = t.replace(/\.\.\.(?=[\p{L}¡¿])/gu, (m, i) => (i ? "... " : m));
  // "¿HAA" with no "?" to close it.
  if (!/[?]/.test(t)) t = t.replace(/¿/g, "");
  if (!/!/.test(t)) t = t.replace(/¡/g, "");
  const a = sentences(said).map(bare), twice = a.some((s, i) => i && s === a[i - 1]);
  if (!twice) t = sentences(t).filter((s, i, all) => !i || !bare(s) || bare(s) !== bare(all[i - 1])).join("").trim();
  return t;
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

const SITE = /\b[\w-]{3,}\.\s?(com|net|org)\b|^\W*[\w-]{3,}\.(io|gg|me|to|cc|xyz)(\/\S*)?\W*$|https?:|www\.|@\w|\bdiscord(\.(gg|com)| server)|\b(join|our) discord|\b(patreon|ko-?fi|mangadex|(asura|flame|reaper|luminous)\s?(scans|comics))\b/i;
// Words that hardly ever stand in a story by themselves, and words that are credits only in the short form of credits.
const CREDIT = /\b(translat(or|ors|ion|ions|ed by)|typeset(ter|ting)?|proof-?read(er|ing)?|redraw(er|s|ing)?|clean(er|ing) ?:|raws?( provider)? ?:|scans?|scanlat\w+|illustrat(ion|or|ed by)|adaptation|created by|published by|publisher|publishing|all rights reserved|serialized|quality check(er)?|webtoon|line webtoon|kakao\w*|naver|redice)\b/i;
const CREDIT_SHORT = /\b(original|art|story|author|artist|writer|written by|studio|editor|cleaner|comics?|manga|media|entertainment|by)\b/gi;
const SENTENCE = /\b(i|you|he|she|it|we|they|is|was|are|were|am|my|your|his|her|their|our|this|that|be|been|have|has|had|will|would|can|not|don['’]t)\b/gi;
const HEADING = /^\W*(chapter|episode|ep|ch|volume|vol|part|prologue|epilogue|season)\b/i;

/** How much two texts have in common, by their pairs of letters (0..1): a logo is seldom read right. */
function common(a, b) {
  const pairs = (t) => Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)), p = pairs(a), q = pairs(b), n = p.length + q.length;
  let same = 0;
  for (const x of p) { const i = q.indexOf(x); if (i >= 0) { q.splice(i, 1); same++; } }
  return n ? (2 * same) / n : 0;
}

/** Several credits in what looks like a bubble: a logo on a plain ground is taken for one. */
const credited = (t) => /^\W*((re)?translated|typeset|scanlated|illustrated|proofread) by\b/i.test(t) || (t.match(SENTENCE) ?? []).length < 3 && new Set((t.toLowerCase().match(new RegExp(CREDIT.source + "|" + CREDIT_SHORT.source, "gi")) ?? [])).size > 2;

/** Marks (`own`) what belongs to the book rather than the story, among the texts outside bubbles. `sizes`: the letters in bubbles. */
function leaveOut(loose, sizes) {
  const name = bare(title), names = title.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
  const usual = sizes.length ? sizes.sort((a, b) => a - b)[sizes.length >> 1] : 0;
  for (const l of loose) {
    const b = bare(l.said), words = l.said.match(/[\p{L}\d'’]+/gu) ?? [], plain = (l.said.match(SENTENCE) ?? []).length;
    if (HEADING.test(l.said)) continue;
    const logo = name.length > 3 && b.length < name.length * 2.5 && (common(b, name) > 0.5 || (names.length > 1 && names.filter((w) => b.includes(w)).length >= names.length * 0.6) || (names.length === 1 && b.length < name.length + 6 && b.includes(name)));
    const short = new Set((l.said.toLowerCase().match(CREDIT_SHORT) ?? [])).size;
    const credit = SITE.test(l.said) || (CREDIT.test(l.said) && words.length < 16 && plain < Math.max(2, words.length * 0.2)) || (short > 1 && !plain) || (short === 1 && !plain && words.length < 6 && /^\W*(original|art|story|author|artist|written|studio)\b/i.test(l.said));
    // Much larger than the talk and hard to read: drawn letters.
    const drawn = usual && l.high > usual * 2.4 && l.sure < 0.93;
    if (logo || credit || drawn) l.own = l.seed = true;
    if (drawn && !logo && !credit) l.seed = false;
  }
  // What stands close to a logo or a credit goes with it: "original ... art ..." under the title.
  for (let more = true; more; ) {
    more = false;
    for (const l of loose) if (!l.own && !HEADING.test(l.said)) for (const o of loose) {
      if (!o.seed) continue;
      const near = Math.max(l.high, o.high) * 1.2, dx = Math.max(l.box[0] - o.box[2], o.box[0] - l.box[2]), dy = Math.max(l.box[1] - o.box[3], o.box[1] - l.box[3]);
      if (dx < near && dy < near && (l.said.match(SENTENCE) ?? []).length < 2) { l.own = l.seed = more = true; break; }
    }
  }
}

/** Text outside a bubble: a caption is translated, a sound effect or a scribble stays as drawn. */
function caption(text, sure, even) {
  if (sure < 0.8) return false;
  if (JOINED.test(from) || from === "ko") return /\p{Script=Han}.*\p{Script=Han}|\S\s\S/u.test(text) ? text.length > (even > 0.55 ? 3 : 6) : text.length > 7;
  const words = text.match(/\p{L}{2,}/gu) ?? [];
  if (words.length < 2 || words.join("").length < 6) return false;
  return new Set(words.map((w) => w.toLowerCase())).size > 1; // "tap tap tap"
}

/** Finds and reads a page's texts. `report`: how far it is, 0..0.6 of the whole page's work. */
async function readPage(bytes, report, given) {
  const started = performance.now(), ms = {};
  const lap = (k) => { ms[k] = Math.round(performance.now() - started - Object.values(ms).reduce((a, b) => a + b, 0)); };
  const page = await createImageBitmap(new Blob([bytes]));
  const found = given?.found ?? (await findBubbles(page));
  lap("find");
  report(0.2);
  const regions = found.filter((f) => f.kind !== BUBBLE), bubbles = found.filter((f) => f.kind === BUBBLE);
  // A bubble with no text found in it: looked at as a whole.
  for (const b of bubbles) if (b.score > 0.6 && !regions.some((r) => overlap(r.box, b.box) > 0.5 * area(r.box))) {
    const [x0, y0, x1, y1] = b.box, dx = (x1 - x0) * 0.08, dy = (y1 - y0) * 0.08;
    regions.push({ kind: TEXT_IN_BUBBLE, guess: true, box: [x0 + dx, y0 + dy, x1 - dx, y1 - dy] });
  }
  for (const f of regions) f.lines = await findLines(page, f.box);
  const texts = [], loose = [];
  let spoken = 0;
  for (const f of regions) {
    report(0.25 + (0.35 * regions.indexOf(f)) / regions.length);
    // Regions can overlap: a line belongs to the one that has most of it.
    const boxes = f.lines.filter((b) => {
      const mine = overlap(b, f.box);
      return mine > 0.3 * area(b) && !regions.some((o) => o !== f && o.lines.length && (overlap(b, o.box) > mine * 1.05 || (overlap(b, o.box) > mine * 0.95 && regions.indexOf(o) < regions.indexOf(f))));
    });
    if (!boxes.length) continue;
    // One short line on the art: a sound effect.
    const inside = bubbles.filter((b) => overlap(b.box, f.box) > 0.7 * area(f.box)).sort((a, b) => area(a.box) - area(b.box))[0];
    if (f.kind !== TEXT_IN_BUBBLE && !inside && boxes.length === 1 && Math.max(boxes[0][2] - boxes[0][0], boxes[0][3] - boxes[0][1]) < 3 * height(boxes[0])) continue;
    const upright = boxes.filter(column).length > boxes.length / 2;
    // Columns go right to left; rows top to bottom.
    if (upright) boxes.sort((a, b) => b[0] - a[0]);
    else inRows(boxes);
    // The line finder stops short of dots that lead in or trail off: as far as the text's own box goes, up to a letter's height.
    if (!upright && f.kind === TEXT_IN_BUBBLE) {
      const a = boxes[0], z = boxes.at(-1);
      if (!a.tilt) a[0] -= Math.max(0, Math.min(height(a) * 0.5, a[0] - f.box[0]));
      if (!z.tilt) z[2] += Math.max(0, Math.min(height(z), f.box[2] - z[2]));
    }
    const got = [];
    let near = false;
    for (let k = 0; k < boxes.length; k++) {
      const b = boxes[k];
      let r = await readLine(page, b);
      const long = Math.max(b[2] - b[0], b[3] - b[1]) / height(b), doubt = known && !sane(r.text), each = long / Math.max(1, r.text.length), tight = (doubt && r.sure < 0.96 && each < 0.38) || (known && r.sure < 0.93 && each < 0.33);
      if ((tight || (r.sure < (doubt ? 0.85 : 0.75) && (!r.text || /\p{L}/u.test(r.text)))) && (f.kind === TEXT_IN_BUBBLE || inside)) {
        // Unsure: once more made wider, for tall narrow lettering, or with some space around it, in case the box cut into the letters.
        const narrow = tight || long < 5, again = await readLine(page, b, narrow ? 0 : 0.12, narrow ? 2.2 : 1);
        if ((again.sure > r.sure && (r.sure < 0.9 || !known || sane(again.text))) || !r.text || (known && doubt && sane(again.text) && again.sure > 0.75) || (again.text.length > r.text.length && again.sure > r.sure - 0.08)) r = again;
      }
      if (r.text && r.sure > 0.55) got.push({ ...r, box: b });
      else if (boxes.length === 1 && !near && known && f.kind === TEXT_IN_BUBBLE && b[3] - b[1] > (b[2] - b[0]) * 0.7) {
        // Small rows close together, taken for one: looked at again from nearer.
        near = true;
        const rows = await findLines(page, f.box, 2.2);
        if (rows.length < 2) break;
        inRows(rows);
        boxes.splice(0, 1, ...rows);
        k = -1;
      }
      if (k === boxes.length - 1 && !near && boxes.length > 2 && !got.some((r) => r.sure > 0.7)) got.length = 0;
      if (k === boxes.length - 1 && !got.length && !near && known && f.kind === TEXT_IN_BUBBLE) {
        // Nothing but scraps: letters too large to be seen whole, so once more from further off.
        near = true;
        const rows = await findLines(page, f.box, 0.5);
        inRows(rows);
        boxes.splice(0, boxes.length, ...rows);
        k = -1;
      }
    }
    // Half read is worse than not read: the rest would stand there in the other language.
    const unread = boxes.reduce((s, b) => s + area(b), 0) - got.reduce((s, r) => s + area(r.box), 0);
    const said = join(got.map((r) => r.text));
    if (known && !upright && unread > 0.55 * boxes.reduce((s, b) => s + area(b), 0)) continue;
    // No words, or a laugh ("he he" would come out as "él").
    if (!/\p{L}/u.test(said) || /^\W*(\p{L}{1,3})(?:\W+\1)+\W*$/iu.test(said)) continue;
    const sure = got.reduce((s, r) => s + r.sure * r.text.length, 0) / got.reduce((s, r) => s + r.text.length, 0);
    const all = got.map((r) => r.box);
    const text = [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1])), Math.max(...all.map((b) => b[2])), Math.max(...all.map((b) => b[3]))];
    if (!inside) loose.push({ said, box: text, high: (all.reduce((s, b) => s + height(b), 0) / all.length), sure, own: false });
    else spoken += bare(said).length;
    const back = lettering.behind(page, all, f.kind === TEXT_IN_BUBBLE || inside);
    if (f.guess ? sure < 0.85 : f.kind !== TEXT_IN_BUBBLE && !inside && !caption(said, sure, back.even)) continue;
    const normal = fromCapitals(tidy(said));
    texts.push({
      said: normal.text, raw: said, capitals: normal.capitals, colour: back.colour, inkLight: back.inkLight, bubble: inside?.box, loose: inside ? null : loose.at(-1), lines: all, reads: got.map((r) => r.text), text, tilt: all.every((b) => b.tilt) ? all.reduce((s, b) => s + b.tilt.a, 0) / all.length : 0,
      size: (all.reduce((s, b) => s + height(b), 0) / all.length) * 0.74,
    });
  }
  // The series' logo and the credits round it, watermarks and addresses are left as they are.
  leaveOut(loose, texts.filter((t) => t.bubble).map((t) => t.size / 0.74));
  const kept = texts.filter((t) => (t.loose ? !t.loose.own : !SITE.test(t.raw) && !credited(t.raw)));
  const credits = loose.filter((l) => l.own).reduce((n, l) => n + bare(l.said).length, 0), rest = loose.filter((l) => !l.own).reduce((n, l) => n + bare(l.said).length, 0);
  // A page of credits, or the scanlators' own page.
  const notes = texts.filter((t) => SITE.test(t.raw) || credited(t.raw)).length;
  if ((!spoken && credits > rest * 4) || (notes > 2 && notes > texts.length * 0.25)) kept.length = 0;
  texts.splice(0, texts.length, ...kept);
  // On a page lettered in capitals, a few letters read as small ones ("A Duel") are capitals too.
  const large = texts.filter((t) => t.capitals).length > texts.length * 0.6;
  for (const t of texts) if (large && !t.capitals && t.raw.length < 16) Object.assign(t, { said: fromCapitals(tidy(t.raw).toUpperCase()).text, capitals: true });
  lap("read");
  page.close();
  return { texts, ms };
}

/** Translated, erased and lettered: the finished page. */
async function drawPage(bytes, texts, out) {
  const page = await createImageBitmap(new Blob([bytes]));
  const c = canvas(page.width, page.height), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(page, 0, 0);
  page.close();
  texts.forEach((t, i) => {
    let o = polish(t.said, out[i]);
    if (t.said.search(STUTTER) >= 0 && t.said.search(STUTTER) < 4) o = stutter(o);
    t.out = t.capitals ? o.toLocaleUpperCase(to) : o;
  });
  const good = texts.filter((t) => t.out && !stuck(t.said, t.out) && bare(t.out) !== bare(t.said));
  if (!good.length) return { page: null, bubbles: [] };
  await lettering.redraw(g, good, texts, to);
  // WebP at the same look takes less than half of JPEG; it ends at 16,383 px.
  const blob = await c.convertToBlob(Math.max(c.width, c.height) < 16384 ? { type: "image/webp", quality: 0.9 } : { type: "image/jpeg", quality: 0.92 });
  return { page: await blob.arrayBuffer(), bubbles: texts.filter((t) => good.includes(t) || bare(t.out) === bare(t.said)).map((t) => ({ said: t.said, out: t.out })) };
}

/** One thing at a time on this thread; while High quality writes outside of it, other pages go on. */
const queue = [];
let busy = false;
/** `soon`: before what only waits to be read. A page that is as good as done goes first. */
function inTurn(work, soon = false) {
  const done = new Promise((ok, no) => {
    const job = { soon, run: async () => work() };
    job.go = () => job.run().then(ok, no);
    const at = soon ? queue.findIndex((j) => !j.soon) : -1;
    queue.splice(at < 0 ? queue.length : at, 0, job);
  });
  void turns();
  return done;
}
async function turns() {
  if (busy) return;
  busy = true;
  // High quality writes on the same strong cores: side by side, finding a page's bubbles took 7 to 25 s
  // instead of 3, and it lost time too. So it waits meanwhile.
  const hold = mt.outside;
  if (hold) postMessage({ busy: true });
  while (queue.length) await queue.shift().go();
  busy = false;
  if (hold) postMessage({ busy: false });
}

/** Pages read, by key: the second translator doesn't read them again. Texts only, no pictures. */
const read_ = new Map();
const KEEP_READ = 24;
function readOnce(key, bytes, report, found) {
  let r = key && read_.get(key);
  if (!r) {
    r = inTurn(() => readPage(bytes, report, found));
    if (key) {
      read_.set(key, r);
      r.catch(() => read_.delete(key));
      while (read_.size > KEEP_READ) read_.delete(read_.keys().next().value);
    }
  }
  return r;
}

/** `found`: what BubbleFinder.kt found on the page, and in how long. */
async function translatePage({ page: bytes, key, high = mt.high, id, found }, report) {
  const got = await readOnce(key, bytes, report, found), ms = { ...got.ms };
  if (found) ms.find = found.ms;
  if (!got.texts.length || high === null) return { page: null, bubbles: [], ms };
  const texts = structuredClone(got.texts); // lettering writes into them
  report(0.6);
  let t = performance.now();
  const lap = (k) => { ms[k] = Math.round(performance.now() - t); t = performance.now(); };
  const said = texts.map((t) => t.said.replace(STUTTER, "").replace(/^([^\p{L}]*)(\p{Ll})/u, (_, a, c) => a + (t.said.startsWith("...") ? c : c.toUpperCase())));
  const out = await (high && mt.outside ? mt.translate(said, false, true, id) : inTurn(() => mt.translate(said, false, false)));
  lap("translate");
  report(0.93);
  const done = await inTurn(() => drawPage(bytes, texts, out), true);
  lap("draw");
  return { ...done, ms };
}

onmessage = async ({ data }) => {
  const report = (part) => postMessage({ id: data.id, progress: part });
  try {
    if (data.load) {
      await inTurn(() => {
        read_.clear();
        return load(data.load);
      });
      postMessage({ id: data.id, ok: true });
    } else {
      const r = await translatePage(data, report);
      postMessage({ id: data.id, ...r }, r.page ? [r.page] : []);
    }
  } catch (e) {
    postMessage({ id: data.id, error: String(e?.message ?? e) });
  }
};
