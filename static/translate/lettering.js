// The lettering of a translated comic page: looks at how the old text was drawn (font, slant, weight, colours, outline, glow),
// takes it off the page and writes the new text the same way, inside the bubble's real shape. Loaded by manga-worker.js,
// which calls behind() while reading and redraw() at the end; height() and column() are that file's helpers.
//
// A text `t` has: lines (the lines' boxes on the page, in reading order; .tilt = { x, y, w, h, a } when slanted), reads (what each
// line says), text (the box round them), bubble (its box, or undefined on art), size (the letters' height, more or less),
// tilt (radians), colour + inkLight (from behind()), out (the translation).
const lettering = (() => {
  const canvas = (w, h) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const light = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  const far = (d, i, c) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]);
  const apart = (a, b) => far(a, 0, b);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const css = (c, a = 1) => `rgba(${c.map((v) => clamp(Math.round(v), 0, 255))},${a})`;
  const JOINED = /^(ja|zh|th)/; // written without spaces

  const sheets = [];
  /** One of a few canvases that are used again and again, at least w x h and empty. */
  function sheet(i, w, h) {
    const c = sheets[i]?.canvas;
    if (!c || c.width < w || c.height < h) return (sheets[i] = canvas(Math.max(w, c?.width ?? 0), Math.max(h, c?.height ?? 0)).getContext("2d", { willReadFrequently: true }));
    sheets[i].clearRect(0, 0, w, h);
    return sheets[i];
  }

  // ---------------------------------------------------------------- fonts

  /**
   * The fonts the new text can be written in (SIL Open Font License or Apache, from Google Fonts). `like`: fonts of one
   * kind; a page keeps to one of them. `small`: not for text in capitals. The first is for plain comics.
   */
  const FONTS = [
    { name: "Comic Neue Bold", file: "ComicNeue-Bold.ttf", like: "comic" },
    { name: "Comic Relief", file: "lettering/ComicRelief-Bold.ttf", like: "comic" },
    { name: "Comic Neue", file: "lettering/ComicNeue-Regular.ttf", like: "comic" },
    { name: "Patrick Hand", file: "lettering/PatrickHand-Regular.ttf", like: "hand" },
    { name: "Anton", file: "lettering/Anton-Regular.ttf", like: "narrow" },
    { name: "Bebas Neue", file: "lettering/BebasNeue-Regular.ttf", like: "narrow" },
    { name: "Boogaloo", file: "lettering/Boogaloo-Regular.ttf", like: "narrow" },
    { name: "Bangers", file: "lettering/Bangers-Regular.ttf", like: "loud" },
    { name: "Knewave", file: "lettering/Knewave-Regular.ttf", like: "loud" },
    { name: "Permanent Marker", file: "lettering/PermanentMarker-Regular.ttf", like: "loud" },
    { name: "Caveat Brush", file: "lettering/CaveatBrush-Regular.ttf", like: "brush" },
    { name: "Covered By Your Grace", file: "lettering/CoveredByYourGrace.ttf", like: "brush", small: true }, // its capitals are hard to read
    { name: "Cinzel", file: "lettering/Cinzel.ttf", like: "serif", weight: 600 },
    { name: "Creepster", file: "lettering/Creepster-Regular.ttf", like: "horror" },
  ];
  const PLAIN = FONTS[0];

  /** The characters a font has, from its cmap table (formats 4 and 12): what is missing would be drawn in some other font. */
  function charsIn(buffer) {
    const v = new DataView(buffer), has = new Set();
    for (let i = 0, n = v.getUint16(4); i < n; i++) {
      const at = 12 + i * 16;
      if (v.getUint32(at) !== 0x636d6170) continue;
      const cmap = v.getUint32(at + 8);
      for (let k = 0, m = v.getUint16(cmap + 2); k < m; k++) {
        const t = cmap + v.getUint32(cmap + 8 + k * 8), kind = v.getUint16(t);
        if (kind === 4) {
          const seg = v.getUint16(t + 6) / 2;
          for (let s = 0; s < seg; s++) {
            const end = v.getUint16(t + 14 + s * 2), start = v.getUint16(t + 16 + seg * 2 + s * 2);
            const delta = v.getUint16(t + 16 + seg * 4 + s * 2), ro = t + 16 + seg * 6 + s * 2, range = v.getUint16(ro);
            for (let c = start; c <= end && c < 0xffff; c++) if (range ? v.getUint16(ro + range + (c - start) * 2) : (c + delta) & 0xffff) has.add(c);
          }
        } else if (kind === 12) {
          for (let s = 0, g = v.getUint32(t + 12); s < g; s++) for (let c = v.getUint32(t + 16 + s * 12), e = v.getUint32(t + 20 + s * 12); c <= e; c++) has.add(c);
        }
      }
    }
    return has;
  }

  /**
   * Loads a font once. Afterwards font.has = its characters (null: couldn't be loaded), font.cap = how high its capitals are, per em,
   * and font.slant = how far it leans by itself, as x per y.
   */
  function ready(font) {
    font.loading ??= (async () => {
      try {
        const file = await (await fetch("/fonts/" + font.file)).arrayBuffer(), has = charsIn(file);
        font.family = "Lettering " + font.name;
        self.fonts.add(await new FontFace(font.family, file, font.weight ? { weight: "100 900" } : {}).load());
        const g = canvas(1, 1).getContext("2d");
        g.font = write(font, 200);
        const m = g.measureText("HEX");
        font.cap = clamp(m.actualBoundingBoxAscent / 200, 0.3, 1.2);
        const w = 640, h = 72, c = canvas(w, h).getContext("2d", { willReadFrequently: true });
        c.font = write(font, 40 / font.cap);
        c.fillText("HANDLE THE MINUTE FRIEND", 20, 54, 600);
        const lean = leanOf([{ m: c.getImageData(0, 0, w, h).data.filter((_, i) => i % 4 === 3), w, h }]);
        font.slant = Math.abs(lean) < 0.04 ? 0 : lean;
        font.has = has;
      } catch {
        font.has = null;
        font.cap = 0.7;
        font.slant = 0;
      }
    })();
    return font.loading;
  }
  const write = (font, px) => `${font.weight ?? "normal"} ${px}px ${font.family ? `"${font.family}", ` : ""}"Comic Neue", "Noto Sans", sans-serif`;
  /** Whether a font has the letters of a text; a heart or a star may come from another. */
  const covers = (font, text) => font.has && [...text].every((c) => !/[\p{L}\p{N}¿¡?!.,]/u.test(c) || font.has.has(c.codePointAt(0)));

  // ---------------------------------------------------------------- pixels

  /** The highest (or lowest) value within r of each pixel, along rows then columns: of 2, 4, 8... in a row, then of two such stretches. */
  function spread(a, w, h, r, high) {
    const flip = high ? 0 : 255, W = w + 2 * r, tall = h + 2 * r, out = new Uint8Array(w * h);
    let top = 1;
    while (top * 2 <= 2 * r + 1) top *= 2;
    const rest = 2 * r + 1 - top, row = new Uint8Array(W), all = new Uint8Array(w * tall);
    // The lowest is the highest of the values turned round; outside the picture counts as nothing.
    for (let y = 0; y < h; y++) {
      row.fill(0);
      for (let x = 0, i = y * w; x < w; x++) row[x + r] = a[i + x] ^ flip;
      for (let s = 1; s < top; s *= 2) for (let x = 0; x < W - s; x++) { const v = row[x + s]; if (v > row[x]) row[x] = v; }
      for (let x = 0, o = (y + r) * w; x < w; x++) { const v = row[x], u = row[x + rest]; all[o + x] = u > v ? u : v; }
    }
    for (let s = 1; s < top; s *= 2) for (let i = 0, n = all.length - s * w, k = s * w; i < n; i++) { const v = all[i + k]; if (v > all[i]) all[i] = v; }
    for (let i = 0, k = rest * w; i < out.length; i++) { const v = all[i], u = all[i + k]; out[i] = (u > v ? u : v) ^ flip; }
    return out;
  }

  /** How much each pixel stands out from what is behind it: the page without strokes thinner than 2r, less the page. */
  function strokes(v, w, h, r, dark) {
    const back = spread(spread(v, w, h, r, dark), w, h, r, !dark);
    for (let i = 0; i < v.length; i++) back[i] = dark ? back[i] - v[i] : v[i] - back[i];
    return back;
  }

  /** How far each pixel is from the nearest marked one, up to `most`. */
  function distance(mask, w, h, most) {
    const d = new Float32Array(w * h);
    for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 0 : most;
    for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) if (d[i]) {
      let v = d[i];
      if (x) v = Math.min(v, d[i - 1] + 1);
      if (y) { v = Math.min(v, d[i - w] + 1); if (x) v = Math.min(v, d[i - w - 1] + 1.41); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 1.41); }
      d[i] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1, i = y * w + x; x >= 0; x--, i--) if (d[i]) {
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < h - 1) { v = Math.min(v, d[i + w] + 1); if (x < w - 1) v = Math.min(v, d[i + w + 1] + 1.41); if (x) v = Math.min(v, d[i + w - 1] + 1.41); }
      d[i] = v;
    }
    return d;
  }

  /**
   * Fills the pixels marked in `hole` from what is around them: averages at half the size, again and again, then back.
   * Pixels marked in `shun` (outlines that stay) are left alone, and don't bleed into the filling either.
   */
  function heal(d, w, h, hole, shun) {
    let level = { w, h, v: new Float32Array(w * h * 4) };
    for (let i = 0, o = 0; i < w * h; i++, o += 4) if (!hole[i] && !shun?.[i]) { level.v[o] = d[o]; level.v[o + 1] = d[o + 1]; level.v[o + 2] = d[o + 2]; level.v[o + 3] = 1; }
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
        const fx = clamp(x / 2 - 0.25, 0, b.w - 1), fy = clamp(y / 2 - 0.25, 0, b.h - 1);
        const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(b.w - 1, x0 + 1), y1 = Math.min(b.h - 1, y0 + 1), u = fx - x0, v = fy - y0;
        const p = (y0 * b.w + x0) * 4, q = (y0 * b.w + x1) * 4, r = (y1 * b.w + x0) * 4, s = (y1 * b.w + x1) * 4;
        for (let c = 0; c < 3; c++) a.v[i + c] = (b.v[p + c] * (1 - u) + b.v[q + c] * u) * (1 - v) + (b.v[r + c] * (1 - u) + b.v[s + c] * u) * v;
        a.v[i + 3] = 1;
      }
    }
    const v = levels[0].v;
    for (let i = 0, o = 0; i < w * h; i++, o += 4) if (hole[i]) { d[o] = v[o]; d[o + 1] = v[o + 1]; d[o + 2] = v[o + 2]; }
  }

  /** The value below which a share `q` of the numbers in a byte array lies, looking only where `where` is set. */
  function quantile(a, q, where) {
    const n = new Uint32Array(256);
    let all = 0;
    for (let i = 0; i < a.length; i++) if (!where || where[i]) { n[a[i]]++; all++; }
    let v = 0;
    for (let sum = n[0]; v < 255 && sum < all * q; ) sum += n[++v];
    return v;
  }

  /** The middle value of each channel over the pixels listed. */
  function middle(d, list) {
    if (!list.length) return null;
    return [0, 1, 2].map((c) => { const v = Uint8Array.from(list, (i) => d[i * 4 + c]).sort(); return v[v.length >> 1]; });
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
      const g = canvas(w, h).getContext("2d", { willReadFrequently: true });
      g.imageSmoothingQuality = "high";
      g.drawImage(page, b[0], b[1], bw, bh, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data, edge = Math.max(1, Math.round(Math.min(w, h) * 0.1));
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

  // ---------------------------------------------------------------- the old text's shape: font, slant, weight

  const CAP = 34, TALL = 64; // a line is looked at with letters about this high, in a strip this high
  const BOX = 28; // words are compared at this height

  /** One line set level in a strip TALL high, as shades along the direction in which its colours differ most. */
  function strip(page, line) {
    const tilt = line.tilt, lh = height(line), k = CAP / (lh * 0.74), lw = tilt?.w ?? line[2] - line[0];
    const w = Math.ceil(clamp(lw * k + 16, 24, 1400)), W = page.canvas.width, H = page.canvas.height;
    // Only this part of the page is copied: a picture of the whole page would take as much memory again.
    const e = lh * 0.6, X = clamp(Math.floor(line[0] - e), 0, W - 1), Y = clamp(Math.floor(line[1] - e), 0, H - 1);
    const cw = Math.min(W, Math.ceil(line[2] + e)) - X, ch = Math.min(H, Math.ceil(line[3] + e)) - Y, part = sheet(0, cw, ch);
    part.putImageData(page.getImageData(X, Y, cw, ch), 0, 0);
    const g = sheet(1, w, TALL);
    g.save();
    g.imageSmoothingQuality = "high";
    g.translate(w / 2, TALL / 2);
    g.scale(k, k);
    if (tilt) g.rotate(-tilt.a);
    g.drawImage(part.canvas, 0, 0, cw, ch, X - (tilt?.x ?? (line[0] + line[2]) / 2), Y - (tilt?.y ?? (line[1] + line[3]) / 2), cw, ch);
    g.restore();
    const d = g.getImageData(0, 0, w, TALL).data, n = w * TALL, v = new Uint8Array(n);
    // Only the direction: letters are told from what is behind them by their lightness nearly always, but red on green isn't.
    const a = [0, 0, 0], m = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) a[c] += d[i * 4 + c] / n;
    for (let i = 0; i < n; i += 2) {
      const r = d[i * 4] - a[0], e = d[i * 4 + 1] - a[1], b = d[i * 4 + 2] - a[2];
      m[0] += r * r; m[1] += r * e; m[2] += r * b; m[3] += e * e; m[4] += e * b; m[5] += b * b;
    }
    let x = [0.3, 0.59, 0.11];
    for (let j = 0; j < 12; j++) {
      const y = [m[0] * x[0] + m[1] * x[1] + m[2] * x[2], m[1] * x[0] + m[3] * x[1] + m[4] * x[2], m[2] * x[0] + m[4] * x[1] + m[5] * x[2]], s = Math.hypot(...y) || 1;
      x = y.map((q) => q / s);
    }
    if (light(x) < 0) x = x.map((q) => -q);
    // Mostly along lightness: that alone, so that shades of two texts can be compared.
    if (light(x) > 0.35) x = [0.3, 0.59, 0.11];
    const low = x.reduce((s, q) => s + Math.min(0, q) * 255, 0), high = x.reduce((s, q) => s + Math.max(0, q) * 255, 0);
    for (let i = 0; i < n; i++) v[i] = ((d[i * 4] * x[0] + d[i * 4 + 1] * x[1] + d[i * 4 + 2] * x[2] - low) / (high - low)) * 255;
    return { w, v };
  }

  /** The letters of a strip, 0..255, drawn darker or lighter than what is right around them. */
  function inked(s, dark) {
    const h = strokes(s.v, s.w, TALL, 9, dark);
    const w = s.w, top = quantile(h.subarray(12 * w, (TALL - 12) * w), 0.96);
    if (top < 28) return null;
    // Without the soft edge, and without a faint glow.
    for (let i = 0; i < h.length; i++) h[i] = clamp(((h[i] * 255) / top - 70) * 1.7, 0, 255);
    // What reaches the margin is the next line, the bubble's outline or the page beyond a glow, not this line.
    const stack = [];
    const out = (i) => { if (h[i] > 20) { h[i] = 0; stack.push(i); } else h[i] = 0; };
    for (let x = 0; x < w; x++) for (let y = 0; y < 6; y++) { out(y * w + x); out((TALL - 1 - y) * w + x); }
    while (stack.length) {
      const i = stack.pop(), x = i % w;
      if (x && h[i - 1]) out(i - 1);
      if (x < w - 1 && h[i + 1]) out(i + 1);
      if (i >= w && h[i - w]) out(i - w);
      if (i < h.length - w && h[i + w]) out(i + w);
    }
    return h;
  }

  /**
   * How much of the edge of some letters has the other shade next to it, 0..1. Letters with an outline have it all round; the outline,
   * when it is taken for the letters, has the letters on one side and the page on the other.
   */
  function wrapped(m, other, w) {
    const a = distance(m.map((v) => (v > 130 ? 1 : 0)), w, TALL, 9), b = distance(other.map((v) => (v > 90 ? 1 : 0)), w, TALL, 9);
    let n = 0, near = 0;
    for (let i = 0; i < a.length; i++) if (a[i] >= 1 && a[i] <= 2.5) { n++; if (b[i] <= 1.5) near++; }
    return n ? near / n : 0;
  }

  /** The lean at which upright strokes stand up best, as x per y (0.2 = italics), over some masks of letters. */
  function leanOf(masks) {
    const seen = new Map(), score = (k) => {
      if (seen.has(k)) return seen.get(k);
      const s = k * 0.05;
      let sum = 0;
      for (const { m, w, h } of masks) {
        // Every other row says enough.
        const cols = new Float32Array(w + h * 2);
        for (let y = 0; y < h; y += 2) {
          const o = h / 2 + s * (y - h / 2), a = Math.floor(o), f = o - a;
          for (let x = a, i = y * w, end = i + w; i < end; x++, i++) { const v = m[i]; if (v > 60) { cols[x] += v * (1 - f); cols[x + 1] += v * f; } }
        }
        // Over three columns: at no lean at all the columns are sharper than at any other, which would always win.
        for (let x = 3; x < cols.length; x++) sum += (cols[x] + cols[x - 1] - cols[x - 2] - cols[x - 3]) ** 2;
      }
      seen.set(k, sum);
      return sum;
    };
    let b = 0;
    for (let k = -4; k <= 14; k += 2) if (score(k) > score(b)) b = k;
    b = [b, b - 1, b + 1].reduce((p, k) => (score(k) > score(p) ? k : p));
    const l = score(b - 1), r = score(b + 1), bend = l - 2 * score(b) + r;
    return (b + (bend ? clamp((0.5 * (l - r)) / bend, -0.5, 0.5) : 0)) * 0.05;
  }

  /** A mask with its lean taken out. */
  function upright(m, w, h, lean) {
    if (Math.abs(lean) < 0.02) return m;
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = -lean * (y - h / 2), a = Math.floor(o), f = o - a;
      for (let x = Math.max(0, -a); x < w - 1 - Math.max(0, a); x++) out[y * w + x] = m[y * w + x + a] * (1 - f) + m[y * w + x + a + 1] * f;
    }
    return out;
  }

  /** The box round the ink of a mask, between columns a and b; specks don't count. */
  function bounds(m, w, h, a, b) {
    const rows = new Float32Array(h), cols = new Float32Array(b - a);
    for (let y = 0; y < h; y++) for (let x = a; x < b; x++) { const v = m[y * w + x]; if (v > 70) { rows[y] += v; cols[x - a] += v; } }
    const ends = (s, least) => { let i = 0, j = s.length - 1; while (i < j && s[i] < least) i++; while (j > i && s[j] < least) j--; return [i, j + 1]; };
    const [y0, y1] = ends(rows, Math.max(...rows) * 0.06), [x0, x1] = ends(cols, 200);
    return [a + x0, y0, a + x1, y1];
  }

  /** Part of a mask scaled to w x BOX, a little blurred, and how much of it is ink. */
  function shape(m, mw, mh, [x0, y0, x1, y1], w) {
    const o = new Float32Array(w * BOX), b = new Float32Array(w * BOX), sx = (x1 - x0) / w, sy = (y1 - y0) / BOX, at = new Int32Array(w * 2);
    let ink = 0;
    // Four looks per pixel are enough of an average: words come at about this size.
    for (let x = 0; x < w * 2; x++) at[x] = Math.min(mw - 1, (x0 + (x / 2 + 0.25) * sx) | 0);
    for (let y = 0; y < BOX; y++) {
      const p = Math.min(mh - 1, (y0 + (y + 0.25) * sy) | 0) * mw, q = Math.min(mh - 1, (y0 + (y + 0.75) * sy) | 0) * mw;
      for (let x = 0; x < w; x++) { const l = at[x * 2], r = at[x * 2 + 1], v = (m[p + l] + m[p + r] + m[q + l] + m[q + r]) / 4; o[y * w + x] = v; ink += v; }
    }
    for (let y = 0, i = 0; y < BOX; y++) {
      const u = y ? -w : 0, e = y < BOX - 1 ? w : 0;
      for (let x = 0; x < w; x++, i++) b[i] = o[i] * 0.4 + (o[x ? i - 1 : i] + o[x < w - 1 ? i + 1 : i] + o[i + u] + o[i + e]) * 0.15;
    }
    return { b, w, ink: ink / (w * BOX * 255) };
  }

  /**
   * How alike two shapes of the same word are, -1..1. The letters of two fonts are not equally wide, so the word is compared in
   * upright slices, each of which may lie a little to the left or right of where it should.
   */
  function alike(p, q) {
    const w = p.w, n = Math.max(1, Math.round(w / 14)), reach = Math.max(1, Math.round(Math.min(w * 0.06, 5)));
    let sum = 0, all = 0;
    for (let k = 0; k < n; k++) {
      const a = Math.round((k * w) / n), b = Math.round(((k + 1) * w) / n), c = (b - a) * BOX;
      let pp = 0, ps = 0;
      for (let y = 0; y < BOX; y++) for (let i = y * w + a, e = y * w + b; i < e; i++) { const u = p.b[i]; pp += u * u; ps += u; }
      const spare = pp - (ps * ps) / c, at = (s) => {
        let pq = 0, qq = 0, qs = 0;
        const x0 = Math.max(a, -s), x1 = Math.min(b, w - s);
        for (let y = 0; y < BOX; y++) for (let i = y * w + x0, e = y * w + x1; i < e; i++) { const v = q.b[i + s]; pq += p.b[i] * v; qq += v * v; qs += v; }
        return (pq - (ps * qs) / c) / (Math.sqrt(spare * (qq - (qs * qs) / c)) || 1) - 0.01 * Math.abs(s);
      };
      // Every other place, then the two beside the best.
      let best = -1, by = 0;
      for (let s = -reach; s <= reach; s += 2) { const r = at(s); if (r > best) { best = r; by = s; } }
      for (const s of [by - 1, by + 1]) if (Math.abs(s) <= reach) best = Math.max(best, at(s));
      const weight = ps / c + 20;
      sum += best * weight;
      all += weight;
    }
    return sum / all;
  }

  /** Where the words of a line are: its widest gaps. null when there are not as many as the line has spaces. */
  function wordsAt(m, w, h, words) {
    const cols = new Uint32Array(w), gaps = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] > 90) cols[x]++;
    let from = 0, to = w;
    while (from < w && cols[from] < 2) from++;
    while (to > from && cols[to - 1] < 2) to--;
    for (let x = from, s = -1; x <= to; x++) {
      if (x < to && cols[x] < 2) { if (s < 0) s = x; } else if (s >= 0) { gaps.push([s, x]); s = -1; }
    }
    gaps.sort((a, b) => b[1] - b[0] - a[1] + a[0]);
    const cut = gaps.slice(0, words.length - 1);
    if (cut.length < words.length - 1) return null;
    // The narrowest gap between words against the widest between letters: too close and the cuts are a guess.
    const least = cut.at(-1), next = gaps[words.length - 1];
    if (least && next && least[1] - least[0] < (next[1] - next[0]) * 1.15) return null;
    cut.sort((a, b) => a[0] - b[0]);
    return words.map((word, i) => ({ word, a: i ? cut[i - 1][1] : from, b: i < cut.length ? cut[i][0] : to }));
  }

  /** The lines with what they say, those found in pieces ("THE PHANTOM", "SWORD") put together. */
  function whole(t) {
    const out = [];
    t.lines.forEach((b, i) => {
      // A speck read as ":" is no part of the line.
      if (!/[\p{L}\d]/u.test(t.reads?.[i] ?? "")) return;
      const read = (t.reads?.[i] ?? "").trim(), say = t.capitals || /\p{Ll}\p{Lu}/u.test(read) ? read.toUpperCase() : read, last = out.at(-1), a = last?.b, h = height(b);
      if (a && !a.tilt && !b.tilt && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.6 * h && b[0] > a[0] && b[0] - a[2] < h * 1.5) {
        out[out.length - 1] = { b: [a[0], Math.min(a[1], b[1]), b[2], Math.max(a[3], b[3])], say: last.say + " " + say };
      } else out.push({ b, say });
    });
    return out;
  }

  /** When most lines of a text run askew, all do: the ones the reader found level get the others' angle and height. */
  function straighten(t) {
    const askew = t.lines.filter((b) => b.tilt), level = t.lines.filter((b) => !b.tilt && !column(b) && b[2] - b[0] > 2 * height(b));
    if (!level.length || askew.length < 2 || askew.length < level.length) return;
    const mean = (f) => askew.reduce((s, b) => s + f(b.tilt), 0) / askew.length, a = mean((q) => q.a), h = mean((q) => q.h);
    if (askew.some((b) => Math.abs(b.tilt.a - a) > 0.06)) return;
    for (const b of level) b.tilt = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, w: b[2] - b[0], h: Math.min(h, b[3] - b[1]), a };
    t.tilt = a;
    t.size = (t.lines.reduce((s, b) => s + height(b), 0) / t.lines.length) * 0.74;
  }

  /**
   * How the old text was written: { dark, lean, weight, scores: Map(font -> how alike), sure }, from its longest lines, by writing what
   * they say in every font. null when they can't be read as Latin letters or are too faint.
   */
  async function written(page, t) {
    const lines = whole(t).filter(({ b, say }) => !column(b) && (say.match(/[\p{Script=Latin}\d]/gu) ?? []).length > 1 && !/[^\p{Script=Latin}\p{Script=Common}]/u.test(say));
    if (!lines.length) return null;
    // The longest lines say most.
    lines.sort((a, b) => b.say.length - a.say.length);
    lines.length = Math.min(lines.length, lines[0].say.length + (lines[1]?.say.length ?? 0) > 14 ? 2 : 3);
    const strips = lines.map((l) => ({ ...strip(page, l.b), say: l.say, inks: [] }));
    await ready(PLAIN);
    if (!PLAIN.has) return null;
    let reads = [];
    // Dark letters or light ones? Unless the likely one fits at once both are tried: a white glow round purple letters looks like
    // letters too, but not like the right ones.
    const likely = light(t.colour) > t.inkLight;
    for (const dark of [likely, !likely]) {
      for (const s of strips) s.inks[dark ? 0 : 1] = inked(s, dark);
      const masks = strips.map((s) => ({ m: s.inks[dark ? 0 : 1], w: s.w, h: TALL, say: s.say })).filter((s) => s.m);
      if (!masks.length) continue;
      const lean = leanOf(masks), words = [];
      for (const s of masks) {
        const m = upright(s.m, s.w, TALL, lean), say = s.say.split(/\s+/);
        for (const { word, a, b } of wordsAt(m, s.w, TALL, say) ?? wordsAt(m, s.w, TALL, [s.say]) ?? []) {
          const letters = (word.match(/[\p{L}\d]/gu) ?? []).length;
          if (letters < 2 || b - a < 12) continue;
          const box = bounds(m, s.w, TALL, a, b), tall = box[3] - box[1], long = box[2] - box[0];
          if (tall < CAP * 0.4 || long < 10) continue;
          words.push({ word, letters, aspect: long / tall, tall, m, w: s.w, box });
        }
      }
      if (!words.length) continue;
      words.sort((a, b) => b.letters - a.letters);
      words.length = Math.min(words.length, 5);
      for (const w of words) w.p = shape(w.m, w.w, TALL, w.box, clamp(Math.round(w.aspect * BOX), 10, 220));
      const plain = against(words, [PLAIN]).get(PLAIN);
      reads.push({ dark, lean, words, plain });
      if (plain.same > 0.47) break;
    }
    if (!reads.length) return null;
    reads.sort((a, b) => b.plain.same - a.plain.same);
    // Too close to tell by their shape: the letters are the ones with the other shade all round them.
    if (reads[1]) {
      // The dots of a printed grey, or the gaps between strokes, are never as much ink as letters are.
      const much = (dark) => { let c = 0, all = 0; for (const s of strips) { const m = s.inks[dark ? 0 : 1]; for (let i = 0; i < s.v.length; i++) { all++; if (m?.[i] > 200) c++; } } return c / all; };
      const a = much(reads[0].dark), b = much(reads[1].dark);
      if (Math.min(a, b) < 0.045 && Math.max(a, b) > Math.max(0.06, Math.min(a, b) * 1.8)) reads.splice(a < b ? 0 : 1, 1);
    }
    if (reads[1] && reads[1].plain.same > reads[0].plain.same - 0.12) {
      const both = strips.filter((s) => s.inks[0] && s.inks[1]), share = [0, 1].map((k) => both.reduce((q, s) => q + wrapped(s.inks[k], s.inks[1 - k], s.w), 0) / both.length);
      const k = share[0] > share[1] ? 0 : 1;
      // An outline has the letters along half of its edge at least; the dots of a printed grey are wrapped by chance.
      // And letters in the page's own colour are no letters but the gaps between some.
      let shade = 0, c = 0;
      for (const s of both) for (let i = 0; i < s.v.length; i++) if (s.inks[k][i] > 200) { shade += s.v[i]; c++; }
      if (share[k] > 0.67 && share[1 - k] > 0.5 && Math.abs(shade / c - light(t.colour)) > 25) reads = reads.filter((q) => q.dark === !k);
    }
    // The other shade only when it is close: then the other fonts decide.
    if (reads[1] && reads[1].plain.same < reads[0].plain.same - 0.15) reads.length = 1;
    const done = (r) => {
      const letters = r.words.reduce((s, w) => s + w.letters, 0);
      return { dark: r.dark, lean: r.lean, scores: r.scores, letters, tall: r.words.reduce((s, w) => s + w.tall * w.letters, 0) / letters };
    };
    await Promise.all(FONTS.map(ready));
    const comic = FONTS.filter((f) => f.has && f.like === "comic"), top = (m, some) => Math.max(...some.map((f) => m.get(f)?.score ?? -1));
    for (const r of reads) {
      // All fonts on the two longest words. Only where another may do better than the comic ones, as in few bubbles, the likely ones on more.
      const first = against(r.words.slice(0, 2), FONTS.filter((f) => f.has && !(f.small && t.capitals))), others = [...first.keys()].filter((f) => f.like !== "comic").sort((a, b) => first.get(b).score - first.get(a).score);
      r.scores = r.words.length < 3 ? first : against(r.words, top(first, others) > top(first, comic) - 0.03 ? [...comic, ...others.slice(0, 4)] : comic);
      r.best = top(r.scores, FONTS);
    }
    reads.sort((a, b) => b.best - a.best);
    return done(reads[0]);
  }

  const HIGH = 72; // the letters of the fonts are kept in pictures this high, their capitals 40

  /** The letters of a text in each font, stood upright, as pictures: font.letters = Map(letter -> { m, w, wide: how far on the next one is }). */
  function draws(words, fonts) {
    const W = 1600, chars = new Set(words.flatMap((w) => [...w.word])), jobs = [];
    let x = 0, y = 0;
    for (const font of fonts) {
      font.letters ??= new Map();
      for (const c of chars) if (!font.letters.has(c)) jobs.push({ font, c });
    }
    if (!jobs.length) return;
    const probe = sheet(2, 1, 1);
    for (const j of jobs) {
      probe.font = write(j.font, 40 / j.font.cap);
      j.wide = probe.measureText(j.c).width;
      j.w = Math.ceil(j.wide) + 32; // some reach over their neighbours
      if (x + j.w > W) { x = 0; y += HIGH; }
      j.x = x; j.y = y;
      x += j.w;
    }
    const g = sheet(2, W, y + HIGH);
    for (const j of jobs) {
      g.save();
      g.beginPath();
      g.rect(j.x, j.y, j.w, HIGH);
      g.clip();
      g.font = write(j.font, 40 / j.font.cap);
      g.transform(1, 0, j.font.slant, 1, j.x + 16, j.y + 54);
      g.fillText(j.c, 0, 0);
      g.restore();
    }
    const d = g.getImageData(0, 0, W, y + HIGH).data;
    for (const j of jobs) {
      const m = new Uint8Array(j.w * HIGH);
      for (let r = 0; r < HIGH; r++) for (let c = 0; c < j.w; c++) m[r * j.w + c] = d[((j.y + r) * W + j.x + c) * 4 + 3];
      j.font.letters.set(j.c, { m, w: j.w, wide: j.wide });
    }
  }

  /** A word put together from a font's letters. */
  function spell(font, word) {
    const list = [...word].map((c) => font.letters.get(c)), w = Math.ceil(list.reduce((s, l) => s + l.wide, 0)) + 33, m = new Uint8Array(w * HIGH);
    let at = 0;
    for (const l of list) {
      const x = Math.round(at);
      for (let y = 0; y < HIGH; y++) for (let c = 0, i = y * l.w, o = y * w + x; c < l.w && x + c < w; c++, i++, o++) if (l.m[i] > m[o]) m[o] = l.m[i];
      at += l.wide;
    }
    return { m, w, box: bounds(m, w, HIGH, 0, w) };
  }

  /** The words in each font: Map(font -> { same: how alike the shapes are, wide + heavy: ln of the old letters' over the font's, score }). */
  function against(words, fonts) {
    draws(words, fonts);
    const out = new Map();
    for (const font of fonts) {
      let same = 0, wide = 0, heavy = 0, all = 0;
      for (const w of words) {
        const k = spell(font, w.word), [x0, y0, x1, y1] = k.box, q = shape(k.m, k.w, HIGH, k.box, w.p.w);
        same += alike(w.p, q) * w.letters;
        wide += Math.log(w.aspect / Math.max(0.1, (x1 - x0) / Math.max(1, y1 - y0))) * w.letters;
        heavy += Math.log(w.p.ink / Math.max(0.01, q.ink)) * w.letters;
        all += w.letters;
      }
      same /= all; wide /= all; heavy /= all;
      out.set(font, { same, wide, heavy, score: same - (wide < 0 ? 0.17 : 0.35) * Math.abs(wide) - 0.2 * Math.abs(heavy) - 0.6 * Math.max(0, Math.abs(heavy) - 0.3) });
    }
    return out;
  }

  // ---------------------------------------------------------------- the old text's colours, and taking it off the page

  /**
   * Takes a text's letters off the page, with their outline and glow, and leaves the rest: the bubble's outline, art, a second text.
   * Letters are what stands out from its surroundings and lies in the lines' boxes; an outline or a drawing goes on outside them.
   * Returns { flat (one colour behind it), fill, stops, across, ring } in the old text's colours; look = from written(), or null.
   */
  function erase(g, t, look) {
    const W = g.canvas.width, H = g.canvas.height, e = Math.max(2, t.size * 0.14), m = Math.ceil(t.size * 1.3) + 3;
    const X = Math.max(0, Math.floor(t.text[0] - m)), Y = Math.max(0, Math.floor(t.text[1] - m));
    const w = Math.min(W, Math.ceil(t.text[2] + m)) - X, h = Math.min(H, Math.ceil(t.text[3] + m)) - Y;
    const image = g.getImageData(X, Y, w, h), d = image.data, n = w * h;
    const zone = new Uint8Array(n), core = new Uint8Array(n), lum = new Uint8Array(n);
    const mark = (to, [a, b, c, f], tilt, by, v) => {
      for (let y = Math.max(0, Math.round(b - Y)); y < Math.min(h, f - Y); y++) for (let x = Math.max(0, Math.round(a - X)); x < Math.min(w, c - X); x++) {
        if (tilt) {
          const u = x + X - tilt.x, v = y + Y - tilt.y, s = Math.sin(tilt.a), k = Math.cos(tilt.a);
          if (Math.abs(u * k + v * s) > tilt.w / 2 + by || Math.abs(v * k - u * s) > tilt.h / 2 + by) continue;
        }
        to[y * w + x] = v;
      }
    };
    t.lines.forEach((b, i) => {
      const s = height(b) * 0.16;
      mark(zone, [b[0] - e, b[1] - e, b[2] + e, b[3] + e], b.tilt, e, Math.min(255, i + 1));
      mark(core, [b[0] + s, b[1] + s, b[2] - s, b[3] - s], b.tilt, -s, 1);
    });
    const [ba, bb, bc, bf] = t.bubble ?? [], round = (x, y) => !t.bubble || ((x - (ba + bc) / 2) / (bc - ba)) ** 2 + ((y - (bb + bf) / 2) / (bf - bb)) ** 2 < 0.16;
    // Black on white or white on black and nothing else, as most bubbles are: that takes none of the looking closer below.
    const simple = ((c) => {
      const end = light(c) > 128 ? 0 : 255;
      if (Math.max(...c) - Math.min(...c) > 24 || Math.abs(light(c) - end) < 200 || (look && look.dark !== !end)) return false;
      let ink = 0, soft = 0, other = 0, all = 0, marks = 0, around = 0;
      for (let y = 0, i = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, i++, o += 4) {
        const l = far(d, o, c);
        if (zone[i]) {
          all++;
          if (l < 60) continue;
          const a = d[o], b = d[o + 1], e = d[o + 2];
          if (Math.max(a, b, e) - Math.min(a, b, e) > 45) other++;
          else if (Math.abs(b - end) < 60) ink++;
          else soft++;
        } else if (round(x + X, y + Y)) { around++; if (l > 60) marks++; }
      }
      if (ink <= 30 || other >= all * 0.004 + 2 || marks > around * (t.bubble ? 0.2 : 0.02)) return false;
      if (soft < ink * 0.9) return true;
      // Much grey: the edges of small letters, or a grey glow, which goes on further than a pixel or two.
      const full = (i) => Math.abs(d[i * 4 + 1] - end) < 60;
      let edge = 0;
      for (let i = 2 * w; i < n - 2 * w; i++) if (zone[i] && far(d, i * 4, c) >= 60 && !full(i) && (full(i - 1) || full(i + 1) || full(i - w) || full(i + w) || full(i - 2) || full(i + 2) || full(i - 2 * w) || full(i + 2 * w))) edge++;
      return edge > soft * 0.85;
    })(t.colour);
    if (simple) {
      const mark2 = new Uint8Array(n);
      for (let i = 0; i < n; i++) mark2[i] = far(d, i * 4, t.colour) > 45 ? 1 : 0;
      const { paint, keep } = sort(mark2, true), gone = spread(paint, w, h, 1 + Math.max(1, Math.round(t.size * 0.07)), true), stay = spread(keep, w, h, 1, true);
      for (let i = 0, o = 0; i < n; i++, o += 4) if (paint[i] || ((zone[i] || gone[i]) && !stay[i])) { d[o] = t.colour[0]; d[o + 1] = t.colour[1]; d[o + 2] = t.colour[2]; }
      g.putImageData(image, X, Y);
      return { flat: true, fill: light(t.colour) > 128 ? [0, 0, 0] : [255, 255, 255], ring: null, stops: null, on: t.colour };
    }
    for (let i = 0; i < n; i++) lum[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
    const dark = look?.dark ?? light(t.colour) > t.inkLight, r = Math.max(2, Math.round(t.size * 0.26));
    const hat = strokes(lum, w, h, r, dark), flatLight = light(t.colour);
    let same = 0, all = 0;
    for (let i = 0; i < n; i++) if (zone[i]) { all++; if (Math.abs(lum[i] + (dark ? hat[i] : -hat[i]) - flatLight) < 16) same++; }
    let flat = same > all * 0.93;
    // Letters as light as what is behind them (red on green): told apart by colour, on a plain background only.
    const strong = Math.max(24, quantile(hat, 0.93, zone)), byColour = flat && strong < 60;
    const mark2 = new Uint8Array(n);
    for (let i = 0; i < n; i++) mark2[i] = hat[i] > Math.max(20, strong * 0.22) || (byColour && far(d, i * 4, t.colour) > 60) ? 1 : 0;
    // Dark letters with a glow on a dark page: the page is dark next to the glow too, but it is the page.
    if (flat && !byColour) {
      const top = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (zone[i] && hat[i] > strong * 0.85) top[i] = 1;
      const beyond = (l) => (dark ? flatLight - l : l - flatLight);
      if (beyond(quantile(lum, 0.5, top)) > 25) for (let i = 0; i < n; i++) if (beyond(lum[i]) < 10) mark2[i] = 0;
    }
    if (!flat) {
      // A glow fills the gaps between the letters: what counts is the colour beyond it.
      const some = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (zone[i]) some[i] = mark2[i];
      const off = distance(some, w, h, m);
      let c = 0, k = 0, c2 = 0, k2 = 0;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const o = off[i] / t.size, is = far(d, i * 4, t.colour) < 40;
        if (o > 0.4 && o < 1 && round(x + X, y + Y)) { c++; if (is) k++; }
        // A small bubble with a ragged edge: plain at least close around the letters.
        if (o > 0.25 && o < 0.5 && zone[i]) { c2++; if (is) k2++; }
      }
      if ((c > t.size * t.size && k > c * 0.93) || (t.bubble && c2 > t.size * t.size * 0.5 && k2 > c2 * 0.9)) flat = true;
    } else {
      // As much around the text as in it: a printed grey (screentone) with a light rim round the letters, not a plain colour.
      // In a bubble only its inside counts, not the outline.
      let marks = 0, around = 0;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (!zone[i] && round(x + X, y + Y)) { around++; if (mark2[i] || far(d, i * 4, t.colour) > 60) marks++; }
      if (marks > around * (t.bubble ? 0.2 : 0.12)) flat = false;
    }
    const { paint, keep, wing } = sort(mark2, flat), stack = new Int32Array(n);
    // The body of the letters, without their soft edge. Against the strongest letters nearby: one end of the text may be paler.
    const body = new Uint8Array(n), local = spread(hat.map((v, i) => (paint[i] ? v : 0)), w, h, Math.max(3, Math.round(t.size * 0.6)), true);
    let count = 0;
    for (let i = 0; i < n; i++) if (paint[i] && ((hat[i] > local[i] * 0.62 && hat[i] > strong * (flat ? 0.3 : 0.52)) || (byColour && far(d, i * 4, t.colour) > 90))) { body[i] = 1; count++; }
    if (flat && count > 60) split(d, w, h, body, t.colour);
    const near = distance(body, w, h, m), out = { flat, dark, ring: null, fill: null, stops: null };
    // What stays, with its soft edge.
    const shun = spread(keep, w, h, 1, true);
    for (let i = 0; i < n; i++) if (paint[i] || near[i] < 1.5) shun[i] = 0;

    let reach = 1.5 + Math.max(1, t.size * 0.07);
    if (count > 20) {
      // What would be behind the letters if nothing around them belonged to them.
      const wide = clamp(t.size * 0.75, 5, m - 3), back = new Uint8ClampedArray(d), hole = new Uint8Array(n);
      if (flat) for (let i = 0; i < n; i++) { back[i * 4] = t.colour[0]; back[i * 4 + 1] = t.colour[1]; back[i * 4 + 2] = t.colour[2]; }
      else {
        for (let i = 0; i < n; i++) hole[i] = near[i] <= wide && !shun[i] ? 1 : 0;
        heal(back, w, h, hole, shun);
      }
      colours(out, t, d, w, h, X, Y, zone, body, hat, local);
      // On art the page itself can look like a wide glow: not further than a real one goes.
      if (out.fill) reach = Math.max(reach, Math.min(rim(out, t, d, w, h, body, near, shun, back, wide), flat ? wide : Math.max(5, t.size * 0.3)));
    }
    const hole = new Uint8Array(n);
    // Strokes fainter than the body, such as thin ends and commas.
    const more = distance(paint, w, h, 99), soft = out.ring && !flat ? reach : 1.5 + Math.max(1, t.size * 0.07);
    for (let i = 0; i < n; i++) if (more[i] < soft && !shun[i]) hole[i] = 1;
    // In a plain bubble there is nothing around the letters but what is left of their edges.
    // What isn't the bubble's colour further out is its outline or the page beyond, and must not run into the filling.
    if (flat) {
      const other = (i) => !shun[i] && !paint[i] && near[i] > reach && far(d, i * 4, t.colour) > 45;
      let size = 0;
      for (let i = 0; i < n; i++) if (!zone[i] && !wing[i] && near[i] > reach + 1 && other(i)) { shun[i] = 1; stack[size++] = i; }
      // From there inwards as far as it goes: what is left of a letter doesn't reach outside.
      while (size) {
        const i = stack[--size], x = i % w;
        for (const q of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (q >= 0 && q < n && other(q)) { shun[q] = 1; stack[size++] = q; }
      }
      reach = Math.max(reach, t.size * 0.45);
    }
    for (let i = 0; i < n; i++) if (near[i] <= reach && !shun[i]) hole[i] = 1;
    let off = 0, rest = 0;
    for (let i = 0; i < n; i++) if (near[i] > reach && near[i] < reach + t.size * 0.5 && !keep[i] && !shun[i]) { rest++; off += far(d, i * 4, t.colour); }
    if (flat && off < rest * 6) {
      // A plain bubble: everything in the boxes that isn't an outline goes, with the grey specks JPEG leaves around letters.
      off = rest = 0;
      for (let i = 0; i < n; i++) if (zone[i] && !hole[i] && !shun[i]) { rest++; off += far(d, i * 4, t.colour); }
      if (off < rest * 12) for (let i = 0; i < n; i++) if (zone[i] && !shun[i]) hole[i] = 1;
      for (let i = 0; i < n; i++) if (hole[i]) { d[i * 4] = t.colour[0]; d[i * 4 + 1] = t.colour[1]; d[i * 4 + 2] = t.colour[2]; }
    } else {
      // What is left of a dark outline, or a dark line close by, must not run over a light page.
      const c = out.ring && !out.ring.soft && apart(out.ring.colour, t.colour) > 250 ? out.ring.colour : null;
      if (c) for (let i = 0; i < n; i++) if (!hole[i] && near[i] < t.size && far(d, i * 4, c) < 150) shun[i] = 1;
      const grain = texture(d, w, h, hole, near, t.size);
      // On a printed grey a light patch would stay round the letters: their rim goes to its last bit, and the dots around count in
      // the colour as much as what is between them.
      if (grain) for (let i = 0; i < n; i++) { if (near[i] < t.size * 0.35) hole[i] = 1; shun[i] = 0; }
      out.grain = !!grain;
      heal(d, w, h, hole, shun);
      if (grain) for (let i = 0, o = 0; i < n; i++, o += 4) if (hole[i]) { const v = grain[i]; d[o] += v; d[o + 1] += v; d[o + 2] += v; }
    }
    g.putImageData(image, X, Y);
    out.on = t.colour;
    if (!flat) { const list = []; for (let i = 0; i < n; i += 3) if (zone[i]) list.push(i); out.on = middle(d, list) ?? t.colour; }
    return out;

    /** Tells the letters (paint) from the outline and the art (keep) among the marked pixels, by how much of each blot lies in the lines. */
    function sort(mark2, flat) {
      // Dots and marks at the end of a line often lie outside its box: "BUT" "...".
      const wing = new Uint8Array(n);
      if (flat) for (const b of t.lines) if (!b.tilt && !column(b)) {
        // Only as far as the bubble goes, felt along the upper half of the line, where there are no dots.
        const free = (x, dir) => Math.max(...[0.3, 0.5].map((k) => {
          const y = clamp(Math.round(b[1] + (b[3] - b[1]) * k - Y), 0, h - 1);
          let go = 0;
          for (let p = Math.round(x - X); go < t.size * 2.4 && p >= 0 && p < w && far(d, (y * w + p) * 4, t.colour) < 60; p += dir) go++;
          return go;
        }));
        mark(wing, [b[0] - free(b[0], -1), b[1], b[2] + free(b[2], 1), b[3]], null, 0, 1);
      }
      const paint = new Uint8Array(n), keep = new Uint8Array(n), stack = new Int32Array(n);
      const tiny = Math.max(6, t.size * t.size * 0.018), specks = [];
      let outside = 0, area = 0;
      for (let i = 0; i < n; i++) if (zone[i]) area++;
      for (let s = 0; s < n; s++) {
        if (mark2[s] !== 1) continue;
        let size = 0, inside = 0, beside = 0, edge = false, x0 = w, x1 = 0, y0 = h, y1 = 0;
        stack[size++] = s;
        mark2[s] = 2;
        for (let k = 0; k < size; k++) {
          const p = stack[k], x = p % w, y = (p / w) | 0;
          if (zone[p]) inside++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (wing[p]) beside++;
          if (!x || !y || x === w - 1 || y === h - 1) edge = true;
          for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
            const nx = x + b, ny = y + a, q = ny * w + nx;
            if (nx >= 0 && ny >= 0 && nx < w && ny < h && mark2[q] === 1) { mark2[q] = 2; stack[size++] = q; }
          }
        }
        // Dots of a printed grey aren't letters; whether they are that shows once all are counted.
        if (!flat && size < tiny) {
          if (inside === size) specks.push(stack.slice(0, size));
          else if (!inside) outside++;
          continue;
        }
        // The gap between a text and the panel's edge is as thin as a stroke, but no letter is that long.
        const gap = x1 - x0 > t.size * 3 && y1 - y0 < t.size * 0.5;
        const letters = !gap && inside >= size * (edge ? 0.93 : 0.7) || (!gap && !edge && size > 3 && beside === size && size < t.size * t.size * 0.4);
        // Letters that touch the outline: only their middle goes, the outline stays.
        for (let k = 0; k < size; k++) { const p = stack[k]; if (letters || (!gap && inside > size * 0.12 && core[p])) paint[p] = 1; else if (size > 6) keep[p] = 1; }
      }
      if (outside / (n - area + 1) < (specks.length / area) * 0.25) for (const k of specks) for (const p of k) paint[p] = 1;
      return { paint, keep, wing };
    }
  }

  /**
   * Printed greys, hatching and noise go on under the letters: how much lighter or darker than its surroundings each pixel of the hole
   * should be, taken from the rows above and below the text. null where the page around is smooth, or a drawing that can't be guessed.
   */
  function texture(d, w, h, hole, near, size) {
    const n = w * h, r = Math.max(3, Math.round(size * 0.35)), ok = new Uint8Array(n), fine = new Float32Array(n);
    // Not right beside the letters: that is their rim or their soft edge.
    for (let i = 0; i < n; i++) ok[i] = !hole[i] && near[i] > size * 0.35 ? 1 : 0;
    // The mean around each pixel, from sums over all above and to the left of it.
    const W = w + 1, sum = new Float64Array(W * (h + 1)), count = new Int32Array(W * (h + 1));
    for (let y = 0, i = 0; y < h; y++) for (let x = 0, s = 0, c = 0; x < w; x++, i++) {
      if (ok[i]) { s += 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]; c++; }
      const o = (y + 1) * W + x + 1;
      sum[o] = sum[o - W] + s;
      count[o] = count[o - W] + c;
    }
    // How strong the grain is in each patch: about the same all over in a printed grey, here and there in a drawing.
    const step = Math.max(8, Math.round(size * 0.6)), across = Math.ceil(w / step), power = new Float64Array(across * Math.ceil(h / step)), parts = new Uint32Array(power.length);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (ok[i]) {
      const a = Math.max(0, x - r), b = Math.min(w, x + r + 1), c = Math.max(0, y - r) * W, e = Math.min(h, y + r + 1) * W;
      const v = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2] - (sum[e + b] - sum[c + b] - sum[e + a] + sum[c + a]) / (count[e + b] - count[c + b] - count[e + a] + count[c + a]);
      fine[i] = v;
      if (near[i] > size * 1.1) continue;
      const p = ((y / step) | 0) * across + ((x / step) | 0);
      power[p] += v * v;
      parts[p]++;
    }
    const levels = [...power].map((v, p) => (parts[p] > (step * step) / 4 ? Math.sqrt(v / parts[p]) : -1)).filter((v) => v >= 0).sort((a, b) => a - b);
    if (levels.length < 6) return null;
    const at = (q) => levels[Math.floor((levels.length - 1) * q)];
    if (at(0.5) < 9 || at(0.2) < at(0.5) * 0.7 || at(0.8) > at(0.5) * 1.33) return null;
    // The rows above or below the text that are free of it, whichever are more, again and again.
    const free = (y) => { let c = 0, all = 0; for (let x = Math.round(w * 0.15); x < w * 0.85; x += 2) { all++; c += ok[y * w + x]; } return c > all * 0.95; };
    let up = 0, down = h;
    while (up < h && free(up)) up++;
    while (down > up && free(down - 1)) down--;
    const from = up >= h - down ? 0 : down, tall = Math.max(up, h - down);
    if (tall < size * 0.35) return null;
    const out = new Float32Array(n);
    for (let y = 0, i = 0; y < h; y++) {
      const o = (from + (y % tall)) * w;
      for (let x = 0; x < w; x++, i++) out[i] = fine[o + x];
    }
    return out;
  }

  /** Black letters with a blue outline on white: both are dark, so both were taken for the letters. Leaves only the inner colour. */
  function split(d, w, h, body, back) {
    const deep = distance(body.map((v) => 1 - v), w, h, 9), n = w * h, outer = [], inner = [];
    for (let i = 0; i < n; i++) if (body[i]) { if (deep[i] > 2.5) inner.push(i); else if (deep[i] > 1.2) outer.push(i); }
    if (inner.length < 30 || outer.length < 30) return;
    // Inside there is a second colour that the edge hardly has, and that isn't just a stronger shade of the edge's.
    const edge = middle(d, outer), other = (i) => far(d, i * 4, edge) > 110, second = inner.filter(other);
    if (second.length < inner.length * 0.2 || outer.filter(other).length / outer.length > (second.length / inner.length) * 0.5) return;
    const a = middle(d, second), way = back.map((v, k) => v - a[k]), len = way.reduce((s, v) => s + v * v, 0) || 1;
    // A soft edge lies between the letter's colour and the page's; an outline is off that way.
    const k = clamp(way.reduce((s, v, j) => s + v * (edge[j] - a[j]), 0) / len, 0, 1);
    if (apart(edge, mix(a, back, k)) < 70 || apart(a, back) < apart(edge, back)) return;
    for (let i = 0; i < n; i++) if (body[i] && far(d, i * 4, a) > far(d, i * 4, edge)) body[i] = 0;
  }

  /** The colour of the letters: one, or a change from one side of the text to the other ("side"), from top to bottom ("block") or so in each "line". */
  function colours(out, t, d, w, h, X, Y, zone, body, hat, local) {
    const list = [];
    // Pixels with the body all around them; thin letters have none, then the strongest ones.
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) if (body[i] && zone[i] && body[i - 1] && body[i + 1] && body[i - w] && body[i + w] && hat[i] > local[i] * (out.flat ? 0.7 : 0.75)) list.push(i);
    if (list.length < 40) for (let i = 0; i < w * h; i++) if (body[i] && zone[i] && hat[i] > local[i] * 0.9) list.push(i);
    if (list.length < 8) return;
    out.fill = middle(d, list);
    if (list.length < 150) for (let i = 0; i < w * h; i++) if (body[i] && zone[i] && hat[i] > local[i] * 0.8) list.push(i);
    if (list.length < 100) return;
    const change = (parts, at) => {
      const bins = Array.from({ length: parts }, () => []);
      for (const i of list) bins[clamp(Math.floor(at(i) * parts), 0, parts - 1)].push(i);
      if (bins.some((b) => b.length < 9)) return null;
      const c = bins.map((b) => middle(d, b)), ends = apart(c[0], c.at(-1)), dir = c[0].map((v, k) => c.at(-1)[k] - v), len = Math.hypot(...dir) || 1;
      // On the way from one end to the other, and never far off that line.
      let last = -0.15, ok = true;
      for (const k of c) { const v = dir.reduce((s, q, j) => s + (q * (k[j] - c[0][j])) / len, 0) / len; if (v < last - 0.2) ok = false; last = Math.max(last, v); }
      // The same place must have the same colour, or it's just letters of many colours.
      let off = 0;
      bins.forEach((b, k) => { for (const i of b) off += far(d, i * 4, c[k]); });
      return ok && ends > 70 && off / list.length < ends * 0.6 ? { stops: [mix(c[0], c[1], -0.5), ...c.slice(1, -1), mix(c.at(-1), c.at(-2), -0.5)].map((k) => k.map((v) => clamp(v, 0, 255))), ends } : null; // a part's middle is half a step from its end
    };
    const x0 = t.text[0] - X, x1 = t.text[2] - X, tops = t.lines.map((b) => [b[1] - Y, b[3] - Y]);
    const side = change(5, (i) => ((i % w) - x0) / (x1 - x0));
    const down = t.lines.some((b) => b.tilt) ? null : change(3, (i) => { const [a, b] = tops[zone[i] - 1] ?? tops[0], p = (b - a) * 0.17; return (((i / w) | 0) - a - p) / (b - a - 2 * p); });
    const block = t.lines.length < 2 ? null : change(4, (i) => (((i / w) | 0) - (t.text[1] - Y)) / (t.text[3] - t.text[1]));
    const best = [[side, "side"], [down, "line"], [block, "block"]].filter((b) => b[0]).sort((a, b) => b[0].ends - a[0].ends)[0];
    if (best) { out.stops = best[0].stops; out.across = best[1]; }
  }

  /**
   * The outline, glow or shadow round the letters: what the page has there more than `back`, ring by ring outwards.
   * Sets out.ring = { colour, width, soft, dx, dy } and returns how far from the letters it can be seen.
   */
  function rim(out, t, d, w, h, body, near, shun, back, wide) {
    const most = Math.floor(wide), sum = Array.from({ length: most + 1 }, () => [0, 0, 0, 0, 0]);
    for (let i = 0, o = 0; i < w * h; i++, o += 4) {
      if (body[i] || shun[i] || near[i] > most) continue;
      const s = sum[Math.round(near[i])], a = d[o] - back[o], b = d[o + 1] - back[o + 1], c = d[o + 2] - back[o + 2];
      s[0] += a; s[1] += b; s[2] += c; s[3] += Math.abs(a) + Math.abs(b) + Math.abs(c); s[4]++;
    }
    const ring = sum.map(([a, b, c, all, k]) => (k > 12 ? { v: [a / k, b / k, c / k], much: (Math.abs(a) + Math.abs(b) + Math.abs(c)) / k, even: all ? (Math.abs(a) + Math.abs(b) + Math.abs(c)) / all : 0 } : { v: [0, 0, 0], much: 0, even: 0 }));
    if (!ring[2] || !ring[3]) return 0;
    // The strongest of the first rings: the first pixel or two are half letter.
    const at = ring[3].much > ring[2].much ? 3 : 2, r = ring[at];
    const behindIt = middle(back, listOf(body)), step = out.fill.map((v, k) => v - behindIt[k]), size = Math.hypot(...step) || 1, len = Math.hypot(...r.v) || 1;
    const along = r.v.reduce((s, v, k) => s + v * step[k], 0) / size / len, share = len / size;
    // The same colour as the letters, only weaker: a soft edge, unless it goes on for long.
    const on = ring[4]?.even > 0.9 ? ring[4].much : 0, soft = along > 0.94 && ((share < 0.3 && !(out.flat && on > 28)) || on < r.much * 0.45);
    if (r.much < 42 || r.even < 0.72 || soft) return 0;
    let half = at, end = at;
    while (half < most && ring[half + 1].much > r.much * 0.5 && ring[half + 1].even > 0.5) half++;
    while (end < most && ring[end + 1].much > Math.max(7, r.much * 0.06) && ring[end + 1].even > 0.4) end++;
    // Never fading: that's not a rim, it's a background read wrongly.
    if (half >= most - 1 && ring[most].much > r.much * 0.5) return 0;
    let full = at;
    while (full < half && ring[full + 1].much > r.much * 0.8) full++;
    out.ring = { colour: null, width: half, soft: half - full > 1.5 || (ring[half + 2]?.much ?? 0) > r.much * (out.flat ? 0.16 : 0.3), dx: 0, dy: 0, much: r.much };
    // Right at the letters a glow is stronger than where it was measured.
    out.ring.colour = behindIt.map((v, k) => clamp(v + r.v[k] * (out.ring.soft ? 1.45 : ring[at + 1].much < r.much * 0.8 ? 1.25 : 1), 0, 255));
    // On one side only: a shadow.
    const step2 = Math.max(2, Math.round(half * 0.8)), sides = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([dx, dy]) => {
      let s = 0, c = 0;
      for (let y = step2; y < h - step2; y += 2) for (let x = step2, i = y * w + step2; x < w - step2; x += 2, i += 2) {
        const q = i + dy * step2 * w + dx * step2;
        if (body[i] && near[q] >= 1.9 && !shun[q]) { s += far(d, q * 4, [back[q * 4], back[q * 4 + 1], back[q * 4 + 2]]); c++; }
      }
      return c > 8 ? s / c : 0;
    });
    let b = 0;
    for (let k = 1; k < 8; k++) if (sides[k] > sides[b]) b = k;
    if (sides[(b + 4) % 8] < sides[b] * 0.3 && sides[(b + 3) % 8] + sides[(b + 5) % 8] < sides[b] * 0.8) {
      const [dx, dy] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]][b];
      out.ring.dx = dx * step2; out.ring.dy = dy * step2;
    }
    return end + 1.5;

    function listOf(mask) { const l = []; for (let i = 0; i < mask.length; i += 3) if (mask[i]) l.push(i); return l; }
  }

  // ---------------------------------------------------------------- the space for the new text

  /** How far a text may go to each side of its middle, row by row, without touching an outline, art or another text. */
  function room(g, t, others, bubbles) {
    const W = g.canvas.width, H = g.canvas.height, [x0, y0, x1, y1] = t.text, tw = x1 - x0, th = y1 - y0, flat = t.look.flat;
    const near = t.bubble ?? (flat ? [x0 - tw * 0.16 - t.size, y0 - t.size * 1.6, x1 + tw * 0.16 + t.size, y1 + t.size * 1.6] : calm(g, t));
    const X = Math.max(0, Math.floor(Math.min(near[0], x0))), Y = Math.max(0, Math.floor(Math.min(near[1], y0)));
    const w = Math.min(W, Math.ceil(Math.max(near[2], x1))) - X, h = Math.min(H, Math.ceil(Math.max(near[3], y1))) - Y;
    const left = new Float32Array(h), right = new Float32Array(h);
    let cx = clamp((x0 + x1) / 2 - X, 0, w - 1);
    const cy = (y0 + y1) / 2 - Y, block = others.map((b) => [b[0] - X, b[1] - Y, b[2] - X, b[3] - Y]).filter((b) => b[2] > 0 && b[3] > 0 && b[0] < w && b[1] < h);
    if (flat) {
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
        const move = clamp((r - l) / 2, -t.size, t.size);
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
    // A text beside a bubble keeps off it, outline and all.
    if (!t.bubble) for (const [a, b, c, f] of bubbles) for (let y = Math.max(0, Math.floor(b - Y)); y < Math.min(h, f - Y); y++) {
      const v = (y + Y - (b + f) / 2) / ((f - b) / 2), r = ((c - a) / 2) * Math.sqrt(Math.max(0, 1 - v * v)) + t.size * 0.2, mx = (a + c) / 2 - X;
      // But where the old letters were there is room, whatever the bubble's box says: a tail makes that box larger than the bubble.
      const own = t.lines.filter((l) => y + Y >= l[1] && y + Y < l[3]), e = t.size * 0.3;
      if (mx > cx) right[y] = Math.min(right[y], Math.max(0, mx - r - cx, ...own.map((l) => l[2] - e - X - cx)));
      else left[y] = Math.min(left[y], Math.max(0, cx - mx - r, ...own.map((l) => cx + X - l[0] - e)));
    }
    if (!t.bubble) {
      // To the side where there is the most room, as when a bubble takes a corner.
      const a = Math.max(0, Math.round(y0 - Y)), b = Math.min(h, Math.round(y1 - Y)), most = Math.round(tw * 0.2);
      let best = 0, by = 0;
      for (let s = 0; Math.abs(s) <= most; s = s > 0 ? -s : 2 - s) {
        let sum = 0;
        for (let y = a; y < b; y++) sum += Math.max(0, Math.min(left[y] + s, right[y] - s));
        if (sum > best * 1.02) { best = sum; by = s; }
      }
      cx += by;
      for (let y = 0; y < h; y++) { left[y] += by; right[y] -= by; }
    }
    const half = Float32Array.from(left, (l, y) => Math.max(0, Math.min(l, right[y])));
    let mid = cy;
    if (t.bubble && flat) {
      // Likewise up and down: columns of Japanese often start at the top of a bubble.
      let a = clamp(Math.round(cy), 0, h - 1), b = a;
      while (a > 0 && half[a - 1] > t.size) a--;
      while (b < h - 1 && half[b + 1] > t.size) b++;
      mid = clamp((a + b) / 2, cy - t.size, cy + t.size);
    }
    return { cx: X + cx, cy: Y + mid, top: Y, half };
  }

  /** On art without a bubble: the old text's box and as much around it as is without edges, such as the rest of a see-through box. */
  function calm(g, t) {
    const W = g.canvas.width, H = g.canvas.height, [x0, y0, x1, y1] = t.text, m = Math.ceil(t.size * 1.6);
    const X = Math.max(0, Math.floor(x0 - m)), Y = Math.max(0, Math.floor(y0 - m)), w = Math.min(W, Math.ceil(x1 + m)) - X, h = Math.min(H, Math.ceil(y1 + m)) - Y;
    const d = g.getImageData(X, Y, w, h).data, at = (x, y) => { const i = (y * w + x) * 4; return 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; };
    const row = (y) => { let s = 0, c = 0; for (let x = Math.round(x0 - X); x < x1 - X; x += 2) { s += Math.abs(at(x, y) - at(x, y - 1)); c++; } return s / c; };
    const col = (x) => { let s = 0, c = 0; for (let y = Math.round(y0 - Y); y < y1 - Y; y += 2) { s += Math.abs(at(x, y) - at(x - 1, y)); c++; } return s / c; };
    const go = (f, from, to, by) => { let p = Math.round(from), q = p; while ((by > 0 ? q < to : q > to) && f(q) < 7) { p = q; q += by; } return p; };
    const l = go(col, x0 - X, 1, -1), r = go(col, x1 - X, w - 2, 1), u = go(row, y0 - Y, 1, -1), b = go(row, y1 - Y, h - 2, 1);
    const tw = x1 - x0, th = y1 - y0;
    // As far to one side as to the other: the text stays where it was.
    const dx = Math.max(tw * 0.1, Math.min(x0 - X - l, r - x1 + X)), dy = Math.max(th * 0.04, Math.min(y0 - Y - u, b - y1 + Y, t.size * 0.8));
    return [x0 - dx, y0 - dy, x1 + dx, y1 + dy];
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

  /**
   * The words in as many rows as there are widths, each row as full as the next; null when they don't fit.
   * Of all ways to break the text the one with the evenest rows, and no short word alone in a row if it can be helped.
   */
  function rowsIn(words, widths, wide) {
    const n = words.length, k = widths.length;
    if (n < k) return null;
    // cost[r][i]: the best way to have the first i words in r rows.
    let cost = new Float64Array(n + 1).fill(Infinity);
    cost[0] = 0;
    const from = [];
    for (let r = 0; r < k; r++) {
      const next = new Float64Array(n + 1).fill(Infinity), back = new Int32Array(n + 1);
      for (let i = r; i < n; i++) {
        if (cost[i] === Infinity) continue;
        let line = "";
        for (let j = i; j < n; j++) {
          line += words[j];
          const s = line.trim(), used = wide(s);
          if (used > widths[r]) break;
          const slack = 1 - used / widths[r], last = r === k - 1;
          let c = slack * slack * (last || !r ? 0.6 : 1);
          if (!last && /[^.!?…]$/.test(s) && /[.!?…]["”’)]? /.test(s) && !/[.!?…]["”’)]? .* /.test(s)) c += 0.05; // "ES? BASTANTE"
          if (j === i && k > 1 && n > k && [...s].length < 5) c += 0.2;
          if (cost[i] + c < next[j + 1]) { next[j + 1] = cost[i] + c; back[j + 1] = i; }
        }
      }
      cost = next;
      from.push(back);
    }
    if (cost[n] === Infinity) return null;
    const rows = [];
    for (let r = k - 1, j = n; r >= 0; r--) { const i = from[r][j]; rows.unshift(words.slice(i, j).join("").trim()); j = i; }
    return { rows, cost: cost[n] / k };
  }

  /**
   * How to set a text in its room: { rows, cap (height of the capitals), gap, squeeze }. As large as the old letters when that fits, or
   * else smaller, or a little narrower; a word is only cut in two when nothing else helps.
   */
  function fit(g, t, space, to) {
    const { font, cap: old, gapRatio } = t.look, letterWide = t.look.squeeze;
    const words = JOINED.test(to) ? [...new Intl.Segmenter(to, { granularity: "word" }).segment(t.out)].map((s) => s.segment) : t.out.split(/\s+/).filter(Boolean).map((w, i) => (i ? " " : "") + w);
    g.font = write(font, 100);
    const seen = new Map(), wide100 = (s) => { let v = seen.get(s); if (v === undefined) seen.set(s, (v = g.measureText(s).width / font.cap / 100)); return v; };
    const most = Math.max(7, old), least = Math.max(5, Math.min(most * 0.45, g.canvas.width / 130)), lean = Math.abs(t.look.lean);
    const widths = (n, cap, gap) => Array.from({ length: n }, (_, i) => {
      const y = space.cy - space.top + (i - (n - 1) / 2) * gap, a = Math.floor(y - cap * 0.55), b = Math.ceil(y + cap * 0.55);
      let half = a < 0 || b >= space.half.length ? 0 : 1e9;
      for (let k = Math.max(0, a); k <= b && half; k++) half = Math.min(half, space.half[k]);
      return 2 * (half - Math.max(3, cap * (0.55 + lean / 2)));
    });
    for (const [high, low, squeeze, cut] of [[1, 0.66, 1, 0], [0.9, 0.58, 0.88, 0], [0.8, 0.5, 0.9, 10], [0.66, least / most, 0.88, 0], [0.7, least / most, 0.88, 6]]) {
      let best = null;
      for (let k = high; k >= low - 0.001; k *= 0.95) {
        const cap = most * k, gap = cap * gapRatio, wide = (s) => wide100(s) * cap * squeeze * letterWide;
        // Growing smaller costs more than an uneven row.
        const price = Math.log(1 / k) * 0.9;
        if (best && price > best.price) break;
        for (let n = 1; (n - 1) * gap + cap <= space.half.length && n < 40; n++) {
          const ws = widths(n, cap, gap);
          if (Math.min(...ws) <= 0) { if (n > 3) break; continue; }
          let list = words;
          if (cut) {
            const room = Math.max(...ws);
            list = words.flatMap((s) => { const two = s.trim().length >= cut && wide(s.trim()) > room && broken(s.trim(), (p) => wide(p) <= room); return two ? [(s[0] === " " ? " " : "") + two[0], " " + two[1]] : [s]; });
          }
          const r = rowsIn(list, ws, wide);
          if (!r) continue;
          // About as wide and as high as the old text: a single row from side to side looks wrong where there were three.
          const long = Math.max(...r.rows.map(wide)), tall = (n - 1) * gap + cap;
          const cost = price + r.cost + 0.4 * Math.max(0, Math.log(long / (t.text[2] - t.text[0]) / 1.1)) + 0.1 * Math.max(0, Math.log(tall / (t.text[3] - t.text[1]) / 1.3));
          if (!best || cost < best.price) best = { rows: r.rows, cap, gap, squeeze: squeeze * letterWide, price: cost };
        }
      }
      if (best) return best;
    }
    return null;
  }

  // ---------------------------------------------------------------- the new text

  /** What the new text is drawn like, from what was seen of the old one; anything unsure or hard to read becomes plain. */
  function decide(t, seen, shaped, font) {
    const on = light(seen.on), plain = on > 120 ? [0, 0, 0] : [255, 255, 255];
    const s = shaped?.scores.get(font), grey = (c) => Math.max(...c) - Math.min(...c) < 45;
    const look = { font, flat: seen.flat, fill: seen.fill ?? plain, stops: seen.stops, across: seen.across, ring: seen.ring, lean: 0, squeeze: 1, bold: 0 };
    // Nearly black and nearly white are just that: JPEG and thin strokes make them greyer than they were.
    const snap = (c) => (grey(c) && light(c) < 75 ? [0, 0, 0] : grey(c) && light(c) > 190 ? [255, 255, 255] : c);
    look.fill = snap(look.fill);
    
    // A rim like the page behind it, where the letters are clear without: nothing to draw.
    if (look.ring && apart(look.ring.colour, seen.on) < 60 && (seen.flat || Math.abs(light(look.fill) - on) < 75)) look.ring = null;
    if (look.ring) look.ring = { ...look.ring, colour: look.ring.soft ? look.ring.colour : snap(look.ring.colour) };
    // What the letters must stand out from: their rim if there is a firm one, or else the page.
    const around = look.ring && (!look.ring.soft || look.ring.much > 200) ? light(look.ring.colour) : on;
    const clear = (c) => Math.abs(light(c) - around) >= 75 || (Math.abs(light(c) - on) >= 110 && Math.abs(around - on) >= 60) || (Math.abs(light(c) - around) >= 45 && apart(c, look.ring?.colour ?? t.colour) > 200);
    if (!(look.stops ?? [look.fill]).every(clear)) {
      look.stops = null;
      if (!clear(look.fill)) { look.fill = around > 120 ? [0, 0, 0] : [255, 255, 255]; }
    }
    if (!seen.flat && (!look.ring || Math.abs(light(look.ring.colour) - light(look.fill)) < 70)) {
      // On art or shades: a rim in the colour behind keeps it readable, or in black or white where that is too like the letters.
      const l = light(look.fill);
      look.ring = { colour: Math.abs(l - on) > 110 && !seen.grain ? seen.on : l > 120 ? [0, 0, 0] : [255, 255, 255], width: Math.max(1.5, t.size * 0.09), soft: false, dx: 0, dy: 0, much: 0, added: true };
    }
    // The capitals' height, from the strips when they were read.
    const lh = t.lines.reduce((a, b) => a + height(b), 0) / t.lines.length;
    look.cap = shaped ? clamp((shaped.tall / CAP) * lh * 0.74, lh * 0.45, lh * 0.95) : lh * 0.66;
    const mids = t.lines.map((b) => (b[1] + b[3]) / 2).sort((a, b) => a - b), steps = mids.slice(1).map((y, i) => y - mids[i]).filter((v) => v > lh * 0.5).sort((a, b) => a - b);
    look.gapRatio = steps.length && !t.lines.some(column) ? clamp(steps[steps.length >> 1] / look.cap, 1.42, 1.7) : 1.5;
    if (shaped) {
      look.lean = shaped.lean;
      if (s?.same > 0.42) {
        look.squeeze = clamp(Math.exp(s.wide * 0.8), 0.72, 1.12);
        look.bold = clamp(Math.exp(s.heavy) - 1.02, 0, 0.4) * 0.13;
      }
    }
    return look;
  }

  function letter(g, t, others, bubbles, to) {
    const space = room(g, t, others, bubbles), look = t.look;
    let best = fit(g, t, space, to);
    if (!t.bubble && bubbles.length) {
      // Beside a bubble a little lower or higher may be much roomier.
      const cy = space.cy;
      for (const d of [-1, -0.5, 0.5, 1]) {
        const it = fit(g, t, { ...space, cy: cy + d * t.size }, to);
        if (it && (!best || it.price + 0.05 * Math.abs(d) < best.price)) { best = { ...it, price: it.price + 0.05 * Math.abs(d) }; space.cy = cy + d * t.size; }
      }
    }
    if (!best) {
      // Nothing fits (a sliver of a bubble): the old text's box, whatever is in it.
      const [x0, y0, x1, y1] = t.text;
      space.half = new Float32Array(Math.ceil(y1 - y0 + 4 * t.size)).fill((x1 - x0) / 2 + t.size * 0.4);
      space.cx = (x0 + x1) / 2;
      space.cy = (y0 + y1) / 2;
      space.top = space.cy - space.half.length / 2;
      best = fit(g, t, space, to) ?? { rows: [t.out], cap: Math.max(5, look.cap * 0.45), gap: look.cap * 0.7, squeeze: 0.8 };
    }
    const { rows, cap, gap, squeeze } = best, px = cap / look.font.cap, k = cap / look.cap, ring = look.ring;
    g.save();
    g.translate(space.cx, space.cy);
    if (t.tilt) g.rotate(t.tilt);
    // The font leans by itself already.
    g.transform(squeeze, 0, -(look.lean - look.font.slant), 1, 0, 0);
    g.font = write(look.font, px);
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.lineJoin = "round";
    const half = Math.max(...rows.map((r) => g.measureText(r).width)) / 2;
    const put = (how) => rows.forEach((r, i) => {
      const y = (i - (rows.length - 1) / 2) * gap + cap / 2;
      // The skew is about the middle of the text: each row back to its place.
      g.save();
      g.translate(((look.lean - look.font.slant) * (y - cap / 2)) / squeeze, y);
      how(r, y);
      g.restore();
    });
    const tall = (rows.length - 1) * gap + cap;
    const paintOf = (y) => {
      if (!look.stops) return css(look.fill);
      const p = look.across === "side" ? g.createLinearGradient(-half, 0, half, 0) : look.across === "line" ? g.createLinearGradient(0, -cap, 0, 0) : g.createLinearGradient(0, -tall / 2 - y, 0, tall / 2 - y);
      look.stops.forEach((c, i) => p.addColorStop(i / (look.stops.length - 1), css(c)));
      return p;
    };
    if (ring) {
      const wide = Math.max(1, Math.min(ring.width, t.size * 0.22) * k);
      if (ring.dx || ring.dy) {
        g.save();
        g.shadowColor = css(ring.colour);
        g.shadowOffsetX = ring.dx * k;
        g.shadowOffsetY = ring.dy * k;
        g.shadowBlur = ring.soft ? wide : 0;
        g.fillStyle = css(look.fill);
        put((r) => g.fillText(r, 0, 0));
        g.restore();
      } else if (ring.soft) {
        g.save();
        g.shadowColor = css(ring.colour);
        g.shadowBlur = wide * 1.3;
        g.fillStyle = g.strokeStyle = css(ring.colour);
        g.lineWidth = wide * 1.1;
        put((r) => { g.strokeText(r, 0, 0); if (ring.much > 250) g.strokeText(r, 0, 0); });
        g.restore();
      } else {
        g.strokeStyle = css(ring.colour);
        g.lineWidth = wide * 2;
        put((r) => g.strokeText(r, 0, 0));
      }
    }
    g.lineWidth = look.bold * px;
    put((r, y) => {
      g.fillStyle = g.strokeStyle = paintOf(y);
      if (look.bold > 0.004) g.strokeText(r, 0, 0);
      g.fillText(r, 0, 0);
    });
    g.restore();
  }

  // ---------------------------------------------------------------- the page

  const CLEAR = 0.08; // another font must be this much more like the old letters than the plain one

  /**
   * Chooses each text's font. The plain ones all get the same comic font, the one that suits most of the page; for the others
   * near ties go to what the page has most of, so that fonts don't change from bubble to bubble. Evens out the lean too.
   */
  function agree(all) {
    const read = all.filter((a) => a.shaped), votes = new Map(), comic = new Map();
    const score = (a, f) => a.shaped.scores.get(f)?.score ?? -1;
    for (const a of read) {
      const plain = Math.max(...FONTS.filter((f) => f.like === "comic").map((f) => score(a, f)));
      // Small handwriting never matches well: there it is enough that nothing else comes near.
      a.able = [...a.shaped.scores].filter(([f, s]) => f.like !== "comic" && (s.same > 0.45 || (s.same > 0.33 && s.score > plain + 0.15)) && Math.abs(s.wide) < 0.7 && s.score > plain + (a.shaped.letters < 9 ? 2.5 : 1) * CLEAR && covers(f, a.t.out)).sort((x, y) => y[1].score - x[1].score);
      if (a.able.length) votes.set(a.able[0][0], (votes.get(a.able[0][0]) ?? 0) + a.shaped.letters);
      else for (const [f, s] of a.shaped.scores) if (f.like === "comic") comic.set(f, (comic.get(f) ?? 0) + (s.score - 0.3 * Math.abs(s.heavy)) * Math.min(20, a.shaped.letters));
    }
    // After the comic fonts any that has the letters: only Patrick Hand and Anton know Vietnamese.
    const plain = [...comic].sort((x, y) => y[1] - x[1]).map(([f]) => f);
    for (const f of [PLAIN, ...FONTS.filter((f) => f.like === "comic" || f.like === "hand"), ...FONTS]) if (!plain.includes(f)) plain.push(f);
    for (const a of all) {
      a.font = plain.find((f) => covers(f, a.t.out)) ?? PLAIN;
      // Heavier or lighter than the rest of the page: the comic font that is so too.
      const heavy = (f) => Math.abs(a.shaped?.scores.get(f)?.heavy ?? 0);
      for (const f of plain) if (f.like === "comic" && covers(f, a.t.out) && a.shaped?.scores.get(f)?.same > 0.42 && heavy(a.font) > 0.12 && heavy(f) < heavy(a.font) - 0.1 && score(a, f) > score(a, a.font) - 0.1) a.font = f;
      if (a.able?.length) {
        a.font = a.able[0][0];
        // Of two of one kind the one that is as heavy as the old letters.
        for (const [f, s] of a.able.slice(1)) if (f.like === a.font.like && s.score > a.able[0][1].score - 0.06 && Math.abs(s.heavy) < Math.abs(a.shaped.scores.get(a.font).heavy) - 0.1) a.font = f;
        // A word or two can look like anything: another font only if the page has it elsewhere.
        if (a.shaped.letters < 6 && votes.get(a.font) <= a.shaped.letters) a.font = plain.find((f) => covers(f, a.t.out)) ?? PLAIN;
        else if (!a.font.small) for (const [f, s] of a.able) if (s.score > a.able[0][1].score - (f.like === a.able[0][0].like ? 0.07 : 0.035) && votes.get(f) > (votes.get(a.font) ?? 0)) a.font = f;
      }
    }
    for (const { shaped } of read) {
      // Leaning back is a scribble, not a style; and few letters say little about a small slant.
      if (shaped.lean < (shaped.letters < 4 ? 0.16 : 0.09)) shaped.lean = 0;
      shaped.lean = Math.min(shaped.lean, 0.5);
    }
  }

  /** Takes the old texts off the page and writes the new ones. g = the page's canvas. */
  async function redraw(g, good, texts, to) {
    const all = [];
    for (const t of good) {
      straighten(t);
      all.push({ t, shaped: await written(g, t).catch(() => null) });
    }
    await ready(PLAIN);
    if (good.some((t) => !covers(PLAIN, t.out))) await Promise.all(FONTS.map(ready));
    agree(all);
    for (const a of all) a.seen = erase(g, a.t, a.shaped);
    for (const a of all) a.t.look = decide(a.t, a.seen, a.shaped, a.font);
    for (const a of all) letter(g, a.t, texts.filter((o) => o !== a.t).flatMap((o) => o.lines), texts.filter((o) => o !== a.t && o.bubble).map((o) => o.bubble), to);
    return all;
  }

  return { behind, redraw, FONTS };
})();
