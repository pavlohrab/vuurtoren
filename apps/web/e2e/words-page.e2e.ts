/** The page Words, on the demo's data. */
import { expect, type Page, test } from "@playwright/test";

const OWN_CARDS = "/words?demo&day=normal";

test("a phone: the goal, Review and Sort, and the goal opens Progress", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(OWN_CARDS);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Words" })).toBeVisible({
    timeout: 20000,
  });
  await expect(main.getByRole("link", { name: /^Review \d+/ })).toBeVisible();
  await expect(main.getByRole("link", { name: /^Sort new words .+ to sort$/ })).toBeVisible();
  // Targets of at least 44 px.
  for (const link of await main.getByRole("link").all())
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await main.getByRole("link", { name: /^Words for / }).click();
  await expect(page).toHaveURL(/\/progress/);
});

test("360 px and 200% text: nothing reaches past the page", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(OWN_CARDS);
  await expect(page.getByRole("link", { name: /^Sort new words .+ to sort$/ })).toBeVisible({
    timeout: 20000,
  });
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const past = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(past).toBeLessThanOrEqual(0);
});

test("words in Anki: one line, and no goal, Review or Sort", async ({ page }) => {
  await page.goto("/words?demo&day=anki");
  await expect(
    page.getByText("You study your cards in Anki. Words you add go to your Anki deck."),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("link", { name: /^(Words for|Sort new words)/ })).toHaveCount(0);
});

const MANY = `${OWN_CARDS}&many=12000&group=none`;
const words = (page: Page) => page.getByRole("list", { name: "All words" });
const rows = (page: Page) => words(page).getByRole("listitem");
const scrollTo = (page: Page, top: number) =>
  page.evaluate(async (to) => {
    document.getElementById("content")!.scrollTop = to;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, top);
/** The rows in the window with their places, and what of the window under the list's top is bare. */
const inWindow = (page: Page) =>
  page.evaluate(() => {
    const view = document.getElementById("content")!.getBoundingClientRect();
    const list = document.querySelector(".wl-rows")!.getBoundingClientRect();
    const seen = [...document.querySelectorAll<HTMLElement>(".wl-row")]
      .map((el) => ({ key: el.dataset["key"]!, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.bottom > view.top && box.top < view.bottom);
    let at = Math.max(view.top, list.top);
    let bare = 0;
    let over = 0;
    for (const { box } of seen) {
      bare += Math.max(0, box.top - at);
      over = Math.max(over, at - box.top);
      at = box.bottom;
    }
    bare += Math.max(0, Math.min(view.bottom, list.bottom) - at);
    return {
      bare,
      over: seen[0] && seen[0].box.top < view.top ? 0 : over,
      drawn: document.querySelectorAll(".wl-row").length,
      rows: seen.map(({ key, box }) => ({ key, top: box.top })),
    };
  });

for (const [width, height] of [
  [412, 915],
  [1440, 900],
  [844, 390],
] as const)
  test(`12,000 words at ${width} px: no gaps, no jumps, under 60 rows`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(MANY);
    await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
    expect(Number(await rows(page).first().getAttribute("aria-setsize"))).toBeGreaterThan(12000);
    // Far jumps, as with the scrollbar, down and up.
    for (const to of [900, 60_000, 400_000, 250_000, 5_000]) {
      await scrollTo(page, to);
      const now = await inWindow(page);
      expect(now.bare, `at ${to}`).toBeLessThanOrEqual(1);
      expect(now.drawn).toBeLessThan(60);
    }
    // Small steps up, where the heights above were never measured: a row moves by the step only.
    await scrollTo(page, 300_000);
    for (let i = 0; i < 30; i++) {
      const before = await inWindow(page);
      await page.evaluate(async () => {
        document.getElementById("content")!.scrollTop -= 150;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      });
      const after = await inWindow(page);
      const row = before.rows[1]!;
      const same = after.rows.find((r) => r.key === row.key);
      expect(same, `step ${i}`).toBeTruthy();
      expect(Math.abs(same!.top - row.top - 150), `step ${i}`).toBeLessThanOrEqual(2);
      expect(after.bare).toBeLessThanOrEqual(1);
    }
  });

test("the row with the focus stays, and Tab goes on from it", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(MANY);
  const third = rows(page).nth(2).getByRole("button");
  await third.focus({ timeout: 30000 });
  const name = await third.textContent();
  await scrollTo(page, 200_000);
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(name);
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".wl-row"))).toBe(true);
});

test("back to the same place: from the card, from another page, and when the phone turns", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(MANY);
  await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
  await scrollTo(page, 50_000);
  const start = (await inWindow(page)).rows;
  const near = async (what: string) =>
    expect
      .poll(async () => {
        const row = (await inWindow(page)).rows.find((r) => r.key === start[1]!.key);
        return row ? Math.abs(row.top - start[1]!.top) : null;
      }, what)
      .toBeLessThanOrEqual(2);
  // A row low on the page, which the card would cover.
  await page.locator(`[data-key="${start.at(-3)!.key}"] button`).click();
  const card = page.getByRole("dialog");
  await expect(card).toBeVisible();
  await expect(page).toHaveURL(/word=woord/);
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(page).not.toHaveURL(/word=/);
  await near("after the card");
  // Another page and Back.
  await page.getByRole("link", { name: "Library" }).first().click();
  await expect(page).toHaveURL(/library/);
  await page.goBack();
  await expect(rows(page).first()).toBeAttached();
  await near("after Back");
  // On its side the same row is at the top.
  const top = (await inWindow(page)).rows[0]!.key;
  await page.setViewportSize({ width: 915, height: 412 });
  await expect
    .poll(async () => (await inWindow(page)).rows.slice(0, 2).map((r) => r.key))
    .toContain(top);
});

/** How far a drawn row lies over the next one, the furthest of all. */
const overlap = (page: Page) =>
  page.evaluate(() => {
    const boxes = [...document.querySelectorAll<HTMLElement>(".wl-row, .wl-head")]
      .sort((a, b) => Number(a.dataset["index"]) - Number(b.dataset["index"]))
      .map((el) => ({ at: Number(el.dataset["index"]), box: el.getBoundingClientRect() }));
    return Math.max(
      0,
      ...boxes.slice(1).map((b, i) => {
        const a = boxes[i]!;
        return a.at + 1 === b.at ? a.box.bottom - b.box.top : 0;
      }),
    );
  });

/**
 * The row at the top of the window, or the row `key`, and its place, once they stay the same for
 * ten frames.
 */
const standing = (page: Page, key?: string) =>
  page.evaluate(async (key) => {
    const view = document.getElementById("content")!;
    const look = () => {
      const edge = view.getBoundingClientRect().top;
      const row = [...document.querySelectorAll<HTMLElement>(".wl-row")].find((el) =>
        key ? el.dataset["key"] === key : el.getBoundingClientRect().bottom > edge,
      );
      const place = row?.getBoundingClientRect();
      return {
        key: row?.dataset["key"],
        top: (place?.top ?? 0) - edge,
        bottom: (place?.bottom ?? 0) - edge,
      };
    };
    let last = look();
    for (let still = 0; still < 10;) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = look();
      still = now.key === last.key && now.top === last.top ? still + 1 : 0;
      last = now;
    }
    return last;
  }, key);

for (const at of [100, 150, 200])
  test.describe(`a phone with text at ${at}%`, () => {
    test.use({ isMobile: true, hasTouch: true, viewport: { width: 412, height: 915 } });
    const larger = async (page: Page) => {
      await page.goto(MANY);
      await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
      const height = () =>
        page
          .locator(".wl-text b")
          .first()
          .evaluate((el) => el.getBoundingClientRect().height);
      const usual = await height();
      // As a phone does it: every size grows, also those in px.
      await page.addStyleTag({
        content: `html { -webkit-text-size-adjust: ${at}% !important; text-size-adjust: ${at}% !important; }`,
      });
      await expect
        .poll(async () => (await height()) / usual)
        .toBeGreaterThanOrEqual(at / 100 - 0.1);
    };

    test("turned and turned back, the same word is at the top and no row lies over another", async ({
      page,
    }) => {
      await larger(page);
      // Some meanings take more lines on one side than on the other.
      await page.addStyleTag({
        content:
          ".wl-row:nth-child(3n) .wl-text > span:first-of-type::after { content: ' and a meaning that is long enough to take more than one line on a phone'; }",
      });
      await scrollTo(page, 50_000);
      await scrollTo(page, 50_030);
      const top = (await inWindow(page)).rows[0]!;
      for (let turn = 0; turn < 8; turn++) {
        const flat = turn % 2 === 0;
        // Upright again with the keyboard open, every other time.
        await page.setViewportSize(
          flat ? { width: 915, height: 412 } : { width: 412, height: turn % 4 === 1 ? 480 : 915 },
        );
        await expect
          .poll(
            async () => (await inWindow(page)).rows[0]?.key,
            `the word at the top, turn ${turn}`,
          )
          .toBe(top.key);
        await page.waitForTimeout(300);
        const now = await inWindow(page);
        expect(now.rows[0]!.key, `the word at the top, turn ${turn}`).toBe(top.key);
        expect(await overlap(page), `rows over each other, turn ${turn}`).toBeLessThanOrEqual(1);
        expect(now.bare).toBeLessThanOrEqual(1);
        if (!flat) expect(Math.abs(now.rows[0]!.top - top.top)).toBeLessThanOrEqual(1);
      }
    });

    for (const part of [0, 1, 2])
      test(`from many places, part ${part + 1}: every turn back gives the same pixel`, async ({
        page,
      }) => {
        test.setTimeout(180_000);
        await larger(page);
        // A word keeps its meaning, short or long, wherever it is drawn.
        await page.addStyleTag({
          content: `
            .wl-row[data-key$="3"] .wl-text > span:first-of-type::after,
            .wl-row[data-key$="4"] .wl-text > span:first-of-type::after { content: ' and a meaning that is long enough to take more than one line on a phone'; }
            .wl-row[data-key$="7"] .wl-text > span:first-of-type::after { content: ' and a meaning that is so long that it takes more than one line on a phone, and more than one on its side as well, where the row has more room for all of its words'; }`,
        });
        const off: string[] = [];
        let furthest = 0;
        for (let i = part; i < 36; i += 3) {
          // Another part of a row each time, reached from above and from below.
          const from = 3_000 + i * 21_013;
          await scrollTo(page, from);
          await scrollTo(page, from + (i % 2 ? 97 : -97));
          await page.waitForTimeout(200);
          const start = await standing(page);
          // One turn and back, and at every fourth place eight turns.
          const turns = Math.floor(i / 3) % 4 === 0 ? 8 : 2;
          for (let turn = 1; turn <= turns; turn++) {
            await page.setViewportSize(
              turn % 2 ? { width: 915, height: 412 } : { width: 412, height: 915 },
            );
            // The word that was at the top, by its own place: of a word that ends less than a pixel
            // under the edge, rounding decides if it or the next one is the first in the window.
            const now = await standing(page, start.key);
            const far = Math.abs(now.top - start.top);
            const back = turn % 2 === 0;
            if (back && now.key === start.key) furthest = Math.max(furthest, far);
            const atTop = now.key === start.key && now.top <= 1 && now.bottom >= -1;
            if (!atTop || (back && far > 1))
              off.push(
                `from ${from}, turn ${turn}: ${start.key} ${start.top}, now ${now.key} ${now.top}`,
              );
          }
        }
        test.info().annotations.push({ type: "furthest", description: `${furthest} px` });
        expect(off).toEqual([]);
      });

    for (const [width, height] of [
      [360, 800],
      [844, 390],
    ] as const)
      test(`the list at ${width} px: no gaps, nothing past the page, targets of 44 px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await larger(page);
        await scrollTo(page, 20_000);
        expect((await inWindow(page)).bare).toBeLessThanOrEqual(1);
        expect(await overlap(page)).toBeLessThanOrEqual(1);
        const past = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(past).toBeLessThanOrEqual(0);
        for (const button of (await rows(page).getByRole("button").all()).slice(0, 8))
          expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      });
  });

for (const [width, height] of [
  [412, 915],
  [1440, 900],
] as const)
  test(`${width} px: Back after a word was marked has the rows at once, at the same pixel`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(MANY);
    await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
    await scrollTo(page, 50_000);
    const start = (await inWindow(page)).rows;
    await page.locator(`[data-key="${start.at(-3)!.key}"] .wl-open`).click();
    const know = page.getByRole("button", { name: "I know it", exact: true });
    if (width < 760) await know.click();
    else {
      // With the mouse, as a person does while the card still slides in. `click()` first scrolls the
      // button into view, and on a card that moves that scrolls the list away.
      await expect(know).toBeEnabled();
      const at = (await know.boundingBox())!;
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    }
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    if (width >= 760) expect((await inWindow(page)).rows).toEqual(start);
    if (width < 760) {
      await page.keyboard.press("Escape");
      await expect(page).not.toHaveURL(/word=/);
    }
    // Beside the list the card stays, on the next word.
    else
      await expect(page.locator(".wl-row[data-on]")).toHaveAttribute("data-key", start.at(-2)!.key);
    await page.getByRole("link", { name: "Library" }).first().click();
    await expect(page).toHaveURL(/library/);
    await expect(rows(page)).toHaveCount(0);
    // Whether the list ever showed its gray bars.
    await page.evaluate(() => {
      const w = window as unknown as { waited: boolean };
      w.waited = false;
      new MutationObserver(() => {
        if (document.querySelector(".wl-wait")) w.waited = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.goBack();
    await expect(rows(page).first()).toBeAttached();
    const near = async () => {
      const row = (await inWindow(page)).rows.find((r) => r.key === start[1]!.key);
      return row ? Math.abs(row.top - start[1]!.top) : null;
    };
    await expect.poll(near).toBeLessThanOrEqual(1);
    await page.waitForTimeout(1500);
    expect(await near()).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => (window as unknown as { waited: boolean }).waited)).toBe(
      false,
    );
    // The list follows the page after it too.
    const top = (await inWindow(page)).rows[0]!.key;
    await page.setViewportSize({ width: height, height: width });
    await expect.poll(async () => (await inWindow(page)).rows[0]!.key).toBe(top);
  });

const choosing = (page: Page) => page.getByRole("region", { name: "Selection" });
const openMenu = async (page: Page, name: string) => {
  await page.getByRole("button", { name }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
};

test("12,000 words: the search keeps every letter and stays in the address", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(MANY);
  const field = page.getByRole("searchbox", { name: "Search your words" });
  await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
  await field.pressSequentially("woord11", { delay: 40 });
  await expect(field).toHaveValue("woord11");
  await expect(page).toHaveURL(/q=woord11/);
  await page.reload();
  await expect(field).toHaveValue("woord11", { timeout: 30000 });
});

test("12,000 words: select all, the menu, Esc twice, and the bar at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(MANY);
  await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
  const count = await page.locator(".wm-count").textContent();
  let menu = await openMenu(page, "Menu of the word list");
  // The levels make it long: its last row can still be reached.
  await menu.getByRole("menuitem", { name: "Show as cards" }).scrollIntoViewIfNeeded();
  await expect(menu.getByRole("menuitem", { name: "Show as cards" })).toBeInViewport();
  await menu.getByRole("menuitem", { name: "Select all" }).click();
  await expect(choosing(page).getByRole("status")).toHaveText(`${count!} to add`);
  await expect(choosing(page)).toBeInViewport();
  // The bar stands in the place of the tab bar, at the screen's foot.
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  const foot = (await choosing(page).boundingBox())!;
  expect(Math.round(foot.y + foot.height)).toBe(800);
  // The menu's line stays at the top after scrolling.
  await scrollTo(page, 200_000);
  await expect(page.getByRole("button", { name: "Menu of the word list" })).toBeInViewport();
  for (const button of await choosing(page).getByRole("button").all()) {
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  }
  menu = await openMenu(page, "Menu of the word list");
  await expect(menu.getByRole("menuitem", { name: "Talk about these" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(choosing(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(choosing(page)).toBeHidden();
});

test("a phone: chosen words stay chosen through scrolling and a filter", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(MANY);
  await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Select words" }).click();
  await rows(page).nth(0).locator("label").click();
  await rows(page).nth(1).locator("label").click();
  await scrollTo(page, 200_000);
  await page.getByRole("searchbox", { name: "Search your words" }).fill("zzzz");
  await expect(page.getByText(/^No word matches/)).toBeVisible();
  await expect(choosing(page).getByRole("status")).toHaveText("2 words to add");
  // Another view is another list.
  await page.getByRole("button", { name: "Learning", exact: true }).click();
  await expect(choosing(page)).toBeHidden();
});

test("a band filters, its number is the Known of the list, a second tap clears", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(OWN_CARDS);
  const fold = page.getByRole("button", { name: /^Levels [\d,]+ known in all$/ });
  await fold.focus({ timeout: 30000 });
  await page.keyboard.press("Enter");
  const band = page.getByRole("button", { name: /^A1 1 to 500 / });
  expect((await band.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  const known = /(\d+) of 500$/.exec((await band.textContent())!)![1]!;
  await band.click();
  await expect(page).toHaveURL(/level=/);
  await expect(page.getByText("Level: A1 1 to 500")).toBeVisible();
  // The chip stands over the list, and a reload keeps both.
  await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Known" }).click();
  await page.reload();
  await expect(band).toHaveAttribute("aria-pressed", "true", { timeout: 30000 });
  await expect(
    page.getByRole("list", { name: "Known" }).getByRole("listitem").nth(1),
  ).toBeVisible();
  await expect(page.locator(".wl-row").first()).toHaveAttribute("aria-setsize", known);
  await band.click();
  await expect(page).not.toHaveURL(/level=/);
});

test("a phone: a tapped low row ends just above its card, and the list comes back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(MANY);
  await expect(rows(page).first()).toBeVisible({ timeout: 30000 });
  await scrollTo(page, 2000);
  const key = await page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLElement>(".wl-row")].find(
        (el) => el.getBoundingClientRect().bottom > 760,
      )!.dataset["key"]!,
  );
  const row = page.locator(`.wl-row[data-key="${key}"]`);
  const before = (await row.boundingBox())!;
  await row.locator(".wl-open").click();
  const card = page.locator(".k-sheet");
  await expect(card).toBeVisible();
  const gap = async () => (await card.boundingBox())!.y - (await row.boundingBox())!.y;
  // The row's foot is over the card, and no further than a row's height from it.
  await expect
    .poll(async () => Math.round((await gap()) - before.height))
    .toBeGreaterThanOrEqual(0);
  await expect
    .poll(async () => Math.round((await gap()) - before.height))
    .toBeLessThan(before.height);
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => Math.round((await row.boundingBox())!.y))
    .toBe(Math.round(before.y));
});

const SORT_ROW = /^Sort new words .+ to sort$/;
const num = (text: string) => Number(/[\d,]+/.exec(text)![0].replace(",", ""));
/** The card with its details, and the page's entrance over. */
async function sortCard(page: Page) {
  const card = page.getByRole("group", { name: /Swipe right/ });
  await expect(card.locator(".word-stack-meaning")).not.toBeEmpty({ timeout: 20000 });
  await page.waitForTimeout(600);
  return card;
}

test("Sort new words: Words' number is the number of cards, one fewer per swipe", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto(OWN_CARDS);
  const row = page.getByRole("link", { name: SORT_ROW });
  await expect(row).toBeVisible({ timeout: 20000 });
  const n = num(await row.innerText());
  await row.click();
  await expect(page).toHaveURL(/\/words\/sort\?pile=stop/);
  const card = await sortCard(page);
  const count = page.locator(".word-stack-count");
  await expect(count).toContainText(`${n.toLocaleString("en")} words to go`);
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(count).toContainText(`${(n - 1).toLocaleString("en")} words to go`);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(count).toContainText(`${n.toLocaleString("en")} words to go`);
});

test("a phone sideways at 915 x 412: the card and both buttons are in view", async ({
  browser,
}) => {
  // With a mouse this window is a computer's, and Sort has another page there.
  const page = await browser.newPage({
    viewport: { width: 915, height: 412 },
    hasTouch: true,
    isMobile: true,
  });
  await page.goto("/words/sort?demo&day=normal");
  await expect(page.locator(".shell")).toHaveAttribute("data-frame", "phone");
  const card = await sortCard(page);
  const at = async (l: ReturnType<Page["locator"]>) => (await l.boundingBox())!;
  const c = await at(card);
  const keep = await at(page.getByRole("button", { name: /^(Keep learning|Learn it)$/ }));
  const know = await at(page.getByRole("button", { name: "I know it" }));
  for (const b of [c, keep, know, await at(page.locator(".word-stack-count"))])
    expect(b.y + b.height).toBeLessThanOrEqual(412);
  expect(c.height).toBeGreaterThan(120);
  expect(c.width).toBeLessThanOrEqual(440);
  expect(keep.x + keep.width).toBeLessThanOrEqual(c.x);
  expect(know.x).toBeGreaterThanOrEqual(c.x + c.width);
  await expect(page.getByText(/Say which words you know/)).toBeHidden();
  await page.close();
});

test("Sort new words at 360 px and 200% text: nothing reaches past the page", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/words/sort?demo&day=normal");
  await sortCard(page);
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const past = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(past).toBeLessThanOrEqual(0);
});

for (const width of [1024, 1440, 1920])
  test(`a computer of ${width} px, Due: a gap stays between a word's state and its level`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/words?demo&state=due&group=none");
    await expect(page.locator(".wl-rows[data-due] .wl-row").first()).toBeVisible({
      timeout: 20000,
    });
    await page.evaluate(() => document.fonts.ready);
    const gaps = await page.locator(".wl-rows[data-due] .wl-row").evaluateAll((all) =>
      all.map((row) => {
        const chips = row.querySelector(".wl-state")!;
        const right = Math.max(...[...chips.children].map((c) => c.getBoundingClientRect().right));
        return row.querySelector(".wl-level")!.getBoundingClientRect().left - right;
      }),
    );
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(8);
  });

// In a low window the tiles are lower, so the card beside the list shows its buttons at once.
for (const [width, height] of [
  [1366, 650],
  [1280, 640],
  [1366, 768],
  [1024, 768],
] as const)
  test(`a computer of ${width} x ${height}: the open card shows its buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const pane = page.locator(".wp-pane");
    const buttons = [
      pane.getByRole("button", { name: /^Learn/ }),
      pane.getByRole("button", { name: "I know it", exact: true }),
    ];
    // Where the middle of an element is, and whether that point is the element itself.
    const hit = (l: ReturnType<Page["locator"]>) =>
      l.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        return x < innerWidth && y < innerHeight && el.contains(document.elementFromPoint(x, y));
      });
    const seen = async (list: string) => {
      await expect(page.locator(".wt .k-slip-n").nth(2)).toBeVisible({ timeout: 30000 });
      // At rest the card is at its lowest.
      await scrollTo(page, 0);
      for (const tab of ["Word", "Sentence"]) {
        await pane.getByRole("tab", { name: tab, exact: true }).click();
        for (const button of buttons) {
          await expect(button).toBeEnabled();
          await expect.poll(() => hit(button), `${list} list, ${tab} tab`).toBe(true);
        }
        const middle = pane.locator("[role='tabpanel']:not([inert])");
        const last =
          tab === "Word"
            ? middle.locator(".wc-peek .k-wc-sentence")
            : pane.getByRole("button", { name: "Explain this sentence" });
        // Under 700 px there is no room for all of it: the middle of the card scrolls, as a
        // wheel does it, and the page stays.
        if (height < 700) {
          const under = await last.evaluate(
            (el) =>
              el.getBoundingClientRect().bottom -
              el.closest("[role='tabpanel']")!.getBoundingClientRect().bottom,
          );
          await middle.hover();
          await page.mouse.wheel(0, Math.max(0, Math.ceil(under)));
        }
        const whole = () =>
          last.evaluate((el) => {
            const view = el.closest("[role='tabpanel']")!.getBoundingClientRect();
            const box = el.getBoundingClientRect();
            return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
          });
        await expect.poll(whole, `${list} list, ${tab} tab, the sentence`).toBe(true);
        await expect.poll(() => hit(last), `${list} list, ${tab} tab, the sentence`).toBe(true);
        expect(await page.evaluate(() => document.getElementById("content")!.scrollTop)).toBe(0);
      }
    };
    await page.goto(`${OWN_CARDS}&q=vertrekken`);
    await page.locator(".wl-open").first().click();
    await seen("a short");
    const word = new URL(page.url()).searchParams.get("word")!;
    await page.goto(`${OWN_CARDS}&word=${encodeURIComponent(word)}`);
    await seen("the full");
  });
