/**
 * Scroll looks like the book: the same text column, the English under a word in Gloss, and the
 * same paper. Each check opens the same text once as a book and once as a scroll.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { expectTextStill, noun, pullSheetUpAndDown } from "./reader.js";

const SHOTS = process.env["SCROLL_SHOTS"];
/** The reader page saves the place this long after the scroll settles (usePlaceSave.ts). */
const PLACE_DELAY = 1500;
/** Longer than the wait after which Scroll reads the words on screen (SETTLE_MS, ScrollFlow.tsx). */
const SETTLE = 400;

type Mode = "turn" | "scroll";

async function open(page: Page, pages: Mode, extra: object = {}): Promise<void> {
  await page.addInitScript(
    ([p, x]) =>
      localStorage.setItem(
        "vuurtoren-reader-prefs",
        JSON.stringify({ pages: p, ...(x as object) }),
      ),
    [pages, extra] as const,
  );
  await page.goto("/?demo");
  await page.goto("/read/t-regen");
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await settled(page);
}

/** The fonts are in and the words have stopped moving (the same box on two frames). */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((done) => {
            const box = () => {
              const t = document.querySelector(".k-reader .k-tok")?.getBoundingClientRect();
              const e = document.querySelector(".k-reader")?.getBoundingClientRect();
              return `${t?.top},${t?.left},${e?.height}`;
            };
            const first = box();
            requestAnimationFrame(() => requestAnimationFrame(() => done(first === box())));
          }),
      ),
    )
    .toBe(true);
}

/**
 * Show the reading controls. A phone hides them on opening and 4 s after the last touch on them
 * (CONTROLS_IDLE_MS, ReaderPage.tsx); hidden is `data-book-bare` on the page. The bar still
 * counts as visible while it slides away, so its visibility does not say whether it is going,
 * and controls that are shown may go at any moment. So on a phone they are let go first and
 * then shown with Reading controls (⋯), which gives the next steps the full 4 s. A computer
 * hides them only on a tap in the middle of the page.
 */
async function showControls(page: Page): Promise<void> {
  const html = page.locator("html");
  const phone = await page.evaluate(
    () => matchMedia("(max-width: 699px), (max-height: 559px)").matches,
  );
  if (phone) await expect(html).toHaveAttribute("data-book-bare", "");
  if ((await html.getAttribute("data-book-bare")) !== null)
    await page.getByRole("button", { name: "Reading controls" }).click();
  await expect(html).not.toHaveAttribute("data-book-bare");
}

async function tab(page: Page, name: string): Promise<void> {
  const tabEl = page.getByRole("tab", { name });
  if (await tabEl.isVisible()) await tabEl.click();
  else {
    // A phone has the modes in a menu.
    const modeBtn = page.getByRole("button", { name: /^Reading mode:/ });
    await showControls(page);
    await modeBtn.click();
    await page.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
  }
  await settled(page);
}

/** Switch the page mode in the reading settings. */
async function setPages(page: Page, name: "Book" | "Scroll"): Promise<void> {
  const settings = page.getByRole("button", { name: "Reading settings" });
  await showControls(page);
  await settings.click();
  await page.getByRole("radio", { name }).click();
  await page.keyboard.press("Escape");
  await settled(page);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** The width and left edge of the first paragraph of the text. */
const column = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector(".k-reader p")!.getBoundingClientRect();
    return { w: Math.round(r.width), x: Math.round(r.left) };
  });

const SIZES = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

/** The English of the first glossed word: where its mark sits against the word. */
const glossBox = (page: Page) =>
  page.evaluate(() => {
    const tok = document.querySelector<HTMLElement>(".k-reader .k-tok[data-gloss]");
    const mark = tok?.querySelector(".k-gloss-mark");
    if (!tok || !mark) return null;
    const range = document.createRange();
    range.selectNodeContents(tok.firstChild!);
    const w = range.getBoundingClientRect();
    return { word: w.bottom, height: w.height, mark: mark.getBoundingClientRect().top };
  });

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("the text column is as wide as the book's page", async ({ browser }) => {
      const widths: Record<Mode, { w: number; x: number }> = {} as never;
      for (const mode of ["turn", "scroll"] as const) {
        const page = await browser.newPage({ viewport: size });
        await open(page, mode, { spread: false });
        widths[mode] = await column(page);
        await page.close();
      }
      expect(widths.scroll.w).toBe(widths.turn.w);
      expect(Math.abs(widths.scroll.x - widths.turn.x)).toBeLessThanOrEqual(1);
    });

    for (const mode of ["turn", "scroll"] as const) {
      test(`Gloss puts the English under the word (${mode})`, async ({ page }) => {
        await open(page, mode);
        await tab(page, "Gloss");
        await expect(page.locator(".k-reader .k-tok[data-gloss]").first()).toBeVisible();
        const g = await glossBox(page);
        expect(g, "a glossed word").not.toBeNull();
        // The font box of the word reaches a little under its line; the mark starts below that.
        expect(g!.mark).toBeGreaterThan(g!.word - g!.height / 4);
      });
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Scroll has the paper grain (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page, "scroll");
    const bg = await page
      .locator(".reader-page")
      .evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(bg).toContain(theme === "dark" ? "paper-grain-night" : "paper-grain");
    if (theme === "light") expect(bg).not.toContain("night");
  });
}

/**
 * Count the saves of the reader's place (a ReadingPlace event on its way to the database worker)
 * and which of them the worker has answered. Install before the page loads.
 */
async function watchPlaceSaves(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const saves: { id: number; done: boolean; char: number }[] = [];
    (window as unknown as { __placeSaves: typeof saves }).__placeSaves = saves;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      const m = msg as { id?: number } | null;
      const text = m && typeof m.id === "number" ? JSON.stringify(m) : "";
      // The cleanup of old events also asks for the places: that is a read, not a save.
      if (m && text.includes("ReadingPlace") && !text.includes('"sql":"SELECT')) {
        const save = { id: m.id!, done: false, char: Number(/\\"char\\":(\d+)/.exec(text)?.[1]) };
        saves.push(save);
        this.addEventListener("message", (ev: MessageEvent<{ id?: number }>) => {
          if (ev.data?.id === save.id) save.done = true;
        });
      }
      return post.call(this, msg, ...rest);
    } as typeof Worker.prototype.postMessage;
  });
}

const placeSaves = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __placeSaves: { done: boolean; char: number }[] }).__placeSaves ?? [],
  );

/** The saved place is in the database: the pause has passed and the worker has answered. */
async function placeIsSaved(page: Page, count = 1): Promise<void> {
  await expect
    .poll(async () => (await placeSaves(page)).filter((s) => s.done).length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(count);
}

/** The story onboarding suggests, long enough to scroll, in Scroll, with two words tapped. */
async function openStory(page: Page, pages: Mode = "scroll", extra: object = {}): Promise<void> {
  await page.addInitScript(
    ([p, x]) =>
      localStorage.setItem(
        "vuurtoren-reader-prefs",
        JSON.stringify({ pages: p, ...(x as object) }),
      ),
    [pages, extra] as const,
  );
  await watchPlaceSaves(page);
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  const words = page.locator(".k-reader .k-tok");
  for (const i of [0, 3, 6]) await words.nth(i).click({ force: true });
  await closeSheet(page);
  await settled(page);
}

/** Escape goes back one word at a time, then closes the word sheet. */
async function closeSheet(page: Page): Promise<void> {
  // The panel is always there; open, it is no longer inert.
  const sheet = page.locator(".inspector-panel:not([inert])");
  await expect
    .poll(async () => {
      if ((await sheet.count()) > 0) await page.keyboard.press("Escape");
      return sheet.count();
    })
    .toBe(0);
}

/** Scroll to `top` in a few steps, as a thumb does, and wait for the place to be read. */
async function scrollTo(page: Page, top: number): Promise<void> {
  await page.locator(".scroll-flow").evaluate(
    (el, to) =>
      new Promise<void>((done) => {
        const from = el.scrollTop;
        let n = 0;
        const step = () => {
          n++;
          el.scrollTop = from + ((to - from) * n) / 8;
          if (n < 8) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      }),
    top,
  );
}

/** The scroller's clear top: its top edge less the fade, read from the page, not the app. */
const FADE = 12;

interface Near {
  viewTop: number;
  /** Words with their top against the clear top, nearest the top first in text order. */
  words: { i: number; dy: number; bottom: number }[];
}

/** The words around the top of the scroller. */
const wordsNearTop = (page: Page): Promise<Near> =>
  page.evaluate((fade) => {
    const root = document.querySelector(".scroll-flow")!;
    const viewTop = root.getBoundingClientRect().top + fade;
    const words: Near["words"] = [];
    for (const w of root.querySelectorAll<HTMLElement>(".k-tok[data-i]")) {
      const r = w.getBoundingClientRect();
      if (r.bottom < viewTop - 60) continue;
      if (r.top > viewTop + 60) break;
      words.push({ i: Number(w.dataset["i"]), dy: r.top - viewTop, bottom: r.bottom - viewTop });
    }
    return { viewTop, words };
  }, FADE);

/** The first word with any part below the fade, and how far its top is from the clear top. */
async function topLine(page: Page): Promise<{ i: number; dy: number } | null> {
  const near = await wordsNearTop(page);
  const w = near.words.find((x) => x.bottom > 0);
  return w ? { i: w.i, dy: w.dy } : null;
}

/** The first word of the line that sits on the clear top, to 2 px, or null. */
async function wordAtTop(page: Page): Promise<number | null> {
  const near = await wordsNearTop(page);
  return near.words.find((w) => Math.abs(w.dy) <= 2)?.i ?? null;
}

/** The word's top on the screen, or null when it isn't there. */
const topOfWord = (page: Page, i: number) =>
  page.evaluate(
    (n) =>
      document.querySelector(`.scroll-flow .k-tok[data-i="${n}"]`)?.getBoundingClientRect().top ??
      null,
    i,
  );

/** The lowest word that is fully in view. */
const lowestWord = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector(".scroll-flow")!.getBoundingClientRect();
    let best: { i: number; y: number } | null = null;
    for (const el of document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")) {
      const b = el.getBoundingClientRect();
      if (b.top < r.top || b.bottom > r.bottom) continue;
      if (!best || b.top > best.y) best = { i: Number(el.dataset["i"]), y: b.top };
    }
    return best!.i;
  });

/** How far the text is lifted above the word sheet: where it is going, and where it is. */
const lifted = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".scroll-lift")!;
    return {
      asked: parseFloat(el.style.getPropertyValue("--book-lift")) || 0,
      now: 0 - new DOMMatrixReadOnly(getComputedStyle(el).transform).m42,
    };
  });

/** Tap word `i` and wait until the text has lifted above its sheet. */
async function tapAndLift(page: Page, i: number): Promise<number> {
  await page.locator(`.scroll-flow .k-tok[data-i="${i}"]`).click();
  // The card is in (the sheet grows with it), and the lift has followed the sheet to its place.
  const sheet = page.locator(".inspector-panel:not([inert])");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("heading").first()).toBeVisible();
  await expect(sheet.getByText("Loading the word")).toHaveCount(0);
  let was = 0;
  let last = "";
  let same = 0;
  await expect
    .poll(
      async () => {
        const l = await lifted(page);
        const now = `${l.asked} ${JSON.stringify(await sheet.boundingBox())}`;
        same = l.asked > 0 && Math.abs(l.asked - l.now) < 0.5 && now === last ? same + 1 : 0;
        last = now;
        was = l.asked;
        return same;
      },
      { intervals: [200], timeout: 20_000 },
    )
    .toBeGreaterThanOrEqual(3);
  return was;
}

/** The first word in view, in either mode. */
const firstInView = (page: Page) =>
  page.evaluate((fade) => {
    const box = document.querySelector(".book-vp, .scroll-flow")!;
    const r = box.getBoundingClientRect();
    const top = r.top + (box.matches(".scroll-flow") ? fade : 0);
    for (const el of box.querySelectorAll<HTMLElement>(".k-tok[data-i]")) {
      const w = el.getBoundingClientRect();
      if (w.bottom > top + 2 && w.top < r.bottom && w.left >= r.left - 1 && w.right <= r.right + 1)
        return Number(el.dataset["i"]);
    }
    return null;
  }, FADE);

/** Part of the way into the text: one page on in Book, some lines down in Scroll. */
async function onward(page: Page, pages: Mode): Promise<void> {
  if (pages === "scroll") {
    await scrollTo(page, 900);
    await expect(page.locator(".scroll-left")).not.toHaveText(/^0%/);
    return;
  }
  const where = page.locator(".book-left");
  const first = await where.textContent();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ArrowRight");
  await expect(where).not.toHaveText(first ?? "");
}

/** To the finish screen. */
async function toFinish(page: Page, pages: Mode): Promise<void> {
  const done = page.locator(".text-done-title");
  if (pages === "scroll") await page.getByRole("button", { name: "Finish" }).click();
  else
    await expect
      .poll(
        async () => {
          if (!(await done.isVisible())) await page.keyboard.press("ArrowRight");
          return done.isVisible();
        },
        { intervals: [700], timeout: 30_000 },
      )
      .toBe(true);
  await expect(done).toBeVisible();
}

/** Scroll by `dy` at once; the first word in view right then, before the place is read. */
const nudge = (page: Page, dy: number) =>
  page.locator(".scroll-flow").evaluate(
    (el, [by, fade]) => {
      el.scrollTop += by!;
      const clear = el.getBoundingClientRect().top + fade!;
      for (const w of el.querySelectorAll<HTMLElement>(".k-tok[data-i]")) {
        const r = w.getBoundingClientRect();
        if (r.bottom > clear) return { i: Number(w.dataset["i"]), top: r.top };
      }
      throw new Error("no word in view");
    },
    [dy, FADE],
  );

/** The volume keys of the Android app, for a browser. */
async function withVolumeKeys(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { VuurtorenKeys: object }).VuurtorenKeys = { setVolumeKeys: () => {} };
  });
}
const pressVolume = (page: Page, dir: 1 | -1, times = 1) =>
  page.evaluate(
    ([d, n]) => {
      const w = window as unknown as { __vuurtorenVolumeKey: (dir: number) => void };
      for (let k = 0; k < n; k++) w.__vuurtorenVolumeKey(d);
    },
    [dir, times] as const,
  );

const scrollTopOf = (page: Page) => page.locator(".scroll-flow").evaluate((el) => el.scrollTop);

/** The scroll has moved away from `from` and stands still. */
async function scrolledFrom(page: Page, from: number): Promise<number> {
  let was = from;
  await expect
    .poll(
      async () => {
        const now = await scrollTopOf(page);
        const still = now !== from && now === was;
        was = now;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
  return was;
}

test.describe("a long text", () => {
  test.describe("on a phone", () => {
    test.use({ viewport: SIZES[0]!, hasTouch: true, isMobile: true });

    test("starts below the margin row, and a line leaving at the top fades out", async ({
      page,
    }) => {
      await openStory(page);
      const flow = page.locator(".scroll-flow");
      await flow.evaluate((el) => (el.scrollTop = 200));
      const m = await page.evaluate(() => {
        const root = document.querySelector(".scroll-flow")!;
        const row = document.querySelector(".book-margin")!.getBoundingClientRect();
        const style = getComputedStyle(root);
        return {
          top: root.getBoundingClientRect().top,
          rowBottom: row.bottom,
          mask: style.maskImage || style.webkitMaskImage,
        };
      });
      expect(m.top, "the scroller starts below the margin row").toBeGreaterThanOrEqual(
        m.rowBottom - 1,
      );
      expect(m.mask).toContain("linear-gradient");
    });

    test("the place survives a reload, and the first word sits at the top", async ({ page }) => {
      await openStory(page);
      await scrollTo(page, 300);
      // The first word on screen before leaving: the one at the top, or a line above it that
      // is still partly under the fade.
      const before = await wordsNearTop(page);
      const onScreen = before.words.filter((w) => w.bottom > 0).map((w) => w.i);
      expect(onScreen.length).toBeGreaterThan(0);
      await placeIsSaved(page);
      await page.reload();
      await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
      await settled(page);
      await expect.poll(() => wordAtTop(page)).not.toBeNull();
      const saved = (await wordAtTop(page))!;
      // The saved word's line starts on the clear top (2 px), not near it.
      const after = await wordsNearTop(page);
      const atTop = after.words.filter((w) => Math.abs(w.dy) <= 2);
      expect(atTop.length).toBeGreaterThan(0);
      expect(saved).toBe(Math.min(...atTop.map((w) => w.i)));
      // It is a word that was at the top before the reload, and the line above stays above.
      expect(onScreen).toContain(saved);
      expect(after.words.find((w) => w.i === saved - 1)?.bottom ?? -1).toBeLessThanOrEqual(2);
    });

    test("many scroll events make one save, not one per frame", async ({ page }) => {
      await openStory(page);
      for (const to of [150, 400, 250, 600]) await scrollTo(page, to);
      await placeIsSaved(page);
      // Any save made on the way would have been posted before this one.
      await settled(page);
      expect((await placeSaves(page)).length).toBe(1);
    });

    test("a text finishes only on Finish", async ({ page }) => {
      await openStory(page);
      await scrollTo(page, 1e6);
      const finish = page.getByRole("button", { name: "Finish" });
      await expect(finish).toBeVisible();
      await settled(page);
      // Down at the end the text is not done.
      await expect(page.locator(".text-done-title")).toHaveCount(0);
      await finish.click();
      await expect(page.locator(".text-done-title")).toBeVisible();
    });

    test("what sits above the first word is there on opening, also after a resize", async ({
      page,
    }) => {
      await openStory(page);
      // Nothing is hidden yet for a new learner, so Cloze says so above the text.
      await tab(page, "Cloze");
      const note = page.locator(".reader-cloze-empty");
      await expect(note).toBeInViewport({ ratio: 1 });
      // The mode stays when the text is opened again from Read.
      const bar = page.getByRole("link", { name: "Back to library" }).first();
      await showControls(page);
      const url = page.url();
      const entries = await page.evaluate(() => history.length);
      await bar.click();
      await expect(page.locator(".scroll-flow")).toHaveCount(0);
      // The reader opened from the welcome, so Back to library takes the reader's place (UpLink).
      expect(await page.evaluate(() => history.length)).toBe(entries);
      const library = page.url();
      // The text opens again from the library.
      await page
        .locator(`a[href="${new URL(url).pathname}"]`)
        .first()
        .click();
      await expect(page).toHaveURL(url);
      await expect(note).toBeVisible();
      await settled(page);
      expect(await scrollTopOf(page)).toBe(0);
      await expect(note).toBeInViewport({ ratio: 1 });
      for (const width of [340, 412]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        expect(await scrollTopOf(page)).toBe(0);
        await expect(note).toBeInViewport({ ratio: 1 });
      }
      // Opened from the library, Back to library goes history back to it, and the browser's Back
      // then goes to the screen before, the welcome, not to a second library.
      const index = () =>
        page.evaluate(() => (history.state as { __TSR_index: number }).__TSR_index);
      const reader = await index();
      await showControls(page);
      await bar.click();
      await expect(page).toHaveURL(library);
      expect(await index()).toBe(reader - 1);
      expect(await page.evaluate(() => history.length)).toBe(entries + 1);
      await page.goBack();
      await expect(page).toHaveURL(/\/welcome$/);
    });

    test("scrolling with the word sheet open moves nothing when the place is read", async ({
      page,
    }) => {
      await openStory(page);
      await scrollTo(page, 300);
      await placeIsSaved(page);
      const lift = await tapAndLift(page, await lowestWord(page));
      expect(lift).toBeGreaterThan(20);
      const seen = await nudge(page, 40);
      const before = seen.top;
      // The place is read: the text is no longer lifted, and nothing moved.
      await expect.poll(async () => (await lifted(page)).asked).toBe(0);
      expect((await lifted(page)).now).toBe(0);
      expect(Math.abs((await topOfWord(page, seen.i))! - before)).toBeLessThanOrEqual(1);
      await closeSheet(page);
      await settled(page);
      expect(Math.abs((await topOfWord(page, seen.i))! - before)).toBeLessThanOrEqual(1);
      // The word the reader sees first is the one the text opens on again.
      await placeIsSaved(page, 2);
      await page.reload();
      await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
      await settled(page);
      // (The saved word is the first of its line, or a later one when the line above it ends
      // under the fade.)
      const at = (await topLine(page))!;
      expect(Math.abs(at.i - seen.i)).toBeLessThanOrEqual(1);
    });

    test("at the end of the text too, where the lift has no room to become scroll", async ({
      page,
    }) => {
      await openStory(page, "scroll", { size: 4 });
      await scrollTo(page, 1e6);
      const left = page.locator(".scroll-left");
      await expect(left).not.toHaveText(/^0%/);
      await settled(page);
      const top = (await topLine(page))!;
      const line = await left.textContent();
      const lift = await tapAndLift(page, await lowestWord(page));
      expect(lift).toBeGreaterThan(20);
      // Back a little, less than the lift: the rest of the lift stays.
      const seen = await nudge(page, -10);
      const before = seen.top;
      await expect.poll(async () => (await lifted(page)).asked).toBeLessThan(lift);
      const rest = await lifted(page);
      expect(Math.abs(rest.asked - (lift - 10))).toBeLessThanOrEqual(1);
      expect(Math.abs(rest.now - rest.asked)).toBeLessThanOrEqual(1);
      expect(Math.abs((await topOfWord(page, seen.i))! - before)).toBeLessThanOrEqual(1);
      // Closed, the text comes down by the rest, and the place is read again where it stands.
      await closeSheet(page);
      await expect.poll(async () => (await lifted(page)).now).toBe(0);
      const after = (await topLine(page))!;
      expect(after.i).toBe(top.i);
      await expect(left).toHaveText(line!);
    });

    for (const mode of ["Read", "Gloss"] as const) {
      test(`a volume key steps a screen and skips no line (${mode})`, async ({ page }) => {
        await withVolumeKeys(page);
        await openStory(page, "scroll", { size: 4 });
        await tab(page, mode);
        if (mode === "Gloss")
          await expect(page.locator(".k-reader .k-tok[data-gloss]").first()).toBeVisible();
        /** The lowest word with any part in view: its line is cut, or the last one. */
        const last = () =>
          page.evaluate(() => {
            const bottom = document.querySelector(".scroll-flow")!.getBoundingClientRect().bottom;
            let i = -1;
            for (const el of document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]"))
              if (el.getBoundingClientRect().top < bottom) i = Number(el.dataset["i"]);
            return i;
          });
        const word = await last();
        const from = await scrollTopOf(page);
        await pressVolume(page, 1);
        await scrolledFrom(page, from);
        const clear = await page.evaluate(
          (f) => document.querySelector(".scroll-flow")!.getBoundingClientRect().top + f,
          FADE,
        );
        expect((await topOfWord(page, word))!).toBeGreaterThanOrEqual(clear - 1);
        await shot(page, `scroll-volume-${mode.toLowerCase()}`);
      });
    }

    test("a second press during a step goes a whole step further", async ({ page }) => {
      await withVolumeKeys(page);
      await openStory(page, "scroll", { size: 4 });
      await pressVolume(page, 1);
      const one = await scrolledFrom(page, 0);
      await pressVolume(page, -1);
      await expect.poll(() => scrollTopOf(page)).toBe(0);
      await pressVolume(page, 1, 2);
      await expect.poll(() => scrollTopOf(page)).toBeGreaterThan(one * 1.9);
    });

    test("pulling a low word's card up to full and back down leaves the text where it is", async ({
      page,
    }) => {
      await openStory(page);
      await scrollTo(page, 300);
      const low = await page.evaluate(() => {
        const r = document.querySelector(".scroll-flow")!.getBoundingClientRect();
        let best: { i: string; y: number } | null = null;
        for (const el of document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")) {
          const b = el.getBoundingClientRect();
          if (b.top < r.top || b.bottom > r.bottom) continue;
          if (!best || b.top > best.y) best = { i: el.dataset["i"]!, y: b.top };
        }
        return best?.i ?? null;
      });
      expect(low).not.toBeNull();
      await page.locator(`.scroll-flow .k-tok[data-i="${low}"]`).click();
      expectTextStill(await pullSheetUpAndDown(page));
    });

    test("the word sheet does not cover a word tapped near the bottom", async ({ page }) => {
      await openStory(page);
      await scrollTo(page, 300);
      const top = await topLine(page);
      expect(top).not.toBeNull();
      // The lowest word that is fully in view.
      const low = await page.evaluate(() => {
        const r = document.querySelector(".scroll-flow")!.getBoundingClientRect();
        let best: { i: string; y: number } | null = null;
        for (const el of document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")) {
          const b = el.getBoundingClientRect();
          if (b.top < r.top || b.bottom > r.bottom) continue;
          if (!best || b.top > best.y) best = { i: el.dataset["i"]!, y: b.top };
        }
        return best?.i ?? null;
      });
      expect(low).not.toBeNull();
      const word = page.locator(`.scroll-flow .k-tok[data-i="${low}"]`);
      await word.click();
      const sheet = page.locator(".inspector-panel:not([inert])");
      await expect(sheet).toBeVisible();
      // The text lifts above the sheet as it opens.
      await expect
        .poll(async () => {
          const w = (await word.boundingBox())!;
          const s = (await sheet.boundingBox())!;
          return s.y - (w.y + w.height);
        })
        .toBeGreaterThanOrEqual(0);
      // Closing it gives the page back where it was.
      await closeSheet(page);
      // (The lift eases back first.)
      await expect
        .poll(async () => {
          const after = await topLine(page);
          return after && after.i === top!.i && Math.abs(after.dy - top!.dy) <= 1;
        })
        .toBe(true);
    });
  });

  for (const size of SIZES) {
    test.describe(`switching modes at ${size.width}`, () => {
      test.use({
        viewport: size,
        hasTouch: size.width < 600,
        isMobile: size.width < 600,
      });

      /** The first word fully inside the book's page area, in text order. */
      const firstInBook = (page: Page) =>
        page.evaluate(() => {
          const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
          for (const el of document.querySelectorAll<HTMLElement>(".book .k-tok[data-i]")) {
            const r = el.getBoundingClientRect();
            if (r.left >= vp.left - 1 && r.right <= vp.right + 1 && r.top >= vp.top - 1)
              return Number(el.dataset["i"]);
          }
          return null;
        });

      /** The word is fully inside the book's page area. */
      const wordInBook = (page: Page, i: number) =>
        page.evaluate((n) => {
          const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
          const el = document.querySelector(`.book .k-tok[data-i="${n}"]`);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.left >= vp.left - 1 && r.right <= vp.right + 1 && r.top >= vp.top - 1;
        }, i);

      test("Book to Scroll keeps the word at the top of the page", async ({ page }) => {
        // Large type and one page at a time, so the story has several pages at any width.
        await openStory(page, "turn", { size: 4, spread: false });
        const where = page.locator(".book-left");
        const first = await where.textContent();
        // One page on (the story has two or three), so the word is well into the text.
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press("ArrowRight");
        await expect(where).not.toHaveText(first ?? "");
        await expect.poll(() => firstInBook(page)).not.toBeNull();
        const word = (await firstInBook(page))!;
        expect(word).toBeGreaterThan(0);
        await setPages(page, "Scroll");
        await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
        await expect.poll(() => wordAtTop(page)).toBe(word);
      });

      test("Scroll to Book opens the page that holds the word", async ({ page }) => {
        await openStory(page, "scroll", { size: 4, spread: false });
        await scrollTo(page, 900);
        // The place is read once the scrolling settles; wait for the progress line to move.
        await expect(page.locator(".scroll-left")).not.toHaveText(/^0%/);
        const word = (await topLine(page))!.i;
        await setPages(page, "Book");
        await expect(page.locator(".book .k-tok").first()).toBeVisible();
        // The page that holds the word is open, and it is not the first page.
        await expect.poll(() => wordInBook(page, word)).toBe(true);
        expect(await firstInBook(page)).toBeGreaterThan(0);
      });
    });
  }

  for (const pages of ["turn", "scroll"] as const) {
    test(`Read it again opens at the first word, after a resume too (${pages})`, async ({
      page,
    }) => {
      await page.setViewportSize(SIZES[0]!);
      await openStory(page, pages, { size: 4, spread: false });
      await onward(page, pages);
      await placeIsSaved(page);
      await page.reload();
      await expect(page.locator(".k-reader .k-tok").first()).toBeAttached();
      await settled(page);
      await expect.poll(() => firstInView(page)).toBeGreaterThan(0);
      await toFinish(page, pages);
      await page.getByRole("button", { name: "Read it again" }).click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await settled(page);
      expect(await firstInView(page)).toBe(0);
    });

    test(`a new number of words to learn keeps the place (${pages})`, async ({ page }) => {
      await page.setViewportSize(SIZES[0]!);
      await openStory(page, pages, { size: 4, spread: false });
      await onward(page, pages);
      const word = (await firstInView(page))!;
      expect(word).toBeGreaterThan(0);
      await page.locator(".k-reader").evaluate((el) => el.setAttribute("data-old", ""));
      const settings = page.getByRole("button", { name: "Reading settings" });
      await showControls(page);
      await settings.click();
      await page.getByRole("combobox", { name: "New words to learn per 150 words" }).click();
      await page.getByRole("option", { name: "2", exact: true }).click();
      // The text is drawn again from the new plan.
      await expect(page.locator(".k-reader[data-old]")).toHaveCount(0);
      await expect(page.locator(".k-reader .k-tok").first()).toBeAttached();
      await settled(page);
      await expect.poll(() => firstInView(page)).toBe(word);
    });
  }

  test.describe("the keyboard", () => {
    test.use({ viewport: SIZES[1]! });

    test("scrolls the text right after it opens, without a click", async ({ page }) => {
      await openStory(page, "scroll", { size: 4 });
      await page.reload();
      await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
      await settled(page);
      const flow = page.locator(".scroll-flow");
      // Opening neither scrolls nor draws a ring, and the scroller has a name.
      expect(await scrollTopOf(page)).toBe(0);
      expect(await flow.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
      const title = (await page.locator(".rbar-title").textContent())!;
      await expect(page.getByRole("region", { name: title })).toHaveClass(/scroll-flow/);
      let at = 0;
      for (const [key, dir] of [
        ["Space", 1],
        ["PageUp", -1],
        ["PageDown", 1],
        ["ArrowDown", 1],
        ["ArrowUp", -1],
        ["Home", -1],
        ["ArrowRight", 1],
        ["ArrowLeft", -1],
        ["End", 1],
      ] as const) {
        await page.keyboard.press(key);
        const now = await scrolledFrom(page, at);
        expect(Math.sign(now - at), key).toBe(dir);
        at = now;
      }
    });

    test("stays with a word, the settings and the word sheet", async ({ page }) => {
      await openStory(page, "scroll", { size: 4 });
      const words = page.locator(".scroll-flow .k-tok");
      await words.first().focus();
      await page.keyboard.press("ArrowRight");
      await expect(words.nth(1)).toBeFocused();
      expect(await scrollTopOf(page)).toBe(0);
      await page.keyboard.press("Space");
      await expect(page.locator(".inspector-panel:not([inert])")).toBeVisible();
      expect(await scrollTopOf(page)).toBe(0);
      await closeSheet(page);
      // Switching modes from the settings leaves the focus in them.
      await page.getByRole("button", { name: "Reading settings" }).click();
      await page.getByRole("radio", { name: "Book" }).click();
      await page.getByRole("radio", { name: "Scroll" }).click();
      await expect(page.locator(".scroll-flow")).toBeVisible();
      await expect(page.getByRole("radio", { name: "Scroll" })).toBeFocused();
    });
  });

  test.describe("on a computer", () => {
    test.use({ viewport: SIZES[1]! });

    test("the end card sits in the text's column", async ({ page }) => {
      await openStory(page);
      await scrollTo(page, 1e6);
      await expect(page.locator(".scroll-end")).toBeVisible();
      await settled(page);
      const box = (sel: string) =>
        page
          .locator(sel)
          .first()
          .evaluate((el) => {
            const r = el.getBoundingClientRect();
            return { x: Math.round(r.left), w: Math.round(r.width) };
          });
      const text = await box(".scroll-flow .k-reader p");
      for (const sel of [".page-end", ".reader-story-credit", ".scroll-end"]) {
        const b = await box(sel);
        expect(b, sel).toEqual(text);
      }
    });
  });
});

/** Paragraphs the demo hides words in, each its own page or close to it. */
const BLANKS = Array(12)
  .fill(
    "De markt is elke zaterdag open. Mijn buurvrouw koopt daar verse kaas en brood. Haar man heeft twee kinderen en een grote hond. De hond blaft hard als iemand langskomt.",
  )
  .join("\n\n");

/** The hidden blanks the reader can see, all of them, and the first word on screen with its top. */
const openBlanks = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector(".scroll-flow, .book-vp")!.getBoundingClientRect();
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect();
      return (
        r.bottom > view.top + 12 &&
        r.top < view.bottom &&
        r.right > view.left &&
        r.left < view.right
      );
    };
    const all = [...document.querySelectorAll<HTMLElement>("input.k-cloze")];
    const first = [...document.querySelectorAll<HTMLElement>(".k-reader .k-tok[data-i]")].find(
      seen,
    )!;
    const r = first.getBoundingClientRect();
    return {
      seen: all.filter(seen).map((el) => Number(el.dataset["blank"])),
      all: all.map((el) => Number(el.dataset["blank"])),
      first: { i: Number(first.dataset["i"]), top: Math.round(r.top) },
    };
  });

for (const size of SIZES)
  for (const mode of ["turn", "scroll"] as const)
    test(`Show answers opens the blanks on screen and no others (${mode}, ${size.width})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.addInitScript(
        (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
        mode,
      );
      await page.goto("/import?demo");
      await page.getByLabel("Dutch text", { exact: true }).fill(BLANKS);
      await page.getByRole("button", { name: "Add text" }).click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await tab(page, "Cloze");
      await shot(page, `answers-${mode}-${size.width}-before`);

      /** Press Show answers. The blanks on screen open, the others and the place stay. */
      const press = async () => {
        const more = page.getByRole("button", { name: "More reading options" });
        await showControls(page);
        await settled(page);
        const before = await openBlanks(page);
        await more.click();
        await page.getByRole("menuitem", { name: "Show answers" }).click();
        await settled(page);
        await page.waitForTimeout(SETTLE);
        const after = await openBlanks(page);
        expect(before.seen.length).toBeGreaterThan(0);
        expect(after.all).toEqual(before.all.filter((i) => !before.seen.includes(i)));
        expect(after.first).toEqual(before.first);
      };
      await press();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await shot(page, `answers-${mode}-${size.width}-${colorScheme}`);
      }
      // The same one screen on, with the blanks opened before still open.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(1200);
      await press();
    });

/** Twenty paragraphs of five sentences: long enough that the middle is far from the top. */
const LONG = Array.from({ length: 20 }, (_, q) =>
  Array.from(
    { length: 5 },
    (_, k) =>
      `De ${noun(q * 5 + k)} staat bij de ${noun(900 + q * 5 + k)} in het dorp en de buurvrouw koopt verse kaas.`,
  ).join(" "),
).join("\n\n");

/** A long text of one's own. */
async function openLong(page: Page, pages: Mode = "scroll"): Promise<void> {
  await page.addInitScript((p) => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p }));
  }, pages);
  await watchPlaceSaves(page);
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(LONG);
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page).toHaveURL(/\/read\//);
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await settled(page);
}

/**
 * Until the next load, the database takes `ms` longer to record each page as read. `saved`
 * gives the pages and places it has saved, in order.
 */
async function slowPages(page: Page, ms: number): Promise<{ saved: () => Promise<string[]> }> {
  await page.evaluate((wait) => {
    const saved: string[] = [];
    (window as unknown as { __saved: string[] }).__saved = saved;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      const text = JSON.stringify(msg) ?? "";
      const type = /Reading(Progress|Place)/.exec(text)?.[1];
      if (!type || !text.includes("INSERT INTO events")) return post.call(this, msg, ...rest);
      const { id } = msg as { id: number };
      this.addEventListener("message", (ev: MessageEvent<{ id?: number }>) => {
        if (ev.data?.id === id) saved.push(type);
      });
      setTimeout(() => post.call(this, msg, ...rest), type === "Progress" ? wait : 0);
    } as typeof Worker.prototype.postMessage;
  }, ms);
  return {
    saved: () => page.evaluate(() => (window as unknown as { __saved: string[] }).__saved),
  };
}

/** Text size by the keyboard, then the lines stand still again. */
async function textSize(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  await settled(page);
}

test.describe("the place in a slow database", () => {
  test.use({ viewport: SIZES[0]!, hasTouch: true, isMobile: true });

  for (const pages of ["scroll", "turn"] as const)
    for (const closed of [false, true])
      test(`opens on the saved word ${closed ? "when closed during" : "after"} a slow pass (${pages})`, async ({
        page,
      }) => {
        // The slow database alone takes some 20 s of this.
        test.setTimeout(120_000);
        await openLong(page, pages);
        // The help note does not come back after the reload, and Book's screens would move.
        await page.getByRole("button", { name: "Dismiss", exact: true }).click();
        await settled(page);
        const { saved } = await slowPages(page, 2000);
        if (pages === "scroll")
          await page
            .locator(".scroll-flow")
            .evaluate((el) => (el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.6));
        // Eight turns end inside a page, so its start is another word.
        else for (let k = 0; k < 8; k++) await onward(page, pages);
        /** No more of these are saved for `ms`. */
        const still = async (type: string, ms: number) => {
          let last = 0;
          await expect
            .poll(
              async () => {
                const was = last;
                last = (await saved()).filter((t) => t === type).length;
                return last > 0 && last === was;
              },
              { intervals: [ms], timeout: 40_000 },
            )
            .toBe(true);
        };
        await still("Place", PLACE_DELAY + 500);
        // A page is recorded after the place.
        await expect
          .poll(async () => (await saved()).join(" "), { timeout: 20_000 })
          .toContain("Place Progress");
        if (!closed) await still("Progress", 4000);
        const here = async () =>
          pages === "scroll" ? (await topLine(page))?.i : await firstInView(page);
        const word = await here();
        expect(word).toBeGreaterThan(300);
        await page.reload();
        await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
        await settled(page);
        await expect.poll(here).toBe(word);
      });
});

test.describe("the place through a reflow", () => {
  for (const [width, height] of [
    [360, 780],
    [375, 812],
    [390, 844],
    [412, 915],
    [430, 932],
    [768, 1024],
  ] as const) {
    test(`a reload at ${width} opens on the saved word, three times`, async ({ browser }) => {
      // Onboarding, the long text and three reloads took up to 84 s with nine workers.
      test.setTimeout(120_000);
      const phone = width < 700;
      const page = await browser.newPage({
        viewport: { width, height },
        hasTouch: phone,
        isMobile: phone,
      });
      await openLong(page);
      await page
        .locator(".scroll-flow")
        .evaluate((el) => (el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.6));
      await placeIsSaved(page);
      const word = (await topLine(page))!.i;
      const char = (await placeSaves(page)).at(-1)!.char;
      // On each reload the lines move twice while the text opens, as when its font comes late.
      // The text grows on the flow's first scroll and goes back a frame after the scroll that
      // corrects it, once the flow has seen that scroll.
      await page.addInitScript(() => {
        const w = window as unknown as { __reflows: number };
        w.__reflows = 0;
        document.addEventListener(
          "scroll",
          (e) => {
            const flow = e.target;
            if (!(flow instanceof HTMLElement) || !flow.matches(".scroll-flow")) return;
            if (w.__reflows >= 2) return;
            w.__reflows++;
            if (w.__reflows === 1) flow.style.setProperty("--reader-size", "22px");
            else requestAnimationFrame(() => flow.style.removeProperty("--reader-size"));
          },
          true,
        );
      });
      for (let k = 1; k <= 3; k++) {
        await page.reload();
        await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
        await settled(page);
        expect(
          await page.evaluate(() => (window as unknown as { __reflows: number }).__reflows),
          `reload ${k}: the lines moved twice`,
        ).toBe(2);
        // A place read while opening is saved this long after it.
        await page.waitForTimeout(PLACE_DELAY + 500);
        expect((await topLine(page))?.i, `reload ${k}`).toBe(word);
        expect(
          (await placeSaves(page)).map((s) => s.char).filter((c) => c !== char),
          `reload ${k}`,
        ).toEqual([]);
      }
      await page.close();
    });
  }

  test.describe("while the text scrolls", () => {
    test.use({ viewport: SIZES[0]!, hasTouch: true, isMobile: true });

    /** The first paragraph grows by `px`, as when its English comes in, once past `from`. */
    const growAt = (page: Page, from: number, px: number) =>
      page.evaluate(
        ([start, by]) =>
          new Promise<void>((done) => {
            const el = document.querySelector<HTMLElement>(".scroll-flow")!;
            const look = () => {
              if (el.scrollTop < start!) return void requestAnimationFrame(look);
              el.querySelector<HTMLElement>(".k-reader p")!.style.paddingTop = `${by}px`;
              done();
            };
            look();
          }),
        [from, px] as const,
      );

    test("a volume key's step goes on when the lines move", async ({ page }) => {
      await withVolumeKeys(page);
      await openLong(page);
      await scrollTo(page, 2400);
      await placeIsSaved(page);
      const start = await scrollTopOf(page);
      // A step on its own.
      await pressVolume(page, 1);
      const one = (await scrolledFrom(page, start)) - start;
      expect(one).toBeGreaterThan(400);
      const from = start + one;
      const grown = growAt(page, from + 60, 300);
      await pressVolume(page, 1);
      await grown;
      await expect.poll(() => scrollTopOf(page)).toBeGreaterThan(from + one + 298);
      await settled(page);
      expect(Math.abs((await scrollTopOf(page)) - (from + one + 300))).toBeLessThanOrEqual(2);
    });

    test("the word scrolled to is the one saved when the lines move before it is read", async ({
      page,
    }) => {
      await openLong(page);
      await scrollTo(page, 2400);
      await placeIsSaved(page);
      const saves = (await placeSaves(page)).length;
      // One more small scroll in the frame after the lines moved, as a finger makes.
      await page.locator(".scroll-flow").evaluate(
        (el) =>
          new Promise<void>((done) => {
            el.scrollTop += 600;
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                el.querySelector<HTMLElement>(".k-reader p")!.style.paddingTop = "300px";
                el.scrollTop += 50;
                done();
              }),
            );
          }),
      );
      await placeIsSaved(page, saves + 1);
      await settled(page);
      // 650 px on in the old lines, and the 300 px the text above grew by.
      expect(Math.abs((await scrollTopOf(page)) - 3350)).toBeLessThanOrEqual(2);
      const word = (await topLine(page))!.i;
      await page.reload();
      await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
      await settled(page);
      await expect.poll(async () => (await topLine(page))?.i).toBe(word);
    });
  });

  for (const size of SIZES) {
    test.describe(`${size.width}x${size.height}`, () => {
      test.use({ viewport: size, hasTouch: size.width < 700, isMobile: size.width < 700 });

      test("text size steps there and back keep the first word", async ({ page }) => {
        await openLong(page);
        await scrollTo(page, 2400);
        await placeIsSaved(page);
        const word = (await topLine(page))!.i;
        const char = (await placeSaves(page)).at(-1)!.char;
        for (const key of ["Control+=", "Control+=", "Control+-", "Control+0"])
          await textSize(page, key);
        expect((await topLine(page))?.i).toBe(word);
        await page.waitForTimeout(PLACE_DELAY + 500);
        expect((await placeSaves(page)).map((s) => s.char).filter((c) => c !== char)).toEqual([]);
      });
    });
  }

  test.describe("on a computer", () => {
    test.use({ viewport: SIZES[1]! });

    // It passed before the fix too. It checks that the word panel does not move the text.
    test("the word panel opening and closing leaves the text where it was", async ({ page }) => {
      await openLong(page);
      await scrollTo(page, 2400);
      await placeIsSaved(page);
      // First the text size goes one step up and back.
      for (const key of ["Control+=", "Control+0"]) await textSize(page, key);
      const top = await scrollTopOf(page);
      const word = (await topLine(page))!.i;
      await page.locator(`.scroll-flow .k-tok[data-i="${await lowestWord(page)}"]`).click();
      await expect(page.locator(".inspector-panel:not([inert])")).toBeVisible();
      await settled(page);
      await closeSheet(page);
      await settled(page);
      expect(await scrollTopOf(page)).toBe(top);
      expect((await topLine(page))?.i).toBe(word);
    });

    test("Justify keeps the reader's line, also when the word panel opens after it", async ({
      page,
    }) => {
      await openLong(page);
      // A word broken over two lines by a hyphen goes to the top, its second line on the edge.
      const split = await page.locator(".scroll-flow").evaluate((el, fade) => {
        const words = [...el.querySelectorAll<HTMLElement>(".k-tok[data-i]")];
        const w = words.find((t) => Number(t.dataset["i"]) > 300 && t.getClientRects().length > 1);
        if (!w) return null;
        const last = [...w.getClientRects()].at(-1)!;
        el.scrollTop += last.top - (el.getBoundingClientRect().top + fade) + 2;
        return Number(w.dataset["i"]);
      }, FADE);
      expect(split, "a word broken over two lines").not.toBeNull();
      await placeIsSaved(page);
      expect((await topLine(page))?.i).toBe(split);
      /** Where the word ends: the top of its last line, from the clear top. */
      const line = () =>
        page.evaluate(
          ([i, fade]) => {
            const el = document.querySelector(".scroll-flow")!;
            const w = el.querySelector(`.k-tok[data-i="${i}"]`)!;
            const top = [...w.getClientRects()].at(-1)!.top;
            return Math.round(top - el.getBoundingClientRect().top - fade!);
          },
          [split, FADE] as const,
        );
      const was = await line();
      await page.getByRole("button", { name: "Reading settings" }).click();
      await page.getByRole("button", { name: /^Justify/ }).click();
      await page.keyboard.press("Escape");
      await settled(page);
      expect(await line(), "after Justify").toBe(was);
      const top = await scrollTopOf(page);
      const first = (await topLine(page))?.i;
      await page.locator(`.scroll-flow .k-tok[data-i="${await lowestWord(page)}"]`).click();
      await expect(page.locator(".inspector-panel:not([inert])")).toBeVisible();
      await settled(page);
      await closeSheet(page);
      await settled(page);
      expect(await scrollTopOf(page)).toBe(top);
      expect((await topLine(page))?.i, "after the word panel").toBe(first);
    });
  });
});

// SCROLL_SHOTS=<dir>: the book and the scroll side by side, for looking at.
test.describe("screenshots", () => {
  test.skip(!SHOTS, "set SCROLL_SHOTS to save screenshots");
  for (const size of SIZES) {
    for (const theme of ["light", "dark"] as const) {
      for (const mode of ["turn", "scroll"] as const) {
        test(`${mode} ${size.width} ${theme}`, async ({ browser }) => {
          const page = await browser.newPage({ viewport: size, colorScheme: theme });
          await open(page, mode);
          const name = mode === "turn" ? "book" : "scroll";
          for (const [tabName, key] of [
            ["Read", "read"],
            ["Gloss", "gloss"],
            ["Cloze", "cloze"],
            ["Side by side", "sbs"],
          ] as const) {
            await tab(page, tabName);
            await shot(page, `${name}-${key}-${size.width}-${theme}`);
          }
          if (mode === "scroll") {
            await tab(page, "Read");
            await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = 140));
            await shot(page, `${name}-scrolled-${size.width}-${theme}`);
            await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = el.scrollHeight));
            await shot(page, `${name}-end-${size.width}-${theme}`);
          }
          await page.close();
        });
      }
    }
  }

  for (const size of SIZES) {
    for (const theme of ["light", "dark"] as const) {
      for (const mode of ["turn", "scroll"] as const) {
        test(`story ${mode} ${size.width} ${theme}`, async ({ browser }) => {
          const page = await browser.newPage({ viewport: size, colorScheme: theme });
          await openStory(page, mode);
          const name = mode === "turn" ? "book" : "scroll";
          await shot(page, `${name}-story-read-${size.width}-${theme}`);
          await tab(page, "Gloss");
          await shot(page, `${name}-story-gloss-${size.width}-${theme}`);
          await tab(page, "Read");
          if (mode === "scroll") {
            await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = 200));
            await shot(page, `${name}-story-scrolled-${size.width}-${theme}`);
            await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = el.scrollHeight));
            await shot(page, `${name}-story-end-${size.width}-${theme}`);
          }
          await page.close();
        });
      }
    }
  }
});
