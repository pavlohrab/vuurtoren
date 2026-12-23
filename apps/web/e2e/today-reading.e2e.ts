/** Today's Continue reading in the browser: nothing jumps, and nothing is cut at its widest. */
import { type Page, expect, test } from "@playwright/test";

/** Every place the lesson card and the section start and end at, from the first frame on. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const places: string[] = [];
    (window as { places?: string[] }).places = places;
    const look = () => {
      const card = document.querySelector(".td-reading > .cr");
      if (!card) return;
      const { top, height } = card.getBoundingClientRect();
      const at = `${Math.round(top + window.scrollY)} + ${Math.round(height)}`;
      if (places.at(-1) !== at) places.push(at);
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
    });
  });

for (const demo of ["/?demo&day=normal", "/?demo&day=done", "/?demo&day=none"]) {
  test(`the card does not move what is under it (${demo})`, async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    await watch(page);
    const open = async () => {
      await page.goto(demo);
      await expect(page.locator(".cr-q:not(:has(.k-skeleton))")).toHaveText(/\S/);
    };
    // What the last answer was is known from the first visit on.
    await open();
    await open();
    const places = await page.evaluate(() => (window as { places?: string[] }).places ?? []);
    const heights = new Set(places.map((p) => p.split(" + ")[1]));
    expect(heights.size, `the card changed: ${places.join(", ")}`).toBe(1);
  });
}

/** The title, the level and time, the line and the button at their worst. */
const worst = (page: Page, title: string) =>
  page.locator(".td-reading").evaluate((el, t) => {
    el.querySelector(".cr-t")!.textContent = t;
    el.querySelector(".cr-cover .k-cover-title")!.textContent = t;
  }, title);

for (const percent of [100, 200]) {
  test(`320 px at ${percent}% text: nothing runs off and the button is whole`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/?demo&day=normal");
    await expect(page.locator(".cr-q")).toHaveText(/\S/);
    await page.evaluate((p) => (document.documentElement.style.fontSize = `${p}%`), percent);
    for (const title of [
      "De heel lange geschiedenis van de oude vuurtoren aan het einde van de dijk",
      "Arbeidsongeschiktheidsverzekeringsmaatschappij",
    ]) {
      await worst(page, title);
      const out = await page.locator(".td-reading").evaluate((el) => {
        const right = el.getBoundingClientRect().right;
        return [...el.querySelectorAll<HTMLElement>(".cr-t, .cr-meta, .cr-go")]
          .filter(
            (e) => e.getBoundingClientRect().right > right + 1 || e.scrollWidth > e.clientWidth + 1,
          )
          .map((e) => e.className);
      });
      expect(out).toEqual([]);
    }
  });
}
