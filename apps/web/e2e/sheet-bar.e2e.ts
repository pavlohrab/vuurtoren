/** A phone's status bar and the browser's bar have the color of what lies under them. */
import { start } from "./dayWalk.js";
import { type Page, expect, test } from "@playwright/test";
import { fakeNlp } from "./fakeNlp.js";

test.use({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });

const [SHEET, PAGE] = ["#f7f2ea", "#ece5d9"];
const bar = (page: Page) => page.locator('meta[name="theme-color"]').first();

/** Every frame's sheet and strip, as "sheet strip", without repeats. */
async function watchFrames(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { frames_: seen });
    const look = () => {
      const content = document.querySelector("#content");
      const sheet = content?.querySelector(".k-psheet-phone");
      if (content && sheet) {
        const over = sheet.getBoundingClientRect().bottom > content.getBoundingClientRect().top + 1;
        const strip = document.querySelector(".main")!.hasAttribute("data-sheet");
        const now = `${over ? "sheet" : "page"} ${strip ? "sheet" : "page"}`;
        if (seen.at(-1) !== now) seen.push(now);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return () => page.evaluate(() => (window as unknown as { frames_: string[] }).frames_);
}

test("a lesson has the sheet's color, and so has its frame while it is made", async ({ page }) => {
  await page.goto("/?demo");
  await page.goto("/lesson?demo&day=kinds");
  await expect(page.locator(".practice-card .ex-ask")).toBeVisible();
  await expect(page.locator(".main[data-sheet]")).toHaveCount(0);
  await expect(bar(page)).toHaveAttribute("content", SHEET);
});

for (const path of ["/practice", "/library"])
  test(`the strip comes with the sheet in one frame: ${path}`, async ({ page }) => {
    const frames = await watchFrames(page);
    await page.goto(`${path}?demo`);
    await expect(page.locator(".k-psheet-phone").first()).toBeVisible();
    await expect(bar(page)).toHaveAttribute("content", SHEET);
    expect(await frames()).toEqual(["sheet sheet"]);
  });

test("a page that comes back scrolled does not have the sheet's color for a frame", async ({
  page,
}) => {
  const frames = await watchFrames(page);
  await page.goto("/?demo&day=normal");
  await expect(start(page)).toBeVisible();
  const content = page.locator("#content");
  await content.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(bar(page)).toHaveAttribute("content", PAGE);
  await page.locator(".nav-link", { hasText: "Library" }).tap();
  await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
  await expect(bar(page)).toHaveAttribute("content", SHEET);
  await page.evaluate(() => {
    (window as unknown as { frames_: string[] }).frames_.length = 0;
  });
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeAttached();
  await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await expect(bar(page)).toHaveAttribute("content", PAGE);
  expect((await frames()).filter((f) => new Set(f.split(" ")).size > 1)).toEqual([]);
});

test("a line of the app over the page has the sheet's paper, and no stripe is left", async ({
  page,
}) => {
  await page.goto("/library?demo");
  await expect(page.locator(".main[data-sheet]")).toBeVisible();
  const papers = await page.evaluate(() =>
    [".shell-notices", ".k-psheet-phone"].map(
      (s) => getComputedStyle(document.querySelector(s)!).backgroundColor,
    ),
  );
  expect(papers[0]).toBe(papers[1]);
});

test("the welcome after the first story has the page's color again", async ({ page }) => {
  await fakeNlp(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Skip the story" }).click({ timeout: 40_000 });
  await expect(page).toHaveURL(/\/welcome/);
  await expect(page.locator(".shell")).toHaveCount(0);
  await expect(bar(page)).toHaveAttribute("content", PAGE);
});
