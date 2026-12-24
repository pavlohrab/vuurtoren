/** A mock exam in the browser: leaving it, a reload, the browser's Back and going on. */
import { expect, test, type Page } from "@playwright/test";

const left = async (page: Page) => {
  const [h, m, s] = /(\d+):(\d+):(\d+)/.exec(await page.getByRole("timer").innerText())!.slice(1);
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
};

for (const width of [412, 1440]) {
  test(`a mock exam goes on after Back, a reload and Leave (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/exam/lezen?demo");
    await page.getByRole("link", { name: "Mock exam", exact: true }).first().click();
    const chosen = page.getByRole("radio", { checked: true });
    await page.getByRole("radio").nth(1).press("Space");
    await expect(chosen).toHaveCount(1);
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("Text 2 of 10")).toBeVisible();
    await page.getByRole("radio").first().press("Space");

    // The browser's Back asks, and Stay gives the focus back.
    await page.goBack();
    const ask = page.getByRole("alertdialog", { name: "Leave the timed exam?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Stay" }).press("Enter");
    await expect(ask).toBeHidden();
    await expect(chosen).toBeFocused();
    expect(page.url()).toContain("mode=exam");

    // A reload goes on where it was, and gives no time back.
    await page.waitForTimeout(2500);
    const before = await left(page);
    await page.reload();
    await expect(page.getByText("Text 2 of 10")).toBeVisible();
    await expect(chosen).toHaveCount(1);
    expect(await left(page)).toBeLessThanOrEqual(before);

    await page.keyboard.press("Escape");
    await ask.getByRole("button", { name: "Leave" }).click();
    await page.getByRole("link", { name: "Continue the mock exam" }).click();
    await expect(page.getByText("Text 2 of 10")).toBeVisible();
    await expect(page.getByRole("button", { name: "Hand in (2/25)" })).toBeVisible();

    // Handed in: nothing is left to continue.
    await page.getByRole("button", { name: "Hand in (2/25)" }).click();
    await expect(page.getByRole("heading", { name: "Your result" })).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("link", { name: "Mock exam", exact: true })).toHaveCount(2);
  });
}

test("a second window takes the exam, and the first stops without an attempt", async ({
  context,
  page,
}) => {
  await page.goto("/exam/lezen?demo&mode=exam&set=1");
  await page.getByRole("radio").first().press("Space");
  const second = await context.newPage();
  await second.goto("/exam/lezen?demo&mode=exam&set=1");
  await expect(second.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Sets" })).toBeVisible();
  await second
    .getByRole("button", { name: /^Hand in/ })
    .first()
    .click();
  await expect(second.getByRole("heading", { name: "Your result" })).toBeVisible();
  const kept = await page.evaluate(() => localStorage.getItem("vuurtoren.exam.handedIn"));
  expect((JSON.parse(kept!) as unknown[]).length).toBe(1);
});
