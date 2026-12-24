/**
 * One order for Esc on a computer and Android's Back (K16): in Book and Scroll, on a computer, a
 * tablet and a phone, each closes one thing, and Back leaves the text only when nothing is open.
 */
import { type Page, expect, test } from "@playwright/test";
import {
  barsUp,
  boxOf,
  firstWordOnScreen,
  openContents,
  openStory,
  wordsOnScreen,
} from "./reader.js";

const COMPUTER = { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false };
const TABLET = { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true };
const PHONE = { viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true };

/** Android's Back, as the app hears it. */
async function withBack(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const heard: ((e: { canGoBack: boolean }) => void)[] = [];
    Object.assign(window, {
      __VUURTOREN_DESKTOP__: {
        back: {
          listen: (fn: (e: { canGoBack: boolean }) => void) => {
            heard.push(fn);
            return () => void heard.splice(heard.indexOf(fn), 1);
          },
          exit: async () => {},
        },
      },
      __back: () => heard.at(-1)?.({ canGoBack: true }),
    });
  });
}
const KEYS: Record<"Esc" | "Back", (page: Page) => Promise<void>> = {
  Esc: (page) => page.keyboard.press("Escape"),
  Back: (page) => page.evaluate(() => (window as unknown as { __back(): void }).__back()),
};

const contents = (page: Page) => page.locator(".contents-panel[data-open]");
const card = (page: Page) =>
  page.locator('.k-sheet[data-live="page"][data-state="open"], .inspector-panel:not([inert])');
const bar = (page: Page) => page.getByRole("dialog", { name: "Selection" });
const note = (page: Page) => page.getByRole("textbox", { name: "Note" });
const grammar = (page: Page) => page.getByRole("group", { name: "Show grammar" });

/** Where word `i` of a short text is, else a word in the middle of the screen. */
async function spot(page: Page, i?: number): Promise<{ x: number; y: number }> {
  if (i === undefined) return (await wordsOnScreen(page, 1))[0]!;
  const box = await boxOf(
    page,
    `:is(.book > .book-inner, .scroll-flow) .reader-turn .k-tok[data-i="${i}"]`,
  );
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function select(page: Page, i?: number): Promise<void> {
  const w = await spot(page, i);
  await page.evaluate(
    async ({ x, y }) => {
      const el = document.elementFromPoint(x, y)!;
      const send = (type: string) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            pointerId: 7,
            isPrimary: true,
            pointerType: "touch",
          }),
        );
      send("pointerdown");
      await new Promise((r) => setTimeout(r, 700));
      send("pointerup");
    },
    { x: w.x, y: w.y },
  );
  await expect(bar(page)).toBeVisible();
  await page.waitForTimeout(500);
}
const tapWord = async (page: Page, i?: number) => {
  const w = await spot(page, i);
  await page.mouse.click(w.x, w.y);
  await expect(card(page)).toHaveCount(1);
  await page.waitForTimeout(500);
};

for (const pages of ["turn", "scroll"] as const)
  for (const key of ["Esc", "Back"] as const) {
    const press = KEYS[key];
    const name = `${pages === "turn" ? "Book" : "Scroll"}, ${key}`;
    test.describe(`computer 1440px, ${name}`, () => {
      test.use(COMPUTER);
      test("one thing at a time, from the note to focus mode, on the same page", async ({
        page,
      }) => {
        if (key === "Back") await withBack(page);
        await openStory(page, { pages, turn: "none" });
        // A text with grammar in it.
        await page.goto("/read/t-utrecht");
        await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
        await page.waitForTimeout(800);
        await page.getByRole("button", { name: "More reading options" }).click();
        await page.getByRole("menuitem", { name: /^Show grammar/ }).click();
        await page.getByRole("option").first().click();
        await expect(grammar(page)).toBeVisible();
        await openContents(page);
        await tapWord(page, 1);
        await select(page, 3);
        await bar(page).getByRole("button", { name: "Note" }).click();
        await note(page).fill("Een woord");
        const place = () =>
          pages === "turn"
            ? firstWordOnScreen(page)
            : page.evaluate(() => document.querySelector(".scroll-flow")!.scrollTop);
        const at = await place();

        await press(page);
        await expect(note(page)).toHaveCount(0);
        await expect(bar(page).getByRole("button", { name: "Note" })).toBeFocused();
        await press(page);
        await expect(bar(page)).toHaveCount(0);
        await expect(contents(page)).toHaveCount(1);
        await press(page);
        await expect(contents(page)).toHaveCount(0);
        await expect(card(page)).toHaveCount(1);
        await press(page);
        await expect(card(page)).toHaveCount(0);
        await expect(page.locator(".k-reader .k-tok:focus")).toHaveCount(1);
        await expect(grammar(page)).toBeVisible();
        await press(page);
        await expect(grammar(page)).toHaveCount(0);
        expect(page.url()).toContain("/read/");
        await page.waitForTimeout(400);
        expect(await place()).toBe(at);

        await page.keyboard.press("f");
        await expect(page.locator("html")).toHaveAttribute("data-reading-focus", "");
        await press(page);
        await expect(page.locator("html")).not.toHaveAttribute("data-reading-focus");
        expect(page.url()).toContain("/read/");
      });
    });
  }

for (const [size, use] of [
  ["computer 1440px", COMPUTER],
  ["tablet 820px", TABLET],
  ["phone 360px", PHONE],
] as const)
  test.describe(size, () => {
    test.use(use);
    for (const pages of ["turn", "scroll"] as const)
      test(`${pages === "turn" ? "Book" : "Scroll"}: each opened and closed three times, then one Back leaves`, async ({
        page,
      }) => {
        await withBack(page);
        await openStory(page, { pages, turn: "none" });
        const entries = await page.evaluate(() => history.length);
        for (let n = 0; n < 3; n++) {
          await tapWord(page);
          await KEYS.Back(page);
          await expect(card(page)).toHaveCount(0);
          await page.waitForTimeout(400);
          await openContents(page);
          await KEYS.Back(page);
          await expect(contents(page)).toHaveCount(0);
          await page.waitForTimeout(400);
          await select(page);
          await KEYS.Back(page);
          await expect(bar(page)).toHaveCount(0);
          await barsUp(page);
          await page.getByRole("button", { name: "More reading options" }).click();
          await expect(page.getByRole("menu")).toHaveCount(1);
          await KEYS.Back(page);
          await expect(page.getByRole("menu")).toHaveCount(0);
          await page.waitForTimeout(400);
          expect(page.url()).toContain("/read/");
        }
        expect(await page.evaluate(() => history.length)).toBe(entries);
        await KEYS.Back(page);
        await expect(page).toHaveURL(/\/library/);
      });
  });

test.describe("phone 412px, a keyboard", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  test("the ring round a button of the bar is whole", async ({ page }) => {
    await openStory(page, { pages: "turn", turn: "none" });
    await openContents(page);
    // Esc gives the focus back to the button that opened it, at the top edge of the screen.
    await KEYS.Esc(page);
    await expect(contents(page)).toHaveCount(0);
    for (const button of [page.locator(".rbar-contents:visible"), page.locator(".rbar .ribbon")]) {
      await button.focus();
      const ring = await button.evaluate((el) => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const out = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset);
        return {
          width: s.outlineStyle === "none" ? 0 : parseFloat(s.outlineWidth),
          top: r.top - out,
        };
      });
      expect(ring.width).toBeGreaterThan(0);
      expect(ring.top).toBeGreaterThanOrEqual(0);
    }
  });
});
