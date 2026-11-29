// Manga reader touch test: swipes, pinches and taps with synthetic touches in Playwright WebKit
// (iPhone 15 profile, fake backend). Prints PASS/FAIL per check; screenshots go to preview-out/.
//   NODE_PATH="$(npm root -g)" node scripts/test-manga-gestures.mjs
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { webkit, devices } = require("playwright");
import { mkdirSync } from "node:fs";
const out = process.argv[2] ?? "preview-out";
mkdirSync(out, { recursive: true });
const PORT = 1433;
const vite = spawn(`npx vite dev --port ${PORT} --strictPort`, { env: { ...process.env, VITE_MOCK_IPC: "1" }, shell: true, stdio: "ignore" });
const results = [];
let b;
const check = (name, ok, info = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${name} ${info}`); };

// In-page helpers: placeholder images for kimg:// pages, and touch synthesis.
const setup = () => {
  const svg = (n, h) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 ${h}"><rect width="800" height="${h}" fill="hsl(${n * 45} 40% 70%)"/><text x="400" y="${h / 2}" font-size="120" text-anchor="middle">${n}</text></svg>`)}`;
  const fix = () => document.querySelectorAll("img.page").forEach((img) => {
    if (img.src.startsWith("kimg")) {
      const n = Number(decodeURIComponent(img.src).match(/\/p\/(\d+)/)?.[1] ?? 0) + 1;
      img.src = svg(n, 1200);
    }
  });
  new MutationObserver(fix).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  fix();
  let id = 0;
  const target = () => document.querySelector(".stage");
  // desktop WebKit can't construct Touch: plain events carrying touch-like lists
  const mk = (pts) => pts.map((p, i) => ({ identifier: p.id ?? i, target: target(), clientX: p.x, clientY: p.y }));
  const fire = (type, pts, ended = []) => {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    const touches = type === "touchend" ? [] : mk(pts);
    Object.defineProperty(ev, "touches", { value: touches });
    Object.defineProperty(ev, "changedTouches", { value: mk(ended.length ? ended : pts) });
    target().dispatchEvent(ev);
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__t = {
    async swipe(x0, y0, x1, y1, steps = 8, ms = 120) {
      fire("touchstart", [{ x: x0, y: y0 }]);
      for (let i = 1; i <= steps; i++) { await wait(ms / steps); fire("touchmove", [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps }]); }
      fire("touchend", [{ x: x1, y: y1 }]);
    },
    async tap(x, y) { fire("touchstart", [{ x, y }]); await wait(40); fire("touchend", [{ x, y }]); },
    async pinch(cx, cy, d0, d1, steps = 8) {
      const pts = (d) => [{ id: 0, x: cx - d / 2, y: cy }, { id: 1, x: cx + d / 2, y: cy }];
      fire("touchstart", pts(d0));
      for (let i = 1; i <= steps; i++) { await wait(16); fire("touchmove", pts(d0 + ((d1 - d0) * i) / steps)); }
      fire("touchend", [], pts(d1));
    },
  };
};

try {
  for (;;) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  b = await webkit.launch();
  const ctx = await b.newContext({ ...devices["iPhone 15"] });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push("PAGE ERROR " + e.message));
  const counter = () => p.locator(".counter").innerText();
  const wrapT = () => p.evaluate(() => document.querySelector(".page-wrap")?.style.transform ?? "");

  // ---- paged (L→R): set via the mock settings before load
  await p.addInitScript(() => { window.__mockSettings = { mangaReaderMode: "paged-ltr" }; });
  await p.goto(`http://localhost:${PORT}/manga-reader/4001`, { waitUntil: "load", timeout: 90000 });
  await p.waitForFunction(() => !document.getElementById("splash"), null, { timeout: 15000 }).catch(() => {});
  await p.waitForSelector(".counter", { timeout: 15000 });
  await p.evaluate(setup);
  await p.waitForTimeout(500);
  const mode = await p.evaluate(() => (document.querySelector(".stage.paged") ? "paged" : "webtoon"));
  check("starts in paged mode", mode === "paged", mode);
  await p.screenshot({ path: `${out}/manga-paged-1.png` });

  await p.evaluate(() => window.__t.swipe(320, 400, 80, 400));
  await p.waitForTimeout(600);
  check("swipe left turns forward", (await counter()) === "2 / 8", await counter());
  await p.evaluate(() => window.__t.swipe(80, 400, 320, 400));
  await p.waitForTimeout(600);
  check("swipe right turns back", (await counter()) === "1 / 8", await counter());
  await p.evaluate(() => window.__t.swipe(200, 400, 170, 400, 6, 400)); // short slow nudge
  await p.waitForTimeout(500);
  check("short nudge snaps back", (await counter()) === "1 / 8" && /translate\(0px/.test(await wrapT()), await wrapT());

  await p.evaluate(() => window.__t.pinch(196, 420, 100, 260));
  await p.waitForTimeout(400);
  const t1 = await wrapT();
  const s1 = Number(t1.match(/scale\(([\d.]+)\)/)?.[1]);
  check("pinch zooms in", s1 > 2, t1);
  await p.screenshot({ path: `${out}/manga-paged-pinch.png` });
  await p.evaluate(() => window.__t.swipe(200, 400, 100, 300));
  await p.waitForTimeout(400);
  check("drag while zoomed pans, doesn't turn", (await counter()) === "1 / 8" && (await wrapT()) !== t1, await wrapT());
  await p.evaluate(async () => { await window.__t.tap(196, 400); await new Promise((r) => setTimeout(r, 120)); await window.__t.tap(196, 400); });
  await p.waitForTimeout(500);
  check("double tap resets zoom", /scale\(1\)/.test(await wrapT()), await wrapT());
  await p.evaluate(async () => { await window.__t.tap(100, 300); await new Promise((r) => setTimeout(r, 120)); await window.__t.tap(100, 300); });
  await p.waitForTimeout(500);
  check("double tap zooms to 2.5", /scale\(2\.5\)/.test(await wrapT()), await wrapT());
  await p.evaluate(async () => { await window.__t.tap(196, 400); await new Promise((r) => setTimeout(r, 120)); await window.__t.tap(196, 400); });
  await p.waitForTimeout(500);
  await p.evaluate(() => window.__t.tap(196, 400));
  await p.waitForTimeout(600);
  check("single tap in the middle shows the bars", await p.locator(".chrome.top").isVisible());
  await p.screenshot({ path: `${out}/manga-paged-chrome.png` });
  await p.evaluate(() => window.__t.tap(196, 400));
  await p.waitForTimeout(600);
  await p.evaluate(() => window.__t.tap(370, 400));
  await p.waitForTimeout(600);
  check("tap right third turns forward", (await counter()) === "2 / 8", await counter());

  // ---- webtoon
  await p.addInitScript(() => { window.__mockSettings = { mangaReaderMode: "webtoon" }; });
  await p.goto(`http://localhost:${PORT}/manga-reader/4001`, { waitUntil: "load" });
  await p.waitForSelector(".strip", { timeout: 15000 });
  await p.evaluate(setup);
  await p.waitForTimeout(800);
  const w0 = await p.evaluate(() => document.querySelector(".strip").getBoundingClientRect().width);
  await p.evaluate(() => window.__t.pinch(196, 400, 100, 200));
  await p.waitForTimeout(500);
  const w1 = await p.evaluate(() => document.querySelector(".strip").getBoundingClientRect().width);
  check("webtoon pinch widens the strip", w1 > w0 * 1.6, `${w0} -> ${w1}`);
  const tr = await p.evaluate(() => document.querySelector(".strip").style.transform);
  check("live transform cleared after pinch", tr === "", tr);
  await p.screenshot({ path: `${out}/manga-webtoon-zoomed.png` });
  await p.evaluate(async () => { await window.__t.tap(196, 400); await new Promise((r) => setTimeout(r, 120)); await window.__t.tap(196, 400); });
  await p.waitForTimeout(700);
  const w2 = await p.evaluate(() => document.querySelector(".strip").getBoundingClientRect().width);
  check("webtoon double tap goes back to 1x", Math.abs(w2 - w0) < 2, `${w2}`);
  await p.evaluate(async () => { await window.__t.tap(196, 400); await new Promise((r) => setTimeout(r, 120)); await window.__t.tap(196, 400); });
  await p.waitForTimeout(700);
  const w3 = await p.evaluate(() => document.querySelector(".strip").getBoundingClientRect().width);
  check("webtoon double tap zooms to 2x", Math.abs(w3 - w0 * 2) < 4, `${w3}`);
  await b.close();
} catch (e) {
  results.push("ERROR " + e.message);
} finally {
  await b?.close().catch(() => {});
  execSync(`taskkill /pid ${vite.pid} /T /F`, { stdio: "ignore" });
  console.log(results.join("\n"));
  if (results.some((r) => !r.startsWith("PASS"))) process.exitCode = 1;
}
