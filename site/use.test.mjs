// Uses the exercises of Home and How it works in a browser, each to its end. The pages come from the
// build itself, at an address that exists only here:  node --test site/use.test.mjs
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSite } from "./build-pages.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "..", "apps", "web", "package.json"));
const { chromium } = require("@playwright/test");
const HOST = "http://site.test/";
const TYPES = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const built = buildSite({ drafts: true });

let browser;
before(async () => (browser = await chromium.launch()));
after(() => browser.close());

async function open(t, path, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 320, height: 800 },
    reducedMotion: "reduce",
    ...options,
  });
  t.after(() => context.close());
  const asked = [];
  await context.route("**/*", (route) => {
    const file = new URL(route.request().url()).pathname.slice(1);
    asked.push(file);
    if (!built.has(file) && !existsSync(join(here, file))) return route.abort();
    const body = Buffer.from(built.get(file) ?? readFileSync(join(here, file)));
    return route.fulfill({ body, contentType: TYPES[file.split(".").pop()] });
  });
  const page = await context.newPage();
  await page.goto(HOST + path);
  return { page, asked };
}
const text = (page, selector) => page.locator(selector).textContent();
const press = async (page, target) => {
  await target.focus();
  await page.keyboard.press("Enter");
};

test("a word of the first screen opens its card, and Learn can be undone", async (t) => {
  const { page } = await open(t, "index.html");
  await page.locator(".w[data-w=zee]").click();
  const card = page.locator(".v-wc[data-on]");
  assert.equal(await card.getAttribute("data-card"), "zee");
  const learn = card.locator("[data-learn]");
  await learn.click();
  assert.equal(await card.locator(".v-wc-st").textContent(), "Added, new card");
  await learn.click();
  assert.equal(await learn.textContent(), "Learn “sea”");
});

test("the tabs follow the arrow keys, and a marked word opens its card", async (t) => {
  const { page } = await open(t, "index.html");
  await page.locator("#wt-read").focus();
  await page.keyboard.press("ArrowLeft");
  assert.ok(await page.locator("#w-sbs").isVisible());
  assert.ok(!(await page.locator("#w-read").isVisible()));
  await press(page, page.locator("#w-sbs [data-t]").first());
  assert.equal(await text(page, ".v-tip span"), "Monday");
  await page.keyboard.press("Escape");
  assert.ok(!(await page.locator(".v-tip").isVisible()));
});

test("the review card ends on its next review and starts again, with the keyboard", async (t) => {
  const { page } = await open(t, "index.html");
  const show = page.locator("[data-show]");
  for (const [side, says] of [
    ["left", "Next review today"],
    ["up", "Next review in 11 days"],
  ]) {
    await press(page, show);
    await press(page, page.locator(`.v-deck [data-rv-b=${side}]`));
    assert.equal(await text(page, ".v-nextr"), says);
    assert.ok(await show.evaluate((b) => b === document.activeElement));
    await press(page, show);
    assert.equal(await show.textContent(), "Show answer");
  }
});

test("the words in order: right, another right order, and a miss that is put right", async (t) => {
  const { page } = await open(t, "how.html");
  const go = page.locator("[data-ord-go]");
  const place = async (words) => {
    for (const word of words) await press(page, page.locator(`.v-ord-p .v-tile[data-w="${word}"]`));
    await press(page, go);
  };
  await place(["bel", "je", "morgen", "op"]);
  assert.equal(await text(page, ".v-ord-r"), "Well done");
  await press(page, go);
  await press(page, page.locator(".v-ord-a .v-tile"));
  assert.ok(await go.isDisabled());
  await place(["morgen", "bel", "ik", "je", "op"]);
  assert.equal(await text(page, ".v-ord-r"), "Well done");
  await press(page, go);
  await place(["belt", "op", "je"]);
  assert.equal(await text(page, ".v-ord-r"), "Not quite. The answer is Ik bel je morgen op.");
  assert.deepEqual(await page.locator(".v-ord-a .v-tile").allTextContents(), [
    "Ik",
    "bel",
    "je",
    "morgen",
    "op",
  ]);
});

test("the visitor's own system stands first among the downloads", async (t) => {
  for (const [userAgent, system, button] of [
    ["Mozilla/5.0 (Windows NT 10.0; Win64)", "Windows", "Download"],
    ["Mozilla/5.0 (Linux; Android 15)", "Android", "Google Play (beta)"],
    ["Mozilla/5.0 (iPhone; like Mac OS X)", "iPhone", "Open app.vuurtoren.app"],
  ]) {
    const { page } = await open(t, "index.html", { userAgent });
    assert.equal(await page.locator("[data-own] li").getAttribute("data-os"), system);
    assert.equal(await text(page, ".v-dl .v-btn--p"), button);
  }
});

test("the covers wait until they come near", async (t) => {
  const { page, asked } = await open(t, "index.html", { viewport: { width: 1440, height: 800 } });
  await page.waitForLoadState("networkidle");
  assert.deepEqual(
    asked.filter((f) => f.includes("cover")),
    [],
  );
  const come = page.waitForRequest(/cover-artwork/);
  await page.locator(".v-shelf").scrollIntoViewIfNeeded();
  await come;
});

test("without JavaScript no button of an exercise shows, and the answers do", async (t) => {
  const home = (await open(t, "index.html", { javaScriptEnabled: false })).page;
  for (const s of ["[data-learn]", "[data-show]", ".v-deck .rv-b", ".v-tabs"])
    assert.ok(!(await home.locator(s).first().isVisible()), s);
  assert.ok(await home.locator(".v-deck .v-ans").isVisible());
  assert.ok(await home.locator("#w-sbs").isVisible());
  assert.ok(await home.locator('[data-rest] [data-os="Linux"]').isVisible());
  const how = (await open(t, "how.html", { javaScriptEnabled: false })).page;
  for (const s of ["[data-ord-go]", ".v-tile", ".v-refs button"])
    assert.ok(!(await how.locator(s).first().isVisible()), s);
  assert.ok(await how.locator(".v-refs-l").first().isVisible());
});
