/** Show grammar on the page itself: what its marks, its chip and its name at the foot may not change or cover. */
import { type Page, expect, test } from "@playwright/test";
import { barsUp, openStory, swipe } from "./reader.js";

const chip = (page: Page) => page.getByRole("group", { name: "Show grammar" });
const card = (page: Page) =>
  page.locator('.k-sheet[data-live="page"][data-state="open"], .inspector-panel:not([inert])');

/** A text with grammar in it. */
async function openUtrecht(
  page: Page,
  pages: "turn" | "scroll",
  prefs: Record<string, unknown> = {},
): Promise<void> {
  await openStory(page, { pages, turn: "none", ...prefs });
  await page.goto("/read/t-utrecht");
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.waitForTimeout(800);
}

/** Its first topic that is on the screen. */
async function showGrammar(page: Page): Promise<void> {
  await barsUp(page);
  await page.getByRole("button", { name: "More reading options" }).click();
  await page.getByRole("menuitem", { name: /^Show grammar/ }).click();
  await page.getByRole("option").first().click();
  await expect(chip(page)).toBeVisible();
}

/** This topic, chosen in the picker. */
async function showTopic(page: Page, title: string): Promise<void> {
  await barsUp(page);
  await page.getByRole("button", { name: "More reading options" }).click();
  await page.getByRole("menuitem", { name: /^Show grammar/ }).click();
  await page.getByRole("option", { name: title }).first().click();
  await expect(chip(page)).toBeVisible();
}

const name = (page: Page) =>
  page.getByRole("button", { name: /^Show grammar: .+, (\d+|none) on screen$/ });

/** The bars and the chip away, as after a tap in the middle of the page. */
async function barsAway(page: Page): Promise<void> {
  if (!(await page.evaluate(() => "bookBare" in document.documentElement.dataset))) {
    const at = await page.evaluate(() => {
      const p = document.querySelector(".k-reader p:last-of-type")!;
      const r = p.getBoundingClientRect();
      for (let x = r.right - 2; x > r.left; x -= 2)
        for (let y = r.top + 2; y < r.bottom; y += 2)
          if (document.elementFromPoint(x, y) === p) return { x, y };
      return null;
    });
    // Scroll: any place that is not a word. Book turns the page at the sides.
    if (await page.locator(".scroll-flow").count()) await page.mouse.click(at!.x, at!.y);
    else {
      const vp = (await page.locator(".book-vp").boundingBox())!;
      const book = (await page.locator(".book").boundingBox())!;
      await page.mouse.click(book.x + book.width / 2, vp.y + vp.height * 0.8);
    }
  }
  await expect(name(page)).toBeVisible();
}

/** Every word's top, and the foot's height. */
const tops = (page: Page) =>
  page.evaluate(() => ({
    words: [...document.querySelectorAll(".k-reader .k-tok")].map((el) =>
      Math.round(el.getClientRects()[0]!.top),
    ),
    foot: document.querySelector(".book-chrome")!.getBoundingClientRect().height,
  }));

/** `selector` stands whole between the two facts of the foot's line, and they are whole too. */
async function expectBetween(page: Page, selector: string): Promise<void> {
  const at = await page.evaluate((s) => {
    const r = (el: Element) => el.getBoundingClientRect();
    const facts = [...document.querySelectorAll(".book-left > span")];
    return {
      left: r(facts[0]!).right,
      right: r(facts[1]!).left,
      box: { left: r(document.querySelector(s)!).left, right: r(document.querySelector(s)!).right },
      whole: facts.every((f) => f.scrollWidth <= f.clientWidth + 1 && r(f).left >= 0),
      inside: r(facts[1]!).right <= innerWidth,
    };
  }, selector);
  expect(at.box.left).toBeGreaterThan(at.left);
  expect(at.box.right).toBeLessThan(at.right);
  expect(at.whole && at.inside).toBe(true);
}

/** How high the name's target is, and how far it goes over the text's room. */
const nameTarget = (page: Page) =>
  page.evaluate(() => {
    const b = document.querySelector(".foot-topic")!;
    const r = b.getBoundingClientRect();
    const text = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    let top = r.top;
    let bottom = r.bottom;
    const x = r.left + r.width / 2;
    while (top > 0 && document.elementFromPoint(x, top - 0.5) === b) top -= 0.5;
    while (bottom < innerHeight && document.elementFromPoint(x, bottom + 0.5) === b) bottom += 0.5;
    return { height: bottom - top, over: text.bottom - top };
  });

const LONG = "Linking adverbs (daarom, toch, dus, immers)";

for (const [where, use] of [
  ["phone 412px", { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }],
  ["phone 360px", { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }],
  ["computer 1440px", { viewport: { width: 1440, height: 900 } }],
] as const)
  test.describe(where, () => {
    test.use(use);
    const phone = "isMobile" in use;

    for (const pages of ["turn", "scroll"] as const)
      test(`${pages === "turn" ? "Book" : "Scroll"}: the topic stands between the numbers and no line moves`, async ({
        page,
      }) => {
        await openUtrecht(page, pages);
        const before = await tops(page);
        await showTopic(page, LONG);
        expect(await tops(page)).toEqual(before);
        if (!phone) await expectBetween(page, ".gfocus");
        await barsAway(page);
        expect(await tops(page)).toEqual(before);
        await expectBetween(page, ".foot-topic");
        // Its target: 24px high, in the foot, and a tap there reaches it.
        const target = await nameTarget(page);
        expect(target.height).toBeGreaterThanOrEqual(23.5);
        // The phone's line at the foot is 22px high, so 3px of the 24 are in the empty room under
        // the last line of text (rounded to the half pixels it is measured in).
        expect(target.over).toBeLessThanOrEqual(3.5);
        await name(page).click();
        await expect(chip(page)).toBeVisible();
        await expect(name(page)).toHaveCount(0);
        await expect(chip(page).getByRole("button", { name: "Next one" })).toBeVisible();
      });
  });

/** Large letters on a low phone: this short text has several pages there. */
const SEVERAL = { size: 9, margins: "wide", leading: "relaxed" };
for (const width of [412, 360])
  test.describe(`a text of several pages, phone ${width}px`, () => {
    test.use({ viewport: { width, height: 320 }, hasTouch: true, isMobile: true });

    test("the name stays out of the text", async ({ page }) => {
      await openUtrecht(page, "turn", SEVERAL);
      await showTopic(page, LONG);
      await barsAway(page);
      await expect(page.locator(".book-scrub")).toBeAttached();
      const target = await nameTarget(page);
      expect(target.height).toBeGreaterThanOrEqual(23.5);
      expect(target.over).toBeLessThanOrEqual(3);
    });
  });

for (const turn of ["paper", "follow"])
  test.describe(`phone, ${turn}`, () => {
    test.use({ viewport: { width: 412, height: 320 }, hasTouch: true, isMobile: true });

    test("a swipe on the name turns the page and is no press; a tap is one", async ({ page }) => {
      await openUtrecht(page, "turn", { ...SEVERAL, turn });
      await showTopic(page, LONG);
      await barsAway(page);
      const facts = page.locator(".book-left > span").first();
      const box = (await name(page).boundingBox())!;
      const y = box.y + box.height / 2;
      const middle = box.x + box.width / 2;
      /** A swipe of 150px that starts and ends on the name. */
      const go = async (dx: number, to: RegExp) => {
        await swipe(page, [middle - dx / 2, y], [middle + dx / 2, y], { pause: 16 });
        await expect(facts).toHaveText(to);
        await page.waitForTimeout(600);
        await expect(facts).toHaveText(to);
        await expect(name(page)).toBeVisible();
      };
      await expect(facts).toHaveText(/\b1 of [2-9]$/);
      await go(150, /\b1 of/); // There is no page before the first.
      await go(-150, /\b2 of/);
      await go(150, /\b1 of/);
      await go(-150, /\b2 of/);
      await name(page).tap();
      await expect(chip(page)).toBeVisible();
    });
  });

test.describe("computer, the word card open", () => {
  test.use({ viewport: { width: 920, height: 700 } });

  test("Book: the chip stands in the line, not above it", async ({ page }) => {
    await openUtrecht(page, "turn");
    await page.locator(".book .k-tok").nth(8).click();
    await expect(card(page)).toHaveCount(1);
    await barsUp(page);
    await page.getByRole("button", { name: "More reading options" }).click();
    await page.getByRole("menuitem", { name: /^Show grammar/ }).click();
    await page.getByRole("option").first().click();
    for (const width of [900, 920, 940]) {
      await page.setViewportSize({ width, height: 700 });
      await page.waitForTimeout(300);
      await expect(card(page)).toHaveCount(1);
      await expectBetween(page, ".gfocus");
      const at = await page.evaluate(() => {
        const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        return { chip: r(".gfocus").bottom, line: r(".book-left").bottom };
      });
      expect(at.chip, `${width} px`).toBeGreaterThanOrEqual(at.line);
    }
  });
});

/** The last value: the highest window in which the button to practice can be at the page's foot. */
for (const [name, use, highest] of [
  ["phone 412px", { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }, 400],
  ["computer 1440px", { viewport: { width: 1440, height: 900 } }, 360],
] as const)
  test.describe(name, () => {
    test.use(use);

    test("Scroll: a marked word has the box of the words beside it", async ({ page }) => {
      await openUtrecht(page, "scroll");
      /** Each word that is not in a heading, by its top and its height. */
      const boxes = () =>
        page.locator(".scroll-flow p:not(.k-head) .k-tok").evaluateAll((els) =>
          els.map((el) => {
            const r = el.getClientRects()[0]!;
            return [r.top, r.height].map((n) => Math.round(n * 10) / 10);
          }),
        );
      const before = await boxes();
      await showGrammar(page);
      await expect(page.locator(".scroll-flow .k-tok--spot").first()).toBeAttached();
      const after = await boxes();
      expect([...new Set(after.map(([, height]) => height))]).toHaveLength(1);
      // And no line moved for it.
      expect(after.map(([top]) => top)).toEqual(before.map(([top]) => top));
    });

    test("Book: the chip never covers the button to practice", async ({ page }) => {
      await openUtrecht(page, "turn");
      for (const i of [8, 12]) {
        await page.locator(".book .k-tok").nth(i).click();
        await expect(card(page)).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(card(page)).toHaveCount(0);
      }
      await showGrammar(page);
      const width = page.viewportSize()!.width;
      let above = 0;
      // The text is one page: in some of these windows the button is at its foot.
      for (let height = highest; height >= highest - 56; height -= 4) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(300);
        // A phone puts its bars and the chip away by itself after 4 s.
        await expect(async () => {
          await barsUp(page);
          await expect(chip(page)).toBeVisible({ timeout: 100 });
        }).toPass();
        const at = await page.evaluate(() => {
          const a = document.querySelector(".book-flow .page-end .k-btn")!.getBoundingClientRect();
          const b = document.querySelector(".gfocus")!.getBoundingClientRect();
          const float = document.querySelector<HTMLElement>(".reader-bottom-body")!;
          return {
            covered: a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
            moved: float.style.translate !== "",
          };
        });
        expect(at.covered, `${height} px`).toBe(false);
        if (at.moved) above++;
      }
      expect(above).toBeGreaterThan(0);
    });
  });

test("Show grammar opens with the focus on its search field, by mouse and by key", async ({
  page,
}) => {
  await openUtrecht(page, "turn");
  await barsUp(page);
  const search = page.getByRole("searchbox", { name: "Search grammar topics" });
  const more = page.locator('.rbar [aria-label="More reading options"]');
  await more.click();
  await page.getByRole("menuitem", { name: /^Show grammar/ }).click();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await more.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: /^Show grammar/ }).press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Show grammar" })).toBeVisible();
});
