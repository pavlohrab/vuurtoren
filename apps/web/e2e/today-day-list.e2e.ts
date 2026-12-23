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

    test("the list opens in 200 ms, and its link has room for a finger", async ({ page }) => {
      await page.goto("/?demo&day=normal");
      const count = page.getByRole("button", { name: "40 to practice today" });
      const link = page.getByRole("link", { name: "Review the cards as flashcards" });
      await expect(count).toBeVisible();
      expect((await count.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(link).toHaveCount(0);
      await count.click();
      const list = page.locator(".td-list");
      const seconds = () =>
        list.evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration));
      expect(await seconds()).toBe(0.2);
      await expect(list).toHaveJSProperty("inert", false);
      await list.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      const hit = await link.evaluate((e) => {
        e.scrollIntoView({ block: "center" });
        const { left, top, height } = e.getBoundingClientRect();
        const at = (y: number) => e.contains(document.elementFromPoint(left + 20, y));
        return [at(top + height / 2 - 21), at(top + height / 2 + 21)];
      });
      expect(hit).toEqual([true, true]);
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await seconds()).toBeLessThan(0.001);
    });
  });
}
