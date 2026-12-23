/** The beam after a lesson: it plays once, nothing under a finger moves, and a tap ends it. */
import { type Page, expect, test } from "@playwright/test";

const start = (page: Page) => page.getByRole("link", { name: "Start lesson" });
const back = (page: Page) => page.getByRole("link", { name: "Back to Today" });

/** Counts what plays on the beam, and where the button of the card stands meanwhile. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const w = window as { played?: string[]; places?: number[] };
    w.played = [];
    w.places = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...a) {
      if (this.closest(".td-page")) w.played!.push(String(this.className));
      return animate.apply(this, a);
    };
    const look = () => {
      const at = document
        .querySelector(".td-plate:not([aria-busy]) .td-act")
        ?.getBoundingClientRect().top;
      if (at !== undefined && w.places!.at(-1) !== Math.round(at)) w.places!.push(Math.round(at));
      requestAnimationFrame(look);
    };
    look();
  });
const fills = (page: Page) =>
  page.evaluate(
    () =>
      (window as { played?: string[] }).played!.filter((name) => name === "td-beam-fill").length,
  );

/** Does the lesson of the demo, which has one exercise, up to its end. */
async function lesson(page: Page) {
  await start(page).click();
  const finish = page.getByRole("button", { name: /^Finish/ });
  // A question and its panel take no tap in their first moment.
  await expect(async () => {
    if (!(await finish.isVisible()))
      await page.getByRole("button", { name: /sister/ }).click({ timeout: 500 });
    await expect(finish).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(async () => {
    if (await finish.isVisible()) await finish.click({ timeout: 500 });
    await expect(back(page)).toBeVisible({ timeout: 500 });
  }).toPass();
}

for (const viewport of [
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport });

    test("plays once, moves nothing, and not after a new start or on a visit", async ({ page }) => {
      await watch(page);
      await page.goto("/?demo&day=walk");
      await lesson(page);
      await page.evaluate(() => void ((window as { places?: number[] }).places = []));
      await back(page).click();
      await expect(page.getByText(/^Lesson 2 of 4/)).toBeVisible();
      await expect.poll(() => fills(page)).toBe(1);
      await expect(page.locator(".td-ghost, .td-beam-glow")).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as { places?: number[] }).places!.length),
        "the places of the button",
      ).toBe(1);
      await start(page).click();
      await page.getByRole("button", { name: "Close the lesson" }).click();
      await expect(start(page)).toBeVisible();
      expect(await fills(page)).toBe(1);
      // The demo's address again: the tab is the same, and the app starts anew.
      await page.goto("/?demo&day=walkend");
      await expect(start(page)).toBeVisible();
      expect(await fills(page)).toBe(0);
    });
  });
}

test("Start lesson can be pressed while it plays", async ({ page }) => {
  await page.goto("/?demo&day=walk");
  await lesson(page);
  await back(page).click();
  await start(page).click();
  await expect(page).toHaveURL(/\/lesson/);
});

test("a tap ends it in its last state", async ({ page }) => {
  await page.goto("/?demo&day=walklit");
  await lesson(page);
  await back(page).click();
  await page.locator(".td-ghost").first().waitFor({ state: "attached" });
  await page.getByRole("heading", { name: "Done for today" }).click();
  await expect(page.locator(".td-ghost, .td-beam-glow, .td-spark")).toHaveCount(0);
  const left = await page.locator(".td-plate").evaluate((e) => {
    const moving = e.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
    return moving.map((a) => (a as CSSAnimation).animationName ?? "one");
  });
  expect(left).toEqual([]);
});

test("with less motion the piece fades and nothing moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watch(page);
  await page.goto("/?demo&day=walkend");
  await lesson(page);
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Done for today" })).toBeVisible();
  expect(await page.evaluate(() => (window as { played?: string[] }).played)).toEqual([
    "td-beam-fill",
  ]);
});
