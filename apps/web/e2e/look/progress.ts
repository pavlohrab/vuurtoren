import { type Page, expect } from "@playwright/test";
import { type Screen, h1 } from "./shared.js";

/** Progress and Your route, one picture of each state. Progress with words in Anki is in rest.ts. */
const progress = async (page: Page, day: string) => {
  await page.goto(`/progress?demo&day=${day}`);
  await h1(page, "Progress");
  await expect(page.getByRole("heading", { level: 2, name: /^Grammar at/ })).toBeVisible();
};
const route = async (page: Page, state = "") => {
  await page.goto(`/route?demo&day=normal${state && `&route=${state}`}`);
  await h1(page, "Your route");
  await expect(page.getByRole("list", { name: "Your route" })).toBeVisible();
};

export const SCREENS: Screen[] = [
  { id: "progress-own", open: (page) => progress(page, "normal") },
  { id: "progress-first", open: (page) => progress(page, "first") },
  { id: "route", open: (page) => route(page) },
  ...["done", "end", "b1", "anki"].map((state): Screen => ({
    id: `route-${state}`,
    open: (page) => route(page, state),
  })),
  {
    id: "route-sheet",
    grow: false,
    open: async (page) => {
      await route(page, "sheet");
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
];
