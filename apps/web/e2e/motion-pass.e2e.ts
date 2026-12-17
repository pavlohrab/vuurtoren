/**
 * The motion pass (.plan/notes/motion-pass/plan.md): what each moment does now, with stills at
 * 412 and 1440 in the report.
 */
import { expect, test } from "@playwright/test";
import { freezeAt, sampleTransform, still } from "./motionStills.js";

test("D1: the word sheet rises on the spring; fills use the old curve", async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  const fill = page.locator(".k-cover-meter > span, .k-meter-fill").first();
  await expect(fill).toBeAttached({ timeout: 20000 });
  expect(await fill.evaluate((el) => getComputedStyle(el).animationTimingFunction)).toBe(
    "cubic-bezier(0.2, 0.7, 0.2, 1)",
  );
  await page.goto("/read/t-utrecht?demo");
  await page.locator(".k-tok").first().click();
  await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
  const panel = page.locator(".inspector-panel");
  expect(await panel.evaluate((el) => getComputedStyle(el).transitionTimingFunction)).toContain(
    "cubic-bezier(0.25, 1.12, 0.4, 1)",
  );
  await freezeAt(page, 100);
  await still(page, info, "d1-sheet-412");
});

test("D2: a dialog fades without moving under reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?demo");
  await page
    .getByRole("button", { name: /^More for / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  const [transforms, opacity] = await Promise.all([
    sampleTransform(page, ".k-dialog", 50, 200),
    page.evaluate(
      () =>
        new Promise<number[]>((done) => {
          const out: number[] = [];
          const read = () => {
            const el = document.querySelector(".k-dialog");
            out.push(el ? Number(getComputedStyle(el).opacity) : 0);
            if (out.length < 5) setTimeout(read, 50);
            else done(out);
          };
          read();
        }),
    ),
  ]);
  const rest = await page.locator(".k-dialog").evaluate((el) => getComputedStyle(el).transform);
  expect(rest).toMatch(/^matrix\(1, 0, 0, 1, /);
  expect(transforms.filter((t) => t !== "missing")).toEqual(
    transforms.filter((t) => t !== "missing").map(() => rest),
  );
  expect(opacity.at(-1)).toBe(1);
  expect(opacity.some((o) => o < 1)).toBe(true);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".k-dialog")).toHaveCount(0, { timeout: 300 });
});
