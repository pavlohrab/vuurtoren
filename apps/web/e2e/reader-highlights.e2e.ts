/**
 * Highlights end to end (annotations/HighlightLayer.tsx, HighlightBar.tsx): a hold with a finger
 * on a phone (360 and 412 px) or a mouse drag on a computer makes a highlight, a hold on it
 * changes its color, and Remove takes it away with Undo. In Book and Scroll, in every view and
 * every reading theme; a hold in Book never turns the page, with every page turn style.
 * Also the cases PR 3's review asked for: a selection that starts in a heading, a highlight over
 * a Book page break, the tapped word inside a highlight, a hold on a Cloze blank, and a pen that
 * hovers after a hold.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import {
  CARD,
  type Word,
  bookAt,
  finger,
  openPasted,
  openStory,
  selected,
  setPages,
  swipe,
  tab,
  withHeadings,
  wordsOnScreen,
} from "./reader.js";

type Input = "touch" | "mouse";
type Pages = "turn" | "scroll";

const PHONES = [
  { width: 360, height: 800 },
  { width: 412, height: 900 },
] as const;
const COMPUTER = { width: 1440, height: 900 } as const;
const TOUCH = { hasTouch: true, isMobile: true } as const;
const THEMES = ["app", "paper", "sepia", "night"] as const;
const TURNS = ["paper", "follow", "fade", "none"] as const;

/** Paragraphs the demo hides words in (Cloze), as in scroll-flow.e2e.ts. */
const BLANKS = Array(3)
  .fill(
    "De markt is elke zaterdag open. Mijn buurvrouw koopt daar verse kaas en brood. Haar man heeft twee kinderen en een grote hond. De hond blaft hard als iemand langskomt.",
  )
  .join("\n\n");

const selBar = (page: Page) => page.getByRole("dialog", { name: "Selection" });
const hlBar = (page: Page) => page.getByRole("dialog", { name: "Highlight" });

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The highlight boxes on the text (not on a page turn's copy), in color `c` or any. */
const hlBoxes = (page: Page, c?: string) =>
  page.evaluate(
    (c) =>
      [...document.querySelectorAll<HTMLElement>(".reader-turn .hl-box")]
        .filter((b) => !b.closest(".book-leaves") && (!c || b.dataset["c"] === c))
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        })
        .filter((r) => r.right > r.left),
    c,
  );

/** Every word in `words` lies under a box in color `c`. */
async function covered(page: Page, words: Word[], c: string): Promise<boolean> {
  const boxes = await hlBoxes(page, c);
  return words.every((w) =>
    boxes.some((b) => w.x >= b.left && w.x <= b.right && w.y >= b.top && w.y <= b.bottom),
  );
}

const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right - 0.5 &&
  b.left < a.right - 0.5 &&
  a.top < b.bottom - 0.5 &&
  b.top < a.bottom - 0.5;

/** The boxes of the elements `selector` finds. */
const rectsOf = (page: Page, selector: string) =>
  page.evaluate(
    (s) =>
      [...document.querySelectorAll(s)]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0)
        .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
    selector,
  );

/**
 * After a finger lifts, the hold takes the click it makes for 400 ms (CLICK_MS, useHoldSelect.ts),
 * so the next tap waits as long as a person looking at the bar would.
 */
const LIFT_MS = 500;

type Clip = { x: number; y: number; width: number; height: number };

/**
 * A screenshot of `clip`, and for each group of points in it (px from its top left) the least
 * distance in RGB of a pixel there to `color`.
 */
async function nearest(
  page: Page,
  clip: Clip,
  color: string,
  groups: Record<string, [number, number][]>,
): Promise<Record<string, number>> {
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(
    async ({ png, color, groups }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const want = [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height).data;
      const away = ([x, y]: [number, number]) => {
        const k = (Math.round(y) * img.width + Math.round(x)) * 4;
        return Math.hypot(px[k]! - want[0]!, px[k + 1]! - want[1]!, px[k + 2]! - want[2]!);
      };
      return Object.fromEntries(
        Object.entries(groups).map(([name, pts]) => [name, Math.min(...pts.map(away))]),
      );
    },
    { png, color, groups },
  );
}

/** Every pixel of a box `width` by `height`, `inset` px in from its sides. */
const pixelsOf = (width: number, height: number, inset: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let y = inset; y < height - inset; y++)
    for (let x = inset; x < width - inset; x++) out.push([x, y]);
  return out;
};

/** Note where the selection bar is on each frame, until tracedBar. */
const traceBar = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { boxes: { x: number; y: number }[]; tracing: boolean };
    w.boxes = [];
    w.tracing = true;
    const step = () => {
      for (const d of document.querySelectorAll('[role="dialog"][aria-label="Selection"]')) {
        const r = d.getBoundingClientRect();
        w.boxes.push({ x: r.x, y: r.y });
      }
      if (w.tracing) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
const tracedBar = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { boxes: { x: number; y: number }[]; tracing: boolean };
    w.tracing = false;
    return w.boxes;
  });

/** Select from word `a` to word `b`: a finger held then moved, or a mouse drag. */
async function select(page: Page, input: Input, a: Word, b: Word): Promise<void> {
  if (input === "touch") {
    await finger(page, a, 700, [{ x: a.x + 20, y: a.y }, b]);
    await page.waitForTimeout(LIFT_MS);
    return;
  }
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
}

/** A hold on `at` past the long press, with a finger or the mouse. */
async function hold(page: Page, input: Input, at: { x: number; y: number }): Promise<void> {
  if (input === "touch") {
    await finger(page, at, 700);
    await page.waitForTimeout(LIFT_MS);
    return;
  }
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}

const press = (el: Locator, input: Input) => (input === "touch" ? el.tap() : el.click());

/** Select words `a` to `b` and highlight them in `c`; the selection bar closes. */
async function highlight(page: Page, input: Input, a: Word, b: Word, c = "yellow") {
  await select(page, input, a, b);
  await expect(selBar(page)).toBeVisible();
  await press(selBar(page).getByRole("button", { name: `Highlight in ${c}` }), input);
  await expect(selBar(page)).toHaveCount(0);
  await expect.poll(() => covered(page, [a, b], c)).toBe(true);
}

/**
 * Highlight three words in yellow, hold the middle one and change the color to green, remove the
 * highlight, and bring it back with Undo. In Book the page stays where it was all along.
 */
async function highlightRecolorRemove(page: Page, input: Input, pages: Pages): Promise<void> {
  const at = pages === "turn" ? await bookAt(page) : null;
  const [a, b, c] = (await wordsOnScreen(page)) as [Word, Word, Word];
  await highlight(page, input, a, c);
  expect(await covered(page, [b], "yellow")).toBe(true);

  await hold(page, input, b);
  await expect(hlBar(page)).toBeVisible();
  expect(await selected(page)).toEqual([]);
  await expect(hlBar(page).getByRole("button", { name: "Highlight in yellow" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await press(hlBar(page).getByRole("button", { name: "Highlight in green" }), input);
  await expect.poll(() => covered(page, [a, b, c], "green")).toBe(true);
  expect(await hlBoxes(page, "yellow")).toEqual([]);

  await hold(page, input, b);
  await press(hlBar(page).getByRole("button", { name: "Remove the highlight" }), input);
  await expect(page.locator(".k-toast-title")).toHaveText("You removed the highlight.");
  await expect.poll(async () => (await hlBoxes(page)).length).toBe(0);
  await press(page.getByRole("button", { name: "Undo" }), input);
  await expect.poll(() => covered(page, [a, b, c], "green")).toBe(true);
  if (at) expect(await bookAt(page)).toBe(at);
}

/** The page stays where it is now, for a second. */
async function staysAt(page: Page, at: string): Promise<void> {
  for (let k = 0; k < 4; k++) {
    await page.waitForTimeout(250);
    expect(await bookAt(page)).toBe(at);
  }
}

/** The text area's box: Book's page or pages, Scroll's scroller. */
const area = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });

/** Word `i`'s middle on the text (not on a page turn's copy). */
const wordAt = (page: Page, i: number) =>
  page.evaluate((i) => {
    const el = [
      ...document.querySelectorAll<HTMLElement>(`.reader-turn .k-tok[data-i="${i}"]`),
    ].find((e) => !e.closest(".book-leaves"))!;
    const r = el.getClientRects()[0]!;
    return { i, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, i);

for (const size of PHONES)
  test.describe(`phone ${size.width}px`, () => {
    test.use({ viewport: size, ...TOUCH });
    for (const pages of ["turn", "scroll"] as const)
      test(`${pages === "turn" ? "Book" : "Scroll"}: a finger highlights, recolors, removes and brings back`, async ({
        page,
      }) => {
        await openStory(page, { pages });
        await highlightRecolorRemove(page, "touch", pages);
        await page.screenshot({ path: test.info().outputPath(`phone-${size.width}-${pages}.png`) });
      });
  });

test.describe("phone 412px: the tap right after a lift", () => {
  test.use({ viewport: PHONES[1], ...TOUCH });

  for (const pages of ["turn", "scroll"] as const)
    test(`${pages === "turn" ? "Book" : "Scroll"}: a hold dragged over words, then a swatch or Translate tapped at once, works`, async ({
      page,
    }) => {
      await openStory(page, pages === "turn" ? { pages, turn: "none" } : { pages });
      const [a, b, c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      // Held, then dragged on: a finger that moved makes no click of its own.
      await finger(page, a, 700, [{ x: a.x + 20, y: a.y }, b]);
      await page.waitForTimeout(60);
      await selBar(page).getByRole("button", { name: "Translate" }).tap();
      await expect(selBar(page).getByRole("button", { name: "Translate" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      // Translate closes first, then the bar.
      await page.keyboard.press("Escape");
      await expect(selBar(page).locator(".tr-pane")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(selBar(page)).toHaveCount(0);
      await finger(page, a, 700, [{ x: a.x + 20, y: a.y }, c]);
      await page.waitForTimeout(100);
      await selBar(page).getByRole("button", { name: "Highlight in green" }).tap();
      await expect(selBar(page)).toHaveCount(0);
      await expect.poll(() => covered(page, [a, b, c], "green")).toBe(true);
    });

  test("Scroll: a short scroll with a selection open, then a swatch tapped at once, works", async ({
    page,
  }) => {
    await openStory(page, { pages: "scroll" });
    const [a] = (await wordsOnScreen(page)) as [Word, Word, Word];
    await hold(page, "touch", a);
    await expect(selBar(page)).toBeVisible();
    // A short scroll from low on the screen, up by 40 px: the selection stays in view.
    await finger(page, { x: 200, y: 800 }, 0, [
      { x: 200, y: 790 },
      { x: 200, y: 775 },
      { x: 200, y: 760 },
    ]);
    await page.waitForTimeout(100);
    await selBar(page).getByRole("button", { name: "Highlight in blue" }).tap();
    await expect(selBar(page)).toHaveCount(0);
    expect((await hlBoxes(page, "blue")).length).toBeGreaterThan(0);
  });
});

test.describe("computer 1440px", () => {
  test.use({ viewport: COMPUTER });

  for (const pages of ["turn", "scroll"] as const)
    test(`${pages === "turn" ? "Book" : "Scroll"}: a mouse highlights, recolors, removes and brings back`, async ({
      page,
    }) => {
      await openStory(page, { pages });
      await highlightRecolorRemove(page, "mouse", pages);
      await page.screenshot({ path: test.info().outputPath(`computer-${pages}.png`) });
    });

  for (const theme of THEMES)
    test(`Book, ${theme} theme: the highlight has its color under the words`, async ({ page }) => {
      await openStory(page, { pages: "turn", theme });
      const [a, b, c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      for (const color of ["yellow", "purple"]) {
        await highlight(page, "mouse", a, c, color);
        const look = await page.evaluate((color) => {
          const box = document.querySelector<HTMLElement>(
            `.reader-turn .hl-box[data-c="${color}"]`,
          )!;
          return {
            fill: getComputedStyle(box).backgroundColor,
            paper: getComputedStyle(document.querySelector(".book-paper")!).backgroundColor,
          };
        }, color);
        expect(look.fill).not.toBe("rgba(0, 0, 0, 0)");
        expect(look.fill).not.toBe(look.paper);
        // The words sit over the box: the word's ink shows in its own color.
        const word = page.locator(`.reader-turn .k-tok[data-i="${b.i}"]:not(.book-leaves *)`);
        const r = (await word.boundingBox())!;
        const ink = await word.evaluate((el) => getComputedStyle(el).color);
        const { word: away } = await nearest(page, r, ink, {
          word: pixelsOf(r.width, r.height, 1),
        });
        expect(away, `the ink of "${await word.textContent()}"`).toBeLessThan(40);
        if (color === "yellow") {
          // The second color goes over the same words; remove this one first.
          await hold(page, "mouse", b);
          await hlBar(page).getByRole("button", { name: "Remove the highlight" }).click();
          await expect.poll(async () => (await hlBoxes(page)).length).toBe(0);
        }
      }
      await page.screenshot({ path: test.info().outputPath(`book-${theme}.png`) });
    });

  for (const pages of ["scroll", "turn"] as const)
    test(`${pages === "turn" ? "Book" : "Scroll"}: a new selection while the bar is open moves the bar to it`, async ({
      page,
    }) => {
      await openStory(page, { pages });
      // The first two words of a line near the top, and of a line at least four lines lower.
      const [first, second] = await page.evaluate(() => {
        const area = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
        const lines = new Map<number, { i: number; x: number; y: number; top: number }[]>();
        for (const el of document.querySelectorAll<HTMLElement>(".k-reader .k-tok[data-i]")) {
          if (el.closest(".k-head, .book-leaves")) continue;
          const rs = el.getClientRects();
          if (rs.length !== 1) continue;
          const r = rs[0]!;
          if (r.width === 0 || r.top < area.top + 40 || r.bottom > area.bottom - 40) continue;
          if (r.left > area.left + area.width / 2 && document.querySelector(".book-vp")) continue;
          const key = Math.round(r.top);
          const w = {
            i: Number(el.dataset["i"]),
            x: r.left + r.width / 2,
            y: r.top + r.height / 2,
            top: r.top,
          };
          lines.set(key, [...(lines.get(key) ?? []), w]);
        }
        const rows = [...lines.values()]
          .filter((l) => l.length >= 2)
          .sort((a, b) => a[0]!.top - b[0]!.top);
        return [rows[0]!, rows[Math.min(rows.length - 1, 5)]!];
      });
      await select(page, "mouse", first[0]!, first[1]!);
      await expect(selBar(page)).toBeVisible();
      await page.waitForTimeout(300);
      await traceBar(page);
      await select(page, "mouse", second[0]!, second[1]!);
      await expect(selBar(page)).toBeVisible();
      await page.waitForTimeout(400);
      // On its way there it never shows at the window's top-left corner.
      expect((await tracedBar(page)).filter((b) => b.x < 60 && b.y < 60)).toEqual([]);
      const bar = (await selBar(page).boundingBox())!;
      const line = second[0]!.top;
      // Over the new line (or under it), never still over the old one.
      const near = Math.abs(bar.y + bar.height - (line - 16)) < 40 || bar.y > line;
      expect(near, `bar ${bar.y}-${bar.y + bar.height}, new line at ${line}`).toBe(true);
    });

  for (const pages of ["scroll", "turn"] as const)
    test(`${pages === "turn" ? "Book" : "Scroll"}: the closing selection bar fades where it stood`, async ({
      page,
    }) => {
      await openStory(page, { pages });
      const [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      await select(page, "mouse", a, c);
      await expect(selBar(page)).toBeVisible();
      await page.waitForTimeout(300);
      const open = (await selBar(page).boundingBox())!;
      // Where the bar is on each frame while it closes.
      await traceBar(page);
      await selBar(page).getByRole("button", { name: "Highlight in green" }).click();
      await expect(selBar(page)).toHaveCount(0);
      const boxes = await tracedBar(page);
      expect(boxes.length).toBeGreaterThan(0);
      for (const b of boxes) {
        expect(Math.abs(b.x - open.x)).toBeLessThan(1);
        expect(Math.abs(b.y - open.y)).toBeLessThan(1);
      }
    });

  test("Book: Translate on a selection colors a pair, and the page stays", async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" })),
    );
    await page.goto("/?demo");
    await page.goto("/read/t-utrecht");
    await expect(page.locator(".book .k-tok").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);
    const at = await bookAt(page);
    const w = (await page
      .locator(".reader-turn .k-reader .k-tok[data-i]", { hasText: /^Utrecht$/ })
      .first()
      .boundingBox())!;
    await hold(page, "mouse", { x: w.x + w.width / 2, y: w.y + w.height / 2 });
    await selBar(page).getByRole("button", { name: "Translate" }).click();
    await expect(selBar(page).locator(".tr-en")).toContainText("canals");
    await selBar(page).locator(".tr-w").first().click();
    await expect.poll(async () => (await hlBoxes(page)).length).toBeGreaterThan(0);
    await staysAt(page, at);
    // Translate closes first, then the bar.
    await page.keyboard.press("Escape");
    await expect(selBar(page).locator(".tr-pane")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(selBar(page)).toHaveCount(0);
    // The pair's color was only for Translate: nothing is left on the text.
    await expect.poll(async () => (await hlBoxes(page)).length).toBe(0);
  });

  test("Gloss and Side by side: the boxes cover only the Dutch", async ({ page }) => {
    await openStory(page, { pages: "scroll" });
    await tab(page, "Gloss");
    let [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];
    await highlight(page, "mouse", a, c);
    const english = ".k-gloss-note, .k-gloss-mark";
    for (const b of await hlBoxes(page))
      for (const e of await rectsOf(page, english))
        expect(overlaps(b, e), JSON.stringify({ box: b, english: e })).toBe(false);
    await page.screenshot({ path: test.info().outputPath("gloss.png") });

    await tab(page, "Side by side");
    [a, , c] = (await wordsOnScreen(page, 3, ".k-sbs-nl")) as [Word, Word, Word];
    await highlight(page, "mouse", a, c, "blue");
    const boxes = await hlBoxes(page);
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes)
      for (const e of await rectsOf(page, ".k-sbs-en"))
        expect(overlaps(b, e), JSON.stringify({ box: b, english: e })).toBe(false);
    await page.screenshot({ path: test.info().outputPath("side-by-side.png") });
  });

  test("Cloze: a highlight over a blank covers the blank and shows no answer", async ({ page }) => {
    await openPasted(page, { pages: "scroll" }, BLANKS, "Op de markt");
    await tab(page, "Cloze");
    // A word before a blank and a word after it, on one line.
    const run = await page.evaluate(() => {
      const mid = (el: Element) => {
        const r = el.getBoundingClientRect();
        return {
          i: Number((el as HTMLElement).dataset["i"]),
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
        };
      };
      for (const blank of document.querySelectorAll("input.k-cloze")) {
        const b = blank.getBoundingClientRect();
        const words = [...document.querySelectorAll(".k-reader .k-tok[data-i]")].filter((w) => {
          const r = w.getBoundingClientRect();
          return Math.abs(r.top + r.height / 2 - (b.top + b.height / 2)) < 4;
        });
        const before = words.filter((w) => w.getBoundingClientRect().right <= b.left).at(-1);
        const after = words.find((w) => w.getBoundingClientRect().left >= b.right);
        if (before && after) return { a: mid(before), b: mid(after), blank: mid(blank) };
      }
      return null;
    });
    expect(run, "a blank with a word on each side").not.toBeNull();
    await highlight(page, "mouse", run!.a, run!.b);
    expect(await covered(page, [run!.blank], "yellow")).toBe(true);
    const blank = page.locator("input.k-cloze").first();
    await expect(blank).toHaveValue("");
    await page.screenshot({ path: test.info().outputPath("cloze.png") });
  });

  test("Book, Night: the tapped word inside a highlight shows its whole square", async ({
    page,
  }) => {
    await openStory(page, { pages: "turn", theme: "night" });
    const [a, b, c] = (await wordsOnScreen(page)) as [Word, Word, Word];
    await highlight(page, "mouse", a, c);
    await page.mouse.click(b.x, b.y);
    await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
    const tapped = page.locator(`.reader-turn .k-tok[data-i="${b.i}"]:not(.book-leaves *)`);
    await expect(tapped).toHaveAttribute("data-selected", "true");
    await page.waitForTimeout(600);
    // The card column narrows the text: the word and the boxes are measured again.
    const now = await wordAt(page, b.i);
    expect(await covered(page, [now], "yellow")).toBe(true);
    const r = (await tapped.boundingBox())!;
    const accent = await tapped.evaluate((el) => getComputedStyle(el).outlineColor);
    // The outline sits 1 to 2.5 px outside the word: look for its color across it on each side.
    const clip = { x: r.x - 6, y: r.y - 6, width: r.width + 12, height: r.height + 12 };
    const [cx, cy] = [clip.width / 2, clip.height / 2];
    const span = [2, 3, 4, 5, 6];
    const sides = await nearest(page, clip, accent, {
      left: span.map((d) => [d, cy]),
      right: span.map((d) => [clip.width - 1 - d, cy]),
      top: span.map((d) => [cx, d]),
      bottom: span.map((d) => [cx, clip.height - 1 - d]),
    });
    for (const side of ["left", "right", "top", "bottom"] as const)
      expect(sides[side], `${side}: ${JSON.stringify(sides)}`).toBeLessThan(60);
    await page.screenshot({ path: test.info().outputPath("tapped-in-highlight.png") });
  });
});

test.describe("phone 412px, Book", () => {
  test.use({ viewport: PHONES[1], ...TOUCH });

  for (const turn of TURNS)
    test(`turn style ${turn}: a hold dragged like a swipe, fresh or on a highlight, never turns the page`, async ({
      page,
    }) => {
      await openStory(page, { pages: "turn", turn });
      const at = await bookAt(page);
      const [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      // Held on the last word, then dragged to the left edge, as a swipe to the next page.
      const likeSwipe = (from: Word) => [
        { x: from.x - 20, y: from.y },
        { x: a.x, y: a.y },
        { x: 30, y: a.y },
      ];
      await finger(page, c, 700, likeSwipe(c));
      await expect(selBar(page)).toBeVisible();
      await staysAt(page, at);
      await selBar(page).getByRole("button", { name: "Highlight in pink" }).tap();
      await expect.poll(() => covered(page, [c], "pink")).toBe(true);

      await finger(page, c, 700, likeSwipe(c));
      await expect(hlBar(page)).toBeVisible();
      await staysAt(page, at);
      await page.keyboard.press("Escape");
      await expect(hlBar(page)).toHaveCount(0);

      // After it a swipe turns as before.
      const vp = (await page.locator(".book-vp").boundingBox())!;
      const y = vp.y + vp.height / 2;
      await swipe(page, [380, y], [60, y]);
      await expect.poll(() => bookAt(page)).not.toBe(at);
    });

  test("a selection that starts in a heading runs into the text and highlights both", async ({
    page,
  }) => {
    await openPasted(page, { pages: "turn" }, withHeadings(3));
    const words = await page.evaluate(() => {
      const mid = (el: Element) => {
        const r = el.getBoundingClientRect();
        return {
          i: Number((el as HTMLElement).dataset["i"]),
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
        };
      };
      const head = document.querySelector(".reader-turn .k-head .k-tok[data-i]")!;
      const body = [...document.querySelectorAll(".reader-turn .k-reader .k-tok[data-i]")].filter(
        (w) => !w.closest(".k-head, .book-leaves"),
      );
      return { head: mid(head), body: mid(body[2]!) };
    });
    await highlight(page, "touch", words.head, words.body);
    expect(await covered(page, [words.head, words.body], "yellow")).toBe(true);
    await page.screenshot({ path: test.info().outputPath("heading.png") });
  });

  test("a highlight over a page break: both pages draw their part", async ({ page }) => {
    await openStory(page, { pages: "turn" });
    // The last word of page 1, from Book.
    const last = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      const on = [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].filter(
        (t) => {
          if (t.closest(".book-leaves")) return false;
          const r = t.getBoundingClientRect();
          return r.left >= vp.left && r.right <= vp.right && r.bottom <= vp.bottom;
        },
      );
      return Number(on.at(-1)!.dataset["i"]);
    });
    // In Scroll the words around the break are on the same screen: highlight two before it and
    // two after it.
    await setPages(page, "Scroll");
    await page
      .locator(`.reader-turn .k-tok[data-i="${last}"]`)
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(500);
    // The words in text order (a word split over two pieces counts once).
    const ids = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")]
        .map((t) => Number(t.dataset["i"]))
        .filter((i, k, all) => all.indexOf(i) === k),
    );
    const at = ids.indexOf(last);
    const from = await wordAt(page, ids[at - 2]!);
    const to = await wordAt(page, ids[at + 2]!);
    await highlight(page, "touch", from, to);

    await setPages(page, "Book");
    const pageNo = async () => Number(/(\d+) of/.exec(await bookAt(page))?.[1]);
    const vp = (await page.locator(".book-vp").boundingBox())!;
    const y = vp.y + vp.height / 2;
    while ((await pageNo()) > 1) {
      const was = await bookAt(page);
      await page.touchscreen.tap(8, y);
      await expect.poll(() => bookAt(page)).not.toBe(was);
      await page.waitForTimeout(600);
    }
    /** The boxes inside the page now. */
    const onPage = async () => {
      const r = await area(page);
      return (await hlBoxes(page, "yellow")).filter(
        (b) => b.left >= r.left - 1 && b.right <= r.right + 1,
      );
    };
    expect(await covered(page, [await wordAt(page, last)], "yellow")).toBe(true);
    const first = await onPage();
    expect(first.length).toBeGreaterThan(0);
    // Page 1's part ends the page.
    expect(Math.max(...first.map((b) => b.bottom))).toBeGreaterThan(vp.y + vp.height * 0.8);
    await page.screenshot({ path: test.info().outputPath("break-page-1.png") });

    const was = await bookAt(page);
    await page.touchscreen.tap(404, y);
    await expect.poll(() => bookAt(page)).not.toBe(was);
    await page.waitForTimeout(800);
    const next = await onPage();
    expect(next.length).toBeGreaterThan(0);
    // Page 2's part opens the page, over the word after the break.
    expect(Math.min(...next.map((b) => b.top))).toBeLessThan(vp.y + vp.height * 0.2);
    expect(await covered(page, [await wordAt(page, ids[at + 1]!)], "yellow")).toBe(true);
    await page.screenshot({ path: test.info().outputPath("break-page-2.png") });
  });

  test("a hold on a Cloze blank selects nothing and leaves the page", async ({ page }) => {
    await openPasted(page, { pages: "turn" }, BLANKS, "Op de markt");
    await tab(page, "Cloze");
    const at = await bookAt(page);
    const blank = await page.evaluate(() => {
      const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
      const el = [...document.querySelectorAll("input.k-cloze")].find((b) => {
        const r = b.getBoundingClientRect();
        return r.left >= vp.left && r.right <= vp.right && r.top >= vp.top && r.bottom <= vp.bottom;
      })!;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await finger(page, blank, 700);
    await page.waitForTimeout(300);
    expect(await selected(page)).toEqual([]);
    await expect(selBar(page)).toHaveCount(0);
    await expect(hlBar(page)).toHaveCount(0);
    await staysAt(page, at);
  });

  test("a pen that hovers across the page after a hold turns nothing", async ({ page }) => {
    await openStory(page, { pages: "turn" });
    const at = await bookAt(page);
    const [a] = (await wordsOnScreen(page)) as [Word];
    const cdp = await page.context().newCDPSession(page);
    const pen = (
      type: "mousePressed" | "mouseReleased" | "mouseMoved",
      x: number,
      y: number,
      buttons: number,
    ) =>
      cdp.send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        pointerType: "pen",
        button: type === "mouseMoved" ? "none" : "left",
        buttons,
        clickCount: type === "mouseMoved" ? 0 : 1,
      });
    await pen("mousePressed", a.x, a.y, 1);
    await page.waitForTimeout(700);
    await pen("mouseReleased", a.x, a.y, 0);
    await expect(selBar(page)).toBeVisible();
    // The pen hovers far across the page, as a swipe to the next page would go.
    for (const x of [a.x - 40, 280, 200, 100, 40]) {
      await pen("mouseMoved", x, a.y, 0);
      await page.waitForTimeout(16);
    }
    await cdp.detach();
    await staysAt(page, at);
    expect(await selected(page)).toEqual([a.i]);
    await expect(selBar(page)).toBeVisible();
  });
});

/** The least distance (px) the toast keeps to the reader's foot. */
const TOAST_GAP = 16;

for (const [name, use] of [
  ["phone 412px", { viewport: PHONES[1], ...TOUCH }],
  ["computer 1440px", { viewport: COMPUTER }],
] as const)
  test.describe(`${name}: the bars and the toast in the new look`, () => {
    test.use(use);
    const input: Input = name.startsWith("phone") ? "touch" : "mouse";

    test("the toast stands over the page bar", async ({ page }) => {
      await openStory(page, { pages: "turn" });
      const [a, b, c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      await highlight(page, input, a, c);
      await hold(page, input, b);
      await press(hlBar(page).getByRole("button", { name: "Remove the highlight" }), input);
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
      await expect
        .poll(async () => {
          const toast = (await page.locator(".k-toast").boundingBox())!;
          const foot = (await page.locator(".book-chrome").boundingBox())!;
          return Math.round(foot.y - (toast.y + toast.height));
        })
        .toBe(TOAST_GAP);
      // Its words are level with Undo.
      const [words, undo] = await Promise.all(
        [page.locator(".k-toast-title"), page.getByRole("button", { name: "Undo" })].map(
          async (l) => (await l.boundingBox())!,
        ),
      );
      const middle = (r: { y: number; height: number }) => r.y + r.height / 2;
      expect(Math.abs(middle(words!) - middle(undo!))).toBeLessThanOrEqual(1);
    });

    test("the toast covers nothing of the word card", async ({ page }) => {
      await openStory(page, { pages: "turn" });
      const [a, b, c, d] = (await wordsOnScreen(page, 4)) as [Word, Word, Word, Word];
      await highlight(page, input, a, c);
      await hold(page, input, b);
      await press(hlBar(page).getByRole("button", { name: "Remove the highlight" }), input);
      const toast = page.locator(".k-toast[data-state=open]");
      await expect(toast).toBeVisible();
      if (input === "touch") await page.touchscreen.tap(d.x, d.y);
      else await page.mouse.click(d.x, d.y);
      const card = page.locator(CARD);
      await expect(card).toBeInViewport();
      const over = async () => {
        const [t, k] = [(await toast.boundingBox())!, (await card.boundingBox())!];
        const x = Math.min(t.x + t.width, k.x + k.width) - Math.max(t.x, k.x);
        const y = Math.min(t.y + t.height, k.y + k.height) - Math.max(t.y, k.y);
        return x > 0 && y > 0;
      };
      // Risen, and measured while the toast still shows.
      await page.waitForTimeout(1500);
      expect(await over()).toBe(false);
      await expect(toast).toBeInViewport({ ratio: 1 });
    });

    test("a tap goes through a closing bar", async ({ page }) => {
      await openStory(page, { pages: "turn", turn: "none" });
      const [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      await select(page, input, a, c);
      await expect(selBar(page)).toBeVisible();
      // What is under the bar's middle on the frames while it fades out.
      await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>(".sel-bar")!;
        const r = bar.getBoundingClientRect();
        const seen: { closing: boolean; hit: boolean }[] = [];
        Object.assign(window, { __hits: seen });
        const frame = () => {
          if (!bar.isConnected) return;
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          seen.push({ closing: bar.dataset["state"] === "closed", hit: bar.contains(hit) });
          requestAnimationFrame(frame);
        };
        frame();
      });
      await page.keyboard.press("Escape");
      await expect(selBar(page)).toHaveCount(0);
      const hits = await page.evaluate(
        () => (window as unknown as { __hits: { closing: boolean; hit: boolean }[] }).__hits,
      );
      const closing = hits.filter((h) => h.closing);
      expect(closing.length).toBeGreaterThan(0);
      expect(closing.filter((h) => h.hit)).toEqual([]);
    });

    test("the bar has the reading theme in Night", async ({ page }) => {
      await openStory(page, { pages: "turn", theme: "night" });
      const [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      await select(page, input, a, c);
      await press(selBar(page).getByRole("button", { name: "Note", exact: true }), input);
      const colors = await selBar(page).evaluate((bar) => {
        const of = (s: string) => getComputedStyle(bar.querySelector(s)!);
        return {
          bar: getComputedStyle(bar).backgroundColor,
          ink: getComputedStyle(bar).color,
          pressed: of('.sel-bar-act[aria-expanded="true"]').backgroundColor,
          field: of("textarea").backgroundColor,
          text: of("textarea").color,
        };
      });
      expect(colors).toEqual({
        bar: "rgb(22, 20, 18)",
        ink: "rgb(201, 192, 179)",
        pressed: "rgb(22, 20, 18)",
        field: "rgb(22, 20, 18)",
        text: "rgb(201, 192, 179)",
      });
    });

    test("the bar over a selection is as wide as in the mock, its targets a finger wide", async ({
      page,
    }) => {
      await openStory(page, { pages: "turn" });
      const [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      await select(page, input, a, c);
      await expect(selBar(page)).toBeVisible();
      await page.waitForTimeout(300);
      const box = (await selBar(page).boundingBox())!;
      const [first, last, note] = await Promise.all(
        ["Highlight in yellow", "Highlight in purple", "Note"].map(
          async (n) =>
            (await selBar(page).getByRole("button", { name: n, exact: true }).boundingBox())!,
        ),
      );
      expect(first!.y).toBe(last!.y);
      expect(first!.height).toBeGreaterThanOrEqual(44);
      expect(note!.height).toBeGreaterThanOrEqual(44);
      if (input === "touch") {
        expect(box.width).toBe(360);
        expect(first!.width).toBeGreaterThanOrEqual(44);
        expect(note!.y).toBeGreaterThanOrEqual(first!.y + first!.height);
      } else {
        expect(box.width).toBe(440);
        expect(note!.y).toBe(first!.y);
      }
    });
  });
