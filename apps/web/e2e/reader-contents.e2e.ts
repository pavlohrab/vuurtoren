/**
 * Contents and bookmarks together, on a 360 px phone and a computer, in Book and in Scroll: jump
 * from Contents, bookmark the page, the float with the bars down, the scrub bar's tick (snap, and
 * a text size change moves it), and a removal from Contents with Undo. Also a text with no
 * headings and no bookmarks, a bookmark on a paragraph over two Book pages, and Contents beside
 * the word card on a computer. Search in this text: results grouped under their headings, a tap
 * that jumps and marks, Clear; a match inside a heading, a 300-page text, and the results under a
 * phone's keyboard. `READER_CONTENTS_SHOTS=<dir>` also saves screenshots there.
 */
import { type Page, expect, test } from "@playwright/test";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import {
  type Box,
  PARA,
  barsUp,
  boxOf,
  emptyMiddle,
  expectInBand,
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

const ribbon = (page: Page) => page.locator(".rbar .ribbon");
/** The scrub bar; with the bars down it is hidden but keeps its place. */
const scrub = (page: Page) => page.locator('.book-scrub input[aria-label="Where in the text"]');
const ticks = (page: Page) => page.locator(".book-scrub-tick");
const bookmarkRows = (page: Page) => page.locator(".contents-bm");
const searchField = (page: Page) => page.getByRole("searchbox", { name: "Search this text" });
const hits = (page: Page) => page.locator(".search-hit");
/** Every match's faint line, and the one jumped to's mark, in the text. */
const tints = (page: Page) => page.locator('.hl-box[data-c="found"]');
const marks = (page: Page) => page.locator('.hl-box[data-c="match"]');

/** About 300 Book pages on a 360 px phone: 160 headings, each with three long paragraphs. */
const HUGE = withHeadings(160, [1, 2, 3].map(() => `${PARA} ${PARA} ${PARA}`).join("\n\n"));

/** Open Contents and type `q` in its search field; the results show. */
async function searchFor(page: Page, q: string): Promise<void> {
  await openContents(page);
  await searchField(page).fill(q);
  await expect(page.locator(".contents-results")).toBeVisible();
}

/** The two boxes overlap. */
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** "Page 3 of 40" (· Bookmark): the page the scrub bar is on, from 1. */
async function scrubPage(page: Page): Promise<number> {
  const text = (await scrub(page).getAttribute("aria-valuetext")) ?? "";
  return Number(/Page (\d+)/.exec(text)?.[1] ?? NaN);
}

/** The scrub bar's track: where page 1's center is and how far apart the pages are, in px. */
async function track(page: Page): Promise<{ y: number; first: number; perPage: number }> {
  const box = (await scrub(page).boundingBox())!;
  const pages = Number(await scrub(page).getAttribute("max"));
  // The thumb is 14 px: its center runs 7 px in from each end (BookScrub.tsx).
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

/** The center of the one tick on the scrub bar, in px. */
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

        // Bars down: on a computer ⋯ and the filled ribbon float exactly where the bar has them;
        // on a phone they sit in the band at the bar's x centre, clear of the text.
        const barMore = await boxOf(page, '.rbar [aria-label="More reading options"]');
        const barRibbon = await boxOf(page, ".rbar .ribbon");
        const spot = await emptyMiddle(page);
        await page.mouse.click(spot.x, spot.y);
        await expect(page.locator("html")).toHaveAttribute("data-book-bare", "");
        await page.waitForTimeout(500);
        if (size.hasTouch) {
          await expectInBand(page, barMore, await boxOf(page, ".book-margin-more"), "⋯");
          await expectInBand(page, barRibbon, await boxOf(page, ".book-margin-ribbon"), "ribbon");
        } else {
          expectSameBox(barMore, await boxOf(page, ".book-margin-more"), "⋯");
          expectSameBox(barRibbon, await boxOf(page, ".book-margin-ribbon"), "ribbon");
        }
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
          await expect(scrub(page)).toHaveAttribute("aria-valuetext", /, bookmark$/);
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
          await expect(scrub(page)).toHaveAttribute("aria-valuetext", /, bookmark$/);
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

      test("search: grouped results, a tap jumps and marks, Clear takes the marks away", async ({
        page,
      }) => {
        await openPasted(page, { pages, turn: "none" }, LONG);
        // "dorp" ends each PARA: three under each of the 30 headings.
        await searchFor(page, "dorp");
        await expect(page.locator(".contents-results .hl-count")).toHaveText(
          "“dorp” is in this text 90 times.",
        );
        await expect(page.locator(".contents-tabs")).toBeHidden();
        const groups = page.locator(".search-group");
        await expect(groups).toHaveCount(30);
        await expect(groups.first()).toHaveText("Hoofdstuk 1");
        await expect(hits(page)).toHaveCount(90);
        await expect(hits(page).first().locator("mark")).toHaveText("dorp");
        // Page N in Book only.
        const pageLabels = page.locator(".search-page");
        if (pages === "turn") {
          await expect(pageLabels).toHaveCount(90);
          await expect(pageLabels.first()).toHaveText(/^Page \d+$/);
        } else await expect(pageLabels).toHaveCount(0);
        // Every match on show has its faint line.
        await expect.poll(() => tints(page).count()).toBeGreaterThan(0);
        await shot(page, SHOTS, `${size.viewport.width}-${mode}-search-results`);

        // A tap on Hoofdstuk 20's first result jumps to it and marks it.
        const hit = page
          .locator(".hl-section", {
            has: page.locator(".search-group", { hasText: /^Hoofdstuk 20$/ }),
          })
          .locator(".search-hit")
          .first();
        const label = pages === "turn" ? await hit.locator(".search-page").textContent() : null;
        await hit.click();
        if (size.hasTouch)
          await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
        await page.waitForTimeout(500);
        const word = page.locator(".k-tok", { hasText: /^dorp$/ }).nth(19 * 3);
        await expect(word).toBeInViewport();
        await expect(marks(page).first()).toBeInViewport();
        expect(
          overlaps((await word.boundingBox())!, (await marks(page).first().boundingBox())!),
        ).toBe(true);
        // The page the list gave is the page it went to.
        if (label) expect(`Page ${await scrubPage(page)}`).toBe(label);
        await shot(page, SHOTS, `${size.viewport.width}-${mode}-search-marked`);

        // The list keeps the search and shows the result jumped to.
        if (size.hasTouch) await openContents(page);
        await expect(searchField(page)).toHaveValue("dorp");
        await expect(hits(page).and(page.locator("[aria-current]"))).toHaveCount(1);
        await expect(tints(page).first()).toBeAttached();

        // Clear: the field empties, the tabs come back, every line and mark goes.
        await page.getByRole("button", { name: "Clear the search" }).click();
        await expect(searchField(page)).toHaveValue("");
        await expect(searchField(page)).toBeFocused();
        await expect(page.locator(".contents-results")).toHaveCount(0);
        await expect(page.locator(".contents-tabs")).toBeVisible();
        await expect(tints(page)).toHaveCount(0);
        await expect(marks(page)).toHaveCount(0);
      });

      test("search: a match inside a heading, and none at all", async ({ page }) => {
        await openPasted(page, { pages, turn: "none" }, LONG);
        await searchFor(page, "hoofdstuk 7");
        await expect(page.locator(".contents-results .hl-count")).toHaveText(
          "“hoofdstuk 7” is in this text 1 time.",
        );
        // The heading is its own group.
        await expect(page.locator(".search-group")).toHaveText(["Hoofdstuk 7"]);
        await expect(hits(page).locator("mark")).toHaveText("Hoofdstuk 7");
        await hits(page).click();
        if (size.hasTouch)
          await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
        await page.waitForTimeout(500);
        const head = page.locator(".k-head", { hasText: /^Hoofdstuk 7$/ });
        await expect(head).toBeInViewport();
        await expect(marks(page).first()).toBeInViewport();
        expect(
          overlaps((await head.boundingBox())!, (await marks(page).first().boundingBox())!),
        ).toBe(true);
        await shot(page, SHOTS, `${size.viewport.width}-${mode}-search-heading`);

        if (size.hasTouch) await openContents(page);
        await searchField(page).fill("xyzzy");
        await expect(page.locator(".contents-results .contents-empty")).toHaveText(
          "“xyzzy” is not in this text.",
        );
        await expect(hits(page)).toHaveCount(0);
        await expect(tints(page)).toHaveCount(0);
      });

      test("search: a 300-page text, the first 200 results, a jump to its end", async ({
        page,
      }) => {
        test.setTimeout(120_000);
        await openPasted(page, { pages, turn: "none" }, HUGE, "Driehonderd bladzijden", 40_000);
        if (pages === "turn" && size.hasTouch)
          expect(Number(await scrub(page).getAttribute("max"))).toBeGreaterThanOrEqual(300);
        // "dorp" is in the text 1,440 times.
        await searchFor(page, "dorp");
        await expect(page.locator(".contents-results .hl-count")).toHaveText(
          "“dorp” is in this text more than 200 times. Here are the first 200.",
        );
        await expect(hits(page)).toHaveCount(200);

        // The last heading, near the text's end.
        await searchField(page).fill("hoofdstuk 160");
        await expect(page.locator(".contents-results .hl-count")).toHaveText(
          "“hoofdstuk 160” is in this text 1 time.",
        );
        const label =
          pages === "turn" ? await hits(page).locator(".search-page").textContent() : null;
        await hits(page).click();
        if (size.hasTouch)
          await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
        await page.waitForTimeout(800);
        const head = page.locator(".k-head", { hasText: /^Hoofdstuk 160$/ });
        await expect(head).toBeInViewport();
        await expect(marks(page).first()).toBeInViewport();
        if (label) {
          const at = await scrubPage(page);
          expect(`Page ${at}`).toBe(label);
          if (size.hasTouch) expect(at).toBeGreaterThan(290);
        }
        await shot(page, SHOTS, `${size.viewport.width}-${mode}-search-300-pages`);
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
    test(`${pages === "turn" ? "Book" : "Scroll"}: three columns, the footer centered on the text`, async ({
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
      // The footer under the text stands on the text column's center line.
      const foot = await boxOf(page, ".book-chrome");
      expect(Math.abs(foot.x + foot.width / 2 - (text.x + text.width / 2))).toBeLessThanOrEqual(2);
      await shot(page, SHOTS, `computer-${pages}-contents-and-card`);
    });
  }
});

/** The card is open as a column. */
const cardColumn = (page: Page) => page.locator(".inspector-panel:not([inert])");
const cardWidth = async (page: Page) =>
  Math.round((await boxOf(page, ".inspector-panel:not([inert])")).width);
const contentsWidth = async (page: Page) =>
  Math.round((await boxOf(page, ".contents-panel")).width);
/** The first word that shows, by its number in the text, in Book and in Scroll. */
const firstWord = (page: Page) =>
  page.evaluate(() => {
    const vp = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    const book = document.querySelector(".book-vp") !== null;
    const el = [
      ...document.querySelectorAll<HTMLElement>(
        ".book > .book-inner .k-tok[data-i], .scroll-flow .k-tok[data-i]",
      ),
    ].find((t) => {
      const r = t.getClientRects()[0];
      if (!r) return false;
      // Scroll fades its first 12 px: the word kept is the first one clear of them.
      return book ? r.left >= vp.left - 1 && r.left < vp.right : r.bottom > vp.top + 12;
    });
    return Number(el!.dataset["i"]);
  });
/** Word `i` shows in the text's column. */
const wordShows = (page: Page, i: number) =>
  page.evaluate((n) => {
    const vp = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    const r = document
      .querySelector(`:is(.book > .book-inner, .scroll-flow) .k-tok[data-i="${n}"]`)!
      .getClientRects()[0]!;
    return r.left >= vp.left - 1 && r.left < vp.right && r.bottom > vp.top && r.top < vp.bottom;
  }, i);
/** Open the card of a word in the middle of what shows (a line cut at the top would scroll first). */
async function openCard(page: Page): Promise<void> {
  const i = await page.evaluate(() => {
    const vp = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    const shown = [
      ...document.querySelectorAll<HTMLElement>(
        ".book > .book-inner .k-tok[data-i], .scroll-flow .k-tok[data-i]",
      ),
    ].filter((t) => {
      const r = t.getBoundingClientRect();
      return (
        r.left >= vp.left && r.right <= vp.right && r.top > vp.top + 60 && r.bottom < vp.bottom - 60
      );
    });
    return shown[Math.floor(shown.length / 2)]!.dataset["i"];
  });
  await page
    .locator(`:is(.book > .book-inner, .scroll-flow) .k-tok[data-i="${i}"]`)
    .click({ position: { x: 3, y: 8 } });
  await expect(cardColumn(page)).toBeVisible();
  await page.waitForTimeout(500);
}

test.describe("computer: Contents, the text and the word card", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: false, isMobile: false });

  test("1024: three columns and one page of 300 px", async ({ page }) => {
    await openPasted(page, { pages: "turn", turn: "none" }, LONG);
    await openCard(page);
    await openContents(page);
    await expect(cardColumn(page)).toBeVisible();
    expect(await contentsWidth(page)).toBe(280);
    expect(await cardWidth(page)).toBe(340);
    const col = await page.evaluate(() => {
      const book = document.querySelector<HTMLElement>(".book")!;
      return [
        book.style.getPropertyValue("--book-per"),
        parseFloat(book.style.getPropertyValue("--book-col")),
      ] as const;
    });
    expect(col[0]).toBe("1");
    expect(col[1]).toBeGreaterThanOrEqual(300);
    // The width is fixed here: no strip to pull.
    await expect(page.getByRole("separator", { name: "Word panel width" })).toHaveCount(0);
  });

  test("the learner's width comes back when Contents closes, and after a restart", async ({
    page,
  }) => {
    await openPasted(page, { pages: "scroll" }, LONG);
    await openCard(page);
    const strip = page.getByRole("separator", { name: "Word panel width" });
    await strip.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(() => cardWidth(page)).toBe(388);
    await openContents(page);
    await expect.poll(() => cardWidth(page)).toBe(340);
    await page.locator(".rbar-contents:visible").click();
    await expect.poll(() => cardWidth(page)).toBe(388);
    await openContents(page);
    // The app starts again (the demo's texts go with it).
    await openPasted(page, { pages: "scroll" }, LONG);
    await openCard(page);
    expect(await cardWidth(page)).toBe(388);
  });

  test("a tablet turned upright and back keeps the first word and Contents", async ({ page }) => {
    await openPasted(page, { pages: "scroll" }, LONG);
    await page.locator(".scroll-flow").evaluate((el) => (el.scrollTop = 1500));
    await page.waitForTimeout(600);
    await openCard(page);
    await openContents(page);
    const first = await firstWord(page);
    // Upright there is no room for both: the card, opened first, closes.
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator('.k-sheet[data-state="open"]')).toHaveCount(0);
    await expect(page.locator(".contents-panel")).toHaveAttribute("data-open", "");
    await page.waitForTimeout(600);
    expect(await wordShows(page, first)).toBe(true);
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(page.locator(".contents-panel")).toHaveAttribute("data-open", "");
    await page.waitForTimeout(600);
    expect(await firstWord(page)).toBe(first);
  });
});

for (const width of [1024, 1440, 1720])
  for (const pages of ["turn", "scroll"] as const)
    for (const size of [2, 4])
      test.describe(`computer ${width}px, ${pages === "turn" ? "Book" : "Scroll"}, size ${size}`, () => {
        test.use({ viewport: { width, height: 800 }, hasTouch: false, isMobile: false });

        test("opening the card keeps the first word", async ({ page }) => {
          await openPasted(page, { pages, turn: "none", size }, LONG);
          for (const at of ["start", "middle", "end"] as const) {
            if (pages === "turn") {
              const press = { start: 0, middle: 3, end: 0 }[at];
              for (let k = 0; k < press; k++) await page.keyboard.press("ArrowRight");
              if (at === "end")
                await scrub(page).evaluate((el: HTMLInputElement) => {
                  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
                  set.set!.call(el, el.max);
                  el.dispatchEvent(new Event("input", { bubbles: true }));
                  el.dispatchEvent(new Event("change", { bubbles: true }));
                });
            } else
              await page.locator(".scroll-flow").evaluate((el, to) => {
                el.scrollTop = to === "start" ? 0 : to === "middle" ? 2000 : el.scrollHeight;
              }, at);
            await page.waitForTimeout(700);
            const first = await firstWord(page);
            await openCard(page);
            expect(await wordShows(page, first), `${at}: the card`).toBe(true);
            await openContents(page);
            await expect(cardColumn(page)).toBeVisible();
            expect(await wordShows(page, first), `${at}: both`).toBe(true);
            if (width === 1440) {
              await page.getByRole("separator", { name: "Word panel width" }).focus();
              await page.keyboard.press("Shift+ArrowLeft");
              await page.waitForTimeout(400);
              expect(await wordShows(page, first), `${at}: pulled wider`).toBe(true);
              await page.keyboard.press("Shift+ArrowRight");
            }
            await page.locator(".rbar-contents:visible").click();
            await page.waitForTimeout(500);
            await page.locator(".inspector-panel .k-wc-close").click();
            await expect(cardColumn(page)).toHaveCount(0);
            await page.waitForTimeout(600);
            expect(await firstWord(page), `${at}: as before`).toBe(first);
          }
        });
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

for (const pages of ["turn", "scroll"] as const) {
  test.describe(`phone 360px, ${pages === "turn" ? "book" : "scroll"}: the keyboard over the search`, () => {
    test.use(PHONE);

    test("the sheet keeps its height from Contents to a search with no hits", async ({ page }) => {
      await openPasted(page, { pages, turn: "none" }, LONG);
      await openContents(page);
      const sheet = page.locator(".contents-panel");
      await page.waitForTimeout(500);
      const open = (await sheet.boundingBox())!;
      await sheet.getByRole("tab", { name: "Highlights" }).click();
      expect((await sheet.boundingBox())!.height).toBe(open.height);
      await searchField(page).fill("xyzzy");
      await expect(sheet.locator(".contents-empty")).toBeVisible();
      expect((await sheet.boundingBox())!.height).toBe(open.height);
    });

    test("the sheet fits above the keyboard, and its results still scroll to the last", async ({
      page,
    }) => {
      await openPasted(page, { pages, turn: "none" }, LONG);
      await searchFor(page, "dorp");
      await expect(hits(page)).toHaveCount(90);
      // The keyboard takes the bottom 340 px: the page has 420 px left (the visual viewport, and
      // the layout viewport of a WebView that resizes for it).
      await page.setViewportSize({ width: 360, height: 420 });
      await page.waitForTimeout(600);
      expect(await page.evaluate(() => window.visualViewport?.height)).toBe(420);
      await expect(page.locator(".contents-panel")).toHaveAttribute("data-open", "");
      await expect(searchField(page)).toBeInViewport({ ratio: 1 });
      await expect(searchField(page)).toHaveValue("dorp");
      const list = page.locator(".contents-results");
      const box = (await list.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(421);
      expect(box.height).toBeGreaterThan(100);
      // It scrolls, and its last result comes fully into view above the keyboard.
      const sizes = await list.evaluate((el) => ({ all: el.scrollHeight, shown: el.clientHeight }));
      expect(sizes.all).toBeGreaterThan(sizes.shown);
      await list.hover();
      for (let k = 0; k < 40; k++) await page.mouse.wheel(0, 600);
      await expect
        .poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
        .toBeLessThanOrEqual(1);
      const last = hits(page).last();
      await expect(last).toBeInViewport({ ratio: 1 });
      const lastBox = (await last.boundingBox())!;
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(box.y + box.height + 1);
      await shot(page, SHOTS, `360-${pages}-search-keyboard`);
      // A tap on it jumps to the text's last match.
      await last.click();
      await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
      await page.waitForTimeout(500);
      await expect(page.locator(".k-tok", { hasText: /^dorp$/ }).nth(89)).toBeInViewport();
      await expect(marks(page).first()).toBeInViewport();
    });
  });
}

test.describe("phone on its side, 800x200: the keyboard over the search", () => {
  test.use({ viewport: { width: 800, height: 200 }, hasTouch: true, isMobile: true });

  test("the search field stays clear of the status bar", async ({ page }) => {
    await openPasted(page, { pages: "scroll", turn: "none" }, LONG);
    await page.evaluate(() =>
      document.documentElement.style.setProperty("--native-safe-top", "24px"),
    );
    await searchFor(page, "dorp");
    await page.waitForTimeout(600);
    expect((await searchField(page).boundingBox())!.y).toBeGreaterThanOrEqual(24);
    await expect(hits(page).first()).toBeInViewport({ ratio: 1 });
    await shot(page, SHOTS, "800x200-search-safe-top");
  });
});

test.describe("phone 412px: the sheet, its rows and the found words", () => {
  test.use({ viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true });

  test("with the keyboard the sheet starts 24 px from the top", async ({ page }) => {
    await openPasted(page, { pages: "scroll", turn: "none" }, LONG);
    await searchFor(page, "dorp");
    await page.setViewportSize({ width: 412, height: 560 });
    const sheet = page.locator(".contents-panel");
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.y)).toBe(24);
    await shot(page, SHOTS, "412-search-keyboard");
  });

  test("a bookmark stands indented under its heading", async ({ page }) => {
    await openPasted(page, { pages: "scroll", turn: "none" }, LONG);
    await barsUp(page);
    await ribbon(page).click();
    await openContents(page);
    await expect(bookmarkRows(page)).toHaveCount(1);
    await page.waitForTimeout(500);
    await shot(page, SHOTS, "412-bookmark-row");
    // How far the ribbon stands past the words of a heading of the same level.
    for (const level of ["1", "2", "3"]) {
      const past = await page.evaluate((level) => {
        const row = document.querySelector<HTMLElement>(".contents-row")!;
        const mark = document.querySelector<HTMLElement>(".contents-bm")!;
        row.dataset["level"] = mark.dataset["level"] = level;
        const x = (el: Element) => el.getBoundingClientRect().x;
        return x(mark.querySelector(".ribbon-icon")!) - x(row.querySelector(".contents-row-text")!);
      }, level);
      expect(past, `level ${level}`).toBe(8);
    }
  });

  test("every found word is tinted; the current one is stronger and underlined", async ({
    page,
  }) => {
    await openPasted(page, { pages: "scroll", turn: "none" }, LONG);
    await searchFor(page, "dorp");
    await hits(page).first().click();
    await expect(marks(page).first()).toBeInViewport();
    const look = (loc: ReturnType<typeof marks>) =>
      loc.first().evaluate((el) => {
        const s = getComputedStyle(el);
        const alpha = /\/\s*([\d.]+)\)$/.exec(s.backgroundColor)?.[1];
        return { alpha: Number(alpha), line: s.boxShadow };
      });
    expect(await look(tints(page))).toEqual({ alpha: 0.16, line: "none" });
    const current = await look(marks(page));
    expect(current.alpha).toBe(0.42);
    expect(current.line).toMatch(/0px -2px 0px 0px inset$/);
    await shot(page, SHOTS, "412-found-words");
  });

  test("F8 and Tab reach Undo while Contents is open, and Tab comes back", async ({ page }) => {
    await openPasted(page, { pages: "scroll", turn: "none" }, LONG);
    await barsUp(page);
    await ribbon(page).click();
    await openContents(page);
    await bookmarkRows(page)
      .getByRole("button", { name: /^Remove/ })
      .click();
    const undo = page.getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await page.keyboard.press("F8");
    for (let k = 0; k < 3 && !(await undo.evaluate((el) => el === document.activeElement)); k++)
      await page.keyboard.press("Tab");
    await expect(undo).toBeFocused();
    const inPanel = () =>
      page.evaluate(() => !!document.activeElement?.closest("#reader-contents"));
    for (let k = 0; k < 3 && !(await inPanel()); k++) await page.keyboard.press("Tab");
    expect(await inPanel()).toBe(true);
    await page.keyboard.press("F8");
    await page.keyboard.press("Escape");
    await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
  });
});

const closeCard = (page: Page) =>
  page
    .getByRole("complementary", { name: "Inspector" })
    .getByRole("button", { name: "Close", exact: true });

test.describe("computer 1440px: a column opens or closes", () => {
  test.use(COMPUTER);

  for (const pages of ["turn", "scroll"] as const) {
    const mode = pages === "turn" ? "Book" : "Scroll";

    test(`${mode}: the saved place is the same after it`, async ({ page }) => {
      await openPasted(page, { pages, turn: "none" }, LONG);
      await openContents(page);
      await page.locator(".contents-row", { hasText: /^Hoofdstuk 12/ }).click();
      await page.getByRole("button", { name: "Close Contents" }).click();
      // Longer than the pause before the place is saved.
      await page.waitForTimeout(2500);
      const first = await firstWord(page);

      await openCard(page);
      await openContents(page);
      const strip = page.getByRole("separator", { name: "Word panel width" });
      await strip.focus();
      await page.keyboard.press("Shift+ArrowLeft");
      await page.keyboard.press("Shift+ArrowLeft");
      await page.waitForTimeout(500);
      await page.getByRole("button", { name: "Close Contents" }).click();
      await closeCard(page).click();
      await page.waitForTimeout(2500);
      expect(await firstWord(page)).toBe(first);

      // Left and opened again: the text opens at the place that was saved.
      await page.getByRole("link", { name: "Library" }).first().click();
      await expect(page.locator(".k-reader")).toHaveCount(0);
      await page.goBack();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await page.waitForTimeout(1000);
      expect(await firstWord(page)).toBe(first);
    });
  }

  test("Book: a page that is being turned as Contents opens ends its turn", async ({ page }) => {
    await openPasted(page, { pages: "turn" }, LONG);
    await openCard(page);
    await closeCard(page).click();
    await page.waitForTimeout(500);
    await barsUp(page);
    const before = await firstWord(page);
    const leaves = await page.evaluate(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const n = document.querySelector(".book-leaves")!.childElementCount;
      document.querySelector<HTMLElement>(".rbar-contents--desk")!.click();
      return n;
    });
    expect(leaves, "the page is turning as Contents opens").toBeGreaterThan(0);
    await expect(page.locator(".contents-panel")).toHaveAttribute("data-open", "");
    await expect(page.locator(".book-leaves > *")).toHaveCount(0);
    await page.waitForTimeout(600);
    expect(await firstWord(page)).toBeGreaterThan(before);
  });

  test("by keyboard the focus goes into a column and back where it was", async ({ page }) => {
    await openPasted(page, { pages: "scroll" }, LONG);
    const word = page.locator('.scroll-flow .k-tok[data-i="8"]');
    await word.focus();
    await page.keyboard.press("Enter");
    await expect(cardColumn(page)).toBeVisible();
    const button = page.locator(".rbar-contents--desk");
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".contents-panel :focus")).toHaveCount(1);
    await expect(cardColumn(page)).toBeVisible();
    await page.getByRole("button", { name: "Close Contents" }).focus();
    await page.keyboard.press("Enter");
    await expect(button).toBeFocused();
    await expect(cardColumn(page)).toBeVisible();
    await closeCard(page).focus();
    await page.keyboard.press("Enter");
    await expect(cardColumn(page)).toHaveCount(0);
    await expect(word).toBeFocused();
  });
});

/** Where each word of LONG starts, by its number (cut as fakeNlp cuts it). */
const CHARS = [...LONG.matchAll(/\p{L}+|\d+|[^\s\p{L}\d]/gu)].map((m) => m.index);

/** Paste LONG as `title` and open it; its id. */
async function openAs(page: Page, title: string): Promise<string> {
  await page.goto("/import");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Dutch text", { exact: true }).fill(LONG);
  await page.getByRole("button", { name: "Add text" }).click();
  await page.waitForURL(/\/read\//, { timeout: 30_000 });
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);
  return decodeURIComponent(new URL(page.url()).pathname.split("/").pop()!);
}

/** Longer than the 2 s after which what is on screen counts. */
const stay = (page: Page) => page.waitForTimeout(2600);

const contentsAndBack = async (page: Page, between?: () => Promise<void>) => {
  await openContents(page);
  await stay(page);
  await between?.();
  await page.getByRole("button", { name: "Close Contents" }).click();
};
const windowAndBack = async (page: Page, width: number, height: number) => {
  const was = page.viewportSize()!;
  await page.setViewportSize({ width, height });
  await stay(page);
  await page.setViewportSize(was);
};
/** The card of a word well inside the page, by keyboard: no line or fold is in the way of a tap. */
async function cardByKey(page: Page): Promise<void> {
  const from = await firstWord(page);
  const i = await page.evaluate((n) => {
    const words = document.querySelectorAll<HTMLElement>(
      ":is(.book > .book-inner, .scroll-flow) .k-tok[data-i]",
    );
    return [...words].map((w) => Number(w.dataset["i"])).find((k) => k >= n + 20)!;
  }, from);
  await page.locator(`:is(.book > .book-inner, .scroll-flow) .k-tok[data-i="${i}"]`).press("Enter");
  await expect(cardColumn(page)).toBeVisible();
  await page.waitForTimeout(500);
}
/** Another width, or another cut, and back again; each stays long enough to count. */
const CUTS: [string, (page: Page) => Promise<void>][] = [
  ["Contents", (page) => contentsAndBack(page)],
  [
    "the word card",
    async (page) => {
      await cardByKey(page);
      await stay(page);
      await closeCard(page).click();
    },
  ],
  [
    "both, and the card pulled",
    async (page) => {
      await cardByKey(page);
      await contentsAndBack(page, async () => {
        await page.getByRole("separator", { name: "Word panel width" }).focus();
        await page.keyboard.press("Shift+ArrowLeft");
        await page.keyboard.press("Shift+ArrowLeft");
        await stay(page);
      });
      await stay(page);
      await closeCard(page).click();
    },
  ],
  [
    "larger letters",
    async (page) => {
      await page.getByRole("button", { name: "Reading settings" }).click();
      for (const name of ["Larger text", "Smaller text"]) {
        for (let k = 0; k < 2; k++) await page.getByRole("button", { name }).click();
        await stay(page);
      }
      await page.keyboard.press("Escape");
    },
  ],
  [
    "Book and Scroll switched",
    async (page) => {
      const other = (await page.locator(".book-vp").count()) > 0 ? "Scroll" : "Book";
      await page.getByRole("button", { name: "Reading settings" }).click();
      for (const name of [other, other === "Book" ? "Scroll" : "Book"]) {
        await page.getByRole("radio", { name, exact: true }).click();
        await stay(page);
      }
      await page.keyboard.press("Escape");
    },
  ],
  ["a narrower window", (page) => windowAndBack(page, 1000, 900)],
  ["a tablet turned", (page) => windowAndBack(page, 900, 1440)],
];

test.describe("a new cut of the pages counts nothing as read", () => {
  test.use(COMPUTER);
  test.setTimeout(400_000);

  for (const pages of ["turn", "scroll"] as const)
    test(`${pages === "turn" ? "Book" : "Scroll"}: what the database keeps`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      await finishOnboarding(page);
      await page.evaluate(
        (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify(p)),
        { pages, turn: "none", size: 2 },
      );
      const read: { name: string; id: string; opened: number; from: number }[] = [];
      for (const [name, cut] of CUTS) {
        const id = await openAs(page, name);
        // The first screen may stay 2 s while the text opens, and its words then count.
        await page.keyboard.press(pages === "turn" ? "ArrowRight" : "PageDown");
        await page.waitForTimeout(250);
        const opened = CHARS[await firstWord(page)]!;
        // On at once: none of these screens stays 2 s.
        for (let k = 0; k < 5; k++) {
          await page.keyboard.press(pages === "turn" ? "ArrowRight" : "PageDown");
          await page.waitForTimeout(250);
        }
        read.push({ name, id, opened, from: CHARS[await firstWord(page)]! });
        await stay(page);
        await cut(page);
        await stay(page);
        // The text is left, so the last range is stored.
        await page.getByRole("link", { name: "Library" }).first().click();
        await expect(page.locator(".k-reader")).toHaveCount(0);
        await page.waitForTimeout(500);
      }
      await page.goto("/settings?section=data");
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download backup (.sqlite)" }).click();
      const repo = await createRepository(await createNodeDriver(await (await download).path()));
      for (const { name, id, opened, from } of read) {
        const ranges = (await repo.seenRanges(id))
          .map(({ start, end }) => ({ start, end }))
          .sort((a, b) => a.start - b.start)
          // Past the first screen; a line of it can also stand at the top of the second.
          .filter((r) => r.end > opened + 200);
        expect(from, name).toBeGreaterThan(0);
        // The word the person was at is the first one stored, and each word is stored once.
        expect.soft(ranges[0]?.start, name).toBe(from);
        for (const [k, r] of ranges.entries())
          if (k > 0) expect.soft(r.start, name).toBeGreaterThanOrEqual(ranges[k - 1]!.end);
      }
      await repo.close();
    });
});
