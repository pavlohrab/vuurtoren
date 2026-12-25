/**
 * Library used as a whole: a text of your own from Add text to Delete on the app's own database,
 * the covers on the smallest phone with large text, and what a mouse does with several covers.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { answerQuestions, finishOnboarding, passIntro } from "./onboarding.js";

const shelf = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function openDemo(page: Page): Promise<void> {
  await page.goto("/library?demo");
  await expect(shelf(page, "News")).toBeVisible({ timeout: 20_000 });
  // The stories load last and push the shelves down. The demo's learner is at A2.
  await expect(page.getByRole("region", { name: "A2", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

test("add a text, put it on a shelf, find it and delete it", async ({ page }) => {
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(SAMPLE_TEXT);
  await page.getByLabel("Title (optional)").fill("De buurvrouw");
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page).toHaveURL(/\/read\//);

  await page.goto("/library");
  const text = page.getByRole("link", { name: "De buurvrouw", exact: true });
  await expect(shelf(page, "To read").or(shelf(page, "Also reading")).first()).toBeVisible();
  await expect(text).toBeVisible();
  await page.getByRole("button", { name: "Menu of De buurvrouw" }).click();
  await page.getByRole("menuitem", { name: "Move to a shelf" }).click();
  const move = page.getByRole("dialog", { name: "Move “De buurvrouw” to" });
  await move.getByLabel("New shelf").fill("Thuis");
  await move.getByRole("button", { name: "Create" }).click();
  await expect(shelf(page, "Thuis").getByRole("link", { name: "De buurvrouw" })).toBeVisible();

  // The database has it, not only the page.
  await page.reload();
  await expect(shelf(page, "Thuis").getByRole("link", { name: "De buurvrouw" })).toBeVisible();

  await page.getByRole("button", { name: "Search, sort and select" }).click();
  await page.getByLabel("Search", { exact: true }).fill("BUURVROUW");
  await expect(page.getByText("1 text matches")).toBeVisible();
  await page.getByRole("button", { name: "Menu of De buurvrouw" }).click();
  await page.getByRole("menuitem", { name: "Delete this text" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(text).toBeVisible();
  await page.getByRole("button", { name: "Menu of De buurvrouw" }).click();
  await page.getByRole("menuitem", { name: "Delete this text" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No text matches “BUURVROUW”.")).toBeVisible();
  await page.reload();
  // The shelf stays, empty.
  await expect(shelf(page, "Thuis")).toContainText("Nothing here yet.");
  await expect(text).toHaveCount(0);
});

test.describe("on the smallest phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("covers with long titles at 320 px and 200% text", async ({ page }) => {
    await openDemo(page);
    await shelf(page, "News").getByRole("button", { name: "Menu of Op de markt" }).tap();
    await page.getByRole("menuitem", { name: "Edit details" }).tap();
    const title = "Arbeidsongeschiktheidsverzekering en gemeenteraadsverkiezingen in Rotterdam";
    await page.getByRole("dialog").getByLabel("Title", { exact: true }).fill(title);
    await page.getByRole("button", { name: "Save" }).tap();
    const cover = shelf(page, "News").getByRole("link", { name: title });
    await expect(cover).toBeVisible();
    // Every size doubled: the text is in px, which the root's size leaves alone.
    await page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>(".library, .library *")];
      const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
      all.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 2}px`, "important"));
    });
    await cover.scrollIntoViewIfNeeded();
    const off = await page.evaluate(() => {
      const out: string[] = [];
      const page = document.querySelector("#content")!;
      if (page.scrollWidth > page.clientWidth) out.push("the page scrolls sideways");
      // A row of covers and the chips scroll by themselves; everything else has to fit.
      for (const el of document.querySelectorAll<HTMLElement>(".library *")) {
        if (el.closest(".lib-row, .lib-picker, .lib-shelf-title, svg")) continue;
        const box = el.getBoundingClientRect();
        if (box.width && box.right > innerWidth + 1) out.push(el.className || el.tagName);
      }
      // The words of a cover stay in it, and the line under it in its own width.
      for (const item of document.querySelectorAll<HTMLElement>(".lib-item")) {
        const right = item.getBoundingClientRect().right;
        for (const el of item.querySelectorAll<HTMLElement>(".k-cover-title, .lib-item-meta > *"))
          if (el.getBoundingClientRect().right > right + 1)
            out.push(`${el.className}: ${el.textContent}`);
      }
      return out;
    });
    expect(off).toEqual([]);
  });
});

test.describe("with a mouse", () => {
  // Tall enough that the drag needs no scrolling.
  test.use({ viewport: { width: 1440, height: 2400 } });

  test("selected covers are dragged to a shelf's chip together", async ({ page }) => {
    await openDemo(page);
    await page.getByRole("button", { name: "Search, sort and select" }).click();
    await page.getByRole("button", { name: "Select texts" }).click();
    const read = shelf(page, "To read");
    const rain = read.getByRole("button", { name: "Een regenachtige dag" });
    await rain.click();
    await read.getByRole("button", { name: "Het weer" }).click();
    const from = (await rain.boundingBox())!;
    const chip = page.getByRole("navigation", { name: "Shelves" }).getByRole("button", {
      name: /^News/,
    });
    const to = (await chip.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
    await page.mouse.up();
    await expect(page.locator(".k-toast").getByText("Moved to “News”")).toBeVisible();
    await expect(page.locator(".k-toast").getByText("2 texts")).toBeVisible();
    for (const name of ["Een regenachtige dag", "Het weer"])
      await expect(shelf(page, "News").getByRole("button", { name })).toBeVisible();
    await expect(page.locator(".library[data-dragging]")).toHaveCount(0);
  });

  test("while selecting, a title takes the room of the menu button", async ({ page }) => {
    await openDemo(page);
    const title = shelf(page, "De Opmaat").locator(".k-cover-title", { hasText: "Unit 4" });
    const kept = () => title.evaluate((el) => getComputedStyle(el, "::before").content);
    expect(await kept()).toBe('""');
    await page.getByRole("button", { name: "Search, sort and select" }).click();
    await page.getByRole("button", { name: "Select texts" }).click();
    expect(await kept()).toBe("none");
  });

  test("a text taken off its shelf leaves the focus on that shelf", async ({ page }) => {
    await openDemo(page);
    const row = shelf(page, "De Opmaat");
    await row.getByRole("button", { name: "Menu of Het weer" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: /^Remove from/ }).press("Enter");
    await expect(row.getByRole("link", { name: "Het weer" })).toHaveCount(0);
    await expect(row.locator(".lib-open:focus")).toHaveCount(1);
  });
});

for (const width of [900, 1100, 1440])
  test(`another level of Stories for you moves nothing under them (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/?demo");
    await page.goto("/library?demo");
    const levels = page.getByRole("tablist", { name: "Level" }).getByRole("tab");
    await expect(levels.first()).toBeVisible({ timeout: 20_000 });
    const height = async () => (await page.locator(".lib-stories").boundingBox())!.height;
    const seen: number[] = [];
    for (const level of await levels.all()) {
      await level.click();
      await page.waitForTimeout(100);
      seen.push(Math.round(await height()));
    }
    expect(seen.length).toBeGreaterThan(1);
    expect(seen).toEqual(seen.map(() => Math.max(...seen)));
  });

test("the level buttons stand in one line at 360 px with text at 150%", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/?demo");
  await page.goto("/library?demo");
  const levels = page.getByRole("tablist", { name: "Level" }).getByRole("tab");
  await expect(levels.first()).toBeVisible({ timeout: 20_000 });
  const tops = async () =>
    new Set(await Promise.all((await levels.all()).map(async (l) => (await l.boundingBox())!.y)));
  expect((await tops()).size).toBe(1);
  await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".lib-stories, .lib-stories *")];
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 1.5}px`, "important"));
  });
  expect((await tops()).size).toBe(1);
});

/** Where the band and the first shelf stand, noted in every frame from the page's start. */
async function noteFrames(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    const look = () => {
      for (const s of [".lib-now", ".stories-head"]) {
        const el = document.querySelector<HTMLElement>(`.library > ${s}, .lib-stories > ${s}`);
        const at = el && `${s} ${Math.round(el.offsetTop)} ${Math.round(el.offsetHeight)}`;
        if (at && !seen.includes(at)) seen.push(at);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  return () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
}

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [768, 1024],
] as const)
  test(`the band keeps its height while Library loads (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await fakeNlp(page);
    await fakeAnki(page);
    await page.goto("/");
    await passIntro(page);
    await answerQuestions(page);
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    const seen = await noteFrames(page);
    await page.goto("/library");
    const band = page.getByRole("region", { name: "Your first story" });
    await expect(band.getByRole("button", { name: "Start reading" })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Level" })).toBeVisible();
    expect(await seen()).toHaveLength(2);
    // Opened, it is the book to continue, there and on the way back.
    const title = await band.getByRole("heading").textContent();
    await band.getByRole("button", { name: "Start reading" }).click();
    await expect(page).toHaveURL(/\/read\//);
    await page.goto("/library");
    const now = page.locator(".lib-now");
    await expect(now.getByRole("heading", { name: title! })).toBeVisible();
    await expect(now.getByRole("link", { name: /^(Continue|Start reading)$/ })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Level" })).toBeVisible();
    expect(await seen()).toHaveLength(2);
  });

test("the covers on their way to another shelf fly over the whole page of a computer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDemo(page);
  const off = await page.evaluate(() => {
    const library = document.querySelector(".library")!;
    const layer = library.appendChild(document.createElement("ul"));
    layer.className = "lib-flights";
    const [a, b] = [library.getBoundingClientRect(), layer.getBoundingClientRect()];
    layer.remove();
    return [b.left - a.left, b.top - a.top, b.width - a.width];
  });
  expect(off).toEqual([0, 0, 0]);
});
