/**
 * Who sees the intro when the app starts, and what happens when it can't show. The data is the
 * browser's own (no demo). A test browser gets no loading screen, so `asPerson` hides that it is one.
 */
import { type Browser, type Page, type TestInfo, expect, test } from "@playwright/test";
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

test("Tab and a screen reader: nothing under the loading screen, then the title once", async ({
  page,
}) => {
  await asPerson(page);
  // The intro's letters never come, so the loading screen stands for its whole wait.
  await page.addInitScript(() => {
    document.fonts.load = () => new Promise(() => {});
  });
  const cdp = await page.context().newCDPSession(page);
  /** The names that a screen reader is given. */
  const said = async () => {
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    return nodes.filter((n) => !n.ignored).map((n) => String(n.name?.value ?? ""));
  };
  const inIntro = () => page.evaluate(() => !!document.activeElement?.closest(".intro"));
  const titles = async () => (await said()).filter((n) => n === "Vuurtoren, lighthouse").length;
  await page.goto("/");
  await expect(page.locator(".intro")).toBeAttached({ timeout: 40_000 });
  await page.keyboard.press("Tab");
  expect(await inIntro()).toBe(false);
  const under = await said();
  expect(under).toContain("Vuurtoren is loading");
  expect(under.join("|")).not.toMatch(/First start|Vuurtoren, lighthouse|Skip the story/);
  await expect(page.locator("#boot")).toBeAttached({ timeout: 1 });
  await expect(page.locator("#boot")).toHaveCount(0);
  await expect(intro(page)).toBeFocused();
  expect(await titles()).toBe(1);
  await page.keyboard.press("Tab");
  expect(await inIntro()).toBe(true);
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

/** The page's frames can be held, so the two pictures at takeOver() can be taken. */
const holdFrames = (page: Page) =>
  page.addInitScript(() => {
    const ask = window.requestAnimationFrame.bind(window);
    const w = window as unknown as Held;
    w.held = [];
    w.holding = false;
    window.requestAnimationFrame = (f) => (w.holding ? w.held.push(f) : ask(f));
  });
interface Held {
  held: FrameRequestCallback[];
  holding: boolean;
  __vuurtorenBootAt?: number;
}

/**
 * The edges of the V of "Vuurtoren" are painted a fraction of a pixel apart by the loading screen's
 * small font and the app's, and how much depends on the computer. So the name counts the pixels that
 * are over 40 of 255 apart: 10 at every size here, and 253 when the name stands one pixel aside.
 */
const NAME_PIXELS = 60;

/**
 * Two screenshots: the number of pixels over 40 of 255 apart in the name's box, and the largest
 * difference everywhere else, with the box of what is over the limit there.
 */
const difference = (
  page: Page,
  a: Buffer,
  b: Buffer,
  word: { x: number; y: number; width: number; height: number },
) =>
  page.evaluate(
    async ({ shots, word }) => {
      const [p, q] = await Promise.all(
        shots.map(async (png) => {
          const file = await (await fetch(`data:image/png;base64,${png}`)).blob();
          const image = await createImageBitmap(file);
          const draw = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          draw.drawImage(image, 0, 0);
          return draw.getImageData(0, 0, image.width, image.height);
        }),
      );
      let max = 0;
      let name = 0;
      let box: number[] | null = null;
      for (let i = 0; i < p!.data.length; i += 4) {
        const d = Math.max(...[0, 1, 2].map((k) => Math.abs(p!.data[i + k]! - q!.data[i + k]!)));
        const x = (i / 4) % p!.width;
        const y = Math.floor(i / 4 / p!.width);
        if (x >= word.x && x < word.x + word.width && y >= word.y && y < word.y + word.height) {
          if (d > 40) name += 1;
          continue;
        }
        max = Math.max(max, d);
        if (d <= 10) continue;
        box ??= [x, y, x, y];
        box = [
          Math.min(box[0]!, x),
          Math.min(box[1]!, y),
          Math.max(box[2]!, x),
          Math.max(box[3]!, y),
        ];
      }
      return { max, name, box };
    },
    { shots: [a.toString("base64"), b.toString("base64")], word },
  );

const SIZES = ["412x892", "360x780", "915x412", "768x1024", "1440x900"];
const PICTURES = SIZES.flatMap((size) =>
  (["light", "dark"] as const).map((colorScheme) => ({ size, colorScheme })),
);
/**
 * The loading screen's beam is a smaller, compressed picture of the canvas's, so its light is up to
 * 8 of 255 apart (412x892, dark), spread over soft light. A step in one place is more.
 */
const LIMIT = 10;

async function samePicture(browser: Browser, info: TestInfo) {
  const found: Record<string, { max: number; name: number }> = {};
  for (const { size, colorScheme } of PICTURES) {
    const [width, height] = size.split("x").map(Number) as [number, number];
    const context = await browser.newContext({
      viewport: { width, height },
      colorScheme,
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    await asPerson(page);
    await holdFrames(page);
    await fakeNlp(page);
    await page.goto("/");
    // The intro asks for its frame once the drawing is done; that one is held.
    await page.waitForFunction(
      () => {
        if (!document.querySelector(".intro")) return false;
        (window as unknown as Held).holding = true;
        return true;
      },
      undefined,
      { polling: 5, timeout: 40_000 },
    );
    await page.waitForTimeout(2300);
    await expect(page.locator("#boot")).toBeAttached({ timeout: 1 });
    const name = `${width}x${height}-${colorScheme}`;
    const before = await page.screenshot({ path: info.outputPath(`${name}-before.png`) });
    await page.evaluate(() => {
      const w = window as unknown as Held;
      w.__vuurtorenBootAt = performance.now(); // so the story does not begin in the shot
      w.held.splice(0).forEach((f) => f(performance.now()));
    });
    await expect(page.locator("#boot")).toHaveCount(0);
    const after = await page.screenshot({
      path: info.outputPath(`${name}-after.png`),
      style: ".st-skip { visibility: hidden }", // Skip is new with the intro
    });
    await expect(page.locator(".intro")).toHaveAttribute("data-scene", "0", { timeout: 1 });
    const word = (await page.locator(".st-name b").boundingBox())!;
    found[name] = await difference(page, before, after, word);
    await context.close();
  }
  console.log(JSON.stringify(found));
  for (const [name, f] of Object.entries(found)) {
    expect.soft(f.max, name).toBeLessThanOrEqual(LIMIT);
    expect.soft(f.name, `the name, ${name}`).toBeLessThanOrEqual(NAME_PIXELS);
  }
}

test("the loading screen and the intro are the same picture", async ({ browser }, info) => {
  test.setTimeout(150_000); // ten starts
  await samePicture(browser, info);
});

test("the intro's picture fails: the questions, not a page that takes no taps", async ({
  page,
}) => {
  await asPerson(page);
  await page.addInitScript(() => {
    // Its canvas works until the intro is in the page.
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (...a) {
      if (this.canvas.closest(".intro") && document.querySelector(".intro")?.closest("[inert]"))
        throw new Error("no picture");
      return fill.apply(this, a);
    };
  });
  await page.goto("/");
  await expect(question(page)).toBeVisible({ timeout: 40_000 });
  await expect(page.locator("#boot")).toHaveCount(0);
  await page.getByRole("button", { name: "No", exact: true }).click();
});

test.describe("under a finger", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true });

  test("every link and button of the questions has 44 px of its own", async ({ page }) => {
    /** The buttons that get less than 44 px in height, at their middle, with what they get. */
    const small = () =>
      page.locator(".ob-step button:not([role])").evaluateAll((all) =>
        all.flatMap((b) => {
          b.scrollIntoView({ block: "center" });
          const box = b.getBoundingClientRect();
          const x = box.x + box.width / 2;
          const own = (y: number) => b.contains(document.elementFromPoint(x, y));
          let [top, bottom] = [box.y + box.height / 2, box.y + box.height / 2];
          while (own(top - 0.5)) top -= 0.5;
          while (own(bottom + 0.5)) bottom += 0.5;
          return bottom - top < 43 ? [`${b.textContent} ${bottom - top}`] : [];
        }),
      );
    // Asked again while a page is still coming in over the one before.
    const fits = () => expect.poll(small).toEqual([]);
    const press = (name: string | RegExp) =>
      page.getByRole("button", { name, exact: true }).click();
    const title = (name: string) =>
      expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await page.goto("/");
    await passIntro(page);
    await title("Do you use Anki?");
    await fits();
    await press("No");
    await title("How much Dutch do you know?");
    await fits();
    await press("Check my level with 20 words");
    await title("Check your level");
    await expect(page.getByRole("button", { name: "Not yet" })).toBeVisible();
    await fits();
    await press("Back");
    await press(/^I am starting/);
    await press("Continue");
    await title("Start with the most common A1 words?");
    await fits();
    await press("Not now");
    await title("You are ready");
    await expect(page.getByRole("button", { name: "Add my own text" })).toBeVisible();
    await fits();
  });
});
