import type { Page } from "@playwright/test";
import { type Screen, h1 } from "./shared.js";

/** The first days back, after the note was read, and the day the lighthouse is lit again. */
const DAYS = ["back1", "back2", "back", "lit"];

const open = async (page: Page, day: string) => {
  await page.goto(`/?demo&day=${day}`);
  await h1(page, /^(Today|Read)$/);
};

export const SCREENS: Screen[] = [
  ...DAYS.map((day) => ({
    id: `today-lighthouse-${day}`,
    open: async (page: Page) => {
      await open(page, day);
      if (day !== "lit") await page.getByRole("button", { name: "OK" }).click();
    },
  })),
  {
    id: "today-lighthouse-note",
    open: async (page) => {
      await open(page, "back1");
      await page.getByRole("button", { name: "OK" }).waitFor();
    },
  },
];
