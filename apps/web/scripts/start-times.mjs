/* global window, document, requestAnimationFrame */
// How long the app takes to open, on a first and on a later start.
//
//   node apps/web/scripts/start-times.mjs [--new <dist>] [--base <dist>] [--first 5] [--pairs 20]
//                                         [--path /]
//
// Without --base it measures the first start of one build. With --base it also loads the two
// builds in turn for the later start and prints the median of the differences (new minus base).
// Run it once with the same build in both places: if that median is over 15 ms, the machine is
// too busy for the numbers to say anything.
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { loadavg } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const here = fileURLToPath(new URL("../dist", import.meta.url));
const { values: opt } = parseArgs({
  options: {
    new: { type: "string", default: here },
    base: { type: "string" },
    first: { type: "string", default: "5" },
    pairs: { type: "string", default: "20" },
    path: { type: "string", default: "/" },
  },
});

const SIZES = [
  { name: "phone", width: 412, height: 915 },
  { name: "computer", width: 1440, height: 900 },
];
const SPEEDS = [
  { name: "normal", rate: 1 },
  { name: "slow", rate: 4 },
];
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

/** The build as deploy/nginx.conf.template serves it: /assets for a year, the rest asked again. */
async function serve(dist) {
  const root = resolve(dist);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    let file = join(root, path);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory())
      file = join(root, "index.html");
    const asset = path.startsWith("/assets/");
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Cache-Control": asset ? "public, max-age=31536000, immutable" : "no-cache",
    });
    res.end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { root, url: `http://localhost:${server.address().port}`, close: () => server.close() };
}

/** Runs in the page before its own scripts: a person's browser, and a clock on what shows. */
function watch() {
  Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
  const seen = { frames: [], content: 0, gone: 0 };
  window.startTimes = seen;
  const frame = () => {
    const now = performance.now();
    seen.frames.push(now);
    if (!seen.content && document.getElementById("root")?.firstElementChild) seen.content = now;
    if (seen.content && !seen.gone && !document.getElementById("boot")) seen.gone = now;
    if (!seen.gone) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

async function load(context, url, rate) {
  const page = await context.newPage();
  const files = new Set();
  page.on("requestfinished", (r) => files.add(new URL(r.url()).pathname));
  if (rate > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  }
  await page.goto(url + opt.path);
  await page.waitForFunction(() => window.startTimes.gone > 0, null, { timeout: 60_000 });
  const got = await page.evaluate(() => {
    const { frames, content, gone } = window.startTimes;
    const from = window.__vuurtorenBootAt ?? 0;
    const drawing = frames.filter((t) => t >= from && t <= from + 1550);
    const gaps = drawing.slice(1).map((t, i) => t - drawing[i]);
    const paint = performance.getEntriesByName("first-paint")[0]?.startTime ?? 0;
    return { first: paint, content, gone, gap: Math.max(0, ...gaps) };
  });
  return { page, got, files };
}

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const ms = (n) => `${Math.round(n)}`.padStart(5);
const load1 = () => loadavg()[0].toFixed(1);

/** What a start loads before the app is on screen, gzip. */
function size(root, files) {
  let total = 0;
  for (const f of files) {
    const file = join(root, f === "/" ? "index.html" : f);
    if (!existsSync(file) || statSync(file).isDirectory()) continue;
    const body = readFileSync(file);
    total += /\.(webp|png|woff2)$/.test(file) ? body.length : gzipSync(body).length;
  }
  return total / 1024;
}

const newer = await serve(opt.new);
const older = opt.base ? await serve(opt.base) : undefined;
const browser = await chromium.launch();
try {
  for (const s of SIZES)
    for (const { name, rate } of SPEEDS) {
      const viewport = { width: s.width, height: s.height };
      console.log(`\n${s.name} ${s.width} x ${s.height}, ${name}`);
      console.log("  first start (ms)      paint content  gone  longest gap   load");
      for (const [label, site] of [
        ["base", older],
        ["new", newer],
      ]) {
        if (!site) continue;
        const runs = [];
        for (let i = 0; i < Number(opt.first); i++) {
          const context = await browser.newContext({ viewport });
          await context.addInitScript(watch);
          const { got, files } = await load(context, site.url, rate);
          runs.push({ ...got, kb: size(site.root, files) });
          await context.close();
        }
        const of = (k) => median(runs.map((r) => r[k]));
        const gaps = runs.map((r) => Math.round(r.gap)).join(" ");
        console.log(
          `  ${label.padEnd(20)} ${ms(of("first"))}   ${ms(of("content"))} ${ms(of("gone"))}  ${gaps}   ${load1()}   ${of("kb").toFixed(1)} KB gzip`,
        );
      }
      if (!older) continue;
      // The later start: each build in a browser of its own, which has been there before.
      const sides = [];
      for (const site of [older, newer]) {
        const context = await browser.newContext({ viewport });
        await context.addInitScript(watch);
        for (let i = 0; i < 3; i++) {
          const { page } = await load(context, site.url, 1);
          await page.evaluate(() => navigator.serviceWorker?.ready.then(() => undefined));
          await page.close();
          await new Promise((done) => setTimeout(done, 300));
        }
        sides.push({ site, context, runs: [] });
      }
      for (let i = 0; i < Number(opt.pairs); i++)
        for (const side of i % 2 ? [...sides].reverse() : sides) {
          const { page, got } = await load(side.context, side.site.url, rate);
          side.runs.push(got);
          await page.close();
          // The page before lets go of the database first.
          await new Promise((done) => setTimeout(done, 300));
        }
      const [a, b] = sides.map((side) => side.runs);
      console.log("  later start (ms)      paint content  gone");
      for (const [label, runs] of [
        ["base", a],
        ["new", b],
      ]) {
        const of = (k) => ms(median(runs.map((r) => r[k])));
        console.log(`  ${label.padEnd(20)} ${of("first")}   ${of("content")} ${of("gone")}`);
      }
      const diff = (k) => ms(median(b.map((r, i) => r[k] - a[i][k])));
      console.log(
        `  median difference    ${diff("first")}   ${diff("content")} ${diff("gone")}   load ${load1()}`,
      );
      for (const side of sides) await side.context.close();
    }
} finally {
  await browser.close();
  newer.close();
  older?.close();
}
