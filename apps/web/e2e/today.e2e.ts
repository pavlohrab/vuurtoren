/** Today's browser tests. */
import { start } from "./dayWalk.js";
import { type Page, expect, test } from "@playwright/test";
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
      // A search keystroke replaces the URL.
      await page.goto("/words?demo");
      const search = page.getByRole("searchbox", { name: "Search all words or meanings" });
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

    for (const demo of ["/?demo&day=anki", "/?demo&day=normal"]) {
      test(`Today at ${demo}: the cards do not push the page down as they come`, async ({
        page,
      }) => {
        // Where the Continue card starts and where it ends (what comes under it starts there),
        // from the first frame (a placeholder) on.
        await page.addInitScript(() => {
          const places: string[] = [];
          (window as { places?: string[] }).places = places;
          const look = () => {
            const card = document.querySelector(".td-reading > .cr");
            if (!card) return;
            const { top, bottom } = card.getBoundingClientRect();
            const at = [top, bottom].map((y) => Math.round(y + window.scrollY)).join(" to ");
            if (places.at(-1) !== at) places.push(at);
          };
          new MutationObserver(look).observe(document, {
            subtree: true,
            childList: true,
            attributes: true,
          });
        });
        const open = async () => {
          await page.goto(demo);
          const reading = page.getByRole("region", { name: /^(Continue reading|Next to read)$/ });
          await expect(
            reading.getByRole("link", { name: /^(Continue|Start reading)/ }),
          ).toBeVisible();
          if (demo.includes("day=normal")) await expect(start(page)).toBeVisible();
          else await expect(page.locator(".td-plate")).toHaveCount(0);
        };
        // What the last answer was is known from the first visit on.
        await open();
        await open();
        const places = await page.evaluate(() => (window as { places?: string[] }).places ?? []);
        expect(places.length).toBeGreaterThan(0);
        expect(new Set(places).size, `the card moved: ${places.join(", ")}`).toBe(1);
      });
    }
  });
}

/** The page's text at this share of its own size, with the lines and the buttons growing with it. */
const textAt = (page: Page, percent: number) =>
  page.evaluate((p) => {
    const all = [...document.querySelectorAll<HTMLElement>(".td-page, .td-page *")];
    for (const el of all) el.style.removeProperty("font-size");
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) =>
      el.style.setProperty("font-size", `${(sizes[i]! * p) / 100}px`, "important"),
    );
  }, percent);

/** The page's sizes: phones, a tablet, a small, a short and a full computer window. */
const PAGE_SIZES = [
  [320, 640],
  [360, 800],
  [412, 915],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1440, 540],
] as const;

for (const [width, height] of PAGE_SIZES) {
  test(`Today at ${width} x ${height}, and with larger text`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?demo&day=normal");
    const go = start(page);
    await expect(go).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "72 to practice today" })).toBeVisible();
    // The week beside the title is a link that a finger can hit.
    const week = page.getByRole("link", { name: "Days in a row: 12. Open Progress" });
    const hit = (await week.boundingBox())!;
    expect(Math.min(hit.width, hit.height)).toBeGreaterThanOrEqual(44);
    // The order of the page's parts is the same at every size.
    expect(
      await page
        .locator("#content")
        .evaluate((el) =>
          [...el.querySelectorAll("h1, .td-plate, .td-reading")].map(
            (e) => e.className.match(/td-\w+/)?.[0] ?? e.textContent,
          ),
        ),
    ).toEqual(["Today", "td-plate", "td-reading"]);
    for (const percent of [100, 130, 200]) {
      await textAt(page, percent);
      const out = await page.locator("#content").evaluate((el) => {
        const right = el.getBoundingClientRect().left + el.clientWidth + 1;
        // The land runs off the map's edge, which cuts it. The map itself is looked at.
        return [...el.querySelectorAll(".td-page *:not(.cm-map *)")]
          .filter((e) => e.getBoundingClientRect().right > right)
          .map((e) => e.className);
      });
      expect(out, `past the edge at ${percent}%`).toEqual([]);
      // The card's title is one word, and it stays whole.
      const pieces = await page.locator(".td-title").evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return text.getClientRects().length;
      });
      expect(pieces, `lines of the title at ${percent}%`).toBe(1);
    }
  });
}

test("Today: two columns from 1000 px of page, in the thirds of the goals", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo&day=normal");
  await expect(start(page)).toBeVisible();
  const optional = page.getByRole("region", { name: "Optional" });
  const reading = page.locator(".td-reading");
  const third = page.locator(".td-goals .k-goal-name").last();
  await expect(third).toBeVisible();
  await expect(optional).toBeVisible();
  const at = async (part: typeof optional) => (await part.boundingBox())!;
  expect(Math.abs((await at(optional)).x - (await at(third)).x)).toBeLessThanOrEqual(1);
  expect((await at(optional)).y).toBe((await at(reading)).y);
  await page.setViewportSize({ width: 1024, height: 768 });
  expect((await at(optional)).x).toBe((await at(reading)).x);
  expect((await at(optional)).y).toBeGreaterThan((await at(reading)).y);
});

test.describe("Today on a tablet on its side", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

  test("keeps a computer's sizes when the keyboard opens", async ({ page }) => {
    await page.goto("/?demo&day=normal");
    const title = page.locator("#content h1").first();
    const edge = page.locator(".k-psheet");
    await expect(start(page)).toBeVisible({ timeout: 20_000 });
    const sizes = async () => [
      await title.evaluate((el) => getComputedStyle(el).fontSize),
      await page.locator(".td-title").evaluate((el) => getComputedStyle(el).fontSize),
      await edge.evaluate((el) => getComputedStyle(el).paddingLeft),
      await page.locator(".k-plate").evaluate((el) => getComputedStyle(el).paddingLeft),
    ];
    expect(await sizes()).toEqual(["44px", "32px", "38.72px", "0px"]);
    await page.getByRole("button", { name: "Command menu (Ctrl K)" }).tap();
    await expect(page.getByRole("combobox")).toBeFocused();
    await page.setViewportSize({ width: 1024, height: 420 });
    await expect(page.locator("html")).toHaveAttribute("data-screen-keyboard", "");
    expect(await sizes()).toEqual(["44px", "32px", "38.72px", "0px"]);
  });
});

test("the cover in Continue reading has its title small, in the dark band", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo&day=normal");
  const cover = page.locator(".cr-cover > .k-cover");
  const title = cover.locator(".k-cover-title");
  await expect(title).toBeVisible({ timeout: 20_000 });
  await expect(title).toHaveCSS("font-size", "13px");
  await expect(title).toHaveCSS("color", "rgb(251, 246, 238)");
  await expect(cover).toHaveCSS("background-color", "rgb(36, 32, 29)");
  const c = (await cover.boundingBox())!;
  const t = (await title.boundingBox())!;
  expect(c.y + c.height - (t.y + t.height)).toBeLessThanOrEqual(1);
  // Three lines of 13/1.2 with 9 px under them at most.
  expect(t.height).toBeLessThanOrEqual(56);
  // This one has two lines, as in the mock, so it stays off the drawing.
  await expect(title).toHaveText("De verloren fiets");
  expect(t.height).toBeLessThanOrEqual(41);
  // The story's cover has no sign in the corner either.
  await expect(page.locator(".dp-cover .k-cover-title").first()).toBeVisible();
  await expect(page.locator(".dp-cover .k-cover-kind:visible")).toHaveCount(0);
});
