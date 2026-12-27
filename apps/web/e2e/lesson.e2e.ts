/** Lesson's browser tests. */
import { type Locator, type Page, expect, test } from "@playwright/test";
import {
  WIDTHS,
  finishAll,
  holdNext,
  still,
  demoLesson,
  holdRoll,
  takesTaps,
} from "./motionStills.js";
import { SIZES } from "./phoneSupport.js";
import { finishOnboarding } from "./onboarding.js";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";

// A microphone that is not there, for "Say this sentence".
test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

/** The learner's place, as the bar of a lesson says it: "1 of 10". */
const place = (page: Page) => page.getByRole("progressbar", { name: "This lesson" });

test("G11: the lesson count rolls to the next number (412)", async ({ page }, info) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: true })),
  );
  const choice = await demoLesson(page);
  await expect(place(page)).toHaveAttribute("aria-valuetext", /^1 of \d+$/);
  const toGo = page.locator(".k-lesson-nums > :last-child .k-sr");
  const before = Number(await toGo.textContent());
  await finishAll(page);
  await holdRoll(page, ".k-lesson-nums > :last-child", 150, () => choice.click());
  await still(page, info, "g11-count-412");
  await finishAll(page);
  await expect(toGo).toHaveText(String(before - 1));
  await goOn(page);
  await expect(place(page)).toHaveAttribute("aria-valuetext", /^2 of \d+$/);
});

/** "gracht" in the correcting line: "de gracht is the canal. The garden is de tuin." */
const WORD = ".ex-line [lang=nl]:first-child [data-word]:last-child";

/** Presses Continue on the panel, which takes no press in its first 400 ms. */
async function goOn(page: Page) {
  await expect(page.locator(".k-lesson > .ex-strip")).toBeVisible();
  await page.waitForTimeout(450);
  await page.locator(".ex-continue").click();
}

/** A Dutch voice that says nothing, so that the hearing exercises come. */
const dutchVoice = (page: Page) =>
  page.addInitScript(() => {
    const voice = { lang: "nl-NL", name: "Test", default: true, localService: true, voiceURI: "t" };
    window.SpeechSynthesisUtterance = class {} as unknown as typeof SpeechSynthesisUtterance;
    speechSynthesis.getVoices = () => [voice];
    speechSynthesis.speak = () => undefined;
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
    const bar = page.locator(".k-lesson-bar");
    /** The part of the bar that is filled. */
    const fill = () =>
      bar.evaluate((el) => {
        const { transitionProperty, transitionDuration, width, transform } = getComputedStyle(
          el,
          "::before",
        );
        return {
          move: [transitionProperty, transitionDuration],
          width,
          share: new DOMMatrix(transform).a,
        };
      });
    await expect(bar).toHaveAttribute("data-motion", "on");
    const { move, width } = await fill();
    expect(move).toEqual(["transform", "0.3s"]);
    await holdNext(page, ".k-lesson > .ex-strip", 150, () => choice.click());
    const mid = (await fill()).share;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    // The bar moves by scale: its box keeps its width.
    expect((await fill()).width).toBe(width);
    await still(page, info, `g9-step-${w}`);
    await finishAll(page);
  });
}

test("G9: with Movement off nothing in the lesson moves on an answer (412)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await movement(page, false);
  await demoLesson(page);
  await expect(page.locator(".k-lesson-bar")).toHaveAttribute("data-motion", "off");
  await expect(page.getByRole("button", { name: "1 the canal" })).toBeVisible();
  await finishAll(page);
  // Key 1 answers without a press, so only what the answer starts is counted.
  const moved = await animationsDuring(page, ".practice-card, .k-lesson-head", 600, () =>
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
  await takesTaps(page, pool);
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
    const wrong = page.getByRole("button", { name: "2 the garden" });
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
  const wrong = page.getByRole("button", { name: "2 the garden" });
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
    const choice = page.getByRole("button", { name: "1 the canal" });
    await takesTaps(page, choice);
    await choice.click();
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

    test("a lesson's × and counts are on top, with no bar of the app over them", async ({
      page,
    }) => {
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
      const sheet = page.locator('.k-sheet[data-live="page"]');
      await sheet.getByRole("button", { name: /^Learn( “|$)/ }).click();
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await page.goto("/lesson");
      const end = page.getByRole("button", { name: "Close the lesson" });
      await expect(end).toBeVisible();
      await expect(page.locator(".k-lesson-nums")).toBeVisible();
      // A new route fades in through a view transition, and while it runs the page takes no tap.
      // Going there can change the route twice, and the lesson can show before the second fade ends.
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.matches(":active-view-transition")),
        )
        .toBe(false);
      for (const loc of [end, page.locator(".k-lesson-nums")]) {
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

/**
 * Three kinds of exercise in the demo: a choice, a field, and de or het. The built demo has its words
 * in Anki, so it has no lesson of the day: LessonPage.test.tsx has that one.
 */
async function threeKinds(page: Page): Promise<void> {
  await page.goto("/?demo");
  await page.goto("/practice?words=gracht,brug,schuur&start=1&demo");
  await takesTaps(page, page.locator(".practice-card .ex-choice").first());
}

// `top` is where the task stands. On a computer that is over the sheet's line, which follows the
// window's height.
for (const { width, height, touch, top } of [
  { width: 412, height: 915, touch: true, top: 228 },
  { width: 360, height: 780, touch: true, top: 228 },
  // A low phone needs a part of that room for the result.
  { width: 320, height: 640, touch: true, top: 188 },
  { width: 320, height: 568, touch: true, top: 164 },
  { width: 1440, height: 900, touch: false, top: 311 },
  { width: 1280, height: 800, touch: false, top: 237 },
  { width: 1024, height: 768, touch: false, top: 213 },
  { width: 1440, height: 540, touch: false, top: 113 },
]) {
  test.describe(`a lesson at ${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

    test("each task at the same height, and nothing runs off", async ({ page }) => {
      await movement(page, false);
      await threeKinds(page);
      const card = page.locator(".practice-card");
      const ask = page.locator(".ex-ask");
      for (const said of ["1 of 3", "2 of 3", "3 of 3"]) {
        await expect(place(page)).toHaveAttribute("aria-valuetext", said);
        const { y } = (await ask.boundingBox())!;
        expect(y).toBeCloseTo(top, 0);
        const over = await page.locator(".k-lesson-scroll").evaluate((el) => ({
          x: el.scrollWidth - el.clientWidth,
          top: el.scrollTop,
        }));
        expect(over).toEqual({ x: 0, top: 0 });
        const field = card.locator("input");
        if (await field.count()) {
          await field.fill("brug");
          await field.press("Enter");
        } else await card.locator(".ex-choice").first().click();
        await goOn(page);
        await page.waitForTimeout(350);
      }
    });
  });
}

test.describe("the panel after an answer at 360 x 640", () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

  test("is as high as its words, with Continue under them", async ({ page }) => {
    await movement(page, false);
    await threeKinds(page);
    await page.locator(".ex-choice", { hasText: "garden" }).click();
    const text = page.locator(".k-lesson > .ex-strip .k-result-text");
    const bottom = async () => {
      const b = (await page.locator(".ex-continue").boundingBox())!;
      return b.y + b.height;
    };
    const was = await bottom();
    await text.evaluate((el) => {
      const p = el.appendChild(document.createElement("p"));
      p.textContent = "One more line that explains the answer, and a link to its grammar page.";
    });
    expect(await text.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await expect(text).not.toHaveAttribute("data-more");
    expect(await bottom()).toBeCloseTo(was, 0);
    const top = (await page.locator(".k-lesson > .ex-strip").boundingBox())!.y;
    for (const answer of ["wrong", "right"]) {
      const b = (await page.locator(`[data-result="${answer}"]`).boundingBox())!;
      expect(b.y + b.height, answer).toBeLessThanOrEqual(top);
    }
  });
});

/** 120 letters, the longest sentence that a lesson asks. */
const LONG =
  "Op maandag werk ik in de bibliotheek aan de overkant van het water, omdat het daar altijd rustig is en ook lekker warm.";

for (const { width, height, large } of [
  { width: 412, height: 915, large: false },
  { width: 360, height: 780, large: false },
  { width: 320, height: 640, large: true },
])
  test.describe(`choices at ${width} x ${height}${large ? " with text at 200%" : ""}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    test("56 px or more, 10 px between, and none is cut", async ({ page }) => {
      await movement(page, false);
      await threeKinds(page);
      await page.locator(".ex-prompt").evaluate((el, long) => {
        el.textContent = long;
        // As the card marks a sentence of this length (lessonParts.test.tsx).
        el.setAttribute("data-long", "true");
      }, LONG);
      if (large) await doubleText(page);
      const choices = await page.locator(".ex-choice").all();
      const boxes = await Promise.all(choices.map(async (c) => (await c.boundingBox())!));
      for (const [i, b] of boxes.entries()) {
        expect(b.height).toBeGreaterThanOrEqual(56);
        expect(b.x + b.width).toBeLessThanOrEqual(width - 16);
        if (i) expect(b.y - boxes[i - 1]!.y - boxes[i - 1]!.height).toBeCloseTo(10, 0);
        const cut = await choices[i]!.evaluate((el) => [
          el.scrollWidth > el.clientWidth,
          el.scrollHeight > el.clientHeight,
        ]);
        expect(cut).toEqual([false, false]);
      }
      if (!large) expect(boxes.at(-1)!.y + boxes.at(-1)!.height).toBeLessThanOrEqual(height);
      await page.locator(".ex-choice").first().click();
      await expect(page.locator(".ex-continue")).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".ex-choice--right .ex-mark")).toBeAttached();
    });
  });

for (const { width, height, touch } of [
  { width: 412, height: 915, touch: true },
  { width: 1280, height: 800, touch: false },
])
  test.describe(`the panel after an answer at ${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

    test("a long sentence: both answers are in sight, and the panel scrolls inside itself", async ({
      page,
    }) => {
      await movement(page, false);
      await threeKinds(page);
      await page.locator(".ex-prompt").evaluate((el, long) => (el.textContent = long), LONG);
      await page.locator(".ex-choice", { hasText: "garden" }).click();
      const panel = page.locator(".k-lesson > .ex-strip");
      await panel.locator(".k-result-text").evaluate((el, long) => {
        for (let i = 0; i < 12; i++) {
          const p = el.appendChild(document.createElement("p"));
          p.textContent = long;
        }
      }, LONG);
      const top = (await panel.boundingBox())!.y;
      for (const answer of ["wrong", "right"]) {
        const b = (await page.locator(`[data-result="${answer}"]`).boundingBox())!;
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height, answer).toBeLessThanOrEqual(top);
      }
      const text = await panel
        .locator(".k-result-text")
        .evaluate((el) => [el.scrollHeight > el.clientHeight, el.clientHeight >= 24]);
      expect(text).toEqual([true, true]);
      // The fade that says so.
      await expect(panel.locator(".k-result-text")).toHaveAttribute("data-more");
      await expect(page.locator(".ex-continue")).toBeInViewport({ ratio: 1 });
      expect((await page.locator(".ex-continue").boundingBox())!.height).toBeGreaterThanOrEqual(48);
    });

    test("a miss says that the word comes back, in sight", async ({ page }) => {
      await movement(page, false);
      await threeKinds(page);
      await page.locator(".ex-choice", { hasText: "shed" }).click();
      const line = page.getByText("This word comes back at the end of the lesson.");
      const panel = page.locator(".k-lesson > .ex-strip");
      const [text, said] = [
        (await panel.locator(".k-result-text").boundingBox())!,
        await box(line),
      ];
      expect(said.y + said.height).toBeLessThanOrEqual(text.y + text.height + 1);
      const top = (await panel.boundingBox())!.y;
      for (const b of await Promise.all((await page.locator("[data-result]").all()).map(box))) {
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height).toBeLessThanOrEqual(top);
      }
    });

    test("a second press as the panel arrives does not go on", async ({ page }) => {
      await movement(page, true);
      await threeKinds(page);
      // Pressed by the page itself, so a slow computer does not press after the panel's rest.
      await page.evaluate(() => {
        const watch = new MutationObserver(() => {
          const go = document.querySelector(".ex-continue");
          if (!go) return;
          watch.disconnect();
          go.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
          go.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
          document.body.dataset["pressed"] = "";
        });
        watch.observe(document.body, { subtree: true, childList: true });
      });
      await page.locator(".ex-choice", { hasText: "canal" }).click();
      await expect(page.locator("body[data-pressed]")).toBeAttached();
      await expect(place(page)).toHaveAttribute("aria-valuetext", "1 of 3");
      await goOn(page);
      await expect(place(page)).toHaveAttribute("aria-valuetext", "2 of 3");
    });
  });

test.describe("a lesson with the keyboard open at 412 x 915", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("the field and Check are in view", async ({ page }, info) => {
    await movement(page, false);
    await threeKinds(page);
    await page.locator(".practice-card .ex-choice").first().click();
    await goOn(page);
    const field = page.locator(".practice-card input");
    await expect(field).toBeVisible();
    // What the keyboard leaves of the window, as in ai-error.e2e.ts.
    await page.setViewportSize({ width: 412, height: 520 });
    await field.focus();
    await field.fill("brug");
    for (const part of [field, page.getByRole("button", { name: /^Check/ })]) {
      await expect(part).toBeInViewport({ ratio: 1 });
      const hit = await part.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      expect(hit).toBe(true);
    }
    await still(page, info, "lesson-fill-keyboard");
  });
});

test.describe("the lesson of every kind at 412 x 915", () => {
  test.use({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    isMobile: true,
    permissions: ["microphone"],
  });

  test("each kind starts at the same place and can be finished", async ({ page }) => {
    await movement(page, false);
    await dutchVoice(page);
    await page.goto("/lesson?demo&day=kinds");
    const card = page.locator(".practice-card");
    await expect(card.locator(".ex-ask")).toHaveText("A new word");
    // From here on nothing can be reached, and the lesson still finishes.
    await page.context().route("**/*", (route) => route.abort());
    const steps = kindsSteps(page);
    for (const [task, answer] of steps) {
      const ask = card.locator(".ex-ask");
      await expect(ask).toHaveText(task);
      await finishAll(page);
      expect((await box(ask)).y, task).toBeCloseTo(228, 0);
      await page.waitForTimeout(350);
      await answer();
      if (["A new word", "Match the pairs", "Say this sentence"].includes(task)) continue;
      await goOn(page);
    }
  });
});

test("three pairs on a small computer: the number beside its word, a meaning in the middle of its box", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await movement(page, false);
  await dutchVoice(page);
  await page.goto("/lesson?demo&day=kinds");
  for (const [task, answer] of kindsSteps(page)) {
    await expect(page.locator(".practice-card .ex-ask")).toHaveText(task);
    await page.waitForTimeout(350);
    if (task === "Match the pairs") break;
    await answer();
    if (task !== "A new word") await goOn(page);
  }
  const off = (name: string) =>
    page.getByRole("button", { name }).evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el.lastChild!);
      const inside = text.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return Math.abs(inside.y + inside.height / 2 - (box.y + box.height / 2));
    });
  expect(await off("het huis")).toBeLessThan(3);
  expect(await off("house")).toBeLessThan(3);
});

/** The lesson with one exercise of each kind (`?day=kinds`): each task and how to answer it. */
function kindsSteps(page: Page): [task: string, answer: () => Promise<unknown>][] {
  const card = page.locator(".practice-card");
  const bar = page.getByTestId("lesson-foot");
  const field = card.getByRole("textbox");
  const tile = (name: string) =>
    card.getByRole("group", { name: "Words" }).getByRole("button", { name });
  const check = () => bar.getByRole("button", { name: /^Check/ }).click();
  const tiles = async (...words: string[]) => {
    for (const w of words) await tile(w).click();
    await check();
  };
  const typed = async (text: string) => {
    await expect(field).toBeFocused();
    await field.fill(text);
    await expect(bar.getByRole("button", { name: /^Check/ })).toBeInViewport({ ratio: 1 });
    await field.press("Enter");
  };
  return [
    [
      "A new word",
      async () => {
        await expect(bar.getByRole("button", { name: "I know it" })).toBeVisible();
        await bar.getByRole("button", { name: "I know it" }).click();
        await bar.getByRole("button", { name: "Undo" }).click();
        await bar.getByRole("button", { name: /Got it/ }).click();
      },
    ],
    ["Choose the meaning", () => card.getByRole("button", { name: /bridge/ }).click()],
    ["de or het?", () => card.getByRole("button", { name: /^(1 )?de$/ }).click()],
    [
      "Match the pairs",
      async () => {
        for (const [nl, en] of [
          ["het huis", "house"],
          ["de tuin", "garden"],
          ["de trein", "train"],
        ] as const) {
          await card.getByRole("button", { name: nl, exact: true }).click();
          await card.getByRole("button", { name: en, exact: true }).click();
        }
        await bar.getByRole("button", { name: /^Continue/ }).click();
      },
    ],
    ["Put the words in order", () => tiles("De", "fiets", "is", "rood")],
    ["Type the missing word", () => typed("brug")],
    ["Write what you hear", () => typed("het huis")],
    ["Put what you hear in order", () => tiles("De", "trein", "komt", "zo.")],
    ["Write your own sentence", () => typed("Mijn reis was lang.")],
    [
      "Say this sentence",
      async () => {
        const talk = bar.getByRole("button", { name: "Hold to speak" });
        await expect(talk).toBeInViewport({ ratio: 1 });
        await expect(bar.getByRole("button", { name: "Skip" })).toBeInViewport({ ratio: 1 });
        await bar.getByRole("button", { name: /talk now/ }).click();
      },
    ],
  ];
}

test("a day's end: the second lesson starts from the first one's end (412)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await movement(page, false);
  await dutchVoice(page);
  await page.goto("/lesson?demo&day=kinds");
  const done = page.getByRole("heading", { level: 1, name: /^Lesson \d+ of \d+ is done$/ });
  const lesson = async () => {
    for (const [task, answer] of kindsSteps(page)) {
      await expect(page.locator(".practice-card .ex-ask")).toHaveText(task);
      await finishAll(page);
      await page.waitForTimeout(350);
      await answer();
      if (!["A new word", "Match the pairs", "Say this sentence"].includes(task)) await goOn(page);
    }
    // One word was missed and comes back.
    const again = page.getByRole("button", { name: /^(1 )?reis$/ });
    await expect(again.or(done)).toBeVisible();
    if (await again.isVisible()) {
      await page.waitForTimeout(350);
      await again.click();
      await goOn(page);
    }
    await expect(done).toBeFocused();
  };
  await lesson();
  const next = page.getByRole("link", { name: /^Next lesson/ });
  await expect(next).toHaveClass(/k-btn--primary/);
  await expect(page.getByRole("link", { name: "Stop here" })).toHaveClass(/k-btn--secondary/);
  await page.waitForTimeout(350);
  await next.click();
  await expect(done).toHaveCount(0);
  await lesson();
  await expect(page.getByRole("link", { name: /^(Stop here|Back to Today)/ })).toBeVisible();
});

/* ---------- Around the end of a lesson ---------- */

for (const size of [
  { width: 412, height: 915 },
  { width: 915, height: 412 },
  { width: 412, height: 520 },
]) {
  test.describe(`the new version notice at ${size.width} x ${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });

    test("stands above the lesson's button", async ({ page }) => {
      await movement(page, false);
      await threeKinds(page);
      await page.locator(".practice-card .ex-choice").first().click();
      await expect(page.locator(".k-lesson > .ex-strip")).toBeVisible();
      await finishAll(page);
      // The notice comes with a new build only, so its box is put in by hand.
      const over = await page.evaluate(() => {
        const note = document.body.appendChild(document.createElement("div"));
        note.className = "pwa-update";
        note.textContent = "A new version is ready";
        const go = document.querySelector(".ex-continue")!.getBoundingClientRect();
        return note.getBoundingClientRect().bottom - go.top;
      });
      expect(over).toBeLessThanOrEqual(0);
    });
  });
}

for (const [title, stacked] of [
  ["Word order", false],
  ["Separable verbs in the perfect tense and after modal verbs", true],
] as const) {
  test(`the end of a topic, buttons ${stacked ? "under each other" : "side by side"}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    await movement(page, false);
    await page.goto("/lesson?demo&day=kinds");
    await expect(page.locator(".practice-card .ex-ask")).toBeVisible();
    // The end's own styles are there now; the two buttons with a title of this length.
    const [again, back, row] = await page.evaluate(
      ([name, under]) => {
        const host = document.body.appendChild(document.createElement("div"));
        // The filled button comes first in the page when the two stand under each other.
        const ghost = `<button class="k-btn k-btn--secondary k-btn--lg">Practice again</button>`;
        const filled = `<a class="k-btn k-btn--primary k-btn--lg">Back to ${name}</a>`;
        host.innerHTML = `<div class="ld" style="width:380px"><div class="ld-acts ld-acts-topic">
        ${under ? filled + ghost : ghost + filled}</div></div>`;
        return ["button", "a", ".ld-acts"].map((of) =>
          host.querySelector(of)!.getBoundingClientRect().toJSON(),
        );
      },
      [title, stacked] as const,
    );
    if (stacked) {
      expect(back!.bottom).toBeLessThanOrEqual(again!.top);
      expect(back!.width).toBe(row!.width);
      expect(again!.width).toBe(row!.width);
    } else expect(back!.top).toBe(again!.top);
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

test("the answered card keeps its size as it flies away", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const frame = await openFrame(page, "Review, the answer");
  const sizes = await frame.evaluate((el) => {
    const card = el.querySelector<HTMLElement>('[data-swipe-card="xy"]')!;
    const of = (c: HTMLElement) => [c.offsetWidth, c.offsetHeight, getComputedStyle(c).fontSize];
    const before = of(card);
    el.querySelector<HTMLElement>(".k-rate")!.click();
    return { before, copy: of(document.querySelector<HTMLElement>(".k-swipe-copy")!) };
  });
  expect(sizes.copy).toEqual(sizes.before);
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
    // The sheet is light green too. A muted line is added, since a sheet may hold one.
    const sheet = await page.locator(".k-result").evaluate(SHEET_COLORS);
    expect(sheet.own).toEqual(sheet.green);
    for (const ratio of sheet.texts) expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(sheet.button).toBeGreaterThanOrEqual(3);
    const wrong = await fill("A wrong answer");
    expect(wrong.fill).toBe(wrong.amber);
    const plain = await page.locator(".k-result").evaluate(SHEET_COLORS);
    expect(plain.own).toEqual(plain.plain);
  });

/**
 * In the page: the sheet's own colors, the ones after a right answer and the plain ones, the
 * contrast of each of its texts, and of its button against the sheet.
 */
function SHEET_COLORS(sheet: Element) {
  const muted = sheet.querySelector(".k-result-text")!.appendChild(document.createElement("p"));
  muted.className = "k-hint";
  muted.textContent = "muted";
  const probe = sheet.appendChild(document.createElement("i"));
  const colors = (background: string, edge: string) => {
    probe.style.cssText = `background: ${background}; border-top: 1px solid ${edge}`;
    const s = getComputedStyle(probe);
    return [s.backgroundColor, s.borderTopColor];
  };
  const green = colors(
    "color-mix(in srgb, var(--success) 14%, var(--surface-2))",
    "color-mix(in srgb, var(--success) 45%, var(--line-strong))",
  );
  const plain = colors("var(--surface-2)", "var(--line-strong)");
  probe.remove();
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const light = (color: string) => {
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const style = getComputedStyle(sheet);
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const button = sheet.querySelector(".k-btn--primary")!;
  const fill = getComputedStyle(button).backgroundColor;
  const texts = [...sheet.querySelectorAll(".k-result-text *")].map((el) =>
    ratio(getComputedStyle(el).color, style.backgroundColor),
  );
  texts.push(ratio(getComputedStyle(button).color, fill));
  const own = [style.backgroundColor, style.borderTopColor];
  const sides = [style.borderRightColor, style.borderBottomColor, style.borderLeftColor];
  muted.remove();
  return { own, green, plain, sides, texts, button: ratio(fill, style.backgroundColor) };
}

test("the frame: on a computer the green sheet's edge is green all round", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFrame(page, "A right answer");
  const sheet = await page.locator(".k-result").evaluate(SHEET_COLORS);
  expect(sheet.sides).toEqual([sheet.green[1], sheet.green[1], sheet.green[1]]);
});

test("a disabled row's arrow does not move under the mouse", async ({ page }) => {
  await openFrame(page, "A task");
  await page.keyboard.press("Escape");
  const rows = page.locator("button.k-rowlink");
  const off = rows.and(page.locator("[aria-disabled]:not([aria-busy])"));
  await off.first().hover();
  await finishAll(page);
  await expect(off.first().locator(".k-row-go")).toHaveCSS("transform", "none");
  const on = rows.and(page.locator(":not([aria-disabled])")).filter({ has: page.locator("svg") });
  await on.first().hover();
  await finishAll(page);
  await expect(on.first().locator(".k-row-go")).not.toHaveCSS("transform", "none");
});

/** The frame's scroll, in px from its top. */
const scrolled = (frame: Locator) =>
  frame.locator(".k-lesson-scroll").evaluate((el) => el.scrollTop);
const toEnd = (frame: Locator) =>
  frame.locator(".k-lesson-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));

/** A swipe with the mouse, far enough to decide. */
async function swipeRight(page: Page, frame: Locator) {
  const at = await box(frame.locator(".k-lesson-scroll"));
  const [x, y] = [at.x + at.width / 2 - 60, at.y + at.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 150, y, { steps: 6 });
  await page.mouse.up();
}

for (const { width, height, large } of [
  { width: 412, height: 915, large: false },
  { width: 320, height: 640, large: true },
])
  test(`the next card starts at its top, and an answer moves nothing (${width})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const frame = await openFrame(page, "Review, a card");
    if (large) await doubleText(page);
    else await page.addStyleTag({ content: "[data-swipe-card='xy'] { min-height: 1400px }" });
    const card = frame.locator("[data-swipe-card]");
    const next = async (act: () => Promise<void>) => {
      await page.waitForTimeout(350);
      await act();
      await expect(frame.locator("[data-answer]")).toHaveCount(0);
      await expect(card).toHaveCSS("transform", "none");
      expect(await scrolled(frame)).toBe(0);
    };

    await toEnd(frame);
    const before = await scrolled(frame);
    expect(before).toBeGreaterThan(40);
    await page.waitForTimeout(350);
    await frame.getByRole("button", { name: /Show answer/ }).click();
    await expect(frame.locator("[data-answer]")).toBeAttached();
    expect(await scrolled(frame)).toBe(before);
    await next(() => frame.getByRole("button", { name: /^Good/ }).click());

    // A swipe on the question: `held` is false before and after it.
    await toEnd(frame);
    expect(await scrolled(frame)).toBeGreaterThan(40);
    await next(() => swipeRight(page, frame));
  });

test("a result sheet that opens does not move the task (320, 200%)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const frame = await openFrame(page, "A task");
  await doubleText(page);
  await toEnd(frame);
  const before = await scrolled(frame);
  expect(before).toBeGreaterThan(40);
  await page.waitForTimeout(350);
  await frame.getByRole("button", { name: /Check/ }).click();
  await expect(frame.locator(".k-result")).toBeVisible();
  await finishAll(page);
  expect(await scrolled(frame)).toBe(before);
});

for (const { width, height } of [
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
])
  test(`the answered card flies off over the frame (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const frame = await openFrame(page, "Review, the answer");
    // The copy takes no press and is inert, so it is made findable as it comes onto the page.
    await page.evaluate(() => {
      const w = window as unknown as { __onTop?: boolean };
      new MutationObserver((_, seen) => {
        const copy = document.querySelector<HTMLElement>(".k-swipe-copy");
        if (!copy) return;
        seen.disconnect();
        copy.inert = false;
        copy.style.pointerEvents = "auto";
        const r = copy.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        w.__onTop = copy.contains(hit);
      }).observe(document.body, { childList: true, subtree: true });
    });
    await swipeRight(page, frame);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __onTop?: boolean }).__onTop))
      .toBe(true);
  });

test("with no frame a flying card keeps its place under the tabs", async ({ page }) => {
  await openFrame(page, "A task");
  await page.keyboard.press("Escape");
  const layer = await page.evaluate(() => {
    const copy = document.body.appendChild(document.createElement("div"));
    copy.className = "k-swipe-copy";
    const at = getComputedStyle(copy).zIndex;
    copy.remove();
    return at;
  });
  expect(layer).toBe("auto");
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

const REVIEW_FRAMES = FRAMES.filter((f) => [412, 1440].includes(f.width) && f.height > 800);

for (const { width, height, touch } of REVIEW_FRAMES) {
  test.describe(`Review's card at ${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

    test("the question stays when the answer comes, and the next card is in the middle", async ({
      page,
    }) => {
      const frame = await openFrame(page, "Review, a card");
      const card = frame.locator("[data-swipe-card]");
      const room = await box(frame.locator(".k-lesson-body"));
      const middle = (b: { y: number; height: number }) => b.y + b.height / 2;
      const question = await box(card);
      expect(middle(question)).toBeCloseTo(middle(room), 0);
      await page.waitForTimeout(350);
      await frame.getByRole("button", { name: /Show answer/ }).click();
      await expect(frame.locator("[data-answer]")).toBeVisible();
      const answer = await box(card);
      expect(answer.height).toBeGreaterThan(question.height + 40);
      expect(Math.abs(answer.y - question.y)).toBeLessThanOrEqual(0.5);

      await page.waitForTimeout(350);
      await frame.getByRole("button", { name: /^Good/ }).click();
      await expect(frame.locator("[data-answer]")).toHaveCount(0);
      // It rises to its place first.
      await expect(card).toHaveCSS("transform", "none");
      const next = await box(card);
      expect(middle(next)).toBeCloseTo(middle(await box(frame.locator(".k-lesson-body"))), 0);
    });

    test("a dragged card makes nothing scroll or grow", async ({ page }) => {
      const frame = await openFrame(page, "Review, the answer");
      const card = frame.locator("[data-swipe-card]");
      const at = await box(card);
      await page.mouse.move(at.x + 20, at.y + 20);
      await page.mouse.down();
      for (const [x, y] of [
        [200, 0],
        [width, 0],
        [0, 500],
        [0, height],
      ] as const) {
        await page.mouse.move(at.x + 20 + x, at.y + 20 + y, { steps: 4 });
        expect(await card.evaluate((el) => el.style.transform)).not.toBe("");
        const grown = await frame.evaluate((el) =>
          [document.documentElement, el, el.querySelector(".k-lesson-scroll")!].map((n) => [
            n.scrollWidth - n.clientWidth,
            n.scrollHeight - n.clientHeight,
          ]),
        );
        expect(grown.slice(1)).toEqual([
          [0, 0],
          [0, 0],
        ]);
        expect(grown[0]![0]).toBe(0);
      }
      await page.mouse.move(at.x + 20, at.y + 20);
      await page.mouse.up();
    });
  });
}

test.describe("Review's card in little room", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("an answer that does not fit under the question moves the card up just enough", async ({
    page,
  }) => {
    const frame = await openFrame(page, "Review, a card");
    const question = await box(frame.locator("[data-swipe-card]"));
    await page.waitForTimeout(350);
    await frame.getByRole("button", { name: /Show answer/ }).click();
    await expect(frame.locator("[data-answer]")).toBeVisible();
    const card = await box(frame.locator("[data-swipe-card]"));
    const room = await box(frame.locator(".k-lesson-body"));
    expect(card.y).toBeLessThan(question.y);
    expect(card.y).toBeGreaterThan(room.y);
    expect(card.y + card.height).toBeCloseTo(room.y + room.height, 0);
  });

  test("a finger swipes and scrolls nothing, and scrolls a card that is too long", async ({
    page,
  }) => {
    const frame = await openFrame(page, "Review, the answer");
    const scroll = frame.locator(".k-lesson-scroll");
    const card = frame.locator("[data-swipe-card]");
    for (const l of [frame, scroll, card]) await expect(l).toHaveCSS("touch-action", "none");
    await doubleText(page);
    for (const l of [scroll, card]) await expect(l).toHaveCSS("touch-action", "pan-y");
    const cdp = await page.context().newCDPSession(page);
    const at = await box(scroll);
    const from = Math.round(at.y + at.height - 40);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x: 160, y }],
      });
    await touch("touchStart", from);
    for (let d = 10; d <= 150; d += 10) await touch("touchMove", from - d);
    await touch("touchEnd");
    expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(40);
    await expect(card).toBeVisible();
  });
});

test("in forced colors the answer that the card leans to is still marked", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  const frame = await openFrame(page, "Review, the answer");
  await page.keyboard.press("Escape");
  await expect(frame).toHaveCount(0);
  const colors = await page.locator(".k-rate[data-lean]").evaluate((el) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.cssText = "forced-color-adjust: none; color: HighlightText; background: Highlight";
    const of = (n: Element) => [getComputedStyle(n).backgroundColor, getComputedStyle(n).color];
    const all = { own: of(el), system: of(probe), adjust: getComputedStyle(el).forcedColorAdjust };
    probe.remove();
    return all;
  });
  expect(colors.adjust).toBe("none");
  expect(colors.own).toEqual(colors.system);
});

test("a meter has the full width of a plain block", async ({ page }) => {
  await openFrame(page, "A task");
  const meter = page.getByRole("meter", { name: "Adjective endings" });
  const { width, height } = await box(meter);
  expect([width, height]).toEqual([300, 4]);
});

/** Text at twice its size from the start, as a phone's own setting makes it. */
const bigText = (page: Page) =>
  page.route("**/*.css", async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    const twice = css.replace(
      /(font(?:-size)?:[^;}]*?)(\d*\.?\d+)px/g,
      (_, a, n) => `${a}${2 * n}px`,
    );
    await route.fulfill({ response, body: twice });
  });

test.describe("the word card over a lesson on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, serviceWorkers: "block" });

  /** The card of the last word of the result. Gives where the lesson stood before it. */
  async function openCard(page: Page) {
    await page.goto("/?demo");
    await page.goto("/practice?words=gracht&start=1&demo");
    // A miss: only then the Dutch stands in the panel (L34).
    const answer = page.locator(".practice-card .ex-choice").nth(1);
    await takesTaps(page, answer);
    await answer.tap();
    // At its own place: a tap by locator would scroll the lesson first.
    const word = page.locator(WORD);
    await expect.poll(() => inSight(word)).toBe(true);
    // The panel takes no press in its first 400 ms.
    await page.waitForTimeout(450);
    const { x, y, width, height } = await box(word);
    const stood = await top(page);
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await expect(page.locator('.k-sheet[data-size="peek"]:not([data-moving])')).toBeVisible();
    return stood;
  }
  const x = (page: Page) => page.getByRole("button", { name: "Close the lesson" });
  const top = (page: Page) => page.locator(".k-lesson-scroll").evaluate((el) => el.scrollTop);
  /** Over the card, with the part whole and nothing on it. */
  const inSight = (part: Locator) =>
    part.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + 2, r.bottom - 2].every((y) => {
        const at = document.elementFromPoint(r.x + r.width / 2, y);
        return !!at && (el.contains(at) || at.contains(el));
      });
    });

  for (const big of [false, true])
    test.describe(big ? "915 x 412, text at 200%" : "915 x 412", () => {
      test.use({ viewport: { width: 915, height: 412 } });
      test("after the card closes the lesson stands where it stood", async ({ page }) => {
        if (big) await bigText(page);
        const stood = await openCard(page);
        await expect.poll(() => top(page)).toBeGreaterThan(0);
        await page.keyboard.press("Escape");
        await expect(page.locator(".k-sheet")).toHaveCount(0);
        await expect.poll(() => top(page)).toBe(stood);
        await expect(x(page)).toBeInViewport({ ratio: 1 });
      });
    });

  test.describe("412 x 915", () => {
    test.use({ viewport: { width: 412, height: 915 } });
    test("turned with the card open, the question and the word stay in sight", async ({ page }) => {
      await openCard(page);
      const parts = [".ex-prompt", WORD];
      for (const [width, height] of [
        [915, 412],
        [412, 915],
      ] as const) {
        await page.setViewportSize({ width, height });
        for (const part of parts)
          await expect.poll(() => inSight(page.locator(part).first()), part).toBe(true);
      }
      await expect(x(page)).toBeInViewport({ ratio: 1 });
    });

    test("with text at 200% the peek shows the word, its meaning and Word details", async ({
      page,
    }) => {
      await bigText(page);
      await openCard(page);
      const card = page.locator(".k-sheet .k-wc");
      for (const part of [
        card.locator("h2").first(),
        card.locator(".card-meaning").first(),
        card.getByRole("button", { name: "Word details" }),
      ]) {
        await expect(part).toBeInViewport({ ratio: 1 });
        expect(await inSight(part)).toBe(true);
      }
    });
  });
});

test.describe("a tapped word in the result", () => {
  for (const [width, height, as] of [
    [412, 915, "sheet"],
    [915, 412, "sheet"],
    [800, 1000, "panel"],
  ] as const)
    test.describe(`${width} x ${height}`, () => {
      test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

      test(`the card is a ${as}, and the question and the word stay in sight`, async ({ page }) => {
        await page.goto("/?demo");
        await page.goto("/practice?words=gracht&start=1&demo");
        // A miss: only then the Dutch stands in the panel (L34).
        const answer = page.locator(".practice-card .ex-choice").nth(1);
        await takesTaps(page, answer);
        await answer.tap();
        // The panel takes no press in its first 400 ms.
        await expect(page.locator(".k-lesson > .ex-strip")).toBeVisible();
        await page.waitForTimeout(450);
        const word = page.locator(WORD);
        const card = page.locator(as === "sheet" ? ".k-sheet .k-wc" : ".inspector-panel .k-wc");
        const seen = (part: Locator) =>
          part.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [r.top + 2, r.bottom - 2].every((y) => {
              const at = document.elementFromPoint(r.x + r.width / 2, y);
              return !!at && (el.contains(at) || at.contains(el));
            });
          });
        const lesson = page.locator(".k-lesson");
        const end = () =>
          page.locator(".ex-strip").evaluate((el) => el.getBoundingClientRect().bottom);
        const rests = await end();
        for (const close of ["Esc", "×"]) {
          await word.tap();
          await expect(card).toBeVisible();
          for (const part of [page.locator(".ex-prompt").first(), word]) {
            await expect.poll(() => seen(part)).toBe(true);
            await expect(part).toBeInViewport({ ratio: 1 });
          }
          const x = card.getByRole("button", { name: "Close" });
          await expect(x).toBeInViewport({ ratio: 1 });
          if (close === "Esc") await page.keyboard.press("Escape");
          else await x.tap();
          await expect(card).toBeHidden();
          await expect(lesson).toBeVisible();
          await expect(page.locator(".ex-continue")).toBeInViewport({ ratio: 1 });
          await expect.poll(end).toBeCloseTo(rests, 0);
        }
        await word.tap();
        await expect(card).toBeVisible();
        await page.locator(".ex-continue").tap();
        await expect(card).toBeHidden();
        await expect(page.locator(".ex-strip")).toHaveCount(0);
      });
    });
});

for (const [width, height] of [
  [740, 360],
  [915, 412],
] as const)
  test.describe(`the panel after a miss on a phone on its side, ${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    /** Every part is whole on the screen, and the ones of the exercise stand over the panel. */
    async function allInSight(page: Page, exercise: string[]) {
      const panel = page.locator(".k-lesson > .ex-strip");
      await expect(panel).toBeVisible();
      const top = (await box(panel)).y;
      for (const part of exercise)
        for (const one of await page.locator(part).all()) {
          const b = await box(one);
          expect(b.y, part).toBeGreaterThanOrEqual(0);
          expect(b.y + b.height, part).toBeLessThanOrEqual(top);
        }
      await expect(page.getByRole("button", { name: "Close the lesson" })).toBeInViewport({
        ratio: 1,
      });
      await expect(page.locator(".ex-continue")).toBeInViewport({ ratio: 1 });
    }

    test("the word asked and both answers stand over it, with × and Continue", async ({ page }) => {
      await movement(page, false);
      await page.goto("/?demo");
      await page.goto("/practice?words=gracht&start=1&demo");
      // The answer in the row under the right one.
      const last = page.locator(".practice-card .ex-choice").last();
      await takesTaps(page, last);
      await last.tap();
      await allInSight(page, [".ex-prompt", "[data-result]"]);
    });

    test("the word card shows the word's meaning as it opens", async ({ page }) => {
      await movement(page, false);
      await page.goto("/?demo");
      await page.goto("/practice?words=gracht&start=1&demo");
      const last = page.locator(".practice-card .ex-choice").last();
      await takesTaps(page, last);
      await last.tap();
      const word = page.locator(".ex-strip [data-word]").last();
      await expect(word).toBeVisible();
      await page.waitForTimeout(450);
      await word.tap();
      const sheet = page.locator('.k-sheet[data-size="peek"]:not([data-moving])');
      const meaning = sheet.locator(".card-meaning").first();
      await expect(meaning).toHaveText("canal");
      const { y, height: tall } = await box(meaning);
      expect(y + tall).toBeLessThanOrEqual((await box(sheet.locator(".k-card-foot"))).y);
    });

    test("a typed miss: the sentence, × and Continue", async ({ page }) => {
      await movement(page, false);
      await page.goto("/?demo");
      await page.goto("/practice?words=brug&start=1&demo");
      const field = page.getByRole("textbox", { name: "The missing word" });
      await takesTaps(page, field);
      await field.fill("brig");
      await page.keyboard.press("Enter");
      await allInSight(page, [".ex-prompt"]);
    });
  });

test.describe("the movement of an answer (412)", () => {
  test.use({ viewport: { width: 412, height: 915 } });

  test("right: the ring and five sparks play once", async ({ page }) => {
    await movement(page, true);
    await threeKinds(page);
    await finishAll(page);
    const moved = await animationsDuring(page, ".ex-choices", 700, () =>
      page.locator(".ex-choice", { hasText: "canal" }).click(),
    );
    expect(moved.filter((m) => /ring|spark|mark|bounce|shake/.test(m)).sort()).toEqual(
      [
        ": ex-spark-fade",
        ": ex-spark-fly",
        "[object SVGAnimatedString]: ex-mark-draw",
        "ex-choice ex-choice--right: ex-ring",
      ].sort(),
    );
    const running = () =>
      page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
    await expect.poll(running).toBe(0);
    for (const i of await page.locator(".ex-sparks i").all())
      await expect(i).toHaveCSS("opacity", "0");
  });

  test("Continue in the middle of it leaves nothing behind", async ({ page }) => {
    await movement(page, true);
    await threeKinds(page);
    await page.locator(".ex-choice", { hasText: "canal" }).click();
    await expect(page.locator(".ex-sparks i")).toHaveCount(5);
    // The result takes no key in its first 400 ms.
    await page.waitForTimeout(420);
    await page.keyboard.press("Enter");
    await expect(place(page)).toHaveAttribute("aria-valuetext", "2 of 3");
    await expect(page.locator(".ex-sparks, .ex-choice--right")).toHaveCount(0);
  });
});

for (const { width, height } of [
  { width: 360, height: 640 },
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
])
  test.describe(`a small link as the panel's last line at ${width} x ${height}`, () => {
    test.use({ viewport: { width, height } });

    test("no fade and nothing to scroll", async ({ page }) => {
      await movement(page, false);
      // "brug" is typed into a sentence, so a right answer offers another one.
      await page.goto("/?demo");
      await page.goto("/practice?words=brug&start=1&demo");
      const field = page.locator(".practice-card input");
      await expect(field).toBeVisible({ timeout: 20_000 });
      await field.fill("brug");
      await field.press("Enter");
      const text = page.locator(".k-lesson > .ex-strip .k-result-text");
      const spare = () => text.evaluate((el) => el.scrollHeight - el.clientHeight);
      await expect(page.getByRole("button", { name: "Another example" })).toBeVisible();
      expect(await spare()).toBeLessThanOrEqual(1);
      await expect(text).not.toHaveAttribute("data-more");
      // "More about [topic]" is the same link, and it can stand last too.
      await text.evaluate((el) => {
        el.lastElementChild!.querySelector("button")!.textContent = "More about word order";
        el.appendChild(el.lastElementChild!.cloneNode(true));
      });
      expect(await spare()).toBeLessThanOrEqual(1);
      await expect(text).not.toHaveAttribute("data-more");
    });
  });
