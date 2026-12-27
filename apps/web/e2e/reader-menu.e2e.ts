/** With the Reading mode menu or More open, a tap beside it closes the menu and does nothing else. */
import { expect, type Page, test } from "@playwright/test";
import { withControls } from "./phoneSupport.js";
import { CARD, openStory } from "./reader.js";

const PHONE = { width: 412, height: 915 };
const COMPUTER = { width: 1440, height: 900 };
const MODE = { button: /^Reading mode: /, menu: ".mode-pop" };
const MORE = { button: /^More reading options$/, menu: ".rmenu" };
type Menu = typeof MODE;
type Point = { x: number; y: number };

/** What a tap on the page can change: the place, the bars and the word card. */
const state = (page: Page) =>
  page.evaluate((card) => {
    return {
      line: document.querySelector(".book-left")?.textContent,
      scrolled: document.querySelector(".scroll-flow")?.scrollTop ?? 0,
      bare: document.documentElement.hasAttribute("data-book-bare"),
      cards: document.querySelectorAll(card).length,
    };
  }, CARD);

/** A word on the screen, below where the menus reach. */
const aWord = (page: Page): Promise<Point> =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll(".k-reader .k-tok")) {
      const r = el.getClientRects()[0];
      if (!r || r.left < 20 || r.right > innerWidth - 20) continue;
      if (r.top < innerHeight * 0.6 || r.bottom > innerHeight - 140) continue;
      const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      if (document.elementFromPoint(p.x, p.y) === el) return p;
    }
    throw new Error("no word");
  });

/** The right edge of the page, where a tap turns a Book page. */
const theEdge = async (page: Page): Promise<Point> => {
  const box = (await page.locator(".book, .scroll-flow").first().boundingBox())!;
  return { x: box.x + box.width - 8, y: box.y + box.height * 0.7 };
};

/** A point of the slider, `share` of the way along it. */
const onSlider = async (page: Page, share: number): Promise<Point> => {
  const box = (await page.getByRole("slider", { name: "Where in the text" }).boundingBox())!;
  return { x: box.x + box.width * share, y: box.y + box.height / 2 };
};

async function drag(page: Page, from: Point, to: Point, touch: boolean): Promise<void> {
  if (!touch) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at: Point[]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at });
  await send("touchStart", [from]);
  for (let k = 1; k <= 8; k++)
    await send("touchMove", [{ x: from.x + ((to.x - from.x) * k) / 8, y: from.y }]);
  await send("touchEnd", []);
}

for (const touch of [true, false]) {
  test.describe(touch ? "a phone" : "a narrow window with a mouse", () => {
    test.use({ viewport: PHONE, hasTouch: touch, isMobile: touch });
    const tap = (page: Page, p: Point) =>
      touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y);

    for (const pages of ["turn", "scroll"]) {
      for (const menu of [MODE, MORE] as Menu[]) {
        const name = menu === MODE ? "Reading mode" : "More";
        const open = async (page: Page) => {
          await withControls(page, async () => {
            await page.getByRole("button", { name: menu.button }).click({ timeout: 2000 });
            await expect(page.locator(menu.menu)).toBeVisible({ timeout: 2000 });
          });
        };

        test(`${name}, ${pages}: a tap beside it only closes it`, async ({ page }) => {
          await openStory(page, { pages });
          const places = [aWord, theEdge];
          if (pages === "turn") places.push((p) => onSlider(p, 0.8));
          for (const place of places) {
            await withControls(page, async () => {});
            const point = await place(page);
            await open(page);
            const before = await state(page);
            await tap(page, point);
            await expect(page.locator(menu.menu)).toHaveCount(0);
            // Time for a turn, a card or the bars to show, had the tap reached them.
            await page.waitForTimeout(700);
            expect(await state(page)).toEqual(before);
          }
          // With no menu open a word answers as before.
          await withControls(page, async () => {});
          await tap(page, await aWord(page));
          await expect(page.locator(CARD)).toBeVisible();
        });
      }
    }

    test("moving the slider closes More and goes on to that place", async ({ page }) => {
      await openStory(page, { pages: "turn" });
      await withControls(page, async () => {
        await page.getByRole("button", { name: MORE.button }).click({ timeout: 2000 });
        await expect(page.locator(MORE.menu)).toBeVisible({ timeout: 2000 });
      });
      const before = await state(page);
      await drag(page, await onSlider(page, 0.02), await onSlider(page, 0.6), touch);
      await expect(page.locator(MORE.menu)).toHaveCount(0);
      await expect.poll(async () => (await state(page)).line).not.toBe(before.line);
    });
  });
}

test.describe("a computer", () => {
  test.use({ viewport: COMPUTER });
  for (const pages of ["turn", "scroll"]) {
    test(`More, ${pages}: a click beside it only closes it`, async ({ page }) => {
      await openStory(page, { pages });
      const points = [await aWord(page), await theEdge(page)];
      if (pages === "turn") points.push(await onSlider(page, 0.8));
      for (const point of points) {
        await page.getByRole("button", { name: MORE.button }).click();
        await expect(page.locator(MORE.menu)).toBeVisible();
        const before = await state(page);
        await page.mouse.click(point.x, point.y);
        await expect(page.locator(MORE.menu)).toHaveCount(0);
        await page.waitForTimeout(700);
        expect(await state(page)).toEqual(before);
      }
    });
  }
});
