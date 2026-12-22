/**
 * The phone's keyboard in the reader (reader/heldPage.ts) and over the tab bar. The Android app
 * makes its WebView shorter for the keyboard, as `setViewportSize` does here, and pushes a bottom
 * inset of 0. A field in the reader stays open and in view, the text is not laid out again, and
 * the place is the same once the keyboard is gone.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import {
  PARA,
  bookAt,
  finger,
  openContents,
  openPasted,
  openStory,
  tab,
  withHeadings,
} from "./reader.js";

type Pages = "turn" | "scroll";
type Size = { width: number; height: number };

const TALL: Size = { width: 360, height: 760 };
const SHORT: Size = { width: 360, height: 420 };
const MODES = [
  { pages: "turn", name: "Book" },
  { pages: "scroll", name: "Scroll" },
] as const;

const selBar = (page: Page) => page.getByRole("dialog", { name: "Selection" });
const hlBar = (page: Page) => page.getByRole("dialog", { name: "Highlight" });
const noteBox = (page: Page) => page.getByRole("textbox", { name: "Note" });

/** Paragraphs the demo hides words in (Cloze), as in reader-highlights.e2e.ts. */
const BLANKS = Array(6)
  .fill(
    "De markt is elke zaterdag open. Mijn buurvrouw koopt daar verse kaas en brood. Haar man heeft twee kinderen en een grote hond. De hond blaft hard als iemand langskomt.",
  )
  .join("\n\n");

/** The insets as the Android app gives them: read at start, pushed when they change. */
async function androidInsets(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { VuurtorenInsets: unknown }).VuurtorenInsets = {
      get: () => JSON.stringify({ top: 24, right: 0, bottom: 16, left: 0 }),
    };
  });
}

async function resize(page: Page, size: Size, bottom: number): Promise<void> {
  await page.setViewportSize(size);
  await page.evaluate(
    (bottom) =>
      (
        window as unknown as { __vuurtorenInsets?: (i: Record<string, number>) => void }
      ).__vuurtorenInsets?.({ top: 24, right: 0, bottom, left: 0 }),
    bottom,
  );
  // Longer than a relayout, a page's settle and the bar's animation.
  await page.waitForTimeout(500);
}
const keyboardUp = (page: Page, size = SHORT) => resize(page, size, 0);
const keyboardDown = (page: Page, size = TALL) => resize(page, size, 16);

/** The place and the layout: Book's page and first word, Scroll's scroll, first word and height. */
const place = (page: Page, pages: Pages): Promise<string> =>
  pages === "turn"
    ? bookAt(page)
    : page.evaluate(() => {
        const s = document.querySelector<HTMLElement>(".scroll-flow")!;
        const top = s.getBoundingClientRect().top;
        const first = [...s.querySelectorAll<HTMLElement>(".k-tok[data-i]")].find(
          (t) => t.getBoundingClientRect().top >= top,
        );
        return `${Math.round(s.scrollTop)} @${first?.dataset["i"]}, ${s.clientHeight} high`;
      });

/** A few screens into the text. */
async function goOn(page: Page, pages: Pages): Promise<void> {
  // A button keeps its keys.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let k = 0; k < 2; k++) {
    const at = await place(page, pages);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => place(page, pages)).not.toBe(at);
    await page.waitForTimeout(700);
  }
}

/** The middle of the last one of `what` inside the text area, not at the page's sides. */
async function lowest(page: Page, what: string): Promise<{ x: number; y: number; n: number }> {
  const at = await page.evaluate((what) => {
    const a = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    const all = [...document.querySelectorAll<HTMLElement>(what)];
    const seen = all
      .map((el, n) => ({ el, n, r: el.getBoundingClientRect() }))
      .filter(
        ({ el, r }) =>
          !el.closest(".book-leaves, .k-head") &&
          r.width > 0 &&
          r.left >= a.left + 30 &&
          r.right <= a.right - 30 &&
          r.top >= a.top &&
          r.bottom <= a.bottom - 8,
      )
      .sort((p, q) => q.r.bottom - p.r.bottom);
    const s = seen[0];
    return s ? { x: s.r.left + s.r.width / 2, y: s.r.top + s.r.height / 2, n: s.n } : null;
  }, what);
  expect(at, `a ${what} on screen`).not.toBeNull();
  return at!;
}

/** The field has the focus and nothing covers its middle; it is all inside the window. */
async function expectInUse(page: Page, field: Locator): Promise<void> {
  await expect(field).toBeFocused();
  const got = await field.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      free: hit === el,
      window: window.innerHeight,
    };
  });
  expect(got.free, `the field is not covered: ${JSON.stringify(got)}`).toBe(true);
  expect(got.top, "its top is on the screen").toBeGreaterThanOrEqual(0);
  expect(got.bottom, "it ends above the keyboard").toBeLessThanOrEqual(got.window);
}

const longPress = async (page: Page, at: { x: number; y: number }) => {
  await finger(page, at, 700);
  await page.waitForTimeout(500);
};

/** Open the note of a new selection on a low word. */
async function openNewNote(page: Page): Promise<void> {
  await longPress(page, await lowest(page, ".k-reader .k-tok[data-i]"));
  await selBar(page).getByRole("button", { name: "Note", exact: true }).tap();
  await expect(noteBox(page)).toBeFocused();
}

/** Nothing the keyboard brought stays: the page's height, its shift, its marks. */
const leftOver = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const text = document.querySelector<HTMLElement>(".reader-page")!;
    const shell = document.querySelector(".shell")!.getBoundingClientRect();
    return {
      height: Math.round(shell.height) - window.innerHeight,
      translate: getComputedStyle(text).translate,
      marks: ["data-held-page", "data-screen-keyboard"].filter((a) => root.hasAttribute(a)),
    };
  });
const NOTHING = { height: 0, translate: "none", marks: [] };

for (const mode of MODES) {
  const pages: Pages = mode.pages;
  test.describe(`phone 360px, ${mode.name}: the keyboard`, () => {
    test.use({ viewport: TALL, hasTouch: true, isMobile: true });
    test.beforeEach(({ page }) => androidInsets(page));

    test("a new note stays open and in view, and the place stays", async ({ page }) => {
      await openStory(page, { pages, turn: "none" });
      await goOn(page, pages);
      const at = await place(page, pages);
      await openNewNote(page);
      await keyboardUp(page);
      await expectInUse(page, noteBox(page));
      expect(await place(page, pages), "the text is not laid out again").toBe(at);
      // The word the note is about shows too.
      const word = await page.locator(".k-reader .k-tok[data-sel]").first().boundingBox();
      expect(word!.y).toBeGreaterThanOrEqual(0);
      expect(word!.y + word!.height).toBeLessThanOrEqual(SHORT.height);
      // The margin row (⋯ and the ribbon) went up with the page, not over the text.
      const more = await page.locator(".book-margin-more").boundingBox();
      expect(more!.y + more!.height).toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`${pages}-new-note.png`) });
      await page.keyboard.type("Een notitie");
      await page.getByRole("button", { name: "Save", exact: true }).tap();
      await expect(noteBox(page)).toHaveCount(0);
      await keyboardDown(page);
      await expect(hlBar(page).locator(".sel-bar-note")).toHaveText("Een notitie");
      expect(await place(page, pages)).toBe(at);
      await expect.poll(() => leftOver(page)).toEqual(NOTHING);
    });

    test("Edit note stays open and in view, and the place stays", async ({ page }) => {
      await openStory(page, { pages, turn: "none" });
      await goOn(page, pages);
      const at = await place(page, pages);
      await openNewNote(page);
      await page.keyboard.type("Eerste");
      await page.getByRole("button", { name: "Save", exact: true }).tap();
      await hlBar(page).getByRole("button", { name: "Edit note" }).tap();
      await expect(noteBox(page)).toBeFocused();
      await keyboardUp(page);
      await expectInUse(page, noteBox(page));
      await expect(noteBox(page)).toHaveValue("Eerste");
      expect(await place(page, pages)).toBe(at);
      await page.screenshot({ path: test.info().outputPath(`${pages}-edit-note.png`) });
      // Back closes the keyboard and leaves the field: the page is whole again under it.
      await keyboardDown(page);
      await expect(noteBox(page)).toBeFocused();
      expect(await place(page, pages)).toBe(at);
      // And up again.
      await keyboardUp(page);
      await expectInUse(page, noteBox(page));
      await page.getByRole("button", { name: "Cancel", exact: true }).tap();
      await keyboardDown(page);
      expect(await place(page, pages)).toBe(at);
      await expect.poll(() => leftOver(page)).toEqual(NOTHING);
    });

    test("a blank low on the page stays in view while the learner types", async ({ page }) => {
      await openPasted(page, { pages, turn: "none" }, BLANKS, "Op de markt");
      await tab(page, "Cloze");
      // The menu of the modes gives its button the focus once it has closed: a tap before that
      // loses it again.
      await expect(page.locator(".mode-opt")).toHaveCount(0);
      const low = await lowest(page, "input.k-cloze");
      const blank = page.locator("input.k-cloze").nth(low.n);
      await blank.tap();
      await expect(blank).toBeFocused();
      await page.waitForTimeout(400);
      const at = await place(page, pages);
      await keyboardUp(page);
      await expectInUse(page, blank);
      expect(await place(page, pages)).toBe(at);
      await page.keyboard.type("ka");
      await expect(blank).toHaveValue("ka");
      await expectInUse(page, blank);
      await page.screenshot({ path: test.info().outputPath(`${pages}-blank.png`) });
      await blank.blur();
      await keyboardDown(page);
      expect(await place(page, pages)).toBe(at);
      await expect.poll(() => leftOver(page)).toEqual(NOTHING);
    });

    test("a search result opened with the keyboard up is on screen once it is gone", async ({
      page,
    }) => {
      await openPasted(
        page,
        { pages, turn: "none" },
        withHeadings(30, `${PARA} ${PARA.replace("dorp", "huis")}`),
      );
      for (const n of [2, 5, 9, 12, 16, 19, 23, 26]) {
        await openContents(page);
        const field = page.getByRole("searchbox", { name: "Search this text" });
        await field.tap();
        await field.fill("dorp");
        await expect(page.locator(".search-hit")).toHaveCount(30);
        await keyboardUp(page);
        await expectInUse(page, field);
        const word = page.locator(".book > .book-inner .k-tok, .scroll-flow .k-tok", {
          hasText: /^dorp$/,
        });
        await page.locator(".search-hit").nth(n).tap();
        await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
        await page.waitForTimeout(300);
        await keyboardDown(page);
        await expect(word.nth(n), `match ${n}`).toBeInViewport({ ratio: 1 });
        await expect.poll(() => leftOver(page)).toEqual(NOTHING);
      }
    });

    test("a search result opened in a window that stays short is on screen, before and after", async ({
      page,
    }) => {
      const text = withHeadings(30, `${PARA} ${PARA.replace("dorp", "huis")}`);
      await openPasted(page, { pages, turn: "none" }, text);
      const words = page.locator(".book > .book-inner .k-tok, .scroll-flow .k-tok", {
        hasText: /^dorp$/,
      });
      for (const n of [5, 16, 26]) {
        await openContents(page);
        const field = page.getByRole("searchbox", { name: "Search this text" });
        await field.tap();
        await field.fill("dorp");
        await expect(page.locator(".search-hit")).toHaveCount(30);
        await keyboardUp(page);
        await page.locator(".search-hit").nth(n).tap();
        await expect(words.nth(n), `match ${n} at once`).toBeInViewport({ ratio: 1 });
        // The field is left and the window did not grow: laid out for the room there is.
        await expect.poll(() => leftOver(page)).toEqual(NOTHING);
        await page.waitForTimeout(800);
        await expect(words.nth(n), `match ${n} laid out again`).toBeInViewport({ ratio: 1 });
        await keyboardDown(page);
      }
    });

    test("the phone turned with a note open: the text is laid out for the new screen", async ({
      page,
    }) => {
      await openStory(page, { pages, turn: "none" });
      await openNewNote(page);
      await keyboardUp(page);
      await keyboardUp(page, { width: 760, height: 170 });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await keyboardDown(page, { width: 760, height: 360 });
      await expect.poll(() => leftOver(page)).toEqual(NOTHING);
      const area = await page.locator(".book, .scroll-flow").boundingBox();
      expect(area!.width).toBeGreaterThan(700);
      expect(area!.height).toBeLessThanOrEqual(360);
    });

    test("a window that stays shorter is laid out once the field is left", async ({ page }) => {
      await openStory(page, { pages, turn: "none" });
      await openNewNote(page);
      await keyboardUp(page);
      await page.getByRole("button", { name: "Cancel", exact: true }).tap();
      await expect.poll(() => leftOver(page)).toEqual(NOTHING);
      const area = await page.locator(".book, .scroll-flow").boundingBox();
      expect(area!.y + area!.height).toBeLessThanOrEqual(SHORT.height);
    });
  });

  test.describe(`phone on its side, ${mode.name}: the keyboard`, () => {
    test.use({ viewport: { width: 760, height: 360 }, hasTouch: true, isMobile: true });
    test("a new note stays open and its field shows", async ({ page }) => {
      await openStory(page, { pages, turn: "none" });
      await goOn(page, pages);
      const at = await place(page, pages);
      await openNewNote(page);
      await keyboardUp(page, { width: 760, height: 170 });
      await expectInUse(page, noteBox(page));
      await page.screenshot({ path: test.info().outputPath(`${pages}-side.png`) });
      await page.getByRole("button", { name: "Cancel", exact: true }).tap();
      await keyboardDown(page, { width: 760, height: 360 });
      expect(await place(page, pages)).toBe(at);
    });
  });

  test.describe(`tablet, ${mode.name}: the keyboard`, () => {
    test.use({ viewport: { width: 800, height: 1180 }, hasTouch: true, isMobile: true });
    test("a new note stays open and in view, and the place stays", async ({ page }) => {
      await openStory(page, { pages, turn: "none" });
      await goOn(page, pages);
      const at = await place(page, pages);
      await openNewNote(page);
      await keyboardUp(page, { width: 800, height: 740 });
      await expectInUse(page, noteBox(page));
      await page.screenshot({ path: test.info().outputPath(`${pages}-tablet.png`) });
      await page.getByRole("button", { name: "Cancel", exact: true }).tap();
      await keyboardDown(page, { width: 800, height: 1180 });
      expect(await place(page, pages)).toBe(at);
    });
  });
}

test.describe("phone 360px: the tab bar", () => {
  test.use({ viewport: TALL, hasTouch: true, isMobile: true });

  test("it hides while the keyboard shows in a field, and comes back", async ({ page }) => {
    await page.goto("/?demo");
    await page.goto("/import");
    const bar = page.locator(".sidebar");
    const field = page.getByLabel("Dutch text", { exact: true });
    await expect(bar).toBeInViewport();
    await field.tap();
    // A focus with no keyboard on screen (a keyboard that is plugged in) leaves it.
    await expect(bar).toBeVisible();
    await keyboardUp(page);
    await expect(bar).toBeHidden();
    await expect(field).toBeFocused();
    // The keyboard closed with Back, the field still focused.
    await keyboardDown(page);
    await expect(bar).toBeInViewport();
    await keyboardUp(page);
    await expect(bar).toBeHidden();
    await field.blur();
    await keyboardDown(page);
    await expect(bar).toBeInViewport();
  });

  test("a window made shorter without a field keeps it", async ({ page }) => {
    await page.goto("/?demo");
    await page.goto("/library");
    await expect(page.locator(".sidebar")).toBeInViewport();
    await keyboardUp(page);
    await expect(page.locator(".sidebar")).toBeInViewport();
  });
});
