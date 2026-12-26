/** The coast on Today: where it stands, how large it is, and that it fits. */
import { expect, test } from "@playwright/test";

const coastOf = "a.co-row";

test.describe("a phone", () => {
  // Without a finger a low, wide window is a computer.
  test.use({ hasTouch: true, isMobile: true });
  for (const [name, size] of Object.entries({
    "360": { width: 360, height: 780 },
    "412": { width: 412, height: 915 },
    side: { width: 915, height: 412 },
  })) {
    test(`the coast of a phone stands under the lesson and fits (${name})`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto("/?demo&day=normal");
      const coast = page.locator(coastOf);
      await expect(coast).toBeVisible({ timeout: 20000 });
      await expect(coast).toHaveAccessibleName(
        /^Words for A2 .* Grammar .* topics Reading .* words Open Progress$/,
      );
      await expect(coast.locator("svg.co-strip")).toHaveAttribute("aria-hidden", "true");
      const start = (await page.getByRole("link", { name: "Start lesson" }).boundingBox())!;
      const box = (await coast.boundingBox())!;
      expect(box.y).toBeGreaterThan(start.y + start.height);
      expect(box.height).toBeGreaterThanOrEqual(44);
      // Drawn at its own width, so that the levels keep their size.
      const drawn = await coast.locator("svg.co-strip").evaluate((s) => ({
        box: s.getBoundingClientRect().width,
        view: (s as SVGSVGElement).viewBox.baseVal.width,
      }));
      expect(Math.abs(drawn.box - drawn.view)).toBeLessThanOrEqual(1);
      const wide = () =>
        page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(await wide()).toBeLessThanOrEqual(0);
      // Text twice as large.
      await page.addStyleTag({ content: "html { font-size: 200% }" });
      expect(await wide()).toBeLessThanOrEqual(0);
      const inside = await coast.evaluate((a) =>
        [...a.querySelectorAll(".co-goals > span")].every(
          (s) => s.getBoundingClientRect().right <= a.getBoundingClientRect().right + 0.5,
        ),
      );
      expect(inside).toBe(true);
    });
  }
});

test("the coast of a phone opens Progress", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo&day=normal");
  await page.locator(coastOf).click();
  await expect(page).toHaveURL(/\/progress/);
});

for (const [width, height] of [
  [1440, 900],
  [1280, 640],
  [1024, 768],
] as const) {
  test(`a computer has the coast on the sheet, seen without scrolling (${width})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?demo&day=normal");
    const sheet = page.locator(".k-psheet");
    const map = sheet.locator(".cm-ground");
    await expect(map).toBeVisible({ timeout: 20000 });
    await expect(page.locator(".td-goals .k-goal")).toHaveCount(3);
    const [s, m] = [(await sheet.boundingBox())!, (await map.boundingBox())!];
    // The map lies on the sheet, up to its line, and does not make it higher.
    expect(Math.round(m.y + m.height)).toBe(Math.round(s.y + s.height - 2));
    expect(Math.round(m.x + m.width)).toBe(width);
    expect(s.y + s.height).toBeLessThan(height);
    // The day's list lies over the page.
    await page.locator("button.td-count").click();
    await expect(page.locator(".td-list-in")).toBeVisible();
    expect((await sheet.boundingBox())!.height).toBe(s.height);
    await page.keyboard.press("Escape");
    await expect(page.locator(".td-list-in")).toBeHidden();
    await page.getByRole("link", { name: "Your route" }).click();
    await expect(page).toHaveURL(/\/route/);
  });
}
