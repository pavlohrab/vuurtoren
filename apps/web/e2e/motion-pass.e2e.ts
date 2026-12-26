/**
 * The motion pass: what each moment does now, with stills at
 * 412 and 1440 in the report.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { flowX, openDemoStory, swipe } from "./reader.js";
import {
  WIDTHS,
  PAST_ARMING,
  cardTransform,
  demoLesson,
  finishAll,
  holdRoll,
  holdTransition,
  types,
  freezeAt,
  holdNext,
  recordViewTransitions,
  sampleTransform,
  still,
} from "./motionStills.js";
import { SPRING } from "../../../packages/ui/src/spring.js";

/** Where MOTION.easeOut, cubic-bezier(0.23, 1, 0.32, 1), is after the share `x` of its time. */
function easeOut(x: number): number {
  if (x >= 1) return 1;
  const at = (s: number, a: number, b: number) =>
    3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid, 0.23, 0.32) < x) lo = mid;
    else hi = mid;
  }
  return at(lo, 1, 1);
}

test("D1: the word sheet rises on the sheet spring; fills use the old curve", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  // The course list draws no meter any more; the bars of Progress fill on the same curve.
  await page.goto("/progress?demo");
  const fill = page.locator(".wchart-bars[data-grow] > .wchart-bar > i").first();
  await expect(fill).toBeAttached({ timeout: 20000 });
  expect(await fill.evaluate((el) => getComputedStyle(el).animationTimingFunction)).toBe(
    "cubic-bezier(0.2, 0.7, 0.2, 1)",
  );
  await page.goto("/read/t-utrecht?demo");
  await expect(page.locator(".k-tok").first()).toBeVisible();
  // The card is moved frame by frame, so its curve is read from where it is in each frame.
  const frames = page.evaluate(
    () =>
      new Promise<[number, number][]>((done) => {
        const out: [number, number][] = [];
        let t0 = 0;
        const look = (now: number) => {
          const sheet = document.querySelector('.k-sheet[data-live="page"]');
          if (sheet) {
            t0 ||= now;
            out.push([now - t0, sheet.getBoundingClientRect().top]);
          }
          if (!t0 || now - t0 < 700) requestAnimationFrame(look);
          else done(out);
        };
        requestAnimationFrame(look);
      }),
  );
  await page.locator(".k-tok").first().click();
  const f = await frames;
  await expect(page.locator('.k-sheet[data-live="page"]')).toHaveAttribute("data-size", "peek");
  const from = f[0]![1];
  const rest = f.at(-1)![1];
  expect(from - rest).toBeGreaterThan(100);
  const moving = f.map(([t, y]) => [t, (from - y) / (from - rest)] as const);
  expect(moving.filter(([, p]) => p > 0.05 && p < 0.95).length).toBeGreaterThan(3);
  // The card is seen before its spring starts (a long first frame on a busy machine); one start
  // must put every frame on the sheet spring's own curve.
  const off = Array.from({ length: 401 }, (_, k) => k - 50).map((start) =>
    Math.max(
      ...moving.map(([t, p]) => Math.abs(p - SPRING.sheet.at(Math.max(0, t - start) / 1000))),
    ),
  );
  expect(Math.min(...off)).toBeLessThan(0.06);
  await still(page, info, "d1-sheet-412");
});

test("D2: a dialog fades without moving under reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/library?demo");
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
      // Settings: shown on phones, where a page stands alone.
      await page.goto("/settings?section=words&demo");
      await goBack(page.locator(".settings-back"), `b2-back-${w}`);
    }
    // The reader's Back to library: the margin's ‹ Library on a phone, the toolbar link on a
    // computer. It goes to where the text was opened, so the text is opened from Library.
    await page.goto("/library?demo");
    const story = page.locator('a[href^="/read/"]').first();
    await expect(story).toBeVisible({ timeout: 20000 });
    await story.click();
    await finishAll(page);
    await goBack(
      page.locator(w === 412 ? ".book-margin-back" : ".rbar-back"),
      w === 1440 ? `b2-back-${w}` : undefined,
    );
    await expect(page).toHaveURL(/\/library/);

    // Opened from Today it goes back there, and Today always comes without a slide.
    await page.goto("/?demo");
    await expect(story).toBeVisible({ timeout: 20000 });
    await story.click();
    await finishAll(page);
    await page.locator(w === 412 ? ".book-margin-back" : ".rbar-back").click();
    await expect(story).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    expect(await types(page)).not.toContainEqual(["back"]);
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
  expect(seen.some((s) => s.tab?.includes("Library"))).toBe(false);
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

test("B7: More rises over the tab bar, a second tap on its tab closes it, also quickly", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  await expect(page.locator('a[href^="/read/"]').first()).toBeVisible({ timeout: 20000 });
  const more = page.locator(".nav-more");
  const sheet = page.getByRole("dialog", { name: "More" });
  // Taps at the More tab's place, as a finger does: the open sheet ends at the bar's top edge,
  // so the tab under it still takes them.
  const box = (await more.boundingBox())!;
  const tap = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await tap();
  await freezeAt(page, 75);
  await still(page, info, "b7-open-412");
  await finishAll(page);
  const open = (await sheet.boundingBox())!;
  expect(open.y + open.height).toBeLessThanOrEqual(box.y);
  await tap(); // closes
  await expect(sheet).toHaveCount(0);
  // Two taps 60 ms apart: it opens, turns round and ends closed.
  await tap();
  await page.waitForTimeout(60);
  await tap();
  await expect(sheet).toHaveCount(0);
  // Reduced motion: it fades in and never moves.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const moved = sampleTransform(page, ".k-sheet", 75, 150);
  await tap();
  expect(new Set(await moved)).toEqual(new Set(["none"]));
  await expect(sheet).toHaveCSS("opacity", "1");
  await tap();
  await expect(sheet).toHaveCount(0);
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
    const panel = page.locator('.k-sheet[data-live="page"]');
    const words = page.locator(".book > .book-inner .k-tok");
    await holdNext(page, ".book-vp, .scroll-lift, .k-sheet", 150, () => words.nth(3).tap());
    await still(page, info, "sheet-open-412");
    // The text's lift keeps --dur: at --dur-slow (C5) scroll-flow's phone tests time out.
    expect(
      await page.locator(".book-vp").evaluate((el) => getComputedStyle(el).transitionDuration),
    ).toBe("0.2s");
    await finishAll(page);
    await expect(panel).toHaveAttribute("data-size", "peek");
    // The card has come to rest: its spring writes no transform any more.
    await expect.poll(() => panel.evaluate((el) => el.style.transform)).toBe("");
    const close = panel.getByRole("button", { name: "Close", exact: true });
    // The exit ends on a timer and takes the card off the page: its timing is read in the page,
    // in the frame the animation is first there.
    const timing = panel.evaluate(
      (el) =>
        new Promise((done) => {
          const look = () => {
            const t = el.getAnimations()[0]?.effect?.getTiming();
            if (t) done([t.duration, t.easing]);
            else requestAnimationFrame(look);
          };
          look();
        }),
    );
    await holdNext(page, ".k-sheet", 150, () => close.tap());
    const [ms, easing] = (await timing) as [number, string];
    expect([Math.round(ms), easing]).toEqual([200, "cubic-bezier(0.23, 1, 0.32, 1)"]);
    await still(page, info, "c3-close-412");
    await finishAll(page);
    await expect(panel).toHaveCount(0);
  });

  test("(a) a word tapped mid-way through the close opens the sheet from where it is", async ({
    page,
  }) => {
    await openDemoStory(page);
    const panel = page.locator('.k-sheet[data-live="page"]');
    const words = page.locator(".book > .book-inner .k-tok");
    await words.nth(3).tap();
    await expect(panel).toHaveAttribute("data-size", "peek");
    await page.waitForTimeout(500);
    const bottom = await page.evaluate(() => window.innerHeight);
    // Every frame's place and time, from before the close to after the reopen.
    const frames = page.evaluate(
      () =>
        new Promise<[number, number][]>((done) => {
          const sheet = document.querySelector('.k-sheet[data-live="page"]')!;
          const out: [number, number][] = [];
          const t0 = performance.now();
          const look = (now: number) => {
            // The top on the screen: a moving sheet is laid out in full and placed by transform.
            out.push([now, sheet.getBoundingClientRect().top]);
            if (now - t0 < 900) requestAnimationFrame(look);
            else done(out);
          };
          requestAnimationFrame(look);
        }),
    );
    // Close, and once the sheet is on its way down (about 80 ms in), another word: clicks from
    // the page itself, since a tap from the test takes longer than the close.
    await page.evaluate(() => {
      const sheet = document.querySelector('.k-sheet[data-live="page"]')!;
      const y = () => sheet.getBoundingClientRect().top;
      const y0 = y();
      document.querySelector<HTMLElement>('.k-sheet [aria-label="Close"]')!.click();
      const t0 = performance.now();
      const wait = () => {
        if (y() > y0 + 30 || performance.now() - t0 > 1000)
          document.querySelectorAll<HTMLElement>(".book > .book-inner .k-tok")[6]!.click();
        else requestAnimationFrame(wait);
      };
      requestAnimationFrame(wait);
    });
    const f = await frames;
    // No frame moves further than the sheet's own curves ever do: a restart from the peek or
    // from the bottom would be a whole move in one frame. Up, the spring stays under 7 px/ms.
    // Down is the exit, whose ease-out starts at its fastest: in a time dt it covers at most
    // what its first dt covers, of the way from the peek to gone (32 px of shadow below).
    const out = bottom - f[0]![1] + 32;
    for (let k = 1; k < f.length; k++) {
      const [t, y] = f[k]!;
      const [t0, y0] = f[k - 1]!;
      const limit = y > y0 ? out * easeOut((t - t0) / 200) : 7 * (t - t0);
      expect(Math.abs(y - y0), `frame ${k}`).toBeLessThanOrEqual(limit + 2);
    }
    // It turned round on the way down, before the bottom.
    const ys = f.map(([, y]) => y);
    const low = Math.max(...ys);
    expect(low).toBeGreaterThan(ys[0]! + 10);
    expect(low).toBeLessThan(bottom - 10);
    await expect(panel).toHaveAttribute("data-size", "peek");
  });

  test("(b) a drag down let go past 56 px goes on down and closes", async ({ page }) => {
    await openDemoStory(page);
    const panel = page.locator('.k-sheet[data-live="page"]');
    await page.locator(".book > .book-inner .k-tok").nth(3).tap();
    await expect(panel).toHaveAttribute("data-size", "peek");
    await page.waitForTimeout(500);
    // A touch drag of 120 px down on the grip, then every frame's place for 350 ms.
    const ys = await panel.locator(".k-sheet-strip").evaluate(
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
          const sheet = el.closest(".k-sheet")!;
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
    await expect(panel).toHaveCount(0);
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
  await holdNext(page, ".inspector-panel .k-wc", 100, () => tab.click());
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
    await page.goto("/library?demo");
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
  await page.goto("/library?demo");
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

/**
 * Watches every frame from the start of the page for covers that cascade in, and holds the first wave
 * 60 ms in. The shelves come at different moments, and the one in sight is not always the first.
 */
async function watchCascade(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __waves: Set<Animation>; __held: number };
    w.__waves = new Set();
    w.__held = 0;
    const look = () => {
      for (const a of document.getAnimations()) {
        const el = (a.effect as KeyframeEffect | null)?.target;
        if (el?.matches(".lib-row > *")) w.__waves.add(a);
      }
      if (!w.__held && w.__waves.size) {
        w.__held = [...w.__waves].filter((a) => {
          const box = (a.effect as KeyframeEffect).target!.getBoundingClientRect();
          return box.bottom > 0 && box.top < innerHeight;
        }).length;
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = 60;
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  type Watch = { __waves: Set<Animation>; __held: number };
  return {
    held: () => page.evaluate(() => (window as unknown as Watch).__held),
    forget: () => page.evaluate(() => (window as unknown as Watch).__waves.clear()),
    seen: () => page.evaluate(() => (window as unknown as Watch).__waves.size),
  };
}

for (const w of WIDTHS) {
  test(`E9: covers cascade on the first visit only (${w})`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: w === 412 ? 915 : 900 });
    const cascade = await watchCascade(page);
    await page.goto("/library?demo");
    await expect.poll(cascade.held, { timeout: 20000 }).toBeGreaterThan(1);
    const covers = page.locator(".lib-row[data-first] > .lib-item:not([data-still])");
    await covers.first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await still(page, info, `e9-first-${w}`);
    await finishAll(page);
    // Every shelf is there, the stories too, which come last.
    await expect(
      page.locator(".lib-stories .lib-row:not([aria-busy]) > .lib-item"),
    ).not.toHaveCount(0);
    const all = await page.locator(".lib-row > .lib-item").count();
    await page.locator(".nav-link", { hasText: "Words" }).first().click();
    await expect(page).toHaveURL(/\/words/);
    // The address changes before the page does, and the covers of the first visit are still there then.
    await expect(page.locator(".lib-row")).toHaveCount(0);
    await cascade.forget();
    await page.locator(".nav-link", { hasText: "Library" }).first().click();
    await expect(page.locator(".lib-row > .lib-item").first()).toBeVisible();
    await expect(page.locator(".lib-row > .lib-item")).toHaveCount(all);
    await expect(page.locator(".lib-row[data-first]")).toHaveCount(0);
    expect(await cascade.seen()).toBe(0);
  });
}

/** Library, then the weather text read to its end (2 s on screen). */
async function finishText(page: Page): Promise<void> {
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
  );
  await page.goto("/library?demo");
  const weer = page.getByRole("region", { name: "To read" }).getByRole("link", { name: WEER });
  await expect(weer).toBeVisible({ timeout: 20000 });
  await finishAll(page);
  await weer.scrollIntoViewIfNeeded();
  await weer.click();
  await expect(page.locator(".k-tok").first()).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(3000);
}
const WEER = "Het weer";

for (const w of WIDTHS) {
  test(`I13 R10: a finished text moves to its place and its band unrolls once (${w})`, async ({
    page,
  }, info) => {
    // Tall enough for both shelves, also while the lower one still moves up.
    await page.setViewportSize({ width: w, height: 2800 });
    await finishText(page);
    await holdNext(page, ".lib-flights", 120, () => page.goBack().then(() => {}));
    await still(page, info, `i13-${w}`);
    const done = page.getByRole("region", { name: "Finished" });
    const cover = done.locator(".lib-item", { hasText: "Finished" }).first();
    // The page change itself is over (its picture lies over the page while it is held).
    await page.evaluate(() => {
      for (const a of document.getAnimations())
        if ((a.effect as KeyframeEffect).pseudoElement?.startsWith("::view-transition")) a.finish();
    });
    await page.waitForTimeout(100);
    // The place is there from the start: a press in the middle lands on the cover itself.
    const link = done.getByRole("link", { name: WEER });
    const at = (await link.boundingBox())!;
    expect(
      await page.evaluate(
        ([x, y]) =>
          document.elementFromPoint(x!, y!)?.closest("[data-text-id]")?.getAttribute("aria-label"),
        [at.x + at.width / 2, at.y + at.height / 2],
      ),
    ).toBe(WEER);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) a.play();
    });
    await expect(page.locator(".lib-flights")).toHaveCount(0);
    await expect(cover.locator(".k-cover-band")).toHaveAttribute("data-band", "still");
    // Away and back: it has its band and nothing plays.
    await page.locator(".nav-link", { hasText: "Words" }).first().click();
    await expect(page).toHaveURL(/\/words/);
    await page.locator(".nav-link", { hasText: "Library" }).first().click();
    await expect(link).toBeVisible();
    await expect(done.locator('[data-band="unroll"], [data-band-waits]')).toHaveCount(0);
    expect(await animationsOn(page, ".lib-item, .lib-item *")).toBe(0);
  });
}

test("I13 E6: with Movement off a finished text fades and no cover is lifted (1440)", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: false })),
  );
  await page.setViewportSize({ width: 1440, height: 2400 });
  await finishText(page);
  await holdNext(page, ".lib-own", 100, () => page.goBack().then(() => {}));
  const frames = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => (a.effect as KeyframeEffect).target?.closest(".lib-own"))
      .flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().map((k) => "transform" in k)),
  );
  expect(frames.length).toBeGreaterThan(0);
  expect(frames).not.toContain(true);
  await expect(page.locator(".lib-flights")).toHaveCount(0);
  await finishAll(page);
  const link = page.getByRole("region", { name: "Finished" }).getByRole("link", { name: WEER });
  await link.hover();
  expect(await link.locator(".k-cover").evaluate((el) => getComputedStyle(el).transform)).toBe(
    "none",
  );
});

test("E10: Words rows show at once while searching (1440)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/words?group=none&demo");
  await expect(page.locator(".wl-row").first()).toBeVisible({ timeout: 20000 });
  await finishAll(page);
  await page.getByRole("searchbox").fill("huis");
  await expect(page.locator(".wl-rows")).not.toHaveAttribute("data-first");
  await expect(page.locator(".wl-row").first()).toBeVisible();
  expect(await animationsOn(page, ".wl-row")).toBe(0);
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
    await page.goto("/library?demo");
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
  await page.goto("/library?demo");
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
  await page.goto("/words?group=none&state=learning&demo&day=normal");
  const rows = page.locator(".wl-row");
  await expect(rows.nth(1)).toBeVisible({ timeout: 20000 });
  await finishAll(page);
  const row = rows.first();
  const key = await row.getAttribute("data-key");
  await row.locator(".wl-open").click();
  // The card stands: a press on a card that still comes in makes Playwright scroll the page.
  await expect(page.getByRole("button", { name: "I know it" })).toBeVisible();
  await finishAll(page);
  const leaving = page.locator(`.wl-row[data-key="${key}"]`);
  await holdNext(page, ".wl-rows", 60, () =>
    page.getByRole("button", { name: "I know it" }).click(),
  );
  expect(await fadingOn(leaving)).toBeGreaterThan(0);
  await page.evaluate(() => {
    for (const a of document.getAnimations()) a.play();
  });
  await expect(leaving).toHaveCount(0);
  // A filter: the list changes, nothing animates.
  await finishAll(page);
  await page.goto("/words?group=none&state=learning&demo&day=normal");
  await expect(rows.first()).toBeVisible();
  await page.getByRole("button", { name: /^All / }).click();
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
              !!(a.effect as KeyframeEffect).target?.closest(".wl-rows"),
          ).length,
    ),
  ).toBe(0);
});

test("H12: the words-left count rolls when a word goes (412)", async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?demo");
  await page.goto("/words/sort?pile=level:1&demo");
  const line = page.getByText(/^[\d,]+ words? to go$/);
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
    page.getByText(new RegExp(`^${(before - 1).toLocaleString("en")} words? to go$`)),
  ).toHaveCount(1);
});

test("I11: Progress numbers do not roll when the page opens (1440)", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/progress?demo");
  const stat = page.locator(".progress .k-count").first();
  await expect(stat).toBeVisible({ timeout: 20000 });
  await page.waitForLoadState("networkidle");
  const rolling = await page.evaluate(
    () =>
      [...document.querySelectorAll(".progress number-flow-react")].flatMap(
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
    await expect(page.getByText("Step 1 of 5")).toBeVisible({ timeout: 20000 });
    const bar = page.locator(".ob-progress b");
    await expect(bar).toHaveCSS("transform", "matrix(0.2, 0, 0, 1, 0, 0)");
    await finishAll(page);
    await holdNext(page, ".ob-progress", 150, () =>
      page.getByRole("button", { name: "No", exact: true }).click(),
    );
    const mid = await bar.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.4);
    await still(page, info, `i3-bar-${w}`);
    await finishAll(page);
    await expect(bar).toHaveCSS("transform", "matrix(0.4, 0, 0, 1, 0, 0)");
  });
}

/** The word stack in the demo, its top card's details loaded and its rise ended. */
async function demoStack(page: Page): Promise<Locator> {
  await page.goto("/?demo");
  await page.goto("/words/sort?pile=reading&demo");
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
  expect(word).toBe("het strand");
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
