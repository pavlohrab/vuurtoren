/**
 * On a computer the word panel and the pop-ups of the reader have the color of a sheet, in light and
 * dark and beside every paper, and a row under the mouse still shows. A phone keeps its own colors.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { barsUp, finger, openContents, openStory, wordsOnScreen } from "./reader.js";

/** The color of `css` as pixels, on the element or on the page itself. */
const pixels = (on: Locator, css: string): Promise<number[]> =>
  on.evaluate((el, value) => {
    const probe = document.createElement("i");
    probe.style.backgroundColor = value;
    el.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data];
  }, css);
const ground = (on: Locator) => on.evaluate((el) => getComputedStyle(el).backgroundColor);
const edge = (on: Locator, side: "Left" | "Right") =>
  on.evaluate((el, s) => getComputedStyle(el)[`border${s}Color`], side);
const apart = (a: number[], b: number[]) =>
  Math.max(...a.slice(0, 3).map((v, i) => Math.abs(v - b[i]!)));

async function expectSheet(page: Page, el: Locator, what: string): Promise<void> {
  await expect(el, what).toBeVisible();
  const sheet = await pixels(page.locator("body"), "var(--sheet)");
  expect(await pixels(el, await ground(el)), what).toEqual(sheet);
  // What a row under the mouse gets.
  expect(apart(await pixels(el, "var(--surface-2)"), sheet), `${what}: hover`).toBeGreaterThan(9);
}

async function tapWord(page: Page): Promise<void> {
  const [w] = await wordsOnScreen(page, 1);
  await page.mouse.click(w!.x, w!.y);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`computer, ${scheme}`, () => {
    test.use({ viewport: { width: 1280, height: 800 }, colorScheme: scheme });

    test("the word panel, Contents and the pop-ups are sheets", async ({ page }) => {
      await openStory(page, { pages: "turn", spread: true });
      await tapWord(page);
      const panel = page.locator(".inspector-panel:not([inert])");
      await expectSheet(page, panel, "the panel");
      // The edge between the two sheets is the one of the card in Words.
      await expect(panel).toHaveCSS("border-left-width", "2px");
      expect(await pixels(panel, await edge(panel, "Left")), "the panel's edge").toEqual(
        await pixels(page.locator("body"), "var(--tower)"),
      );
      for (const part of [".k-wc", ".k-wc-pane", ".k-card-foot"]) {
        const el = panel.locator(part).first();
        await expect(el).toBeVisible();
        expect(await pixels(el, await ground(el)), part).toEqual(
          await pixels(page.locator("body"), "var(--sheet)"),
        );
      }
      // A word that can still be added has the deck picker on its card.
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await page.locator('.k-reader .k-tok[data-label="new"]').first().click();
      await panel.locator(".k-add-anki-caret, .k-add-anki-deck").first().click();
      await expectSheet(page, page.locator(".k-add-anki-menu"), "the deck picker");
      await page.keyboard.press("Escape");
      await panel.getByRole("button", { name: "Close" }).click();
      await expect(panel).toHaveCount(0);

      await page.getByRole("button", { name: "Reading settings" }).click();
      await expectSheet(page, page.locator(".aa-pop"), "Aa");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "More reading options" }).first().click();
      await expectSheet(page, page.locator(".rmenu"), "the menu");
      await page.getByText("Show grammar", { exact: true }).click();
      await expectSheet(page, page.locator(".rmenu--grammar"), "Show grammar");
      await page.keyboard.press("Escape");
      await openContents(page);
      const contents = page.locator(".contents-panel[data-open]");
      await expectSheet(page, contents, "Contents");
      expect(await pixels(contents, await edge(contents, "Right")), "Contents' edge").toEqual(
        await pixels(page.locator("body"), "var(--line-strong)"),
      );
    });
  });
}

for (const theme of ["paper", "sepia", "night"]) {
  test(`beside ${theme} the panel keeps the app's sheet`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openStory(page, { pages: "turn", spread: true, theme });
    await tapWord(page);
    await expectSheet(page, page.locator(".inspector-panel:not([inert])"), "the panel");
  });
}

test("in forced colors the highlight colors keep their color", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, { pages: "turn", spread: true });
  const [w] = await wordsOnScreen(page, 1);
  await page.mouse.move(w!.x, w!.y);
  await page.mouse.down();
  await page.mouse.move(w!.x + 160, w!.y, { steps: 8 });
  await page.mouse.up();
  const dots = page.locator(".sel-swatch span");
  await expect(dots.first()).toBeVisible();
  const colors = await dots.evaluateAll((all) =>
    all.map((el) => getComputedStyle(el).backgroundColor),
  );
  expect(new Set(colors).size).toBe(5);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  test("the bar over a selection keeps its color", async ({ page }) => {
    await openStory(page, { pages: "turn" });
    await barsUp(page);
    const [w] = await wordsOnScreen(page, 1);
    await finger(page, w!, 800);
    const bar = page.locator(".sel-bar");
    await expect(bar).toBeVisible();
    expect(await pixels(bar, await ground(bar))).toEqual(
      await pixels(page.locator("body"), "var(--surface)"),
    );
  });
});
