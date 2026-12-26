/**
 * Book on a computer beside the word panel: two pages while both have a full enough line, the
 * tapped word on show as the panel opens and closes, and the reader back at the same words.
 */
import { type Page, expect, test } from "@playwright/test";
import { boxOf, openStory } from "./reader.js";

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

test.describe("computer 1440px", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

  test("a page turned beside the panel stays turned when the panel closes", async ({ page }) => {
    await openStory(page, { pages: "turn", spread: true, turn: "none" });
    const { last } = await book(page);
    await page
      .locator(`.book > .book-inner .k-tok[data-i="${last}"]`)
      .click({ position: { x: 3, y: 8 } });
    await page.waitForTimeout(500);
    // A click in the margin at the right turns: the arrow keys go from word to word here.
    const stage = await boxOf(page, ".book");
    await page.mouse.click(stage.x + stage.width - 8, stage.y + stage.height / 2);
    await page.waitForTimeout(400);
    const { first } = await book(page);
    expect(first).toBeGreaterThan(last);
    await page.locator(".inspector-panel .k-wc-close").click();
    await page.waitForTimeout(500);
    const after = await book(page);
    expect(after.first).toBeLessThanOrEqual(first);
    expect(after.last).toBeGreaterThanOrEqual(first);
  });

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
