import type { Page } from "@playwright/test";

/** A new person's first start: the intro shows, and Skip goes to the questions. Fails without it. */
export async function passIntro(page: Page): Promise<void> {
  // The first start sets up the database in the browser first: allow for it.
  await page.getByRole("button", { name: "Skip the story" }).click({ timeout: 40_000 });
}

/**
 * Skip the intro and answer the questions the shortest way, as a learner would (they can't be
 * skipped): no Anki, no server on a phone, A1, 20 minutes, the most common words, Open Today. The
 * tour starts there and opens the first story by itself; it is skipped. Ends in that story.
 */
export async function finishOnboarding(page: Page): Promise<void> {
  await passIntro(page);
  await answerQuestions(page);
  // The tour's first step points at a word of the story it opened.
  await page.locator(".k-reader .k-tok").first().waitFor({ timeout: 60_000 });
  await page.getByRole("button", { name: "Skip the tour" }).click();
}

/** From "Do you use Anki?" to Open Today, which starts the tour. */
export async function answerQuestions(page: Page): Promise<void> {
  await page.getByRole("button", { name: "No", exact: true }).click({ timeout: 40_000 });
  // A phone asks about syncing next; a computer goes straight to the level.
  const level = page.getByRole("button", { name: /^I am starting/ });
  const notNow = page.getByRole("button", { name: "Not now" });
  await level.or(notNow).first().waitFor();
  if (await notNow.isVisible()) await notNow.click();
  await level.click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Yes" }).click();
  // The words go in first (about 5,000, a few seconds on a slow phone).
  await page.getByRole("button", { name: "Open Today" }).click({ timeout: 60_000 });
}
