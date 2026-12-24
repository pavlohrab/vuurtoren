/**
 * The first-run tour on a computer (1440 px): every step shows, the Words step finds the
 * computer's due box, the tour ends, and the next start lands on Read with no tour.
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
  const seen: string[] = [];
  let readerUrl = "";
  for (let step = 1; step <= 10; step++) {
    await expect(card).toContainText(/\d+ of 10/, { timeout: 15_000 });
    const n = Number((await page.locator(".tour-count").textContent())!.split(" ")[0]);
    seen.push(String(n));
    if (n === 1) {
      // A new word of the story that carries meaning, not a starter function word.
      const word = (await card.locator("#tour-text").textContent())!.match(/Tap “([^”]+)”/)?.[1];
      expect(word).toBeTruthy();
      expect(["de", "het", "een", "ze"]).not.toContain(word);
    }
    if (n === 7)
      await expect(card).toContainText("The English sentence is under the Dutch sentence.");
    if (n === 10)
      await expect(card).toContainText(
        "A short lesson every day with the words you read or study. It starts after you study a few words.",
      );
    if (!readerUrl && /\/read\//.test(page.url())) readerUrl = page.url();
    if (n === 9) {
      // Words: the card stays on it (it is not passed over and restarted).
      await expect(card.getByRole("heading", { name: "Words" })).toBeVisible();
      await page.waitForTimeout(4000);
      await expect(card.getByRole("heading", { name: "Words" })).toBeVisible();
    }
    if (n === 10) break;
    await card.getByRole("button", { name: /^(Next|Go to Words)$/ }).click();
  }
  expect(seen).toContain("9");
  expect(seen).not.toContain("11");
  // The tour ends back in the story it started in; a reload there shows no tour.
  const story = new URL(readerUrl).pathname;
  await card.getByRole("button", { name: "Back to the story" }).click();
  await expect(card).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${story}`));
  await expect(page.locator(".k-reader")).toBeVisible();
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
  await expect(card).toContainText("1 of 10", { timeout: 15_000 });
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card).toContainText("2 of 10");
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
