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
  // "Not chosen yet": the number is the way to the text's words, so it looks like a link.
  const num = page.locator(".text-done-learn a");
  await expect(num).toBeVisible();
  expect(await num.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("underline");
  // The end card fades in and moves up 4 px. Measured during the move, the 44 px box can come out
  // a fraction of a pixel short.
  await page
    .locator(".text-done")
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  // The number stands as the numbers above it; what takes the press is 44 px around its middle.
  const target = await num.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    const at = (dx: number, dy: number) =>
      document.elementFromPoint(x + dx, y + dy)?.closest("a") === el;
    return { left: at(-21.5, 0), right: at(21.5, 0), top: at(0, -21.5), bottom: at(0, 21.5) };
  });
  expect(target).toEqual({ left: true, right: true, top: true, bottom: true });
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
  await expect(page.getByRole("link", { name: "Back to library" })).toBeVisible();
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
