/** The day's list, and the card of a finished day. */
import { expect, test } from "@playwright/test";

const DAYS = ["due23", "clear", "added", "firstdone"];

for (const [width, height] of [
  [412, 915],
  [1280, 800],
] as const) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height } });

    for (const day of DAYS) {
      test(`the finished day ${day} moves nothing as its answers come`, async ({ page }) => {
        await page.addInitScript(() => {
          const places: string[] = [];
          (window as { places?: string[] }).places = places;
          const look = () => {
            const at = [".td-reading > .cr", ".td-count"].map((q) => {
              const box = document.querySelector(`.td-page:has(.td-more) ${q}`);
              return box && Math.round(box.getBoundingClientRect().top + scrollY);
            });
            if (at.includes(null) || places.at(-1) === at.join()) return;
            places.push(at.join());
          };
          const all = { subtree: true, childList: true, attributes: true };
          new MutationObserver(look).observe(document, all);
        });
        const end = page.locator(".td-more").getByText(/^Practice|^Learn|^Tomorrow/);
        // That these are the first days is known from the first visit on.
        for (let visit = 0; visit < 2; visit++) {
          await page.goto(`/?demo&day=${day}`);
          await expect(end).toBeVisible();
        }
        const places = await page.evaluate(() => (window as { places?: string[] }).places);
        expect(places).toHaveLength(1);
      });
    }

    test("the list opens in 200 ms, and its count has room for a finger", async ({ page }) => {
      await page.goto("/?demo&day=normal");
      // The list has no link of its own: Continue opens the flashcards (300).
      const count = page.getByRole("button", { name: "72 to practice today" });
      await expect(count).toBeVisible();
      expect((await count.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await count.click();
      const list = page.locator(".td-list");
      const seconds = () =>
        list.evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration));
      expect(await seconds()).toBe(0.2);
      await expect(list).toHaveJSProperty("inert", false);
      await expect(list.getByRole("link")).toHaveCount(0);
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await seconds()).toBeLessThan(0.001);
    });
  });
}
