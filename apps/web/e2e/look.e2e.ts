/**
 * The look gate (spec section 3 of PR 0): the screens of the demo and a text's menu as stills, at
 * 412 x 915 on a touch phone and at 1440 x 900, light and dark, and at 1024 x 768 in light. Runs
 * only with `LOOK=1`; scripts/look-gate.mjs runs it on the base commit and on the branch with the
 * same `LOOK_DIR` and compares at 0 pixels.
 *
 * The same file runs on both builds, so its locators hold on both: classes, or a name pattern that
 * matches the old and the new accessible name.
 */
import { readdirSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import {
  type Screen,
  type Setup,
  SETUPS,
  fontsLoaded,
  h1,
  hiddenBelow,
  openTextMenu,
} from "./look/shared.js";

/** The README screenshots' "today", so dates and due counts stay put. */
const TODAY = new Date("2026-11-18T13:30:00");
/** The tallest still we take: a long page grows the window up to this height. */
const MAX_HEIGHT = 12_000;

/** Every screen of the folder look/: a task adds a file there and changes nothing here. */
const SCREENS: Screen[] = [];
for (const file of readdirSync(new URL("./look/", import.meta.url)).sort()) {
  if (!file.endsWith(".ts") || file === "shared.ts") continue;
  const area = (await import(`./look/${file.replace(/ts$/, "js")}`)) as { SCREENS: Screen[] };
  SCREENS.push(...area.SCREENS);
}

/** A fixed mulberry32 for `Math.random`, so a shuffle comes out the same on every run. */
function seedRandom(): void {
  let a = 0x2f6b_1d3c;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The demo, opened on Read with the fixed clock, seeded randomness and reduced motion. */
async function start(page: Page, prefs: Record<string, unknown> | undefined): Promise<void> {
  await page.clock.install({ time: TODAY });
  // The clock stands still for Date (timers still run): the demo stamps the texts it adds with
  // Date.now(), and a millisecond between two of them changes the order of a shelf.
  await page.clock.setFixedTime(TODAY);
  await page.addInitScript(seedRandom);
  // Headless Chromium has no voices; a user's browser has a Dutch one (Exam warns without). This
  // voice and the demo's word clips end at once: a clip ended at a different moment on each run,
  // so the play button was lit in some stills and not in others.
  await page.addInitScript(() => {
    const nl = { lang: "nl-NL", name: "Dutch", default: false, localService: true };
    class Utterance {
      onend: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      voice: unknown = null;
      lang = "";
      rate = 1;
      constructor(readonly text: string) {}
    }
    const synth = {
      speaking: false,
      pending: false,
      paused: false,
      onvoiceschanged: null,
      getVoices: () => [nl],
      speak: (u: Utterance) => setTimeout(() => u.onend?.(new Event("end")), 0),
      cancel: () => {},
      pause: () => {},
      resume: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    // A word's clip (a quarter second of silence in the demo) ends at once too.
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      setTimeout(() => this.dispatchEvent(new Event("ended")), 0);
      return Promise.resolve();
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance });
    Object.defineProperty(window, "speechSynthesis", { value: synth });
  });
  if (prefs)
    await page.addInitScript(
      (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify(p)),
      prefs,
    );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?demo");
  await expect(page.getByText("Demo data")).toBeVisible();
}

async function settle(page: Page, setup: Setup): Promise<void> {
  await fontsLoaded(page);
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  await page.mouse.move(0, setup.height - 1);
}

/** The look of a still: every pixel counts, with no color tolerance. */
const EXACT = { maxDiffPixels: 0, threshold: 0, animations: "disabled" } as const;

/**
 * Room around the menu for its shadow: `--shadow-pop` reaches at most 40 px of blur plus 16 px of
 * offset, less 8 px of spread, below the box (48 px), and less to the sides.
 */
const SHADOW_REACH = 64;

/**
 * The text's menu alone: everything else hidden over the body's plain background, and the menu
 * itself at SHADOW_REACH from the top left corner. Its place comes from Radix's box and its own
 * margin, so both are set aside; the other shots leave the place free too.
 */
const MENU_ALONE = `
  body > :not([data-radix-popper-content-wrapper]) { visibility: hidden !important; }
  [data-radix-popper-content-wrapper]:has(.k-popover) { transform: none !important; }
  .k-popover:has([role=menu]), .k-popover[role=menu] {
    position: fixed !important;
    top: ${SHADOW_REACH}px !important;
    left: ${SHADOW_REACH}px !important;
    margin: 0 !important;
  }`;

/** The text's menu, hidden for the page shot: its place (Radix's) and its shadow are free. */
const HIDE_MENU =
  ".k-popover:has([role=menu]), .k-popover[role=menu] { visibility: hidden !important; }";

/**
 * The page and its columns scroll inside their own boxes, so a full-page still would show only
 * the window. The window grows by what the fullest scroller hides until none hides anything (a
 * taller window can load more: shelves and covers load as they come into view). A page that stays
 * cut at MAX_HEIGHT fails, naming the scroller.
 */
async function growToContent(page: Page, setup: Setup): Promise<void> {
  let height = setup.height;
  for (let round = 0; round < 12; round++) {
    const hidden = await hiddenBelow(page);
    // A pixel is rounding (a box at a fractional height), not content.
    if (hidden.px <= 1) return;
    if (height >= MAX_HEIGHT) break;
    height = Math.min(height + hidden.px, MAX_HEIGHT);
    await page.setViewportSize({ width: setup.width, height });
    await fontsLoaded(page);
  }
  const hidden = await hiddenBelow(page);
  if (hidden.px > 1)
    throw new Error(`${hidden.where} still hides ${hidden.px} px at a ${height} px window`);
}

// Raster that comes out the same on every run: partial raster repaints only the changed part of a
// tile over the old pixels, and the corners of rounded boxes then came out 1 off in a channel
// (Words at 1440) in some runs.
test.use({
  launchOptions: {
    args: ["--disable-partial-raster"],
  },
});

test.describe("look", () => {
  test.skip(!process.env["LOOK"], "set LOOK=1 to take the look gate's stills");

  for (const setup of SETUPS) {
    test.describe(`${setup.width} ${setup.theme}`, () => {
      test.use({
        viewport: { width: setup.width, height: setup.height },
        deviceScaleFactor: 1,
        hasTouch: setup.phone,
        isMobile: setup.phone,
        colorScheme: setup.theme,
        reducedMotion: "reduce",
        // TODAY is a local time: the same zone and language on every machine.
        timezoneId: "Europe/Amsterdam",
        locale: "en-US",
      });

      for (const screen of SCREENS) {
        if (screen.phoneOnly && !setup.phone) continue;
        test(`${screen.id}-${setup.width}-${setup.theme}`, async ({ page }) => {
          await start(page, screen.prefs);
          await screen.open(page, setup.phone);
          await settle(page, setup);
          if (screen.grow !== false) {
            // A phone also at its own height: what sits over the page (bars, sheets) shows there.
            if (setup.phone) {
              await hiddenBelow(page);
              if (screen.over) await screen.over(page);
              await settle(page, setup);
              await expect
                .soft(page)
                .toHaveScreenshot(`${screen.id}-window-${setup.width}-${setup.theme}.png`, EXACT);
              if (screen.over) {
                await page.keyboard.press("Escape");
                await expect(page.locator(".k-dialog, [role=menu]")).toHaveCount(0);
                // Escape gives the focus back to the button with a ring; the full shot has none.
                await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
              }
            }
            await growToContent(page, setup);
          }
          if (screen.over) await screen.over(page);
          await settle(page, setup);
          await expect(page).toHaveScreenshot(`${screen.id}-${setup.width}-${setup.theme}.png`, {
            ...EXACT,
            fullPage: true,
          });
        });
      }

      test(`menu-text-${setup.width}-${setup.theme}`, async ({ page }) => {
        await start(page, undefined);
        await h1(page, /^(Today|Read)$/);
        await settle(page, setup);
        // Grown first, so opening the menu scrolls nothing.
        await growToContent(page, setup);
        const menuContent = await openTextMenu(page);
        await settle(page, setup);
        // The menu's own pixels: its box at a fractional place leaves a row or column at each edge
        // part page, which changes when Radix places it elsewhere, so only whole pixels are shot.
        const box = (await menuContent.boundingBox())!;
        const x = Math.ceil(box.x);
        const y = Math.ceil(box.y);
        const clip = {
          x,
          y,
          width: Math.floor(box.x + box.width) - x,
          height: Math.floor(box.y + box.height) - y,
        };
        // Soft: the page is compared too when the menu differs.
        await expect
          .soft(page)
          .toHaveScreenshot(`menu-text-content-${setup.width}-${setup.theme}.png`, {
            ...EXACT,
            clip,
          });
        // A phone's menu is a sheet at the window's lower edge: its place is part of its look.
        if (setup.phone) {
          await expect
            .soft(page)
            .toHaveScreenshot(`menu-text-page-${setup.width}-${setup.theme}.png`, {
              ...EXACT,
              fullPage: true,
            });
          return;
        }
        // The menu alone with its shadow, over the page's plain background, at a fixed place: the
        // look of its edges and shadow does not depend on where Radix puts it.
        const alone = await page.addStyleTag({ content: MENU_ALONE });
        const pinned = (await menuContent.boundingBox())!;
        await expect
          .soft(page)
          .toHaveScreenshot(`menu-text-alone-${setup.width}-${setup.theme}.png`, {
            ...EXACT,
            clip: {
              x: 0,
              y: 0,
              width: Math.ceil(pinned.x + pinned.width) + SHADOW_REACH,
              height: Math.ceil(pinned.y + pinned.height) + SHADOW_REACH,
            },
          });
        await alone.evaluate((el) => (el as Element).remove());
        await page.addStyleTag({ content: HIDE_MENU });
        await expect
          .soft(page)
          .toHaveScreenshot(`menu-text-page-${setup.width}-${setup.theme}.png`, {
            ...EXACT,
            fullPage: true,
          });
      });
    });
  }
});
