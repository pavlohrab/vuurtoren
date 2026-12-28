// Uses the exercises and the buttons of the pages in a browser, each to its end. The pages come from the
// build itself, at an address that exists only here:  node --test site/use.test.mjs
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDocs } from "./build-docs.mjs";
import { buildSite } from "./build-pages.mjs";
import { PAGES } from "./src/pages.mjs";
import { unseen } from "./src/seen.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "..", "apps", "web", "package.json"));
const { chromium } = require("@playwright/test");
const HOST = "http://site.test/";
const TYPES = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const built = new Map([...buildSite({ drafts: true }), ...buildDocs()]);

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
  const urls = [];
  await context.route("**/*", (route) => {
    urls.push(route.request().url());
    const file = new URL(route.request().url()).pathname.slice(1);
    asked.push(file);
    if (!built.has(file) && !existsSync(join(here, file))) return route.abort();
    const body = Buffer.from(built.get(file) ?? readFileSync(join(here, file)));
    return route.fulfill({ body, contentType: TYPES[file.split(".").pop()] });
  });
  const page = await context.newPage();
  await page.goto(HOST + path);
  return { page, asked, urls, context };
}
const text = (page, selector) => page.locator(selector).textContent();
const press = async (page, target) => {
  await target.focus();
  // A key also works on what stands outside the window, where no visitor finds it.
  const { left, right, width } = await target.evaluate((e) => e.getBoundingClientRect().toJSON());
  const wide = page.viewportSize().width;
  assert.ok(width > 0 && left >= 0 && right <= wide, `${target} stands outside the window`);
  await page.keyboard.press("Enter");
};

test("every section, title and exercise stands inside the page and has a size", async (t) => {
  const found = [];
  for (const width of [412, 1440]) {
    const { page } = await open(t, "404.html", { viewport: { width, height: 900 } });
    for (const { file } of PAGES) {
      await page.goto(HOST + file);
      for (const problem of await page.evaluate(unseen))
        found.push(`${file} @ ${width}: ${problem}`);
    }
  }
  assert.deepEqual(found, []);
});

// Runs in the page: every text twice as large, as with the large text of a phone.
function largeText() {
  const all = [...document.querySelectorAll("body *")].filter((e) => !e.closest("svg"));
  const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
  all.forEach((e, i) => e.style.setProperty("font-size", sizes[i] * 2 + "px", "important"));
}
// Runs in the page: what stands outside it, and the words of titles that go on on the next line.
function outside() {
  const out = [];
  let end = 0;
  for (const e of document.querySelectorAll(".v-nav .v-in > *")) {
    if (!e.checkVisibility()) continue;
    const { left, right, bottom } = e.getBoundingClientRect();
    if (left < end || right > innerWidth || bottom > 64) out.push(`${e.className} in the header`);
    end = right;
  }
  for (const e of document.querySelectorAll("main :is(h1, h2, h3)")) {
    if (e.closest('[role="img"]') || !e.checkVisibility()) continue;
    const range = document.createRange();
    range.selectNodeContents(e);
    const { left, right } = range.getBoundingClientRect();
    if (left < 0 || right > innerWidth + 1) out.push(`"${e.textContent}" ends at ${right}`);
    const texts = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    while (texts.nextNode())
      for (const { 0: word, index } of texts.currentNode.data.matchAll(/[^\s-]+/g)) {
        range.setStart(texts.currentNode, index);
        range.setEnd(texts.currentNode, index + word.length);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
        if (lines.size > 1) out.push(`"${word}" is broken`);
      }
  }
  const more = document.documentElement.scrollWidth - innerWidth;
  if (more > 1) out.push(`${more} px too wide`);
  return out;
}
const DOCS = ["docs/index.html", "docs/self-host.html", "docs/install.html", "docs/sync.html"];
const frames = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test("with text of 200% everything stays inside a phone, and no title breaks a word", async (t) => {
  const found = [];
  // Connect has two forms: with the code of a pairing link, and without.
  const files = [...PAGES.map((p) => p.file), "connect.html#code=TEST2", ...DOCS];
  for (const width of [360, 412]) {
    const { page } = await open(t, "404.html", { viewport: { width, height: 800 } });
    for (const file of files) {
      await page.goto(HOST + file);
      await page.evaluate(largeText);
      await frames(page);
      for (const what of await page.evaluate(outside)) found.push(`${file} @ ${width}: ${what}`);
    }
  }
  assert.deepEqual(found, []);
});

test("a title gets smaller only while a word of it is too wide", async (t) => {
  const { page } = await open(t, "how.html", { viewport: { width: 360, height: 800 } });
  const size = () =>
    page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("h1"));
      return range.getClientRects()[0].height;
    });
  const zoomed = () => page.locator('main [style*="zoom"]').count();
  // The arrow of a fold is wider than its place while it turns. That is no word.
  await page.addStyleTag({ content: "h3 svg { transform: rotate(45deg) !important }" });
  await page.setViewportSize({ width: 361, height: 800 });
  await frames(page);
  assert.equal(await zoomed(), 0);
  await page.evaluate(largeText);
  await frames(page);
  const small = await size();
  assert.ok(await zoomed());
  await page.setViewportSize({ width: 800, height: 800 });
  await frames(page);
  assert.equal(await zoomed(), 0);
  assert.ok((await size()) > small);
});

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
    ["left", "Next review in 10 min"],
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

test("a swipe up or down on the open card answers, and beside the card it scrolls", async (t) => {
  for (const file of ["index.html", "phone.html"]) {
    const { page, context } = await open(t, file, {
      viewport: { width: 390, height: 800 },
      hasTouch: true,
      isMobile: true,
    });
    const client = await context.newCDPSession(page);
    const card = page.locator(".v-stack .rv-card:not([data-back])");
    const middle = () =>
      page
        .locator(".v-stack")
        .evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
    // A finger that goes 160 px up or down from here. Gives how far the page moved.
    const swipe = async (x, y, by) => {
      const from = await page.evaluate("scrollY");
      const touch = (type, touchPoints) =>
        client.send("Input.dispatchTouchEvent", { type, touchPoints });
      await touch("touchStart", [{ x, y }]);
      for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x, y: y + (by * i) / 8 }]);
      await touch("touchEnd", []);
      // The page rolls on a little after the finger is up.
      let at;
      do {
        at = await page.evaluate("scrollY");
        await page.waitForTimeout(150);
      } while (at !== (await page.evaluate("scrollY")));
      return Math.abs(at - from);
    };
    for (const by of [-160, 160]) {
      // On Phone the cards are always open, and on Home there is one card that asks for a press.
      const home = file === "index.html";
      const show = page.locator("[data-show]");
      if (home && (await show.textContent()) === "Start again") await show.tap();
      if (home) await show.tap();
      await middle();
      const word = await card.locator(".ls-word").textContent();
      const { x, y, width, height } = await card.boundingBox();
      assert.ok((await swipe(x + width / 2, y - 24, by)) > 60, "beside the card the page scrolls");
      assert.ok(await page.locator(".v-deck[data-a]").count());
      await middle();
      assert.equal(await swipe(x + width / 2, y + height / 2, by), 0, "the page stays");
      if (!home) {
        assert.notEqual(await card.locator(".ls-word").textContent(), word);
        continue;
      }
      assert.equal(await text(page, ".v-nextr"), `Next review in ${by < 0 ? 11 : 2} days`);
      // A closed card has no answers, so there the finger scrolls too.
      await middle();
      assert.ok((await swipe(x + width / 2, y + height / 2, by)) > 60, "a closed card scrolls");
    }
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

test("the field for robots on About stands where no visitor finds it", async (t) => {
  const { page } = await open(t, "about.html");
  const field = await page.locator("input[name=website]").boundingBox();
  assert.ok(field.x + field.width < 0);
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
  for (const s of ["[data-learn]", "[data-show]", ".v-deck .rv-b", ".v-tabs", "button.w"])
    assert.ok(!(await home.locator(s).first().isVisible()), s);
  assert.ok(await home.locator(".v-deck .v-ans").isVisible());
  assert.equal(await home.locator("span.w").count(), 5);
  assert.ok(await home.locator("#w-sbs").isVisible());
  assert.ok(await home.locator('[data-rest] [data-os="Linux"]').isVisible());
  const how = (await open(t, "how.html", { javaScriptEnabled: false })).page;
  for (const s of ["[data-ord-go]", ".v-tile", ".v-refs button"])
    assert.ok(!(await how.locator(s).first().isVisible()), s);
  assert.ok(await how.locator(".v-refs-l").first().isVisible());
});

test("the review cards and the words in order also work on Phone and Desktop", async (t) => {
  const phone = (await open(t, "phone.html")).page;
  await press(phone, phone.locator("[data-show]"));
  await press(phone, phone.locator(".v-deck [data-rv-b=right]"));
  assert.equal(await phone.locator(".v-deck [data-c]:not([data-back])").count(), 1);
  assert.notEqual(await phone.locator(".v-deck [data-c]").first().getAttribute("data-back"), null);
  for (const [page, words] of [
    [phone, ["verhuizen", "volgende", "maand"]],
    [(await open(t, "desktop.html")).page, ["zit", "vaak", "in", "de", "kroeg"]],
  ]) {
    for (const word of words)
      await press(page, page.locator(`.v-ord-p .v-tile[data-w="${word}"]`).first());
    await press(page, page.locator("[data-ord-go]"));
    assert.equal(await text(page, "[data-ord] .v-ord-r"), "Well done");
  }
});

test("the missing word on Desktop: right, almost, a miss, and each time it starts again", async (t) => {
  const { page } = await open(t, "desktop.html");
  const box = page.locator("[data-fill] input");
  const go = page.locator("[data-fill] [type=submit]");
  const hint = page.locator("[data-fill-h]");
  assert.ok(await go.isDisabled());
  for (const [word, says] of [
    ["kroeg", "Well done"],
    [" Kroeg. ", "Well done"],
    ["kröeg", "Well done. Check the accent marks: kroeg"],
    ["kreog", "Almost. The answer is kroegkroeg."],
    ["huis", "Not quite. The answer is kroeg."],
  ]) {
    await box.fill(word);
    await box.press("Enter");
    assert.equal(await text(page, "[data-fill] .v-ord-r"), says);
    assert.ok(!(await hint.isVisible()));
    // Enter in the field doesn't start it again, only the button does.
    await box.press("Enter");
    assert.equal(await text(page, "[data-fill] .v-ord-r"), says);
    assert.equal((await go.textContent()).trim().split(/\s+/)[0], "Start");
    await press(page, go);
    assert.equal(await box.inputValue(), "");
    assert.equal(await text(page, "[data-fill] .v-ord-r"), "");
    assert.ok(await box.evaluate((b) => b === document.activeElement));
    assert.ok(await go.isDisabled());
  }
});

test("a hint of the missing word shows one letter more, and at the end the answer", async (t) => {
  const { page } = await open(t, "desktop.html");
  const hint = page.locator("[data-fill-h]");
  const seen = page.locator(".v-fill-h [role=status]");
  await press(page, hint);
  assert.equal(await seen.textContent(), "k…");
  await page.keyboard.press("?");
  assert.equal(await seen.textContent(), "kr…");
  await hint.click();
  await hint.click();
  assert.equal(await seen.textContent(), "kroe…");
  assert.equal(await hint.textContent(), "Show answer");
  await press(page, hint);
  assert.equal(await text(page, "[data-fill] .v-ord-r"), "Not quite. The answer is kroeg.");
  await page.keyboard.press("Enter");
  assert.equal((await hint.textContent()).trim(), "Show a hint");
});

test("without JavaScript the sentence of the missing word is whole", async (t) => {
  const { page } = await open(t, "desktop.html", { javaScriptEnabled: false });
  for (const s of ["input", "[data-fill-h]", ".v-btn"])
    assert.ok(!(await page.locator("[data-fill] " + s).isVisible()), s);
  const words = await page.locator(".v-fill-s").innerText();
  assert.equal(words.replace(/\s+/g, " ").trim(), "De boer zat in de kroeg en dacht na.");
});

test("on Privacy a link into a closed fold opens it, and on paper all folds are open", async (t) => {
  const { page } = await open(t, "privacy.html");
  const folds = page.locator(".v-pv .v-fold");
  const many = await folds.count();
  const openFolds = () => folds.evaluateAll((all) => all.filter((d) => d.open).length);
  assert.ok(many > 1);
  assert.equal(await openFolds(), 0);
  await page.evaluate(() => {
    document.querySelector(".v-pv .v-fold p").id = "in-a-fold";
    location.hash = "in-a-fold";
  });
  await page.waitForFunction("document.querySelector('.v-pv .v-fold').open");
  assert.equal(await openFolds(), 1);
  await page.evaluate("dispatchEvent(new Event('beforeprint'))");
  assert.equal(await openFolds(), many);
  // After printing only the one that was open stays open.
  await page.evaluate("dispatchEvent(new Event('afterprint'))");
  assert.equal(await openFolds(), 1);
  // A bad address breaks nothing.
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.evaluate("location.hash = '%E0%A4%A'");
  await page.waitForTimeout(100);
  assert.deepEqual(errors, []);
});

test("About keeps the mail address out of the page and opens it on a press", async (t) => {
  assert.doesNotMatch(built.get("about.html"), /pavlo@|mailto:/);
  const { page } = await open(t, "about.html");
  const mails = page.locator("[data-mail]");
  assert.deepEqual(await mails.allTextContents(), Array(2).fill("pavlo [at] vuurtoren.app"));
  const client = await page.context().newCDPSession(page);
  await client.send("Page.enable");
  const asked = new Promise((r) => client.on("Page.frameRequestedNavigation", (e) => r(e.url)));
  await mails.first().click();
  assert.equal(await asked, "mailto:pavlo@vuurtoren.app");
});

test("without its script the form of About sends nothing, and the address stays", async (t) => {
  // The browser runs no scripts, or only about.js didn't come.
  for (const off of [true, false]) {
    const { page, urls } = await open(t, "404.html", { javaScriptEnabled: !off });
    await page.route("**/about.js", (route) => route.abort());
    await page.goto(HOST + "about.html");
    if (off) assert.ok(!(await page.locator("[data-contact]").isVisible()));
    else {
      await page.locator("#c-email").fill("a@example.nl");
      await page.locator("#c-message").fill("Hallo");
      await page.locator("#c-email").press("Enter");
      await page.locator("[data-contact] button").click({ force: true });
      await page.waitForTimeout(200);
    }
    assert.equal(page.url(), HOST + "about.html");
    assert.ok(!urls.some((u) => u.includes("?")));
    assert.ok(await page.locator("#contact [data-mail]").isVisible());
  }
});

test("after Send the focus is where it was, and the browser's own words don't show", async (t) => {
  const { page } = await open(t, "about.html");
  const button = page.locator("[data-contact] button");
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  let answer;
  // Nothing leaves the browser: every message is answered here.
  await page.route("https://issue.vuurtoren.app/**", (route) => answer(route));
  await page.locator("#c-email").fill("a@example.nl");
  for (const [act, says] of [
    [(r) => r.abort(), "It didn't go through. You can also email me."],
    [
      (r) => r.fulfill({ status: 200, headers: cors, json: {} }),
      "Sent. Thank you, I'll answer by email.",
    ],
  ]) {
    answer = act;
    await page.locator("#c-email").fill("a@example.nl");
    await page.locator("#c-message").fill("Hallo");
    await press(page, button);
    await page.waitForFunction("!document.querySelector('[data-contact] button').disabled");
    assert.equal(await text(page, "#c-note"), says);
    assert.ok(await button.evaluate((b) => b === document.activeElement));
  }
});

// A made-up code. It opens nothing.
const CODE = "server=https%3A%2F%2Fsync.example.nl&code=TESTC-0DE00";
const LINK = "https://vuurtoren.app/connect#" + CODE;
const IPHONE = "Mozilla/5.0 (iPhone; like Mac OS X)";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const ANDROID = "Mozilla/5.0 (Linux; Android 15)";
const COMPUTER = "Mozilla/5.0 (X11; Linux x86_64)";
const MAKE_COPY = (works) => {
  const writeText = async (words) => {
    if (!works) throw new Error("refused");
    window.copied = words;
  };
  Object.defineProperty(navigator, "clipboard", { value: { writeText } });
};
const connect = async (t, userAgent, works = true) => {
  const opened = await open(t, "404.html", { userAgent, hasTouch: userAgent !== COMPUTER });
  await opened.page.addInitScript(MAKE_COPY, works);
  // An iPad says that it is a Mac, and only its touch screen tells.
  if (userAgent === IPAD)
    await opened.page.addInitScript(() =>
      Object.defineProperty(navigator, "maxTouchPoints", { value: 5 }),
    );
  opened.urls.length = 0;
  await opened.page.goto(HOST + "connect.html#" + CODE);
  return opened;
};

test("Connect without a code says where the code is, and offers no link", async (t) => {
  const { page } = await open(t, "connect.html", { userAgent: ANDROID });
  const say = page.getByText("This page needs the code from your computer or your server.");
  await say.waitFor();
  assert.equal(await page.locator("[data-co-link]").inputValue(), "");
  assert.equal(await page.locator("[data-co-copy]").isVisible(), false);
  assert.equal(await page.locator(".v-co-p").isVisible(), false);
  // A code that arrives in the same tab brings the link back.
  await page.evaluate((code) => (location.hash = code), CODE);
  await page.locator(".v-co-p").waitFor();
  assert.equal(await say.isVisible(), false);
});

test("Connect puts the code of its address in the field, and the button copies it", async (t) => {
  for (const [userAgent, device] of [
    [IPHONE, "ios"],
    [IPAD, "ios"],
    [COMPUTER, "computer"],
  ]) {
    const { page } = await connect(t, userAgent);
    assert.equal(await page.locator("[data-co-link]").inputValue(), LINK);
    assert.ok(!(await page.locator("#co-p").isVisible()));
    assert.equal(await page.locator(".v-co-pc").isVisible(), device === "computer");
    await page.locator("[data-co-copy]").click();
    assert.equal(await page.evaluate("copied"), LINK);
    assert.equal(await text(page, "[data-co-say]"), "Copied.");
    assert.equal(await page.locator("#connect").getAttribute("data-state"), device + "-copied");
  }
});

test("when the browser refuses to copy, the link is selected and the page says what to do", async (t) => {
  for (const [userAgent, says] of [
    [IPHONE, "The link was not copied. Hold your finger on it and choose Copy."],
    [COMPUTER, "The link was not copied. It is selected, so press Ctrl+C, or Cmd+C on a Mac."],
  ]) {
    const { page } = await connect(t, userAgent, false);
    await page.locator("[data-co-copy]").click();
    assert.equal(await text(page, "[data-co-say]"), says);
    const field = page.locator("[data-co-link]");
    assert.equal(
      await field.evaluate((f) => f.value.slice(f.selectionStart, f.selectionEnd)),
      LINK,
    );
    assert.ok(await field.evaluate((f) => f === document.activeElement));
  }
});

test("Android stays on Connect, with the ways to install", async (t) => {
  for (const options of [{}, { javaScriptEnabled: false }]) {
    const { page } = await open(t, "connect.html#" + CODE, { userAgent: ANDROID, ...options });
    await page.waitForTimeout(300);
    assert.equal(page.url(), HOST + "connect.html#" + CODE);
    assert.ok(await page.locator("#co-p").isVisible());
    assert.ok(!(await page.locator("[data-co-link]").isVisible()));
  }
});

test("Connect names each step to the scan button, as the app has them", async (t) => {
  const { page } = await open(t, "connect.html#" + CODE, { userAgent: ANDROID });
  assert.equal(
    (await text(page, ".v-co-p .v-co-w .v-lead")).replace(/\s+/g, " "),
    "Settings → Your devices → Connect with a pairing code → Scan the code",
  );
});

test("the code stays in the address, the field and the clipboard", async (t) => {
  const { page, urls, context } = await connect(t, COMPUTER);
  await page.locator(".v-skip").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate("document.activeElement.id"), "connect-main");
  assert.equal(page.url(), HOST + "connect.html#" + CODE);
  await page.locator("[data-co-copy]").click();
  await page.waitForLoadState("networkidle");
  for (const url of urls) {
    assert.ok(url.startsWith(HOST), url);
    assert.doesNotMatch(url.replace(/^[^#]*connect\.html#.*$/, ""), /TESTC|sync\.example/);
  }
  const kept = await page.evaluate(() => ({
    links: [...document.links].map((a) => a.href),
    title: document.title,
    stored: { ...localStorage, ...sessionStorage },
    cookie: document.cookie,
    html: document.documentElement.outerHTML,
  }));
  assert.doesNotMatch(JSON.stringify(kept), /TESTC/);
  assert.deepEqual(kept.stored, {});
  // The next page doesn't get to know where the visitor came from.
  const next = context.waitForEvent("request", (r) => r.url().includes("desktop.html"));
  await page.locator(".v-co-pc a").click();
  assert.equal((await next).headers().referer, undefined);
  await page.waitForURL(/desktop/);
  assert.equal(await page.evaluate("document.referrer"), "");
});

test("a new code in the same tab replaces the old one", async (t) => {
  const { page } = await connect(t, IPHONE);
  await page.locator("[data-co-copy]").click();
  await page.evaluate("location.hash = 'code=TEST2'");
  await page.waitForFunction("document.querySelector('[data-co-say]').textContent === ''");
  assert.equal(
    await page.locator("[data-co-link]").inputValue(),
    "https://vuurtoren.app/connect#code=TEST2",
  );
});
