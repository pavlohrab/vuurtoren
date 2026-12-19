/**
 * Bookmarks in the reader. With the bars down only ⋯ and the ribbon float, exactly where the bar
 * has them, so nothing moves when the bars come and go. `BOOKMARK_SHOTS=<dir>` also saves
 * screenshots there (phone and computer, Book and Scroll, light and dark).
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { shot } from "./reader.js";

const SHOTS = process.env["BOOKMARK_SHOTS"];

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(page: Page, selector: string): Promise<Box> {
  const box = await page.locator(selector).boundingBox();
  expect(box, selector).not.toBeNull();
  return box!;
}

function expectSameBox(a: Box, b: Box, what: string): void {
  for (const k of ["x", "y", "width", "height"] as const)
    expect(Math.abs(a[k] - b[k]), `${what} ${k}: bar ${a[k]}, float ${b[k]}`).toBeLessThanOrEqual(
      1,
    );
}

/** A point in the middle third of the page that is not on a word. */
async function emptyMiddle(page: Page): Promise<{ x: number; y: number }> {
  const spot = await page.evaluate(() => {
    const r = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    for (let y = r.top + r.height * 0.3; y < r.bottom - r.height * 0.3; y += 3) {
      for (let x = r.left + r.width * 0.4; x < r.left + r.width * 0.6; x += 4) {
        const el = document.elementFromPoint(x, y);
        if (el && !el.closest(".k-tok, a, button, input, .k-gmark")) return { x, y };
      }
    }
    return null;
  });
  expect(spot).not.toBeNull();
  return spot!;
}

/** The demo's long story, in Book or Scroll as the reader prefs say. */
async function openStory(page: Page): Promise<void> {
  await page.goto("/?demo");
  await page.goto("/library");
  await page.locator("summary", { hasText: "Other levels" }).first().click();
  await page
    .getByRole("button", { name: /Eline Vere/ })
    .first()
    .click();
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.waitForTimeout(600);
}

const SIZES = [
  { name: "phone", viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true },
  { name: "computer", viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false },
];

for (const size of SIZES) {
  for (const pages of ["turn", "scroll"] as const) {
    const mode = pages === "turn" ? "book" : "scroll";
    test.describe(`${size.name} ${size.viewport.width}px, ${mode}`, () => {
      test.use({ viewport: size.viewport, hasTouch: size.hasTouch, isMobile: size.isMobile });

      test("with the bars down, ⋯ and the ribbon stay where the bar has them", async ({ page }) => {
        await page.addInitScript(
          (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
          pages,
        );
        await openStory(page);
        const html = page.locator("html");
        const label = pages === "turn" ? "Bookmark this page" : "Bookmark this paragraph";
        for (const theme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: theme });
          // A phone opens with the bars down: the float is placed before the bar was ever shown.
          let opened: [Box, Box] | null = null;
          if ((await html.getAttribute("data-book-bare")) !== null) {
            opened = [
              await boxOf(page, ".book-margin-more"),
              await boxOf(page, ".book-margin-ribbon"),
            ];
            await page.getByRole("button", { name: "Reading controls" }).click();
          }
          // Bars up.
          await expect(html).not.toHaveAttribute("data-book-bare", "");
          await page.waitForTimeout(500);
          const barMore = await boxOf(page, '.topbar [aria-label="More reading options"]');
          const barRibbon = await boxOf(page, ".topbar .ribbon");
          if (opened) {
            expectSameBox(barMore, opened[0], "⋯ as opened");
            expectSameBox(barRibbon, opened[1], "ribbon as opened");
          }
          await shot(page, SHOTS, `${size.name}-${mode}-${theme}-up`);

          // Bars down: a tap in the middle of the page.
          const spot = await emptyMiddle(page);
          await page.mouse.click(spot.x, spot.y);
          await expect(html).toHaveAttribute("data-book-bare", "");
          await page.waitForTimeout(500);
          expectSameBox(barMore, await boxOf(page, ".book-margin-more"), "⋯");
          expectSameBox(barRibbon, await boxOf(page, ".book-margin-ribbon"), "ribbon");
          await shot(page, SHOTS, `${size.name}-${mode}-${theme}-down`);

          // The float's ribbon works: it marks, and the bar shows the same.
          const float = page.locator(".book-margin").getByRole("button", { name: label });
          const before = await float.getAttribute("aria-pressed");
          await float.click();
          await expect(float).not.toHaveAttribute("aria-pressed", before!);
          if (SHOTS) await page.waitForTimeout(400);
          await shot(page, SHOTS, `${size.name}-${mode}-${theme}-down-toggled`);
        }
      });
    });
  }
}

for (const width of [412, 360]) {
  for (const pages of ["turn", "scroll"] as const) {
    test.describe(`phone ${width}px, ${pages === "turn" ? "book" : "scroll"}, a long title`, () => {
      test.use({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });

      test("with the bars down, the title ends left of ⋯", async ({ page }) => {
        await page.addInitScript(
          (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
          pages,
        );
        await fakeNlp(page);
        await fakeAnki(page);
        await page.goto("/");
        await finishOnboarding(page);
        const title = "Een heel lange titel van een boek dat nooit meer lijkt te eindigen";
        expect(title.length).toBeGreaterThanOrEqual(60);
        await page.goto("/import");
        await page.getByLabel("Title").fill(title);
        await page
          .getByLabel("Dutch text", { exact: true })
          .fill("Ik bel mijn zus op. Ze woont in Utrecht, een mooie stad met veel grachten.");
        await page.getByRole("button", { name: "Add text" }).click();
        await page.waitForURL(/\/read\//);
        await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
        const html = page.locator("html");
        if ((await html.getAttribute("data-book-bare")) === null) {
          const spot = await emptyMiddle(page);
          await page.mouse.click(spot.x, spot.y);
        }
        await expect(html).toHaveAttribute("data-book-bare", "");
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(500);
        const titleBox = await boxOf(page, ".book-margin-title");
        const more = await boxOf(page, ".book-margin-more");
        expect(titleBox.width).toBeGreaterThan(40);
        expect(
          titleBox.x + titleBox.width,
          `title ends at ${titleBox.x + titleBox.width}, ⋯ starts at ${more.x}`,
        ).toBeLessThanOrEqual(more.x - 8);
        await shot(page, SHOTS, `phone${width}-${pages}-longtitle-down`);
      });
    });
  }
}
