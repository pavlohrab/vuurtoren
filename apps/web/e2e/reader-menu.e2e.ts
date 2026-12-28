/**
 * With the Reading mode menu or More open, a tap beside it closes the menu and does nothing else.
 * The buttons of the bar work at the first tap.
 */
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
    await send("touchMove", [
      { x: from.x + ((to.x - from.x) * k) / 8, y: from.y + ((to.y - from.y) * k) / 8 },
    ]);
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

        test(`${name}, ${pages}: a drag or the wheel on it only closes it`, async ({ page }) => {
          await openStory(page, { pages });
          // A swipe turns a Book page; a drag up moves the scrolled text.
          const swipe = (from: Point) => {
            // Toward the middle, so it ends on the page.
            const across = from.x < PHONE.width / 2 ? 200 : -200;
            const to =
              pages === "turn" ? { x: from.x + across, y: from.y } : { x: from.x, y: from.y - 300 };
            return drag(page, from, to, touch);
          };
          const wheel = async (from: Point) => {
            await page.mouse.move(from.x, from.y);
            await page.mouse.wheel(0, 400);
          };
          for (const gesture of [swipe, wheel]) {
            await withControls(page, async () => {});
            const from = await aWord(page);
            await open(page);
            const before = await state(page);
            await gesture(from);
            await expect(page.locator(menu.menu)).toHaveCount(0);
            await page.waitForTimeout(700);
            expect(await state(page)).toEqual(before);
          }
        });
      }
    }

    for (const menu of [MODE, MORE] as Menu[]) {
      const other = menu === MODE ? MORE : MODE;
      const name = menu === MODE ? "Reading mode" : "More";

      test(`${name}: the bar's buttons work at the first tap`, async ({ page }) => {
        await openStory(page, { pages: "turn" });
        const open = () =>
          withControls(page, async () => {
            await page.getByRole("button", { name: menu.button }).click({ timeout: 2000 });
            await expect(page.locator(menu.menu)).toBeVisible({ timeout: 2000 });
          });
        const tapOn = async (selector: string) => {
          const box = (await page.locator(selector).boundingBox())!;
          await tap(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
        };

        await open();
        await tapOn(".rbar .ribbon");
        await expect(page.locator(".rbar .ribbon")).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator(menu.menu)).toHaveCount(0);

        await open();
        await tapOn(menu === MODE ? ".rbar [aria-label='More reading options']" : ".rbar-mode");
        await expect(page.locator(other.menu)).toBeVisible();
        await expect(page.locator(menu.menu)).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.locator(other.menu)).toHaveCount(0);

        // The title is no button of its own here: it only closes the menu.
        await open();
        await tapOn(".rbar-title");
        await expect(page.locator(menu.menu)).toHaveCount(0);
        await page.waitForTimeout(700);
        await expect(page).toHaveURL(/\/read\//);

        await open();
        await tapOn(".rbar-back");
        await expect(page).not.toHaveURL(/\/read\//);
      });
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
  test("More: the bar's buttons work at the first click", async ({ page }) => {
    await openStory(page, { pages: "turn" });
    const open = async () => {
      await page.getByRole("button", { name: MORE.button }).click();
      await expect(page.locator(MORE.menu)).toBeVisible();
    };
    await open();
    await page.locator(".rbar .ribbon").click({ timeout: 2000 });
    await expect(page.locator(".rbar .ribbon")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(MORE.menu)).toHaveCount(0);
    await open();
    await page.locator(".rbar-back").click({ timeout: 2000 });
    await expect(page).not.toHaveURL(/\/read\//);
  });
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
