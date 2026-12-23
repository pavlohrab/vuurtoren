import { expect } from "@playwright/test";
import { type Screen, nav } from "./shared.js";

export const SCREENS: Screen[] = [
  {
    id: "lesson",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
      await page.getByRole("button", { name: /^Start/ }).click();
      await expect(page.getByRole("button", { name: /^(1 )?canal$/ })).toBeVisible();
    },
  },
];
