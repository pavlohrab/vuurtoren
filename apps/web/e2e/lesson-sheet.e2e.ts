/**
 * A lesson on a computer: the question on a sheet over the full width, the answers under its line
 * and the button at the lower right. The button keeps its place under a short and a long result,
 * the question does not move when an answer comes, and nothing has to be scrolled to.
 */
import { type Page, expect, test } from "@playwright/test";
import { demoLesson } from "./motionStills.js";

test.use({ contextOptions: { reducedMotion: "reduce" } });

const measure = (page: Page) =>
  page.evaluate(() => {
    const box = (s: string) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null;
    };
    const room = document.querySelector(".k-lesson-scroll")!;
    return {
      sheet: box(".ex-q"),
      word: box(".ex-prompt"),
      answers: box(".ex-choices"),
      panel: box(".k-lesson > .k-result"),
      button: box(".ex-continue"),
      scrolls: [room.scrollWidth - room.clientWidth, room.scrollHeight - room.clientHeight],
    };
  });

for (const [width, height] of [
  [1440, 900],
  [1280, 640],
  [1024, 768],
] as const)
  test(`${width} x ${height}: an answer moves nothing, and nor does a longer result`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const choice = await demoLesson(page);
    const before = await measure(page);
    expect([before.sheet![0], before.sheet![2]]).toEqual([0, width]);
    expect(before.scrolls).toEqual([0, 0]);
    const tops = await page
      .locator(".ex-choice")
      .evaluateAll((all) => new Set(all.map((el) => el.getBoundingClientRect().top)).size);
    expect(tops, "the answers stand in one row").toBe(1);

    await choice.click();
    await expect(page.locator(".ex-continue")).toBeFocused();
    const after = await measure(page);
    expect(after.word).toEqual(before.word);
    expect(after.answers).toEqual(before.answers);
    expect(after.scrolls).toEqual([0, 0]);

    await page.locator(".k-result-text").evaluate((text) => {
      for (let i = 0; i < 3; i++) {
        const p = document.createElement("p");
        p.textContent = "Een regel die de uitslag langer maakt dan hij meestal is.";
        text.append(p);
      }
    });
    const long = await measure(page);
    expect(long.button).toEqual(after.button);
    expect(long.panel![1], "the answers stay over the panel").toBeGreaterThanOrEqual(
      long.answers![3]!,
    );
    expect(long.scrolls).toEqual([0, 0]);
  });

test("a phone has no sheet (412)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await demoLesson(page);
  await expect(page.locator(".k-lesson[data-parts], .ex-q, .ex-wire")).toHaveCount(0);
});
