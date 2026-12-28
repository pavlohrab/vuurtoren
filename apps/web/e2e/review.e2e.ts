/** Review's browser tests. */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { finishAll, still, cardTransform, PAST_ARMING } from "./motionStills.js";
import { withInsets } from "./phoneSupport.js";
import { swipe } from "./reader.js";

/** Review's first card in the demo, after the page's own transition has ended. */
async function demoReview(page: Page): Promise<Locator> {
  await page.goto("/?demo");
  await expect(page.getByText("Demo data")).toBeVisible();
  await page.goto("/review?day=normal");
  // Not the thrown copy, which keeps the card's classes while it flies.
  const card = page.locator(".review-card:not(.k-swipe-copy)");
  await expect(card).toBeVisible();
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  await finishAll(page);
  return card;
}

/** The numbers in an inline transform: translate x and y, and scale (1 when there is none). */
function transformParts(t: string): { x: number; y: number; scale: number } {
  const tr = /translate\(([-\d.e]+)px(?:,\s*([-\d.e]+)px)?\)/.exec(t);
  const sc = /scale\(([-\d.e]+)\)/.exec(t);
  return { x: Number(tr?.[1] ?? 0), y: Number(tr?.[2] ?? 0), scale: Number(sc?.[1] ?? 1) };
}

/** The first thrown copy that lands in Review's frame while `act` runs, with its animation. */
async function nextCopy(
  page: Page,
  act: () => Promise<void>,
): Promise<{
  keyframes: { transform?: string; opacity?: number | string }[];
  duration: number;
  easing: string;
  lean: string | null;
  inFrame: boolean;
}> {
  const seen = page.evaluate(
    () =>
      new Promise<{
        keyframes: { transform?: string; opacity?: number | string }[];
        duration: number;
        easing: string;
        lean: string | null;
        inFrame: boolean;
      }>((done) => {
        const frame = document.querySelector(".k-lesson")!;
        const watch = new MutationObserver(() => {
          const copy = frame.querySelector(":scope > .k-swipe-copy");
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
            inFrame: copy.parentElement === frame,
          });
        });
        watch.observe(frame, { childList: true });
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
  expect(flick.inFrame).toBe(true);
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

test.describe("Review on a phone 412x915", () => {
  test.use({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });

  test("a swipe down answers Hard; the top edge, a short drag and a long card's scroll do not", async ({
    page,
  }) => {
    await withInsets(page);
    await page.goto("/?demo");
    await expect(page.getByText("Demo data")).toBeVisible();
    await page.goto("/review?day=normal");
    // Not the thrown copy, which keeps the card's classes while it flies.
    const card = page.locator(".review-card:not(.k-swipe-copy)");
    const word = card.locator(".review-word");
    const counts = page.getByRole("status").filter({ hasText: "to go" });
    // Nothing answered yet: the count of 0 is left out.
    await expect(counts).toHaveText(/^\d+ cards to go$/);
    // No help line: the answer buttons carry the arrows of their swipes.
    await expect(page.getByText(/^Swipe:/)).toHaveCount(0);
    const first = await word.textContent();
    // Let the page transition end: during it the page itself takes every touch.
    await page.waitForTimeout(600);
    const box = (await card.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    // From the top edge, just under the 32 px status bar: the system's (the notification shade).
    await swipe(page, [x, 40], [x, 400]);
    // A short slow drag springs back.
    await swipe(page, [x, y], [x, y + 40], { pause: 80 });
    await page.waitForTimeout(400);
    await expect(counts).toHaveText(/^\d+ cards to go$/);
    await expect(word).toHaveText(first!);

    // Held down past the threshold, the card shows Hard; let go, it flies down.
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ty?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          ty === undefined ? [] : [{ x, y: ty, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
      });
    await touch("touchStart", y);
    for (let i = 1; i <= 6; i++) await touch("touchMove", y + 25 * i);
    await expect(card).toHaveAttribute("data-swipe", "down");
    await touch("touchEnd");
    await cdp.detach();
    await expect(counts).toHaveText(/^1 answered/);
    await expect(word).not.toHaveText(first!);

    // A card longer than the room makes the frame scroll, up and down, and answers nothing.
    await card.locator(".review-sentence").evaluate((el) => {
      el.textContent = "Ik ga met de fiets naar mijn werk. ".repeat(80);
    });
    const scroller = page.locator(".k-lesson-scroll");
    await expect(scroller).toHaveAttribute("data-long", "");
    const top = () => scroller.evaluate((el) => el.scrollTop);
    await swipe(page, [x, y + 200], [x, y - 200], { pause: 30 });
    await expect.poll(top).toBeGreaterThan(100);
    const scrolled = await top();
    await swipe(page, [x, y - 200], [x, y + 100], { pause: 30 });
    await expect.poll(top).toBeLessThan(scrolled);
    await page.waitForTimeout(400);
    await expect(counts).toHaveText(/^1 answered/);
    await expect(card).not.toHaveAttribute("data-swipe");
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`each answer has its own color and its word (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await demoReview(page);
    await page.keyboard.press("Space");
    const ratings = page.getByRole("group", { name: "How well did you know it?" });
    const colors: string[] = [];
    for (const word of ["Again", "Hard", "Good", "Easy"]) {
      const label = ratings.getByRole("button", { name: new RegExp(`^(\\d )?${word}`) });
      await expect(label.getByText(word)).toBeVisible();
      colors.push(await label.getByText(word).evaluate((el) => getComputedStyle(el).color));
    }
    expect(new Set(colors).size).toBe(4);
  });
}

test.describe("Review's swipe on the front, 412x915", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("a swipe right before the answer shows answers Good, once", async ({ page }) => {
    const card = await demoReview(page);
    const answered = page.getByRole("status").filter({ hasText: "answered" });
    await page.waitForTimeout(600);
    const box = (await card.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const flown = nextCopy(page, () => swipe(page, [x - 60, y], [x + 120, y], { pause: 10 }));
    // A copy thrown to the right is Good.
    expect((await flown).keyframes.at(-1)!.transform).toMatch(/^translate\(\d+/);
    await expect(answered).toHaveText(/1 answered/);
    await page.waitForTimeout(600);
    await expect(answered).toHaveText(/1 answered/);
  });
});

/** Twice the text, as Android's font setting does to the px sizes. */
const doubleText = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".k-lesson, .k-lesson *")];
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 2}px`, "important"));
  });

for (const theme of ["light", "dark"] as const)
  test.describe(`the time under each answer on a small phone (${theme})`, () => {
    test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, colorScheme: theme });

    test("is short, and fits with 200% text", async ({ page }) => {
      await demoReview(page);
      await page.getByRole("button", { name: /^Show answer/ }).click();
      const times = page.locator(".k-rate-interval");
      await expect(times.first()).toHaveText("10 min");
      for (const text of ["", "200%"]) {
        if (text) await doubleText(page);
        for (const time of await times.all()) {
          await expect(time).toHaveText(/^\d+ (min|days?)$/);
          const [lines, fits] = await time.evaluate((el) => {
            const own = el.getBoundingClientRect();
            const button = el.closest("button")!.getBoundingClientRect();
            const lines = own.height / parseFloat(getComputedStyle(el).lineHeight);
            return [Math.round(lines), own.left >= button.left && own.right <= button.right];
          });
          expect([lines, fits], text).toEqual([1, true]);
        }
      }
    });
  });

/** From here on each call of the demo's services (40 ms) takes 700 ms, a save too. */
const slowSaves = (page: Page) =>
  page.evaluate(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = ((fn: () => void, ms?: number) =>
      real(fn, ms === 40 ? 700 : ms)) as typeof window.setTimeout;
  });

test.describe("Fast answers with slow saves, 412x915", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  for (const by of ["keys", "swipes"] as const) {
    test(`three fast ${by} answer three cards`, async ({ page }) => {
      const card = await demoReview(page);
      const counts = page.getByRole("status").filter({ hasText: "to go" });
      await page.waitForTimeout(600);
      const toGo = Number(/(\d+) cards? to go/.exec((await counts.textContent())!)![1]);
      const box = (await card.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await slowSaves(page);
      // The whole front: not every card of the demo has its word on a line of its own.
      const seen: string[] = [];
      for (let i = 0; i < 3; i++) {
        seen.push((await card.innerText())!);
        if (by === "keys") {
          await page.keyboard.press("Space");
          await page.keyboard.press("4");
        } else await swipe(page, [x - 60, y], [x + 120, y], { pause: 10 });
        await expect(card).not.toHaveText(seen[i]!, { timeout: 500, useInnerText: true });
      }
      expect(new Set(seen).size).toBe(3);
      const next = (await card.innerText())!;
      expect(seen).not.toContain(next);
      // The counts are said once all three are saved, and the card on screen has stayed.
      await expect(counts).toHaveText(new RegExp(`^3 answered, (.*, )?${toGo - 3} cards? to go$`));
      await expect(card).toHaveText(next, { useInnerText: true });
      // Undo steps back through them.
      await page.getByRole("button", { name: /Undo/ }).tap();
      await expect(card).toHaveText(seen[2]!, { useInnerText: true });
    });
  }
});

test.describe("Review's frame on a phone", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("three fast swipes all count", async ({ page }) => {
    const card = await demoReview(page);
    await page.waitForTimeout(600);
    const box = (await card.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    // Each starts where the last one did, 0, 30 and 60 ms after the one before.
    for (const wait of [0, 30, 60]) {
      await page.waitForTimeout(wait);
      await swipe(page, [x - 60, y], [x + 120, y], { pause: 10 });
    }
    await expect(page.getByRole("status").filter({ hasText: "to go" })).toHaveText(/^3 answered/);
  });

  test("at 200% text a long card scrolls in the frame, the next one starts at its top", async ({
    page,
  }) => {
    const card = await demoReview(page);
    await doubleText(page);
    await card.locator(".review-sentence").evaluate((el) => {
      el.textContent = "Ik ga met de fiets naar mijn werk. ".repeat(60);
    });
    const scroller = page.locator(".k-lesson-scroll");
    await expect(scroller).toHaveAttribute("data-long", "");
    await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const show = page.getByRole("button", { name: "Show answer" });
    await expect(show).toBeInViewport({ ratio: 1 });
    await show.tap();
    const ratings = page.getByRole("group", { name: "How well did you know it?" });
    for (const button of await ratings.getByRole("button").all())
      await expect(button).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(PAST_ARMING);
    // The next card is long too, so only the frame's going back to the top puts it there.
    await page.addStyleTag({
      content: ".review-card:not(.k-swipe-copy) { min-height: 2000px; }",
    });
    await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
    await ratings.getByRole("button", { name: /Good/ }).tap();
    await expect(page.getByRole("status").filter({ hasText: "to go" })).toHaveText(/^1 answered/);
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
    // Nothing runs off sideways.
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("the thrown copy keeps the card's size, and Tab goes on from the card", async ({ page }) => {
    const card = await demoReview(page);
    await expect(card).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Play de fiets" })).toBeFocused();
    await page.keyboard.press("Tab");
    // The demo has no clip for the sentence and the browser no Dutch voice.
    await expect(page.getByRole("button", { name: "No recording" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Show answer" })).toBeFocused();
    const size = (await card.boundingBox())!;
    await page.waitForTimeout(600);
    const x = size.x + size.width / 2;
    const y = size.y + size.height / 2;
    const sizes = page.evaluate(
      () =>
        new Promise<number>((done) => {
          new MutationObserver(() => {
            const copy = document.querySelector<HTMLElement>(".k-lesson > .k-swipe-copy");
            if (copy) done(copy.offsetWidth);
          }).observe(document.querySelector(".k-lesson")!, { childList: true });
        }),
    );
    await swipe(page, [x - 60, y], [x + 120, y], { pause: 10 });
    expect(await sizes).toBe(size.width);
  });
});

test("the question keeps its place when the answer comes", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const card = await demoReview(page);
  const word = card.locator(".review-word");
  const before = (await word.boundingBox())!.y;
  await page.keyboard.press("Space");
  await expect(page.getByRole("group", { name: "How well did you know it?" })).toBeVisible();
  await finishAll(page);
  expect((await word.boundingBox())!.y).toBe(before);
});

for (const theme of ["light", "dark"] as const) {
  test(`the speakers are 18 px in the accent, a silent one muted (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await demoReview(page);
    const colorOf = (name: string) =>
      page.evaluate((token) => {
        const frame = document.querySelector(".k-lesson")!;
        const span = frame.appendChild(document.createElement("span"));
        span.style.color = `var(${token})`;
        const color = getComputedStyle(span).color;
        span.remove();
        return color;
      }, name);
    const word = page.getByRole("button", { name: "Play de fiets" });
    await expect(word).toHaveCSS("color", await colorOf("--accent"));
    await expect(word.locator("svg")).toHaveCSS("width", "18px");
    await expect(word.locator("svg")).toHaveCSS("height", "18px");
    // The demo has no clip for the sentence and the browser no Dutch voice.
    const silent = page.getByRole("button", { name: "No recording" });
    await expect(silent).toHaveCSS("color", await colorOf("--ink-muted"));
  });
}

for (const size of [
  { width: 1440, height: 900 },
  { width: 1280, height: 640 },
  { width: 1024, height: 768 },
]) {
  test(`on a computer the card, the line and the answers keep their place from card to card (${size.width}x${size.height})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const card = await demoReview(page);
    const places = () =>
      page.evaluate(() => {
        const box = (q: string) => document.querySelector(q)?.getBoundingClientRect();
        return {
          card: box(".review-front")!.top,
          line: box(".review-q")!.bottom,
          band: box(".k-lesson-pinned")!.top,
        };
      });
    const first = await places();
    const rates = page.locator(".k-rates");
    let answers: number | undefined;
    // Vuurtoren's own cards, and the demo's cloze with a template of its own.
    for (const next of ["gezellig", "elke dag naar school", null]) {
      await page.keyboard.press("Space");
      // A double press shows the answer and gives none.
      await page.keyboard.press("Space");
      await expect(rates).toBeVisible();
      await finishAll(page);
      expect(await places()).toEqual(first);
      answers ??= (await rates.boundingBox())!.y;
      expect((await rates.boundingBox())!.y).toBe(answers);
      if (!next) break;
      await page.keyboard.press("3");
      await expect(card).toContainText(next);
      await finishAll(page);
      expect(await places()).toEqual(first);
    }
  });
}
