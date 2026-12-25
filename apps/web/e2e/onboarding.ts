import { type Page, expect } from "@playwright/test";

/** A new person's first start: the intro shows, and Skip goes to the questions. Fails without it. */
export async function passIntro(page: Page): Promise<void> {
  // The first start sets up the database in the browser first: allow for it.
  await page.getByRole("button", { name: "Skip the story" }).click({ timeout: 40_000 });
}

/**
 * Skip the intro and answer the questions the shortest way, as a learner would (they can't be
 * skipped): no Anki, no server on a phone, A1, 20 minutes, the most common words, Open Today. Today
 * is open without a tour; it comes with the first story, and is skipped. Ends in that story.
 */
export async function finishOnboarding(page: Page): Promise<void> {
  await passIntro(page);
  await answerQuestions(page);
  await openFirstStory(page);
  await page.getByRole("button", { name: "Skip the tour" }).click();
}

/** From Today, which has no tour, into the first story, where the tour starts. */
export async function openFirstStory(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.locator(".tour-card")).toHaveCount(0);
  await page.locator(".td-reading .cr-go").first().click({ timeout: 60_000 });
  // The tour's first step points at a word of the story.
  await page.locator(".k-reader .k-tok").first().waitFor({ timeout: 60_000 });
}

/** From "Do you use Anki?" to Today. The tour waits for a text. */
export async function answerQuestions(page: Page): Promise<void> {
  // By the keyboard: for 300 ms after Skip the app takes a click for the second tap of a double tap
  // (Intro.tsx), and without motion the question is there sooner than that.
  await page.getByRole("button", { name: "No", exact: true }).press("Enter", { timeout: 40_000 });
  // A phone asks about syncing next; a computer goes straight to the level.
  const level = page.getByRole("button", { name: /^I am starting/ });
  const notNow = page.getByRole("button", { name: "Not now" });
  await level.or(notNow).first().waitFor();
  // All by the keyboard: a fast machine answers every question within those 300 ms.
  if (await notNow.isVisible()) await notNow.press("Enter");
  await level.press("Enter");
  await page.getByRole("button", { name: "Continue" }).press("Enter");
  await page.getByRole("button", { name: "Yes" }).press("Enter");
  // The words go in first (about 5,000, a few seconds on a slow phone).
  await page.getByRole("button", { name: "Open Today" }).click({ timeout: 60_000 });
}
