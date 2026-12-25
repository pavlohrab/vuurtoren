/**
 * The sheet a page stands on (PageSheet), measured on Exam in the real shell: it goes from the
 * sidebar to the right edge at every width, its content and the body have one left and one right
 * edge, and nothing scrolls to the side, also with the word panel open. A phone has no sheet.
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
  test(`no sheet on a phone of ${width} px`, async ({ page }) => {
    await openExam(page, width, 800);
    await expect(page.locator(".k-psheet")).toHaveCount(0);
    await expect(page.locator(".page.exam > .k-pagehead")).toBeVisible();
  });
