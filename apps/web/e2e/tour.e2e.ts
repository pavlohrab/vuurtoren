/**
 * The first-run tour on a computer (1440 px): every step shows, the Words step finds the
 * computer's due box, the tour ends, and the next start lands on Read with no tour.
 */
import { expect, test } from "@playwright/test";
import { checkLevel } from "./onboarding.js";
import { fakeNlp } from "./fakeNlp.js";

test("a computer finishes the tour once and a reload lands on Read", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeNlp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "No" }).click({ timeout: 40_000 });
  const starter = page.getByRole("heading", { name: "You start with the 500 most common words" });
  const notNow = page.getByRole("button", { name: "Not now" });
  await starter.or(notNow).first().waitFor();
  if (await notNow.isVisible()) await notNow.click();
  await starter.waitFor();
  await page.getByRole("button", { name: "Next" }).click();
  await checkLevel(page);

  const card = page.locator(".tour-card");
  const seen: string[] = [];
  for (let step = 1; step <= 11; step++) {
    await expect(card).toContainText(/\d+ of 11/, { timeout: 15_000 });
    const n = Number((await page.locator(".tour-count").textContent())!.split(" ")[0]);
    seen.push(String(n));
    if (n === 10) {
      // Words: the card stays on it (it is not passed over and restarted).
      await expect(card.getByRole("heading", { name: "Words" })).toBeVisible();
      await page.waitForTimeout(4000);
      await expect(card.getByRole("heading", { name: "Words" })).toBeVisible();
    }
    if (n === 11) break;
    await card.getByRole("button", { name: /^(Next|Go to Words)$/ }).click();
  }
  expect(seen).toContain("10");
  await card.getByRole("button", { name: /^(Next|Done)$/ }).click();
  await expect(card).toHaveCount(0);

  // The tour ends on Practice (R8-3 changes that); the app opens again at its start.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Read" })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator(".tour-card")).toHaveCount(0);
});

test("a learner who skips the tour mid-way is not pulled back by a reload or a new start", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeNlp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "No" }).click({ timeout: 40_000 });
  const starter = page.getByRole("heading", { name: "You start with the 500 most common words" });
  const notNow = page.getByRole("button", { name: "Not now" });
  await starter.or(notNow).first().waitFor();
  if (await notNow.isVisible()) await notNow.click();
  await starter.waitFor();
  await page.getByRole("button", { name: "Next" }).click();
  await checkLevel(page);

  const card = page.locator(".tour-card");
  await expect(card).toContainText("1 of 11", { timeout: 15_000 });
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("2 of 11");
  await page.getByRole("button", { name: "Skip the tour" }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("vuurtoren.tour"))).toBe("done");

  // A reload stays where the learner was, with no tour.
  const before = new URL(page.url()).pathname;
  await page.reload();
  await expect(page.locator(".k-reader, .today-continue").first()).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(before);

  // A new start lands on Read, not in the story, with no tour.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Read" })).toBeVisible();
  await expect(page.locator(".today-continue")).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/");
});
