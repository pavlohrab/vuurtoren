// The website's still pictures of the app, taken from a running build in its demo (?demo), so
// they hold only our own texts and made-up words.
//
// The build needs a feedback key, any word, or it has no Send feedback:
//
//   VITE_FEEDBACK_KEY=pictures pnpm build && pnpm --filter @app/web exec vite preview --port 4600
//   node site/shoot-app.mjs http://localhost:4600 [name ...]
//
// Writes site/img/app/<name>-<light|dark>.webp at twice the size of the screen, for sharp screens, or at
// the scale of the picture: a page may load 500 KB (check.mjs), and Home and How it works are near that.
// Date, random numbers and motion are fixed, so a second run gives the same files.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium, devices } = require("@playwright/test");

export const OUT = fileURLToPath(new URL("img/app/", import.meta.url));
export const THEMES = ["light", "dark"];
/** The demo's "today", as in apps/web/e2e/screenshots.e2e.ts. */
const TODAY = new Date("2026-11-18T13:30:00+01:00");

// The laptop's full window, its two narrower ones, the window of a grammar topic, the phone under
// Android's bars and the phone in Safari (parts.mjs, laptop and phone).
const FULL = { width: 1440, height: 900 };
const WINDOW = { width: 1085, height: 678 };
// Narrower than 900 px, or lower than 560, the card is a sheet over the page.
const NARROW = { width: 900, height: 563 };
// Ends after a paragraph, so that the picture cuts no line.
const PANE = { width: 780, height: 650 };
const PHONE = { width: 412, height: 842 };
const SAFARI = { width: 412, height: 744 };

const tok = (page, word) =>
  page.locator(".k-reader .k-tok", { hasText: new RegExp(`^${word}$`) }).first();

/** A story that comes with the app, opened from its level in Library. */
const story = (title, level) => async (page, go) => {
  await go("/library");
  await page.getByRole("tab", { name: level, exact: true }).click();
  await page.getByText(title).first().click();
  await page.locator(".k-reader .k-tok").first().waitFor();
};

const card = (open, word) => async (page, go) => {
  await open(page, go);
  await tok(page, word).click();
  // The phone has a sheet, the computer a column.
  await page.locator(".inspector-panel, [role=dialog]").filter({ hasText: word }).first().waitFor();
};

/* A long text with chapters, added by hand: six of the app's own stories, each under its title. */
// The app takes a short line for a title only after the end of a sentence, so the one that ends in a quote stands last.
const CHAPTERS = [
  "de-eerste-fiets",
  "de-verkeerde-trein",
  "de-kat-van-iedereen",
  "sint-maarten",
  "klaas-vaak",
  "de-kaasmarkt",
];
const BOOK = "Korte verhalen";
const chapter = async (slug) => {
  const url = new URL(`../content/stories/A1/${slug}.md`, import.meta.url);
  const [, top, body] = (await readFile(url, "utf8")).split(/^---$/m);
  // A story has a line of English after each Dutch line, and an empty line between paragraphs.
  const text = body.trim().split(/\n\s*\n/);
  const dutch = text.map((p) => p.split("\n").filter((l) => !l.startsWith(">")));
  return [/^title: (.*)$/m.exec(top)[1], ...dutch.map((p) => p.join(" "))].join("\n\n");
};

/** The reader's own settings, as the panel under Aa keeps them. */
const prefs = (page, p) =>
  page.evaluate((v) => localStorage.setItem("vuurtoren-reader-prefs", v), JSON.stringify(p));

/* The reader is the real app and not the demo: the demo has no dictionary, so a word card there is half empty.
   The app starts as for a new person at A2, and the answers of its language server come from a file, one for each
   question. RECORD=http://localhost:8000 (a running server/nlp) asks the server what the file lacks and adds it. Take the
   file away first to ask everything again. */
const ANSWERS = new URL("shoot-app-answers.json.gz", import.meta.url);
const RECORD = process.env.RECORD;
let kept;
async function server(route) {
  const q = route.request();
  const { pathname, search } = new URL(q.url());
  const path = pathname.replace("/nlp", "") + search;
  const key = `${q.method()} ${path} ${q.postData() ?? ""}`;
  kept ??= existsSync(ANSWERS) ? JSON.parse(gunzipSync(await readFile(ANSWERS))) : {};
  if (RECORD && !kept[key]) {
    const headers = { "content-type": "application/json" };
    const res = await fetch(RECORD + path, { method: q.method(), headers, body: q.postData() });
    const json = res.headers.get("content-type")?.includes("json");
    kept[key] = { status: res.status, body: json ? await res.json() : null };
  }
  const answer = kept[key];
  if (!answer) throw new Error(`no kept answer, run it with RECORD: ${key.slice(0, 200)}`);
  // A recording: the pictures have no sound.
  if (!answer.body) return route.abort();
  return route.fulfill({ status: answer.status, json: answer.body });
}

/** The first start: no Anki, A2, and the most common words are known. Ends in Today. */
async function start(page) {
  await page.getByRole("button", { name: "Skip the story" }).click({ timeout: 40_000 });
  const press = (name) => page.getByRole("button", { name }).press("Enter");
  await press(/^No$/);
  await press(/^I can read short texts/);
  await press("Continue");
  await press("Yes");
  await page.getByRole("button", { name: "Open Today" }).click({ timeout: 60_000 });
  await page.getByRole("heading", { level: 1, name: "Today" }).waitFor();
}

/** That text with the card of a new word: on its first page, or with Contents, at a chapter with a bookmark. */
const book =
  (word, { chapter: at, size = 2 } = {}) =>
  async (page, go) => {
    await prefs(page, { size });
    await go("/import");
    const text = await Promise.all(CHAPTERS.map(chapter));
    await page.getByLabel(/^Dutch text/).fill(text.join("\n\n"));
    await page.getByLabel("Title (optional)").fill(BOOK);
    await page.getByRole("button", { name: "Add text" }).click();
    await page.locator(".k-reader .k-tok").first().waitFor();
    // The first text of a new person opens with a tour.
    await page.getByRole("button", { name: "Skip the tour" }).click();
    await page.waitForTimeout(800);
    if (at) {
      await page.locator(".rbar-contents:visible").click();
      const list = page.getByRole("complementary", { name: "Contents" });
      await list.getByRole("button", { name: new RegExp(at) }).click();
      await page.waitForTimeout(800);
      await page.locator(".rbar .ribbon").click();
    }
    await tok(page, word).click();
    const panel = page.locator(".inspector-panel, [role=dialog]").filter({ hasText: word }).first();
    // The caption says that you can save the word.
    await panel.locator("[data-act=learn]").waitFor();
  };
const utrecht = card(async (page, go) => {
  await go("/read/t-utrecht");
  await page.locator(".k-reader .k-tok").first().waitFor();
}, "woont");

const topic = async (page, go) => {
  await go("/grammar/inversion");
  await page.getByRole("heading", { level: 1, name: "Inversion" }).waitFor();
};

/** The first exercise of the day's lesson, the meaning of "de gracht", answered right. */
const lesson = async (page, go) => {
  await go("/lesson");
  const answer = page.getByRole("button", { name: /the canal/ });
  await answer.waitFor();
  // The choices take no press while they arrive.
  await page.waitForTimeout(800);
  await answer.click();
  await page.locator(".ex-continue").waitFor();
};

/** A card with its answer, held on its way to the right, for Good. */
const review = async (page, go) => {
  await go("/review");
  await page.getByRole("button", { name: /Show answer/ }).click();
  await page.getByRole("button", { name: /^Good/ }).waitFor();
  const card = await page.locator("[data-swipe-card]").first().boundingBox();
  const x = card.x + card.width / 2;
  const y = card.y + card.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y - 6, { steps: 8 });
  return "held";
};

const heading = (path, name) => async (page, go) => {
  await go(path);
  await page.getByRole("heading", { level: 1, name }).waitFor();
};

export const SHOTS = [
  {
    name: "reader-full",
    size: FULL,
    scale: 1.5,
    real: true,
    open: book("gesprek", { chapter: "De verkeerde trein" }),
  },
  { name: "reader-window", size: WINDOW, scale: 1.2, real: true, open: book("valt") },
  { name: "reader-narrow", size: NARROW, scale: 1.5, real: true, open: book("help", { size: 4 }) },
  {
    name: "contents",
    size: FULL,
    real: true,
    open: book("gesprek", { chapter: "De verkeerde trein" }),
    // Down to the end of the list.
    part: async (page) => {
      const column = await page.locator(".contents-panel").boundingBox();
      const last = await page.locator(".contents-row").last().boundingBox();
      return { ...column, width: column.width - 1, height: last.y + last.height + 24 - column.y };
    },
  },
  { name: "topic-window", size: PANE, scale: 1.5, open: topic },
  // On a phone: from the title to the end of a paragraph, without the app's bars.
  {
    name: "topic-phone",
    size: PHONE,
    scale: 1.4,
    open: topic,
    part: async (page) => {
      const { y } = await page.getByRole("link", { name: "Grammar" }).first().boundingBox();
      const third = await page.locator("main p", { hasText: "Dutch speakers start" }).boundingBox();
      return { x: 0, y: y - 16, width: PHONE.width, height: third.y + third.height + 28 - y };
    },
  },
  { name: "lesson-full", size: FULL, open: lesson },
  { name: "lesson-window", size: WINDOW, open: lesson },
  { name: "phone-reader", size: PHONE, open: utrecht },
  {
    name: "phone-story",
    size: PHONE,
    open: story("De laatste bakker", "A2"),
  },
  { name: "phone-review", size: PHONE, open: review },
  { name: "phone-lesson", size: PHONE, open: lesson },
  { name: "phone-library", size: PHONE, open: heading("/library", "Library") },
  {
    name: "phone-feedback",
    size: PHONE,
    open: async (page, go) => {
      await go("/settings?section=app");
      await page.getByRole("button", { name: "Send feedback" }).click();
      // The picture of the screen is taken after the sheet opens.
      await page.getByRole("button", { name: "Draw on it" }).waitFor();
    },
  },
  {
    name: "iphone-today",
    size: SAFARI,
    // Safari's line about the Home Screen would push Continue reading under the tabs.
    open: async (page, go) => {
      await heading("/", "Today")(page, go);
      await page.getByRole("button", { name: "Not now" }).click();
    },
  },
];

/** What a real browser has and a headless one lacks, and the same random numbers every run. */
function steady() {
  let seed = 7;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const nl = { lang: "nl-NL", name: "Dutch", default: false, localService: true };
  const synth = window.speechSynthesis;
  if (synth) {
    synth.getVoices = () => [nl];
    synth.speak = () => {};
  }
  // The bar that says this is the demo.
  document.addEventListener("DOMContentLoaded", () => {
    const style = document.createElement("style");
    style.textContent =
      ".shell-notice--demo, .shell-notices:not(:has(> :not(.shell-notice--demo))) { display: none !important }";
    document.head.append(style);
  });
}

/** The screen once two captures in a row are the same. */
async function settled(page, clip) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
  });
  const still = () => page.screenshot({ animations: "disabled", caret: "hide", clip });
  let before = await still();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(300);
    const now = await still();
    if (now.equals(before)) return now;
    before = now;
  }
  throw new Error("the screen never stood still");
}

/** Chromium writes WebP from a canvas; Playwright only writes PNG and JPEG. */
async function toWebp(page, png) {
  const url = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = `data:image/png;base64,${src}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d").drawImage(img, 0, 0);
    return canvas.toDataURL("image/webp", 0.4);
  }, png.toString("base64"));
  return Buffer.from(url.split(",")[1], "base64");
}

async function take(browser, base, shot, theme) {
  const phone = shot.size.width < 700;
  const context = await browser.newContext({
    viewport: shot.size,
    deviceScaleFactor: shot.scale ?? 2,
    isMobile: phone,
    hasTouch: phone,
    // What the feedback sheet names as the device, and what Safari is.
    ...(phone && { userAgent: devices[shot.size === SAFARI ? "iPhone 15" : "Pixel 7"].userAgent }),
    colorScheme: theme,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "Europe/Amsterdam",
  });
  try {
    // Nothing from outside the build: no news of the day, no feedback answers.
    await context.route(
      (url) => url.protocol.startsWith("http") && url.origin !== new URL(base).origin,
      (route) => route.abort(),
    );
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(TODAY);
    await page.addInitScript(steady);
    if (shot.real) {
      await context.route("**/nlp/**", server);
      await page.goto(base);
      await start(page);
    } else {
      await page.goto(`${base}/?demo`);
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    }
    const held = await shot.open(page, (path) => page.goto(base + path));
    if (!held) await page.mouse.move(0, shot.size.height - 1);
    const png = await settled(page, await shot.part?.(page));
    if (errors.length) throw new Error(errors.join("\n"));
    return await toWebp(await context.newPage(), png);
  } finally {
    await context.close();
  }
}

/** Takes the named pictures (all without names) and returns what it wrote. */
export async function shoot(base, { out = OUT, names = [], themes = THEMES } = {}) {
  const unknown = names.filter((n) => !SHOTS.some((s) => s.name === n));
  if (unknown.length) throw new Error(`no such picture: ${unknown.join(", ")}`);
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  const done = [];
  try {
    for (const shot of SHOTS.filter((s) => !names.length || names.includes(s.name)))
      for (const theme of themes) {
        const file = `${shot.name}-${theme}.webp`;
        try {
          const data = await take(browser, base.replace(/\/$/, ""), shot, theme);
          await writeFile(out + file, data);
          done.push({ file, bytes: data.length });
        } catch (e) {
          throw new Error(`${file}: ${e.message}`, { cause: e });
        }
      }
  } finally {
    await browser.close();
  }
  if (RECORD && kept) await writeFile(ANSWERS, gzipSync(JSON.stringify(kept)));
  return done;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [base, ...names] = process.argv.slice(2);
  if (!base)
    throw new Error("usage: node site/shoot-app.mjs <address of a running build> [name ...]");
  for (const { file, bytes } of await shoot(base, { names }))
    console.log(`${file} ${Math.round(bytes / 1024)} KB`);
}
