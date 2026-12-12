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
  await page.waitForTimeout(500);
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
  await page.waitForTimeout(400);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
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

/** The story onboarding suggests, long enough to scroll, in Scroll, with two words tapped. */
async function openStory(page: Page, pages: Mode = "scroll"): Promise<void> {
  await page.addInitScript(
    (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
    pages,
  );
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  const words = page.locator(".k-reader .k-tok");
  for (const i of [0, 3, 6]) await words.nth(i).click({ force: true });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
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
      await page.waitForTimeout(500);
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

    test("the place is the first word below the fade", async ({ page }) => {
      await openStory(page);
      await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = 300));
      // The place is saved after the pause; reopening puts that word back at the top.
      await page.waitForTimeout(2200);
      await page.reload();
      await expect(page.locator(".scroll-flow .k-tok").first()).toBeVisible();
      await page.waitForTimeout(600);
      const gap = await page.evaluate(() => {
        const root = document.querySelector(".scroll-flow")!;
        const top = root.getBoundingClientRect().top + 12;
        for (const w of root.querySelectorAll(".k-tok[data-i]")) {
          const r = w.getBoundingClientRect();
          if (r.bottom > top) return r.top - top;
        }
        return null;
      });
      expect(gap).not.toBeNull();
      // The first word with any part under the fade starts at the fade's edge or a little above.
      expect(Math.abs(gap!)).toBeLessThan(30);
    });
  });

  test.describe("on a computer", () => {
    test.use({ viewport: SIZES[1]! });

    test("the end card sits in the text's column", async ({ page }) => {
      await openStory(page);
      await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = el.scrollHeight));
      await page.waitForTimeout(400);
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
            await page.waitForTimeout(400);
            await shot(page, `${name}-scrolled-${size.width}-${theme}`);
            await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = el.scrollHeight));
            await page.waitForTimeout(400);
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
            await page.waitForTimeout(400);
            await shot(page, `${name}-story-scrolled-${size.width}-${theme}`);
            await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = el.scrollHeight));
            await page.waitForTimeout(400);
            await shot(page, `${name}-story-end-${size.width}-${theme}`);
          }
          await page.close();
        });
      }
    }
  }
});
