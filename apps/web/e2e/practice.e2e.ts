/** Practice's browser tests. */
import { expect, test } from "@playwright/test";
import { SIZES, withControls } from "./phoneSupport.js";

for (const size of SIZES) {
  test.describe(`phone ${size.width}px`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    test("keyboard hints wait for a hardware keyboard; touch hints show instead", async ({
      page,
    }) => {
      await page.goto("/?demo");
      await page.goto("/read/t-regen");
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await withControls(page, () =>
        page.getByRole("button", { name: "More reading options" }).click({ timeout: 2000 }),
      );
      await expect(page.getByRole("menuitem", { name: /Show grammar/ })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: /Focus mode/ })).toHaveCount(0);
      await expect(page.locator(".rmenu-kbd").first()).toBeHidden();
      await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeHidden();
      // A key from a hardware keyboard: the caps and the shortcuts come back.
      await page.keyboard.press("Shift");
      await expect(page.locator(".rmenu-kbd").first()).toBeVisible();
      await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeVisible();
    });
  });
}
