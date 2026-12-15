/**
 * A long card fits the screen. In Words → Check your level the card takes the room between the
 * chips and the buttons and scrolls inside itself, so Keep learning and I know it never sit
 * under the tab bar or below the screen. In Practice the answer bar has the page's background.
 * `FIT_SHOTS=<dir>` also saves a screenshot of each case there.
 */
import { type Page, expect, test } from "@playwright/test";
import { shot } from "./reader.js";

const SHOTS = process.env["FIT_SHOTS"];
const LONG =
  "Toen we gisteravond na een lange dag eindelijk thuiskwamen, bleek dat de buren tijdens onze vakantie de oude fiets die we vorig jaar samen op de markt hadden gekocht zonder te vragen hadden geleend. ";

type Box = { top: number; bottom: number };
const box = (page: Page, selector: string): Promise<Box> =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });

const SIZES = [
  { width: 360, height: 780, phone: true },
  { width: 1280, height: 800, phone: false },
] as const;

for (const size of SIZES) {
  test.describe(`Check your level with a long card at ${size.width}x${size.height}`, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      hasTouch: size.phone,
      isMobile: size.phone,
    });

    test("the card scrolls inside itself and the buttons stay on screen", async ({ page }) => {
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page.goto("/words/all?layout=cards");
      const card = page.getByRole("group", { name: /Swipe right/ });
      await expect(card.locator(".word-stack-meaning")).not.toBeEmpty();
      await card.locator(".word-stack-meaning").evaluate((el, long) => {
        el.textContent = long;
      }, LONG);
      await card.evaluate((el, long) => {
        const p =
          el.querySelector(".word-stack-sentence") ?? el.appendChild(document.createElement("p"));
        p.className = "word-stack-sentence";
        p.textContent = long.repeat(3);
      }, LONG);
      await page.waitForTimeout(400);

      // The bottom of the room: the top of the tab bar on a phone, the screen's edge otherwise.
      const floor = size.phone
        ? (await box(page, ".sidebar")).top
        : await page.evaluate(() => window.innerHeight);
      const chips = await box(page, ".word-stack-chips");
      const deck = await box(page, ".word-stack-card:not(.word-stack-card--under)");
      const keep = await box(page, ".word-stack-actions .k-btn:first-child");
      const known = await box(page, ".word-stack-actions .k-btn:last-child");
      const count = await box(page, ".word-stack-count");
      expect(deck.top).toBeGreaterThanOrEqual(chips.bottom);
      expect(keep.top).toBeGreaterThanOrEqual(deck.bottom);
      expect(known.bottom).toBeLessThanOrEqual(floor);
      expect(keep.bottom).toBeLessThanOrEqual(floor);
      expect(count.bottom).toBeLessThanOrEqual(floor);
      // The screen itself does not scroll; the card does.
      expect(
        await page.locator(".content").evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(1);
      const scroll = await card.evaluate((el) => el.scrollHeight - el.clientHeight);
      expect(scroll).toBeGreaterThan(50);
      await shot(page, SHOTS, `words-long-${size.width}x${size.height}`);
    });
  });
}

test.describe("Practice with a long card on a phone 360x780", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

  test("the answer bar has the page's background, and no help line", async ({ page }) => {
    await page.goto("/?demo");
    await expect(page.getByText("Demo data")).toBeVisible();
    await page.goto("/review");
    await expect(page.locator(".review-card")).toBeVisible();
    await expect(page.getByText(/^Swipe:/)).toHaveCount(0);
    await page.getByRole("button", { name: /Show answer/ }).click();
    const group = page.getByRole("group", { name: "How well did you know it?" });
    await expect(group).toBeVisible();
    await expect(page.getByText(/^Swipe:/)).toHaveCount(0);
    for (const label of ["Again", "Hard", "Good", "Easy"]) {
      await expect(
        group.getByRole("button", { name: new RegExp(`^${label}\\s*\\S+$`) }),
      ).toBeVisible();
    }
    const bg = (sel: string) =>
      page.locator(sel).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await bg(".review-actions")).toBe(await bg("html"));
    const bar = await box(page, ".review-actions");
    expect(bar.bottom).toBeLessThanOrEqual(780);
  });
});
