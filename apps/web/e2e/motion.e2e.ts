/**
 * Motion and speed checks from the 3 Dec review: what moves, how long, and what it costs the
 * page while it moves. Each test stands alone.
 */
import { expect, test } from "@playwright/test";

test("desktop reader: the word panel snaps open, the book keeps its page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht?demo");
  await expect(page.locator("html[data-book]")).toHaveCount(1);
  const left = page.locator(".book-left");
  await expect(left).toBeVisible();
  const before = await left.innerText();
  await page.locator(".k-tok").first().click();
  await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
  const prop = await page
    .locator(".inspector-panel")
    .evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(prop).not.toContain("width");
  expect(await left.innerText()).toBe(before);
});
