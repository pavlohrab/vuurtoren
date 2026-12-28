/** Practice's browser tests. */
import { expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { SIZES, withControls } from "./phoneSupport.js";

for (const size of SIZES) {
  test.describe(`phone ${size.width}px`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    test("keyboard hints wait for a hardware keyboard; touch hints show instead", async ({
      page,
    }) => {
      await page.goto("/?demo");
      await page.goto("/read/t-regen");
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await withControls(page, () =>
        page.getByRole("button", { name: "More reading options" }).click({ timeout: 2000 }),
      );
      await expect(page.getByRole("menuitem", { name: /Show grammar/ })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: /Focus mode/ })).toHaveCount(0);
      await expect(page.locator(".rmenu-kbd").first()).toBeHidden();
      await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeHidden();
      // A key from a hardware keyboard: the caps and the shortcuts come back.
      await page.keyboard.press("Shift");
      await expect(page.locator(".rmenu-kbd").first()).toBeVisible();
      await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeVisible();
    });
  });
}

test("the words you tapped leave Words once they are practiced", async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(15_000);
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  await page.getByLabel(/^Dutch text/).fill(SAMPLE_TEXT);
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page).toHaveURL(/\/read\//);
  const words = ["buurvrouw", "kaas", "markt", "brood"];
  for (const word of words) {
    await page.locator(".k-reader .k-tok", { hasText: new RegExp(`^${word}$`) }).click();
    await expect(page.getByRole("region", { name: "Grammar of this word" })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  const menu = (name: string) => page.getByRole("link", { name, exact: true }).first();
  await page.goto("/");
  await menu("Words").click();
  const slip = page.locator(".wt .k-slip-cell").filter({ hasText: /^Words you met while reading/ });
  const number = slip.locator(".k-slip-n");
  await expect(number).toHaveText(/^\d+$/);
  const all = Number(await number.textContent());
  expect(all).toBeGreaterThan(1);
  /** Every number the tile has as a link from now on. */
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as { seen?: string[] }).seen = seen;
    const look = () => {
      for (const box of document.querySelectorAll(".wt .k-slip-cell")) {
        const b = box.querySelector("a");
        if (!b || !box.textContent.startsWith("Words you met")) continue;
        const n = box.querySelector(".k-slip-n")?.textContent ?? "";
        if (seen.at(-1) !== n) seen.push(n);
      }
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true });
  });
  const seen = () => page.evaluate(() => (window as { seen?: string[] }).seen!.splice(0));
  await slip.getByRole("link").click();

  // They open as flashcards.
  const close = page.getByRole("button", { name: "Close Review" });
  const front = page.getByRole("button", { name: /^Show answer/ });
  const over = page.getByRole("heading", { level: 1, name: "Your review is done" });
  const answer = async () => {
    await expect(front).toBeVisible();
    // A card takes no press while it comes in, and its answer not at once.
    await page.waitForTimeout(500);
    await page.keyboard.press("Space");
    await page.waitForTimeout(500);
    await page.keyboard.press("3");
    await page.waitForTimeout(500);
  };
  await expect(close).toBeVisible();
  await seen();
  await answer();
  await close.click();
  // One word is practiced: the slip has the others, and never said the old number.
  await expect(number).toHaveText(String(all - 1));
  expect(await seen()).toEqual([String(all - 1)]);
  await menu("Practice").click();
  await expect(slip).toHaveCount(0);
  await menu("Words").click();
  await expect(number).toHaveText(String(all - 1));
  expect(await seen()).toEqual([String(all - 1)]);

  // To the end of the run: no tapped word is left.
  await slip.getByRole("link").click();
  await expect(close).toBeVisible();
  await seen();
  // A new word takes two Goods, and the word left halfway its second.
  for (let i = 0; i < 2 * all - 1; i++) await answer();
  await expect(over).toBeVisible();
  await page.getByRole("link", { name: /^Back to Words/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Words" })).toBeVisible();
  await expect(page.locator("[data-held]")).toHaveCount(0);
  await expect(slip).toHaveCount(0);
  expect(await seen()).toEqual([]);
  await page.reload();
  // Practice starts no flashcard (300), so a new learner has no Review tile here.
  await expect(page.getByRole("link", { name: /^Learn new words \d/ })).toBeVisible();
  await expect(page.locator("[data-held]")).toHaveCount(0);
  await expect(slip).toHaveCount(0);
});

for (const [width, height, voice, day] of [
  [412, 915, false, "normal"],
  [1280, 800, false, "normal"],
  [1440, 900, false, "normal"],
  [412, 915, true, "normal"],
  [1280, 800, true, "normal"],
  // One group of words, the ones you know, which a computer has on its sheet.
  [1440, 900, false, "onlynew"],
] as const)
  test(`the groups stay in their places as the numbers come (${width}${voice ? ", a Dutch voice comes late" : ""}${day === "normal" ? "" : ", one group of words"})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    if (voice)
      await page.addInitScript(() => {
        let voices: { lang: string; name: string }[] = [];
        speechSynthesis.getVoices = () => voices as SpeechSynthesisVoice[];
        setTimeout(() => {
          voices = [{ lang: "nl-NL", name: "Late" }];
          speechSynthesis.dispatchEvent(new Event("voiceschanged"));
        }, 800);
      });
    await page.addInitScript(() => {
      const places: string[] = [];
      (window as { places?: string[] }).places = places;
      const look = () => {
        const all = [...document.querySelectorAll<HTMLElement>(".pg-group")];
        const at = all
          .map((g) => {
            const { top, left } = g.getBoundingClientRect();
            return `${Math.round(top + scrollY)} ${Math.round(left)}`;
          })
          .join();
        if (all.length > 0 && places.at(-1) !== at) places.push(at);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    // The first visit of a device, and the next one.
    for (let visit = 0; visit < 2; visit++) {
      await page.goto(`/practice?demo&day=${day}`);
      if (day === "normal")
        await expect(page.getByRole("button", { name: /^Words you know/ })).toBeVisible();
      else {
        await expect(page.getByRole("heading", { name: /^Words you know/ })).toBeVisible();
        await expect(page.getByRole("link", { name: "All your words" })).toBeVisible();
      }
      await expect(
        page.getByRole("region", { name: "Grammar" }).locator("a.k-slip"),
      ).not.toHaveCount(0);
      // The browser's voices are waited for a second, and only then is their line known.
      await expect(page.getByText("This browser has no Dutch voice.")).toBeVisible({
        visible: !voice,
      });
      await page.waitForTimeout(1000);
      const places = await page.evaluate(() => (window as { places?: string[] }).places);
      // Every group within a pixel, for a height that is not whole.
      const all = places!.map((at) => at.split(/[ ,]/).map(Number));
      // A top and a left for each of the four groups, from the first frame.
      expect(all[0]).toHaveLength(8);
      for (const at of all) {
        expect(at).toHaveLength(all[0]!.length);
        for (const [i, n] of at.entries()) expect(Math.abs(n - all[0]![i]!)).toBeLessThanOrEqual(1);
      }
    }
  });

for (const width of [412, 360])
  test(`a first visit keeps what is under the word cards in its place at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 915 });
    // Where Grammar stands, frame by frame, from the placeholder to the cards.
    await page.addInitScript(() => {
      const tops = ((window as unknown as { tops: number[] }).tops = [] as number[]);
      const look = () => {
        const next = document.querySelectorAll(".pg-group")[1];
        if (next) tops.push(Math.round(next.getBoundingClientRect().top));
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.goto("/practice?demo&day=normal");
    await expect(page.locator(".pg-group .k-slips").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const tops = await page.evaluate(() => (window as unknown as { tops: number[] }).tops);
    // The first and the last: at 360 px the cards are lower for the frames before the font.
    expect(Math.abs(tops[0]! - tops.at(-1)!)).toBeLessThanOrEqual(2);
  });
