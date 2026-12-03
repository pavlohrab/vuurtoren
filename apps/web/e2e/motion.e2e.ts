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
  // The first visit loads the demo data; the reader then opens on it.
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht?demo");
  const bar = page.locator(".topbar[data-reader]");
  await expect(bar).toHaveCount(1);
  const prop = await bar.evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(prop).not.toContain("margin-top");
  // Scrolled, the bar must still be there to slide away (the margin snaps, the transform eases).
  await page.evaluate(() => {
    const s = document.querySelector("main.content");
    if (s) s.scrollTop = 300;
  });
  await expect(page.locator("html[data-reader-scrolled]")).toHaveCount(1);
  await expect(bar).toHaveCSS("transform", /matrix/);
});

test("a swiped toast follows the finger and comes back if let go early", async ({ page }) => {
  // A drag to a shelf toasts "Moved to ...", as in shelves.e2e.ts.
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.goto("/?demo");
  const news = page.getByRole("region", { name: "News" });
  await expect(news).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("region", { name: /A1/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const weer = page
    .getByRole("region", { name: "De Opmaat" })
    .getByRole("link", { name: "Het weer" });
  const from = (await weer.boundingBox())!;
  const to = (await news.locator(".lib-row").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width - 60, to.y + to.height / 2, { steps: 15 });
  await page.mouse.up();
  const toast = page.locator(".k-toast");
  await expect(toast.getByText("Moved to “News”")).toBeVisible();
  // Let the open animation settle, then play the swipe by hand.
  await page.waitForTimeout(400);
  await toast.evaluate((el) => {
    el.setAttribute("data-swipe", "move");
    (el as HTMLElement).style.setProperty("--radix-toast-swipe-move-x", "-30px");
  });
  await expect(toast).toHaveCSS("transform", "matrix(1, 0, 0, 1, -30, 0)");
  await toast.evaluate((el) => el.setAttribute("data-swipe", "cancel"));
  await expect(toast).toHaveCSS("transform", "none");
});
