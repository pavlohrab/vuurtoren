/**
 * After an answer every word of the Dutch sentence opens its word card, on a phone and on a computer:
 * the lesson of one of each kind is walked, and in each sentence a word is pressed and closed again.
 */
import { type Page, expect, test } from "@playwright/test";
import { KINDS, quietVoice } from "./look/lesson.js";

const card = (page: Page) => page.locator(".k-wc:visible");

/** What is typed or built, and the words that are pressed then: the one in the gap too. */
const SENTENCES: Record<string, { give: string; press: [place: string, word: string][] }> = {
  order: { give: "De fiets is rood", press: [[".ex-built", "fiets"]] },
  fill: {
    give: "brug",
    press: [
      [".ex-prompt", "lopen"],
      [".ex-prompt", "brug"],
    ],
  },
  dictation: { give: "het huis", press: [[".practice-card .ex-said", "huis"]] },
  // Wrong, so that the marked sentence stands in the result.
  "hear-order": {
    give: "trein De komt zo.",
    press: [
      [".ex-built", "komt"],
      [".k-result", "trein"],
    ],
  },
  own: { give: "Mijn reis was lang.", press: [[".practice-card .ex-said", "was"]] },
};

async function give(page: Page, text: string) {
  const pool = page.getByRole("group", { name: "Words" });
  if (await pool.count()) {
    for (const w of text.split(" ")) await pool.getByRole("button", { name: w }).click();
    // Before the answer a word of the sentence is no word to open.
    await expect(page.locator(".ex-built [data-word], .ex-built[data-word]")).toHaveCount(0);
    await page.getByRole("button", { name: /^Check/ }).click();
    return;
  }
  const field = page.locator(".practice-card").getByRole("textbox");
  await field.fill(text);
  await expect(page.locator(".practice-card [data-word]")).toHaveCount(0);
  await field.press("Enter");
}

for (const [width, height] of [
  [412, 915],
  [1440, 900],
] as const)
  test.describe(`${width} x ${height}`, () => {
    test.use({
      viewport: { width, height },
      ...(width < 900 ? { hasTouch: true, isMobile: true } : {}),
      contextOptions: { reducedMotion: "reduce" },
    });
    test("each sentence opens its words after the answer", async ({ page }) => {
      await quietVoice(page);
      await page.goto("/?demo");
      await page.goto("/lesson?demo&day=kinds");
      const go = page.locator(".ex-continue");
      for (const [id, task, pass] of KINDS) {
        await expect(page.locator(".practice-card .ex-ask")).toHaveText(task);
        // A question takes no tap in its first moment, and its result none either.
        await page.waitForTimeout(450);
        const s = SENTENCES[id];
        if (!s) {
          await pass(page);
          continue;
        }
        await give(page, s.give);
        await expect(go).toBeVisible();
        await page.waitForTimeout(450);
        const top = () => page.locator(".k-lesson-scroll").evaluate((el) => el.scrollTop);
        const stood = await top();
        for (const [place, word] of s.press) {
          const target = page.locator(place).getByRole("button", { name: word, exact: true });
          await (width < 900 ? target.tap() : target.click());
          await expect(card(page), `${task}: ${word}`).toContainText(word);
          await expect(target).toHaveAttribute("data-wc-word", "");
          // The card does not lie over the word.
          await expect
            .poll(() =>
              target.evaluate((w) => {
                const r = w.getBoundingClientRect();
                const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                return !!at && (w === at || w.contains(at));
              }),
            )
            .toBe(true);
          await page.keyboard.press("Escape");
          await expect(card(page)).toHaveCount(0);
        }
        // The lesson stands where it stood, with Continue in reach.
        await expect.poll(top).toBe(stood);
        await expect(go).toBeInViewport({ ratio: 1 });
        await go.click();
      }
    });
  });
