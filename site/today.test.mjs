// The story and the news of the day on Home and How it works, in a browser. Every request is answered
// from this file or from the build, none leaves the computer:  node --test site/today.test.mjs
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSite } from "./build-pages.mjs";
import { PAGES } from "./src/pages.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "..", "apps", "web", "package.json"));
const { chromium } = require("@playwright/test");
const HOST = "http://site.test/";
const DATA = "https://data.vuurtoren.app/news/nl/today.json";
const TYPES = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const built = buildSite({ drafts: true });
const DAY = JSON.parse(readFileSync(join(here, "src/today.example.json"), "utf8"));
const PAGES_WITH = ["index.html", "how.html"];

let browser;
before(async () => (browser = await chromium.launch()));
after(() => browser.close());

// answer: gets the route of the file of the day.
async function open(t, path, answer, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 412, height: 800 },
    reducedMotion: "reduce",
    ...options,
  });
  t.after(() => context.close());
  const asked = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.href);
    if (url.origin + url.pathname === DATA) return answer(route);
    const file = url.pathname.slice(1);
    if (url.origin + "/" !== HOST || !(built.has(file) || existsSync(join(here, file))))
      return route.abort();
    const body = Buffer.from(built.get(file) ?? readFileSync(join(here, file)));
    return route.fulfill({ body, contentType: TYPES[file.split(".").pop()] });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(HOST + path);
  return { page, asked, ofDay: () => asked.filter((u) => u.startsWith(DATA)) };
}
const send = (data) => (route) =>
  route.fulfill({
    body: typeof data === "string" ? data : JSON.stringify(data),
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
  });
const near = (page) => page.locator(".v-day").scrollIntoViewIfNeeded();
const shown = (page) =>
  page.evaluate(() => {
    const day = document.querySelector(".v-day");
    const all = (s) => [...day.querySelectorAll(s)].map((e) => e.textContent);
    return {
      date: [day.querySelector("time").dateTime, day.querySelector("time").textContent],
      titles: all(".v-day-t"),
      starts: all(".v-day-s"),
      words: all(".v-day-m"),
      kinds: all(".v-day-k"),
      link: day.querySelector(".v-day-k a").href,
      covers: [...day.querySelectorAll(".cov-art")].map((c) => c.getAttribute("style")),
    };
  });
const change = (edit) => {
  const day = structuredClone(DAY);
  edit(day);
  return day;
};
const changed = (page) => page.locator(`.v-day time[datetime="${DAY.date}"]`).waitFor();

test("the file of the day replaces the example, on both pages", async (t) => {
  for (const path of PAGES_WITH) {
    const { page, ofDay } = await open(t, path, send(DAY));
    await near(page);
    await changed(page);
    const now = await shown(page);
    assert.deepEqual(now.date, ["2026-12-20", "20 December 2026"]);
    assert.deepEqual(now.titles, [DAY.story.title, DAY.news.title]);
    for (const [i, { start }] of [DAY.story, DAY.news].entries())
      assert.ok(start.join(" ").startsWith(now.starts[i]) && now.starts[i].endsWith("."));
    assert.deepEqual(now.words, [`A2 ${DAY.story.words} words`, `A2 ${DAY.news.words} words`]);
    assert.deepEqual(now.kinds, ["Today's story", "News, " + DAY.news.source.name]);
    assert.equal(now.link, DAY.news.source.url);
    assert.equal(ofDay().length, 1);
  }
});

test("the file is asked for when its part comes near, and not before", async (t) => {
  for (const path of PAGES_WITH) {
    const { page, ofDay } = await open(t, path, send(DAY));
    await page.waitForLoadState("networkidle");
    assert.deepEqual(ofDay(), []);
    await near(page);
    await changed(page);
    assert.equal(ofDay().length, 1);
  }
});

test("no other page asks for it", async (t) => {
  for (const { file } of PAGES.filter((p) => !PAGES_WITH.includes(p.file))) {
    const { page, ofDay } = await open(t, file, send(DAY));
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await page.waitForLoadState("networkidle");
    assert.deepEqual(ofDay(), [], file);
    assert.doesNotMatch(built.get(file), /today\.js/);
  }
});

test("the example stays when the file is missing, broken, incomplete or of a wrong date", async (t) => {
  const bad = {
    "no answer": (route) => route.abort(),
    "not found": (route) => route.fulfill({ status: 404, body: JSON.stringify(DAY) }),
    "half a file": send(JSON.stringify(DAY).slice(0, 300)),
    "a web page": send("<!doctype html><p>Hello"),
    null: send("null"),
    "no story": send(change((d) => delete d.story)),
    "no title": send(change((d) => (d.news.title = " "))),
    "a title that is no text": send(change((d) => (d.news.title = { a: 1 }))),
    "no sentences": send(change((d) => (d.story.start = []))),
    "no words": send(change((d) => (d.story.words = "many"))),
    "no source": send(change((d) => delete d.news.source)),
    "an http address": send(change((d) => (d.news.source.url = "http://www.nu.nl/"))),
    "a script as address": send(change((d) => (d.news.source.url = "javascript:alert(1)"))),
    "an address as cover": send(change((d) => (d.story.cover = "https://example.com/a.webp"))),
    "an unknown cover": send(change((d) => (d.story.cover = 72))),
    "no date": send(change((d) => delete d.date)),
    "no such day": send(change((d) => (d.date = "2026-02-30"))),
    "a day that is still to come": send(change((d) => (d.date = "2999-01-01"))),
    "a day before the example": send(change((d) => (d.date = "2026-12-13"))),
  };
  for (const [name, answer] of Object.entries(bad)) {
    const { page, ofDay } = await open(t, "index.html", answer);
    const example = await shown(page);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await near(page);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(150);
    assert.equal(ofDay().length, 1, name);
    assert.deepEqual(await shown(page), example, name);
    assert.deepEqual(errors, [], name);
  }
});

test("the example stays when the file or its cover takes longer than 3 seconds", async (t) => {
  const late = async (route, then) => {
    await new Promise((r) => setTimeout(r, 3400));
    await then(route).catch(() => {});
  };
  const { page } = await open(t, "index.html", (route) => late(route, send(DAY)));
  const example = await shown(page);
  await near(page);
  await page.waitForTimeout(4000);
  assert.deepEqual(await shown(page), example);

  const other = await open(t, "index.html", send(change((d) => (d.story.cover = 64))));
  await other.page.route("**/covers/64.webp", (route) => late(route, (r) => r.fallback()));
  await near(other.page);
  await other.page.waitForTimeout(4000);
  assert.deepEqual(await shown(other.page), example);
});

test("without JavaScript the example stands there with its date", async (t) => {
  for (const path of PAGES_WITH) {
    const { page, ofDay } = await open(t, path, send(DAY), { javaScriptEnabled: false });
    await near(page);
    assert.equal(await page.locator(".v-day time").textContent(), "14 December 2026");
    assert.equal(await page.locator(".v-day-t").first().textContent(), "Kerstlichtjes in de regen");
    assert.deepEqual(ofDay(), []);
  }
});

test("what stands in the file is text, never HTML", async (t) => {
  const html = `<img src=x onerror="window.hit=1"><b>Kat</b>`;
  const day = change((d) => {
    d.story.title = d.news.source.name = html;
    d.news.start = [html];
  });
  const { page } = await open(t, "index.html", send(day), {
    viewport: { width: 1440, height: 900 },
  });
  const tags = () => page.locator(".v-day *").count();
  const count = await tags();
  // Room for the long title, so that the text really goes in.
  await page.addStyleTag({ content: ".v-day > ul > li > div + div { min-height: 700px }" });
  await near(page);
  await changed(page);
  assert.equal((await shown(page)).titles[0], html);
  assert.equal(await tags(), count);
  assert.equal(await page.evaluate("window.hit"), undefined);
});

test("a cover of another sheet is one of our own pictures", async (t) => {
  const day = change((d) => {
    d.story.cover = 64;
    d.news.cover = 30;
  });
  const { page, asked } = await open(t, "how.html", send(day));
  await near(page);
  await changed(page);
  assert.ok(asked.includes(HOST + "img/covers/64.webp"));
  const { covers } = await shown(page);
  assert.match(covers[0], /covers\/64\.webp/);
  assert.match(covers[1], /--img-cov-s\).*--c: ?2.*--r: ?1/);
  for (let n = 36; n < 72; n++) assert.ok(existsSync(join(here, `img/covers/${n}.webp`)), `${n}`);
});

test("nothing moves when the text changes", async (t) => {
  const long = "Dit is een zin die ongeveer net zo lang is als een gewone zin in het nieuws.";
  const days = {
    real: DAY,
    long: change((d) => (d.story.start = d.news.start = [long, long, long])),
    short: change((d) => (d.story.start = d.news.start = ["Kort."])),
    "a long first sentence": change(
      (d) => (d.story.start = d.news.start = [long.repeat(5).replaceAll(".", ",") + " klaar."]),
    ),
    // The longest date that a year has.
    "a long date": change((d) => (d.date = "2027-09-30")),
  };
  for (const path of PAGES_WITH)
    for (const width of [320, 412, 1000, 1440])
      for (const [name, day] of Object.entries(days)) {
        let go;
        const wait = new Promise((r) => (go = r));
        const { page } = await open(t, path, async (r) => (await wait, send(day)(r)), {
          viewport: { width, height: 900 },
        });
        await page.clock.setFixedTime(new Date("2028-01-01T12:00:00Z"));
        await near(page);
        await page.waitForLoadState("load");
        await page.evaluate("document.fonts.ready");
        const places = () =>
          page.evaluate(() =>
            [...document.querySelectorAll(".v-day ul, .v-day ul > li, .v-day ~ *, footer")].map(
              (e) => Math.round(e.getBoundingClientRect().top + scrollY),
            ),
          );
        const before = await places();
        go();
        await page.locator(`.v-day time[datetime="${day.date}"]`).waitFor();
        assert.deepEqual(await places(), before, `${path} ${width} ${name}`);
      }
});

test("a title that doesn't fit leaves the example whole", async (t) => {
  const day = change((d) => (d.news.title = "Een heel lange titel ".repeat(12)));
  const { page } = await open(t, "index.html", send(day));
  const example = await shown(page);
  await near(page);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  assert.deepEqual(await shown(page), example);
});
