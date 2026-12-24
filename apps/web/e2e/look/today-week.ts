import { expect } from "@playwright/test";
import { type Screen, h1 } from "./shared.js";

/** The week beside Today's title, as the keyboard finds it (the days themselves are in today.ts). */
export const SCREENS: Screen[] = [
  {
    id: "today-week",
    open: async (page) => {
      await page.goto("/?demo&day=normal");
      await h1(page, /^(Today|Read)$/);
      const week = page.getByRole("link", { name: "Days in a row: 12. Open Progress" });
      await expect(week).toBeVisible();
      await page.keyboard.press("Shift");
      await week.focus();
    },
  },
];
