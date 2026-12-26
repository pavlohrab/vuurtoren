import { expect, type Page } from "@playwright/test";
import { CARD } from "../reader.js";
import { type Screen, h1, nav, openLibrary, openTextMenu } from "./shared.js";

/** The first word "bel" of the demo's Utrecht story, open in the word card. */
async function openWordCard(page: Page): Promise<void> {
  await openLibrary(page);
  await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
  // The column of a computer, or the sheet of a phone.
  await expect(page.locator(CARD)).toContainText("bel");
}

async function openSettings(page: Page, phone: boolean, section: string | null): Promise<void> {
  await nav(page, phone, "Settings");
  // A computer opens the list with its first page beside it.
  await h1(page, phone ? "Settings" : "Cards and new words");
  if (section) {
    await page
      .locator("#content")
      .getByRole("link", { name: new RegExp(`^${section}`) })
      .first()
      .click();
  }
}

export const SCREENS: Screen[] = [
  {
    id: "words",
    // All words are on the page: longer than the tallest still.
    grow: false,
    open: async (page, phone) => {
      await nav(page, phone, "Words");
      await h1(page, "Words");
    },
  },
  {
    id: "words-all",
    grow: false,
    open: async (page) => {
      // An address of 0.4.
      await page.goto("/words/all?layout=list");
      await h1(page, "Words");
    },
  },
  {
    id: "sort",
    open: async (page) => {
      await page.goto("/words/sort?pile=reading");
      await expect(
        page
          .locator("#content")
          .getByRole("button", { name: /^(Keep learning|Learn it)/ })
          .first(),
      ).toBeVisible();
    },
  },
  {
    id: "progress",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
      // Today has links to Progress too.
      await h1(page, "Practice");
      await page.locator("#content").getByRole("link", { name: "Progress" }).click();
      await h1(page, "Progress");
    },
  },
  {
    id: "grammar",
    open: async (page, phone) => {
      await nav(page, phone, "Grammar");
      await h1(page, "Grammar");
    },
  },
  {
    id: "grammar-topic",
    open: async (page, phone) => {
      await nav(page, phone, "Grammar");
      await page.getByRole("link", { name: /^Spelling rules/ }).click();
      await h1(page, /^Spelling rules/);
    },
  },
  {
    id: "exam",
    open: async (page, phone) => {
      await nav(page, phone, "Exam");
      await h1(page, "Exam");
    },
  },
  {
    id: "exam-part",
    open: async (page, phone) => {
      await nav(page, phone, "Exam");
      await page.getByRole("link", { name: /^Lezen/ }).click();
      await h1(page, /Lezen/);
    },
  },
  {
    id: "courses",
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await h1(page, /^Courses/);
    },
  },
  {
    id: "course",
    open: async (page) => {
      // A computer lists the units on Courses itself, with no link to this page.
      await page.goto("/courses/demo-course");
      await h1(page, "Nederlands voor beginners");
    },
  },
  {
    id: "course-unit",
    open: async (page) => {
      // A computer lists the units on Courses itself, with no link to this page.
      await page.goto("/courses/demo-course");
      await h1(page, "Nederlands voor beginners");
      await page
        .getByRole("link", { name: /^(Unit 1 )?Thema 1 Kennismaken/ })
        .first()
        .click();
      await h1(page, /Kennismaken/);
    },
  },
  {
    id: "course-edit",
    open: async (page) => {
      // A computer lists the units on Courses itself, with no link to this page.
      await page.goto("/courses/demo-course");
      await h1(page, "Nederlands voor beginners");
      await page.getByRole("button", { name: "Menu of Nederlands voor beginners" }).click();
      await page.getByRole("menuitem", { name: "Edit outline" }).click();
      await expect(page).toHaveURL(/\/edit$/);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    id: "course-import",
    open: async (page) => {
      await page.goto("/courses/import");
      await h1(page, "Add a course");
    },
  },
  {
    id: "grammar-practice",
    open: async (page) => {
      await page.goto("/grammar/de-het/practice");
      await h1(page, "Practice");
    },
  },
  {
    id: "text-words",
    open: async (page) => {
      await page.goto("/read/t-utrecht/words");
      await h1(page, "Words from this text");
    },
  },
  {
    id: "talk",
    open: async (page, phone) => {
      await nav(page, phone, "Talk");
      await expect(page.getByRole("list", { name: "Ways to start" })).toBeVisible();
    },
  },
  { id: "settings", open: (page, phone) => openSettings(page, phone, null) },
  { id: "settings-words", open: (page, phone) => openSettings(page, phone, "Cards and new words") },
  { id: "settings-reading", open: (page, phone) => openSettings(page, phone, "Reading") },
  { id: "settings-devices", open: (page, phone) => openSettings(page, phone, "Your devices") },
  { id: "settings-ai", open: (page, phone) => openSettings(page, phone, "AI") },
  { id: "settings-data", open: (page, phone) => openSettings(page, phone, "Data") },
  {
    id: "add-text",
    open: async (page) => {
      await page.goto("/import");
      await h1(page, "Add text");
    },
  },
  {
    id: "first-visit",
    open: async (page) => {
      await page.goto("/welcome");
      await h1(page, "Do you use Anki?");
    },
  },
  {
    id: "not-found",
    open: async (page) => {
      await page.goto("/no-such-page");
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    },
  },
  {
    id: "reader-book",
    grow: false,
    prefs: { pages: "turn" },
    open: async (page) => {
      await openLibrary(page);
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
    },
  },
  {
    id: "reader-scroll",
    grow: false,
    prefs: { pages: "scroll" },
    open: async (page) => {
      await openLibrary(page);
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
    },
  },
  { id: "wordcard", grow: false, open: (page) => openWordCard(page) },
  {
    id: "delete-dialog",
    open: (page) => h1(page, /^(Today|Read)$/),
    over: async (page) => {
      await openTextMenu(page);
      await page.getByRole("menuitem", { name: /^Delete/ }).click();
      const dialog = page.locator(".k-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute("role", /^(dialog|alertdialog)$/);
      await expect(dialog.getByText("Delete this text")).toBeVisible();
    },
  },
];
