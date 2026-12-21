/**
 * The book's paper wears the reading theme: on a computer's two-page spread the text reads on
 * its paper in every theme (Night is dark paper with light text, never light paper).
 */
import { type Page, expect, test } from "@playwright/test";

type Theme = "app" | "paper" | "sepia" | "night";

async function open(page: Page, theme: Theme, scheme: "light" | "dark"): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.addInitScript(
    (t) =>
      localStorage.setItem(
        "vuurtoren-reader-prefs",
        JSON.stringify({ pages: "turn", spread: true, theme: t }),
      ),
    theme,
  );
  await page.goto("/?demo");
  await page.goto("/library");
  await page.locator("summary", { hasText: "Other levels" }).first().click();
  await page
    .getByRole("button", { name: /Eline Vere/ })
    .first()
    .click();
  await expect(page.locator(".book[data-spread] .k-tok").first()).toBeVisible();
}

/** The contrast of the text on the spread's paper (WCAG). */
function contrast(page: Page): Promise<number> {
  return page.evaluate(() => {
    const rgb = (c: string) => {
      const probe = document.createElement("canvas").getContext("2d")!;
      probe.fillStyle = c;
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const paper = getComputedStyle(document.querySelector(".book-paper")!).backgroundColor;
    const ink = getComputedStyle(document.querySelector(".book .k-reader")!).color;
    const [a, b] = [lum(rgb(paper)), lum(rgb(ink))].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05);
  });
}

test.describe("computer 1440px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  const cases: [Theme, "light" | "dark"][] = [
    ["app", "light"],
    ["app", "dark"],
    ["paper", "light"],
    ["sepia", "light"],
    ["night", "light"],
    ["night", "dark"],
  ];
  for (const [theme, scheme] of cases)
    test(`Book spread, ${theme} theme, ${scheme} app: the text reads on the paper`, async ({
      page,
    }) => {
      await open(page, theme, scheme);
      expect(await contrast(page)).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({ path: test.info().outputPath(`spread-${theme}-${scheme}.png`) });
    });
});
