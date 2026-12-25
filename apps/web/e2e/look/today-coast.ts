import { expect } from "@playwright/test";
import { type Screen, h1 } from "./shared.js";

/** The coast under Today's lesson. */
export const SCREENS: Screen[] = [
  {
    id: "today-coast",
    open: async (page) => {
      await page.goto("/?demo&day=normal");
      await h1(page, /^(Today|Read)$/);
      const coast = page.getByRole("link", { name: /Open Progress$/ }).last();
      await expect(coast).toContainText("Grammar");
      await coast.scrollIntoViewIfNeeded();
    },
  },
];
