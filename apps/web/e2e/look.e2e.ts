/**
 * The look gate (spec section 3 of PR 0): 35 screens of the demo and a text's menu as stills, at 412 x 915 on a
 * touch phone and at 1440 x 900, light and dark. Runs only with `LOOK=1`; scripts/look-gate.mjs
 * runs it on the base commit and on the branch with the same `LOOK_DIR` and compares at 0 pixels.
 *
 * The same file runs on both builds, so its locators hold on both: classes, or a name pattern that
 * matches the old and the new accessible name.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";

/** The README screenshots' "today", so dates and due counts stay put. */
const TODAY = new Date("2026-11-18T13:30:00");
/** The tallest still we take: a long page grows the window up to this height. */
const MAX_HEIGHT = 12_000;

interface Setup {
  width: number;
  height: number;
  phone: boolean;
  theme: "light" | "dark";
}

const SETUPS: Setup[] = [
  { width: 412, height: 915, phone: true, theme: "light" },
  { width: 412, height: 915, phone: true, theme: "dark" },
  { width: 1440, height: 900, phone: false, theme: "light" },
  { width: 1440, height: 900, phone: false, theme: "dark" },
];

interface Screen {
  /** A stable id: the shots are named `<id>-<width>-<theme>.png`. */
  id: string;
  /** Open the screen from Read in the demo, as a person would, and wait for its heading. */
  open: (page: Page, phone: boolean) => Promise<void>;
  /** The page's scroller is grown to its full height (false: the screen as it shows). */
  grow?: boolean;
  /**
   * Something that lies over the page (a sheet, a dialog), opened after the page has grown, so
   * nothing scrolls or resizes under it. On a phone it is also shot at the window's own height
   * first, then closed with Escape.
   */
  over?: (page: Page) => Promise<void>;
  /** Reader prefs written before the app starts. */
  prefs?: Record<string, unknown>;
  /** Only on a phone (the More sheet). */
  phoneOnly?: boolean;
}

/** The tab bar's places on a phone; the rest are in its More sheet. */
const TABS = ["Read", "Words", "Practice"];

/**
 * Go to a place of the main navigation: the sidebar on a computer, the tab bar (or its More
 * sheet) on a phone. A link's name may carry a due count after the label.
 */
async function nav(page: Page, phone: boolean, label: string): Promise<void> {
  const main = page.getByRole("navigation", { name: "Main" });
  if (phone && !TABS.includes(label)) {
    await main.getByRole("button", { name: "More", exact: true }).click();
    await page
      .getByRole("menu", { name: "More" })
      .getByRole("menuitem", { name: new RegExp(`^${label}`) })
      .click();
  } else {
    await main.getByRole("link", { name: new RegExp(`^${label}`) }).click();
  }
}

const h1 = (page: Page, name: string | RegExp) =>
  expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

/** A text's "…" menu in Your texts (its name is "More for …" on the base, "Menu of …" after). */
async function openTextMenu(page: Page): Promise<Locator> {
  await h1(page, "Read");
  // Once the page has stopped growing (shelves, covers and fonts load late), or the scroll below
  // moves.
  await fontsLoaded(page);
  await hiddenBelow(page);
  const button = page.locator(".lib-item-menu").first();
  // In the middle of the window, so the page has scrolled the same way on every run. Scrolling
  // brings shelves into view that load then and push the button down: center it again until it
  // stays where it is.
  let top = NaN;
  for (let round = 0; round < 10; round++) {
    await button.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await fontsLoaded(page);
    await hiddenBelow(page);
    const now = (await button.boundingBox())!.y;
    if (now === top) break;
    top = now;
  }
  await button.click();
  // The menu's visible box: the popover around the menu, or the menu that is the popover.
  const content = page.locator(".k-popover:has([role=menu]), .k-popover[role=menu]");
  await expect(content).toBeVisible();
  return content;
}

/** The first word "bel" of the demo's Utrecht story, open in the word card. */
async function openWordCard(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
  await expect(page.locator(".inspector-panel")).toContainText("bel");
}

async function openSettings(page: Page, phone: boolean, section: string | null): Promise<void> {
  await nav(page, phone, "Settings");
  await h1(page, "Settings");
  if (section) {
    await page
      .locator("#content")
      .getByRole("link", { name: new RegExp(`^${section}`) })
      .first()
      .click();
  }
}

const SCREENS: Screen[] = [
  { id: "today", open: (page) => h1(page, "Read") },
  {
    id: "words",
    open: async (page, phone) => {
      await nav(page, phone, "Words");
      // A phone shows the Words home; a computer shows it beside the list of all words.
      await h1(page, phone ? "Words" : "All words");
    },
  },
  {
    id: "words-all",
    open: async (page) => {
      await page.goto("/words/all?layout=list");
      // A phone has no list layout: it opens the cards of Check your level.
      await h1(page, /^(All words|Check your level)$/);
    },
  },
  {
    id: "sort",
    open: async (page) => {
      await page.goto("/words/all?state=decide&layout=cards");
      await expect(
        page
          .locator("#content")
          .getByRole("button", { name: /^Keep learning/ })
          .first(),
      ).toBeVisible();
    },
  },
  {
    id: "practice",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
      await h1(page, "Practice");
    },
  },
  {
    id: "lesson",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
      await page.getByRole("button", { name: /^Start/ }).click();
      await expect(page.getByRole("button", { name: /^(1 )?canal$/ })).toBeVisible();
    },
  },
  {
    id: "review",
    open: async (page) => {
      await page.goto("/review");
      await expect(page.locator(".review-card")).toBeVisible();
    },
  },
  {
    id: "review-answer",
    open: async (page) => {
      await page.goto("/review");
      await page.getByRole("button", { name: /^Show answer/ }).click();
      await expect(page.getByRole("button", { name: /^Show answer/ })).toHaveCount(0);
    },
  },
  {
    id: "progress",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
      await page.locator("#content").getByRole("link", { name: "Progress" }).click();
      await h1(page, "Progress");
    },
  },
  {
    id: "grammar",
    open: async (page, phone) => {
      await nav(page, phone, "Grammar");
      await h1(page, "Grammar");
    },
  },
  {
    id: "grammar-topic",
    open: async (page, phone) => {
      await nav(page, phone, "Grammar");
      await page.getByRole("link", { name: /^Spelling rules/ }).click();
      await h1(page, /^Spelling rules/);
    },
  },
  {
    id: "exam",
    open: async (page, phone) => {
      await nav(page, phone, "Exam");
      await expect(page.getByText("The five parts")).toBeVisible();
    },
  },
  {
    id: "exam-part",
    open: async (page, phone) => {
      await nav(page, phone, "Exam");
      await page.getByRole("link", { name: /^Lezen · Reading/ }).click();
      await h1(page, /Lezen/);
    },
  },
  {
    id: "courses",
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await h1(page, /^Courses/);
    },
  },
  {
    id: "course",
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await page.getByRole("link", { name: "Nederlands voor beginners" }).click();
      await h1(page, "Nederlands voor beginners");
    },
  },
  {
    id: "course-unit",
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await page.getByRole("link", { name: "Nederlands voor beginners" }).click();
      await page
        .getByRole("link", { name: /^Thema 1 Kennismaken/ })
        .first()
        .click();
      await h1(page, /Kennismaken/);
    },
  },
  {
    id: "course-edit",
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await page.getByRole("link", { name: "Nederlands voor beginners" }).click();
      await page.getByRole("link", { name: "Edit outline" }).click();
      await expect(page).toHaveURL(/\/edit$/);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    id: "course-import",
    open: async (page) => {
      await page.goto("/courses/import");
      await h1(page, "Add a course");
    },
  },
  {
    id: "grammar-practice",
    open: async (page) => {
      await page.goto("/grammar/de-het/practice");
      await h1(page, "Practice");
    },
  },
  {
    id: "text-words",
    open: async (page) => {
      await page.goto("/read/t-utrecht/words");
      await h1(page, "Words from this text");
    },
  },
  {
    id: "talk",
    open: async (page, phone) => {
      await nav(page, phone, "Talk");
      await expect(page.getByRole("list", { name: "Ways to start" })).toBeVisible();
    },
  },
  { id: "settings", open: (page, phone) => openSettings(page, phone, null) },
  { id: "settings-words", open: (page, phone) => openSettings(page, phone, "Cards and new words") },
  { id: "settings-reading", open: (page, phone) => openSettings(page, phone, "Reading") },
  { id: "settings-devices", open: (page, phone) => openSettings(page, phone, "Your devices") },
  { id: "settings-ai", open: (page, phone) => openSettings(page, phone, "AI") },
  { id: "settings-data", open: (page, phone) => openSettings(page, phone, "Data") },
  {
    id: "add-text",
    open: async (page) => {
      await page.goto("/import");
      await h1(page, "Add text");
    },
  },
  {
    id: "first-visit",
    open: async (page) => {
      await page.goto("/welcome");
      await h1(page, "Do you use Anki?");
    },
  },
  {
    id: "not-found",
    open: async (page) => {
      await page.goto("/no-such-page");
      await expect(page.getByRole("heading", { name: "This page was not found." })).toBeVisible();
    },
  },
  {
    id: "reader-book",
    grow: false,
    prefs: { pages: "turn" },
    open: async (page) => {
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
    },
  },
  {
    id: "reader-scroll",
    grow: false,
    prefs: { pages: "scroll" },
    open: async (page) => {
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
    },
  },
  { id: "wordcard", grow: false, open: (page) => openWordCard(page) },
  {
    id: "more-sheet",
    phoneOnly: true,
    open: (page) => h1(page, "Read"),
    over: async (page) => {
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("button", { name: "More", exact: true })
        .click();
      await expect(page.getByRole("menu", { name: "More" })).toBeVisible();
    },
  },
  {
    id: "delete-dialog",
    open: (page) => h1(page, "Read"),
    over: async (page) => {
      await openTextMenu(page);
      await page.getByRole("menuitem", { name: /^Delete/ }).click();
      const dialog = page.locator(".k-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute("role", /^(dialog|alertdialog)$/);
      await expect(dialog.getByText("Delete this text")).toBeVisible();
    },
  },
];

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

/** Fonts loaded, no view transition running, the pointer out of the way. */
/**
 * Every font the page uses, loaded. A font is asked for only when text that needs it is laid out
 * (a shelf that comes into view as the window grows), so `document.fonts.ready` alone can resolve
 * before the request starts: lay out, wait a frame, and repeat until three frames in a row have
 * no font loading.
 */
const fontsLoaded = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    for (let calm = 0; calm < 3;) {
      void document.body.offsetHeight;
      await frame();
      await document.fonts.ready;
      calm = [...document.fonts].some((f) => f.status === "loading") ? 0 : calm + 1;
    }
  });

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
 * The scroller that hides the most below its bottom edge (the page's `#content`, a list, a rail, a
 * panel), once the page has stopped changing (data still loading makes a page grow).
 */
const hiddenBelow = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  return page.evaluate(
    () =>
      new Promise<{ px: number; where: string }>((done) => {
        const measure = () => {
          let px = 0;
          let where = "";
          for (const el of document.querySelectorAll<HTMLElement>("*")) {
            if (el.clientHeight === 0 || !/auto|scroll/.test(getComputedStyle(el).overflowY))
              continue;
            const h = el.scrollHeight - el.clientHeight;
            if (h > px) {
              px = h;
              where = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${[...el.classList].join(".")}`;
            }
          }
          // What the page shows changes too when a part comes in that fits the window.
          const shape = `${px}|${document.body.innerText.length}|${document.querySelectorAll("*").length}`;
          return { px, where, shape };
        };
        // Read every 100 ms. Quiet means no change for two seconds with the main thread idle in
        // between (on a busy machine the shelves' word counts come in later than half a second).
        let last = "";
        let since = performance.now();
        let idle = 0;
        let quiet = false;
        const onIdle = () => {
          idle++;
          if (!quiet) requestIdleCallback(onIdle);
        };
        requestIdleCallback(onIdle);
        const check = () => {
          const m = measure();
          if (m.shape !== last) {
            last = m.shape;
            since = performance.now();
            idle = 0;
          }
          if (performance.now() - since >= 2000 && idle >= 5) {
            quiet = true;
            done({ px: m.px, where: m.where });
          } else setTimeout(check, 100);
        };
        check();
      }),
  );
};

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
        await h1(page, "Read");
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
