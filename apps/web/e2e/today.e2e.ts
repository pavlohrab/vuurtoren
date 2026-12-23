/** Today's browser tests. */
import { expect, test } from "@playwright/test";
import { WIDTHS, recordViewTransitions, still, holdTransition, types } from "./motionStills.js";
import { SIZES } from "./phoneSupport.js";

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

for (const w of WIDTHS) {
  test(`A3: a push slides the page; the top bar and the tabs or sidebar stay put (${w})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: w, height: w < 700 ? 915 : 900 });
    await page.goto("/settings?demo");
    const link = page.locator("#content a").first();
    await expect(link).toBeVisible({ timeout: 20000 });
    await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
    const held = page.evaluate(
      () =>
        new Promise<{ moving: string[]; groups: Record<string, string> }>((done) => {
          // No transition within 5 s: nothing moved, and the checks below say so.
          const until = performance.now() + 5000;
          const look = () => {
            const all = document.getAnimations();
            const vt = all.filter((a) =>
              (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition"),
            );
            if (!vt.length && performance.now() > until) return done({ moving: [], groups: {} });
            if (!vt.length) return void requestAnimationFrame(look);
            for (const a of all) a.pause();
            const groups: Record<string, string> = {};
            for (const n of ["topbar", "nav"]) {
              const cs = getComputedStyle(
                document.documentElement,
                `::view-transition-group(${n})`,
              );
              // A group that is not there has no size.
              groups[n] = cs.width === "auto" ? "missing" : cs.animationName;
            }
            done({
              moving: vt
                .filter((a) => Number(a.effect?.getComputedTiming().activeDuration) > 0)
                .map((a) => (a.effect as KeyframeEffect).pseudoElement ?? ""),
              groups,
            });
          };
          look();
        }),
    );
    await link.click();
    const { moving, groups } = await held;
    expect(moving, "no view transition ran within 5 s of the click").not.toEqual([]);
    expect(moving).toEqual(expect.arrayContaining(["::view-transition-new(root)"]));
    expect(moving.filter((m) => !m.endsWith("(root)"))).toEqual([]);
    expect(groups["nav"]).toBe("none");
    if (await page.locator(".topbar").isVisible()) expect(groups["topbar"]).toBe("none");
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

for (const size of SIZES) {
  test.describe(`phone ${size.width}px`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    test("Read: the Continue reading card does not push the page down as it comes", async ({
      page,
    }) => {
      // Where the row under the card stands, from its first frame (a placeholder) on.
      await page.addInitScript(() => {
        const tops: number[] = [];
        (window as { rowTops?: number[] }).rowTops = tops;
        const look = () => {
          const row = document.querySelector(".today-line");
          if (!row) return;
          const top = Math.round(row.getBoundingClientRect().top + window.scrollY);
          if (tops.at(-1) !== top) tops.push(top);
        };
        new MutationObserver(look).observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
        });
      });
      await page.goto("/?demo");
      await expect(page.getByText("Continue reading")).toBeVisible();
      await expect(page.getByRole("group", { name: "Today" })).toBeVisible();
      const tops = await page.evaluate(() => (window as { rowTops?: number[] }).rowTops ?? []);
      expect(tops.length).toBeGreaterThan(0);
      expect(new Set(tops).size, `the row moved: ${tops.join(" → ")}`).toBe(1);
    });
  });
}
