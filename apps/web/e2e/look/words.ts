import { expect, type Page } from "@playwright/test";
import { type Screen, h1 } from "./shared.js";

/**
 * The pages with a person's words, each in the states a person sees. Words itself, its list and
 * Sort's first card are in rest.ts.
 */
const OWN = "?demo&day=normal";

const list = async (page: Page, search = "") => {
  await page.goto(`/words${OWN}${search}`);
  await expect(page.locator(".wl-row").first()).toBeVisible();
};
const sort = async (page: Page, search = OWN) => {
  await page.goto(`/words/sort${search}`);
  await expect(page.locator(".word-stack-meaning")).not.toBeEmpty();
};
const textWords = async (page: Page, search = OWN) => {
  await page.goto(`/read/t-utrecht/words${search}`);
  await h1(page, "Words from this text");
  await expect(page.locator(".tw-row").first()).toBeVisible();
};
/** The card of a word on a tab: the column of a computer, or the sheet of a phone at its full height. */
const card = async (page: Page, phone: boolean, tab: string) => {
  await list(page, "&word=vertrekken&q=vertrekken");
  const at = phone ? page.getByRole("dialog") : page.locator(".wp-card");
  await expect(at.getByText("to depart").first()).toBeVisible();
  if (phone) await at.getByRole("button", { name: "Word details" }).click();
  await at.getByRole("tab", { name: tab }).click();
  await expect(at.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
};

export const SCREENS: Screen[] = [
  { id: "words-own", open: (page) => list(page) },
  {
    id: "words-search",
    open: async (page) => {
      await list(page, "&q=depart");
      await expect(page.locator(".wl-row")).toHaveCount(1);
    },
  },
  {
    id: "words-none",
    open: async (page) => {
      await page.goto(`/words${OWN}&q=xyzzy`);
      await expect(page.getByText("No word matches “xyzzy”.")).toBeVisible();
    },
  },
  {
    id: "words-choosing",
    grow: false,
    open: async (page, phone) => {
      await list(page, "&state=decide");
      if (phone) await page.getByRole("button", { name: "Select words" }).click();
      for (const at of [0, 1]) await page.locator(".wl-row").nth(at).getByRole("checkbox").click();
      await expect(page.locator(".k-selectbar")).toContainText("2 words to add");
    },
  },
  { id: "words-card-word", grow: false, open: (page, phone) => card(page, phone, "Word") },
  { id: "words-card-sentence", grow: false, open: (page, phone) => card(page, phone, "Sentence") },
  { id: "words-card-yours", grow: false, open: (page, phone) => card(page, phone, "Your card") },
  { id: "sort-own", open: (page) => sort(page) },
  {
    id: "sort-undo",
    open: async (page) => {
      await sort(page);
      await page.getByRole("button", { name: /^I know it/ }).click();
      await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
      await expect(page.locator(".word-stack-meaning")).not.toBeEmpty();
    },
  },
  { id: "text-words-own", open: (page) => textWords(page) },
  {
    id: "text-words-applied",
    open: async (page) => {
      await textWords(page);
      await page.getByRole("button", { name: /^Apply/ }).click();
      await expect(page.getByText("1 added to Reading", { exact: false })).toBeVisible();
    },
  },
];
