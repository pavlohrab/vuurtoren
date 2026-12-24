/**
 * Notes end to end (annotations/NotePop.tsx, HighlightLayer.tsx's note marks, HighlightsTab.tsx),
 * on a 360 px phone with a finger and on a computer with the mouse, in Book and in Scroll: Note on
 * a fresh selection, edit, clear, a note again, Remove and Undo; the note mark opens the note; the
 * Highlights tab lists it and jumps to it. Also PR 4's Review Focus: a long note wraps and never
 * clips the bar on a 360 px phone; two highlights next to each other with notes give two marks
 * that do not overlap; the Highlights tab with 200 rows scrolls inside the panel. And Export on a
 * computer (the web download) in Book and Scroll: off with no highlights, then the file.
 */
import { readFile } from "node:fs/promises";
import { type Locator, type Page, expect, test } from "@playwright/test";
import {
  PARA,
  type Word,
  barsUp,
  bookAt,
  finger,
  openContents,
  openPasted,
  openStory,
  withHeadings,
  wordsOnScreen,
} from "./reader.js";

type Input = "touch" | "mouse";
type Pages = "turn" | "scroll";

const PHONE = { viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true } as const;
const COMPUTER = {
  viewport: { width: 1440, height: 900 },
  hasTouch: false,
  isMobile: false,
} as const;
const SIZES = [
  { name: "phone 360px", use: PHONE, input: "touch" },
  { name: "computer 1440px", use: COMPUTER, input: "mouse" },
] as const;
const MODES = [
  { pages: "turn", name: "Book" },
  { pages: "scroll", name: "Scroll" },
] as const;

const selBar = (page: Page) => page.getByRole("dialog", { name: "Selection" });
const hlBar = (page: Page) => page.getByRole("dialog", { name: "Highlight" });
const noteBox = (page: Page) => page.getByRole("textbox", { name: "Note" });
const marks = (page: Page) => page.getByRole("button", { name: /^Open the note at / });
/** The note as the highlight bar shows it, under its row. */
const shownNote = (page: Page) => hlBar(page).locator(".sel-bar-note");

/** After a finger lifts, the hold takes its click for 400 ms (CLICK_MS, useHoldSelect.ts). */
const LIFT_MS = 500;

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right - 0.5 &&
  b.left < a.right - 0.5 &&
  a.top < b.bottom - 0.5 &&
  b.top < a.bottom - 0.5;

const rectOf = (el: Locator): Promise<Rect> =>
  el.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });

/** The yellow boxes on the text (not on a page turn's copy) that lie inside the text area. */
const boxesInView = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(".reader-turn .hl-box")]
      .filter((b) => !b.closest(".book-leaves"))
      .map((b) => b.getBoundingClientRect())
      .filter(
        (r) =>
          r.width > 0 &&
          r.left >= area.left - 1 &&
          r.right <= area.right + 1 &&
          r.top >= area.top - 1 &&
          r.bottom <= area.bottom + 1,
      ).length;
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

const press = (el: Locator, input: Input) => (input === "touch" ? el.tap() : el.click());

/** Write `note` in the open note pane and save it. */
async function writeNote(page: Page, input: Input, note: string): Promise<void> {
  await expect(noteBox(page)).toBeVisible();
  await noteBox(page).fill(note);
  await press(page.getByRole("button", { name: "Save", exact: true }), input);
  await expect(noteBox(page)).toHaveCount(0);
}

/** Select words `a` to `b` and give them `note` with the selection bar's Note. */
async function noteOn(page: Page, input: Input, a: Word, b: Word, note: string): Promise<void> {
  await select(page, input, a, b);
  await expect(selBar(page)).toBeVisible();
  await press(selBar(page).getByRole("button", { name: "Note", exact: true }), input);
  await expect(noteBox(page)).toHaveAttribute("placeholder", "Write a note");
  await expect(noteBox(page)).toHaveValue("");
  await writeNote(page, input, note);
  // The new highlight's bar opens on it, with the note.
  await expect(selBar(page)).toHaveCount(0);
  await expect(shownNote(page)).toHaveText(note);
}

/** Close the open bar. */
async function closeBar(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(hlBar(page)).toHaveCount(0);
  await expect(selBar(page)).toHaveCount(0);
}

/**
 * Book's page: its number ("Page 2 of 11") and its first word, without the minutes left beside
 * the number, which change while the reader stays on the page.
 */
const bookPage = async (page: Page): Promise<string> => {
  const first = (await bookAt(page)).split(" @")[1];
  return `${await page.locator(".book-left > span").first().textContent()} @${first}`;
};

/**
 * Turn a page (Book) or scroll one screen on (Scroll), so the highlight is out of view. Not
 * further: the end of the text has no Contents button.
 */
async function goAway(page: Page, pages: Pages): Promise<void> {
  if (pages === "turn") {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const at = await bookPage(page);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => bookPage(page)).not.toBe(at);
  } else {
    // Once the scroll settles (SETTLE_MS, ScrollFlow.tsx), a phone puts its bars away
    // (onScrollAnchor, ReaderPage.tsx), also bars shown after the scroll began. So the bars go
    // up first, and their going away says the scroll has settled; only then may Contents open.
    const phone = await page.evaluate(
      () => matchMedia("(max-width: 699px), (max-height: 559px)").matches,
    );
    if (phone) await barsUp(page);
    await page.evaluate(() => {
      const s = document.querySelector<HTMLElement>(".scroll-flow")!;
      s.scrollTop += s.clientHeight;
    });
    if (phone) await expect(page.locator("html")).toHaveAttribute("data-book-bare", "");
  }
  await expect.poll(() => boxesInView(page)).toBe(0);
}

for (const size of SIZES)
  for (const mode of MODES)
    test.describe(`${size.name}, ${mode.name}`, () => {
      test.use(size.use);
      const input: Input = size.input;
      const pages: Pages = mode.pages;

      test("a note on a fresh selection: edit, clear, again, remove and Undo; the mark and the Highlights tab", async ({
        page,
      }) => {
        await openStory(page, pages === "turn" ? { pages, turn: "none" } : { pages });
        const at = pages === "turn" ? await bookPage(page) : null;
        const [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];

        await noteOn(page, input, a, c, "Eerste notitie");
        await closeBar(page);
        await expect(marks(page)).toHaveCount(1);

        // The mark opens the note; Edit note shows it as it is.
        await press(marks(page), input);
        await expect(shownNote(page)).toHaveText("Eerste notitie");
        await press(hlBar(page).getByRole("button", { name: "Edit note" }), input);
        await expect(noteBox(page)).toHaveValue("Eerste notitie");
        await writeNote(page, input, "Tweede notitie");
        await expect(shownNote(page)).toHaveText("Tweede notitie");

        // An empty note clears it: no mark, the highlight stays, the button says Note again.
        await press(hlBar(page).getByRole("button", { name: "Edit note" }), input);
        await writeNote(page, input, "");
        await expect(shownNote(page)).toHaveCount(0);
        await expect(marks(page)).toHaveCount(0);
        expect(await boxesInView(page)).toBeGreaterThan(0);
        await press(hlBar(page).getByRole("button", { name: "Note", exact: true }), input);
        await expect(noteBox(page)).toHaveValue("");
        await writeNote(page, input, "Derde notitie");
        await expect(marks(page)).toHaveCount(1);

        // Remove takes the note with it; Undo brings both back.
        await press(hlBar(page).getByRole("button", { name: "Remove the highlight" }), input);
        await expect(page.locator(".k-toast-title")).toHaveText("You removed the highlight.");
        await expect(marks(page)).toHaveCount(0);
        await expect.poll(() => boxesInView(page)).toBe(0);
        await press(page.getByRole("button", { name: "Undo" }), input);
        await expect(marks(page)).toHaveCount(1);
        await press(marks(page), input);
        await expect(shownNote(page)).toHaveText("Derde notitie");
        await closeBar(page);
        if (at) expect(await bookPage(page)).toBe(at);

        // The Highlights tab lists it with its note, and a tap on it goes back to it.
        await goAway(page, pages);
        await openContents(page);
        const tab = page.getByRole("tab", { name: /^Highlights/ });
        await expect(tab.locator(".k-tabs-count")).toHaveText("1");
        await tab.click();
        await expect(page.locator(".hl-count")).toHaveText(
          "You have 1 highlight, and it has a note.",
        );
        const row = page.locator("button.hl-item");
        await expect(row).toHaveCount(1);
        await expect(row.locator(".hl-note")).toHaveText("Derde notitie");
        await press(row, input);
        await expect.poll(() => boxesInView(page)).toBeGreaterThan(0);
        // On a computer Contents stays open beside the text and makes its pages narrower, so there
        // are more of them; closed, the count is the one it was.
        if (input === "mouse") await page.getByRole("button", { name: "Close Contents" }).click();
        if (at) await expect.poll(() => bookPage(page)).toBe(at);
        await page.screenshot({
          path: test.info().outputPath(`${size.use.viewport.width}-${pages}-jumped.png`),
        });
      });

      test("two highlights next to each other with notes: two marks, no overlap", async ({
        page,
      }) => {
        await openStory(page, pages === "turn" ? { pages, turn: "none" } : { pages });
        const [a, b, c, d] = (await wordsOnScreen(page, 4)) as [Word, Word, Word, Word];
        await noteOn(page, input, a, b, "Een");
        await closeBar(page);
        await noteOn(page, input, c, d, "Twee");
        await closeBar(page);

        await expect(marks(page)).toHaveCount(2);
        const [m1, m2] = [marks(page).nth(0), marks(page).nth(1)];
        expect(await m1.getAttribute("aria-label")).not.toBe(await m2.getAttribute("aria-label"));
        // The two marks a reader sees (their icons) stand apart.
        const [i1, i2] = [await rectOf(m1.locator("svg")), await rectOf(m2.locator("svg"))];
        expect(overlaps(i1, i2), `icons ${JSON.stringify([i1, i2])}`).toBe(false);
        // Both on the screen.
        const width = size.use.viewport.width;
        for (const i of [i1, i2]) {
          expect(i.left, `icon ${JSON.stringify(i)}`).toBeGreaterThanOrEqual(0);
          expect(i.right, `icon ${JSON.stringify(i)} on a ${width} px screen`).toBeLessThanOrEqual(
            width,
          );
        }
        // A press on each icon lands on its own mark and opens its own note, in reading order.
        for (const [m, icon, note] of [
          [m1, i1, "Een"],
          [m2, i2, "Twee"],
        ] as const) {
          const mid = { x: (icon.left + icon.right) / 2, y: (icon.top + icon.bottom) / 2 };
          const hit = await page.evaluate(
            ({ x, y }) =>
              document.elementFromPoint(x, y)?.closest(".note-mark")?.getAttribute("aria-label"),
            mid,
          );
          expect(hit, `icons ${JSON.stringify([i1, i2])}`).toBe(await m.getAttribute("aria-label"));
          if (input === "touch") await page.touchscreen.tap(mid.x, mid.y);
          else await page.mouse.click(mid.x, mid.y);
          await expect(shownNote(page)).toHaveText(note);
          await closeBar(page);
        }
        await page.screenshot({
          path: test.info().outputPath(`${size.use.viewport.width}-${pages}-two-marks.png`),
        });
      });

      test("the Highlights tab with 200 rows scrolls inside the panel", async ({ page }) => {
        const text = withHeadings(12, `${PARA} ${PARA}`);
        await openPasted(page, pages === "turn" ? { pages, turn: "none" } : { pages }, text);
        await seedHighlights(page, text, 200);
        await expect(marks(page).first()).toBeAttached();

        await openContents(page);
        const tab = page.getByRole("tab", { name: /^Highlights/ });
        await expect(tab.locator(".k-tabs-count")).toHaveText("200");
        await tab.click();
        await expect(page.locator(".hl-count")).toHaveText(
          "You have 200 highlights, and 67 of them have a note.",
        );
        await expect(page.locator("button.hl-item")).toHaveCount(200);

        const panel = page.locator('.contents-panel [role="tabpanel"]:not([hidden])');
        const closeBtn = page.getByRole("button", { name: "Close Contents" });
        const head = await rectOf(closeBtn);
        const fits = await panel.evaluate((p) => ({
          scroll: p.scrollHeight,
          client: p.clientHeight,
          page: document.scrollingElement!.scrollTop,
        }));
        expect(fits.scroll).toBeGreaterThan(fits.client);

        // A wheel (computer) or a finger (phone) over the panel scrolls the panel, not the page.
        const box = await rectOf(panel);
        const mid = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
        if (input === "touch")
          await finger(page, { x: mid.x, y: box.bottom - 40 }, 0, [
            { x: mid.x, y: box.bottom - 80 },
            { x: mid.x, y: box.bottom - 160 },
            { x: mid.x, y: box.top + 60 },
          ]);
        else {
          await page.mouse.move(mid.x, mid.y);
          await page.mouse.wheel(0, 600);
        }
        await expect.poll(() => panel.evaluate((p) => p.scrollTop)).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(fits.page);
        expect(await rectOf(closeBtn)).toEqual(head);

        // The last row can be reached and sits inside the panel.
        await panel.evaluate((p) => {
          p.scrollTop = p.scrollHeight;
        });
        const last = page.locator("button.hl-item").last();
        await expect(last).toBeInViewport();
        const [lr, pr] = [await rectOf(last), await rectOf(panel)];
        expect(lr.bottom).toBeLessThanOrEqual(pr.bottom + 1);
        expect(lr.top).toBeGreaterThanOrEqual(pr.top - 1);
        expect(await rectOf(closeBtn)).toEqual(head);
        await page.screenshot({
          path: test.info().outputPath(`${size.use.viewport.width}-${pages}-200.png`),
        });
      });
    });

test.describe("phone 360px: a long note", () => {
  test.use(PHONE);
  const LONG = `${Array(14)
    .fill("Dit is een lange notitie over het meisje, haar dorp en de trein naar de stad.")
    .join(
      " ",
    )} https://example.org/een/heel/lang/adres/zonder/spaties/dat/niet/breekt/${"x".repeat(60)}`;

  for (const mode of MODES)
    test(`${mode.name}: it wraps, and the bar stays on the screen while it shows and while it is edited`, async ({
      page,
    }) => {
      await openStory(
        page,
        mode.pages === "turn" ? { pages: mode.pages, turn: "none" } : { pages: mode.pages },
      );
      const [a, , c] = (await wordsOnScreen(page)) as [Word, Word, Word];
      await noteOn(page, "touch", a, c, LONG);

      const onScreen = async () => {
        const vw = PHONE.viewport;
        const bar = await rectOf(hlBar(page));
        expect(bar.left, "bar left").toBeGreaterThanOrEqual(0);
        expect(bar.right, "bar right").toBeLessThanOrEqual(vw.width);
        expect(bar.top, "bar top").toBeGreaterThanOrEqual(0);
        expect(bar.bottom, "bar bottom").toBeLessThanOrEqual(vw.height);
        // Nothing in the bar is cut off at its sides, and every button is on the screen.
        const wide = await hlBar(page).evaluate((d) => d.scrollWidth - d.clientWidth);
        expect(wide, "the bar's content fits its width").toBeLessThanOrEqual(1);
        for (const btn of await hlBar(page).getByRole("button").all()) {
          const r = await rectOf(btn);
          const name = (await btn.getAttribute("aria-label")) ?? (await btn.textContent());
          expect(r.left, `${name} left`).toBeGreaterThanOrEqual(bar.left - 1);
          expect(r.right, `${name} right`).toBeLessThanOrEqual(bar.right + 1);
          expect(r.top, `${name} top`).toBeGreaterThanOrEqual(Math.max(0, bar.top - 1));
          expect(r.bottom, `${name} bottom`).toBeLessThanOrEqual(
            Math.min(vw.height, bar.bottom + 1),
          );
        }
      };

      // Shown: the note wraps (the long address too) inside the bar.
      await expect(shownNote(page)).toHaveText(LONG);
      const wrap = await shownNote(page).evaluate((p) => ({
        over: p.scrollWidth - p.clientWidth,
        lines: p.scrollHeight / parseFloat(getComputedStyle(p).lineHeight),
      }));
      expect(wrap.over, "the note wraps").toBeLessThanOrEqual(1);
      expect(wrap.lines).toBeGreaterThan(3);
      await onScreen();
      await page.screenshot({ path: test.info().outputPath(`long-${mode.pages}-shown.png`) });

      // Edited: the box and Cancel and Save stay on the screen.
      await hlBar(page).getByRole("button", { name: "Edit note" }).tap();
      await expect(noteBox(page)).toHaveValue(LONG);
      await onScreen();
      const box = await rectOf(noteBox(page));
      expect(box.right).toBeLessThanOrEqual(PHONE.viewport.width);
      await page.screenshot({ path: test.info().outputPath(`long-${mode.pages}-edit.png`) });

      // Closed, the mark stays one mark.
      await page.getByRole("button", { name: "Cancel" }).tap();
      await closeBar(page);
      await expect(marks(page)).toHaveCount(1);
    });
});

test.describe("computer 1440px: Export", () => {
  test.use(COMPUTER);
  for (const mode of MODES)
    test(`${mode.name}: off with no highlights; then a download of the highlights and notes under the headings`, async ({
      page,
    }) => {
      const text = withHeadings(2, PARA);
      await openPasted(
        page,
        mode.pages === "turn" ? { pages: mode.pages, turn: "none" } : { pages: mode.pages },
        text,
        "Zeeland: dag 1/2",
      );
      await openContents(page);
      await page.getByRole("tab", { name: /^Highlights/ }).click();
      const exportBtn = page.getByRole("button", { name: "Export" });
      await expect(exportBtn).toBeDisabled();
      await expect(exportBtn).toHaveAccessibleDescription("You have no highlights to export.");
      // The line starts where the hint under it does.
      const why = await page.getByText("You have no highlights to export.").boundingBox();
      const hint = await page
        .getByText("Press and hold a word to highlight it or to add a note.")
        .boundingBox();
      expect(Math.abs(why!.x - hint!.x)).toBeLessThanOrEqual(1);
      await page.getByRole("button", { name: "Close Contents" }).click();

      // 35 one-word highlights: the first paragraph's 30 words, then 5 of the second's.
      await seedHighlights(page, text, 35);
      await openContents(page);
      await page.getByRole("tab", { name: /^Highlights/ }).click();
      await expect(exportBtn).toBeEnabled();
      const download = page.waitForEvent("download");
      await exportBtn.click();
      const file = await download;
      expect(file.suggestedFilename()).toBe("Zeeland- dag 1-2 - notes.md");
      const md = await readFile((await file.path())!, "utf8");
      expect(md).toMatch(
        /^# Zeeland: dag 1\/2\n\nThese are your highlights and notes from Vuurtoren\.\n\n## Hoofdstuk 1\n\n> Vandaag\n\nNotitie 1\n\n> reis\n\n> ik\n\n> met\n\nNotitie 4\n\n/,
      );
      const second = md.indexOf("## Hoofdstuk 2\n");
      expect(second).toBeGreaterThan(0);
      expect(md.slice(second)).toMatch(/^## Hoofdstuk 2\n\n> Vandaag\n/);
      expect(md.match(/^> /gm)).toHaveLength(35);
      expect(md.match(/^Notitie \d+$/gm)).toHaveLength(12);
      expect(md).not.toContain("These words are no longer in the text.");
      expect(md.endsWith("\n")).toBe(true);
      await expect(page.locator(".k-toast-title")).toHaveText(
        "Your highlights and notes are saved as Zeeland- dag 1-2 - notes.md in your Downloads folder.",
      );
      await page.screenshot({ path: test.info().outputPath(`export-${mode.pages}.png`) });
    });
});

/**
 * Give the open text `n` one-word highlights (every third with a note), through the app's own
 * services, as `n` holds would, and show them. The words are the body's, in text order.
 */
async function seedHighlights(page: Page, text: string, n: number): Promise<void> {
  const textId = decodeURIComponent(/\/read\/([^/?#]+)/.exec(page.url())![1]!);
  const words: { start: number; end: number; quote: string }[] = [];
  const heading = /^Hoofdstuk \d+$/;
  let at = 0;
  for (const line of text.split("\n")) {
    if (!heading.test(line))
      for (const m of line.matchAll(/\p{L}+/gu))
        words.push({ start: at + m.index!, end: at + m.index! + m[0].length, quote: m[0] });
    at += line.length + 1;
  }
  expect(words.length).toBeGreaterThanOrEqual(n);
  const added = await page.evaluate(
    async ({ textId, marks }) => {
      // The app's services and query cache, from the React tree above the reader.
      const el = document.querySelector(".k-reader")!;
      const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"))!;
      type Fiber = { return: Fiber | null; memoizedProps?: Record<string, unknown> };
      type Services = Record<string, (...a: unknown[]) => Promise<unknown>>;
      type Client = { invalidateQueries(f: object): Promise<void> };
      let services = null as Services | null;
      let client = null as Client | null;
      for (let f: Fiber | null = (el as unknown as Record<string, Fiber>)[key]!; f; f = f.return) {
        const p = f.memoizedProps ?? {};
        const v = p["value"] as Record<string, unknown> | undefined;
        if (!services && v && typeof v["addAnnotation"] === "function") services = v as Services;
        const cl = p["client"] as Record<string, unknown> | undefined;
        if (!client && cl && typeof cl["invalidateQueries"] === "function")
          client = cl as unknown as Client;
      }
      if (!services || !client) return 0;
      for (const [k, m] of marks.entries())
        await services["addAnnotation"]!({
          textId,
          kind: "highlight",
          color: ["yellow", "green", "blue", "pink", "purple"][k % 5],
          segment: 0,
          ...m,
          ...(k % 3 === 0 ? { note: `Notitie ${k + 1}` } : {}),
        });
      await client.invalidateQueries({ queryKey: ["annotations", textId] });
      return marks.length;
    },
    { textId, marks: words.slice(0, n) },
  );
  expect(added, "the app's services were found").toBe(n);
}
