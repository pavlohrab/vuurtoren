/** The ends of the day's parts draw the lighthouse themselves, also when Today was never opened. */
import { expect, test } from "@playwright/test";

test("after a reload in the flashcards their end has its lighthouse and beam", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/review?demo&day=first&from=today");
  const show = page.getByRole("button", { name: /^Show answer/ });
  const good = page.getByRole("button", { name: /^Good/ });
  const end = page.locator(".td-beam");
  for (;;) {
    await expect(show.or(end).first()).toBeVisible();
    if (await end.isVisible()) break;
    await page.keyboard.press("Space");
    await expect(good).toBeVisible();
    await page.keyboard.press("3");
    await expect(good).toBeHidden();
  }
  const fill = (part: string) =>
    page
      .locator(part)
      .first()
      .evaluate((el) => getComputedStyle(el).fill);
  expect(await fill(".td-beam .td-lh-body")).not.toBe("rgb(0, 0, 0)");
  expect(await fill(".td-beam .td-lh-hatch")).toBe("none");
  expect(await page.locator(".td-beam-track").evaluate((el) => el.clientHeight)).toBe(6);
  await page.screenshot({ path: test.info().outputPath("end.png") });
});
