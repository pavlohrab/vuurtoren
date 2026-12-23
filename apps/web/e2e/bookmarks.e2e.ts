/**
 * Bookmarks in the reader. With the bars down only ⋯ and the ribbon float. On a computer they keep
 * the bar's boxes, so nothing moves when the bars come and go; on a phone they sit in the camera
 * band, above the text. `BOOKMARK_SHOTS=<dir>` also saves screenshots there (phone and computer,
 * Book and Scroll, light and dark).
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { type Box, boxOf, emptyMiddle, expectInBand, expectSameBox, shot } from "./reader.js";

const SHOTS = process.env["BOOKMARK_SHOTS"];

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

      const phone = size.name === "phone";
      const title = phone
        ? "with the bars down, ⋯ and the ribbon sit on the band's foot, clear of the text"
        : "with the bars down, ⋯ and the ribbon stay where the bar has them";
      test(title, async ({ page }) => {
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
          const barMore = await boxOf(page, '.rbar [aria-label="More reading options"]');
          const barRibbon = await boxOf(page, ".rbar .ribbon");
          if (opened && !phone) {
            expectSameBox(barMore, opened[0], "⋯ as opened");
            expectSameBox(barRibbon, opened[1], "ribbon as opened");
          }
          await shot(page, SHOTS, `${size.name}-${mode}-${theme}-up`);

          // Bars down: a tap in the middle of the page.
          const spot = await emptyMiddle(page);
          await page.mouse.click(spot.x, spot.y);
          await expect(html).toHaveAttribute("data-book-bare", "");
          await page.waitForTimeout(500);
          if (phone) {
            // The band is measured with the bars down, so the boxes as opened are checked here.
            if (opened) {
              await expectInBand(page, barMore, opened[0], "⋯ as opened");
              await expectInBand(page, barRibbon, opened[1], "ribbon as opened");
            }
            const more = await boxOf(page, ".book-margin-more");
            const ribbon = await boxOf(page, ".book-margin-ribbon");
            await expectInBand(page, barMore, more, "⋯");
            await expectInBand(page, barRibbon, ribbon, "ribbon");
            // No camera band: the band is its 40 px floor, so the buttons sit at y 6 to 38.
            for (const [what, float] of [
              ["⋯", more],
              ["ribbon", ribbon],
            ] as const)
              expect(Math.abs(float.y - 6), `${what} top: 6, float ${float.y}`).toBeLessThanOrEqual(
                1,
              );
          } else {
            expectSameBox(barMore, await boxOf(page, ".book-margin-more"), "⋯");
            expectSameBox(barRibbon, await boxOf(page, ".book-margin-ribbon"), "ribbon");
          }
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

for (const viewport of [
  { width: 412, height: 900 },
  { width: 844, height: 390 },
]) {
  for (const pages of ["turn", "scroll"] as const) {
    const mode = pages === "turn" ? "book" : "scroll";
    test.describe(`phone ${viewport.width}x${viewport.height}, ${mode}, a camera band`, () => {
      test.use({ viewport, hasTouch: true, isMobile: true });

      test("a 42 px camera band: ⋯ and the ribbon sit at y 8 to 40, 6 px above the text", async ({
        page,
      }) => {
        await page.addInitScript(
          (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
          pages,
        );
        await openStory(page);
        await page.evaluate(() =>
          document.documentElement.style.setProperty("--native-safe-top", "42px"),
        );
        await page.waitForTimeout(500);
        const html = page.locator("html");
        const barsDown = async () => {
          if ((await html.getAttribute("data-book-bare")) === null) {
            const spot = await emptyMiddle(page);
            await page.mouse.click(spot.x, spot.y);
          }
          await expect(html).toHaveAttribute("data-book-bare", "");
          await page.waitForTimeout(500);
        };
        const barsUp = async () => {
          if ((await html.getAttribute("data-book-bare")) !== null)
            await page.getByRole("button", { name: "Reading controls" }).click();
          await expect(html).not.toHaveAttribute("data-book-bare", "");
          await page.waitForTimeout(500);
        };
        const centre = (b: Box) => b.y + b.height / 2;
        const name = `phone${viewport.width}x${viewport.height}-${mode}-band42`;

        for (const theme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: theme, reducedMotion: "no-preference" });
          // The bar's boxes, with the bars up.
          await barsUp();
          const barMore = await boxOf(page, '.rbar [aria-label="More reading options"]');
          const barRibbon = await boxOf(page, ".rbar .ribbon");
          await barsDown();

          const more = await boxOf(page, ".book-margin-more");
          await expectInBand(page, barMore, more, "⋯");
          await expectInBand(page, barRibbon, await boxOf(page, ".book-margin-ribbon"), "ribbon");
          expect(Math.abs(more.y - 8), `⋯ top: 8, float ${more.y}`).toBeLessThanOrEqual(1);
          expect(
            Math.abs(more.y + more.height - 40),
            `⋯ bottom: 40, float ${more.y + more.height}`,
          ).toBeLessThanOrEqual(1);
          for (const sel of [".book-margin-back", ".book-margin-title"]) {
            const b = await boxOf(page, sel);
            expect(
              Math.abs(centre(b) - centre(more)),
              `${sel} centre: ⋯ ${centre(more)}, ${centre(b)}`,
            ).toBeLessThanOrEqual(1);
          }
          // The back link's finger area: 6 px above and below its 32 px line, 44 px in all.
          const finger = await page.locator(".book-margin-back").evaluate((el) => {
            const c = getComputedStyle(el, "::after");
            return [c.top, c.bottom];
          });
          expect(finger).toEqual(["-6px", "-6px"]);
          expect((await boxOf(page, ".book-margin-back")).height).toBeCloseTo(32, 0);
          await shot(page, SHOTS, `${name}-${theme}-down`);
        }

        // The frame of ⋯ fades in, 150 ms, and not under reduced motion. The buttons do not fade.
        await page.emulateMedia({ reducedMotion: "reduce" });
        await barsUp();
        await barsDown();
        const fade = () =>
          page.locator(".book-margin-more").evaluate((el) => {
            const frame = getComputedStyle(el, "::before");
            return [
              frame.transitionProperty,
              frame.transitionDuration,
              getComputedStyle(el).opacity,
            ];
          });
        expect((await fade())[0]).toBe("none");
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await barsUp();
        await barsDown();
        expect(await fade()).toEqual(["opacity", "0.15s", "1"]);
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

for (const theme of ["app", "paper", "sepia", "night"] as const) {
  test.describe(`phone 412px, the ${theme} theme`, () => {
    test.use({ viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true });

    test("the floating ribbon has 3:1 against the page, light and dark", async ({ page }) => {
      await page.addInitScript(
        (t) =>
          localStorage.setItem(
            "vuurtoren-reader-prefs",
            JSON.stringify({ pages: "turn", theme: t }),
          ),
        theme,
      );
      await openStory(page);
      await expect(page.locator("html")).toHaveAttribute("data-book-bare", "");
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        for (const marked of [false, true]) {
          const ribbon = page.locator(".book-margin-ribbon");
          if ((await ribbon.getAttribute("aria-pressed")) !== String(marked)) await ribbon.click();
          await page.waitForTimeout(500);
          expect(await floatContrast(page), `${scheme}, marked ${marked}`).toBeGreaterThanOrEqual(
            3,
          );
        }
      }
    });
  });
}

/** The floating ribbon's drawn color (its line, or its fill) against what lies behind it. */
function floatContrast(page: Page): Promise<number> {
  return page.evaluate(() => {
    const button = document.querySelector<HTMLElement>(".book-margin-ribbon")!;
    const canvas = document.createElement("canvas").getContext("2d")!;
    const rgba = (css: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = css;
      canvas.fillRect(0, 0, 1, 1);
      return [...canvas.getImageData(0, 0, 1, 1).data];
    };
    const box = button.getBoundingClientRect();
    const behind = document
      .elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      .filter((el) => !el.closest(".book-margin"))
      .map((el) => rgba(getComputedStyle(el).backgroundColor))
      .find((c) => c[3] === 255)!;
    const marked = button.getAttribute("aria-pressed") === "true";
    const part = button.querySelector(marked ? ".ribbon-fill" : ".ribbon-line")!;
    const style = getComputedStyle(part);
    let alpha = 1;
    for (let el: Element | null = part; el; el = el.parentElement)
      alpha *= Number(getComputedStyle(el).opacity);
    const ink = rgba(marked ? style.fill : style.stroke);
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => {
        const x = v / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const seen = behind.slice(0, 3).map((v, k) => v + (ink[k]! - v) * alpha);
    const [hi, lo] = [lum(seen), lum(behind)].sort((a, b) => b - a);
    return (hi! + 0.05) / (lo! + 0.05);
  });
}
