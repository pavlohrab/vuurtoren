/**
 * Settings as a person uses it, with their data in the browser: the list and its pages, what is
 * still there after a reload, the keyboard alone, and the link of an error. Every server is faked.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

const PAGES = ["Cards and new words", "Reading", "Your devices", "AI settings", "Data"];

const list = (page: Page) => page.getByRole("navigation", { name: "Settings sections" });
const title = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

/** A person whose words are in Vuurtoren, on Settings. */
async function start(page: Page): Promise<void> {
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("every page opens from the list and Back leads to the list", async ({ page }) => {
    await page.goto("/settings?demo");
    for (const name of PAGES) {
      await list(page).getByRole("link", { name }).tap();
      await expect(title(page, name)).toBeVisible();
      await expect(list(page)).toBeHidden();
      if (name === "Reading") await page.goBack();
      else await page.locator("#content").getByRole("link", { name: "Settings" }).tap();
      await expect(title(page, "Settings")).toBeVisible();
      await expect(list(page)).toBeVisible();
    }
  });
});

test("a setting changed on each page is there after a reload", async ({ page }) => {
  test.setTimeout(180_000);
  await start(page);
  const daysInARow = page.getByRole("switch", { name: "Days in a row" });
  const grammar = page.getByRole("switch", { name: "Grammar marks" });
  const server = page.getByLabel("Language server address");
  const provider = page.getByLabel("Provider");
  const dark = page.getByRole("radio", { name: "Dark" });

  await page.goto("/settings?section=words");
  const days = await daysInARow.isChecked();
  await daysInARow.click();
  await expect(daysInARow).toBeChecked({ checked: !days });
  // Straight on to the next page: leaving saves too.
  await list(page).getByRole("link", { name: "Reading" }).click();
  const marks = await grammar.isChecked();
  await grammar.click();
  await expect(grammar).toBeChecked({ checked: !marks });
  await list(page).getByRole("link", { name: "Your devices" }).click();
  await page.locator("summary", { hasText: "Advanced" }).click();
  await server.fill("https://nlp.example.test/nlp");
  await list(page).getByRole("link", { name: "AI settings" }).click();
  await provider.click();
  await page.getByRole("option", { name: "OpenAI", exact: true }).click();
  await list(page).getByRole("link", { name: "This app" }).click();
  await page.getByText("Dark", { exact: true }).click();
  await expect(dark).toBeChecked();

  await page.reload();
  await expect(dark).toBeChecked();
  await page.goto("/settings?section=ai");
  await expect(provider).toHaveText("OpenAI");
  await page.goto("/settings?section=words");
  await expect(daysInARow).toBeChecked({ checked: !days });
  await page.goto("/settings?section=reading");
  await expect(grammar).toBeChecked({ checked: !marks });
  await page.goto("/settings?section=devices&fold=advanced");
  await expect(server).toHaveValue("https://nlp.example.test/nlp");
});

test("a setting changed while the data is slow is there after a reload", async ({ page }) => {
  test.setTimeout(180_000);
  // Each call to the database waits: the page is gone before the setting is written.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      if ("slowData" in window) setTimeout(() => send.apply(this, args), 1000);
      else send.apply(this, args);
    };
  });
  await start(page);
  await page.goto("/settings?section=reading");
  const grammar = page.getByRole("switch", { name: "Grammar marks" });
  const blanks = page.getByRole("switch", { name: "Fill-in blanks while you read" });
  const marks = await grammar.isChecked();
  const filled = await blanks.isChecked();
  await page.evaluate(() => Object.assign(window, { slowData: true }));
  await grammar.click();
  await blanks.click();
  await expect(grammar).toBeChecked({ checked: !marks });
  await expect(page.getByText("Saved", { exact: true })).toHaveCount(0);

  await page.reload();
  await expect(grammar).toBeChecked({ checked: !marks });
  await expect(blanks).toBeChecked({ checked: !filled });
  // Written now, not only remembered.
  await page.reload();
  await expect(grammar).toBeChecked({ checked: !marks });
});

test("the keyboard alone: from the list to Your devices → Advanced and back", async ({ page }) => {
  await page.goto("/settings?demo");
  await expect(title(page, "Cards and new words")).toBeVisible();
  const tabTo = async (name: RegExp, back = false) => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press(back ? "Shift+Tab" : "Tab");
      if (name.test(await page.evaluate(() => document.activeElement?.textContent ?? ""))) return;
    }
    throw new Error(`Tab never reached ${name}`);
  };
  await tabTo(/^Your devices/);
  await page.keyboard.press("Enter");
  await expect(title(page, "Your devices")).toBeFocused();
  await tabTo(/^Advanced/);
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Language server address")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Language server address")).toBeFocused();
  await tabTo(/^Cards and new words/, true);
  await page.keyboard.press("Enter");
  await expect(title(page, "Cards and new words")).toBeFocused();
});

test("an error's link opens the page with the setting", async ({ page }) => {
  test.setTimeout(180_000);
  await start(page);
  await page.route("**/nlp/analyze**", (route) => route.fulfill({ status: 502, body: "" }));
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(SAMPLE_TEXT);
  await page.getByRole("button", { name: /^Add/ }).last().click();
  const error = page.getByRole("alert").filter({ hasText: "This text could not be added." });
  await error.getByRole("link", { name: "Your devices →" }).click({ timeout: 15_000 });
  await expect(title(page, "Your devices")).toBeVisible();
  await expect(page.getByLabel("Language server address")).toBeInViewport();
});
