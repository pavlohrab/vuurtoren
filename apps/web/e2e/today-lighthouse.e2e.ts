/** The lighthouse on Today after days away: it keeps its place, and its mist keeps still when asked. */
import { type Page, expect, test } from "@playwright/test";

const SIZES = [
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
];
const start = (page: Page) => page.getByRole("link", { name: "Start lesson" });
const ok = (page: Page) => page.getByRole("button", { name: "OK" });
const running = (page: Page) =>
  page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running")
        .map((a) => (a as CSSAnimation).animationName)
        .filter((name) => name === "wx-drift").length,
  );

for (const viewport of SIZES) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport });

    test("the card has one size and place in every stage", async ({ page }) => {
      const boxes = new Set<string>();
      for (const [day, stage] of [
        ["back1", "1"],
        ["back2", "2"],
        ["back", "3"],
      ]) {
        await page.goto(`/?demo&day=${day}`);
        await ok(page).click();
        await expect(page.locator(".td-plate .td-lh")).toHaveAttribute("data-wx", stage!);
        const box = await page.locator(".td-plate").boundingBox();
        boxes.add(JSON.stringify(box));
      }
      expect([...boxes]).toHaveLength(1);
    });

    test("nothing moves when the weather comes after the card", async ({ page }) => {
      await page.addInitScript(() => {
        const places: string[] = [];
        (window as { places?: string[] }).places = places;
        const look = () => {
          const at = [".td-plate:not([aria-busy])", ".td-plate:not([aria-busy]) .td-act"].map(
            (q) => {
              const r = document.querySelector(q)?.getBoundingClientRect();
              return r && [r.top + scrollY, r.height].map(Math.round).join("+");
            },
          );
          if (at[0] && places.at(-1) !== at.join(" ")) places.push(at.join(" "));
        };
        const all = { subtree: true, childList: true, attributes: true };
        new MutationObserver(look).observe(document, all);
      });
      for (const day of ["back", "lit"]) {
        await page.goto(`/?demo&day=${day}`);
        await expect(page.locator(".td-plate .td-lh[data-wx]")).toBeVisible();
        const places = await page.evaluate(() => (window as { places?: string[] }).places);
        expect(places, day).toHaveLength(1);
      }
    });

    test("the note closes with OK, and the focus and the lesson are there", async ({ page }) => {
      await page.goto("/?demo&day=back");
      const note = page.getByRole("dialog", { name: /^While you were away/ });
      await expect(note).toBeVisible();
      const target = (await ok(page).boundingBox())!;
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
      await ok(page).click();
      await expect(note).toHaveCount(0);
      await start(page).click();
      await expect(page).toHaveURL(/\/lesson/);
    });
  });
}

test("the mist drifts, but not under the note", async ({ page }) => {
  await page.goto("/?demo&day=back");
  await expect(ok(page)).toBeVisible();
  expect(await running(page)).toBe(0);
  await ok(page).click();
  await expect.poll(() => running(page)).toBe(1);
});

test("with less motion nothing on the lighthouse moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?demo&day=back");
  await ok(page).click();
  await expect(page.locator(".td-plate .td-lh")).toHaveAttribute("data-wx", "3");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const names = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => ((a.effect as KeyframeEffect).target as Element).closest(".td-lh"))
      .map((a) => (a as CSSAnimation).animationName),
  );
  expect(names).toEqual([]);
});
