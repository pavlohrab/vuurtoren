/**
 * Contents and bookmarks together, on a 360 px phone and a computer, in Book and in Scroll: jump
 * from Contents, bookmark the page, the float with the bars down, the scrub bar's tick (snap, and
 * a text size change moves it), and a removal from Contents with Undo. Also a text with no
 * headings and no bookmarks, a bookmark on a paragraph over two Book pages, and Contents beside
 * the word card on a computer. `READER_CONTENTS_SHOTS=<dir>` also saves screenshots there.
 */
import { type Page, expect, test } from "@playwright/test";
import {
  PARA,
  barsUp,
  boxOf,
  emptyMiddle,
  expectSameBox,
  openContents,
  openPasted,
  shot,
  withHeadings,
} from "./reader.js";

const SHOTS = process.env["READER_CONTENTS_SHOTS"];

const PHONE = { viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true };
const COMPUTER = { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false };

/** Long enough for many Book pages: each heading, then two paragraphs. */
const LONG = withHeadings(30, `${PARA} ${PARA}\n\n${PARA}`);

const ribbon = (page: Page) => page.locator(".topbar .ribbon");
/** The scrub bar; with the bars down it is hidden but keeps its place. */
const scrub = (page: Page) => page.locator('.book-scrub input[aria-label="Where in the text"]');
const ticks = (page: Page) => page.locator(".book-scrub-tick");
const bookmarkRows = (page: Page) => page.locator(".contents-bm");

/** "Page 3 of 40" (· Bookmark): the page the scrub bar is on, from 1. */
async function scrubPage(page: Page): Promise<number> {
  const text = (await scrub(page).getAttribute("aria-valuetext")) ?? "";
  return Number(/Page (\d+)/.exec(text)?.[1] ?? NaN);
}

/** The scrub bar's track: where page 1's centre is and how far apart the pages are, in px. */
async function track(page: Page): Promise<{ y: number; first: number; perPage: number }> {
  const box = (await scrub(page).boundingBox())!;
  const pages = Number(await scrub(page).getAttribute("max"));
  // The thumb is 14 px: its centre runs 7 px in from each end (BookScrub.tsx).
  return { y: box.y + box.height / 2, first: box.x + 7, perPage: (box.width - 14) / (pages - 1) };
}

/** Drag the scrub bar's thumb from page 1 to `x`, and let go. A jump on a phone puts the bars away. */
async function dragScrubTo(page: Page, x: number): Promise<void> {
  await barsUp(page);
  const t = await track(page);
  await page.mouse.move(t.first, t.y);
  await page.mouse.down();
  await page.mouse.move(x, t.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
}

/** The centre of the one tick on the scrub bar, in px. */
async function tickX(page: Page): Promise<number> {
  await expect(ticks(page)).toHaveCount(1);
  const box = (await ticks(page).boundingBox())!;
  return box.x + box.width / 2;
}

/** The page (from 1) the one tick stands on. */
async function tickPage(page: Page): Promise<number> {
  const t = await track(page);
  return Math.round(((await tickX(page)) - t.first) / t.perPage) + 1;
}

for (const [name, size] of [
  ["phone 360px", PHONE],
  ["computer 1440px", COMPUTER],
] as const) {
  for (const pages of ["turn", "scroll"] as const) {
    const mode = pages === "turn" ? "book" : "scroll";
    test.describe(`${name}, ${mode}`, () => {
      test.use(size);

      test("jump from Contents, bookmark, bars down, the tick, remove with Undo", async ({
        page,
      }) => {
        await openPasted(page, { pages, turn: "none" }, LONG);

        // Jump from Contents: the heading's first word is on the screen.
        await openContents(page);
        await page.locator(".contents-row", { hasText: /^Hoofdstuk 20/ }).click();
        if (size.hasTouch)
          await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
        else await page.getByRole("button", { name: "Close Contents" }).click();
        await page.waitForTimeout(500);
        const heading = page.locator(".k-tok", { hasText: /^Hoofdstuk$/ }).nth(19);
        await expect(heading).toBeInViewport();
        if (pages === "turn") expect(await scrubPage(page)).toBeGreaterThan(1);

        // Bookmark it from the bar.
        await barsUp(page);
        await expect(ribbon(page)).toHaveAttribute("aria-pressed", "false");
        await ribbon(page).click();
        await expect(ribbon(page)).toHaveAttribute("aria-pressed", "true");
        const marked = pages === "turn" ? await scrubPage(page) : 0;

        // Bars down: ⋯ and the filled ribbon float exactly where the bar has them.
        const barMore = await boxOf(page, '.topbar [aria-label="More reading options"]');
        const barRibbon = await boxOf(page, ".topbar .ribbon");
        const spot = await emptyMiddle(page);
        await page.mouse.click(spot.x, spot.y);
        await expect(page.locator("html")).toHaveAttribute("data-book-bare", "");
        await page.waitForTimeout(500);
        expectSameBox(barMore, await boxOf(page, ".book-margin-more"), "⋯");
        expectSameBox(barRibbon, await boxOf(page, ".book-margin-ribbon"), "ribbon");
        await expect(page.locator(".book-margin-ribbon")).toHaveAttribute("aria-pressed", "true");
        await shot(page, SHOTS, `${size.viewport.width}-${mode}-bookmarked-down`);
        await barsUp(page);

        if (pages === "turn") {
          // One tick, on the marked page.
          const t = await track(page);
          expect(await tickPage(page)).toBe(marked);
          // Back to page 1, then a drag that stops beside the tick lands on it.
          await dragScrubTo(page, t.first);
          expect(await scrubPage(page)).toBe(1);
          await expect(ribbon(page)).toHaveAttribute("aria-pressed", "false");
          // Past half a page from the tick (rounding alone would miss it) but within the 8 px snap.
          const off = Math.min(7.5, Math.max(t.perPage * 0.6, 2));
          await dragScrubTo(page, (await tickX(page)) + off);
          expect(await scrubPage(page)).toBe(marked);
          await barsUp(page);
          await expect(scrub(page)).toHaveAttribute("aria-valuetext", /· Bookmark$/);
          await expect(ribbon(page)).toHaveAttribute("aria-pressed", "true");

          // A larger text size lays the pages out again: the tick moves to its page's new number.
          const pagesBefore = Number(await scrub(page).getAttribute("max"));
          await page.keyboard.press("Control+=");
          await page.keyboard.press("Control+=");
          await expect
            .poll(async () => Number(await scrub(page).getAttribute("max")))
            .toBeGreaterThan(pagesBefore);
          await page.waitForTimeout(500);
          await expect.poll(() => tickPage(page)).toBeGreaterThan(marked);
          await dragScrubTo(page, (await track(page)).first);
          await dragScrubTo(page, await tickX(page));
          await barsUp(page);
          await expect(scrub(page)).toHaveAttribute("aria-valuetext", /· Bookmark$/);
          await expect(ribbon(page)).toHaveAttribute("aria-pressed", "true");
          await shot(page, SHOTS, `${size.viewport.width}-${mode}-tick-after-size`);
        } else {
          // Scroll has no ticks; the bar's ribbon stands for the paragraph at the top.
          await expect(ticks(page)).toHaveCount(0);
        }

        // Remove it from Contents, then Undo brings it back.
        await openContents(page);
        await expect(bookmarkRows(page)).toHaveCount(1);
        await bookmarkRows(page)
          .getByRole("button", { name: /^Remove the bookmark at / })
          .click();
        await expect(bookmarkRows(page)).toHaveCount(0);
        await expect(page.locator(".k-toast-title")).toHaveText("You removed the bookmark.");
        if (pages === "turn") await expect(ticks(page)).toHaveCount(0);
        await shot(page, SHOTS, `${size.viewport.width}-${mode}-removed`);
        await page.getByRole("button", { name: "Undo" }).click();
        await expect(bookmarkRows(page)).toHaveCount(1);
        if (pages === "turn") await expect(ticks(page)).toHaveCount(1);
      });

      test("a text with no headings and no bookmarks", async ({ page }) => {
        await openPasted(page, { pages, turn: "none" }, `${PARA}\n\n${PARA}\n\n${PARA}`, "Kort");
        await openContents(page);
        await expect(page.locator(".contents-empty")).toHaveText(
          "This text has no headings or bookmarks.",
        );
        await expect(page.locator(".contents-row, .contents-bm")).toHaveCount(0);
        await expect(page.locator(".contents-panel").getByRole("tab")).toHaveText([
          "Contents",
          "Highlights",
        ]);
        await expect(ticks(page)).toHaveCount(0);
        await expect(page.locator(".margin-mark")).toHaveCount(0);
        await expect(ribbon(page)).toHaveAttribute("aria-pressed", "false");
        await shot(page, SHOTS, `${size.viewport.width}-${mode}-empty`);
      });
    });
  }

  test.describe(`${name}, book: a paragraph over two pages`, () => {
    test.use(size);

    test("both pages show the ribbon filled, one tick on the page it heads", async ({ page }) => {
      // A short paragraph, then one long enough to run on past the first page.
      const long = Array.from({ length: 40 }, () => PARA).join(" ");
      await openPasted(page, { pages: "turn", turn: "none" }, `${PARA}\n\n${long}`, "Lang");
      await barsUp(page);
      expect(await scrubPage(page)).toBe(1);
      // Page 2 opens inside the long paragraph: its bookmark is that paragraph.
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(400);
      await barsUp(page);
      expect(await scrubPage(page)).toBe(2);
      await ribbon(page).click();
      await expect(ribbon(page)).toHaveAttribute("aria-pressed", "true");
      // The arrow keys turn while no button has the focus.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      // Page 1 holds the paragraph's start: filled there too.
      await page.keyboard.press("ArrowLeft");
      await page.waitForTimeout(400);
      await barsUp(page);
      expect(await scrubPage(page)).toBe(1);
      await expect(ribbon(page)).toHaveAttribute("aria-pressed", "true");
      await shot(page, SHOTS, `${size.viewport.width}-spanning-page1`);
      // One tick, on page 2, the first page that opens in the paragraph.
      expect(await tickPage(page)).toBe(2);
      // Contents says the same page.
      await openContents(page);
      await expect(bookmarkRows(page)).toHaveCount(1);
      await expect(bookmarkRows(page).locator(".contents-page")).toHaveText("Page 2");
    });
  });
}

test.describe("computer 1440px: Contents beside the word card", () => {
  test.use(COMPUTER);
  for (const pages of ["turn", "scroll"] as const) {
    test(`${pages === "turn" ? "Book" : "Scroll"}: three columns, the footer centred on the text`, async ({
      page,
    }) => {
      await openPasted(page, { pages, turn: "none" }, withHeadings(8));
      await page.locator(".k-reader .k-tok").nth(3).click();
      const card = page.locator(".inspector-panel:not([inert])");
      await expect(card).toBeVisible();
      await openContents(page);
      await expect(card).toBeVisible();
      await page.waitForTimeout(400);

      const panel = await boxOf(page, ".contents-panel");
      const text = await boxOf(page, pages === "turn" ? ".book-vp" : ".scroll-flow");
      const words = await boxOf(page, ".inspector-panel:not([inert])");
      // Side by side, left to right, none over another.
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(text.x + 1);
      expect(text.x + text.width).toBeLessThanOrEqual(words.x + 1);
      expect(words.x + words.width).toBeLessThanOrEqual(1440 + 1);
      expect(text.width).toBeGreaterThan(300);
      // The footer under the text stands on the text column's centre line.
      const foot = await boxOf(page, ".book-chrome");
      expect(Math.abs(foot.x + foot.width / 2 - (text.x + text.width / 2))).toBeLessThanOrEqual(2);
      await shot(page, SHOTS, `computer-${pages}-contents-and-card`);
    });
  }
});

for (const width of [360, 412]) {
  for (const pages of ["turn", "scroll"] as const) {
    test.describe(`phone ${width}px, ${pages === "turn" ? "book" : "scroll"}: the focus after a jump`, () => {
      test.use({ viewport: { width, height: 760 }, hasTouch: true, isMobile: true });

      test("a jump that moves the text puts the focus in the text at the heading, never on the page", async ({
        page,
      }) => {
        // Book with its page turn as a learner has it.
        await openPasted(page, { pages }, LONG);
        for (const n of [20, 7]) {
          await openContents(page);
          await page
            .locator(".contents-row", { hasText: new RegExp(`^Hoofdstuk ${n}(?!\\d)`) })
            .click();
          await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
          // The focus on a word of the heading jumped to.
          await expect
            .poll(() =>
              page.evaluate(() => {
                const at = document.activeElement;
                return at?.closest(".k-head")?.textContent?.trim() ?? at?.tagName ?? "none";
              }),
            )
            .toBe(`Hoofdstuk ${n}`);
          // Focusing it did not move the text again.
          const where = () =>
            page.evaluate(
              (book) =>
                book
                  ? document.querySelector(".book-left")!.textContent
                  : String(document.querySelector(".scroll-flow")!.scrollTop),
              pages === "turn",
            );
          const landed = await where();
          await page.waitForTimeout(400);
          expect(await where()).toBe(landed);
          await shot(page, SHOTS, `${width}-${pages}-focus-after-jump-${n}`);
        }
      });
    });
  }
}
