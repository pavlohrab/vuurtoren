// Check the website at phone and computer widths: nothing wider than the screen, no text cut
// off inside a box, no text squeezed into a column too narrow to read.
//   node site/check.mjs            (uses the repository's Playwright)
// The pages that build-pages.mjs and build-docs.mjs make, drafts too, are also checked for links, ids, files from
// another address and their size, and once more without JavaScript.
// Exits with 1 and lists the problems when there are any.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { buildDocs } from "./build-docs.mjs";
import { buildSite } from "./build-pages.mjs";
import { checkPages } from "./src/check-pages.mjs";
import { PAGES } from "./src/pages.mjs";
import { unseen } from "./src/seen.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "..", "apps", "web", "package.json"));
const { chromium } = require("@playwright/test");

const docs = buildDocs();
const docsPages = [...docs.keys()].filter((f) => f.endsWith(".html")).map((file) => ({ file }));
const ready = new Set([...PAGES.filter((p) => !p.draft), ...docsPages].map((p) => p.file));
// The pages from before the build. A page leaves this list by itself when its new version is ready.
const pages = [
  "index.html",
  "desktop.html",
  "phone.html",
  "how.html",
  "about.html",
  "docs/index.html",
  "docs/reading.html",
  "docs/ai.html",
].filter((page) => !ready.has(page));
const widths = [390, 768, 1280];
const problems = [];

// Runs in the page. clipped: the boxes that cut off their content on purpose, such as a 1px box for
// screen readers or a picture of the app.
function measure(clipped) {
  const out = [];
  const name = (e) =>
    e.tagName.toLowerCase() +
    (e.id ? "#" + e.id : "") +
    [...e.classList].map((c) => "." + c).join("");
  if (document.documentElement.scrollWidth > innerWidth + 1)
    out.push(
      `page is ${document.documentElement.scrollWidth - innerWidth}px wider than the screen`,
    );
  for (const e of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(e);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const text = (e.innerText || "").trim();
    // Content cut off by a box that hides its overflow (sideways-scrolling boxes are fine).
    if (
      (cs.overflowY === "hidden" || cs.overflow === "hidden") &&
      text &&
      e.scrollHeight > e.clientHeight + 4 &&
      !e.closest(clipped)
    )
      out.push(`${name(e)} cuts off ${e.scrollHeight - e.clientHeight}px of its content`);
    // Text squeezed into a column narrower than a short word. A picture of the app is scaled down.
    const r = e.getBoundingClientRect();
    if (
      text.length > 12 &&
      e.getClientRects().length > 0 &&
      r.width < 48 &&
      e.children.length === 0 &&
      cs.position !== "absolute" &&
      // The small text of a picture of the app is as narrow as in the app.
      !e.closest('[role="img"]')
    )
      out.push(`${name(e)} squeezes "${text.slice(0, 20)}" into ${Math.round(r.width)}px`);
  }
  return out;
}

const browser = await chromium.launch();
for (const width of widths) {
  for (const page of pages) {
    const p = await browser.newPage({ viewport: { width, height: 900 } });
    await p.goto("file://" + join(here, page));
    // Let every section play its entrance, as a reader scrolling down would.
    for (const el of await p.$$("section, header")) {
      await el.scrollIntoViewIfNeeded();
      await p.waitForTimeout(150);
    }
    await p.waitForTimeout(1600);
    // A late entrance (how.html's practice result comes in after 3.4 s) is measured once it ends:
    // until then it sits a few px lower, unseen, and looks cut off.
    await p.evaluate(() =>
      Promise.race([
        Promise.all(
          document
            .getAnimations()
            .filter(
              (a) =>
                a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity,
            )
            .map((a) => a.finished.catch(() => {})),
        ),
        new Promise((r) => setTimeout(r, 10000)),
      ]),
    );
    const found = await p.evaluate(measure, ".peek, .phone, .win, .page, .visually-hidden");
    for (const f of found) problems.push(`${page} @ ${width}px: ${f}`);
    await p.close();
  }
}

// The built pages come from the build itself and the files beside them, at an address that exists
// only in this check. A request to any other address is a problem.
const built = new Map([...buildSite({ drafts: true }), ...docs]);
const drafts = new Set(PAGES.filter((p) => p.draft).map((p) => p.file));
const onDisk = (path) => existsSync(join(here, path));
const unfinished = [];
const texts = new Map([...built].filter(([, body]) => typeof body === "string"));
for (const problem of checkPages(texts, (path) => built.has(path) || onDisk(path))) {
  // A draft has links to its parts that aren't there yet.
  const later = problem.endsWith("finds no such id") && drafts.has(problem.split(":")[0]);
  (later ? unfinished : problems).push(problem);
}

// Cut off on purpose: the text for screen readers, the link that shows with the focus, the name that
// gives way below 340 px, the drawing behind the first screen, the pictures of the app, and the grammar
// notes of a phone, which a wide screen keeps for screen readers. In the docs the word Search beside its icon
// is for screen readers below 360 px.
const CLIPPED =
  ".v-sr, .v-skip, .v-brand, .v-hero-sc, .v-ph, .v-lap, .v-crop, .v-pane, .v-cut, .v-ph-hero, .v-gn--m, .v-df--s > summary span";
const HOST = "http://site.test/";
const TYPES = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const views = [320, 412, 768, 1440].map((width) => ({ width, scripts: true }));
views.push({ width: 320, scripts: false }, { width: 1440, scripts: false });
const sizes = [];
for (const { file, maxKB = 500 } of [...PAGES, ...docsPages])
  for (const { width, scripts } of views) {
    const say = (problem) =>
      problems.push(`${file} @ ${width}px${scripts ? "" : " without JavaScript"}: ${problem}`);
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      javaScriptEnabled: scripts,
      reducedMotion: "reduce",
    });
    let bytes = 0;
    await context.route("**/*", (route) => {
      const url = route.request().url();
      const path = decodeURIComponent(new URL(url).pathname.slice(1)) || "index.html";
      if (!url.startsWith(HOST) || !(built.has(path) || onDisk(path))) {
        say(`asks for ${url}`);
        return route.abort();
      }
      const body = Buffer.from(built.get(path) ?? readFileSync(join(here, path)));
      // Cloudflare sends text compressed.
      bytes += TYPES[path.split(".").pop()] ? gzipSync(body).length : body.length;
      return route.fulfill({ body, contentType: TYPES[path.split(".").pop()] });
    });
    const p = await context.newPage();
    p.on("pageerror", (e) => say(e.message));
    await p.goto(HOST + file);
    // What loads only when it comes near loads now.
    for (const el of await p.$$("main > *, main section, footer"))
      if (await el.isVisible()) await el.scrollIntoViewIfNeeded();
    await p.waitForLoadState("networkidle");
    for (const f of await p.evaluate(measure, CLIPPED)) say(f);
    for (const f of await p.evaluate(unseen)) say(f);
    if (!(await p.locator("h1:visible").count())) say("the title doesn't show");
    const kB = Math.round(bytes / 1024);
    if (kB > maxKB) say(`loads ${kB} KB, more than ${maxKB}`);
    if (width === 1440 && scripts) sizes.push(`${file} ${kB} KB`);
    await context.close();
  }
await browser.close();

if (unfinished.length) console.log(`drafts, not finished:\n  ${unfinished.join("\n  ")}`);
if (problems.length) {
  console.log(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: ${pages.length} pages at ${widths.join(", ")} px`);
console.log(`ok: built pages, with the drafts: ${sizes.join(", ")}`);
