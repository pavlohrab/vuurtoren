/** Show grammar on the page itself: what its dots and its chip may not change or cover. */
import { type Page, expect, test } from "@playwright/test";
import { barsUp, openStory } from "./reader.js";

const chip = (page: Page) => page.getByRole("group", { name: "Show grammar" });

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

for (const [name, use] of [
  ["phone 412px", { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }],
  ["computer 1440px", { viewport: { width: 1440, height: 900 } }],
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
  });
