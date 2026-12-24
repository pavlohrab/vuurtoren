/**
 * The four places where the intro rests. The look gate runs with reduced motion, so each still is
 * the same every time.
 */
import { expect, type Page } from "@playwright/test";
import type { Screen } from "./shared.js";

/** To the step that many presses of the button after the first. */
async function open(page: Page, presses: number): Promise<void> {
  await page.goto("/intro?demo");
  const root = page.locator(".intro");
  await expect(root).toHaveAttribute("data-scene", "1");
  for (let i = 0; i < presses; i++) {
    // A second click this soon is a double tap, and the fades are 200 ms.
    await page.waitForTimeout(450);
    await page.locator(".st-btn").click();
  }
  await expect(root).toHaveAttribute("data-scene", String([1, 2, 2, 3][presses]));
  await expect(root).toHaveAttribute("data-lamp", presses === 2 ? "on" : "off");
  // Away from the button, or it keeps the color of the pointer over it.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(450);
}

export const SCREENS: Screen[] = ["intro-1", "intro-2", "intro-lamp", "intro-3"].map(
  (id, presses) => ({ id, grow: false, open: (page) => open(page, presses) }),
);
