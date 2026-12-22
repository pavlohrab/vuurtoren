/**
 * Press and hold to select (annotations/useHoldSelect.ts), on a phone with a finger and on a
 * computer with the mouse, in Book and in Scroll. In Book the hold sits on top of the page turn:
 * the page never turns during or after a hold, and a swipe or a tap after it turns as before.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import {
  type Word,
  between,
  bookAt,
  finger,
  openStory,
  selected,
  showControls,
  tab,
  wordsOnScreen,
} from "./reader.js";

type Mode = "turn" | "scroll";

/** The demo's long story (Eline Vere), in Book or Scroll. */
const open = (page: Page, pages: Mode) => openStory(page, { pages });

/** A swipe from x `from` to x `to` across the middle of the text. */
async function swipe(page: Page, from: number, to: number): Promise<void> {
  const vp = (await page.locator(".book-vp").boundingBox())!;
  const y = vp.y + vp.height / 2;
  const path = Array.from({ length: 6 }, (_, k) => ({ x: from + ((to - from) * (k + 1)) / 6, y }));
  await finger(page, { x: from, y }, 0, path);
}

const bar = (page: Page) => page.getByRole("dialog", { name: "Selection" });
const cardOpen = (page: Page) =>
  page.evaluate(() => document.querySelector(".shell")?.getAttribute("data-inspector") === "open");
/** The page number in Book's page line ("Page 2 of 5"), now or in a line `at` read before. */
async function pageNumber(page: Page, at?: string): Promise<number> {
  return Number(/(\d+) of/.exec(at ?? (await bookAt(page)))?.[1]);
}
/** The boxes of the selection's tint on the screen. */
const tintBoxes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".sel-clip .sel-box")].map((b) => {
      const r = b.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }),
  );
/** Two words in a row with a line break between them, in the middle of the text area. */
async function acrossLines(page: Page): Promise<[Word, Word]> {
  const got = await page.evaluate(() => {
    const area = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    const words = [...document.querySelectorAll<HTMLElement>(".k-reader .k-tok[data-i]")]
      .filter((el) => !el.closest(".k-head, .book-leaves"))
      .map((el) => ({ el, r: el.getClientRects()[0]! }))
      .filter(({ r }) => r && r.top > area.top + area.height * 0.3 && r.bottom < area.bottom - 60);
    for (let k = 0; k + 1 < words.length; k++) {
      const [a, b] = [words[k]!, words[k + 1]!];
      if (b.r.top > a.r.bottom - 2 && a.el.getClientRects().length === 1)
        return [a, b].map(({ el, r }) => ({
          i: Number(el.dataset["i"]),
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
        }));
    }
    return null;
  });
  expect(got, "a line break between two words").not.toBeNull();
  return got as [Word, Word];
}
/** Nothing of the selection is on the header (the reader's bar with the mode tabs). */
async function nothingOnHeader(page: Page): Promise<void> {
  const header = (await page.locator("header").first().boundingBox())!;
  const clip = (await page.locator(".sel-clip").boundingBox())!;
  expect(clip.y).toBeGreaterThanOrEqual(header.y + header.height - 0.5);
  const hits = await page.evaluate((h) => {
    const out: string[] = [];
    for (let x = h.x + 4; x < h.x + h.width; x += 12)
      for (const y of [h.y + h.height / 2, h.y + h.height - 2]) {
        const el = document.elementFromPoint(x, y);
        if (el?.closest(".sel-clip, .sel-bar")) out.push(`${x},${y}`);
      }
    return out;
  }, header);
  expect(hits).toEqual([]);
}
/** The page stays where it is now, for a while. */
async function staysAt(page: Page, at: string): Promise<void> {
  for (let k = 0; k < 4; k++) {
    await page.waitForTimeout(250);
    expect(await bookAt(page)).toBe(at);
  }
}
/** Waits until the text has stopped scrolling: the same scrollTop for 20 frames in a row. */
const scrollEnds = (flow: Locator) =>
  flow.evaluate(
    (el) =>
      new Promise<void>((done) => {
        let last = el.scrollTop;
        let still = 0;
        const frame = () => {
          still = el.scrollTop === last ? still + 1 : 0;
          last = el.scrollTop;
          if (still >= 20) done();
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
/** The middle of handle `which`'s knob. */
async function knob(page: Page, which: "start" | "end"): Promise<{ x: number; y: number }> {
  const b = (await page.locator(`[data-sel-handle="${which}"]`).boundingBox())!;
  return { x: b.x + b.width / 2, y: which === "end" ? b.y + b.height + 5 : b.y - 5 };
}

test.describe("phone 412px", () => {
  test.use({ viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true });

  test("Book: a hold selects the word, the finger dragged sideways extends it, and the page never turns", async ({
    page,
  }) => {
    await open(page, "turn");
    const at = await bookAt(page);
    const [a, , c] = await wordsOnScreen(page);
    // Held, then dragged sideways as a swipe would be.
    await finger(page, a!, 700, [
      { x: a!.x + 20, y: a!.y },
      { x: c!.x, y: c!.y },
    ]);
    expect(await selected(page)).toEqual(await between(page, a!.i, c!.i));
    await expect(bar(page)).toBeVisible();
    expect(await cardOpen(page)).toBe(false);
    await staysAt(page, at);
    await page.screenshot({ path: test.info().outputPath("book-phone-hold.png") });

    // The end handle dragged back to the first word: one word, the page still there.
    const end = await knob(page, "end");
    await finger(page, end, 50, [
      { x: end.x - 10, y: end.y },
      { x: a!.x, y: end.y },
    ]);
    expect(await selected(page)).toEqual([a!.i]);
    await staysAt(page, at);

    // A tap outside closes it and does nothing more.
    const vp = (await page.locator(".book-vp").boundingBox())!;
    await page.touchscreen.tap(404, vp.y + vp.height / 2);
    await expect(bar(page)).toHaveCount(0);
    expect(await selected(page)).toEqual([]);
    await staysAt(page, at);

    // After it a tap on the right side and a swipe turn exactly as before.
    await page.touchscreen.tap(404, vp.y + vp.height / 2);
    await expect.poll(() => bookAt(page)).not.toBe(at);
    await page.waitForTimeout(800);
    await swipe(page, 24, 412 * 0.7);
    await expect.poll(() => bookAt(page)).toBe(at);
  });

  test("Book: a hold held in place and lifted, then the click: no turn, no word card", async ({
    page,
  }) => {
    await open(page, "turn");
    const at = await bookAt(page);
    const [a] = await wordsOnScreen(page);
    await finger(page, a!, 700);
    expect(await selected(page)).toEqual([a!.i]);
    await expect(bar(page)).toBeVisible();
    await staysAt(page, at);
    expect(await cardOpen(page)).toBe(false);
  });

  test("Book: a short tap on a word still opens its card", async ({ page }) => {
    await open(page, "turn");
    const at = await bookAt(page);
    const [a] = await wordsOnScreen(page);
    await page.touchscreen.tap(a!.x, a!.y);
    await expect.poll(() => cardOpen(page)).toBe(true);
    expect(await selected(page)).toEqual([]);
    expect(await bookAt(page)).toBe(at);
  });

  test("Scroll: a finger scroll keeps the selection; the bar hides while it is out of view", async ({
    page,
  }) => {
    await open(page, "scroll");
    const [a] = await wordsOnScreen(page);
    await finger(page, a!, 700);
    await expect(bar(page)).toBeVisible();
    const flow = page.locator(".scroll-flow");
    // A finger scroll from low on the screen, up by 600 px.
    const swipe = (from: number, to: number) =>
      finger(
        page,
        { x: 200, y: from },
        0,
        Array.from({ length: 8 }, (_, k) => ({ x: 200, y: from + ((to - from) * (k + 1)) / 8 })),
      );
    await swipe(820, 120);
    await expect.poll(() => flow.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
    expect(await selected(page)).toEqual([a!.i]);
    await expect(bar(page)).toBeHidden();
    await nothingOnHeader(page);
    // Back to the top (the swipe may have flung the text further than one swipe brings back), once
    // the fling has ended: a running one scrolls on after scrollTo.
    await scrollEnds(flow);
    await flow.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect.poll(() => flow.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(bar(page)).toBeVisible();
    expect(await selected(page)).toEqual([a!.i]);
  });

  test("Scroll: a hold selects, the held finger extends it without scrolling", async ({ page }) => {
    await open(page, "scroll");
    const [a, , c] = await wordsOnScreen(page);
    const top = () => page.locator(".scroll-flow").evaluate((el) => el.scrollTop);
    const was = await top();
    await finger(page, a!, 700, [
      { x: a!.x + 4, y: a!.y + 30 },
      { x: c!.x, y: c!.y },
    ]);
    expect(await selected(page)).toEqual(await between(page, a!.i, c!.i));
    expect(await top()).toBe(was);
    await expect(bar(page)).toBeVisible();
    expect(await cardOpen(page)).toBe(false);
    await page.screenshot({ path: test.info().outputPath("scroll-phone-hold.png") });
  });
});

test.describe("phone 412px, Gloss", () => {
  test.use({ viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true });

  test("a press on a glossed word keeps its English, and the hold line shows", async ({ page }) => {
    // The demo's short story has glossed words ("bel").
    await page.addInitScript(() =>
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" })),
    );
    await page.goto("/?demo");
    await page.goto("/read/t-utrecht");
    await expect(page.locator(".book .k-tok").first()).toBeVisible();
    await tab(page, "Gloss");
    const w = await page.waitForFunction(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      const el = [...document.querySelectorAll<HTMLElement>(".book .k-tok[data-gloss]")].find(
        (t) => {
          if (t.closest(".book-leaves, .k-head")) return false;
          const r = t.getBoundingClientRect();
          return r.left > vp.left + 30 && r.right < vp.right - 30 && r.top > vp.top + 40;
        },
      );
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { i: Number(el.dataset["i"]), x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const at = (await w.jsonValue())!;
    const look = (i: number) =>
      page.evaluate((i) => {
        const el = [
          ...document.querySelectorAll<HTMLElement>(`.reader-turn .k-tok[data-i="${i}"]`),
        ].find((e) => !e.closest(".book-leaves"))!;
        const before = getComputedStyle(el, "::before");
        return {
          pressing: el.hasAttribute("data-pressing"),
          gloss: before.content,
          want: `"${el.dataset["gloss"]}"`,
          line: getComputedStyle(el).backgroundImage,
        };
      }, i);
    const cdp = await page.context().newCDPSession(page);
    const pt = [{ x: at.x, y: at.y, id: 1, radiusX: 4, radiusY: 4 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt });
    await page.waitForTimeout(250);
    const during = await look(at.i);
    await page.screenshot({ path: test.info().outputPath("gloss-press.png") });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    expect(during.pressing).toBe(true);
    expect(during.gloss).toBe(during.want);
    expect(during.line).toContain("gradient");
  });
});

test.describe("phone 412px, a menu closing", () => {
  test.use({ viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true });

  test("a word pressed while the mode menu fades out takes the press", async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" })),
    );
    await page.goto("/?demo");
    await page.goto("/read/t-utrecht");
    await expect(page.locator(".book .k-tok").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await showControls(page);
    await page.getByRole("button", { name: /^Reading mode:/ }).click();
    // The menu's fade out at a tenth of its speed, so the press surely lands during it.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    await page.getByRole("radio", { name: /^Gloss/ }).click();
    // The text in Gloss, the menu still fading out over it: a word under the menu's box.
    const at = await page.evaluate(
      () =>
        new Promise<{ x: number; y: number; i: number } | null>((done) => {
          const t0 = performance.now();
          const look = () => {
            const wrap = document.querySelector<HTMLElement>(
              "[data-radix-popper-content-wrapper]:has(> .mode-pop[data-state=closed])",
            );
            const box = wrap?.getBoundingClientRect();
            const word = box
              ? [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-gloss]")]
                  .map((el) => ({ el, r: el.getBoundingClientRect() }))
                  .find(({ r }) => r.top > box.top && r.bottom < box.bottom && r.left > box.left)
              : undefined;
            if (word)
              return done({
                x: word.r.left + word.r.width / 2,
                y: word.r.top + word.r.height / 2,
                i: Number(word.el.dataset["i"]),
              });
            if (performance.now() - t0 > 2000) return done(null);
            requestAnimationFrame(look);
          };
          look();
        }),
    );
    expect(at, "a glossed word under the fading menu").not.toBeNull();
    const pt = [{ x: at!.x, y: at!.y, id: 1, radiusX: 4, radiusY: 4 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt });
    await page.waitForTimeout(250);
    const pressing = await page.evaluate(
      (i) => !!document.querySelector(`.reader-turn .k-tok[data-i="${i}"][data-pressing]`),
      at!.i,
    );
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    expect(pressing).toBe(true);
  });
});

test.describe("computer 1440px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Book: a mouse drag over three words selects them; the page stays, and turns after as before", async ({
    page,
  }) => {
    await open(page, "turn");
    const at = await bookAt(page);
    const [a, , c] = await wordsOnScreen(page);
    await page.mouse.move(a!.x, a!.y);
    await page.mouse.down();
    await page.mouse.move(c!.x, c!.y, { steps: 6 });
    await page.mouse.up();
    expect(await selected(page)).toEqual(await between(page, a!.i, c!.i));
    await expect(bar(page)).toBeVisible();
    expect(await cardOpen(page)).toBe(false);
    await staysAt(page, at);
    await page.screenshot({ path: test.info().outputPath("book-computer-drag.png") });

    // The start handle dragged onto the last word: one word.
    const start = await knob(page, "start");
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(c!.x, start.y + 13, { steps: 6 });
    await page.mouse.up();
    expect(await selected(page)).toEqual([c!.i]);
    await staysAt(page, at);

    await page.keyboard.press("Escape");
    await expect(bar(page)).toHaveCount(0);
    expect(await selected(page)).toEqual([]);
    // A click beside the right page, on no word, turns on, as before.
    const vp = (await page.locator(".book-vp").boundingBox())!;
    const book = (await page.locator(".book").boundingBox())!;
    await page.mouse.click((vp.x + vp.width + book.x + book.width) / 2, vp.y + vp.height / 2);
    await expect.poll(() => pageNumber(page)).toBe((await pageNumber(page, at)) + 1);
  });

  test("Book: a selection over both pages of the spread tints each page on its own, nothing across the spine", async ({
    page,
  }) => {
    await open(page, "turn");
    // A word high on the left page and a word low on the right page: both pages have selected
    // lines at the same heights.
    const [from, to] = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      const mid = vp.left + vp.width / 2;
      const words = [...document.querySelectorAll<HTMLElement>(".book .k-tok[data-i]")]
        .filter((el) => !el.closest(".book-leaves, .k-head"))
        .map((el) => ({ el, r: el.getClientRects()[0]! }))
        .filter(({ r }) => r && r.left >= vp.left && r.right <= vp.right);
      const left = words.filter(({ r }) => r.right < mid && r.top < vp.top + vp.height * 0.3);
      const right = words.filter(({ r }) => r.left > mid && r.top > vp.top + vp.height * 0.5);
      const at = ({ r }: { r: DOMRect }) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      return [at(left.at(-1)!), at(right[0]!)];
    });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
    await expect(bar(page)).toBeVisible();
    const spine = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      return vp.left + vp.width / 2;
    });
    const boxes = await tintBoxes(page);
    expect(boxes.some((b) => b.right < spine)).toBe(true);
    expect(boxes.some((b) => b.left > spine)).toBe(true);
    for (const b of boxes) expect(b.right < spine || b.left > spine, JSON.stringify(b)).toBe(true);
    await page.screenshot({ path: test.info().outputPath("book-computer-spread.png") });
  });

  test("Book: a selection from the left page's end to the right page's start: the bar sits on the left page, off the end handle", async ({
    page,
  }) => {
    await open(page, "turn");
    // The last word of the left page's last line, and the first word of the right page.
    const [from, to] = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      const mid = vp.left + vp.width / 2;
      const words = [...document.querySelectorAll<HTMLElement>(".book .k-tok[data-i]")]
        .filter((el) => !el.closest(".book-leaves, .k-head"))
        .map((el) => ({ el, r: el.getClientRects()[0]! }))
        .filter(({ r }) => r && r.left >= vp.left && r.right <= vp.right && r.bottom <= vp.bottom);
      const left = words.filter(({ r }) => r.right < mid);
      const right = words.filter(({ r }) => r.left > mid);
      const at = ({ r }: { r: DOMRect }) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      return [at(left.at(-1)!), at(right[0]!)];
    });
    expect(to.y).toBeLessThan(from.y);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
    await expect(bar(page)).toBeVisible();
    await page.waitForTimeout(300);
    const spine = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      return vp.left + vp.width / 2;
    });
    const b = (await bar(page).boundingBox())!;
    const book = (await page.locator(".book-paper").boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(book.x);
    expect(b.x + b.width).toBeLessThanOrEqual(spine);
    const h = (await page.locator('[data-sel-handle="end"]').boundingBox())!;
    const overlaps =
      b.x < h.x + h.width && h.x < b.x + b.width && b.y < h.y + h.height && h.y < b.y + b.height;
    expect(overlaps, JSON.stringify({ bar: b, handle: h })).toBe(false);
    await page.screenshot({ path: test.info().outputPath("book-computer-spine-bar.png") });
  });

  for (const what of ["selection", "highlight"] as const)
    test(`Book: the ${what} bar on one word at the gutter stays on that word's page, never across the spine`, async ({
      page,
    }) => {
      await open(page, "turn");
      // The last word of a line on the left page, in the middle of the page.
      const w = await page.evaluate(() => {
        const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
        const mid = vp.left + vp.width / 2;
        const words = [...document.querySelectorAll<HTMLElement>(".book .k-reader .k-tok[data-i]")]
          .filter((el) => !el.closest(".book-leaves, .k-head"))
          .map((el) => ({ el, r: el.getClientRects()[0]! }))
          .filter(
            ({ r }) =>
              r && r.right < mid && r.top > vp.top + vp.height * 0.3 && r.bottom < vp.bottom - 80,
          );
        const end = words.reduce((a, b) => (b.r.right > a.r.right ? b : a));
        const r = end.r;
        return { i: Number(end.el.dataset["i"]), x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      const hold = async () => {
        await page.mouse.move(w.x, w.y);
        await page.mouse.down();
        await page.waitForTimeout(700);
        await page.mouse.up();
      };
      await hold();
      let shown = bar(page);
      if (what === "highlight") {
        await shown.getByRole("button", { name: "Highlight in yellow" }).click();
        await expect(shown).toHaveCount(0);
        await hold();
        shown = page.getByRole("dialog", { name: "Highlight" });
      }
      await expect(shown).toBeVisible();
      await page.waitForTimeout(300);
      const spine = await page.evaluate(() => {
        const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
        return vp.left + vp.width / 2;
      });
      const b = (await shown.boundingBox())!;
      const paper = (await page.locator(".book-paper").boundingBox())!;
      expect(b.x + b.width, JSON.stringify({ bar: b, spine })).toBeLessThanOrEqual(spine);
      expect(b.x, "on the paper").toBeGreaterThanOrEqual(paper.x);
      await page.screenshot({ path: test.info().outputPath(`book-gutter-${what}-bar.png`) });
    });

  test("Book: Translate at the right page's bottom stays on the paper", async ({ page }) => {
    await open(page, "turn");
    const w = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      const mid = vp.left + vp.width / 2;
      const words = [...document.querySelectorAll<HTMLElement>(".book .k-reader .k-tok[data-i]")]
        .filter((el) => !el.closest(".book-leaves, .k-head"))
        .map((el) => ({ el, r: el.getClientRects()[0]! }))
        .filter(({ r }) => r && r.left > mid && r.right <= vp.right && r.bottom <= vp.bottom);
      const low = words.filter(({ r }) => r.top > vp.top + vp.height * 0.75);
      const end = low.reduce((a, b) => (b.r.right > a.r.right ? b : a));
      return { x: end.r.left + end.r.width / 2, y: end.r.top + end.r.height / 2 };
    });
    await page.mouse.move(w.x, w.y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await bar(page).getByRole("button", { name: "Translate" }).click();
    await expect(bar(page).locator(".tr-en, .tr-none").first()).toBeVisible();
    await page.waitForTimeout(400);
    const b = (await bar(page).boundingBox())!;
    const paper = (await page.locator(".book-paper").boundingBox())!;
    expect(b.x + b.width, JSON.stringify({ bar: b, paper })).toBeLessThanOrEqual(
      paper.x + paper.width,
    );
    await page.screenshot({ path: test.info().outputPath("book-right-bottom-translate.png") });
  });

  test("Scroll: a selection on the top line puts the bar below it, never over the header", async ({
    page,
  }) => {
    await open(page, "scroll");
    const first = await page.evaluate(() => {
      const area = document.querySelector(".scroll-flow")!.getBoundingClientRect();
      const el = [...document.querySelectorAll<HTMLElement>(".k-reader .k-tok[data-i]")].find(
        (w) => w.getBoundingClientRect().top >= area.top,
      )!;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top };
    });
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await expect(bar(page)).toBeVisible();
    const header = (await page.locator("header").first().boundingBox())!;
    const b = (await bar(page).boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(header.y + header.height);
    expect(b.y).toBeGreaterThan(first.top);
    await page.screenshot({ path: test.info().outputPath("scroll-computer-top.png") });
  });

  test("Book: a mouse hold selects one word", async ({ page }) => {
    await open(page, "turn");
    const at = await bookAt(page);
    const [a] = await wordsOnScreen(page);
    await page.mouse.move(a!.x, a!.y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    expect(await selected(page)).toEqual([a!.i]);
    await expect(bar(page)).toBeVisible();
    await staysAt(page, at);
    expect(await cardOpen(page)).toBe(false);
  });

  test("Scroll: the tint runs across spaces and punctuation, one box per line", async ({
    page,
  }) => {
    await open(page, "scroll");
    const [a, , c] = await wordsOnScreen(page);
    await page.mouse.move(a!.x, a!.y);
    await page.mouse.down();
    await page.mouse.move(c!.x, c!.y, { steps: 6 });
    await page.mouse.up();
    const word = (i: number) =>
      page.locator(`.k-reader .k-tok[data-i="${i}"]`).first().boundingBox() as Promise<{
        x: number;
        width: number;
      }>;
    const [ra, rc] = [await word(a!.i), await word(c!.i)];
    const one = await tintBoxes(page);
    expect(one).toHaveLength(1);
    expect(Math.abs(one[0]!.left - ra.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(one[0]!.right - (rc.x + rc.width))).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");

    const [x, y] = await acrossLines(page);
    await page.mouse.move(x.x, x.y);
    await page.mouse.down();
    await page.mouse.move(y.x, y.y, { steps: 6 });
    await page.mouse.up();
    expect(await selected(page)).toEqual(await between(page, x.i, y.i));
    const two = await tintBoxes(page);
    expect(two).toHaveLength(2);
    expect(two[1]!.top).toBeGreaterThanOrEqual(two[0]!.bottom - 1);
  });

  test("Scroll: a wheel scroll keeps the selection; out of view nothing of it covers the header, back in view the bar and handles return", async ({
    page,
  }) => {
    await open(page, "scroll");
    const [a, , c] = await wordsOnScreen(page);
    await page.mouse.move(a!.x, a!.y);
    await page.mouse.down();
    await page.mouse.move(c!.x, c!.y, { steps: 6 });
    await page.mouse.up();
    await expect(bar(page)).toBeVisible();
    const flow = page.locator(".scroll-flow");
    await page.mouse.move(c!.x, c!.y + 120);
    await page.mouse.wheel(0, 700);
    await expect.poll(() => flow.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
    await expect(bar(page)).toBeHidden();
    expect(await selected(page)).toEqual(await between(page, a!.i, c!.i));
    await nothingOnHeader(page);
    await page.screenshot({ path: test.info().outputPath("scroll-computer-away.png") });
    await page.mouse.wheel(0, -700);
    await expect.poll(() => flow.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(bar(page)).toBeVisible();
    const clip = (await page.locator(".sel-clip").boundingBox())!;
    for (const which of ["start", "end"] as const) {
      const h = (await page.locator(`[data-sel-handle="${which}"]`).boundingBox())!;
      expect(h.y).toBeGreaterThanOrEqual(clip.y);
      expect(h.y + h.height).toBeLessThanOrEqual(clip.y + clip.height);
    }
  });

  test("Scroll: a mouse drag selects, a click on a word after Esc opens its card", async ({
    page,
  }) => {
    await open(page, "scroll");
    const [a, b, c] = await wordsOnScreen(page);
    await page.mouse.move(a!.x, a!.y);
    await page.mouse.down();
    await page.mouse.move(c!.x, c!.y, { steps: 6 });
    await page.mouse.up();
    expect(await selected(page)).toEqual(await between(page, a!.i, c!.i));
    await expect(bar(page)).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("scroll-computer-drag.png") });
    await page.keyboard.press("Escape");
    await expect(bar(page)).toHaveCount(0);
    await page.mouse.click(b!.x, b!.y);
    await expect.poll(() => cardOpen(page)).toBe(true);
  });
});
