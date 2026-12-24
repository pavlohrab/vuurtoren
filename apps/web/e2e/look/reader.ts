import { type Page, expect } from "@playwright/test";
import { CARD, barsUp, openContents } from "../reader.js";
import type { Screen } from "./shared.js";

const BOOK = { pages: "turn", turn: "none" };
const SCROLL = { pages: "scroll" };

/** The demo's short text, laid out. On a phone its bars are down. */
async function open(page: Page): Promise<void> {
  await page.goto("/read/t-utrecht");
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await expect(page.locator(".reader-page .book-left")).toBeVisible();
}

async function withBars(page: Page): Promise<void> {
  await open(page);
  await barsUp(page);
}

const word = (page: Page, i: number) =>
  page.locator(`.reader-turn .k-tok[data-i="${i}"]:visible`).first();

async function card(page: Page): Promise<void> {
  await word(page, 6).click();
  await expect(page.locator(CARD)).toHaveCount(1);
  await expect(page.locator(CARD).locator(".k-wc-sentence")).toBeVisible();
}

const more = (page: Page) => page.getByRole("button", { name: "More reading options" }).click();

/** A word held until its bar is there. */
async function hold(page: Page): Promise<void> {
  const finger = { pointerId: 7, isPrimary: true, pointerType: "touch" };
  const box = (await word(page, 3).boundingBox())!;
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  await word(page, 3).dispatchEvent("pointerdown", { ...finger, ...at });
  await page.waitForTimeout(700);
  await word(page, 3).dispatchEvent("pointerup", { ...finger, ...at });
  await expect(page.getByRole("dialog", { name: "Selection" })).toBeVisible();
}

const mode = (id: string, name: string): Screen => ({
  id: `reader-${id}`,
  grow: false,
  prefs: BOOK,
  open: async (page, phone) => {
    await withBars(page);
    if (phone) {
      await page.getByRole("button", { name: /^Reading mode/ }).click();
      await page.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
    } else await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
    await expect(page.locator(".rbar")).toContainText(name);
    // The page is cut again for the mode's lines.
    await page.waitForTimeout(500);
    await barsUp(page);
  },
});

/** Each state of the reader. A page of a book is as high as the window, so nothing grows. */
export const SCREENS: Screen[] = [
  { id: "reader-book-bars-up", grow: false, prefs: BOOK, open: withBars },
  { id: "reader-book-bars-down", grow: false, prefs: BOOK, phoneOnly: true, open },
  { id: "reader-scroll-bars-up", grow: false, prefs: SCROLL, open: withBars },
  mode("cloze", "Cloze"),
  mode("gloss", "Gloss"),
  mode("side", "Side"),
  ...(["paper", "sepia", "night"] as const).map((theme) => ({
    id: `reader-theme-${theme}`,
    grow: false,
    prefs: { ...BOOK, theme },
    open: withBars,
  })),
  {
    id: "reader-contents",
    grow: false,
    prefs: BOOK,
    open: async (page) => {
      await open(page);
      await openContents(page);
    },
  },
  {
    id: "reader-card",
    grow: false,
    prefs: BOOK,
    open: async (page) => {
      await open(page);
      await card(page);
    },
  },
  {
    id: "reader-select",
    grow: false,
    prefs: BOOK,
    open: async (page) => {
      await open(page);
      await hold(page);
    },
  },
  {
    id: "reader-aa",
    grow: false,
    prefs: BOOK,
    open: async (page) => {
      await withBars(page);
      await page.getByRole("button", { name: "Reading settings" }).click();
      await expect(page.locator(".aa-body")).toBeVisible();
    },
  },
  {
    id: "reader-more",
    grow: false,
    prefs: BOOK,
    open: async (page) => {
      await withBars(page);
      await more(page);
      await expect(page.getByRole("menu")).toBeVisible();
    },
  },
  {
    id: "reader-grammar",
    grow: false,
    prefs: BOOK,
    open: async (page) => {
      await withBars(page);
      await more(page);
      await page.getByRole("menuitem", { name: /^Show grammar/ }).click();
      await page.getByRole("option").first().click();
      await expect(page.getByRole("group", { name: "Show grammar" })).toBeVisible();
    },
  },
  {
    id: "reader-end",
    prefs: SCROLL,
    open: async (page) => {
      await open(page);
      await page.getByRole("button", { name: "Finish" }).click();
      await expect(page.locator(".text-done")).toBeVisible();
    },
  },
];
