/**
 * The sheet a page stands on (PageSheet), measured on Exam in the real shell: it goes from the
 * sidebar to the right edge at every width, its content and the body have one left and one right
 * edge, and nothing scrolls to the side, also with the word panel open. A phone has a sheet of
 * its own on every page but the reader, a lesson and Review.
 */
import { type Page, expect, test } from "@playwright/test";

async function openExam(page: Page, width: number, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto("/exam?demo");
  await expect(page.getByRole("heading", { level: 1, name: "Exam" })).toBeVisible();
}

const measure = (page: Page) =>
  page.evaluate(() => {
    const box = (s: string) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top) };
    };
    const main = document.querySelector(".content")!;
    return {
      content: box(".content"),
      sheet: box(".k-psheet"),
      head: box(".k-psheet .k-pagehead"),
      body: box(".exam-parts"),
      toTheSide: main.scrollWidth - main.clientWidth,
    };
  });

for (const width of [700, 760, 1024, 1440, 2560])
  for (const panel of [false, true])
    test(`${width} px, the word panel ${panel ? "open" : "closed"}`, async ({ page }) => {
      await openExam(page, width);
      // Exam has no words to open, so the shell's panel is opened for it.
      if (panel) {
        await page.addStyleTag({ content: ".inspector-panel { transition: none !important }" });
        await page.evaluate(() => {
          document.querySelector(".inspector-panel")!.removeAttribute("hidden");
          document.querySelector(".shell")!.setAttribute("data-inspector", "open");
        });
      }
      const at = await measure(page);
      expect(at.toTheSide).toBe(0);
      expect(at.sheet.left).toBe(at.content.left);
      expect(at.sheet.right).toBe(at.content.right);
      expect(at.sheet.top).toBe(at.content.top);
      expect(at.head.left).toBe(at.body.left);
      expect(at.head.right).toBe(at.body.right);
      expect(at.body.left - at.sheet.left).toBeGreaterThanOrEqual(28);
      expect(at.body.right - at.body.left).toBeLessThanOrEqual(1440);
    });

for (const width of [412, 360])
  test(`the phone's own sheet at ${width} px`, async ({ page }) => {
    await openExam(page, width, 800);
    await expect(page.locator(".k-psheet")).toHaveCount(0);
    await expect(page.locator(".page.exam > .k-psheet-phone > .k-pagehead")).toBeVisible();
  });

for (const [width, height] of [
  [412, 915],
  [360, 800],
  [320, 640],
  [800, 380],
] as const)
  test.describe(`a phone's sheet, ${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });
    // A page without a `body` can be shorter than the screen, so its sheet is not scrolled away.
    for (const [path, name, body] of [
      ["/", "Today", ".td-cols"],
      ["/progress", "Progress", ".progress-cols"],
      ["/library", "Library", ".lib-own"],
      ["/practice", "Practice", ".practice-main"],
      ["/words", "Words", ".wp-mid"],
      ["/route", "Your route", ".route-stops"],
      ["/settings", "Settings", ".settings-nav"],
      ["/words/sort", "Sort new words", null],
      ["/exam/lezen", "Lezen", null],
      ["/courses/demo-course", "Nederlands voor beginners", null],
      ["/grammar/none/practice", "Practice", null],
    ] as const)
      test(`${name} (${path}): from edge to edge, with the status bar in its color`, async ({
        page,
      }) => {
        // The height of Android's status bar, as the app gives it.
        await page.addInitScript(() =>
          addEventListener("DOMContentLoaded", () =>
            document.documentElement.style.setProperty("--native-safe-top", "28px"),
          ),
        );
        await page.goto(`${path}?demo&day=normal`);
        await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
        await expect(page.locator(".k-psheet-phone .k-skeleton")).toHaveCount(0);
        if (body) await expect(page.locator(body).first()).toBeVisible();
        const at = () =>
          page.evaluate((under) => {
            const main = document.querySelector(".content")!;
            const sheet = document.querySelector(".k-psheet-phone")!;
            const [s, c] = [sheet, main].map((e) => e.getBoundingClientRect());
            const head = sheet.querySelector(".k-pagehead")!.getBoundingClientRect();
            return {
              edges: [s!.left - c!.left, s!.right - c!.right, s!.top - c!.top],
              besides: under
                ? head.left - document.querySelector(under)!.getBoundingClientRect().left
                : 0,
              toTheSide: main.scrollWidth - main.clientWidth,
              paper: getComputedStyle(sheet).backgroundColor,
              bar: getComputedStyle(document.querySelector(".main")!, "::before").backgroundColor,
            };
          }, body);
        const first = await at();
        // On its side Words is a column at the left, and its paper is painted on to the edge.
        const column = path === "/words" && width === 800 ? -128 : 0;
        expect(first).toMatchObject({ edges: [0, column, 0], besides: 0, toTheSide: 0 });
        const sheet = (await page.locator(".k-psheet-phone").boundingBox())!;
        const paintAt = (x: number, y: number, height: number) =>
          page.screenshot({ clip: { x, y, width: 1, height }, animations: "disabled" });
        const sameAtBothEdges = async (y: number, height: number) =>
          (await paintAt(width - 1, y, height)).equals(await paintAt(0, y, height));
        expect(await sameAtBothEdges(sheet.y + 2, 8)).toBe(true);
        // The line that closes the sheet goes on to the edge as the paper does.
        if (column) {
          // With its three tiles the sheet is longer than this low screen.
          const sheetEnd = page.locator(".k-psheet-phone");
          await sheetEnd.evaluate((el) => el.scrollIntoView({ block: "end" }));
          const end = (await sheetEnd.boundingBox())!;
          expect(await sameAtBothEdges(end.y + end.height - 2, 2)).toBe(true);
        }
        expect(first.bar).toBe(first.paper);
        await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
          "content",
          "#f7f2ea",
        );
        if (!body) return;
        // With the sheet scrolled away the bar is the page's again.
        await page.locator("#content").evaluate((el) => el.scrollTo(0, el.scrollHeight));
        await expect.poll(async () => (await at()).bar).toBe("rgba(0, 0, 0, 0)");
        await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
          "content",
          "#ece5d9",
        );
      });
  });

for (const width of [412, 360, 320])
  for (const [path, button] of [
    ["/courses/demo-course", ".cs-continue"],
    ["/courses", ".cs-course-top a.k-btn"],
  ] as const)
    test(`${path} at ${width} px: a very long word in a unit's name stays on the screen`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${path}?demo`);
      await expect(page.locator(button)).toBeVisible();
      await page.evaluate((button) => {
        const names = `${button} [dir=auto], .cs-meta [dir=auto], .cs-unit-name [dir=auto]`;
        for (const el of document.querySelectorAll(names))
          el.textContent = "Arbeidsongeschiktheidsverzekeringsmaatschappijen";
      }, button);
      const at = await page.locator(button).evaluate((el) => {
        const main = document.querySelector(".content")!;
        return {
          toTheSide: main.scrollWidth - main.clientWidth,
          past: Math.max(0, el.getBoundingClientRect().right - main.clientWidth),
        };
      });
      expect(at).toEqual({ toTheSide: 0, past: 0 });
    });
