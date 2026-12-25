/**
 * Book mode as one flow (algorithms.md 4.9): the scrub bar, the end of the text, the place kept
 * over a reload, Focus mode, and the reading modes in a spread. On the first story a new learner
 * gets, which is longer than one screen.
 */
import { expect, test, type Page } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { openDemoStory } from "./reader.js";

/** A new learner's first story. */
async function open(page: Page, w: number, h: number, prefs: object = {}) {
  await page.setViewportSize({ width: w, height: h });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.evaluate(
    (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify(p)),
    prefs,
  );
  await page.reload();
  await page.locator(".book .k-reader .k-tok").first().waitFor();
  await page.waitForTimeout(800);
}

/** The demo's long story: a test that needs no learner of its own skips the 5,000 words. */
async function openDemo(page: Page, w: number, h: number, prefs: object = {}) {
  await page.setViewportSize({ width: w, height: h });
  await page.addInitScript(
    (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify(p)),
    prefs,
  );
  await openDemoStory(page);
  await page.locator(".book .k-reader .k-tok").first().waitFor();
  await page.waitForTimeout(800);
}

function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

test("phone: scrub to the end and turn past it to the finish, with its checkmark", async ({
  page,
}) => {
  const errors = watch(page);
  await openDemo(page, 412, 900);
  const range = page.locator(".book-scrub input");
  const max = Number(await range.getAttribute("max"));
  await range.evaluate((el, max) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      String(max),
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  }, max);
  await expect(page.locator(".book-left")).not.toHaveText(/^(Page )?1 of/);
  const vp = (await page.locator(".book-vp").boundingBox())!;
  await page.mouse.click(404, vp.y + vp.height / 2);
  await expect(page.locator(".text-done-check")).toBeVisible();
  // Scrubbed to the end within 2 s of opening: nothing was on screen long enough to count.
  await expect(
    page.getByText("You reached the end. Some parts of the text are still unread."),
  ).toBeVisible();
  // The words still to sort: one row, and the whole row is the way to them.
  const row = page.locator(".text-done-rows").getByRole("link", { name: /still to sort/ });
  await expect(row).toBeVisible();
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(errors).toEqual([]);
});

test("phone: the place survives a reload, and the controls are one tap away", async ({ page }) => {
  const errors = watch(page);
  await open(page, 412, 900);
  const vp = (await page.locator(".book-vp").boundingBox())!;
  await page.mouse.click(404, vp.y + vp.height / 2);
  const where = page.locator(".book-left");
  await expect(where).not.toHaveText(/^(Page )?1 of/);
  const place = where.locator("span").filter({ hasText: /^Page \d+ of \d+$/ });
  const at = (await place.textContent())!;
  const minutes = async () => Number(/(\d+) min left$/.exec((await where.textContent())!)![1]);
  const left = await minutes();
  await page.waitForTimeout(2500); // the place is saved a little after the turns stop
  await page.reload();
  await page.locator(".book .k-reader .k-tok").first().waitFor();
  await expect(place).toHaveText(at);
  // The page stayed for 2 s, so it counts as read once it is left, here by the reload.
  await expect.poll(minutes).toBeLessThan(left);
  // A phone opens with the controls hidden (its focus mode); Reading controls brings them.
  await expect(page.locator("html")).toHaveAttribute("data-book-bare", "");
  await page.getByRole("button", { name: "Reading controls" }).click();
  // The text was opened from Today, and the reload keeps that too.
  await expect(page.getByRole("link", { name: "Back to Today" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("computer: Gloss gives help across the flow in a sepia book", async ({ page }) => {
  const errors = watch(page);
  await open(page, 1440, 900, { theme: "sepia" });
  await expect(page.locator(".book[data-spread]")).toBeVisible();
  await page.getByRole("tab", { name: "Gloss" }).click();
  await expect
    .poll(() => page.locator(".book rt, .book [class*=gloss]").count())
    .toBeGreaterThan(10);
  await page.getByRole("tab", { name: "Read" }).click();
  expect(errors).toEqual([]);
});
