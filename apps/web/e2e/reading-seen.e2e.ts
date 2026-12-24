/**
 * What counts as read (algorithms.md 4.9): a part of the text counts after 2 s on screen, and a
 * text is finished when 90% of its characters were seen. A scrub, a jump or a fast scroll adds
 * nothing. A new learner with the real database, at a phone's and a computer's width, in Book and
 * in Scroll. The page's clock is fixed (Playwright's `clock.setFixedTime`) and moved on by hand,
 * so "2 s on screen" is exact and costs no waiting; the timers still run.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { noun } from "./reader.js";

const TITLE = "Wat telt als gelezen";
/** About 1,250 words: several spreads on a computer, many screens on a phone. */
const TEXT = Array.from({ length: 15 }, (_, q) =>
  Array.from(
    { length: 6 },
    (_, k) =>
      `De ${noun(q * 6 + k)} staat bij de ${noun(900 + q * 6 + k)} in het dorp en de buurvrouw koopt verse kaas.`,
  ).join(" "),
).join("\n\n");

/** The seen clock's 2 s (SEEN_MS, packages/core reading/seen.ts), and a bit. */
const SEEN = 2100;
/** Less than 2 s: what a scrub, a jump or a fast scroll leaves a screen on show. */
const PASSING = 300;

type Mode = "turn" | "scroll";

/** The page's clock, fixed, moved on only by `stay`. */
interface Clock {
  stay(ms: number): Promise<void>;
}

/**
 * A new learner (onboarding, the real database) adds the text and opens it in `mode`. The clock
 * is fixed before the text opens, so no screen counts until the test moves the clock on.
 */
async function open(page: Page, width: number, mode: Mode): Promise<Clock> {
  test.setTimeout(150_000);
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(
    (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
    mode,
  );
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  let now = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(now);
  await page.goto("/import");
  await page.getByLabel("Title").fill(TITLE);
  await page.getByLabel("Dutch text", { exact: true }).fill(TEXT);
  await page.getByRole("button", { name: "Add text" }).click();
  await page.waitForURL(/\/read\//, { timeout: 20_000 });
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  return {
    async stay(ms) {
      now += ms;
      await page.clock.setFixedTime(now);
    },
  };
}

/** "3 of 7" in Book's one line: the screen on show and the screens of the text. */
async function bookAt(page: Page): Promise<{ screen: number; screens: number }> {
  const text = (await page.locator(".book-left > span").first().textContent()) ?? "";
  const m = /(\d+) of (\d+)/.exec(text);
  expect(m, text).not.toBeNull();
  return { screen: Number(m![1]), screens: Number(m![2]) };
}

/** Book: turn one screen (a spread on a computer) and wait for the turn to settle. */
async function turn(page: Page): Promise<void> {
  const before = await page.locator(".book-left > span").first().textContent();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".book-left > span").first()).not.toHaveText(before ?? "");
  await turnDone(page);
}

/**
 * Book: no turn under way (no animation runs in the book), then a little for the screen's
 * report, so the clock moves on only once the screen on show has settled.
 */
async function turnDone(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.getAnimations().filter((a) => {
            const el = (a.effect as KeyframeEffect | null)?.target;
            return a.playState === "running" && el instanceof Element && !!el.closest(".book");
          }).length,
      ),
    )
    .toBe(0);
  await page.waitForTimeout(300);
}

/** The minutes the reader says are left, from its one line ("… · 9 min left"). */
async function readerMinutes(page: Page): Promise<number> {
  const text = (await page.locator(".book-left").textContent()) ?? "";
  const m = /(\d+) min left/.exec(text);
  expect(m, text).not.toBeNull();
  return Number(m![1]);
}

/** Scroll: the flow's scroll top, its height and the height on show. */
const flowAt = (page: Page) =>
  page
    .locator(".scroll-flow")
    .evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight }));

/** Scroll: move the flow by `by` px over a few frames, as a hand does, then let it settle. */
async function scrollBy(page: Page, by: number): Promise<void> {
  await page.locator(".scroll-flow").evaluate(
    (el, by) =>
      new Promise<void>((done) => {
        const from = el.scrollTop;
        let n = 0;
        const step = () => {
          n++;
          el.scrollTop = from + (by * n) / 8;
          if (n < 8) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      }),
    by,
  );
  // Longer than Scroll's settle (SETTLE_MS, ScrollFlow.tsx) and the screen's report after it.
  await page.waitForTimeout(500);
}

/**
 * The end of the text. The app shows it in under 0.4 s (measured at 4x CPU throttle). The wait
 * is Playwright's: each visibility check builds an accessibility tree of the whole page, which
 * holds the whole text, on the page's own thread, and with other e2e files running at the same
 * time that took over 10 s.
 */
async function endCard(page: Page): Promise<void> {
  await expect(page.locator(".text-done-check")).toBeVisible({ timeout: 30_000 });
}

/**
 * Pages read this week on Progress, once the count has stopped moving: the last row of the table
 * of "Reading per week". A new learner with nothing done is on day one, which has no table, and
 * only when no day has a page read.
 */
async function pagesRead(page: Page): Promise<number> {
  await page.goto("/progress");
  const stat = page
    .getByRole("table", { name: "Reading per week" })
    .locator("tbody tr:last-child td:last-child");
  const dayOne = page.getByText("Your first week shows here as you study.").first();
  await expect(stat.or(dayOne).first()).toBeAttached();
  if (await dayOne.isVisible()) return 0;
  let last = "";
  await expect
    .poll(
      async () => {
        const now = (await stat.textContent()) ?? "";
        const still = now === last;
        last = now;
        return still;
      },
      { intervals: [400] },
    )
    .toBe(true);
  return Number(last.replace(/\D/g, ""));
}

/** Whether the text is on Your texts' Finished shelf. */
async function expectFinished(page: Page, finished: boolean): Promise<void> {
  await page.goto("/library");
  await expect(page.locator("nav.lib-picker")).toBeVisible();
  const done = page.locator('section[data-shelf-id="auto:done"] .k-cover-title', {
    hasText: TITLE,
  });
  if (finished) await expect(done).toHaveCount(1);
  else await expect(done).toHaveCount(0);
}

/** The minutes left on Read's Continue reading, for this text. */
async function continueMinutes(page: Page): Promise<number> {
  await page.goto("/");
  const cont = page.locator(".td-reading");
  await expect(cont.locator(".cr-t")).toHaveText(TITLE);
  await expect(cont.getByRole("heading", { level: 2 })).toHaveText("Continue reading");
  const text = (await cont.locator(".cr-meta").textContent()) ?? "";
  const m = /(\d+) minutes? left/.exec(text);
  expect(m, text).not.toBeNull();
  return Number(m![1]);
}

for (const width of [412, 1440]) {
  const where = width < 700 ? "phone" : "computer";

  test(`${where} Book: reading page by page finishes the text`, async ({ page }) => {
    const clock = await open(page, width, "turn");
    const { screens } = await bookAt(page);
    expect(screens).toBeGreaterThan(2);
    for (let k = 1; k < screens; k++) {
      await clock.stay(SEEN);
      await turn(page);
    }
    expect((await bookAt(page)).screen).toBe(screens);
    await turnDone(page);
    await clock.stay(SEEN);
    // Past the last screen: the end of the text.
    await page.keyboard.press("ArrowRight");
    await endCard(page);
    await expect(page.getByText(/You read all [\d,]+ words\./)).toBeVisible();
    await expectFinished(page, true);
    expect(await pagesRead(page)).toBeGreaterThan(0);
  });

  test(`${where} Book: a scrub to the end and the last turn finish nothing, and leave the minutes`, async ({
    page,
  }) => {
    const clock = await open(page, width, "turn");
    const minutes = await readerMinutes(page);
    expect(minutes).toBeGreaterThan(1);
    const range = page.locator(".book-scrub input");
    const max = Number(await range.getAttribute("max"));
    await range.evaluate((el, max) => {
      const input = el as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        String(max),
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    }, max);
    await expect.poll(async () => (await bookAt(page)).screen).toBe((await bookAt(page)).screens);
    await turnDone(page);
    await clock.stay(PASSING);
    await page.keyboard.press("ArrowRight");
    await endCard(page);
    await expectFinished(page, false);
    expect(await continueMinutes(page)).toBe(minutes);
    expect(await pagesRead(page)).toBe(0);
  });

  test(`${where} Scroll: reading screen by screen and Finish finish the text`, async ({ page }) => {
    const clock = await open(page, width, "scroll");
    const start = await flowAt(page);
    expect(start.height).toBeGreaterThan(start.view * 2);
    for (;;) {
      await clock.stay(SEEN);
      const at = await flowAt(page);
      if (at.top + at.view >= at.height - 2) break;
      await scrollBy(page, Math.round(at.view * 0.8));
    }
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await endCard(page);
    await expect(page.getByText(/You read all [\d,]+ words\./)).toBeVisible();
    await expectFinished(page, true);
    expect(await pagesRead(page)).toBeGreaterThan(0);
  });

  test(`${where} Scroll: a fast scroll and Finish add no pages and leave the minutes`, async ({
    page,
  }) => {
    const clock = await open(page, width, "scroll");
    await expect(page.locator(".scroll-left")).toHaveText(/min left$/);
    const minutes = Number(
      /(\d+) min left/.exec((await page.locator(".scroll-left").textContent()) ?? "")?.[1],
    );
    expect(minutes).toBeGreaterThan(1);
    for (;;) {
      await clock.stay(PASSING);
      const at = await flowAt(page);
      if (at.top + at.view >= at.height - 2) break;
      await scrollBy(page, at.view);
    }
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await endCard(page);
    expect(await pagesRead(page)).toBe(0);
    await expectFinished(page, false);
    expect(await continueMinutes(page)).toBe(minutes);
  });

  test(`${where} Book: a screen counts after 2 s on show, not before`, async ({ page }) => {
    const clock = await open(page, width, "turn");
    const { screens } = await bookAt(page);
    // The first screen on show for 1.9 s, the second for 2.1 s, the third passed.
    await clock.stay(1900);
    await turn(page);
    await clock.stay(SEEN);
    await turn(page);
    await clock.stay(PASSING);
    // Read's bar: the share seen is the second screen's, about one screen of the text.
    expect(await continueMinutes(page)).toBeGreaterThan(0);
    const done = await page
      .locator(".td-reading .cr-line")
      .evaluate((el) => parseFloat((el as HTMLElement).style.getPropertyValue("--done")) / 100);
    expect(done).toBeGreaterThan(0.5 / screens);
    expect(done).toBeLessThan(1.5 / screens);
  });
}
