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

test("phone scroll mode: the bar hides by transform only", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 420 });
  await page.addInitScript(() => {
    localStorage["vuurtoren-reader-prefs"] = '{"pages":"scroll"}';
  });
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht?demo");
  const bar = page.locator(".topbar[data-reader]");
  await expect(bar).toHaveCount(1);
  const prop = await bar.evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(prop).not.toContain("margin-top");
  // The first token fully inside the window; it must not shift while the bar eases away.
  const firstVisible = () =>
    page.evaluate(() => {
      const toks = Array.from(document.querySelectorAll<HTMLElement>(".k-tok[data-i]"));
      const t = toks.find((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      });
      return t?.dataset.i ?? null;
    });
  await page.evaluate(() => {
    // Scroll the reading column by 300 px, or as far as the text goes.
    const s = document.querySelector("main.content");
    if (s) s.scrollTop = 300;
  });
  await expect(page.locator("html[data-reader-scrolled]")).toHaveCount(1);
  const soon = await firstVisible();
  await page.waitForTimeout(400);
  expect(await firstVisible()).toBe(soon);
});
