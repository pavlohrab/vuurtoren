/** What the look spec and each area's screens share. */
import { type Locator, type Page, expect } from "@playwright/test";

export interface Setup {
  width: number;
  height: number;
  phone: boolean;
  theme: "light" | "dark";
}

export const SETUPS: Setup[] = [
  { width: 412, height: 915, phone: true, theme: "light" },
  { width: 412, height: 915, phone: true, theme: "dark" },
  { width: 1440, height: 900, phone: false, theme: "light" },
  { width: 1440, height: 900, phone: false, theme: "dark" },
  // The narrowest window with the sidebar, in light only: its dark colors are those of 1440.
  { width: 1024, height: 768, phone: false, theme: "light" },
];

export interface Screen {
  /** A stable id: the shots are named `<id>-<width>-<theme>.png`. */
  id: string;
  /** Open the screen from the start page in the demo, as a person would, and wait for its heading. */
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

/** More's sheet: a dialog of links (a menu of items on the builds before the five tabs). */
export const moreSheet = (page: Page) =>
  page.getByRole("dialog", { name: "More" }).or(page.getByRole("menu", { name: "More" }));

/**
 * Go to a place of the main navigation: the sidebar on a computer, the tab bar (or its More
 * sheet) on a phone. A link's name may carry a note after the label.
 */
export async function nav(page: Page, phone: boolean, label: string): Promise<void> {
  const main = page.getByRole("navigation", { name: "Main" });
  const name = new RegExp(`^${label}`);
  const direct = main.getByRole("link", { name });
  await expect(main).toBeVisible();
  if (phone && (await direct.count()) === 0) {
    await main.getByRole("button", { name: "More", exact: true }).click();
    const sheet = moreSheet(page);
    await sheet.getByRole("link", { name }).or(sheet.getByRole("menuitem", { name })).click();
  } else {
    await direct.click();
  }
}

export const h1 = (page: Page, name: string | RegExp) =>
  expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

/** Go to Library (Read on the build before): the tab bar's and the sidebar's first place. */
export async function openLibrary(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^(Library|Read)$/ })
    .click();
  await h1(page, /^(Library|Read)$/);
}

/** Fonts loaded, no view transition running, the pointer out of the way. */
/**
 * Every font the page uses, loaded. A font is asked for only when text that needs it is laid out
 * (a shelf that comes into view as the window grows), so `document.fonts.ready` alone can resolve
 * before the request starts: lay out, wait a frame, and repeat until three frames in a row have
 * no font loading.
 */
export const fontsLoaded = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    for (let calm = 0; calm < 3;) {
      void document.body.offsetHeight;
      await frame();
      await document.fonts.ready;
      calm = [...document.fonts].some((f) => f.status === "loading") ? 0 : calm + 1;
    }
  });

/**
 * The scroller that hides the most below its bottom edge (the page's `#content`, a list, a rail, a
 * panel), once the page has stopped changing (data still loading makes a page grow).
 */
export const hiddenBelow = async (page: Page) => {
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

/** A text's "…" menu in Your texts (its name is "More for …" on the base, "Menu of …" after). */
export async function openTextMenu(page: Page): Promise<Locator> {
  await openLibrary(page);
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
  // The menu's visible box: the popover around the menu, or the menu that is the popover. On a
  // phone it is a sheet.
  const content = page.locator(
    ".k-popover:has([role=menu]), .k-popover[role=menu], .k-sheet:has([role=menu])",
  );
  await expect(content).toBeVisible();
  return content;
}
