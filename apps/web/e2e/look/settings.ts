/** Settings of 0.5.0: the list with This app, and each of its pages with what is folded away open. */
import { expect, type Page } from "@playwright/test";
import { type Screen, h1, nav } from "./shared.js";

const PAGES = {
  words: "Cards and new words",
  reading: "Reading",
  devices: "Your devices",
  ai: "AI settings",
  data: "Data",
};

async function openSettings(page: Page, phone: boolean, name?: string): Promise<void> {
  await nav(page, phone, "Settings");
  // A computer opens the list with its first page beside it.
  await h1(page, phone ? "Settings" : PAGES.words);
  if (!name) return;
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("link", { name })
    .click();
  await h1(page, name);
  const advanced = page
    .locator(".settings-fold > summary", {
      hasText: name === PAGES.words ? /^How your cards are scheduled/ : /^Advanced/,
    })
    .first();
  // Reading has nothing folded away.
  if (name === PAGES.reading) return;
  await advanced.click();
  await expect(advanced.locator("xpath=..")).toHaveAttribute("open", "");
}

// Not "settings-…": rest.ts has the pictures of 0.4.x under those names.
export const SCREENS: Screen[] = [
  { id: "set-list", open: (page, phone) => openSettings(page, phone) },
  ...Object.entries(PAGES).map(([id, name]) => ({
    id: `set-${id}`,
    open: (page: Page, phone: boolean) => openSettings(page, phone, name),
  })),
];
