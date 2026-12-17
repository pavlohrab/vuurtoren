/**
 * The motion pass (.plan/notes/motion-pass/plan.md): what each moment does now, with stills at
 * 412 and 1440 in the report.
 */
import { expect, test } from "@playwright/test";
import { freezeAt, still } from "./motionStills.js";

test("D1: the word sheet rises on the spring; fills use the old curve", async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  const fill = page.locator(".k-cover-meter > span, .k-meter-fill").first();
  await expect(fill).toBeAttached({ timeout: 20000 });
  expect(await fill.evaluate((el) => getComputedStyle(el).animationTimingFunction)).toBe(
    "cubic-bezier(0.2, 0.7, 0.2, 1)",
  );
  await page.goto("/read/t-utrecht?demo");
  await page.locator(".k-tok").first().click();
  await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
  const panel = page.locator(".inspector-panel");
  expect(await panel.evaluate((el) => getComputedStyle(el).transitionTimingFunction)).toContain(
    "cubic-bezier(0.25, 1.12, 0.4, 1)",
  );
  await freezeAt(page, 100);
  await still(page, info, "d1-sheet-412");
});
