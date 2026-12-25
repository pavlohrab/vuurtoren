/** An answer whose page is left at once is in the data afterwards. Every server is faked. */
import { type Page, expect, test } from "@playwright/test";
import { prepare } from "./dbWorker.js";
import { finishOnboarding } from "./onboarding.js";

/** How many events of `type` the log has. */
const count = (page: Page, type: string) =>
  page.evaluate(
    (of) =>
      new Promise<number>((done) => {
        const { dbWorker } = window as unknown as { dbWorker: Worker };
        const answered = (ev: MessageEvent<{ id: number; result: { n: number }[] }>) => {
          if (ev.data.id !== -20) return;
          dbWorker.removeEventListener("message", answered);
          done(ev.data.result[0]!.n);
        };
        dbWorker.addEventListener("message", answered);
        const sql = "SELECT count(*) AS n FROM events WHERE type = ?";
        dbWorker.postMessage({ id: -20, op: "exec", sql, params: [of] });
      }),
    type,
  );

test("an answer in Review and in a lesson is there after a reload at once", async ({ page }) => {
  test.setTimeout(240_000);
  await prepare(page);
  // From `slowData` on each call to the database waits: the page is gone before the answer is
  // written.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      if ("slowData" in window) setTimeout(() => send.apply(this, args), 1000);
      else send.apply(this, args);
    };
  });
  const slow = () => page.evaluate(() => Object.assign(window, { slowData: true }));
  await page.goto("/");
  await finishOnboarding(page);

  await page.goto("/review?more=new");
  const word = page.locator(".review-card:not(.k-swipe-copy) .review-word");
  await expect(word).toBeVisible({ timeout: 30_000 });
  const first = (await word.textContent())!;
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: /^Good/ })).toBeVisible();
  // The buttons take no press while they come in.
  await page.waitForTimeout(500);
  await slow();
  await page.keyboard.press("3");
  await expect(word).not.toHaveText(first);
  await page.reload();
  await expect(word).toBeVisible({ timeout: 30_000 });
  await expect(word).not.toHaveText(first);
  expect(await count(page, "CardReviewed")).toBe(1);

  await page.goto("/practice?words=huis&start=1");
  // On a computer the field stands on the sheet, outside its form.
  const typed = page.locator(".practice-card .ex-input");
  const choice = page.locator(".ex-choice");
  const pieces = page.locator(".ex-pieces button:not([disabled])");
  // The word is shown first, and asked after it.
  const gotIt = page.getByRole("button", { name: /^Got it/ });
  await expect(gotIt).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await gotIt.click();
  await expect(typed.or(choice).or(pieces).first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  const before = await count(page, "ExerciseAnswered");
  if (await typed.count()) await typed.first().fill("fout");
  else while (!(await choice.count()) && (await pieces.count())) await pieces.first().click();
  await slow();
  if (await choice.count()) await choice.first().click();
  else await page.keyboard.press("Enter");
  await page.reload();
  await expect(page.locator("#content")).toBeVisible();
  await expect.poll(() => count(page, "ExerciseAnswered"), { timeout: 30_000 }).toBe(before + 1);
});
