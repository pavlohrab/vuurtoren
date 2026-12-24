/**
 * The head of a page on the app's own, empty database, where no demo strip moves the page down:
 * the title and the link back stand whole under the edge or the bar, can be pressed, and the title
 * stands there once. And what the first opening after the welcome pages shows.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

const PAGES = [
  ["/", "Today"],
  ["/words", "Words"],
  ["/library", "Library"],
  ["/practice", "Practice"],
  ["/review", "Review"],
] as const;

/** Whether the element's box is all on screen and nothing lies over its top, middle or bottom. */
const whole = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const box = el.getBoundingClientRect();
      const x = box.left + Math.min(box.width / 2, 20);
      return [box.top + 2, box.top + box.height / 2, box.bottom - 2].every((y) =>
        el.contains(document.elementFromPoint(x, y)),
      );
    });

/** Answers every card of the day with Easy, so that nothing is due. */
async function answerAll(page: Page): Promise<void> {
  await page.goto("/review");
  const show = page.getByRole("button", { name: "Show answer" });
  const end = page.getByRole("heading", { name: "Done for today" });
  const easy = page.getByRole("button", { name: /^Easy/ });
  for (let i = 0; i < 60; i++) {
    await show.or(end).first().waitFor();
    if (await end.isVisible()) return;
    await page.keyboard.press("Space");
    await easy.waitFor();
    // Pressed again when the last answer was still being saved; it does nothing on a next card.
    await expect(async () => {
      await page.keyboard.press("4");
      await expect(easy).toBeHidden({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
  }
  throw new Error("the cards did not end");
}

for (const [width, height] of [
  [412, 915],
  [1440, 900],
] as const) {
  test.describe(`${width} px`, () => {
    const phone = width < 600;
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });

    test("the title and the way back stand whole, once", async ({ page }) => {
      test.setTimeout(180_000);
      await fakeNlp(page);
      await page.goto("/");
      await finishOnboarding(page);
      await answerAll(page);
      const wrong: string[] = [];
      for (const [path, name] of PAGES) {
        // On a computer Words is the list of all words.
        const title = !phone && path === "/words" ? "All words" : name;
        await page.goto(path);
        const h1 = page.getByRole("heading", { level: 1, name: title, exact: true });
        await expect(h1).toBeVisible();
        if (path === "/review") await expect(page.getByText("No cards are due now.")).toBeVisible();
        // The bar hears from the title a moment after it shows.
        const stands = async () => {
          const found: string[] = [];
          if (!(await whole(page, "main h1"))) found.push("title covered");
          const twice = page.locator(".topbar-heading:not([data-hidden])", { hasText: title });
          if (await twice.isVisible()) found.push("title twice");
          const back = ".k-pagehead-back > a";
          if ((await page.locator(back).count()) && !(await whole(page, back)))
            found.push("link back covered");
          return found.join(", ");
        };
        await expect
          .poll(stands, { timeout: 3_000 })
          .toBe("")
          .catch(() => undefined);
        const found = await stands();
        if (found) wrong.push(`${path}: ${found}`);
      }
      expect(wrong).toEqual([]);
    });
  });
}

test("nothing about Anki shows on the first opening after the welcome pages", async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.body?.textContent?.includes("Your words are in Anki"))
        sessionStorage.setItem("anki-shown", "1");
    }).observe(document, { childList: true, subtree: true });
  });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  // The app opened again, as at the next start: the mode is asked and not yet known.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.locator(".k-skeleton")).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("anki-shown"))).toBeNull();
});
