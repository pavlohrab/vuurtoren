/** Undo in Sort new words over the app's own database: a new profile without Anki. */
import { expect, test } from "@playwright/test";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

test("ten quick answers and ten times Undo: the words, the count and Words are as before", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await fakeNlp(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/words/sort");
  const card = page.locator(".word-stack-card:not(.word-stack-card--under, .k-swipe-copy)");
  await expect(card.locator(".word-stack-meaning")).not.toBeEmpty({ timeout: 20000 });
  const count = page.locator(".word-stack-count");
  const undo = page.getByRole("button", { name: "Undo" });
  const n = async () => Number(/[\d,]+/.exec(await count.innerText())![0].replace(",", ""));
  const total = await n();
  const word = () => card.locator("h2").innerText();
  await card.focus();

  const given: string[] = [];
  for (let i = 0; i < 10; i++) {
    given.push(await word());
    await page.keyboard.press(i % 2 ? "ArrowLeft" : "ArrowRight");
    await expect(card.locator("h2")).not.toHaveText(given[i]!);
  }
  expect(new Set(given).size).toBe(10);
  await expect.poll(n).toBe(total - 10);
  // Every number the line shows from here on: up by one at a time, and never down.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    const line = document.querySelector(".word-stack-count")!;
    const read = () => {
      const now = line.querySelector("number-flow-react")?.getAttribute("aria-label");
      const text = now ?? line.textContent!;
      if (seen.at(-1) !== text) seen.push(text);
    };
    read();
    new MutationObserver(read).observe(line, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  });
  for (let i = 0; i < 10; i++) await undo.click();
  await expect.poll(n, { timeout: 20000 }).toBe(total);
  await expect(card.locator("h2")).toHaveText(given[0]!);
  // Nothing to take back: it keeps its place, unseen.
  await expect(undo).toBeHidden();
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  const numbers = seen.map((s) => Number(/[\d,]+/.exec(s)![0].replace(",", "")));
  expect(numbers).toEqual([...numbers].sort((a, b) => a - b));

  // Read again from the database.
  await page.reload();
  await expect(card.locator("h2")).toHaveText(given[0]!, { timeout: 20000 });
  await expect.poll(n).toBe(total);
});
