/** Progress and Your route in the demo, as a person walks through them. */
import { type Locator, type Page, expect, test } from "@playwright/test";

const h1 = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const top = (page: Page) => page.locator("#content").evaluate((el) => el.scrollTop);
const GOALS = [
  ["1,202", "1,600"],
  ["9", "17 topics"],
  ["2,350", "5,000 words"],
] as const;

for (const [name, phone] of [
  ["a phone", true],
  ["a computer", false],
] as const) {
  test.describe(name, () => {
    /** On a computer the map on the sheet is the way, beside the goals. */
    const wayOf = (page: Page, plate: Locator) =>
      (phone ? plate : page.locator(".k-psheet")).getByRole("link", { name: "Your route" });
    test.use(
      phone
        ? { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1440, height: 900 } },
    );
    /** A tap on a phone, Enter on a computer. */
    const press = async (page: Page, link: Locator) => {
      if (phone) return link.tap();
      await link.focus();
      await page.keyboard.press("Enter");
    };
    /** The page is there from its top, with the focus on its title. */
    const opened = async (page: Page, title: string) => {
      await expect(h1(page, title)).toBeFocused();
      await expect.poll(() => top(page)).toBe(0);
    };

    test("from Today to Progress to Your route and back", async ({ page }) => {
      await page.goto("/?demo&day=normal");
      for (const [have, need] of GOALS)
        await expect(page.getByRole("link", { name: `${have} of ${need}` })).toBeVisible();
      // On a computer the goals open their own pages, and the week opens Progress.
      await press(
        page,
        phone ? page.locator("a.co-row") : page.getByRole("link", { name: /^Days in a row/ }),
      );
      await opened(page, "Progress");
      const plate = page.getByRole("region", { name: "On your way to A2" });
      for (const [have, need] of GOALS) {
        // The digits roll, so the number stands once in words for a screen reader.
        await expect(plate.locator(".k-count .k-sr").getByText(have, { exact: true })).toHaveCount(
          1,
        );
        await expect(plate.getByText(`of ${need}`, { exact: true })).toBeVisible();
      }
      await press(page, wayOf(page, plate));
      await opened(page, "Your route");
      const stops = page.getByRole("list", { name: "Your route" });
      // On a computer each goal is a link to its page.
      for (const [have, need] of GOALS)
        await expect(
          phone
            ? stops.getByText(`${have} of ${need}`, { exact: true })
            : stops.getByRole("link", { name: `${have} of ${need}` }),
        ).toBeVisible();
      const content = page.locator("#content");
      await press(page, content.getByRole("link", { name: "Progress" }));
      await expect(h1(page, "Progress")).toBeFocused();
      if (phone) await content.getByRole("link", { name: "Today" }).tap();
      else await page.goBack();
      await expect(h1(page, "Today")).toBeVisible();
    });

    test("the first day", async ({ page }) => {
      await page.goto("/progress?demo&day=first");
      const plate = page.getByRole("region", { name: "On your way to A1" });
      await expect(plate.getByText("of 800", { exact: true })).toBeVisible();
      await expect(plate.getByRole("link", { name: /^Practice building/ })).toHaveCount(0);
      await expect(page.getByText("Your first week shows here as you study.")).toHaveCount(2);
      await expect(page.getByRole("heading", { name: /^Days that counted in/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Reading", exact: true })).toHaveCount(0);
      const wide = () =>
        page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(await wide()).toBeLessThanOrEqual(0);
    });

    test("words in Anki", async ({ page }) => {
      await page.goto("/progress?demo&day=anki");
      const plate = page.getByRole("region", { name: "On your way to A2" });
      await expect(plate.getByRole("link", { name: "Move my words" })).toBeVisible();
      await expect(plate.getByText("of 17 topics")).toBeVisible();
      await expect(page.getByText(/^Words for/)).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Practice per week" })).toBeVisible();
      for (const gone of ["Words", "Reviews per week"])
        await expect(page.getByRole("heading", { name: gone, exact: true })).toHaveCount(0);
      await press(page, wayOf(page, plate));
      await opened(page, "Your route");
      await expect(page.getByText("of 17 topics")).toBeVisible();
      await expect(page.getByText(/^Words for/)).toHaveCount(0);
      const move = page.getByRole("link", { name: "Move my words" });
      if (phone) return expect(move).toBeVisible();
      // On a computer it stands on Progress and Today, and Your route does not say it again.
      await expect(page.getByRole("link", { name: "Continue on Today" })).toBeVisible();
      await expect(move).toHaveCount(0);
      await press(page, page.locator("#content").getByRole("link", { name: "Progress" }));
      await expect(move).toBeVisible();
    });
  });
}

for (const [width, height] of [
  [1440, 900],
  [1280, 640],
  [1024, 768],
] as const)
  test(`the sheet of Progress keeps its height as the data comes (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      const seen: number[] = [];
      (window as { seen?: number[] }).seen = seen;
      const look = () => {
        const sheet = document.querySelector(".progress > .k-psheet")?.getBoundingClientRect();
        if (sheet && seen.at(-1) !== sheet.height) seen.push(sheet.height);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const heights: number[] = [];
    for (const day of ["normal", "first", "anki"]) {
      await page.goto(`/progress?demo&day=${day}`);
      const sheet = page.locator(".k-psheet");
      await expect(sheet.locator(".cm-ground")).toBeVisible({ timeout: 20000 });
      await expect(sheet.locator(".k-goal")).toHaveCount(day === "anki" ? 2 : 3);
      await expect(page.getByRole("heading", { level: 2, name: /^Grammar at/ })).toBeVisible();
      heights.push(...(await page.evaluate(() => (window as { seen?: number[] }).seen!)));
      const box = (await sheet.boundingBox())!;
      expect(box.y + box.height).toBeLessThan(height);
      // The map runs to the edge of the window.
      const map = (await sheet.locator(".cm-ground").boundingBox())!;
      expect(Math.round(map.x + map.width)).toBe(width);
    }
    expect([...new Set(heights)]).toHaveLength(1);
  });

test("on a computer the map of Your route stays, and a lighthouse brings its stop into view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/route?demo&day=normal");
  const map = page.getByRole("group", { name: "Your route along the coast" });
  const stops = page.getByRole("list", { name: "Your route" });
  await expect(map).toBeVisible();
  const content = page.locator("#content");
  const at = async () => (await map.boundingBox())!;
  const first = await at();
  await content.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  expect(await at()).toEqual(first);
  await map.getByRole("button", { name: "A1 Westkapelle" }).click();
  await expect(stops.getByText("13 of 13 topics")).toBeInViewport();
  // The closed stops add no height: the page is as long as what is seen of it.
  await expect
    .poll(() =>
      content.evaluate(
        (el) =>
          el.scrollHeight - document.querySelector(".k-psheet")!.getBoundingClientRect().height,
      ),
    )
    .toBeLessThan(1);
});

test("in a low window the way on of Your route is in view as the page opens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/route?demo&day=normal");
  const on = page.getByRole("link", { name: "Continue on Today" });
  await expect(on).toBeVisible({ timeout: 20_000 });
  await expect(on).toBeInViewport({ ratio: 1 });
});

test("forced colors with a dark palette and the app set to Light: the map's text is readable", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/progress?demo&day=normal");
  await expect(page.locator(".k-psheet .cm-ground")).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => (document.documentElement.dataset["theme"] = "light"));
  // The sea of this map is the sheet, so its text takes the colors of the sheet's own.
  const { ink, paper, text } = await page.evaluate(() => {
    const of = (s: string) => getComputedStyle(document.querySelector(s)!);
    return {
      ink: of(".k-psheet h1").color,
      paper: of(".k-psheet").backgroundColor,
      text: [".cm-name", ".cm-lv", ".cm-water", ".cm-you-tag"].map((s) => [
        of(`.k-psheet ${s}`).fill,
        of(`.k-psheet ${s}`).stroke,
      ]),
    };
  });
  expect(text).toEqual(Array.from({ length: 4 }, () => [ink, paper]));
});
