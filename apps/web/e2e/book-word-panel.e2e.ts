/**
 * Book on a computer beside the word panel: two pages while both have a full enough line, the
 * tapped word on show as the panel opens and closes, and the reader back at the same words.
 */
import { type Page, expect, test } from "@playwright/test";
import { openStory, swipe } from "./reader.js";

/** The book as it stands: pages on show, the first and the last word on them. */
const book = (page: Page) =>
  page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>(".book")!;
    const view = stage.querySelector(".book-inner .book-vp")!.getBoundingClientRect();
    const on = [...stage.querySelectorAll<HTMLElement>(".book-inner .k-tok[data-i]")]
      .filter((w) => {
        const r = w.getClientRects()[0];
        return !!r && r.left >= view.left - 1 && r.left < view.right;
      })
      .map((w) => Number(w.dataset["i"]));
    return { pages: stage.style.getPropertyValue("--book-per"), first: on[0]!, last: on.at(-1)! };
  });

for (const { width, size, open } of [
  { width: 1440, size: 2, open: "2" },
  { width: 1440, size: 4, open: "1" },
  { width: 1600, size: 2, open: "2" },
  { width: 1280, size: 2, open: "1" },
  { width: 1024, size: 2, open: "1" },
])
  test.describe(`computer ${width}px, text size ${size}`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: false, isMobile: false });

    test("the last word of the pages is on show beside its panel, and the book comes back", async ({
      page,
    }) => {
      await openStory(page, { pages: "turn", spread: true, turn: "none", size });
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(400);
      const before = await book(page);
      const word = page.locator(`.book > .book-inner .k-tok[data-i="${before.last}"]`);
      await word.click({ position: { x: 3, y: 8 } });
      await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
      await page.waitForTimeout(500);
      const beside = await book(page);
      expect(beside.pages).toBe(open);
      expect(beside.first).toBeLessThanOrEqual(before.last);
      expect(beside.last).toBeGreaterThanOrEqual(before.last);

      await page.keyboard.press("Escape");
      await expect(page.locator(".shell")).not.toHaveAttribute("data-inspector", "open");
      await page.waitForTimeout(500);
      expect(await book(page)).toEqual(before);
    });
  });

for (const width of [1024, 1440, 1720])
  test.describe(`computer ${width}px, Book: Contents opened after the card`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: false, isMobile: false });

    test("each word tapped on the pages stays on show, and the book comes back", async ({
      page,
    }) => {
      await openStory(page, { pages: "turn", spread: true, turn: "none", size: 2 });
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(400);
      const before = await book(page);
      const contents = page.locator(".rbar-contents:visible");
      for (const share of [0.4, 0.7, 1]) {
        const i = Math.round(before.first + (before.last - before.first) * share);
        // The number may be a full stop's: the word before it. A word broken over two lines is
        // tapped on its first one.
        const near = await page.evaluate((n) => {
          const word = [
            ...document.querySelectorAll<HTMLElement>(".book > .book-inner .k-tok[data-i]"),
          ].filter((w) => Number(w.dataset["i"]) <= n);
          const r = word.at(-1)!.getClientRects()[0]!;
          return { i: Number(word.at(-1)!.dataset["i"]), x: r.left + 3, y: r.top + 8 };
        }, i);
        await page.mouse.click(near.x, near.y);
        await page.waitForTimeout(500);
        await contents.click();
        await page.waitForTimeout(600);
        const both = await book(page);
        expect(both.first, `${share}: both`).toBeLessThanOrEqual(near.i);
        expect(both.last, `${share}: both`).toBeGreaterThanOrEqual(near.i);
        await contents.click();
        await page.waitForTimeout(600);
        await page.locator(".inspector-panel .k-wc-close").click();
        await page.waitForTimeout(600);
        expect(await book(page), `${share}: as before`).toEqual(before);
        // With the card closed Contents keeps to the pages that were on show.
        await contents.click();
        await page.waitForTimeout(600);
        const alone = await book(page);
        expect(alone.last, `${share}: Contents alone`).toBeGreaterThanOrEqual(before.first);
        expect(alone.first, `${share}: Contents alone`).toBeLessThanOrEqual(before.last);
        await contents.click();
        await page.waitForTimeout(600);
        expect(await book(page), `${share}: Contents closed`).toEqual(before);
      }
    });
  });

test.describe("computer 1440px", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

  test("the paper lies inside the page, and the speaker stands at the panel's edge", async ({
    page,
  }) => {
    await openStory(page, { pages: "turn", spread: true });
    await page.locator(".book > .book-inner .k-tok").nth(12).click();
    await page.waitForTimeout(500);
    const at = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [stage, paper] = [box(".book"), box(".book > .book-inner > .book-paper")];
      const pane = box(".inspector-panel .k-wc-pane:not([inert]) .k-wc-head");
      const speaker = box(".inspector-panel .k-wc-pane:not([inert]) .k-wc-head > :last-child");
      return [paper.left - stage.left, stage.right - paper.right, pane.right - speaker.right];
    });
    expect(at[0]).toBeGreaterThanOrEqual(2);
    expect(at[1]).toBeGreaterThanOrEqual(2);
    expect(Math.abs(at[2]!)).toBeLessThanOrEqual(1);
  });
});

/** The word that has the focus, the text itself ("text"), or what else has it. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement as HTMLElement | null;
    return at?.matches(".book, .scroll-flow") ? "text" : (at?.dataset["i"] ?? at?.tagName);
  });
/** Tap a word near the top of the text on show; its number. */
async function tapWord(page: Page, touch = false): Promise<string> {
  const i = await page.evaluate(() => {
    const view = document.querySelector(".book-inner .book-vp, .scroll-flow")!;
    const box = view.getBoundingClientRect();
    return [...view.querySelectorAll<HTMLElement>(".k-tok[data-i]:not(.k-head *)")].find((w) => {
      const r = w.getBoundingClientRect();
      return r.left > box.left + 60 && r.right < box.right && r.top > box.top + 90;
    })!.dataset["i"]!;
  });
  const word = page.locator(`:is(.book-inner .book-vp, .scroll-flow) .k-tok[data-i="${i}"]`);
  await (touch ? word.tap() : word.click());
  await page.waitForTimeout(700);
  return i;
}
/** The first word on the pages after the text is opened again: the place that was saved. */
const placeOnReturn = async (page: Page) => {
  await page.waitForTimeout(1500);
  await page.goBack();
  await expect(page.locator(".book")).toHaveCount(0);
  await page.goForward();
  await expect(page.locator(".book .k-tok").first()).toBeVisible();
  await page.waitForTimeout(800);
  return (await book(page)).first;
};

for (const width of [1024, 1440])
  test.describe(`computer ${width}px, Book: turning with the panel open`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: false, isMobile: false });

    for (const turnBy of ["key", "edge"] as const)
      for (const closeBy of ["Escape", "×"] as const)
        test(`turned by ${turnBy}, closed by ${closeBy}: the reader stays there`, async ({
          page,
        }) => {
          await openStory(page, { pages: "turn", spread: true, turn: "none", size: 2 });
          await tapWord(page);
          const stage = (await page.locator(".book").boundingBox())!;
          for (let k = 0; k < 2; k++) {
            if (turnBy === "key") {
              if (k === 0) await page.locator(".inspector-panel .k-wc-close").focus();
              await page.keyboard.press("ArrowRight");
            } else await page.mouse.click(stage.x + stage.width - 8, stage.y + 400);
            await page.waitForTimeout(500);
          }
          const there = await book(page);
          expect(there.first).toBeGreaterThan(200);
          if (closeBy === "Escape") await page.keyboard.press("Escape");
          else await page.locator(".inspector-panel .k-wc-close").click();
          await expect(page.locator(".shell")).not.toHaveAttribute("data-inspector", "open");
          await page.waitForTimeout(700);
          const after = await book(page);
          expect(after.first).toBeLessThanOrEqual(there.first);
          expect(after.last).toBeGreaterThanOrEqual(there.first);
          const place = after.first;
          // The next key turns on from here.
          expect(await focused(page)).toBe("text");
          await page.keyboard.press("ArrowRight");
          await page.waitForTimeout(500);
          const next = await book(page);
          expect(next.first).toBeGreaterThan(after.first);
          await page.keyboard.press("ArrowLeft");
          await page.waitForTimeout(500);
          // Tab goes to a word on show, not to the first word of the text.
          await page.keyboard.press("Tab");
          await page.waitForTimeout(300);
          expect(Number(await focused(page))).toBe((await book(page)).first);
          // Opened again, the text is where the reader was.
          expect(await placeOnReturn(page)).toBe(place);
        });
  });

for (const width of [1024, 1440])
  test.describe(`computer ${width}px, Scroll with Contents open`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: false, isMobile: false });

    test("the lowest word shows beside its panel, and the text comes back", async ({ page }) => {
      await openStory(page, { pages: "scroll" });
      await page.locator(".rbar-contents:visible").click();
      await page.waitForTimeout(500);
      const lowest = await page.evaluate(() => {
        const room = document.querySelector(".scroll-flow")!.getBoundingClientRect();
        const on = [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")];
        return on.filter((w) => w.getBoundingClientRect().bottom <= room.bottom - 4).at(-1)!
          .dataset["i"];
      });
      const word = page.locator(`.scroll-flow .k-tok[data-i="${lowest}"]`);
      const top = async () => (await word.boundingBox())!.y;
      const before = await top();
      await word.click({ position: { x: 3, y: 8 } });
      await page.waitForTimeout(900);
      const room = (await page.locator(".scroll-flow").boundingBox())!;
      const at = (await word.boundingBox())!;
      expect(at.y + at.height).toBeLessThanOrEqual(room.y + room.height);
      expect(at.y).toBeGreaterThanOrEqual(room.y);
      await page.locator(".inspector-panel .k-wc-close").click();
      await page.waitForTimeout(900);
      expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
    });
  });

for (const { name, width, touch } of [
  { name: "computer 1440px", width: 1440, touch: false },
  { name: "phone 412px", width: 412, touch: true },
])
  test.describe(`${name}, Scroll: on with the card open`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: touch, isMobile: touch });

    test("closing it leaves the text there, and so does the next key", async ({ page }) => {
      await openStory(page, { pages: "scroll" });
      await tapWord(page, touch);
      const top = () => page.locator(".scroll-flow").evaluate((el) => el.scrollTop);
      await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop += 1200));
      await page.waitForTimeout(700);
      const there = await top();
      expect(there).toBeGreaterThan(1000);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(900);
      expect(await focused(page)).toBe("text");
      // The text is wider again on a computer: its first word is kept, so it is not at the start.
      const after = await top();
      expect(after).toBeGreaterThan(there * 0.6);
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(900);
      expect(await top()).toBeGreaterThan(after);
    });
  });

test.describe("phone 412px, Book", () => {
  test.use({ viewport: { width: 412, height: 800 }, hasTouch: true, isMobile: true });

  test("a swipe with the word card open: closing it leaves the reader on that page", async ({
    page,
  }) => {
    await openStory(page, { pages: "turn" });
    await tapWord(page, true);
    const first = await book(page);
    await swipe(page, [340, 200], [60, 200]);
    await page.waitForTimeout(1200);
    const there = await book(page);
    expect(there.first).toBeGreaterThan(first.last);
    if (await page.locator('.k-sheet[data-state="open"]').count())
      await page.keyboard.press("Escape");
    await page.waitForTimeout(900);
    expect(await book(page)).toEqual(there);
  });
});

test.describe("computer 1440px, Book with its page turn", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

  test("closed while the page still turns: the reader gets to the next page", async ({ page }) => {
    await openStory(page, { pages: "turn", spread: true, size: 2 });
    await tapWord(page);
    const before = await book(page);
    await page.locator(".inspector-panel .k-wc-close").focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(80);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1800);
    expect((await book(page)).last).toBeGreaterThan(before.last);
    expect(await focused(page)).toBe("text");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(1500);
    expect((await book(page)).first).toBeGreaterThan(before.last);
  });

  test("Tab while the page still turns: the turn goes on, and the next Tab is on that page", async ({
    page,
  }) => {
    await openStory(page, { pages: "turn", spread: true, size: 2 });
    await tapWord(page);
    const before = await book(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(700);
    await page.locator(".book").evaluate((el: HTMLElement) => {
      el.tabIndex = -1;
      el.focus({ preventScroll: true });
    });
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(80);
    await page.keyboard.press("Tab");
    expect(await focused(page)).toBe("text");
    await page.waitForTimeout(1800);
    const there = await book(page);
    expect(there.first).toBeGreaterThan(before.first);
    await page.keyboard.press("Tab");
    await page.waitForTimeout(300);
    expect(Number(await focused(page))).toBe(there.first);
    expect(await book(page)).toEqual(there);
  });
});
