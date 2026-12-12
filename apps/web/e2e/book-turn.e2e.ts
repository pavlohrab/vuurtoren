/**
 * Book mode's page turn on a phone, with the language server slow to answer (as on a phone
 * network): glosses land while a page turns. Each turn must move the text one screen, once.
 */
import { type CDPSession, type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { segmentTokens } from "@app/core";
import { analyze, fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
// Three turns with pauses, after onboarding and a pasted text: much longer than the 60 s default.
test.describe.configure({ timeout: 180_000 });

/** An invented noun, so its English comes from the fake language server, not from the starter words. */
const noun = (n: number): string => {
  const first = "bdfgklmnprst";
  const second = "aeou";
  let word = "";
  for (let k = 0, m = n + 7; k < 4; k++, m = Math.floor(m * 1.7) + 13)
    word += first[m % 12]! + second[Math.floor(m / 12) % 4]!;
  return `${word}k`;
};

/** English that is wider than its word. */
const wide = (w: string) => `the rather long ${w} thing`;

/** The fake language server answers glosses after `ms`, as a slow phone network does. */
export async function slowGlosses(page: Page, ms: number, english = wide): Promise<void> {
  await page.route("**/nlp/gloss", async (route) => {
    const body = route.request().postDataJSON() as { words?: string[] };
    await new Promise((r) => setTimeout(r, ms));
    const answer = (w: string) => [{ pos: "noun", article: null, glosses: [english(w)] }];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(Object.fromEntries((body.words ?? []).map((w) => [w, answer(w)]))),
    });
  });
}

/** A long text of our own in the reader, in Gloss mode, glosses answered late. */
const openInGloss = (page: Page) => openIn(page, /^Gloss/);

/** The same text in the reading mode `mode` (the mode menu's radio name). */
async function openIn(page: Page, mode: RegExp): Promise<English> {
  const english = englishRequests(page);
  await page.addInitScript(() => {
    // The Android app's volume keys, so `__vuurtorenVolumeKey` is set up.
    (window as unknown as { VuurtorenKeys: object }).VuurtorenKeys = { setVolumeKeys: () => {} };
    (window as unknown as { VuurtorenScreen: object }).VuurtorenScreen = { setImmersive: () => {} };
  });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await expect(page.locator(".book .k-reader .k-tok").first()).toBeVisible();
  await slowGlosses(page, 1200);
  let text = "";
  for (let k = 0; k < 60; k++)
    text += `De ${noun(k)} staat bij de ${noun(200 + k)} en de buurvrouw koopt verse kaas op de markt van het ${noun(400 + k)}. `;
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Add text" }).click();
  await page.waitForURL(/\/read\//);
  await expect(page.locator(".book .k-reader .k-tok").first()).toBeVisible();
  await chooseMode(page, mode);
  await englishIn(page, english);
  // Every place the flow moves to, read each frame.
  await page.evaluate(() => {
    const w = window as unknown as { __moves: number[] };
    w.__moves = [];
    const flow = document.querySelector<HTMLElement>(".book > .book-inner .book-flow")!;
    const x = () => new DOMMatrix(getComputedStyle(flow).transform).m41;
    let last = x();
    const look = () => {
      if (x() !== last) w.__moves.push((last = x()));
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return english;
}

/** The requests for English (glosses, sentence pairs): how many wait, how many were sent. */
interface English {
  open: () => number;
  sent: () => number;
}
function englishRequests(page: Page): English {
  let open = 0;
  let sent = 0;
  const english = (url: string) => /\/nlp\/(gloss|translate\/pairs)/.test(url);
  page.on("request", (r) => {
    if (english(r.url())) {
      open++;
      sent++;
    }
  });
  const done = (r: { url: () => string }) => {
    if (english(r.url())) open--;
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return { open: () => open, sent: () => sent };
}

/**
 * Every answer in: none waiting, and none asked for in 1.5 s. The 1.5 s is a window in which
 * nothing may happen (the pages ahead are asked for only once the current one is in).
 */
async function englishIn(page: Page, english: English): Promise<void> {
  for (let n = -1; n !== english.sent() || english.open() > 0;) {
    await expect.poll(english.open, { timeout: 30_000 }).toBe(0);
    n = english.sent();
    await page.waitForTimeout(1500);
  }
}

/** Whether token `i` is all on the screen. */
const onScreen = (page: Page, i: number): Promise<boolean> =>
  page.evaluate((i) => {
    const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
    const r = document
      .querySelector(`.book > .book-inner .k-tok[data-i="${i}"]`)
      ?.getBoundingClientRect();
    return !!r && r.left >= vp.left && r.right <= vp.right;
  }, i);

/** Switch the reading mode from the mode menu. */
async function chooseMode(page: Page, mode: RegExp): Promise<void> {
  const menu = page.getByRole("button", { name: /^Reading mode:/ });
  // The bar can hide between the look and the click: try again.
  await expect(async () => {
    if (!(await menu.isVisible()))
      await page.getByRole("button", { name: "Reading controls" }).click({ timeout: 2000 });
    await menu.click({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await page.getByRole("radio", { name: mode }).click();
  await expect(page.getByRole("radiogroup", { name: "Reading mode" })).toBeHidden();
  await expect(menu).toHaveAttribute(
    "aria-label",
    new RegExp(`^Reading mode: ${mode.source.slice(1)}`),
  );
}

/** Where the book's text is moved to, in px (0 on the first screen). */
export const flowX = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const flow = document.querySelector<HTMLElement>(".book > .book-inner .book-flow")!;
    return new DOMMatrix(getComputedStyle(flow).transform).m41;
  });

/** The token index of the first word fully on screen. */
export const firstWordOnScreen = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
    const el = [
      ...document.querySelectorAll<HTMLElement>(".book > .book-inner .k-tok[data-i]"),
    ].find((t) => {
      const r = t.getBoundingClientRect();
      return r.left >= vp.left && r.right <= vp.right;
    });
    return Number(el?.dataset["i"] ?? -1);
  });

/** The flow's moves since the last call, read each frame. */
const moves = (page: Page) =>
  page.evaluate(() => (window as unknown as { __moves: number[] }).__moves.splice(0));

/** Three turns by `press`, a pause after each: one screen on, one move of the text, each time. */
async function threeTurns(page: Page, press: () => Promise<void>): Promise<void> {
  await moves(page);
  let before = await firstWordOnScreen(page);
  for (let k = 0; k < 3; k++) {
    await press();
    await page.waitForTimeout(3000);
    const now = await firstWordOnScreen(page);
    expect(now, `turn ${k + 1}: the first word on screen`).toBeGreaterThan(before);
    const moved = await moves(page);
    expect(moved, `turn ${k + 1}: the text moves once`).toHaveLength(1);
    expect(moved[0]).toBe(await flowX(page));
    before = now;
  }
}

/** A real swipe from right to left, as a finger does it. */
async function swipe(cdp: CDPSession): Promise<void> {
  const y = 450;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 330, y }] });
  for (let k = 1; k <= 8; k++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 330 - k * 25, y: y + k }],
    });
    await new Promise((r) => setTimeout(r, 30));
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("volume key: every press turns one page", async ({ page }) => {
  await openInGloss(page);
  await threeTurns(page, () =>
    page.evaluate(() =>
      (window as unknown as { __vuurtorenVolumeKey: (d: number) => void }).__vuurtorenVolumeKey(1),
    ),
  );
});

test("swipe: every swipe turns one page", async ({ page }) => {
  await openInGloss(page);
  const cdp = await page.context().newCDPSession(page);
  await threeTurns(page, () => swipe(cdp));
});

const volumeKey = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __vuurtorenVolumeKey: (d: number) => void }).__vuurtorenVolumeKey(1),
  );

/** What one turn did after it ended, while its English came in. */
interface Turn {
  /** The flow's moves after the turn's own. */
  extra: number;
  /** The first word on screen changed (lines before it grew), the reader's word still there. */
  shifted: boolean;
}

/**
 * One turn, then the text stays still. The turn moves the text to the next screen. While the
 * English comes in, the reader's first word stays on screen. Once every answer is in, nothing
 * moves for a second (a window in which nothing may happen). With `once`, the turn's move is
 * the only one and the first word does not change.
 */
async function turnAndHold(page: Page, english: English, k: number, once = true): Promise<Turn> {
  await moves(page);
  const before = await firstWordOnScreen(page);
  const x0 = await flowX(page);
  await volumeKey(page);
  // The turn is over: the text is on its new screen and the turning leaf is gone.
  await expect
    .poll(async () =>
      (await flowX(page)) !== x0
        ? page.evaluate(() => document.querySelector(".book-leaves")!.childElementCount)
        : -1,
    )
    .toBe(0);
  const word = await firstWordOnScreen(page);
  expect(word, `turn ${k}: a page on`).toBeGreaterThan(before);
  await englishIn(page, english);
  expect(await onScreen(page, word), `turn ${k}: the reader's word stays on screen`).toBe(true);
  const now = await firstWordOnScreen(page);
  const x = await flowX(page);
  await page.waitForTimeout(1000);
  expect(await firstWordOnScreen(page), `turn ${k}: nothing moves once it is in`).toBe(now);
  expect(await flowX(page), `turn ${k}: the text stays`).toBe(x);
  const moved = await moves(page);
  if (once) {
    expect(moved, `turn ${k}: the text moves once`).toHaveLength(1);
    expect(now, `turn ${k}: the same first word`).toBe(word);
  }
  return { extra: moved.length - 1, shifted: now !== word };
}

/** For the report: what each turn did after it ended. */
const report = (name: string, turns: Turn[]) =>
  console.log(
    `${name}: ${turns.map((t, k) => `${k + 1}:${t.extra ? `+${t.extra}move,` : ""}${t.shifted ? "shifted" : "still"}`).join(" ")}`,
  );

test("gloss: the text stays still after a turn", async ({ page }) => {
  const english = await openInGloss(page);
  // Six turns: into the third segment, where the first one used to lose its English. The
  // answers come before their page is on screen, so each turn moves the text once, no more.
  for (let k = 1; k <= 6; k++) await turnAndHold(page, english, k);
});

test("gloss: an answer for the page on screen does not move it", async ({ page }) => {
  const english = await openIn(page, /^Read/);
  // Gloss is chosen and the page turns before the English of the page on screen is in: it
  // lands after the turn.
  await page.unroute("**/nlp/gloss");
  await slowGlosses(page, 2500);
  await chooseMode(page, /^Gloss/);
  const lineHeight = () =>
    page.evaluate(() => getComputedStyle(document.querySelector(".book .k-reader")!).lineHeight);
  const before = await lineHeight();
  // The English is wider than its word: as it lands, lines before the reader's word can grow,
  // and the screen can then start a few words earlier. The reader's word stays on screen.
  report("late answer", [await turnAndHold(page, english, 1, false)]);
  // The lines keep their height: it comes from the mode, not from the English being there.
  expect(await lineHeight()).toBe(before);
});

test("read: leaving the first page does not jump back", async ({ page }) => {
  const english = await openIn(page, /^Read/);
  await expect(page.locator(".reader-hard")).toBeVisible();
  for (let k = 1; k <= 3; k++) await turnAndHold(page, english, k);
});

test("side by side: the text stays still after a turn", async ({ page }) => {
  const english = await openIn(page, /^Read/);
  // Without the help note, so only the English can move the text.
  await page.getByRole("button", { name: "Dismiss" }).click();
  await chooseMode(page, /^Side by side/);
  await englishIn(page, english);
  for (let k = 1; k <= 8; k++) await turnAndHold(page, english, k);
});

const PARAGRAPHS = 28;
/** The name of paragraph `q`, in each of its sentences. */
const parName = (q: number) =>
  `par${"bdfgklmnprst"[Math.floor(q / 12)]!}${"bdfgklmnprst"[q % 12]!}`;

/** What the app writes to its store, read from its messages to the database worker. */
interface Writes {
  places: { segment: number; char: number; done: boolean }[];
  progress: { segment: number; done: boolean }[];
}

/** Keep every save of the reading place and every page recorded as read, and when each is done. */
async function watchWrites(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const writes: Writes = { places: [], progress: [] };
    (window as unknown as { __writes: Writes }).__writes = writes;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      const m = msg as { id?: number } | null;
      const text = m && typeof m.id === "number" ? JSON.stringify(m) : "";
      const num = (key: string, from: number) =>
        Number(new RegExp(`${key}\\\\*":(\\d+)`).exec(text.slice(from))?.[1] ?? -1);
      const at = (type: string) => text.indexOf(type);
      // Reads (the cleanup of old events asks for the places too) are not writes.
      if (m && !text.includes('"sql":"SELECT')) {
        let entry: { done: boolean } | null = null;
        if (at("ReadingPlace") >= 0) {
          const place = {
            segment: num("segment", at("ReadingPlace")),
            char: num("char", at("ReadingPlace")),
            done: false,
          };
          writes.places.push(place);
          entry = place;
        } else if (at("ReadingProgress") >= 0) {
          const read = { segment: num("segment", at("ReadingProgress")), done: false };
          writes.progress.push(read);
          entry = read;
        }
        if (entry) {
          const id = m.id!;
          const mine = entry;
          this.addEventListener("message", (ev: MessageEvent<{ id?: number }>) => {
            if (ev.data?.id === id) mine.done = true;
          });
        }
      }
      return post.call(this, msg, ...rest);
    } as typeof Worker.prototype.postMessage;
  });
}

const writes = (page: Page) =>
  page.evaluate(() => (window as unknown as { __writes: Writes }).__writes);

/** The long text: 28 paragraphs of six sentences, each with two nouns of its own. */
const DEEP_TEXT = Array.from({ length: PARAGRAPHS }, (_, q) =>
  Array.from(
    { length: 6 },
    (_, k) =>
      `De ${noun(q * 6 + k)} staat bij de ${noun(900 + q * 6 + k)} in ${parName(q)} en de buurvrouw koopt verse kaas.`,
  ).join(" "),
).join("\n\n");
/** Its tokens and segments, as the app makes them (the fake analysis, the app's own cut). */
const DEEP_TOKENS = analyze(DEEP_TEXT).tokens;
const DEEP_SEGMENTS = segmentTokens(DEEP_TOKENS, undefined, DEEP_TEXT);
const segmentOfToken = (i: number) =>
  DEEP_SEGMENTS.findIndex((s) => i >= s.tokenStart && i < s.tokenEnd);
const segmentOfChar = (c: number) =>
  DEEP_SEGMENTS.findIndex((s) => c >= s.charStart && c < s.charEnd);
/** The segments of the words that are in one segment only (the nouns, the paragraph names). */
const OWN_WORDS = (() => {
  const where = new Map<string, Set<number>>();
  for (const t of DEEP_TOKENS)
    if (t.is_word) {
      const key = t.text.toLowerCase();
      if (!where.has(key)) where.set(key, new Set());
      where.get(key)!.add(segmentOfToken(t.i));
    }
  return new Map([...where].filter(([, s]) => s.size === 1).map(([w, s]) => [w, [...s][0]!]));
})();
/** The segments a request for English is for, from its words or sentences. */
const segmentsOf = (body: string): number[] => {
  const out = new Set<number>();
  for (const m of body.matchAll(/\p{L}+/gu)) {
    const seg = OWN_WORDS.get(m[0].toLowerCase());
    if (seg !== undefined) out.add(seg);
  }
  return [...out].sort((a, b) => a - b);
};

/** The reading place saved last, once every write is done: its segment, char and word. */
interface Place {
  segment: number;
  char: number;
  word: number;
}

/**
 * The long text read to 60 % in Scroll, then opened again in Book in `mode`, its English
 * answered 350 ms a request, one at a time. Returns the segments of each request, in order, and
 * the saved place it opened at.
 */
async function openDeep(
  page: Page,
  mode: RegExp,
  english: English,
): Promise<{ asked: number[][]; place: Place }> {
  await page.addInitScript(() => {
    (window as unknown as { VuurtorenKeys: object }).VuurtorenKeys = { setVolumeKeys: () => {} };
    (window as unknown as { VuurtorenScreen: object }).VuurtorenScreen = { setImmersive: () => {} };
  });
  await watchWrites(page);
  await fakeNlp(page);
  await fakeAnki(page);
  // No English stored with the text: the pages ask for theirs.
  await page.route("**/nlp/translate**", (r) =>
    r.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  const prefer = (pages: "turn" | "scroll") =>
    page.evaluate((p) => {
      const key = "vuurtoren-reader-prefs";
      const now = JSON.parse(localStorage.getItem(key) ?? "{}") as object;
      localStorage.setItem(key, JSON.stringify({ ...now, pages: p }));
    }, pages);
  await page.goto("/");
  await finishOnboarding(page);
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  const story = page.url();
  // Read to 60 % in Scroll, which records the pages passed and saves the place.
  await prefer("scroll");
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(DEEP_TEXT);
  await page.getByRole("button", { name: "Add text" }).click();
  await page.waitForURL(/\/read\//);
  await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
  // The app's tokens are the ones the test cut into segments.
  for (const q of [0, 20])
    await expect(
      page.locator(
        `.scroll-flow .k-tok[data-i="${DEEP_TOKENS.find((t) => t.text === parName(q))!.i}"]`,
      ),
    ).toHaveText(parName(q));
  const path = new URL(page.url()).pathname;
  await page.evaluate(() => {
    const el = document.querySelector(".scroll-flow")!;
    el.scrollTop = el.scrollHeight * 0.6;
  });
  // The pages passed are recorded one after another, and the place is saved after a pause. A
  // place saved while pages were still being recorded has an older segment than its word: then
  // scroll a little more, and the place is saved again.
  let place: Place | null = null;
  await expect
    .poll(
      async () => {
        const w = await writes(page);
        const last = w.places.at(-1);
        const busy = [...w.places, ...w.progress].some((x) => !x.done);
        if (!busy && last && last.segment === segmentOfChar(last.char)) {
          const recorded = new Set(w.progress.map((x) => x.segment));
          if (Array.from({ length: last.segment }, (_, k) => k).every((k) => recorded.has(k))) {
            const word = DEEP_TOKENS.find((t) => t.start <= last.char && last.char < t.end)!.i;
            place = { segment: last.segment, char: last.char, word };
            return true;
          }
        }
        if (!busy)
          await page.evaluate(() => document.querySelector(".scroll-flow")!.scrollBy(0, 40));
        return false;
      },
      { timeout: 30_000, intervals: [2000] },
    )
    .toBe(true);
  // The mode is chosen in another text, so the long one opens in it.
  await prefer("turn");
  await page.goto(story);
  await expect(page.locator(".book .k-reader .k-tok").first()).toBeVisible();
  await chooseMode(page, mode);
  await englishIn(page, english);

  const asked: number[][] = [];
  let line: Promise<unknown> = Promise.resolve();
  await page.route(/\/nlp\/(gloss|translate\/pairs)/, async (route) => {
    const raw = route.request().postData() ?? "{}";
    const segs = segmentsOf(raw);
    if (raw.includes("par")) asked.push(segs);
    line = line.then(() => new Promise((r) => setTimeout(r, 350)));
    await line;
    const body = JSON.parse(raw) as { words?: string[]; items?: { text: string }[] };
    const answer = body.items
      ? body.items.map(({ text: t }) => ({
          text: t,
          translation: `[en] ${t} and some more English`,
          source: "mt",
          english: [],
          words: [],
          pairs: [],
        }))
      : Object.fromEntries(
          (body.words ?? []).map((w) => [w, [{ pos: "noun", article: null, glosses: [wide(w)] }]]),
        );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(answer),
    });
  });
  // Every change of the first word on screen or of the flow's place, from the opening on.
  await page.evaluate((name) => {
    const w = window as unknown as { __moves: number[]; __seen: string[] };
    w.__moves = [];
    w.__seen = [];
    let lastX: number | null = null;
    const look = () => {
      requestAnimationFrame(look);
      const flow = document.querySelector<HTMLElement>(".book > .book-inner .book-flow");
      if (!flow?.textContent?.includes(name)) return;
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      const x = new DOMMatrix(getComputedStyle(flow).transform).m41;
      const first = [...flow.querySelectorAll<HTMLElement>(".k-tok[data-i]")].find((t) => {
        const r = t.getBoundingClientRect();
        return r.left >= vp.left && r.right <= vp.right;
      });
      const now = `${first?.dataset["i"]} ${x}`;
      if (now !== w.__seen.at(-1)) w.__seen.push(now);
      if (lastX !== null && x !== lastX) w.__moves.push(x);
      lastX = x;
    };
    requestAnimationFrame(look);
  }, parName(20));
  await page.evaluate((to) => history.pushState({}, "", to), path);
  await expect(page.locator(".book .k-tok", { hasText: parName(20) }).first()).toBeAttached();
  return { asked, place: place! };
}

for (const [name, mode] of [
  ["gloss", /^Gloss/],
  ["side by side", /^Side by side/],
] as const)
  test(`${name}: a text opened far in asks only for the pages near the reader`, async ({
    page,
  }) => {
    const english = englishRequests(page);
    const { asked, place } = await openDeep(page, mode, english);
    await englishIn(page, english);
    const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen);
    console.log(
      `${name} far in: place segment ${place.segment}, word ${place.word}; asked ${JSON.stringify(asked)}; ${seen.length} screens seen: ${seen.join(", ")}`,
    );
    const current = place.segment;
    expect(current, "opened far in").toBeGreaterThan(5);
    // Each request is for one segment, none before the one behind the reader.
    for (const segs of asked) expect(segs, `asked for: ${JSON.stringify(asked)}`).toHaveLength(1);
    const order = asked.map((s) => s[0]!);
    for (const seg of order)
      expect(seg, `asked for: ${JSON.stringify(order)}`).toBeGreaterThanOrEqual(current - 1);
    // The page on screen first, the one behind it last.
    expect(order[0], `asked for: ${JSON.stringify(order)}`).toBe(current);
    expect(order.at(-1), `asked for: ${JSON.stringify(order)}`).toBe(current - 1);
    // Once the English is in, the saved place's own word is on screen.
    expect(await onScreen(page, place.word), `the place's word; seen: ${seen.join(", ")}`).toBe(
      true,
    );
    // Nothing moves once it is in: a window in which nothing may happen.
    const word = await firstWordOnScreen(page);
    const x = await flowX(page);
    await page.waitForTimeout(1000);
    expect(await firstWordOnScreen(page)).toBe(word);
    expect(await flowX(page)).toBe(x);
    // The pages around the place are in, so each turn moves the text once, no more.
    for (let k = 1; k <= 3; k++) await turnAndHold(page, english, k);
  });
