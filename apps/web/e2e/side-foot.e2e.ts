import { expect, test, type Page } from "@playwright/test";

/** The command menu's button at the foot of the sidebar shows its keys or a sign, never nothing. */

const button = (page: Page) => page.locator(".side-foot .topbar-palette");
const shown = (page: Page) => button(page).locator(":scope > :visible");

async function openReader(page: Page) {
  await page.goto("/library?demo&day=normal");
  await page.locator('a[href*="/read/"]').first().click();
  await expect(page.locator(".rbar")).toBeVisible();
}

for (const touch of [false, true]) {
  test.describe(touch ? "touch" : "mouse", () => {
    test.use({ hasTouch: touch });
    for (const width of [1085, 1280]) {
      test(`${width}px: Today and the reader`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/?demo&day=normal");
        await expect(shown(page)).toHaveCount(1);
        // Folded at 1280, opened over the page at 1085.
        await page.locator(".side-foot .side-collapse").click();
        await expect(shown(page)).toHaveCount(1);
        await openReader(page);
        await expect(shown(page)).toHaveCount(1);
        await expect(button(page)).toHaveAccessibleName(/^Command menu \(/);
      });
    }
  });
}
