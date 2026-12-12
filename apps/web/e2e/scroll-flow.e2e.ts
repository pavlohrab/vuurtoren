/**
 * Scroll looks like the book: the same text column, the English under a word in Gloss, and the
 * same paper. Each check opens the same text once as a book and once as a scroll.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

const SHOTS = process.env["SCROLL_SHOTS"];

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

async function tab(page: Page, name: string): Promise<void> {
  const tabEl = page.getByRole("tab", { name });
  if (await tabEl.isVisible()) await tabEl.click();
  else {
    // A phone has the modes in a menu.
    const modeBtn = page.getByRole("button", { name: /^Reading mode:/ });
    if (!(await modeBtn.isVisible()))
      await page.getByRole("button", { name: "Reading controls" }).click();
    await modeBtn.click();
    await page.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
  }
  await settled(page);
}

/** Switch the page mode in the reading settings. */
async function setPages(page: Page, name: "Book" | "Scroll"): Promise<void> {
  const settings = page.getByRole("button", { name: "Reading settings" });
  if (!(await settings.isVisible()))
    await page.getByRole("button", { name: "Reading controls" }).click();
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
    const saves: { id: number; done: boolean }[] = [];
    (window as unknown as { __placeSaves: typeof saves }).__placeSaves = saves;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: unknown, ...rest: never[]) {
      const m = msg as { id?: number } | null;
      if (m && typeof m.id === "number" && JSON.stringify(m).includes("ReadingPlace")) {
        const save = { id: m.id, done: false };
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
    () => (window as unknown as { __placeSaves: { done: boolean }[] }).__placeSaves ?? [],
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
