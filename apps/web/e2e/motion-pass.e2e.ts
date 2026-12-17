/**
 * The motion pass (.plan/notes/motion-pass/plan.md): what each moment does now, with stills at
 * 412 and 1440 in the report.
 */
import { expect, type Page, test } from "@playwright/test";
import { WIDTHS, freezeAt, recordViewTransitions, still } from "./motionStills.js";

/** Waits for a view transition to start, then holds it `ms` in. */
async function holdTransition(page: Page, ms: number) {
  await page.waitForFunction(
    () => document.documentElement.matches(":active-view-transition"),
    null,
    {
      polling: "raf",
    },
  );
  await freezeAt(page, ms);
}
/** The names of the view transition's running animations. */
const vtAnimations = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) =>
        (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition"),
      )
      .map((a) => (a as CSSAnimation).animationName),
  );
const types = (page: Page) => page.evaluate(() => window.__vt ?? []);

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
  // Sample from the first frame the dialog is in the page.
  const sampled = page.evaluate(
    () =>
      new Promise<{ t: string[]; o: number[] }>((done) => {
        const t: string[] = [];
        const o: number[] = [];
        const wait = () => {
          const el = document.querySelector(".k-dialog");
          if (!el) return requestAnimationFrame(wait);
          const read = () => {
            const cs = getComputedStyle(el);
            t.push(cs.transform);
            o.push(Number(cs.opacity));
            if (t.length < 5) setTimeout(read, 50);
            else done({ t, o });
          };
          read();
        };
        wait();
      }),
  );
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  const { t: transforms, o: opacity } = await sampled;
  const rest = await page.locator(".k-dialog").evaluate((el) => getComputedStyle(el).transform);
  expect(rest).toMatch(/^matrix\(1, 0, 0, 1, /);
  expect(transforms).toEqual(transforms.map(() => rest));
  expect(opacity.at(-1)).toBe(1);
  expect(opacity.some((o) => o < 1)).toBe(true);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".k-dialog")).toHaveCount(0, { timeout: 300 });
});

for (const w of WIDTHS) {
  test(`A3 B1: a push slides forward; tabs and search do not (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w < 700 ? 915 : 900 });
    await recordViewTransitions(page);
    await page.goto("/?demo");
    const story = page.locator('a[href^="/read/"]').first();
    await expect(story).toBeVisible({ timeout: 20000 });
    // A tab (phone) or a sidebar link (computer) changes the content at once.
    await page.locator(".nav-link", { hasText: "Words" }).first().click();
    await expect(page).toHaveURL(/\/words/);
    await expect(page.locator("#content h1").first()).toBeVisible();
    expect(await types(page)).toEqual([]);
    if (w === 1440) {
      // The list is computers only; a search keystroke replaces the URL.
      await page.goto("/words/all?layout=list&demo");
      const search = page.getByRole("searchbox", { name: "Search" });
      await expect(search).toBeVisible({ timeout: 20000 });
      await search.fill("huis");
      await expect(page).toHaveURL(/q=huis/);
      expect(await types(page)).toEqual([]);
    }
    await page.goto("/?demo");
    await expect(story).toBeVisible({ timeout: 20000 });
    await story.click();
    await holdTransition(page, 100);
    expect(await types(page)).toEqual([["forward"]]);
    expect(await vtAnimations(page)).toEqual(
      expect.arrayContaining(["k-vt-out", "k-vt-in-forward"]),
    );
    await still(page, info, `b1-push-${w}`);
  });
}

test("A3: no transition where the browser has no view-transition types", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = ((...a: [string]) =>
      String(a[0]).includes("active-view-transition-type") ? false : supports(...a)) as never;
  });
  await recordViewTransitions(page);
  await page.goto("/?demo");
  const story = page.locator('a[href^="/read/"]').first();
  await expect(story).toBeVisible({ timeout: 20000 });
  await story.click();
  await expect(page).toHaveURL(/\/read\//);
  expect(await types(page)).toEqual([]);
});
