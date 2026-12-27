import { expect } from "@playwright/test";
import { type Screen, h1 } from "./shared.js";

/** The coast under Today's lesson. */
export const SCREENS: Screen[] = [
  {
    id: "today-coast",
    open: async (page) => {
      await page.goto("/?demo&day=normal");
      await h1(page, /^(Today|Read)$/);
      // A computer has the goals beside the map of the coast.
      const coast = page
        .getByRole("link", { name: /Open Progress$/ })
        .filter({ hasText: "Grammar" })
        .or(page.locator(".td-goals"))
        .first();
      await expect(coast).toContainText("Grammar");
      await coast.scrollIntoViewIfNeeded();
    },
  },
];
