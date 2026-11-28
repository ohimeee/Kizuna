// iPhone preview without a Mac: runs the UI with a fake backend (src/lib/dev/mockTauri.ts) in
// Playwright's WebKit with an iPhone profile and saves screenshots.
//   npm run preview:ios [-- /library /browse ...]   -> preview-out/<device>-<page>.png
// Playwright is a global npm package here, so run through NODE_PATH="$(npm root -g)".
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { webkit, devices } = require("playwright");

const PORT = 1431;
const pages = process.argv.slice(2).length ? process.argv.slice(2) : ["/library", "/updates", "/history", "/browse", "/more"];
const deviceNames = ["iPhone 15", "iPhone SE"];
const out = path.resolve("preview-out");
mkdirSync(out, { recursive: true });

const vite = spawn("npx", ["vite", "dev", "--port", String(PORT), "--strictPort"], {
  env: { ...process.env, VITE_MOCK_IPC: "1" },
  shell: true,
  stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("vite did not start")), 60_000);
  vite.stdout.on("data", (d) => {
    if (String(d).includes("Local:")) {
      clearTimeout(t);
      resolve();
    }
  });
});

const browser = await webkit.launch();
try {
  for (const name of deviceNames) {
    const ctx = await browser.newContext({ ...devices[name] });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`[${name}] page error: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && console.log(`[${name}] console: ${m.text()}`));
    for (const p of pages) {
      await page.goto(`http://localhost:${PORT}${p}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(1500); // splash fade
      const file = path.join(out, `${name.replace(/\s+/g, "")}-${p.replace(/\W+/g, "_").replace(/^_|_$/g, "") || "root"}.png`);
      await page.screenshot({ path: file });
      console.log("saved", file);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(vite.pid), "/T", "/F"]);
  else vite.kill();
}
