/** Show grammar on the page itself: what its dots and its chip may not change or cover. */
import { type Page, expect, test } from "@playwright/test";
import { barsUp, openStory } from "./reader.js";

const chip = (page: Page) => page.getByRole("group", { name: "Show grammar" });
const card = (page: Page) =>
  page.locator('.k-sheet[data-live="page"][data-state="open"], .inspector-panel:not([inert])');

/** A text with grammar in it. */
async function openUtrecht(page: Page, pages: "turn" | "scroll"): Promise<void> {
  await openStory(page, { pages, turn: "none" });
  await page.goto("/read/t-utrecht");
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.waitForTimeout(800);
}

/** Its first topic that is on the screen. */
async function showGrammar(page: Page): Promise<void> {
  await barsUp(page);
  await page.getByRole("button", { name: "More reading options" }).click();
  await page.getByRole("menuitem", { name: /^Show grammar/ }).click();
  await page.getByRole("option").first().click();
  await expect(chip(page)).toBeVisible();
}

/** The last value: the highest window in which the button to practice can be at the page's foot. */
for (const [name, use, highest] of [
  ["phone 412px", { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }, 400],
  ["computer 1440px", { viewport: { width: 1440, height: 900 } }, 360],
] as const)
  test.describe(name, () => {
    test.use(use);

    test("Scroll: a word with a dotted line has the box of the words beside it", async ({
      page,
    }) => {
      await openUtrecht(page, "scroll");
      /** Each word that is not in a heading, by its top and its height. */
      const boxes = () =>
        page.locator(".scroll-flow p:not(.k-head) .k-tok").evaluateAll((els) =>
          els.map((el) => {
            const r = el.getClientRects()[0]!;
            return [r.top, r.height].map((n) => Math.round(n * 10) / 10);
          }),
        );
      const before = await boxes();
      await showGrammar(page);
      await expect(page.locator(".scroll-flow .k-tok--spot").first()).toBeAttached();
      const after = await boxes();
      expect([...new Set(after.map(([, height]) => height))]).toHaveLength(1);
      // And no line moved for it.
      expect(after.map(([top]) => top)).toEqual(before.map(([top]) => top));
    });

    test("Book: the chip never covers the button to practice", async ({ page }) => {
      await openUtrecht(page, "turn");
      for (const i of [8, 12]) {
        await page.locator(".book .k-tok").nth(i).click();
        await expect(card(page)).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(card(page)).toHaveCount(0);
      }
      await showGrammar(page);
      const width = page.viewportSize()!.width;
      let above = 0;
      // The text is one page: in some of these windows the button is at its foot.
      for (let height = highest; height >= highest - 56; height -= 4) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(300);
        // A phone puts its bars and the chip away by itself after 4 s.
        await expect(async () => {
          await barsUp(page);
          await expect(chip(page)).toBeVisible({ timeout: 100 });
        }).toPass();
        const at = await page.evaluate(() => {
          const a = document.querySelector(".book-flow .page-end .k-btn")!.getBoundingClientRect();
          const b = document.querySelector(".gfocus")!.getBoundingClientRect();
          const float = document.querySelector<HTMLElement>(".reader-bottom-body")!;
          return {
            covered: a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
            moved: float.style.translate !== "",
          };
        });
        expect(at.covered, `${height} px`).toBe(false);
        if (at.moved) above++;
      }
      expect(above).toBeGreaterThan(0);
    });
  });
