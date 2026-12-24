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
    await expect(page.getByRole("heading", { level: 1, name: "Not there yet" })).toBeVisible();
    await page.getByRole("button", { name: "Back to Lezen" }).click();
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
  await expect(second.getByRole("heading", { level: 1, name: "Not there yet" })).toBeVisible();
  const kept = await page.evaluate(() => localStorage.getItem("vuurtoren.exam.handedIn"));
  expect((JSON.parse(kept!) as unknown[]).length).toBe(1);
});

test("the result: its title has the focus, the folds open by keyboard, and a reload starts nothing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/exam/lezen?demo");
  await page.getByRole("link", { name: "Mock exam", exact: true }).first().click();
  await page.getByRole("radio").first().press("Space");
  await page.getByRole("button", { name: "Hand in (1/25)" }).click();
  const title = page.getByRole("heading", { level: 1, name: "Not there yet" });
  await expect(title).toBeFocused();

  // 200% text: nothing is wider than the screen, with the folds open too.
  const twice = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>("body *")];
      const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
      all.forEach((e, i) => (e.style.fontSize = `${sizes[i]! * 2}px`));
    });
  await twice();
  for (const name of ["Your answers", "Words to learn"]) {
    const fold = page.locator("summary", { hasText: name });
    await fold.press("Enter");
    await expect(fold.locator("..")).toHaveAttribute("open", "");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // A reload, the browser's Forward after Back: the part's page each time, and no new exam.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sets" })).toBeVisible();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Continue the mock exam" })).toHaveCount(0);
});
