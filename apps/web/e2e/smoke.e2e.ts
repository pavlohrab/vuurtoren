/**
 * Smoke test of the main loop, in demo mode and in browser-storage mode (OPFS, the real
 * services over a fake language server and AnkiConnect): import a pasted text, open it, click
 * a word (grammar and Add to Anki show), change the text size (the reader really changes) and
 * answer one practice exercise; in native mode, add a word for the next study day.
 */
import { type Page, expect, test } from "@playwright/test";
import { checkLevel, finishOnboarding, passIntro } from "./onboarding.js";
import { fakeAnki } from "./fakeAnki.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { takesTaps } from "./motionStills.js";

/** Collect console errors and uncaught page errors; the smoke flow must end with none. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    // A word without a recorded clip is a 404 the browser logs; the app then uses the system voice.
    if (m.type() === "error" && !m.location().url.includes("/nlp/audio/")) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function importAndRead(page: Page): Promise<void> {
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(SAMPLE_TEXT);
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page).toHaveURL(/\/read\//);
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
}

async function inspectWord(page: Page): Promise<void> {
  await page.locator(".k-reader .k-tok", { hasText: /^buurvrouw$/ }).click();
  const panel = page.getByRole("region", { name: "Grammar of this word" });
  await expect(panel).toContainText("de-word");
  // Without Anki the 5000 common words have cards already: Learn next instead of Add.
  await expect(page.getByRole("button", { name: /^(Add to |Learn )/ }).first()).toBeVisible();
}

async function changeTextSize(page: Page): Promise<void> {
  const text = page.locator(".k-reader").first();
  const before = await text.evaluate((el) => getComputedStyle(el).fontSize);
  await page.getByRole("button", { name: "Reading settings" }).click();
  await page.getByRole("button", { name: "Larger text" }).click();
  await expect
    .poll(() => text.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)))
    .toBeGreaterThan(parseFloat(before));
  await page.keyboard.press("Escape");
}

async function answerOneExercise(page: Page): Promise<void> {
  await page.goto("/practice");
  await page.getByRole("button", { name: /^Words you met while reading/ }).click();
  const place = page.getByRole("progressbar", { name: "This lesson" });
  await expect(place).toHaveAttribute("aria-valuetext", /^1 of \d+$/);
  await takesTaps(page, place);
  // Keys work for every exercise kind: 1 picks the first choice (or types "1"), Enter checks.
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  // A right answer to a quick choice (de or het) goes on by itself; others wait for Continue.
  const cont = page.getByRole("button", { name: /Continue/ });
  const second = place.and(page.locator('[aria-valuetext^="2 of "]'));
  await expect(cont.or(second)).toBeVisible();
  // The panel takes no press in its first 400 ms.
  await page.waitForTimeout(450);
  if (await cont.isVisible()) await cont.click();
  await expect(second).toBeVisible();
}

test("demo mode", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?demo");
  await importAndRead(page);
  await inspectWord(page);
  await changeTextSize(page);
  await answerOneExercise(page);
  expect(errors).toEqual([]);
});

test("demo mode: side by side", async ({ page }) => {
  const errors = watchErrors(page);
  // The scroll reader; in the book the English sits under each sentence.
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
  );
  await page.goto("/?demo");
  await page.goto("/read/t-regen");
  await page.getByRole("tab", { name: "Side by side" }).click();
  const rows = page.locator(".k-sbs-row");
  // The whole text as one flow: four sentences.
  await expect(rows).toHaveCount(4);
  const row = rows.nth(1);
  const nl = row.locator(".k-sbs-nl");
  const en = row.locator(".k-sbs-en");
  await expect(en).toContainText("we stayed inside");
  // Desktop: the English stands beside the Dutch.
  const [a, b] = [await nl.boundingBox(), await en.boundingBox()];
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);

  await row.locator('[data-side="nl"]', { hasText: /^bleven$/ }).hover();
  await expect(row.locator('[data-side="en"]', { hasText: /^stayed$/ })).toHaveAttribute(
    "data-active",
    "",
  );
  await row.getByRole("button", { name: "Structure" }).click();
  await expect(row.getByText("Verb at the end.")).toBeVisible();

  // Phone width: the English sits under its Dutch sentence.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => (await en.boundingBox())!.y)
    .toBeGreaterThan((await nl.boundingBox())!.y + 10);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test("browser storage mode", async ({ page }) => {
  const errors = watchErrors(page);
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await importAndRead(page);
  await inspectWord(page);
  await page
    .getByRole("button", { name: /^(Add to |Learn )/ })
    .first()
    .click();
  await expect(page.getByText(/Added to your words|Marked to learn next/).first()).toBeVisible();
  await expect(page.locator(".inspector-panel")).toContainText("Your card");
  await changeTextSize(page);
  // The new card is saved, and the current day's plan stays put.
  await page.goto("/review");
  await expect(page.locator(".review-word")).toBeVisible();
  await expect(page.locator(".review-word")).not.toContainText("buurvrouw");
  expect(errors).toEqual([]);
});

test("native mode: start with the most common words, offline data in the app", async ({ page }) => {
  const errors = watchErrors(page);
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await passIntro(page);
  await page.getByRole("button", { name: "No" }).click();
  // The 500 most common words, then Practice once and Check your level; Start reading opens
  // the story at the learner's level in the reader.
  await page.getByRole("button", { name: "Next" }).click();
  await checkLevel(page);
  // The walkthrough follows the welcome once, in the story; it can be skipped.
  await expect(page.getByRole("dialog", { name: /^Tap (a word|“kerk”)$/ })).toBeVisible();
  await page.getByRole("button", { name: "Skip the tour" }).click();
  // Skipping it leaves you in the story.
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.goto("/review");
  // New words start with the first 500: a card is waiting.
  await expect(page.locator(".review-word")).toBeVisible();
  expect(errors).toEqual([]);
});

test("native mode: a word added while reading waits for the next daily plan", async ({ page }) => {
  const errors = watchErrors(page);
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await passIntro(page);
  await page.getByRole("button", { name: "No" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await checkLevel(page);
  // The walkthrough follows the welcome once, in the story; it can be skipped.
  await expect(page.getByRole("dialog", { name: /^Tap (a word|“kerk”)$/ })).toBeVisible();
  await page.getByRole("button", { name: "Skip the tour" }).click();
  await importAndRead(page);
  await inspectWord(page);
  await page
    .getByRole("button", { name: /^(Add to |Learn )/ })
    .first()
    .click();
  await expect(page.locator(".inspector-panel")).toContainText("Your card");
  // Saved before leaving the page.
  await expect(page.getByText(/^(Marked to learn next|Added to your words)$/)).toBeVisible();
  await page.goto("/review");
  await expect(page.locator(".review-word")).toBeVisible();
  await expect(page.locator(".review-word")).not.toContainText("buurvrouw");
  // The first day lasts until the learner does something: answer one card.
  const firstWord = await page.locator(".review-word").innerText();
  await page.keyboard.press("Space");
  const easy = page.getByRole("button", { name: /Easy/ });
  await expect(easy).toBeVisible();
  // A press does not count while the buttons come in and 100 ms after (GRADES_ARRIVE, useArmed).
  await page.waitForTimeout(500);
  await easy.click();
  // Not the word on the copy of the card that flies off.
  await expect(page.locator(".review-word:not(.k-swipe-copy *)")).not.toHaveText(firstWord);
  // The next card shows before the answer is saved; the count moves after it.
  await expect(page.locator(".k-lesson-counts [role=status]")).toContainText("1 answered");
  const nextDay = await page.evaluate(() => {
    const next = new Date();
    next.setHours(4, 0, 1, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
    return next.getTime();
  });
  await page.clock.setFixedTime(nextDay);
  await page.reload();
  await expect(page.locator(".review-word")).toContainText("buurvrouw");
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: /Easy/ })).toBeVisible();
  await page.keyboard.press("4");
  // The next card is another of the day's words.
  await expect(page.locator(".review-word")).not.toContainText("buurvrouw");
  expect(errors).toEqual([]);
});
