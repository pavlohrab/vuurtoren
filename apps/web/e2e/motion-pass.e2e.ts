/**
 * The motion pass (.plan/notes/motion-pass/plan.md): what each moment does now, with stills at
 * 412 and 1440 in the report.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { flowX, openDemoStory, swipe } from "./reader.js";
import {
  WIDTHS,
  finishAll,
  freezeAt,
  holdNext,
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

test("D1: the word sheet rises on the sheet spring; fills use the old curve", async ({
  page,
}, info) => {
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
  // The sheet spring's own time and curve: what `var(--spring-sheet-d) var(--spring-sheet)`
  // gives a probe in this browser (the linear() curve where it has one).
  const [rise, spring] = await panel.evaluate((el) => {
    const probe = document.createElement("div");
    probe.style.transition = "transform var(--spring-sheet-d) var(--spring-sheet)";
    document.body.append(probe);
    const want = getComputedStyle(probe);
    const got = getComputedStyle(el);
    const out = [
      [got.transitionProperty, got.transitionDuration, got.transitionTimingFunction],
      ["transform", want.transitionDuration, want.transitionTimingFunction],
    ];
    probe.remove();
    return out;
  });
  expect(rise).toEqual(spring);
  expect(spring![1]).toBe("0.34s");
  expect(spring![2]).toMatch(/^linear\(0 0%, 0\.0114 /);
  await freezeAt(page, 100);
  await still(page, info, "d1-sheet-412");
});

test("D2: a dialog fades without moving under reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?demo");
  await page
    .getByRole("button", { name: /^Menu of / })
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

/** translateY of a computed transform ("none" is 0). */
const ty = (t: string) => {
  if (t === "none") return 0;
  const n = t
    .slice(t.indexOf("(") + 1, -1)
    .split(",")
    .map(Number);
  return t.startsWith("matrix3d") ? n[13]! : n[5]!;
};

test.describe("C3: the sheet closes from where it is, and a second input takes over", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("open and close, at their speeds", async ({ page }, info) => {
    await openDemoStory(page);
    const shell = page.locator(".shell");
    const panel = page.locator(".inspector-panel");
    const words = page.locator(".book > .book-inner .k-tok");
    await holdNext(page, ".book-vp, .scroll-lift, .inspector-panel", 150, () => words.nth(3).tap());
    await still(page, info, "sheet-open-412");
    // The text's lift keeps --dur: at --dur-slow (C5) scroll-flow's phone tests time out.
    expect(
      await page.locator(".book-vp").evaluate((el) => getComputedStyle(el).transitionDuration),
    ).toBe("0.2s");
    await finishAll(page);
    await expect(shell).toHaveAttribute("data-inspector", "open");
    const close = page.getByRole("button", { name: "Close the word panel (Esc)" });
    await holdNext(page, ".inspector-panel", 150, () => close.tap());
    await still(page, info, "c3-close-412");
    expect(await panel.evaluate((el) => getComputedStyle(el).transitionDuration)).toMatch(/^0\.2s/);
    await finishAll(page);
    await expect(shell).toHaveAttribute("data-inspector", "closed");
  });

  test("(a) a word tapped mid-way through the close opens the sheet from where it is", async ({
    page,
  }) => {
    await openDemoStory(page);
    const shell = page.locator(".shell");
    const panel = page.locator(".inspector-panel");
    const words = page.locator(".book > .book-inner .k-tok");
    await words.nth(3).tap();
    await expect(panel).toHaveAttribute("data-sheet", "peek");
    await page.waitForTimeout(500);
    const height = await panel.evaluate((el) => el.getBoundingClientRect().height);
    // Every frame's place and time, from before the close to after the reopen.
    const frames = page.evaluate(
      () =>
        new Promise<[number, number][]>((done) => {
          const sheet = document.querySelector(".inspector-panel")!;
          const out: [number, number][] = [];
          const t0 = performance.now();
          const look = (now: number) => {
            const t = getComputedStyle(sheet).transform;
            out.push([now, t === "none" ? 0 : new DOMMatrix(t).m42]);
            if (now - t0 < 900) requestAnimationFrame(look);
            else done(out);
          };
          requestAnimationFrame(look);
        }),
    );
    // Close, and once the sheet is on its way down (about 80 ms in), another word: clicks from
    // the page itself, since a tap from the test takes longer than the close.
    await page.evaluate(() => {
      const sheet = document.querySelector(".inspector-panel")!;
      const y = () => new DOMMatrix(getComputedStyle(sheet).transform).m42;
      const y0 = y();
      document.querySelector<HTMLElement>('[aria-label="Close the word panel (Esc)"]')!.click();
      const t0 = performance.now();
      const wait = () => {
        if (y() > y0 + 30 || performance.now() - t0 > 1000)
          document.querySelectorAll<HTMLElement>(".book > .book-inner .k-tok")[6]!.click();
        else requestAnimationFrame(wait);
      };
      requestAnimationFrame(wait);
    });
    const f = await frames;
    // No frame moves faster than the sheet's own curves ever do (under 7 px/ms; a restart from
    // the peek or from the bottom would be a whole move in one frame).
    for (let k = 1; k < f.length; k++) {
      const [t, y] = f[k]!;
      const [t0, y0] = f[k - 1]!;
      expect(Math.abs(y - y0), `frame ${k}`).toBeLessThanOrEqual(7 * (t - t0) + 2);
    }
    // It turned round on the way down, before the bottom.
    const ys = f.map(([, y]) => y);
    const low = Math.max(...ys);
    expect(low).toBeGreaterThan(ys[0]! + 10);
    expect(low).toBeLessThan(height - 10);
    await expect(shell).toHaveAttribute("data-inspector", "open");
    await expect(panel).toHaveAttribute("data-sheet", "peek");
  });

  test("(b) a drag down let go past 56 px goes on down and closes", async ({ page }) => {
    await openDemoStory(page);
    const panel = page.locator(".inspector-panel");
    await page.locator(".book > .book-inner .k-tok").nth(3).tap();
    await expect(panel).toHaveAttribute("data-sheet", "peek");
    await page.waitForTimeout(500);
    // A touch drag of 120 px down on the grip, then every frame's place for 350 ms.
    const ys = await panel.locator(".sheet-grip").evaluate(
      (el) =>
        new Promise<number[]>((done) => {
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y0 = r.top + r.height / 2;
          const at = (type: string, y: number) =>
            new PointerEvent(type, {
              pointerType: "touch",
              isPrimary: true,
              pointerId: 9,
              button: 0,
              buttons: type === "pointerup" ? 0 : 1,
              clientX: x,
              clientY: y,
              bubbles: true,
            } as PointerEventInit);
          el.dispatchEvent(at("pointerdown", y0));
          for (let i = 1; i <= 6; i++) el.dispatchEvent(at("pointermove", y0 + i * 20));
          el.dispatchEvent(at("pointerup", y0 + 120));
          const sheet = el.closest(".inspector-panel")!;
          const out: number[] = [];
          const t0 = performance.now();
          const look = () => {
            const t = getComputedStyle(sheet).transform;
            out.push(t === "none" ? 0 : new DOMMatrix(t).m42);
            if (performance.now() - t0 < 350) requestAnimationFrame(look);
            else done(out);
          };
          look();
        }),
    );
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThanOrEqual(ys[i - 1]! - 0.5);
    await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "closed");
    await expect(panel).toBeHidden();
  });

  test("(c) a page turned while the text still lifts turns, and the lift comes to rest", async ({
    page,
  }) => {
    await openDemoStory(page);
    const before = await flowX(page);
    await page.locator(".book > .book-inner .k-tok").nth(3).tap();
    await page.waitForTimeout(60);
    // A swipe left over the text above the sheet, as a finger turns the page.
    await swipe(page, [388, 260], [80, 260]);
    await expect.poll(() => flowX(page)).not.toBe(before);
    await page.waitForTimeout(600);
    const lift = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!;
      return {
        running: vp.getAnimations().length,
        transform: getComputedStyle(vp).transform,
        lift: getComputedStyle(vp).getPropertyValue("--book-lift"),
      };
    });
    expect(lift.running).toBe(0);
    expect(ty(lift.transform)).toBeCloseTo(-(parseFloat(lift.lift) || 0), 0);
  });
});

test("C7: inspector tabs slide in (1440)", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht?demo");
  await page.locator(".k-tok").first().click();
  await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
  const tab = page.getByRole("tab", { name: "Sentence" });
  await expect(tab).toBeVisible();
  await finishAll(page);
  await holdNext(page, ".k-inspector", 100, () => tab.click());
  await still(page, info, "c7-tabs-1440");
});

/** Deletes the first text whose menu is on the page, and confirms. */
async function deleteAText(page: Page) {
  await page
    .getByRole("button", { name: /^Menu of / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await page.locator(".k-dialog").getByRole("button", { name: "Delete" }).click();
}

for (const w of WIDTHS) {
  test(`D4 D5: toasts come from the bottom edge and leave the same way (${w})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: w, height: w < 700 ? 915 : 900 });
    await page.goto("/?demo");
    await expect(page.getByRole("button", { name: /^Menu of / }).first()).toBeVisible({
      timeout: 20000,
    });
    await deleteAText(page);
    const toasts = page.locator(".k-toast");
    await expect(toasts.first()).toContainText("Text deleted");
    await expect(toasts.first()).toHaveCSS("transform", "none");
    // While the second arrives, every animation on the first: it moves up by `translate`, and
    // its own entry never plays again.
    const watched = page.evaluate(
      () =>
        new Promise<string[]>((done) => {
          const first = document.querySelector(".k-toast")!;
          const seen = new Map<Animation, string>();
          const t0 = performance.now();
          const look = () => {
            for (const a of first.getAnimations()) {
              if (seen.has(a)) continue;
              const frames = (a.effect as KeyframeEffect).getKeyframes();
              seen.set(
                a,
                `${a.constructor.name}:${frames.some((f) => "translate" in f) ? "translate" : "other"}`,
              );
            }
            if (performance.now() - t0 < 2500 && document.querySelectorAll(".k-toast").length < 2)
              requestAnimationFrame(look);
            else setTimeout(() => done([...seen.values()]), 50);
          };
          look();
        }),
    );
    await deleteAText(page);
    const seen = await watched;
    await freezeAt(page, 150);
    expect(seen).toContain("Animation:translate");
    expect(seen.filter((x) => x.startsWith("CSSAnimation"))).toEqual([]);
    await still(page, info, `d4-stack-${w}`);
  });
}

test("D4: under reduced motion a toast fades in where it rests", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?demo");
  await expect(page.getByRole("button", { name: /^Menu of / }).first()).toBeVisible({
    timeout: 20000,
  });
  const sampled = page.evaluate(
    () =>
      new Promise<{ t: string[]; o: number[] }>((done) => {
        const t: string[] = [];
        const o: number[] = [];
        const wait = () => {
          const el = document.querySelector(".k-toast");
          if (!el) return void requestAnimationFrame(wait);
          const read = () => {
            const cs = getComputedStyle(el);
            t.push(cs.transform);
            o.push(Number(cs.opacity));
            if (t.length < 3) setTimeout(read, 100);
            else done({ t, o });
          };
          read();
        };
        wait();
      }),
  );
  await deleteAText(page);
  const { t, o } = await sampled;
  expect(new Set(t)).toEqual(new Set(["none"]));
  expect(o).toEqual([...o].sort((a, b) => a - b));
  await expect(page.locator(".k-toast")).toHaveCSS("opacity", "1");
});

/** Starts the demo lesson; its first exercise is "de gracht", and "1 canal" is right. */
async function demoLesson(page: Page): Promise<Locator> {
  await page.goto("/?demo");
  await page.goto("/practice?demo");
  await page.getByRole("button", { name: /^Start/ }).click();
  return page.getByRole("button", { name: "1 canal" });
}

test("E3: a pressed choice sits 1px down (412)", async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const choice = await demoLesson(page);
  await finishAll(page);
  const box = (await choice.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(choice).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 1)");
  await still(page, info, "e3-press-412");
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expect(choice).toHaveCSS("transform", "none");
});

test("E4: a choice shades under a mouse (1440)", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const choice = await demoLesson(page);
  await finishAll(page);
  const before = await choice.evaluate((el) => getComputedStyle(el).backgroundColor);
  await choice.hover();
  await expect
    .poll(() => choice.evaluate((el) => getComputedStyle(el).backgroundColor))
    .not.toBe(before);
  await still(page, info, "e4-hover-1440");
});

/** Running animations on elements that match `selector` (not their children: a cover's meter fills on its own). */
const animationsOn = (page: Page, selector: string) =>
  page.evaluate(
    (sel) =>
      document
        .getAnimations()
        .filter((a) => !!(a.effect as KeyframeEffect | null)?.target?.matches(sel)).length,
    selector,
  );

for (const w of WIDTHS) {
  test(`E9: covers cascade on the first visit only (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    await page.goto("/?demo");
    const covers = page.locator(".lib-row[data-first] > .lib-item");
    await expect(covers.first()).toBeAttached({ timeout: 20000 });
    expect(await animationsOn(page, ".lib-row > *")).toBeGreaterThan(0);
    await freezeAt(page, 60);
    await covers.first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await still(page, info, `e9-first-${w}`);
    await finishAll(page);
    await page.locator(".nav-link", { hasText: "Words" }).first().click();
    await expect(page).toHaveURL(/\/words/);
    await page.locator(".nav-link", { hasText: "Read" }).first().click();
    await expect(page.locator(".lib-row > .lib-item").first()).toBeVisible();
    await expect(page.locator(".lib-row[data-first]")).toHaveCount(0);
    expect(await animationsOn(page, ".lib-row > *")).toBe(0);
  });
}

test("E10: Words rows show at once while searching (1440)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/words/all?group=none&state=all&demo");
  await expect(page.locator(".words-row").first()).toBeVisible({ timeout: 20000 });
  await finishAll(page);
  await page.getByRole("searchbox").fill("huis");
  await expect(page.locator(".words-table tbody")).not.toHaveAttribute("data-first");
  await expect(page.locator(".words-row").first()).toBeVisible();
  expect(await animationsOn(page, ".words-row")).toBe(0);
});

/**
 * Opens Delete for the first text on the De Opmaat shelf. Returns the cover that leaves and the
 * one after it, found by their keys (the open dialog hides the shelf's region from roles).
 */
async function deleteFirstText(page: Page): Promise<{ gone: Locator; next: Locator }> {
  const shelf = page.getByRole("region", { name: "De Opmaat" });
  await expect(shelf).toBeVisible({ timeout: 20000 });
  await page.waitForLoadState("networkidle");
  await finishAll(page);
  const items = shelf.locator(".lib-row > .lib-item");
  const goneId = await items.nth(0).getAttribute("data-leave-key");
  const nextId = await items.nth(1).getAttribute("data-leave-key");
  const row = page
    .locator(`.lib-shelf[data-shelf-id] .lib-row:has([data-leave-key="${goneId}"])`)
    .filter({ has: page.locator(`[data-leave-key="${nextId}"]`) });
  const gone = row.locator(`[data-leave-key="${goneId}"]`);
  const next = row.locator(`[data-leave-key="${nextId}"]`);
  await gone.scrollIntoViewIfNeeded();
  await gone.getByRole("button", { name: /^Menu of / }).click();
  await page.getByRole("menuitem", { name: /Delete/ }).click();
  return { gone, next };
}
/** A computed transform that moves the element (the cascade's end, an identity matrix, does not). */
const moved = (t: string) => t !== "none" && t !== "matrix(1, 0, 0, 1, 0, 0)";
const confirmDelete = (page: Page) =>
  page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
/** Animations on `el` that fade it (held or running). */
const fadingOn = (el: Locator) =>
  el.evaluate(
    (node) =>
      node
        .getAnimations()
        .filter((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => "opacity" in k))
        .length,
  );

for (const w of WIDTHS) {
  test(`E15: a deleted text fades and the rest close up (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    await page.goto("/?demo");
    const { gone, next } = await deleteFirstText(page);
    const id = await gone.getAttribute("data-leave-key");
    await holdNext(page, ".lib-row", 100, () => confirmDelete(page));
    expect(await gone.evaluate((el) => el.getAnimations().length)).toBeGreaterThan(0);
    await still(page, info, `e15-leave-${w}`);
    // One evaluate plays the held animations and watches from that frame on, so a busy machine
    // cannot start the watch late. The next cover: does it close up (a transform animation, or a
    // moved transform when a frame lands on it) and come to rest? The deleted one: once faded,
    // does it ever show again before the list drops it (a flash)?
    const [n, g] = [(await next.elementHandle())!, (await gone.elementHandle())!];
    const { closedUp, rest, flash } = await page.evaluate(
      ([nextEl, goneEl]) =>
        new Promise<{ closedUp: boolean; rest: string; flash: boolean }>((done) => {
          let closedUp = false;
          let faded = false;
          let flash = false;
          const still = (t: string) => t === "none" || t === "matrix(1, 0, 0, 1, 0, 0)";
          for (const a of document.getAnimations()) a.play();
          const t0 = performance.now();
          const read = () => {
            const t = getComputedStyle(nextEl).transform;
            if (
              !still(t) ||
              nextEl
                .getAnimations()
                .some((a) =>
                  (a.effect as KeyframeEffect).getKeyframes().some((k) => "transform" in k),
                )
            )
              closedUp = true;
            if (goneEl.isConnected) {
              const cs = getComputedStyle(goneEl);
              const shown = cs.display !== "none" && Number(cs.opacity) > 0.5;
              if (faded && shown) flash = true;
              if (!shown) faded = true;
            }
            if (
              performance.now() - t0 > 1500 &&
              !nextEl.getAnimations().some((a) => a.playState === "running")
            )
              done({ closedUp, rest: t, flash });
            else requestAnimationFrame(read);
          };
          read();
        }),
      [n, g] as const,
    );
    expect(flash).toBe(false);
    expect(closedUp).toBe(true);
    expect(moved(rest)).toBe(false);
    await expect(page.locator(`[data-leave-key="${id}"]`)).toHaveCount(0);
  });
}

test("E15: under reduced motion the rest do not move (412)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  const { gone, next } = await deleteFirstText(page);
  const id = await gone.getAttribute("data-leave-key");
  const transforms = next.evaluate(
    (el) =>
      new Promise<string[]>((done) => {
        const out: string[] = [];
        const t0 = performance.now();
        const read = () => {
          out.push(getComputedStyle(el).transform);
          if (performance.now() - t0 > 600) done(out);
          else requestAnimationFrame(read);
        };
        read();
      }),
  );
  await confirmDelete(page);
  expect((await transforms).filter(moved)).toEqual([]);
  await expect(page.locator(`[data-leave-key="${id}"]`)).toHaveCount(0);
});

test("E15: a word marked known leaves Learning; a filter swaps at once (1440)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/words/all?group=none&state=learning&demo");
  const rows = page.locator(".words-row");
  await expect(rows.nth(1)).toBeVisible({ timeout: 20000 });
  await finishAll(page);
  const row = rows.first();
  const key = await row.getAttribute("data-leave-key");
  await row.click();
  const leaving = page.locator(`.words-row[data-leave-key="${key}"]`);
  await holdNext(page, ".words-table", 60, () =>
    page.getByRole("button", { name: "I know it" }).click(),
  );
  expect(await fadingOn(leaving)).toBeGreaterThan(0);
  await page.evaluate(() => {
    for (const a of document.getAnimations()) a.play();
  });
  await expect(leaving).toHaveCount(0);
  // A filter: the list changes, nothing animates.
  await finishAll(page);
  await page.goto("/words/all?group=none&state=learning&demo");
  await expect(rows.first()).toBeVisible();
  await page.getByRole("button", { name: /Remove filter Showing: Learning/ }).click();
  await expect(page).not.toHaveURL(/state=learning/);
  await expect(rows.first()).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === "running" &&
              !!(a.effect as KeyframeEffect).target?.closest(".words-table"),
          ).length,
    ),
  ).toBe(0);
});

/**
 * Does `act`, then holds the roll of the NumberFlow inside `selector` (its animations live in
 * its shadow root) and every other running animation `ms` in.
 */
async function holdRoll(page: Page, selector: string, ms: number, act: () => Promise<void>) {
  const held = page.evaluate(
    ([sel, t]) =>
      new Promise<void>((done, fail) => {
        const t0 = performance.now();
        const look = () => {
          const host = document.querySelector(`${sel} number-flow-react`);
          const rolls = host?.shadowRoot?.getAnimations() ?? [];
          if (!rolls.length) {
            // A throw here would land in the frame callback, not the promise: the test hung.
            if (performance.now() - t0 > 5000) return fail(new Error("no roll"));
            return void requestAnimationFrame(look);
          }
          for (const a of [...document.getAnimations(), ...rolls]) {
            if (!Number.isFinite(a.effect?.getComputedTiming().endTime)) continue;
            a.pause();
            a.currentTime = t;
          }
          done();
        };
        look();
      }),
    [selector, ms] as const,
  );
  await act();
  await held;
}

test("G11: the lesson count rolls to the next number (412)", async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: true })),
  );
  const choice = await demoLesson(page);
  await expect(page.getByText(/^1 of \d+$/)).toHaveCount(1);
  await choice.click();
  await finishAll(page);
  await holdRoll(page, ".practice-count", 150, () => page.locator(".ex-continue").click());
  await still(page, info, "g11-count-412");
  await finishAll(page);
  await expect(page.getByText(/^2 of \d+$/)).toHaveCount(1);
});

test("H12: the words-left count rolls when a word goes (412)", async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  await page.goto("/words/all?layout=cards&level=1&demo");
  const line = page.getByText(/^\d+ words? left in /);
  await expect(line).toHaveCount(1, { timeout: 20000 });
  const before = Number((await line.textContent())!.split(" ")[0]!.replace(/,/g, ""));
  await finishAll(page);
  await page.waitForTimeout(PAST_ARMING);
  await holdRoll(page, ".word-stack-count", 150, () =>
    page.getByRole("button", { name: "I know it" }).click(),
  );
  await still(page, info, "h12-left-412");
  await finishAll(page);
  await expect(
    page.getByText(new RegExp(`^${(before - 1).toLocaleString("en")} words? left in `)),
  ).toHaveCount(1);
});

test("I11: Progress numbers do not roll when the page opens (1440)", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/progress?demo");
  const stat = page.locator(".stat-value .k-count").first();
  await expect(stat).toBeVisible({ timeout: 20000 });
  await page.waitForLoadState("networkidle");
  const rolling = await page.evaluate(
    () =>
      [...document.querySelectorAll(".stat-value number-flow-react")].flatMap(
        (el) => el.shadowRoot?.getAnimations() ?? [],
      ).length,
  );
  expect(rolling).toBe(0);
  await still(page, info, "i11-stats-1440");
});

for (const w of WIDTHS) {
  test(`I3: the onboarding bar grows by scale (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    await page.goto("/welcome");
    await expect(page.getByText("Step 1 of 2")).toBeVisible({ timeout: 20000 });
    const bar = page.locator(".ob-progress b");
    await expect(bar).toHaveCSS("transform", "matrix(0.5, 0, 0, 1, 0, 0)");
    await finishAll(page);
    await holdNext(page, ".ob-progress", 150, () =>
      page.getByRole("button", { name: "No" }).click(),
    );
    const mid = await bar.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    await still(page, info, `i3-bar-${w}`);
    await finishAll(page);
    await expect(bar).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  });
}

/** Practice's Movement setting, before the page loads. */
const movement = (page: Page, on: boolean) =>
  page.addInitScript(
    (m) => localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: m })),
    on,
  );

/** Every animation that starts under `selectors` while `act` runs and `ms` after it (colors left out). */
async function animationsDuring(
  page: Page,
  selectors: string,
  ms: number,
  act: () => Promise<void>,
): Promise<string[]> {
  await page.evaluate(
    ([sel, total]) => {
      const w = window as unknown as { __during?: Promise<string[]> };
      const seen = new WeakSet(document.getAnimations());
      w.__during = new Promise((done) => {
        const out = new Set<string>();
        const t0 = performance.now();
        const look = () => {
          for (const a of document.getAnimations()) {
            const target = (a.effect as KeyframeEffect | null)?.target;
            if (seen.has(a) || !target?.closest(sel)) continue;
            // A color that changes is not movement.
            const prop = (a as CSSTransition).transitionProperty;
            if (prop && /color$/.test(prop)) continue;
            out.add(
              `${target.className}: ${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? "waapi"}`,
            );
          }
          if (performance.now() - t0 < total) requestAnimationFrame(look);
          else done([...out]);
        };
        look();
      });
    },
    [selectors, ms] as const,
  );
  await act();
  return page.evaluate(() => (window as unknown as { __during: Promise<string[]> }).__during);
}

for (const w of WIDTHS) {
  test(`G5 G9: the band rises and the bar scales (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    await movement(page, true);
    const choice = await demoLesson(page);
    await finishAll(page);
    const bar = page.locator(".practice-top .ex-progress-bar");
    await expect(page.locator(".practice-top")).toHaveAttribute("data-motion", "on");
    await expect(bar).toHaveCSS("transition-property", "transform");
    await expect(bar).toHaveCSS("transition-duration", "0.3s");
    const width = await bar.evaluate((el) => getComputedStyle(el).width);
    await holdNext(page, ".practice-card .ex-strip", 150, () => choice.click());
    const mid = await bar.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    // The bar moves by scale: its box keeps its width.
    expect(await bar.evaluate((el) => getComputedStyle(el).width)).toBe(width);
    await still(page, info, `g9-step-${w}`);
    await finishAll(page);
  });
}

test("G9: with Movement off nothing in the lesson moves on an answer (412)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await movement(page, false);
  await demoLesson(page);
  await expect(page.locator(".practice-top")).toHaveAttribute("data-motion", "off");
  await expect(page.getByRole("button", { name: "1 canal" })).toBeVisible();
  await finishAll(page);
  // Key 1 answers without a press, so only what the answer starts is counted.
  const moved = await animationsDuring(page, ".practice-card, .practice-top", 600, () =>
    page.keyboard.press("1"),
  );
  await expect(page.locator(".ex-strip--right")).toBeVisible();
  expect(moved).toEqual([]);
});

/** A demo lesson of one sentence to build: "De fiets is rood." from rood, is, De, fiets. */
async function demoScramble(page: Page): Promise<{ pool: Locator; built: Locator }> {
  await page.goto("/?demo");
  await page.goto("/practice?words=fiets&start=1&demo");
  const pool = page.getByRole("group", { name: "Words" });
  await expect(pool).toBeVisible({ timeout: 20000 });
  await finishAll(page);
  return { pool, built: page.getByLabel("Your sentence") };
}

const centre = (l: Locator) =>
  l.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });

for (const w of WIDTHS) {
  test(`G3 G4: tiles fly from their place (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    await movement(page, true);
    const { pool, built } = await demoScramble(page);
    const home = await centre(pool.getByRole("button", { name: "De" }));
    await holdNext(page, ".ex-built", 0, () => pool.getByRole("button", { name: "De" }).click());
    // At its start the placed tile is where it was in the pool.
    const start = await centre(built.getByRole("button", { name: "De" }));
    expect(Math.abs(start.x - home.x)).toBeLessThan(2);
    expect(Math.abs(start.y - home.y)).toBeLessThan(2);
    // It flies over the pool, not under its empty place.
    const top = await page.evaluate(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".ex-built"),
      home,
    );
    expect(top).toBe(true);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) a.currentTime = 100;
    });
    await still(page, info, `g3-tile-${w}`);
    // Tapped again mid-flight, it turns round from where it is (no jump).
    const mid = await centre(built.getByRole("button", { name: "De" }));
    await holdNext(page, ".ex-pieces", 0, () => built.getByRole("button", { name: "De" }).click());
    const back = await centre(pool.getByRole("button", { name: "De" }));
    expect(Math.abs(back.x - mid.x)).toBeLessThan(2);
    expect(Math.abs(back.y - mid.y)).toBeLessThan(2);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) a.currentTime = 100;
    });
    await still(page, info, `g4-back-${w}`);
    await finishAll(page);
    await expect(built.getByRole("button")).toHaveCount(0);
    await expect(pool.getByRole("button", { name: "De" })).toHaveCSS("transform", "none");
  });
}

test("G3: with Movement off a placed tile does not fly (412)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await movement(page, false);
  const { pool } = await demoScramble(page);
  const moved = await animationsDuring(page, ".practice-card", 400, () => page.keyboard.press("3"));
  await expect(page.getByLabel("Your sentence").getByRole("button", { name: "De" })).toBeVisible();
  expect(moved).toEqual([]);
  await expect(pool.getByRole("button", { name: "De" })).toBeDisabled();
});

/** Does `act`, then holds every running animation `ms` in once a CSS animation called `name` starts. */
async function holdAnimation(page: Page, name: string, ms: number, act: () => Promise<void>) {
  const held = page.evaluate(
    ([n, t]) =>
      new Promise<void>((done) => {
        const look = () => {
          const all = document.getAnimations();
          if (!all.some((a) => (a as CSSAnimation).animationName === n))
            return void requestAnimationFrame(look);
          for (const a of all) {
            if (!Number.isFinite(a.effect?.getComputedTiming().endTime)) continue;
            a.pause();
            a.currentTime = t;
          }
          done();
        };
        look();
      }),
    [name, ms] as const,
  );
  await act();
  await held;
}

// The demo has no pairs exercise; a wrong choice plays the same shake (`.ex-choice--wrong` and
// `.ex-pair--miss` share the rule), and motionCss.test.ts pins the pairs' rule.
for (const w of WIDTHS) {
  test(`G8: a miss shakes once (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    await movement(page, true);
    await demoLesson(page);
    await finishAll(page);
    const wrong = page.getByRole("button", { name: "2 garden" });
    await holdAnimation(page, "practice-shake", 60, () => wrong.click());
    const x = await wrong.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).e);
    expect(x).toBeLessThan(0);
    expect(x).toBeGreaterThanOrEqual(-4);
    await still(page, info, `g8-miss-${w}`);
    const shake = await wrong.evaluate((el) =>
      el
        .getAnimations()
        .map((a) => [
          a.effect?.getComputedTiming().duration,
          a.effect?.getComputedTiming().iterations,
        ]),
    );
    expect(shake).toContainEqual([300, 1]);
  });
}

test("G8: under reduced motion a miss does not move (412)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await movement(page, true);
  await demoLesson(page);
  const wrong = page.getByRole("button", { name: "2 garden" });
  // Key 2 answers once the exercise is on screen.
  await expect(wrong).toBeVisible();
  await page.keyboard.press("2");
  await expect(wrong).toHaveClass(/ex-choice--wrong/);
  await page.waitForTimeout(60);
  await expect(wrong).toHaveCSS("transform", "none");
});

for (const w of WIDTHS) {
  test(`G14 G17: a still Continue and the lesson end (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    await movement(page, true);
    await page.goto("/?demo");
    await page.goto("/practice?words=gracht&start=1&demo");
    await page.getByRole("button", { name: "1 canal" }).click();
    const cont = page.locator(".ex-strip--right .ex-continue");
    await expect(cont).toBeVisible();
    await page.waitForTimeout(900);
    expect(await cont.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    expect(await cont.evaluate((el) => el.getAnimations().length)).toBe(0);
    await still(page, info, `g14-continue-${w}`);
    await cont.click();
    const ring = page.locator(".done-ring").first();
    await expect(ring).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.locator(".done-ring i")).toHaveCount(0);
    await still(page, info, `g17-end-${w}`);
  });
}

/** Review's first card in the demo, after the page's own transition has ended. */
async function demoReview(page: Page): Promise<Locator> {
  await page.goto("/?demo");
  await expect(page.getByText("Demo data")).toBeVisible();
  await page.goto("/review");
  // Not the thrown copy, which keeps the card's classes while it flies.
  const card = page.locator(".review-card:not(.k-swipe-copy)");
  await expect(card).toBeVisible();
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  await finishAll(page);
  return card;
}

const cardTransform = (card: Locator) => card.evaluate((el) => (el as HTMLElement).style.transform);

/** The numbers in an inline transform: translate x and y, and scale (1 when there is none). */
function transformParts(t: string): { x: number; y: number; scale: number } {
  const tr = /translate\(([-\d.e]+)px(?:,\s*([-\d.e]+)px)?\)/.exec(t);
  const sc = /scale\(([-\d.e]+)\)/.exec(t);
  return { x: Number(tr?.[1] ?? 0), y: Number(tr?.[2] ?? 0), scale: Number(sc?.[1] ?? 1) };
}

/** The first thrown copy that lands on the app root while `act` runs, with its animation. */
async function nextCopy(
  page: Page,
  act: () => Promise<void>,
): Promise<{
  keyframes: { transform?: string; opacity?: number | string }[];
  duration: number;
  easing: string;
  lean: string | null;
  onRoot: boolean;
}> {
  const seen = page.evaluate(
    () =>
      new Promise<{
        keyframes: { transform?: string; opacity?: number | string }[];
        duration: number;
        easing: string;
        lean: string | null;
        onRoot: boolean;
      }>((done) => {
        const root = document.getElementById("root")!;
        const watch = new MutationObserver(() => {
          const copy = root.querySelector(":scope > .k-swipe-copy");
          const a = copy?.getAnimations()[0];
          if (!copy || !a) return;
          watch.disconnect();
          const effect = a.effect as KeyframeEffect;
          done({
            keyframes: effect.getKeyframes().map((k) => ({
              ...(k.transform ? { transform: String(k.transform) } : {}),
              ...(k.opacity === undefined ? {} : { opacity: Number(k.opacity) }),
            })),
            duration: Number(effect.getTiming().duration),
            easing: String(effect.getTiming().easing),
            lean: copy.getAttribute("data-swipe"),
            onRoot: copy.parentElement === root,
          });
        });
        watch.observe(root, { childList: true });
      }),
  );
  await act();
  return seen;
}

/** The card's inline transform and opacity on every frame for `ms`, started before `act`. */
async function framesWhile(
  page: Page,
  ms: number,
  act: () => Promise<void>,
): Promise<{ transform: string; opacity: string; enter: boolean }[]> {
  const frames = page.evaluate(
    (total) =>
      new Promise<{ transform: string; opacity: string; enter: boolean }[]>((done) => {
        const out: { transform: string; opacity: string; enter: boolean }[] = [];
        const t0 = performance.now();
        const read = () => {
          const el = document.querySelector<HTMLElement>(".review-card:not(.k-swipe-copy)");
          if (el)
            out.push({
              transform: el.style.transform,
              opacity: el.style.opacity,
              enter: el.hasAttribute("data-enter"),
            });
          if (performance.now() - t0 > total) done(out);
          else requestAnimationFrame(read);
        };
        read();
      }),
    ms,
  );
  await act();
  return frames;
}

/** Grade buttons take a press 300 ms after Show answer (the arming rule). */
const PAST_ARMING = 320;

// The drag is filmed in a context of its own, kept for the check on a phone (the project's own
// trace is kept only on failure, and a context can hold one trace).
test("H1 H2 H4: the card follows, a copy flies and the next one rises (412)", async ({
  browser,
}, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL!,
    viewport: { width: 412, height: 915 },
    recordVideo: { dir: info.outputPath("video"), size: { width: 412, height: 915 } },
  });
  const page = await context.newPage();
  const card = await demoReview(page);
  await expect(card).not.toHaveAttribute("data-enter");
  const box = (await card.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  // H1: the card follows every step of the drag.
  await page.mouse.move(x, y);
  await page.mouse.down();
  const seen: string[] = [];
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(x + i * 4, y);
    seen.push(await cardTransform(card));
  }
  // Under 10 px a press is still a tap, so the card starts at the third step.
  expect(seen.slice(2)).toEqual(
    Array.from({ length: 8 }, (_, i) => {
      const dx = (i + 3) * 4;
      return `translate(${dx}px, 0px) rotate(${+(dx / 30).toFixed(2)}deg)`;
    }),
  );
  // H3: a short drag let go springs back on the card spring from where it is: it starts at the
  // 40 px it was let go, swings a little past the middle, and comes to rest.
  await page.waitForTimeout(150);
  const back = await framesWhile(page, 900, () => page.mouse.up());
  const xs = back.map((f) => transformParts(f.transform).x);
  expect(xs[0]).toBeGreaterThan(0);
  expect(xs[0]).toBeLessThanOrEqual(40);
  expect(xs.some((v) => v > 0 && v < 40)).toBe(true);
  expect(Math.min(...xs)).toBeLessThan(0);
  expect(back.at(-1)!.transform).toBe("");
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).transform)).toBe("none");

  // H2: a flick answers at once and a copy flies from where it was let go, at the speed it was
  // thrown: quicker than the 700 ms of a card let go still. The moves come 8 ms apart, as a
  // quick finger on a 120 Hz screen (Playwright's mouse steps arrive a round trip apart).
  const first = await page.locator(".review-card:not(.k-swipe-copy) .review-word").textContent();
  let leanBefore: string | null = null;
  const flick = await nextCopy(page, async () => {
    leanBefore = await card.evaluate(
      async (el, [x0, y0]) => {
        const at = (type: string, dx: number) =>
          el.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              pointerId: 1,
              pointerType: "mouse",
              isPrimary: true,
              buttons: type === "pointerup" ? 0 : 1,
              clientX: x0! + dx,
              clientY: y0!,
            }),
          );
        at("pointerdown", 0);
        // Held 8 ms by the clock, not a timer, which a busy machine can make much later. Once
        // past 45 px the page gets a few turns (2 ms or so), until React has marked the card
        // with the answer it shows.
        for (const dx of [20, 60, 120]) {
          const t = performance.now();
          while (dx === 120 && !el.hasAttribute("data-swipe") && performance.now() - t < 100)
            await new Promise((r) => setTimeout(r, 0));
          const until = performance.now() + 8;
          while (performance.now() < until);
          at("pointermove", dx);
        }
        const lean = el.getAttribute("data-swipe");
        at("pointerup", 120);
        return lean;
      },
      [x, y],
    );
  });
  // The card showed Good before it was let go, and its copy flies without it.
  expect(leanBefore).toBe("right");
  expect(flick.onRoot).toBe(true);
  expect(flick.lean).toBeNull();
  expect(flick.keyframes[0]!.transform).toMatch(/^translate\(120px, 0px\) rotate\(4deg\)/);
  expect(flick.duration).toBeGreaterThanOrEqual(200);
  expect(flick.duration).toBeLessThan(700);
  expect(flick.easing).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
  await expect(page.locator(".review-card:not(.k-swipe-copy) .review-word")).not.toHaveText(first!);
  await expect(page.locator(".k-swipe-copy")).toHaveCount(0);

  // H4: after an answer by a button the next card rises from 8 px lower, scale .96 and opacity
  // .6, drawn in its own transform, marked by data-enter while it rises, then at rest.
  await expect(card).not.toHaveAttribute("data-enter");
  await page.keyboard.press("Space");
  const ratings = page.getByRole("group", { name: "How well did you know it?" });
  await expect(ratings).toBeVisible();
  await page.waitForTimeout(PAST_ARMING);
  const rise = await framesWhile(page, 600, () =>
    ratings.getByRole("button", { name: /Good/ }).click(),
  );
  const rising = rise.filter((f) => f.transform.includes("scale("));
  expect(rising.length).toBeGreaterThan(0);
  // The last frames of the rise round to 1 (scale to 4 places, opacity to 3).
  for (const f of rising) {
    const p = transformParts(f.transform);
    expect(p.x).toBe(0);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeLessThanOrEqual(8);
    expect(p.scale).toBeGreaterThanOrEqual(0.96);
    expect(p.scale).toBeLessThanOrEqual(1);
    expect(Number(f.opacity)).toBeGreaterThanOrEqual(0.6);
    expect(Number(f.opacity)).toBeLessThanOrEqual(1);
    expect(f.enter).toBe(true);
  }
  const start = transformParts(rising[0]!.transform);
  expect(start.y).toBeGreaterThan(4);
  expect(start.scale).toBeLessThan(0.98);
  expect(Number(rising[0]!.opacity)).toBeLessThan(0.8);
  // Each frame higher and larger than the last.
  const scales = rising.map((f) => transformParts(f.transform).scale);
  expect(scales).toEqual([...scales].sort((a, b) => a - b));
  expect(rise.at(-1)).toEqual({ transform: "", opacity: "", enter: false });
  await still(page, info, "h4-next-412");
  const video = page.video()!;
  await context.close();
  await info.attach("h1-drag.webm", { path: await video.path(), contentType: "video/webm" });
});

test("H2: an answer button throws a copy of the card in --dur (1440)", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await demoReview(page);
  await page.keyboard.press("Space");
  const ratings = page.getByRole("group", { name: "How well did you know it?" });
  await expect(ratings).toBeVisible();
  await page.waitForTimeout(PAST_ARMING);
  const thrown = await nextCopy(page, () => ratings.getByRole("button", { name: /Again/ }).click());
  expect(thrown.duration).toBe(200);
  expect(thrown.easing).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
  expect(thrown.keyframes[0]!.transform).toBe("none");
  expect(thrown.keyframes.at(-1)!.transform).toMatch(/^translate\(-\d+(\.\d+)?px, 0px\)/);
  expect(await cardTransform(card)).not.toMatch(/translate\(-/);
  await still(page, info, "h2-button-1440");
});

test("H2 H4: keys answer at once and nothing rises; under reduced motion a button's copy fades (412)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const card = await demoReview(page);
  const first = await page.locator(".review-card:not(.k-swipe-copy) .review-word").textContent();
  await page.keyboard.press("Space");
  await page.keyboard.press("3");
  await expect(page.locator(".review-card:not(.k-swipe-copy) .review-word")).not.toHaveText(first!);
  // A key: no copy, no rise, nothing animates.
  await expect(card).not.toHaveAttribute("data-enter");
  await expect(page.locator(".k-swipe-copy")).toHaveCount(0);
  expect(await card.evaluate((el) => el.getAnimations().length)).toBe(0);
  expect(await cardTransform(card)).toBe("");
  // A button under reduced motion: the copy fades out where it is in 150 ms, and the next card
  // fades in without moving.
  await page.keyboard.press("Space");
  const ratings = page.getByRole("group", { name: "How well did you know it?" });
  await expect(ratings).toBeVisible();
  await page.waitForTimeout(PAST_ARMING);
  const fade = await nextCopy(page, () => ratings.getByRole("button", { name: /Good/ }).click());
  expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  expect(fade.duration).toBe(150);
  expect(await cardTransform(card)).toBe("");
});

/** The word stack in the demo, its top card's details loaded and its rise ended. */
async function demoStack(page: Page): Promise<Locator> {
  await page.goto("/?demo");
  await page.goto("/words/all?layout=cards&demo");
  const card = page.locator(".word-stack-card:not(.word-stack-card--under, .k-swipe-copy)");
  await expect(card.locator(".word-stack-meaning")).not.toBeEmpty({ timeout: 20000 });
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  await finishAll(page);
  return card;
}

test("H5 H6 H7: the stack card follows by transform, takes a flick and throws a copy (412)", async ({
  page,
}, info) => {
  // The demo dates its texts by the millisecond, so texts added in one millisecond change places
  // and with them the first word. With a clock that never repeats it is always the same.
  await page.addInitScript(() => {
    const now = Date.now;
    let last = 0;
    Date.now = () => (last = Math.max(last + 1, now()));
  });
  await page.setViewportSize({ width: 412, height: 915 });
  const card = await demoStack(page);
  const word = await card.locator("h2").textContent();
  expect(word).toBe("strand");
  const box = (await card.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  // H5: the drag writes the card's own transform, one degree per 30 px; H8: let go short, it
  // springs back to rest.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 2 });
  await page.mouse.move(x + 36, y, { steps: 2 });
  expect(await cardTransform(card)).toBe("translate(36px, 0px) rotate(1.2deg)");
  expect(await card.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--drag-x"))).toBe(
    "",
  );
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect.poll(() => cardTransform(card)).toBe("");
  await expect(page.getByRole("status")).toHaveCount(0);

  // H6 H7: a 40 px flick in 3 steps over 30 ms answers at once, and a copy of the card flies
  // from where it was let go, over the card and taking no room.
  const deckHeight = (await page.locator(".word-stack-deck").boundingBox())!.height;
  const seen = page.evaluate(
    () =>
      new Promise<{
        from: string;
        duration: number;
        afterCard: boolean;
        position: string;
        deckHeight: number;
      }>((done) => {
        const deck = document.querySelector(".word-stack-deck")!;
        const watch = new MutationObserver(() => {
          const copy = deck.querySelector<HTMLElement>(":scope > .k-swipe-copy");
          const a = copy?.getAnimations()[0];
          if (!copy || !a) return;
          watch.disconnect();
          const effect = a.effect as KeyframeEffect;
          done({
            from: String(effect.getKeyframes()[0]!.transform),
            duration: Number(effect.getTiming().duration),
            afterCard: !!copy.previousElementSibling?.matches(
              ".word-stack-card:not(.k-swipe-copy)",
            ),
            position: getComputedStyle(copy).position,
            deckHeight: deck.getBoundingClientRect().height,
          });
        });
        watch.observe(deck, { childList: true });
      }),
  );
  await card.evaluate(
    (el, [x0, y0]) => {
      const t0 = performance.now();
      const at = (type: string, dx: number, ms: number) => {
        const ev = new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x0! + dx,
          clientY: y0!,
        });
        Object.defineProperty(ev, "timeStamp", { value: t0 + ms });
        el.dispatchEvent(ev);
      };
      at("pointerdown", 0, 0);
      for (let i = 1; i <= 3; i++) at("pointermove", (40 * i) / 3, 10 * i);
      at("pointerup", 40, 35);
    },
    [x, y],
  );
  const flying = await seen;
  expect(flying.from).toMatch(/^translate\(40px, 0px\) rotate\(1\.33deg\)/);
  expect(flying.duration).toBeGreaterThanOrEqual(200);
  expect(flying.duration).toBeLessThanOrEqual(700);
  expect(flying.afterCard).toBe(true);
  expect(flying.position).toBe("absolute");
  expect(flying.deckHeight).toBe(deckHeight);
  // The answer is given at once, and the card shows the next word.
  await expect(page.getByRole("status")).toContainText("Marked as known");
  await expect(card.locator("h2")).not.toHaveText(word!);
  await still(page, info, "h7-fly-412");
  await finishAll(page);
  await expect(page.locator(".k-swipe-copy")).toHaveCount(0);
});

test("H7: → answers at once, the next card shows (1440)", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = await demoStack(page);
  const word = await card.locator("h2").textContent();
  await card.focus();
  await page.keyboard.press("ArrowRight");
  await expect(card.locator("h2")).not.toHaveText(word!, { timeout: 150 });
  await expect(page.locator(".k-swipe-copy")).toHaveCount(0);
  await finishAll(page);
  await still(page, info, "h7-key-1440");
});
