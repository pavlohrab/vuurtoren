import { expect } from "@playwright/test";
import { type Screen, h1 } from "./shared.js";

export const SCREENS: Screen[] = [
  {
    id: "more-sheet",
    phoneOnly: true,
    open: (page) => h1(page, /^(Today|Read)$/),
    over: async (page) => {
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("button", { name: "More", exact: true })
        .click();
      await expect(page.getByRole("menu", { name: "More" })).toBeVisible();
    },
  },
];
