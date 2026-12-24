// The docs pages: what the Markdown becomes, and how the pages work in a browser.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";
import { buildDocs, CHAPTERS, readDoc } from "./build-docs.mjs";
import { buildSite } from "./build-pages.mjs";
import { checkPages } from "./src/check-pages.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const docs = buildDocs();
const htmlOf = (name) => docs.get(`docs/${name}.html`).toString();
const textOf = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[\s\u00a0]+/g, "");
const article = (html) => /<article class="v-md">([^]*?)<\/article>/.exec(html)[1];

/** The docs with one more page, made of this Markdown. */
const withPage = (markdown) => {
  const file = "guide/your-day.md";
  const chapters = [...CHAPTERS, { title: "New", pages: [[file, "Your day"]] }];
  const files = buildDocs({
    chapters,
    read: (f) => (f === file ? Buffer.from(markdown) : readDoc(f)),
  });
  return { files, html: files.get("docs/your-day.html") };
};

test("every page has the words of its Markdown, all of them and no others", () => {
  for (const [file] of CHAPTERS.flatMap((c) => c.pages)) {
    const got = article(htmlOf(file.split("/").pop().replace(".md", "")));
    const button = /<button type="button" class="v-btn">[^]*?<\/button>/g;
    assert.equal(
      textOf(got.replace(button, "")),
      textOf(marked.parse(String(readDoc(file)))),
      file,
    );
  }
});

test("the pages on disk are the ones that the build makes, with the picture and the icons of the main pages", () => {
  const wanted = [
    /<meta property="og:image" content="https:\/\/vuurtoren\.app\/og-2\.png">/,
    /<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">/,
    /href="\.\.\/favicon-32\.png"/,
    /href="\.\.\/favicon-16\.png"/,
    /<link rel="apple-touch-icon" href="\.\.\/apple-touch-icon\.png">/,
    /<meta name="apple-mobile-web-app-title" content="Vuurtoren">/,
  ];
  const alt = /<meta property="og:image:alt" content="[^"]+">/;
  const [home] = alt.exec(buildSite().get("index.html"));
  for (const [file, body] of docs) {
    if (!file.endsWith(".html")) continue;
    const page = readFileSync(join(here, file), "utf8");
    assert.ok(page === body, `${file} is out of date, run "pnpm site:docs"`);
    for (const line of wanted) assert.match(page, line, file);
    assert.equal(alt.exec(page)[0], home);
  }
});

test("the docs link only to pages, headings and files that are there, and load nothing from elsewhere", () => {
  const all = new Map([
    ...buildSite(),
    ...[...docs].filter(([, body]) => typeof body === "string"),
  ]);
  assert.deepEqual(
    checkPages(all, (path) => docs.has(path) || existsSync(join(here, path))).filter((p) =>
      p.startsWith("docs/"),
    ),
    [],
  );
});

test("a new page needs one line in the list: it is in the chapters, the pager and the search", () => {
  const { files, html } = withPage("# Your day\n\nWhat Today shows.\n\n## Your lessons\n\nText.");
  assert.match(html, /<a href="your-day.html" aria-current="page">Your day<\/a>/);
  assert.match(html, /href="#your-lessons"/);
  assert.match(html, /<h2 id="your-lessons">Your lessons<\/h2>/);
  assert.match(files.get("docs/roadmap.html"), /v-near--n[^]*Your/);
  assert.match(files.get("docs/index.html"), /href="your-day.html"/);
  assert.match(files.get("docs/search.js"), /your-day.html/);
});

test("a heading with the name of a page doesn't take the link of the header or the footer", () => {
  const { html } = withPage("# Your day\n\n## Privacy\n\nText.\n\n## Docs\n\n## Privacy\n\nMore.");
  assert.match(html, /href="\.\.\/privacy.html">Privacy/);
  assert.match(html, /href="index.html"|href="\.\.\/docs\/index.html"/);
  assert.match(html, /<h2 id="privacy">/);
  assert.match(html, /<h2 id="privacy-2">/);
});

test("without h2 headings there is no list On this page", () => {
  assert.doesNotMatch(withPage("# Your day\n\nText.").html, /On this page/);
});

test("Markdown gives a note, a table and code for the keyboard, and a picture with its caption", () => {
  const { files, html } = withPage(
    '# Your day\n\n> **Note.** Text.\n\n## Costs\n\n| A | B |\n|---|---|\n| `x` | `https://a.example/b/c` |\n\n```\nrun\n```\n\n![Two logos](../images/banner-light.webp "The caption")\n',
  );
  assert.match(html, /<blockquote>/);
  assert.match(
    html,
    /<div class="v-tw" role="group" tabindex="0" aria-label="Table: Costs"><table>/,
  );
  assert.match(html, /<pre tabindex="0" role="group" aria-label="Code: Costs">/);
  assert.match(html, /<span>https:\/\/a.example\/<\/span><wbr><span>b\/<\/span>/);
  assert.match(
    html,
    /<figure><img src="images\/banner-light.webp" alt="Two logos" width="\d+" height="\d+" loading="lazy"><figcaption>The caption<\/figcaption><\/figure>/,
  );
  assert.doesNotMatch(html, /<p>\s*<figure/);
  assert.ok(files.has("docs/images/banner-light.webp"));
});

test("a clip never plays by itself, in a figure or alone", () => {
  const alone = withPage(
    '# Your day\n\n<video class="clip" src="../clips/practise.webm" poster="../clips/practise.webp" autoplay loop muted aria-label="Practice"></video>\n',
  ).html;
  for (const html of [alone, htmlOf("practice"), htmlOf("quick-start")]) {
    assert.match(html, /<figure class="v-clip" data-vid><video [^>]*preload="none"[^>]*><\/video>/);
    assert.match(html, /<video [^>]*width="390" height="780"/);
    assert.doesNotMatch(html, /autoplay|\sloop/);
  }
});

test("the style sheet has a rule for each class that the docs' template can use", () => {
  const css = buildSite().get("site.css");
  for (const name of ["v-md", "v-tw", "v-clip", "v-near", "v-tasks", "v-url", "v-ds-r", "v-df--o"])
    assert.ok(css.includes("." + name), name);
  assert.match(css, /\.v-md blockquote/);
  assert.match(css, /\.v-md figcaption/);
});

// In a browser.
const require = createRequire(join(here, "..", "apps", "web", "package.json"));
const { chromium } = require("@playwright/test");
const HOST = "http://site.test/";
const TYPES = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const files = new Map([...buildSite(), ...docs]);
let browser;
before(async () => (browser = await chromium.launch()));
after(() => browser.close());

async function open(t, path, options = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 800 }, ...options });
  t.after(() => context.close());
  await context.route("**/*", (route) => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (!files.has(file) && !existsSync(join(here, file))) return route.abort();
    const body = Buffer.from(files.get(file) ?? readFileSync(join(here, file)));
    return route.fulfill({ body, contentType: TYPES[file.split(".").pop()] });
  });
  const page = await context.newPage();
  await page.goto(HOST + path);
  return page;
}
const WIDE = { viewport: { width: 1440, height: 900 } };
const openFolds = (page) =>
  page.locator(".v-df[open]").evaluateAll((all) => all.map((d) => d.className.split("--")[1]));

test("on a phone the folds are closed, one opens at a time, and Escape closes it", async (t) => {
  const page = await open(t, "docs/reading.html");
  assert.deepEqual(await openFolds(page), []);
  await page.locator(".v-df--c > summary").click();
  assert.deepEqual(await openFolds(page), ["c"]);
  await page.locator(".v-df--o > summary").click();
  await page.waitForFunction(() => document.querySelectorAll(".v-df[open]").length === 1);
  assert.deepEqual(await openFolds(page), ["o"]);
  await page.keyboard.press("Escape");
  assert.deepEqual(await openFolds(page), []);
  assert.equal(await page.evaluate("document.activeElement.textContent"), "On this page");
  // The key of the search opens its fold and closes the others too.
  await page.locator(".v-df--c > summary").click();
  await page.keyboard.press("/");
  await page.waitForFunction(() => document.querySelectorAll(".v-df[open]").length === 1);
  assert.deepEqual(await openFolds(page), ["s"]);
});

test("from 1180 px the three lists stand open, and the heading you read is marked", async (t) => {
  const page = await open(t, "docs/reading.html", WIDE);
  assert.equal((await openFolds(page)).length, 3);
  await page.locator(".v-df--o li a").nth(2).click();
  await page.waitForFunction(
    () => document.querySelectorAll(".v-df--o li a")[2].getAttribute("aria-current") === "location",
  );
  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForFunction(() => !document.querySelector(".v-df[open]"));
});

test("the search finds a page by its words and with a slip, and Enter opens the first one", async (t) => {
  const page = await open(t, "docs/index.html", WIDE);
  await page.keyboard.press("/");
  await page.keyboard.type("anki");
  await page.locator("[data-hits] a").first().waitFor();
  assert.match(await page.locator("[data-hits] a").first().textContent(), /Anki/);
  const [field, list] = await page.evaluate(() =>
    ["[data-docq]", "[data-hits]"].map((s) => document.querySelector(s).getBoundingClientRect()),
  );
  assert.ok(Math.abs(list.top - field.bottom - 6) < 3, "the results stand under the field");
  await page.locator("[data-docq]").fill("pratcice");
  assert.ok(await page.locator('[data-hits] a[href="practice.html"]').isVisible());
  await page.locator("[data-docq]").fill("qqqqq");
  assert.match(await page.locator("[data-hits]").textContent(), /Nothing found/);
  await page.locator("[data-docq]").fill("anki");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/docs/anki.html");
});

test("on a phone the search opens with the field in focus", async (t) => {
  const page = await open(t, "docs/reading.html");
  await page.locator(".v-df--s > summary").click();
  await page.waitForFunction(() => document.activeElement.matches("[data-docq]"));
});

test("a clip plays on the press of Play and stops on the next", async (t) => {
  const page = await open(t, "docs/practice.html", WIDE);
  // The browser tells the page that the clip plays or stops a moment after the press.
  const becomes = (label, paused) =>
    page.waitForFunction(
      ([label, paused]) => {
        const video = document.querySelector("video");
        const button = document.querySelector("[data-vid] button");
        return button.textContent === label && video.paused === paused && !video.controls;
      },
      [label, paused],
      { timeout: 5000 },
    );
  await page.locator("video").scrollIntoViewIfNeeded();
  await becomes("Play", true);
  const button = page.locator("[data-vid] button");
  await button.click();
  await becomes("Stop", false);
  await button.click();
  await becomes("Play", true);
  assert.equal(await page.locator("video").evaluate((v) => v.currentTime), 0);
});

test("without JavaScript the text, the chapters and the clip's own controls are there", async (t) => {
  for (const options of [{}, WIDE]) {
    const page = await open(t, "docs/practice.html", { ...options, javaScriptEnabled: false });
    assert.ok(await page.locator(".v-md h1").isVisible());
    assert.ok(await page.locator('.v-df--c a[href="reading.html"]').isVisible());
    assert.ok(!(await page.locator("[data-docq]").isVisible()));
    assert.ok(!(await page.locator("[data-vid] button").isVisible()));
    assert.ok(await page.locator("video[controls]").isVisible());
    await page.locator('.v-df--c a[href="reading.html"]').click();
    assert.match(page.url(), /docs\/reading.html$/);
  }
});
