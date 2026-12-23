/** The new page Words, at /words?next=1, on the demo's data. */
import { expect, test } from "@playwright/test";

const OWN_CARDS = "/words?next=1&demo&day=normal";

test("a phone: the goal, Review and Sort, and the goal opens Progress", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(OWN_CARDS);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Words" })).toBeVisible({
    timeout: 20000,
  });
  await expect(main.getByRole("link", { name: /^Review .*(card|new word)/ })).toBeVisible();
  await expect(main.getByRole("link", { name: /^Sort new words .+ to sort$/ })).toBeVisible();
  // Targets of at least 44 px.
  for (const link of await main.getByRole("link").all())
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await main.getByRole("link", { name: /^Words for / }).click();
  await expect(page).toHaveURL(/\/progress/);
});

test("360 px and 200% text: nothing reaches past the page", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(OWN_CARDS);
  await expect(page.getByRole("link", { name: /^Sort new words .+ to sort$/ })).toBeVisible({
    timeout: 20000,
  });
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const past = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(past).toBeLessThanOrEqual(0);
});

test("words in Anki: one line, and no goal, Review or Sort", async ({ page }) => {
  await page.goto("/words?next=1&demo");
  await expect(
    page.getByText("You study your cards in Anki. Words you add go to your Anki deck."),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("link", { name: /^(Words for|Sort new words)/ })).toHaveCount(0);
});
