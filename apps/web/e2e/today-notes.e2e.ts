/** Today's loading state and the lines above its card, in a real browser. */
import { start } from "./dayWalk.js";
import { type Page, expect, test } from "@playwright/test";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

test.describe.configure({ timeout: 150_000 });
test.use({ serviceWorkers: "block" });

const BOOK = "Your book is under Continue reading, and all your texts are in Library.";

/** The card's box while it loads and after, as the page saw them. */
async function watchCard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: Record<string, number[]> = {};
    Object.assign(window, { cardSeen: seen });
    new MutationObserver(() => {
      const card = document.querySelector(".td-plate");
      if (!card) return;
      const box = card.getBoundingClientRect();
      seen[card.getAttribute("aria-busy") ? "loading" : "loaded"] ??= [box.y, box.height];
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
}

for (const [width, height] of [
  [360, 800],
  [1440, 900],
] as const) {
  test(`the loading card has the card's place and height (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await watchCard(page);
    await page.goto("/?demo&day=normal");
    await expect(start(page)).toBeVisible({ timeout: 20_000 });
    const seen = await page.evaluate(
      () => (window as unknown as { cardSeen: Record<string, number[]> }).cardSeen,
    );
    expect(seen["loading"]).toBeDefined();
    expect(Math.abs(seen["loading"]![0]! - seen["loaded"]![0]!)).toBeLessThan(1);
    expect(Math.abs(seen["loading"]![1]! - seen["loaded"]![1]!)).toBeLessThan(1);
  });
}

test("the very first opening with words in Anki: the book comes to a phone's sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  // Nothing is known from a visit before, so the lesson's card can stand here while the day is read.
  await page.goto("/?demo&day=anki");
  const sheet = page.locator(".k-psheet-phone");
  await expect(sheet.getByRole("link", { name: /^(Continue|Start reading)/ })).toBeVisible();
  await expect(page.locator(".td-plate")).toHaveCount(0);
  await expect(page.locator(".td-reading")).toHaveCount(1);
  await expect(page.locator(".content .k-btn--primary")).toHaveCount(1);
});

for (const [width, height] of [
  [1440, 900],
  [1280, 640],
  [1024, 768],
] as const) {
  test(`the sheet of a computer keeps its height as the data comes, on every kind of day (${width})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      const seen: number[] = [];
      Object.assign(window, { sheets: seen });
      const look = () => {
        const sheet = document.querySelector<HTMLElement>(".k-psheet");
        if (sheet && seen.at(-1) !== sheet.offsetHeight) seen.push(sheet.offsetHeight);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const heights = new Set<number>();
    for (const day of ["normal", "done", "none", "firstdone", "back", "monday", "anki"]) {
      await page.goto(`/?demo&day=${day}`);
      // The last parts of the page: all that the sheet shows is there then. The first day, once it
      // is done, has its first story to read, and no story of today and nothing optional.
      if (day === "firstdone") {
        await expect(page.getByRole("heading", { name: "Your first story" })).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.locator(".dp")).toHaveCount(0);
      } else {
        await expect(page.locator("button.dp-story").first()).toBeVisible({ timeout: 20_000 });
        await expect(page.locator(".opt")).toBeVisible({ timeout: 20_000 });
      }
      const seen = await page.evaluate(() => (window as unknown as { sheets: number[] }).sheets);
      expect(seen, day).toHaveLength(1);
      heights.add(seen[0]!);
    }
    expect([...heights]).toHaveLength(1);
  });
}

test("a new install never sees the update line; closed stays closed", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await fakeNlp(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/");
  const card = page.locator(".td-plate:not([aria-busy])");
  await expect(card).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText(BOOK)).toHaveCount(0);
  // As after an update: this device has not heard the line yet.
  await page.evaluate(() => localStorage.removeItem("vuurtoren.note050"));
  await page.reload();
  const line = page.getByRole("status").filter({ hasText: BOOK });
  await expect(line).toBeVisible({ timeout: 40_000 });
  const close = line.getByRole("button", { name: "Close" });
  const target = (await close.boundingBox())!;
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(36);
  await close.click();
  await expect(line).toHaveCount(0);
  await page.reload();
  await expect(card).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText(BOOK)).toHaveCount(0);
});
