/**
 * The tour on a computer (1440 px): the five steps show in the story, the tour ends there, and a
 * reload or a new start shows no tour.
 */
import { expect, test } from "@playwright/test";
import { checkLevel, passIntro } from "./onboarding.js";
import { fakeNlp } from "./fakeNlp.js";

test("a computer finishes the tour once and a reload lands on Read", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeNlp(page);
  await page.goto("/");
  await passIntro(page);
  await page.getByRole("button", { name: "No" }).click({ timeout: 40_000 });
  const starter = page.getByRole("heading", { name: "You start with the 500 most common words" });
  const notNow = page.getByRole("button", { name: "Not now" });
  await starter.or(notNow).first().waitFor();
  if (await notNow.isVisible()) await notNow.click();
  await starter.waitFor();
  await page.getByRole("button", { name: "Next" }).click();
  await checkLevel(page);

  const card = page.locator(".tour-card");
  let readerUrl = "";
  for (let n = 1; n <= 5; n++) {
    await expect(card).toContainText(`${n} of 5`, { timeout: 15_000 });
    if (n === 1) {
      // A new word of the story that carries meaning, not a starter function word.
      const word = (await card.locator("#tour-text").textContent())!.match(/Tap “([^”]+)”/)?.[1];
      expect(word).toBeTruthy();
      expect(["de", "het", "een", "ze"]).not.toContain(word);
      readerUrl = page.url();
    }
    if (n === 5) break;
    await card.getByRole("button", { name: "Next" }).click();
  }
  // The tour ends in the story it started in; a reload there shows no tour.
  const story = new URL(readerUrl).pathname;
  await card.getByRole("button", { name: "Back to the story" }).click();
  await expect(card).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${story}`));
  await expect(page.locator(".k-reader")).toBeVisible();
  await expect(page.locator('.shell[data-inspector="open"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".k-reader")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator(".tour-card")).toHaveCount(0);
});

test("a learner who skips the tour mid-way is not pulled back by a reload or a new start", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeNlp(page);
  await page.goto("/");
  await passIntro(page);
  await page.getByRole("button", { name: "No" }).click({ timeout: 40_000 });
  const starter = page.getByRole("heading", { name: "You start with the 500 most common words" });
  const notNow = page.getByRole("button", { name: "Not now" });
  await starter.or(notNow).first().waitFor();
  if (await notNow.isVisible()) await notNow.click();
  await starter.waitFor();
  await page.getByRole("button", { name: "Next" }).click();
  await checkLevel(page);

  const card = page.locator(".tour-card");
  await expect(card).toContainText("1 of 5", { timeout: 15_000 });
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("2 of 5");
  await page.getByRole("button", { name: "Skip the tour" }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("vuurtoren.tour"))).toBe("done");

  // A reload stays where the learner was, with no tour.
  const before = new URL(page.url()).pathname;
  await page.reload();
  await expect(page.locator(".k-reader, .td-reading").first()).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(before);

  // A new start lands on Read, not in the story, with no tour.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.locator(".td-reading")).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/");
});
