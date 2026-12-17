/**
 * The motion pass (.plan/notes/motion-pass/plan.md): what each moment does now, with stills at
 * 412 and 1440 in the report.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  WIDTHS,
  finishAll,
  freezeAt,
  recordViewTransitions,
  sampleTransform,
  still,
} from "./motionStills.js";

/**
 * Does `act`, waits for the view transition it starts, then holds every animation `ms` in, in the same
 * frame (a 200 ms transition can end between two round trips on a busy machine). Returns the
 * names of the transition's animations.
 */
async function holdTransition(page: Page, ms: number, act: () => Promise<void>): Promise<string[]> {
  // A transition still running from the last step would be the one held.
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  const held = page.evaluate(
    (t) =>
      new Promise<string[]>((done) => {
        const look = () => {
          const all = document.getAnimations();
          const vt = all.some((a) =>
            (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition-new"),
          );
          if (!vt) return void requestAnimationFrame(look);
          for (const a of all) {
            a.pause();
            a.currentTime = t;
          }
          done(
            all
              .filter((a) =>
                (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition"),
              )
              .map((a) => (a as CSSAnimation).animationName),
          );
        };
        look();
      }),
    ms,
  );
  await act();
  return held;
}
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
  expect(opacity.some((o) => o < 1)).toBe(true);
  expect(opacity).toEqual([...opacity].sort((a, b) => a - b));
  await expect(page.locator(".k-dialog")).toHaveCSS("opacity", "1");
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
    const names = await holdTransition(page, 100, () => story.click());
    expect(await types(page)).toEqual([["forward"]]);
    expect(names).toEqual(expect.arrayContaining(["k-vt-out", "k-vt-in-forward"]));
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

for (const w of WIDTHS) {
  test(`B2: Back slides back (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w < 700 ? 915 : 900 });
    await recordViewTransitions(page);
    const goBack = async (back: Locator, name?: string) => {
      await expect(back).toBeVisible({ timeout: 20000 });
      const names = await holdTransition(page, 100, () => back.click());
      expect((await types(page)).at(-1)).toEqual(["back"]);
      expect(names).toEqual(expect.arrayContaining(["k-vt-in-back"]));
      if (name) await still(page, info, name);
      await finishAll(page);
    };
    if (w === 412) {
      // All settings: shown on phones, where a section is its own page.
      await page.goto("/settings?section=words&demo");
      await goBack(page.locator(".settings-back"), `b2-back-${w}`);
    }
    // The reader's Back to library: the margin's ‹ Library on a phone, the toolbar link on a
    // computer.
    await page.goto("/?demo");
    const story = page.locator('a[href^="/read/"]').first();
    await expect(story).toBeVisible({ timeout: 20000 });
    await story.click();
    await finishAll(page);
    await goBack(
      page.locator(w === 412 ? ".book-margin-back" : ".rbar-home"),
      w === 1440 ? `b2-back-${w}` : undefined,
    );
  });
}

test("B3: the tapped tab's pill grows (412); the sidebar stays as it was (1440)", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  await expect(page.locator('a[href^="/read/"]').first()).toBeVisible({ timeout: 20000 });
  const words = page.locator(".nav-link", { hasText: "Words" }).first();
  // Watch every frame for a second from before the tap: the pill's transition is 150 ms.
  const watching = page.evaluate(
    () =>
      new Promise<{ tab: string; kind: string; duration: unknown }[]>((done) => {
        const seen = new Map<Animation, { tab: string; kind: string; duration: unknown }>();
        const t0 = performance.now();
        const look = () => {
          for (const a of document.getAnimations()) {
            const effect = a.effect as KeyframeEffect | null;
            const tab = effect?.target?.closest(".nav-link");
            if (effect?.pseudoElement !== "::before" || !tab || seen.has(a)) continue;
            seen.set(a, {
              tab: tab.textContent ?? "",
              kind: a.constructor.name,
              duration: effect.getTiming().duration,
            });
          }
          if (performance.now() - t0 < 1000) requestAnimationFrame(look);
          else done([...seen.values()]);
        };
        look();
      }),
  );
  await words.click();
  const seen = await watching;
  expect(seen.filter((s) => s.kind === "CSSTransition").map((s) => s.tab)).toEqual(
    expect.arrayContaining([expect.stringContaining("Words")]),
  );
  expect(seen.some((s) => s.tab?.includes("Read"))).toBe(false);
  expect(seen.every((s) => s.duration === 150)).toBe(true);
  expect(
    await words.evaluate(
      (el) => getComputedStyle(el.querySelector(".nav-icon")!, "::before").borderRadius,
    ),
  ).toBe("999px");
  // The still: tap Practice and hold its pill 75 ms in.
  const held = page.evaluate(
    () =>
      new Promise<void>((done) => {
        const look = () => {
          const pill = document
            .getAnimations()
            .find(
              (a) =>
                (a.effect as KeyframeEffect | null)?.pseudoElement === "::before" &&
                (a.effect as KeyframeEffect).target?.closest(".nav-link"),
            );
          if (!pill) return void requestAnimationFrame(look);
          pill.pause();
          pill.currentTime = 75;
          done();
        };
        look();
      }),
  );
  await page.locator(".nav-link", { hasText: "Practice" }).first().click();
  await held;
  await still(page, info, "b3-tab-412");
  await page.setViewportSize({ width: 1440, height: 900 });
  await finishAll(page);
  await still(page, info, "b3-sidebar-1440");
});

test("B7: More grows from its tab, leaves by fading, and a quick second tap reverses it", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  await expect(page.locator('a[href^="/read/"]').first()).toBeVisible({ timeout: 20000 });
  const more = page.locator(".nav-more");
  const sheet = page.locator(".nav-more-sheet");
  // Taps at the More tab's place, as a finger does: while the sheet is open, the tap lands on
  // its scrim, which closes it.
  const box = (await more.boundingBox())!;
  const tap = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await tap();
  await freezeAt(page, 75);
  await still(page, info, "b7-open-412");
  await finishAll(page);
  await expect(sheet).toHaveCSS("opacity", "1");
  await tap(); // closes
  await expect(sheet).toBeHidden();
  // Two taps 60 ms apart: it opens, turns round and ends closed.
  await tap();
  await page.waitForTimeout(60);
  await tap();
  await page.waitForTimeout(400);
  await expect(sheet).toBeHidden();
  await expect(sheet).toHaveCSS("opacity", "0");
  // Reduced motion: it fades in and never moves.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const moved = sampleTransform(page, ".nav-more-sheet", 75, 150);
  await tap();
  expect(new Set(await moved)).toEqual(new Set(["none"]));
  expect(await sheet.evaluate((el) => getComputedStyle(el).transitionDuration)).toMatch(/0\.2s/);
  await expect(sheet).toHaveCSS("opacity", "1");
  await tap();
  await expect(sheet).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(sheet).toHaveCSS("display", "none");
});

test("B8: the palette opens and closes at once", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await expect(page.locator('a[href^="/read/"]').first()).toBeVisible({ timeout: 20000 });
  await page.keyboard.press("Control+k");
  const palette = page.locator(".k-command");
  await expect(palette).toBeVisible();
  const moving = await page.evaluate(
    () =>
      document
        .getAnimations()
        .map((a) => (a.effect as KeyframeEffect | null)?.target)
        .filter((t) => t?.closest(".k-command, .k-overlay")).length,
  );
  expect(moving).toBe(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(page.locator(".k-overlay")).toHaveCount(0, { timeout: 100 });
  await expect(palette).toHaveCount(0, { timeout: 100 });
});
