/**
 * Who sees the intro when the app starts, and what happens when it can't show. The data is the
 * browser's own (no demo). A test browser gets no loading screen, so `asPerson` hides that it is one.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding, passIntro } from "./onboarding.js";

const asPerson = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }),
  );
const intro = (page: Page) => page.getByRole("region", { name: "First start" });
const question = (page: Page) => page.getByRole("heading", { level: 1, name: "Do you use Anki?" });
const mark = (page: Page) => page.evaluate(() => localStorage.getItem("vuurtoren.intro"));
const INTRO_FILE = /\/assets\/Intro-[^/]*\.(js|css)$/;

/** The files of the intro that the page asks for. */
function introFiles(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (INTRO_FILE.test(r.url())) asked.push(r.url());
  });
  return asked;
}

test.beforeEach(({ page }) => fakeNlp(page));

test("new: the intro once, then Do you use Anki?, and after a reload the questions", async ({
  page,
}) => {
  const files = introFiles(page);
  await page.goto("/");
  await expect(intro(page)).toBeVisible({ timeout: 40_000 });
  await expect(page).toHaveURL(/\/intro$/);
  expect(files.length).toBeGreaterThan(0);
  expect(await mark(page)).toBeNull();
  await passIntro(page);
  await expect(question(page)).toBeVisible();
  await expect(page).toHaveURL(/\/welcome$/);
  expect(await mark(page)).toBe("seen");
  for (const again of [() => page.reload(), () => page.goto("/"), () => page.goto("/intro")]) {
    await again();
    await expect(question(page)).toBeVisible();
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(intro(page)).toHaveCount(0);
  }
});

test("closed in the middle: again, from the beginning", async ({ page }) => {
  await asPerson(page);
  await page.goto("/");
  const scene = (n: number) =>
    expect(page.locator(".intro")).toHaveAttribute("data-scene", String(n), { timeout: 40_000 });
  await scene(1);
  await page.locator(".st-btn").click();
  await scene(2);
  await page.goto("/");
  await scene(0);
  await expect(page.locator("#boot")).toHaveCount(0);
  await scene(1);
  expect(await mark(page)).toBeNull();
});

test.describe("without the service worker, which fetches every file for offline use", () => {
  test.use({ serviceWorkers: "block" });

  test("a profile: Today, and no file of the intro is loaded", async ({ page }) => {
    await page.goto("/");
    await finishOnboarding(page);
    // As after an update: a profile, and no mark.
    await page.evaluate(() => localStorage.removeItem("vuurtoren.intro"));
    const files = introFiles(page);
    const today = async () => {
      await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
      await expect(page).toHaveURL(/:\d+\/$/);
    };
    // The first of these starts sets the mark, and the next one has it.
    for (let start = 0; start < 2; start++) {
      await page.goto("/");
      await today();
      expect(await mark(page)).toBe("seen");
      await page.waitForLoadState("networkidle");
    }
    expect(files).toEqual([]);
    // An old address of the intro leads there too.
    await page.goto("/intro");
    await today();
    await expect(intro(page)).toHaveCount(0);
  });

  test("the intro's file is blocked: the questions within 8 s", async ({ page }) => {
    await asPerson(page);
    let blocked = 0;
    await page.route(INTRO_FILE, (route) => {
      blocked += 1;
      return route.abort();
    });
    await page.goto("/");
    await expect(page.locator("#boot")).toHaveCount(0, { timeout: 8_000 });
    await expect(question(page)).toBeVisible();
    await expect(page).toHaveURL(/\/welcome$/);
    expect(blocked).toBeGreaterThan(0);
    expect(await mark(page)).toBeNull();
  });
});

test("a tap on the loading screen does nothing to the intro under it", async ({ page }) => {
  await asPerson(page);
  // The intro's letters never come, so the loading screen stands for its whole wait.
  await page.addInitScript(() => {
    document.fonts.load = () => new Promise(() => {});
  });
  await page.goto("/");
  await expect(page.locator(".intro")).toBeAttached({ timeout: 40_000 });
  const skip = (await page.locator(".st-skip").boundingBox())!;
  await page.mouse.click(skip.x + skip.width / 2, skip.y + skip.height / 2);
  await page.mouse.click(200, 300);
  await page.keyboard.press("ArrowRight");
  // All of that came before the intro took over.
  await expect(page.locator("#boot")).toBeAttached({ timeout: 1 });
  await expect(page.locator(".intro")).toHaveAttribute("data-scene", "0", { timeout: 1 });
  await expect(page.locator("#boot")).toHaveCount(0);
  expect(await mark(page)).toBeNull();
  await passIntro(page);
  await expect(question(page)).toBeVisible();
});

test.describe("while the start waits for the intro", () => {
  test.use({ serviceWorkers: "block" });

  test("another tab takes the database: Opened in another tab stays", async ({ page, context }) => {
    let asked = () => {};
    const waiting = new Promise<void>((done) => (asked = done));
    let give = () => {};
    const given = new Promise<void>((done) => (give = done));
    await page.route(INTRO_FILE, async (route) => {
      asked();
      await given;
      await route.continue();
    });
    await page.goto("/");
    await waiting;
    const other = await context.newPage();
    await fakeNlp(other);
    await other.goto("/");
    await other.getByRole("button", { name: "Use Vuurtoren in this tab" }).click();
    const elsewhere = page.getByRole("heading", { name: "Opened in another tab" });
    await expect(elsewhere).toBeVisible();
    // The other tab has the intro, so the file could have come here too.
    await expect(intro(other)).toBeVisible();
    give();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(3000); // the longest that the start waits
    await expect(elsewhere).toBeVisible();
    await expect(intro(page)).toHaveCount(0);
    await expect(question(page)).toHaveCount(0);
  });
});
