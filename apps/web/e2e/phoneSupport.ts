/** What phone.e2e.ts and the specs of the areas share. */
import { type Page, expect } from "@playwright/test";

export const SIZES = [
  { width: 360, height: 800 },
  { width: 412, height: 915 },
] as const;

/** The insets the Android app reports: a 32px status bar and a 34px gesture line. */
export async function withInsets(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as { VuurtorenInsets?: { get(): string } }).VuurtorenInsets = {
      get: () => '{"top":32,"right":0,"bottom":34,"left":0}',
    };
  });
}

/**
 * Do `act` with the reading controls shown. The reader hides them 4 s after the last touch on
 * them, and a slow machine can take that long between two steps. Then the controls are shown
 * again and `act` is done again, as a person would. `act` gives its own steps short timeouts.
 */
export async function withControls(page: Page, act: () => Promise<void>): Promise<void> {
  await expect(async () => {
    const more = page.getByRole("button", { name: "Reading controls" });
    if (await more.isVisible()) await more.click({ timeout: 2000 });
    await expect(page.locator("html")).not.toHaveAttribute("data-book-bare", "", {
      timeout: 2000,
    });
    await act();
  }).toPass({ timeout: 30_000 });
}
