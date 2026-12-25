import { expect } from "@playwright/test";
import { type Screen } from "./shared.js";

export const SCREENS: Screen[] = [
  {
    id: "review",
    open: async (page) => {
      await page.goto("/review?demo&day=normal");
      await expect(page.locator(".review-card")).toBeVisible();
    },
  },
  {
    id: "review-answer",
    open: async (page) => {
      await page.goto("/review?demo&day=normal");
      await page.getByRole("button", { name: /^Show answer/ }).click();
      await expect(page.getByRole("button", { name: /^Show answer/ })).toHaveCount(0);
    },
  },
];
