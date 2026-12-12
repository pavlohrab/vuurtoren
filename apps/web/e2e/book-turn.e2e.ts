/**
 * Book mode's page turn on a phone, with the language server slow to answer (as on a phone
 * network): glosses land while a page turns. Each turn must move the text one screen, once.
 */
import { type CDPSession, type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
// Three turns with pauses, after onboarding and a pasted text: longer than the 60 s default.
test.describe.configure({ timeout: 120_000 });

/** The fake language server answers glosses after `ms`, as a slow phone network does. */
export async function slowGlosses(page: Page, ms: number): Promise<void> {
  await page.route("**/nlp/gloss", async (route) => {
    const body = route.request().postDataJSON() as { words?: string[] };
    await new Promise((r) => setTimeout(r, ms));
    const answer = (w: string) => [{ pos: "noun", article: null, glosses: [`the ${w} thing`] }];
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
async function openIn(page: Page, mode: RegExp): Promise<void> {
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
  const nouns =
    "huis boom fiets stad kerk water brug markt school tuin raam deur straat trein boek kaart weg dorp veld zee".split(
      " ",
    );
  let text = "";
  for (let k = 0; k < 60; k++)
    text += `De ${nouns[k % 20]} staat bij de ${nouns[(k * 7 + 3) % 20]} en de buurvrouw koopt verse kaas op de markt van het ${nouns[(k * 3 + 1) % 20]}. `;
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Add text" }).click();
  await page.waitForURL(/\/read\//);
  await expect(page.locator(".book .k-reader .k-tok").first()).toBeVisible();
  await chooseMode(page, mode);
  await page.waitForTimeout(2500);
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
}

/** Switch the reading mode from the mode menu. */
async function chooseMode(page: Page, mode: RegExp): Promise<void> {
  const menu = page.getByRole("button", { name: /^Reading mode:/ });
  if (!(await menu.isVisible()))
    await page.getByRole("button", { name: "Reading controls" }).click();
  await menu.click();
  await page.getByRole("radio", { name: mode }).click();
  await expect(page.getByRole("radiogroup", { name: "Reading mode" })).toBeHidden();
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

/** The gloss requests still waiting for an answer, counted from now. */
function glossRequests(page: Page): () => number {
  let open = 0;
  const gloss = (url: string) => url.includes("/nlp/gloss");
  page.on("request", (r) => {
    if (gloss(r.url())) open++;
  });
  const done = (r: { url: () => string }) => {
    if (gloss(r.url())) open--;
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return () => open;
}

const volumeKey = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __vuurtorenVolumeKey: (d: number) => void }).__vuurtorenVolumeKey(1),
  );

/**
 * One turn, then the text stays still: it moves once, and from the end of the turn until a
 * second after every answer is in, the screen shows the same words.
 */
async function turnAndHold(page: Page, pending: () => number, k: number): Promise<void> {
  await moves(page);
  const before = await firstWordOnScreen(page);
  await volumeKey(page);
  // The turn is over.
  await page.waitForTimeout(1000);
  const word = await firstWordOnScreen(page);
  const x = await flowX(page);
  await expect.poll(pending, { timeout: 15_000 }).toBe(0);
  await page.waitForTimeout(1000);
  expect(word, `turn ${k}: a page on`).toBeGreaterThan(before);
  expect(await firstWordOnScreen(page), `turn ${k}: the same first word`).toBe(word);
  expect(await flowX(page), `turn ${k}: the text stays`).toBe(x);
  expect(await moves(page), `turn ${k}: the text moves once`).toHaveLength(1);
}

test("gloss: the text stays still after a turn", async ({ page }) => {
  const pending = glossRequests(page);
  await openInGloss(page);
  // Six turns: into the third segment, where the first one used to lose its English.
  for (let k = 1; k <= 6; k++) await turnAndHold(page, pending, k);
});

test("gloss: an answer for the page on screen does not move it", async ({ page }) => {
  const pending = glossRequests(page);
  await openIn(page, /^Read/);
  // Gloss is chosen and the page turns before the English of the page on screen is in: it
  // lands after the turn.
  await page.unroute("**/nlp/gloss");
  await slowGlosses(page, 2500);
  await chooseMode(page, /^Gloss/);
  await turnAndHold(page, pending, 1);
});

test("read: leaving the first page does not jump back", async ({ page }) => {
  await openIn(page, /^Read/);
  await expect(page.locator(".reader-hard")).toBeVisible();
  const pending = () => 0;
  for (let k = 1; k <= 3; k++) await turnAndHold(page, pending, k);
});

test("side by side: the text stays still after a turn", async ({ page }) => {
  await openIn(page, /^Side by side/);
  const pending = () => 0;
  for (let k = 1; k <= 3; k++) await turnAndHold(page, pending, k);
});
