/**
 * The line under a word to learn is drawn in the word's own box. As a box of its own, placed on the
 * word, it once stood one text line too high on a phone (0.4.9, book pages with the English on).
 */
import { type Page, expect, test } from "@playwright/test";
import { settled, tab } from "./reader.js";

test.use({
  viewport: { width: 412, height: 900 },
  deviceScaleFactor: 3,
  hasTouch: true,
  isMobile: true,
});

/**
 * Makes the first words on the screen words to learn; the second and later are repeats. With the
 * English on, words with English under them are among them: their line stands at the same height.
 */
const mark = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    const words = [...document.querySelectorAll<HTMLElement>(".k-reader .k-tok[data-i]")].filter(
      (el) => {
        const r = el.getBoundingClientRect();
        const inside = r.left >= area.left - 1 && r.right <= area.right + 1;
        return (
          !el.closest(".k-head, .book-leaves") &&
          el.getClientRects().length === 1 &&
          inside &&
          r.width > 40 &&
          r.top > area.top + 60 &&
          r.bottom < area.bottom - 60
        );
      },
    );
    return words.slice(0, 4).map((el, k) => {
      el.dataset["label"] = "introduce";
      if (k > 0) el.dataset["repeat"] = "";
      return Number(el.dataset["i"]);
    });
  });

/** The rows (CSS px from the word's text box down) where the line's color fills the word's width. */
async function lineRows(page: Page, i: number): Promise<number[]> {
  const box = await page.evaluate((n) => {
    const el = document.querySelector<HTMLElement>(`.k-reader .k-tok[data-i="${n}"]`)!;
    const range = document.createRange();
    range.selectNodeContents(el.firstChild!);
    const r = range.getBoundingClientRect();
    return { x: r.left, y: r.bottom, width: r.width };
  }, i);
  const clip = { x: box.x + 4, y: Math.floor(box.y) - 4, width: box.width - 8, height: 12 };
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(
    async ([src, off]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${src}`;
      await img.decode();
      const c = document.createElement("canvas");
      [c.width, c.height] = [img.width, img.height];
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const rows: number[] = [];
      for (let y = 0; y < c.height; y++) {
        const px = g.getImageData(0, y, c.width, 1).data;
        let red = 0;
        for (let x = 0; x < c.width; x++) if (px[x * 4]! - px[x * 4 + 2]! > 50) red++;
        if (red > c.width * 0.9) rows.push(y / 3 - 4 + off);
      }
      return rows;
    },
    [png, Math.floor(box.y) - box.y] as const,
  );
}

for (const pages of ["turn", "scroll"] as const)
  for (const english of [false, true])
    test(`the to-learn line belongs to its word (${pages}, English ${english ? "on" : "off"})`, async ({
      page,
    }) => {
      await page.addInitScript(
        (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
        pages,
      );
      await page.goto("/?demo");
      await page.goto("/read/t-regen");
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await settled(page);
      if (english) {
        await tab(page, "Gloss");
        await expect(page.locator(".k-reader .k-tok[data-gloss]").first()).toBeVisible();
      }
      const words = await mark(page);
      expect(words.length).toBe(4);
      await page.waitForTimeout(700);
      if (english)
        await expect(page.locator(".k-reader .k-tok[data-repeat][data-gloss]")).not.toHaveCount(0);
      for (const [k, i] of words.entries()) {
        const parts = await page
          .locator(`.k-reader .k-tok[data-i="${i}"]`)
          .first()
          .evaluate((el) => ({
            box: getComputedStyle(el, "::after").content,
            line: getComputedStyle(el).backgroundImage,
          }));
        expect(parts.box, "no box of its own").toBe("none");
        expect(parts.line).toContain("linear-gradient");
        const rows = await lineRows(page, i);
        expect(rows.length / 3, `the line under word ${k}`).toBeCloseTo(k === 0 ? 2 : 1, 0);
        expect(rows[0]!).toBeGreaterThan(-2);
        expect(rows.at(-1)!).toBeLessThan(2);
      }
    });
