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

for (const [width, title, under] of [
  [360, "De verloren fiets", 0],
  [412, "De verloren fiets", 0],
  [1440, "De verloren fiets", 0],
  // Two lines of 24 px: the button follows the words.
  [360, "De laatste bakker van het oude dorp", 24],
] as const)
  test(`the button ends where the cover does, "${title}" at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/?demo&day=normal");
    await expect(page.locator(".cr-q:not(:has(.k-skeleton))")).toHaveText(/\S/);
    await worst(page, title);
    const end = async (part: string) => {
      const b = (await page.locator(`.td-reading ${part}`).boundingBox())!;
      return b.y + b.height;
    };
    expect(Math.abs((await end(".cr-go")) - (await end(".cr-cover")) - under)).toBeLessThan(1.5);
  });

/** Every size of the section doubled: the text is in px, which the root's size leaves alone. */
const doubleText = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".td-reading, .td-reading *")];
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 2}px`, "important"));
  });

test("320 px at 200% text: the cover stands above the words and no title is cut", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?demo&day=normal");
  await expect(page.locator(".cr-q:not(:has(.k-skeleton))")).toHaveText(/\S/);
  await doubleText(page);
  const cover = (await page.locator(".td-reading .cr-cover").boundingBox())!;
  const words = (await page.locator(".td-reading .cr-text").boundingBox())!;
  expect(words.y).toBeGreaterThanOrEqual(cover.y + cover.height);
  const cut = await page.locator(".td-reading").evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>(".cr-t, .cr-cover .k-cover-title")]
      // A line or more that is clipped, not the few pixels a glyph reaches out of its line.
      .filter((e) => e.offsetParent && e.scrollHeight - e.clientHeight > e.clientHeight / 4)
      .map((e) => e.className),
  );
  expect(cut).toEqual([]);
});

test("the title's last line has room for the tails of g and j", async ({ page }) => {
  await page.goto("/?demo&day=normal");
  const title = page.locator("h3.cr-t");
  await expect(title).toHaveText(/\S/);
  const room = await title.evaluate((el) => {
    const line = parseFloat(getComputedStyle(el).lineHeight);
    return el.clientHeight - Math.floor(el.clientHeight / line) * line;
  });
  expect(room).toBeGreaterThanOrEqual(1.5);
});

for (const percent of [100, 200]) {
  test(`320 px at ${percent}% text: nothing runs off and the button is whole`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/?demo&day=normal");
    await expect(page.locator(".cr-q")).toHaveText(/\S/);
    if (percent === 200) await doubleText(page);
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
