// Shelves on Read: a drag moves a text, Undo puts it back. The demo has the shelves.
import { expect, test } from "@playwright/test";

test("dragging a cover to a shelf moves it, and Undo puts it back", async ({ page }) => {
  // Tall enough that the drag needs no scrolling: a page scrolled mid-drag loses the drop.
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.goto("/library?demo");
  const news = page.getByRole("region", { name: "News", exact: true });
  await expect(news).toBeVisible({ timeout: 20000 });
  // The story shelves load last and push the shelves under them down: wait, or the drag
  // starts on one place and ends on another. The demo's learner is at A2.
  await expect(page.getByRole("region", { name: "A2", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const opmaat = page.getByRole("region", { name: "De Opmaat" });
  const weer = opmaat.getByRole("link", { name: "Het weer" });
  // By hand, in steps: Playwright's one-call drag sometimes loses an HTML drag in Chromium.
  const from = (await weer.boundingBox())!;
  const to = (await news.locator(".lib-row").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width - 60, to.y + to.height / 2, { steps: 15 });
  await page.mouse.up();
  // In the toast itself: Radix also announces it, for a moment, in a hidden live region.
  await expect(page.locator(".k-toast").getByText("Moved to “News”")).toBeVisible();
  await expect(news.getByRole("link", { name: "Het weer" })).toBeVisible();
  await expect(opmaat.getByRole("link", { name: "Het weer" })).toHaveCount(0);
  await page.locator(".k-toast").getByRole("button", { name: "Undo" }).click();
  await expect(opmaat.getByRole("link", { name: "Het weer" })).toBeVisible();
  await expect(news.getByRole("link", { name: "Het weer" })).toHaveCount(0);
  await expect(page.locator(".library[data-dragging]")).toHaveCount(0);
});

test("a story dragged onto a shelf joins your texts there", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.goto("/library?demo");
  const news = page.getByRole("region", { name: "News", exact: true });
  await expect(news).toBeVisible({ timeout: 20000 });
  // Klaas Vaak is a story of A1, and the demo's learner is at A2.
  await page.getByRole("tablist", { name: "Level" }).getByRole("tab", { name: "A1" }).click();
  const a1 = page.getByRole("region", { name: "A1", exact: true });
  await expect(a1).toBeVisible();
  await page.waitForLoadState("networkidle");
  const klaas = a1.getByRole("button", { name: "Klaas Vaak" });
  const from = (await klaas.boundingBox())!;
  const to = (await news.locator(".lib-row").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width - 60, to.y + to.height / 2, { steps: 15 });
  await page.mouse.up();
  await expect(page.locator(".k-toast").getByText("Moved to “News”")).toBeVisible();
  await expect(news.getByRole("link", { name: "Klaas Vaak" })).toBeVisible();
  // It stays where it was read from: Library is still open, not the reader.
  expect(new URL(page.url()).pathname).toBe("/library");
});

// The closing menu used to take the focus back from the field, a moment after it opened.
test("Rename and Edit details from a menu: the typing lands in the field", async ({ page }) => {
  await page.goto("/library?demo");
  for (const [menu, item, field] of [
    ["Shelf News", "Rename", "Name"],
    ["Menu of Het weer", "Edit details", "Title"],
  ] as const) {
    await page.getByRole("button", { name: menu }).first().click();
    await page.getByRole("menuitem", { name: item }).click();
    const input = page.getByRole("dialog").getByLabel(field, { exact: true });
    await expect(input).toBeVisible();
    // The focus was lost after the dialog had opened: give it the time to happen.
    await page.waitForTimeout(500);
    await expect(input).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
