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
const MIN_SCORE = 0.35;
/** Webtoon strips are cut into pieces at most this many times as high as wide; the detector sees two side by side. */
const PIECE = 2;
const OVERLAP = 0.6;

const mt = new MozillaTranslator();
let detect, lines, read, letters, from, to, font, known;

async function load(o) {
  const session = (model) => ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"], graphOptimizationLevel: "all", logSeverityLevel: 3 });
  if (o.detect) detect = await session(o.detect);
  if (o.lines) lines = await session(o.lines);
  if (o.read) {
    read = await session(o.read);
    letters = o.letters;
  }
  ({ from, to } = o);
  if (o.steps) {
    known = JOINED.test(from) || from === "ko" ? null : pieces(o.steps[0].vocabs[0]);
    await mt.load(o.steps);
  }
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

/** A slanted line set level. */
function level(page, t, w, h) {
  const c = canvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  g.scale(w / t.w, h / t.h);
  g.translate(t.w / 2, t.h / 2);
  g.rotate(-t.a);
  g.drawImage(page, -t.x, -t.y);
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
  const W = page.width, H = page.height, found = [], cuts = cut(page), side = cuts.length > 1 ? 2 : 1;
  for (let n = 0; n < cuts.length; n += side) {
    const pair = cuts.slice(n, n + side), w = DETECT / pair.length, c = canvas(DETECT, DETECT), g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff";
    g.fillRect(0, 0, DETECT, DETECT);
    g.imageSmoothingQuality = "high";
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
async function findLines(page, box) {
  const pad = 10 + page.width * 0.004, x = Math.max(0, box[0] - pad), y = Math.max(0, box[1] - pad);
  const w = Math.min(page.width, box[2] + pad) - x, h = Math.min(page.height, box[3] + pad) - y;
  // Large letters are found as well in a smaller picture, in much less time; small bubbles have small letters.
  const scale = Math.min(1.5, 640 / Math.max(w, h), Math.max(1200 / page.width, 240 / Math.min(w, h)));
  const tw = Math.max(32, Math.round((w * scale) / 32) * 32), th = Math.max(32, Math.round((h * scale) / 32) * 32);
  const input = tensor(pixels(page, x, y, w, h, tw, th), tw, th, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225], true);
  const map = Object.values(await lines.run({ [lines.inputNames[0]]: input }))[0].data;
  // Connected areas of the map; each is a shrunken line.
  const seen = new Uint8Array(tw * th), out = [], stack = [];
  for (let s = 0; s < map.length; s++) {
    if (seen[s] || map[s] < 0.3) continue;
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
        if (q >= 0 && q < map.length && !seen[q] && map[q] >= 0.3) {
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

/** The translator's word list (a SentencePiece model): each piece with how common it is (log probability). */
function pieces(buffer) {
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

/** Words read as one, as slanted and brush letters stand close: "isn'tit", "artthat's". */
function apartWords(t) {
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
  if (up + low < 1 || (text.match(/\p{L}/gu) ?? []).length < 2 || (up < (up + low) * 0.7 && mixed < 2)) return { text, capitals: false };
  let t = text.toLowerCase();
  if (from === "en") t = t.replace(/\bmm(?= \p{L})/gu, "my"); // a brushed Y
  if (known) t = apartWords(t).replace(/[\p{L}\d]*\p{L}[\p{L}\d]*/gu, (w, i, all) => (/['’]/.test(all[i - 1] ?? "") ? w : mend(w)));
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
  let t = text.replace(/([.…])[.…]*[oO0]{1,3}(?=\s|$)/g, "...").replace(/[.…]*…[.…]*|\.{2,}/g, "...").replace(/^\.+\s*(?=\p{L})/u, "...").replace(/\.\.\.(?=[\p{L}\d])(?!^)/gu, (m, i) => (i ? "... " : m));
  t = t.replace(/\s+([!?.,;:])/g, "$1").replace(/[!?]{2,}/g, (m) => (m.includes("?") ? (m.includes("!") ? "?!" : "?") : "!")).replace(/\.([!?])/g, (m, a, i) => (t[i - 1] === "." ? m : a));
  return t.replace(/([.!?])\s*[oO0]$/, "$1"); // a heart or a note after the last word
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

/** The colour behind the lines, how even it is (0..1 of the pixels close to it), and how light the letters are. */
function behind(page, boxes, bubble) {
  const all = [], inner = new Map(), rim = new Map();
  const add = (map, d, i) => {
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4), e = map.get(k) ?? [0, 0, 0, 0];
    e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2];
    map.set(k, e);
  };
  const most = (map) => { const [n, r, g, b] = [...map.values()].sort((a, c) => c[0] - a[0])[0]; return [r / n, g / n, b / n].map(Math.round); };
  for (const b of boxes) {
    const bw = b[2] - b[0], bh = b[3] - b[1], w = Math.max(6, Math.min(160, Math.round(bw))), h = Math.max(6, Math.min(160, Math.round(bh)));
    const d = pixels(page, b[0], b[1], bw, bh, w, h), edge = Math.max(1, Math.round(Math.min(w, h) * 0.1));
    all.push(d);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) add(Math.min(x, y, w - 1 - x, h - 1 - y) < edge ? rim : inner, d, (y * w + x) * 4);
  }
  // The edge of the boxes has the fewest letters: heavy ones can cover more of the middle than they leave. But on art
  // the edge may be the drawing, and only the middle has the light round the letters.
  let colour = most(rim), close = 0, total = 0;
  for (const e of rim.values()) {
    total += e[0];
    if (far([e[1] / e[0], e[2] / e[0], e[3] / e[0]], 0, colour) < 60) close += e[0];
  }
  if (!bubble && close < total * 0.75) colour = most(inner);
  let near = 0, sum = 0, away = 0;
  total = 0;
  for (const d of all) for (let i = 0; i < d.length; i += 4) {
    const f = far(d, i, colour);
    total++;
    if (f < 60) near++;
    else { sum += (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) * f; away += f; }
  }
  return { colour, even: near / total, inkLight: away ? sum / away : 0 };
}

const light = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const far = (d, i, c) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]);

/** The highest (or lowest) value within r of each pixel, along rows then columns. */
function spread(a, w, h, r, high) {
  const pass = (src, n, m, step, next) => {
    const out = new Uint8Array(src.length), q = new Int32Array(n);
    for (let j = 0; j < m; j++) {
      const o = j * next;
      let head = 0, tail = 0;
      for (let i = 0; i < n + r; i++) {
        if (i < n) {
          const v = src[o + i * step];
          while (tail > head && (high ? src[o + q[tail - 1] * step] <= v : src[o + q[tail - 1] * step] >= v)) tail--;
          q[tail++] = i;
        }
        if (i >= r) {
          while (q[head] < i - 2 * r) head++;
          out[o + (i - r) * step] = src[o + q[head] * step];
        }
      }
    }
    return out;
  };
  return pass(pass(a, w, h, 1, w), h, w, w, 1);
}

/** Fills the pixels marked in `hole` from what is around them: averages at half the size, again and again, then back. */
function heal(d, w, h, hole) {
  let level = { w, h, v: new Float32Array(w * h * 4) };
  for (let i = 0; i < w * h; i++) if (!hole[i]) { level.v[i * 4] = d[i * 4]; level.v[i * 4 + 1] = d[i * 4 + 1]; level.v[i * 4 + 2] = d[i * 4 + 2]; level.v[i * 4 + 3] = 1; }
  const levels = [level];
  while (level.w > 1 || level.h > 1) {
    const a = level, b = { w: (a.w + 1) >> 1, h: (a.h + 1) >> 1 };
    b.v = new Float32Array(b.w * b.h * 4);
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
      const i = (y * a.w + x) * 4, o = ((y >> 1) * b.w + (x >> 1)) * 4;
      if (a.v[i + 3]) { b.v[o] += a.v[i]; b.v[o + 1] += a.v[i + 1]; b.v[o + 2] += a.v[i + 2]; b.v[o + 3]++; }
    }
    for (let o = 0; o < b.v.length; o += 4) if (b.v[o + 3]) { const n = b.v[o + 3]; b.v[o] /= n; b.v[o + 1] /= n; b.v[o + 2] /= n; b.v[o + 3] = 1; }
    levels.push((level = b));
  }
  for (let k = levels.length - 2; k >= 0; k--) {
    const a = levels[k], b = levels[k + 1];
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
      const i = (y * a.w + x) * 4;
      if (a.v[i + 3]) continue;
      // Between the four nearest of the smaller picture, so no blocks show.
      const fx = Math.max(0, Math.min(b.w - 1, x / 2 - 0.25)), fy = Math.max(0, Math.min(b.h - 1, y / 2 - 0.25));
      const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(b.w - 1, x0 + 1), y1 = Math.min(b.h - 1, y0 + 1), u = fx - x0, v = fy - y0;
      for (let c = 0; c < 3; c++) {
        a.v[i + c] = (b.v[(y0 * b.w + x0) * 4 + c] * (1 - u) + b.v[(y0 * b.w + x1) * 4 + c] * u) * (1 - v) + (b.v[(y1 * b.w + x0) * 4 + c] * (1 - u) + b.v[(y1 * b.w + x1) * 4 + c] * u) * v;
      }
      a.v[i + 3] = 1;
    }
  }
  for (let i = 0; i < w * h; i++) if (hole[i]) { d[i * 4] = level0(levels, i, 0); d[i * 4 + 1] = level0(levels, i, 1); d[i * 4 + 2] = level0(levels, i, 2); }
}
const level0 = (levels, i, c) => levels[0].v[i * 4 + c];

/**
 * Takes a text's letters off the page and leaves the rest: outlines, art, a second text. Letters are what stands
 * out from its surroundings and lies in the lines' boxes; an outline or a drawing goes on outside them.
 * Sets t.flat (one colour behind it) and t.ink (the letters' colour).
 */
function erase(g, t) {
  const W = g.canvas.width, H = g.canvas.height, e = Math.max(2, t.size * 0.14), m = Math.ceil(t.size * 0.8) + 2;
  const X = Math.max(0, Math.floor(t.text[0] - m)), Y = Math.max(0, Math.floor(t.text[1] - m));
  const w = Math.min(W, Math.ceil(t.text[2] + m)) - X, h = Math.min(H, Math.ceil(t.text[3] + m)) - Y;
  const image = g.getImageData(X, Y, w, h), d = image.data, n = w * h;
  const zone = new Uint8Array(n), core = new Uint8Array(n), lum = new Uint8Array(n);
  const mark = (to, [a, b, c, f], tilt, by) => {
    for (let y = Math.max(0, Math.round(b - Y)); y < Math.min(h, f - Y); y++) for (let x = Math.max(0, Math.round(a - X)); x < Math.min(w, c - X); x++) {
      if (tilt) {
        const u = x + X - tilt.x, v = y + Y - tilt.y, s = Math.sin(tilt.a), k = Math.cos(tilt.a);
        if (Math.abs(u * k + v * s) > tilt.w / 2 + by || Math.abs(v * k - u * s) > tilt.h / 2 + by) continue;
      }
      to[y * w + x] = 1;
    }
  };
  for (const b of t.lines) {
    const s = height(b) * 0.16;
    mark(zone, [b[0] - e, b[1] - e, b[2] + e, b[3] + e], b.tilt, e);
    mark(core, [b[0] + s, b[1] + s, b[2] - s, b[3] - s], b.tilt, -s);
  }
  for (let i = 0; i < n; i++) lum[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
  const dark = light(t.colour) > t.inkLight, r = Math.max(2, Math.round(t.size * 0.24));
  // The page without strokes thinner than 2r: what is behind the letters.
  const back = spread(spread(lum, w, h, r, dark), w, h, r, !dark);
  let same = 0, all = 0;
  const flatLight = light(t.colour);
  for (let i = 0; i < n; i++) if (zone[i]) { all++; if (Math.abs(back[i] - flatLight) < 16) same++; }
  t.flat = same > all * 0.93;
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = (dark ? back[i] - lum[i] : lum[i] - back[i]) > 20 || (t.flat && far(d, i * 4, t.colour) > 40) ? 1 : 0;
  if (t.flat) {
    // As much around the text as in it: a printed grey (screentone) with a light rim round the letters, not a plain colour.
    // In a bubble only its inside counts, not the outline.
    const [a, b, c, f] = t.bubble ?? [], round = (x, y) => ((x - (a + c) / 2) / (c - a)) ** 2 + ((y - (b + f) / 2) / (f - b)) ** 2 < 0.16;
    let marks = 0, around = 0;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (!zone[i] && (!t.bubble || round(x + X, y + Y))) { around++; marks += ink[i]; }
    if (marks > around * (t.bubble ? 0.2 : 0.12)) t.flat = false;
  }
  const paint = new Uint8Array(n), stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (ink[s] !== 1) continue;
    let size = 0, inside = 0, edge = false;
    stack[size++] = s;
    ink[s] = 2;
    for (let k = 0; k < size; k++) {
      const p = stack[k], x = p % w, y = (p / w) | 0;
      inside += zone[p];
      if (!x || !y || x === w - 1 || y === h - 1) edge = true;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const nx = x + b, ny = y + a, q = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && ink[q] === 1) { ink[q] = 2; stack[size++] = q; }
      }
    }
    const letters = inside >= size * (edge ? 0.93 : 0.7);
    // Letters that touch the outline: only their middle goes, the outline stays.
    if (letters || inside > size * 0.12) for (let k = 0; k < size; k++) if (letters || core[stack[k]]) paint[stack[k]] = 1;
  }
  // The letters' own colour, from their strongest pixels.
  const gap = (i) => Math.abs(lum[i] - back[i]) + (t.flat ? far(d, i * 4, t.colour) / 3 : 0);
  let most = 0, count = 0;
  for (let i = 0; i < n; i++) if (paint[i]) most = Math.max(most, gap(i));
  const sum = [0, 0, 0];
  for (let i = 0; i < n; i++) if (paint[i] && gap(i) > most * 0.8) { count++; for (let c = 0; c < 3; c++) sum[c] += d[i * 4 + c]; }
  t.ink = count ? sum.map((v) => Math.round(v / count)) : null;
  // A little wider, for the soft edge of the letters, but not into an outline.
  const wide = 1 + Math.max(1, Math.round(t.size * 0.07)), grown = spread(paint, w, h, wide, true);
  for (let i = 0; i < n; i++) if (grown[i] && ink[i] && !paint[i]) grown[i] = 0;
  if (t.flat) {
    // A plain bubble: everything in the boxes that isn't an outline goes, with the grey specks JPEG leaves around letters.
    let off = 0, rest = 0;
    for (let i = 0; i < n; i++) if (zone[i] && !grown[i] && !ink[i]) { rest++; off += far(d, i * 4, t.colour); }
    if (off < rest * 9) for (let i = 0; i < n; i++) if (zone[i] && !ink[i]) grown[i] = 1;
    for (let i = 0; i < n; i++) if (grown[i]) { d[i * 4] = t.colour[0]; d[i * 4 + 1] = t.colour[1]; d[i * 4 + 2] = t.colour[2]; }
  } else heal(d, w, h, grown);
  g.putImageData(image, X, Y);
}

/** How far a text may go to each side of its middle, row by row, without touching an outline, art or another text. */
function room(g, t, others) {
  const W = g.canvas.width, H = g.canvas.height, [x0, y0, x1, y1] = t.text, tw = x1 - x0, th = y1 - y0;
  const near = t.bubble ?? [x0 - tw * 0.16, y0 - th * 0.04, x1 + tw * 0.16, y1 + th * 0.04];
  const X = Math.max(0, Math.floor(Math.min(near[0], x0))), Y = Math.max(0, Math.floor(Math.min(near[1], y0)));
  const w = Math.min(W, Math.ceil(Math.max(near[2], x1))) - X, h = Math.min(H, Math.ceil(Math.max(near[3], y1))) - Y;
  const left = new Float32Array(h), right = new Float32Array(h);
  let cx = Math.max(0, Math.min(w - 1, (x0 + x1) / 2 - X));
  const cy = (y0 + y1) / 2 - Y, block = others.map((b) => [b[0] - X, b[1] - Y, b[2] - X, b[3] - Y]).filter((b) => b[2] > 0 && b[3] > 0 && b[0] < w && b[1] < h);
  if (t.flat) {
    const d = g.getImageData(X, Y, w, h).data;
    const measure = () => {
      const c = Math.round(cx);
      for (let y = 0; y < h; y++) {
        let l = c, r = c;
        while (l >= 0 && far(d, (y * w + l) * 4, t.colour) < 75) l--;
        while (r < w && far(d, (y * w + r) * 4, t.colour) < 75) r++;
        left[y] = c - l;
        right[y] = r - c;
      }
    };
    measure();
    // The middle of the bubble rather than of the old text, if that is close by and the bubble's sides are both there.
    const a = Math.max(0, Math.round(cy - th * 0.3)), b = Math.min(h - 1, Math.round(cy + th * 0.3));
    let l = 1e9, r = 1e9;
    for (let y = a; y <= b; y++) { l = Math.min(l, left[y]); r = Math.min(r, right[y]); }
    for (const o of block) if (o[1] < b && o[3] > a) { if (o[0] > cx) r = Math.min(r, o[0] - cx); else if (o[2] < cx) l = Math.min(l, cx - o[2]); }
    if (t.bubble && l > 3 && r > 3) {
      const move = Math.max(-t.size, Math.min(t.size, (r - l) / 2));
      if (Math.abs(move) > 2) { cx += move; measure(); }
    }
  } else {
    // No one colour to feel along: the round of the bubble, or a little more than the old text.
    const [a, b, c, f] = [near[0] - X, near[1] - Y, near[2] - X, near[3] - Y], mx = (a + c) / 2, my = (b + f) / 2;
    for (let y = 0; y < h; y++) {
      const v = (y - my) / ((f - b) / 2), half = Math.abs(v) >= 1 ? 0 : ((c - a) / 2) * (t.bubble ? Math.min(0.92, Math.sqrt(1 - v * v)) : 1);
      const keep = y >= y0 - Y && y <= y1 - Y ? tw / 2 : 0; // never less than the old text had
      left[y] = Math.max(keep, half + cx - mx);
      right[y] = Math.max(keep, half + mx - cx);
    }
  }
  for (const b of block) for (let y = Math.max(0, Math.floor(b[1])); y < Math.min(h, b[3]); y++) {
    if ((b[0] + b[2]) / 2 > cx) right[y] = Math.min(right[y], Math.max(0, b[0] - cx));
    else left[y] = Math.min(left[y], Math.max(0, cx - b[2]));
  }
  const half = Float32Array.from(left, (l, y) => Math.max(0, Math.min(l, right[y])));
  let mid = cy;
  if (t.bubble && t.flat) {
    // Likewise up and down: columns of Japanese often start at the top of a bubble.
    let a = Math.round(cy), b = a;
    while (a > 0 && half[a - 1] > t.size) a--;
    while (b < h - 1 && half[b + 1] > t.size) b++;
    mid = Math.max(cy - t.size, Math.min(cy + t.size, (a + b) / 2));
  }
  return { cx: X + cx, cy: Y + mid, top: Y, half };
}

/** A word too long for its bubble in two, after a vowel where there is one. */
function broken(word, fits) {
  const w = [...word];
  let k = w.length - 3;
  while (k > 2 && !fits(w.slice(0, k).join("") + "-")) k--;
  if (k <= 2 || w.length < 6) return null;
  for (let j = k; j > Math.max(2, k - 3); j--) if (/[aeiouáéíóúàèùâêîôûäöüy]/i.test(w[j - 1]) && /\p{L}/u.test(w[j]) && !/[aeiouáéíóúàèùâêîôûäöüy]/i.test(w[j])) { k = j; break; }
  return [w.slice(0, k).join("") + "-", w.slice(k).join("")];
}

/** Rows of `words` for exactly the widths given, or null when they don't fit. */
function rowsIn(words, widths, wide, cuts) {
  const out = [];
  let line = "", left = [...words];
  while (left.length) {
    if (out.length >= widths.length) return null;
    const next = line + left[0], fits = (s) => wide(s.trim()) <= widths[out.length];
    if (fits(next)) { line = next; left.shift(); continue; }
    if (line) { out.push(line.trim()); line = ""; left[0] = left[0].trimStart(); continue; }
    const two = cuts && left[0].trim().length >= cuts && broken(left[0].trim(), fits);
    if (!two) return null;
    out.push(two[0]);
    left.splice(0, 1, two[1]);
  }
  if (line.trim()) { if (out.length >= widths.length) return null; out.push(line.trim()); }
  return out;
}

const FONT = 'Lettering, "Comic Neue", "Noto Sans", sans-serif';

/** The largest letters, up to those the page had, with which a text fits its room. */
function fit(g, t, space) {
  const words = JOINED.test(to) ? [...new Intl.Segmenter(to, { granularity: "word" }).segment(t.out)].map((s) => s.segment) : t.out.split(/\s+/).map((w, i) => (i ? " " : "") + w);
  g.font = `700 100px ${FONT}`;
  const seen = new Map(), wide100 = (s) => { let v = seen.get(s); if (v === undefined) seen.set(s, (v = g.measureText(s).width)); return v; };
  const most = Math.max(10, t.size * 1.2), least = Math.max(7, Math.min(most * 0.45, g.canvas.width / 90));
  const widths = (n, size, gap) => Array.from({ length: n }, (_, i) => {
    // Capitals fill about the middle 80% of a row.
    const y = space.cy - space.top + (i - n / 2) * gap, a = Math.floor(y + gap * 0.1), b = Math.ceil(y + gap * 0.9);
    let half = a < 0 || b >= space.half.length ? 0 : 1e9;
    for (let k = Math.max(0, a); k <= b && half; k++) half = Math.min(half, space.half[k]);
    return 2 * (half - Math.max(3, size * 0.5));
  });
  // Smaller letters first, then long words cut in two, then whatever it takes.
  for (const [from, down, cuts] of [[most, most * 0.62, 0], [most * 0.85, most * 0.5, 8], [most * 0.62, least, 0], [most * 0.6, least, 5]]) for (let size = from; size >= down; size *= 0.95) {
    const gap = size * 1.12, wide = (s) => (wide100(s) * size) / 100;
    for (let n = 1; n * gap <= space.half.length + gap * 0.3 && n < 40; n++) {
      const rows = rowsIn(words, widths(n, size, gap), wide, cuts);
      if (rows && rows.length === n) return { rows, size, gap };
    }
  }
  return null;
}

function letter(g, t, others) {
  const space = room(g, t, others);
  let best = fit(g, t, space);
  if (!best) {
    // Nothing fits (a sliver of a bubble): the old text's box, whatever is in it.
    const [x0, y0, x1, y1] = t.text, cy = (y0 + y1) / 2;
    space.half.fill((x1 - x0) / 2 + t.size * 0.4);
    space.cx = (x0 + x1) / 2;
    space.cy = cy;
    best = fit(g, t, space);
    if (!best) {
      const size = Math.max(7, t.size * 0.5);
      best = { rows: rowsIn(t.out.split(/\s+/).map((w, i) => (i ? " " : "") + w), Array(99).fill(Math.max(x1 - x0, size * 9)), (s) => { g.font = `700 ${size}px ${FONT}`; return g.measureText(s).width; }, 5) ?? [t.out], size, gap: size * 1.12 };
    }
  }
  const { rows, size, gap } = best, on = light(t.colour);
  // The old letters' colour, if it can be told from what is behind; nearly black and nearly white are just that.
  let ink = t.ink;
  if (!ink || Math.abs(light(ink) - on) < 80 || light(ink) < 60 || light(ink) > 205) ink = ink && Math.max(...ink) - Math.min(...ink) > 70 && Math.abs(light(ink) - on) >= 80 ? ink : on > 120 ? [0, 0, 0] : [255, 255, 255];
  g.font = `700 ${size}px ${FONT}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const put = (how) => rows.forEach((r, i) => g[how](r, 0, (i - (rows.length - 1) / 2) * gap));
  g.save();
  g.translate(space.cx, space.cy);
  if (t.tilt) g.rotate(t.tilt);
  if (!t.flat) {
    // On art or shades: a rim in the colour behind keeps it readable.
    g.strokeStyle = `rgb(${t.colour})`;
    g.lineWidth = size * 0.24;
    put("strokeText");
  }
  g.fillStyle = `rgb(${ink})`;
  put("fillText");
  g.restore();
}

/** Text outside a bubble: a caption is translated, a sound effect or a scribble stays as drawn. */
function caption(text, sure, even) {
  if (sure < 0.8) return false;
  if (JOINED.test(from) || from === "ko") return /\p{Script=Han}.*\p{Script=Han}|\S\s\S/u.test(text) ? text.length > (even > 0.55 ? 3 : 6) : text.length > 7;
  const words = text.match(/\p{L}{2,}/gu) ?? [];
  if (words.length < 2 || words.join("").length < 6) return false;
  return new Set(words.map((w) => w.toLowerCase())).size > 1; // "tap tap tap"
}

async function translatePage(bytes) {
  const started = performance.now(), ms = {};
  const lap = (k) => { ms[k] = Math.round(performance.now() - started - Object.values(ms).reduce((a, b) => a + b, 0)); };
  const page = await createImageBitmap(new Blob([bytes]));
  const found = await findBubbles(page);
  lap("find");
  const regions = found.filter((f) => f.kind !== BUBBLE), bubbles = found.filter((f) => f.kind === BUBBLE);
  // A bubble with no text found in it: looked at as a whole.
  for (const b of bubbles) if (b.score > 0.6 && !regions.some((r) => overlap(r.box, b.box) > 0.5 * area(r.box))) {
    const [x0, y0, x1, y1] = b.box, dx = (x1 - x0) * 0.08, dy = (y1 - y0) * 0.08;
    regions.push({ kind: TEXT_IN_BUBBLE, guess: true, box: [x0 + dx, y0 + dy, x1 - dx, y1 - dy] });
  }
  for (const f of regions) f.lines = await findLines(page, f.box);
  const texts = [];
  for (const f of regions) {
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
    const got = [];
    for (const b of boxes) {
      let r = await readLine(page, b);
      const long = Math.max(b[2] - b[0], b[3] - b[1]) / height(b), tight = !known ? false : long / Math.max(1, r.text.length) < 0.38;
      if ((r.sure < 0.75 || tight) && (f.kind === TEXT_IN_BUBBLE || inside)) {
        // Unsure: once more made wider, for tall narrow lettering, or with some space around it, in case the box cut into the letters.
        const narrow = tight || long < 5, again = await readLine(page, b, narrow ? 0 : 0.12, narrow ? 2.2 : 1);
        if (again.sure > r.sure || !r.text || (again.text.length > r.text.length && again.sure > r.sure - 0.08)) r = again;
      }
      if (r.text && r.sure > 0.55) got.push({ ...r, box: b });
    }
    const said = join(got.map((r) => r.text));
    if (!/\p{L}/u.test(said) || /\b[\w-]+\.(com|net|org|io|gg|me|to|cc|xyz)\b/i.test(said)) continue; // a site's name stays
    const sure = got.reduce((s, r) => s + r.sure * r.text.length, 0) / got.reduce((s, r) => s + r.text.length, 0);
    const all = got.map((r) => r.box);
    const text = [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1])), Math.max(...all.map((b) => b[2])), Math.max(...all.map((b) => b[3]))];
    const back = behind(page, all, f.kind === TEXT_IN_BUBBLE || inside);
    if (f.guess ? sure < 0.85 : f.kind !== TEXT_IN_BUBBLE && !inside && !caption(said, sure, back.even)) continue;
    const normal = fromCapitals(tidy(said));
    texts.push({
      said: normal.text, raw: said, capitals: normal.capitals, colour: back.colour, inkLight: back.inkLight, bubble: inside?.box, lines: all, reads: got.map((r) => r.text), text, tilt: all.every((b) => b.tilt) ? all.reduce((s, b) => s + b.tilt.a, 0) / all.length : 0,
      size: (all.reduce((s, b) => s + height(b), 0) / all.length) * 0.74,
    });
  }
  // On a page lettered in capitals, a few letters read as small ones ("A Duel") are capitals too.
  const large = texts.filter((t) => t.capitals).length > texts.length * 0.6;
  for (const t of texts) if (large && !t.capitals && t.raw.length < 16) Object.assign(t, { said: fromCapitals(tidy(t.raw).toUpperCase()).text, capitals: true });
  lap("read");
  if (!texts.length) return { page: null, bubbles: [], ms };
  const out = await mt.translate(texts.map((t) => t.said.replace(STUTTER, "").replace(/^([^\p{L}]*)(\p{Ll})/u, (_, a, c) => a + (t.said.startsWith("...") ? c : c.toUpperCase()))), false);
  lap("translate");
  const c = canvas(page.width, page.height), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(page, 0, 0);
  page.close();
  texts.forEach((t, i) => {
    let o = polish(t.said, out[i]);
    if (t.said.search(STUTTER) >= 0 && t.said.search(STUTTER) < 4) o = stutter(o);
    t.out = t.capitals ? o.toLocaleUpperCase(to) : o;
  });
  const good = texts.filter((t) => t.out && !stuck(t.said, t.out) && bare(t.out) !== bare(t.said));
  if (!good.length) return { page: null, bubbles: [], ms };
  for (const t of good) erase(g, t);
  for (const t of good) letter(g, t, texts.filter((o) => o !== t).flatMap((o) => o.lines));
  const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.92 });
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
