/** The coast on Today: where it stands, how large it is, and that it fits. */
import { expect, test } from "@playwright/test";

const coastOf = "a.co-row";

for (const [name, size] of Object.entries({
  "360": { width: 360, height: 780 },
  "412": { width: 412, height: 915 },
  side: { width: 915, height: 412 },
  "1440": { width: 1440, height: 900 },
})) {
  test(`the coast stands under the lesson and fits (${name})`, async ({ page }) => {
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

test("the coast opens Progress", async ({ page }) => {
  await page.goto("/?demo&day=normal");
  await page.locator(coastOf).click();
  await expect(page).toHaveURL(/\/progress/);
});
