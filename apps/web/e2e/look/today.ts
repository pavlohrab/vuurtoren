import type { Page } from "@playwright/test";
import { type Screen, h1, openLibrary } from "./shared.js";

/** Each kind of day of the demo (services/mockToday.ts), with words in Vuurtoren. */
const DAYS = ["normal", "half", "done", "first", "none", "back"];

export const SCREENS: Screen[] = [
  { id: "today", open: (page) => h1(page, /^(Today|Read)$/) },
  ...DAYS.map((day) => ({
    id: `today-${day}`,
    open: async (page: Page) => {
      await page.goto(`/?demo&day=${day}`);
      await h1(page, /^(Today|Read)$/);
    },
  })),
  { id: "library", open: (page) => openLibrary(page) },
];
