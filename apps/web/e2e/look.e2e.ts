/**
 * The look gate (spec section 3 of PR 0): every screen of the demo as a still, at 412 x 915 on a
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
  await page.locator(".lib-item-menu").first().click();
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
  { id: "settings-words", open: (page, phone) => openSettings(page, phone, "Your words") },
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
    // Over Read, which the today shots hold: the window as it shows.
    grow: false,
    phoneOnly: true,
    open: async (page) => {
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("button", { name: "More", exact: true })
        .click();
      await expect(page.getByRole("menu", { name: "More" })).toBeVisible();
    },
  },
  {
    id: "delete-dialog",
    // Over Read, which the today shots hold: the window as it shows.
    grow: false,
    open: async (page) => {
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
  // Headless Chromium has no voices; a user's browser has a Dutch one (Exam warns without).
  await page.addInitScript(() => {
    const nl = { lang: "nl-NL", name: "Dutch", default: false, localService: true };
    const synth = window.speechSynthesis;
    if (synth) synth.getVoices = () => [nl as SpeechSynthesisVoice];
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
async function settle(page: Page, setup: Setup): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  await page.mouse.move(0, setup.height - 1);
}

/** What `#content` hides below the window, once it has kept one height for half a second. */
const hiddenBelow = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((done) => {
        const el = document.querySelector<HTMLElement>("#content");
        if (!el) return done(0);
        let last = -1;
        let since = performance.now();
        const check = () => {
          const h = el.scrollHeight - el.clientHeight;
          if (h !== last) {
            last = h;
            since = performance.now();
          }
          if (performance.now() - since >= 500) done(h);
          else requestAnimationFrame(check);
        };
        check();
      }),
  );

/**
 * The page scrolls inside the shell's `#content`, so a full-page still would show only the
 * window. The window grows by what `#content` hides, up to MAX_HEIGHT, until nothing is hidden:
 * a taller window can load more (shelves and covers load as they come into view).
 */
async function growToContent(page: Page, setup: Setup): Promise<void> {
  let height = setup.height;
  for (let round = 0; round < 10; round++) {
    const hidden = await hiddenBelow(page);
    if (hidden <= 0 || height >= MAX_HEIGHT) break;
    height = Math.min(height + hidden, MAX_HEIGHT);
    await page.setViewportSize({ width: setup.width, height });
    await page.evaluate(() => document.fonts.ready);
  }
}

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
      });

      for (const screen of SCREENS) {
        if (screen.phoneOnly && !setup.phone) continue;
        test(`${screen.id}-${setup.width}-${setup.theme}`, async ({ page }) => {
          await start(page, screen.prefs);
          await screen.open(page, setup.phone);
          await settle(page, setup);
          if (screen.grow !== false) await growToContent(page, setup);
          await expect(page).toHaveScreenshot(`${screen.id}-${setup.width}-${setup.theme}.png`, {
            fullPage: true,
            maxDiffPixels: 0,
            animations: "disabled",
          });
        });
      }

      test(`menu-text-${setup.width}-${setup.theme}`, async ({ page }) => {
        await start(page, undefined);
        const menuContent = await openTextMenu(page);
        await settle(page, setup);
        // Soft: the page is compared too when the menu differs.
        await expect
          .soft(menuContent)
          .toHaveScreenshot(`menu-text-content-${setup.width}-${setup.theme}.png`, {
            maxDiffPixels: 0,
            animations: "disabled",
          });
        await expect
          .soft(page)
          .toHaveScreenshot(`menu-text-page-${setup.width}-${setup.theme}.png`, {
            fullPage: true,
            maxDiffPixels: 0,
            animations: "disabled",
            mask: [menuContent],
          });
      });
    });
  }
});
