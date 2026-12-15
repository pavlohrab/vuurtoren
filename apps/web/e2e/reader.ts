/** What the reader's e2e files share: made-up words, slow English, the demo's long story and a swipe. */
import { type Page, expect } from "@playwright/test";

/** A made-up noun, so its English comes from the fake language server, not from the starter words. */
export const noun = (n: number): string => {
  let w = "";
  for (let k = 0, m = n + 7; k < 4; k++, m = Math.floor(m * 1.7) + 13)
    w += "bdfgklmnprst"[m % 12]! + "aeou"[Math.floor(m / 12) % 4]!;
  return `${w}k`;
};

/** English that is wider than its word. */
export const wide = (w: string) => `the rather long ${w} thing`;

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

/**
 * A long story of several screens to a page, in the demo, in Book. A new learner's start writes 5,000 words
 * to the database first, and with ten tests at once that took 27 of the 60 s a test has.
 */
export async function openDemoStory(page: Page): Promise<void> {
  await page.goto("/?demo");
  await page.goto("/library");
  await page.locator("summary", { hasText: "Other levels" }).first().click();
  await page
    .getByRole("button", { name: /Eline Vere/ })
    .first()
    .click();
  await expect(page.locator(".book .k-tok").first()).toBeVisible();
  await page.waitForTimeout(600);
}

/** Save a screenshot to `dir` as `name`.png, when a folder for screenshots is given. */
export async function shot(page: Page, dir: string | undefined, name: string): Promise<void> {
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

/**
 * A real finger swipe (Chromium's touch input over CDP) from `from` to `to`, in `steps` moves with
 * `pause` ms after each. The browser turns it into touch pointer events, and decides itself
 * whether the page may pan instead (touch-action). `radius` gives the finger a size.
 */
export async function swipe(
  page: Page,
  from: [number, number],
  to: [number, number],
  {
    steps = 6,
    pause = 0,
    radius = true,
  }: { steps?: number; pause?: number; radius?: boolean } = {},
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => [
    radius ? { x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 } : { x, y },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(...from) });
  for (let i = 1; i <= steps; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / steps;
    const y = from[1] + ((to[1] - from[1]) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(x, y) });
    if (pause) await new Promise((r) => setTimeout(r, pause));
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Where the book's text is moved to, in px (0 on the first screen). */
export const flowX = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const flow = document.querySelector<HTMLElement>(".book > .book-inner .book-flow")!;
    return new DOMMatrix(getComputedStyle(flow).transform).m41;
  });

/** The token index of the first word all on the book's screen. */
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
