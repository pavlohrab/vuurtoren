import { expect, type Page } from "@playwright/test";
import { type Screen, h1, nav, openLibrary, openTextMenu } from "./shared.js";

/** The first word "bel" of the demo's Utrecht story, open in the word card. */
async function openWordCard(page: Page): Promise<void> {
  await openLibrary(page);
  await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
  await expect(page.locator(".inspector-panel")).toContainText("bel");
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
    open: async (page, phone) => {
      await nav(page, phone, "Words");
      // A phone shows the Words home; a computer shows it beside the list of all words.
      await h1(page, phone ? "Words" : "All words");
    },
  },
  {
    id: "words-all",
    open: async (page) => {
      await page.goto("/words/all?layout=list");
      // A phone has no list layout: it opens the cards of Check your level.
      await h1(page, /^(All words|Check your level)$/);
    },
  },
  {
    id: "sort",
    open: async (page) => {
      await page.goto("/words/all?state=decide&layout=cards");
      await expect(
        page
          .locator("#content")
          .getByRole("button", { name: /^Keep learning/ })
          .first(),
      ).toBeVisible();
    },
  },
  {
    id: "progress",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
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
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await page.getByRole("link", { name: "All units of Nederlands voor beginners" }).click();
      await h1(page, "Nederlands voor beginners");
    },
  },
  {
    id: "course-unit",
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await page.getByRole("link", { name: "All units of Nederlands voor beginners" }).click();
      await page
        .getByRole("link", { name: /^Thema 1 Kennismaken/ })
        .first()
        .click();
      await h1(page, /Kennismaken/);
    },
  },
  {
    id: "course-edit",
    open: async (page, phone) => {
      await nav(page, phone, "Courses");
      await page.getByRole("link", { name: "All units of Nederlands voor beginners" }).click();
      await page.getByRole("button", { name: "Menu of Nederlands voor beginners" }).click();
      // On a phone the menu is a sheet of buttons.
      await page.getByRole(phone ? "button" : "menuitem", { name: "Edit outline" }).click();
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
      await expect(page.getByRole("heading", { name: "This page was not found." })).toBeVisible();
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
