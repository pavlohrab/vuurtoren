/** Lesson's browser tests. */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { WIDTHS, finishAll, holdNext, still, demoLesson, holdRoll } from "./motionStills.js";
import { SIZES } from "./phoneSupport.js";
import { finishOnboarding } from "./onboarding.js";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";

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

for (const size of SIZES) {
  test.describe(`phone ${size.width}px`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    test("a lesson's End session and count are not under the top bar", async ({ page }) => {
      test.setTimeout(120_000);
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      await finishOnboarding(page);
      // A word studied while reading gives the first lesson something to ask.
      await page
        .locator(".k-reader .k-tok", { hasText: /^straat$/ })
        .first()
        .click();
      await page
        .locator(".inspector-panel")
        .getByRole("button", { name: /^Learn “/ })
        .last()
        .click();
      await page.getByRole("button", { name: /Close the word panel/ }).click();
      await page.goto("/practice");
      await page.getByRole("button", { name: "Start" }).first().click();
      const end = page.getByRole("button", { name: "End session" });
      await expect(end).toBeVisible();
      await expect(page.locator(".practice-count")).toBeVisible();
      // A new route fades in through a view transition, and while it runs the page takes no tap.
      // Start changes the route twice, and the lesson can show before the second fade ends.
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.matches(":active-view-transition")),
        )
        .toBe(false);
      for (const loc of [end, page.locator(".practice-count")]) {
        const hit = await loc.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return top !== null && el.contains(top);
        });
        expect(hit).toBe(true);
      }
    });
  });
}

/* ---------- The parts that a lesson and Review share, on the gallery (/elements) ---------- */

const FRAMES = [
  { width: 412, height: 915, touch: true },
  { width: 360, height: 780, touch: true },
  { width: 320, height: 640, touch: true },
  { width: 1440, height: 900, touch: false },
  { width: 1280, height: 800, touch: false },
  { width: 1024, height: 768, touch: false },
  { width: 1440, height: 540, touch: false },
];

/** Opens one state of the frame. A build without VITE_ELEMENTS=1 has no gallery to measure. */
async function openFrame(page: Page, state: string): Promise<Locator> {
  await page.goto("/elements?demo");
  const button = page.getByRole("button", { name: state, exact: true });
  const none = page.getByRole("heading", { level: 1 });
  await expect(button.or(none).first()).toBeVisible({ timeout: 20_000 });
  test.skip(
    (await page.locator("[data-gallery]").count()) === 0,
    "the gallery is in a build with VITE_ELEMENTS=1 only",
  );
  await button.click();
  const frame = page.getByRole("region", { name: state, exact: true });
  await expect(frame).toBeVisible();
  await finishAll(page);
  return frame;
}
const box = async (l: Locator) => (await l.boundingBox())!;

for (const { width, height, touch } of FRAMES) {
  test.describe(`the frame at ${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

    test("×, the bar, the task and the sheet have their sizes and places", async ({ page }) => {
      const frame = await openFrame(page, "A wrong answer");
      const close = await box(frame.getByRole("button", { name: "Close the lesson" }));
      expect([close.width, close.height]).toEqual([44, 44]);
      expect((await box(frame.getByRole("progressbar"))).height).toBe(6);
      const whole = await box(frame);
      expect([whole.y, whole.height]).toEqual([0, height]);
      expect((await box(frame.locator("[data-task]"))).y).toBeCloseTo(228, 0);

      const column = await box(frame.locator(".k-lesson-column"));
      const sheet = await box(frame.locator(".k-result"));
      for (const b of [column, sheet]) {
        expect(b.width).toBe(Math.min(width, 640));
        expect(b.x).toBe((width - b.width) / 2);
      }
      expect(height - (sheet.y + sheet.height)).toBe(width >= 700 ? 40 : 0);
      expect(await frame.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    });

    test("the four answers fit, with keys for a mouse and arrows for a finger", async ({
      page,
    }) => {
      const frame = await openFrame(page, "Review, the answer");
      const rates = frame.locator(".k-rate");
      await expect(rates).toHaveCount(4);
      const boxes = await Promise.all((await rates.all()).map(box));
      for (const b of boxes) {
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.y + b.height).toBeLessThanOrEqual(height);
      }
      expect(new Set(boxes.map((b) => b.y)).size).toBe(width === 320 ? 2 : 1);
      await expect(rates.first().locator("kbd")).toBeVisible({ visible: !touch });
      await expect(rates.first().locator("svg")).toBeVisible({ visible: touch });
    });
  });
}

/** Text at twice its size, as Android's own setting makes it: the letters grow, the boxes do not. */
const doubleText = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".k-lesson, .k-lesson *")];
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 2}px`, "important"));
  });

for (const state of ["A wrong answer", "A task", "Review, the answer"]) {
  test.describe("320 x 640 with text at 200%", () => {
    test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

    test(`${state}: the content scrolls and the buttons stay`, async ({ page }) => {
      const frame = await openFrame(page, state);
      await doubleText(page);
      const actions = frame.locator(
        ":is(.k-lesson-pinned, .k-result-actions) button:not([hidden])",
      );
      const seen = async () => {
        for (const b of await Promise.all((await actions.all()).map(box))) {
          expect(b.y).toBeGreaterThanOrEqual(0);
          expect(b.y + b.height).toBeLessThanOrEqual(640);
          expect(b.x + b.width).toBeLessThanOrEqual(320);
        }
      };
      await seen();
      const scroll = frame.locator(".k-lesson-scroll");
      const room = await scroll.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
        return { high: el.clientHeight, over: el.scrollWidth - el.clientWidth, at: el.scrollTop };
      });
      expect(room.high).toBeGreaterThanOrEqual(120);
      expect(room.at).toBeGreaterThan(0);
      expect(room.over).toBe(0);
      await seen();
    });
  });
}

test("the frame: Esc leaves and the focus goes back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const frame = await openFrame(page, "A right answer");
  await page.keyboard.press("Escape");
  await expect(frame).toHaveCount(0);
  await expect(page.getByRole("button", { name: "A right answer" })).toBeFocused();
});

for (const colorScheme of ["light", "dark"] as const)
  test(`the frame: Continue is green after a right answer only, ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    const fill = async (state: string) => {
      const frame = await openFrame(page, state);
      const own = await frame.locator(".k-result .k-btn--primary").evaluate((el) => {
        const probe = el.appendChild(document.createElement("i"));
        const token = (name: string) => {
          probe.style.color = `var(${name})`;
          return getComputedStyle(probe).color;
        };
        const { backgroundColor, color } = getComputedStyle(el);
        const all = {
          fill: backgroundColor,
          text: color,
          green: token("--success"),
          amber: token("--accent"),
          paper: token("--sheet"),
        };
        probe.remove();
        return all;
      });
      return own;
    };
    const right = await fill("A right answer");
    expect([right.fill, right.text]).toEqual([right.green, right.paper]);
    const wrong = await fill("A wrong answer");
    expect(wrong.fill).toBe(wrong.amber);
  });

test("the frame: under reduced motion the sheet fades and the bar jumps", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const frame = await openFrame(page, "A right answer");
  await expect(frame.locator(".k-result")).toHaveCSS("animation-name", "k-appear");
  await expect(frame.locator(".k-result")).toHaveCSS("animation-duration", "0.15s");
  const bar = await frame
    .getByRole("progressbar")
    .evaluate((el) => getComputedStyle(el, "::before").transitionDuration);
  expect(parseFloat(bar)).toBeLessThan(0.01);
});
