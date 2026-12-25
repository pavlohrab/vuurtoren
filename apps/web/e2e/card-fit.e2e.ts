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
      // The word's details can arrive after the first render and replace the text, so the long
      // text goes in until it stays.
      await expect(async () => {
        await card.evaluate((el, long) => {
          el.querySelector(".word-stack-meaning")!.textContent = long;
          const p =
            el.querySelector(".word-stack-sentence") ?? el.appendChild(document.createElement("p"));
          p.className = "word-stack-sentence";
          p.textContent = long.repeat(3);
        }, LONG);
        await page.waitForTimeout(300);
        expect(await card.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(50);
      }).toPass({ timeout: 10_000 });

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

  test("no card text runs under the answer bar, and no help line", async ({ page }) => {
    await page.goto("/?demo");
    await expect(page.getByText("Demo data")).toBeVisible();
    await page.goto("/review?day=normal");
    await expect(page.locator(".review-card")).toBeVisible();
    await expect(page.getByText(/^Swipe:/)).toHaveCount(0);
    await page.getByRole("button", { name: /Show answer/ }).click();
    const group = page.getByRole("group", { name: "How well did you know it?" });
    await expect(group).toBeVisible();
    await expect(page.getByText(/^Swipe:/)).toHaveCount(0);
    for (const label of ["Again", "Hard", "Good", "Easy"]) {
      await expect(
        group.getByRole("button", { name: new RegExp(`^${label}\\s*\\d+ [a-z]+$`) }),
      ).toBeVisible();
    }
    // The bar stands under the part that scrolls, not over it.
    const content = await box(page, ".k-lesson-scroll");
    const bar = await box(page, ".k-lesson-pinned");
    expect(bar.top).toBeGreaterThanOrEqual(content.bottom);
    expect(bar.bottom).toBeLessThanOrEqual(780);
  });
});

const COMPUTERS = [
  { width: 1024, height: 700 },
  { width: 1280, height: 800 },
] as const;

/** Practice with a long sentence on the card, front or back. */
async function longReview(page: Page, side: "front" | "back"): Promise<void> {
  await page.goto("/?demo");
  await expect(page.getByText("Demo data")).toBeVisible();
  await page.goto("/review?day=normal");
  await expect(page.locator(".review-sentence")).toBeVisible();
  if (side === "back") {
    await page.getByRole("button", { name: /Show answer/ }).click();
    await expect(page.getByRole("group", { name: "How well did you know it?" })).toBeVisible();
  }
  await page.locator(".review-sentence").evaluate((el, long) => {
    el.textContent = long.repeat(8);
  }, LONG);
  // Past the grade buttons' arming: they take a press 300 ms after Show answer.
  await page.waitForTimeout(320);
}

for (const size of COMPUTERS) {
  test.describe(`Practice with a long card at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    for (const side of ["front", "back"] as const) {
      test(`the ${side} scrolls in the frame and the buttons stay on screen`, async ({ page }) => {
        await longReview(page, side);
        const top = await box(page, ".k-lesson-head");
        const card = await box(page, ".review-card");
        const content = await box(page, ".k-lesson-scroll");
        const bar = await box(page, ".k-lesson-pinned");
        expect(card.top).toBeGreaterThanOrEqual(top.bottom);
        expect(bar.top).toBeGreaterThanOrEqual(content.bottom);
        expect(bar.bottom).toBeLessThanOrEqual(size.height);
        expect(
          await page.locator(".content").evaluate((el) => el.scrollHeight - el.clientHeight),
        ).toBeLessThanOrEqual(1);
        expect(
          await page
            .locator(".k-lesson-scroll")
            .evaluate((el) => el.scrollHeight - el.clientHeight),
        ).toBeGreaterThan(50);
        await shot(page, SHOTS, `review-${side}-long-${size.width}x${size.height}`);
      });
    }
  });
}

test.describe("Practice with a long card in landscape 844x390", () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test("the answer buttons can be reached", async ({ page }) => {
    await longReview(page, "back");
    const counts = page.getByRole("status").filter({ hasText: "to go" });
    // Nothing answered yet: the count of 0 is left out.
    await expect(counts).toHaveText(/^\d+ cards to go$/);
    const good = page
      .getByRole("group", { name: "How well did you know it?" })
      .getByRole("button", { name: /^Good/ });
    await good.scrollIntoViewIfNeeded();
    await expect(good).toBeInViewport();
    await good.tap();
    await expect(counts).toHaveText(/^1 answered/);
  });
});
