/**
 * The pages around the day: the first visit, a mock exam that was left, a text added from Paste,
 * the pages of More with Back and without a network, and the tour from Settings.
 */
import { expect, test } from "@playwright/test";
import { go, title } from "./dayWalk.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { answerQuestions, passIntro } from "./onboarding.js";

const MORE = ["Grammar", "Exam", "Courses", "Settings"];
const SECTIONS = ["Cards and new words", "Reading", "Your devices", "AI settings", "Data"];

for (const [width, height] of [
  [412, 915],
  [1440, 900],
] as const) {
  test.describe(`${width} px`, () => {
    const phone = width < 600;
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });

    test("a new person reaches Today, and adds a text from Paste", async ({ page }) => {
      await fakeNlp(page);
      await page.goto("/");
      await passIntro(page);
      await answerQuestions(page);
      await expect(title(page, "Today")).toBeVisible();
      await expect(page.getByRole("link", { name: "Start lesson" })).toBeVisible();
      await expect(page.locator(".tour-card")).toHaveCount(0);

      await go(page, "Library");
      await page.locator("#content a[href^='/import']:visible").first().click();
      await expect(title(page, "Add text")).toBeVisible();
      if (width < 700) await page.getByRole("tab", { name: "Paste" }).click();
      await page.getByLabel("Dutch text", { exact: true }).fill(SAMPLE_TEXT);
      await page.getByLabel("Title (optional)").fill("Op de markt");
      await page.getByRole("button", { name: "Add text" }).click();
      await expect(page).toHaveURL(/\/read\//);
      await expect(page.locator(".k-reader .k-tok", { hasText: /^buurvrouw$/ })).toBeVisible();
      await page.goto("/library");
      await expect(page.locator("#content").getByText("Op de markt").first()).toBeVisible();
    });

    test("a mock exam left and continued", async ({ page }) => {
      await page.goto("/?demo");
      await go(page, "Exam");
      await page
        .locator("#content")
        .getByRole("link", { name: /^Lezen/ })
        .click();
      await page.getByRole("link", { name: "Mock exam", exact: true }).first().click();
      await page.getByRole("radio").nth(1).press("Space");
      await page.getByRole("button", { name: "Next" }).click();
      await expect(page.getByText("Text 2 of 10")).toBeVisible();
      await page.goBack();
      const ask = page.getByRole("alertdialog", { name: "Leave the mock exam?" });
      await ask.getByRole("button", { name: "Leave" }).click();
      await expect(title(page, "Lezen")).toBeVisible();
      await go(page, "Library");
      await expect(title(page, "Library")).toBeVisible();
      await go(page, "Exam");
      await page
        .locator("#content")
        .getByRole("link", { name: /^Lezen/ })
        .click();
      await page.getByRole("link", { name: "Continue the mock exam" }).click();
      await expect(page.getByText("Text 2 of 10")).toBeVisible();
      await expect(page.getByRole("button", { name: "Hand in (1/25)" })).toBeVisible();
    });

    test("Back from every page of More", async ({ page }) => {
      await page.goto("/?demo");
      await expect(title(page, "Today")).toBeVisible();
      for (const name of MORE) {
        await go(page, name);
        // On a computer Settings opens its first page beside the list.
        await expect(
          title(page, name === "Settings" && !phone ? SECTIONS[0]! : name),
        ).toBeVisible();
        await page.goBack();
        await expect(title(page, "Today")).toBeVisible();
      }
      await go(page, "Grammar");
      await page.locator("#content a[href^='/grammar/']:not([href*='/practice'])").first().click();
      await expect(page).toHaveURL(/\/grammar\/[^/]+$/);
      await expect(title(page, "Grammar")).toHaveCount(0);
      await page.goBack();
      await expect(title(page, "Grammar")).toBeVisible();
      await page.goBack();
      await expect(title(page, "Today")).toBeVisible();
    });

    test("Show the tour in Settings: the tour comes, and no sheet of done goals", async ({
      page,
    }) => {
      const sheet = page.getByRole("dialog", { name: /^The three goals are done/ });
      // The demo has that sheet to show: Today opens it when no tour is on.
      await page.goto("/?demo&route=sheet");
      await expect(sheet).toBeVisible();

      await page.goto("/settings?section=reading&demo&route=sheet");
      await page.evaluate(() => {
        const w = window as { __sheets?: number };
        w.__sheets = 0;
        new MutationObserver(() => {
          for (const el of document.querySelectorAll("[role=dialog]"))
            if (/The three goals are done/.test(el.textContent ?? "")) w.__sheets! += 1;
        }).observe(document.body, { childList: true, subtree: true });
      });
      await page.getByRole("button", { name: "Show the tour" }).click();
      const card = page.locator(".tour-card");
      for (let n = 1; n <= 5; n++) {
        await expect(card).toContainText(`${n} of 5`);
        await expect(page.locator(".k-reader")).toBeVisible();
        await card.getByRole("button", { name: n < 5 ? "Next" : "Done" }).click();
      }
      await expect(card).toHaveCount(0);
      await expect(page.locator(".k-reader")).toBeVisible();
      expect(await page.evaluate(() => (window as { __sheets?: number }).__sheets)).toBe(0);
    });
  });
}

test.describe("offline", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("each page of More opens without a network", async ({ page, context }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const failed = page.getByText(/could not be loaded|went wrong/);
    const opens = async (path: string, name: string) => {
      await page.goto(path);
      await expect(title(page, name)).toBeVisible();
      await expect(page.locator("#content .k-skeleton")).toHaveCount(0);
      await expect(failed).toHaveCount(0);
    };
    await page.goto("/");
    await passIntro(page);
    await answerQuestions(page);
    await expect(title(page, "Today")).toBeVisible();
    await page.evaluate(async () => void (await navigator.serviceWorker.ready));
    await context.setOffline(true);
    for (const name of MORE) await opens(`/${name.toLowerCase()}`, name);
    for (const [i, id] of ["words", "reading", "devices", "ai", "data"].entries())
      await opens(`/settings?section=${id}`, SECTIONS[i]!);
    expect(errors).toEqual([]);
  });
});
