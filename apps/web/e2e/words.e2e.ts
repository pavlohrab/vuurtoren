/** Words on a computer: the list, the card over its right side, and the keys. */
import { expect, type Page, test } from "@playwright/test";

const PAGE = "/words?demo&day=normal&group=none";
const MANY = `${PAGE}&many=12000`;
const rows = (page: Page) => page.locator(".wl-row");
const chosen = (page: Page) => page.locator(".wl-row[data-on]");
const card = (page: Page) => page.locator(".wp-card");
const cols = (page: Page) => page.locator(".wp-grid");
const frames = (page: Page, n = 2) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

async function open(page: Page, url: string, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto(url);
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
}
/** A press on a row opens its card. */
const openCard = async (page: Page, at = 0) => {
  await rows(page).nth(at).locator(".wl-open").click();
  await expect(card(page).getByRole("region")).toBeVisible();
};
/**
 * The rows that show, by their key, with the places of their words and meanings. `whole`: also of
 * the state and the level, which come to stand beside the card while it is open.
 */
const seen = (page: Page, whole = false) =>
  page.evaluate((whole) => {
    const view = document.getElementById("content")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(".wl-row")]
      .map((el) => ({
        key: el.dataset["key"]!,
        box: el.getBoundingClientRect(),
        parts: [
          ...el.querySelectorAll(whole ? ".wl-text > *, .wl-state, .wl-fact" : ".wl-text > *"),
        ].map((part) => part.getBoundingClientRect().left),
      }))
      .filter(({ box }) => box.top >= view.top && box.bottom <= view.bottom)
      .map(({ key, box, parts }) => ({
        key,
        top: box.top,
        left: box.left,
        height: box.height,
        width: whole ? box.width : null,
        parts,
      }));
  }, whole);
const scrollTo = async (page: Page, top: number) => {
  await page.evaluate((to) => void (document.getElementById("content")!.scrollTop = to), top);
  await frames(page);
};
const past = (page: Page) =>
  page.evaluate(() => {
    const el = document.getElementById("content")!;
    return el.scrollWidth - el.clientWidth;
  });

for (const [width, height, n] of [
  [1440, 900, 2],
  [1280, 800, 2],
  [1024, 768, 2],
  [768, 1024, 1],
] as const)
  test(`${width} px: ${n === 2 ? "the card over the list" : "no place for the card"}, nothing past the page, the foot of the card in sight`, async ({
    page,
  }) => {
    await open(page, MANY, width, height);
    await expect(cols(page)).toHaveAttribute("data-cols", String(n));
    expect(await past(page)).toBeLessThanOrEqual(0);
    if (n === 1) return expect(card(page)).toHaveCount(0);
    await expect(card(page)).toBeHidden();
    const list = (await page.locator(".wl-rows").boundingBox())!;
    await openCard(page);
    expect(await page.locator(".wl-rows").boundingBox()).toEqual(list);
    // Every word and its meaning end before the card.
    const left = (await card(page).boundingBox())!.x;
    const ends = await page
      .locator(".wl-text > *")
      .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().right));
    expect(Math.max(...ends)).toBeLessThanOrEqual(left);
    // At rest and far down the card's foot ends with the window.
    for (const top of [0, 60, 40_000]) {
      await scrollTo(page, top);
      const box = (await card(page).boundingBox())!;
      expect(Math.abs(box.y + box.height - height), `at ${top}`).toBeLessThanOrEqual(1);
    }
    const box = (await card(page).boundingBox())!;
    // At the edge of the page, as wide as in the mock.
    expect(Math.round(box.width)).toBe(Math.round(Math.max(400, width * 0.37)));
    expect(box.x + box.width).toBeCloseTo(width, 0);
  });

test("the list keeps its place when the window's width goes over a border", async ({ page }) => {
  await open(page, MANY);
  await scrollTo(page, 50_000);
  // A word on one line starts at the top edge. A tall row of which 5 px show gets a shorter meaning
  // at another width: then its own top moves while the rows after it keep their places.
  await page.evaluate(() => {
    const el = document.getElementById("content")!;
    const top = el.getBoundingClientRect().top;
    const rows = [...document.querySelectorAll<HTMLElement>(".wl-row")]
      .map((r) => r.getBoundingClientRect())
      .filter((r) => r.top >= top && r.height > 0);
    const line = Math.min(...rows.map((r) => r.height));
    el.scrollTop += rows.find((r) => r.height <= line + 1)!.top - top;
  });
  await frames(page);
  // The word at the top edge, also when only a part of it shows.
  const top = () =>
    page.evaluate(() => {
      const view = document.getElementById("content")!.getBoundingClientRect();
      const at = [...document.querySelectorAll<HTMLElement>(".wl-row")].find(
        (el) => el.getBoundingClientRect().bottom > view.top + 1,
      )!;
      return { key: at.dataset["key"], y: at.getBoundingClientRect().top };
    });
  const before = await top();
  for (const [width, n] of [
    [1280, 2],
    [768, 1],
    [1280, 2],
    [1440, 2],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(cols(page)).toHaveAttribute("data-cols", String(n));
    await frames(page, 12);
    const now = await top();
    expect(now.key, `${width}`).toBe(before.key);
    expect(Math.abs(now.y - before.y), `${width}`).toBeLessThanOrEqual(2);
  }
});

test("the card opens, takes another word and closes, and no row moves", async ({ page }) => {
  await open(page, MANY);
  await scrollTo(page, 50_000);
  const before = await seen(page);
  const closed = await seen(page, true);
  let opened: typeof closed | undefined;
  for (const at of [4, 6]) {
    await page.locator(`[data-key="${before[at]!.key}"] .wl-open`).click();
    await expect(card(page).getByRole("region")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await seen(page)).toEqual(before);
    // Another word on the card moves nothing at all.
    opened ??= await seen(page, true);
    expect(await seen(page, true)).toEqual(opened);
    await expect(page).toHaveURL(/word=/);
  }
  await card(page).getByRole("button", { name: "Close the card" }).click();
  await expect(card(page)).toBeHidden();
  await expect(page).not.toHaveURL(/word=/);
  await expect(page.locator(`[data-key="${before[6]!.key}"] .wl-open`)).toBeFocused();
  expect(await seen(page, true)).toEqual(closed);
});

for (const [width, height] of [
  [1920, 1000],
  [1440, 900],
  [1280, 640],
  [1024, 768],
] as const)
  test(`${width} px: the rows end before the open card, with the state and the level`, async ({
    page,
  }) => {
    await open(page, PAGE, width, height);
    // In the very frame that has the card, so nothing is seen to jump after it.
    const at = await page.evaluate(async () => {
      document.querySelector<HTMLElement>(".wl-row .wl-open")!.click();
      const card = document.querySelector<HTMLElement>(".wp-card")!;
      while (!card.childElementCount) await new Promise((r) => requestAnimationFrame(r));
      const right = (el: Element) => el.getBoundingClientRect().right;
      return {
        card: document.getElementById("content")!.clientWidth - card.offsetWidth,
        page: document.getElementById("content")!.getBoundingClientRect().left,
        rows: [...document.querySelectorAll(".wl-row")].map((row) => {
          const chip = row.querySelector(".wl-state .k-chip")!;
          const level = row.querySelector(".wl-level")!;
          return {
            row: right(row),
            text: Math.max(...[...row.querySelectorAll(".wl-text > *")].map(right)),
            chip: chip.checkVisibility() ? chip.getBoundingClientRect().left : null,
            chipEnd: right(chip),
            level: level.checkVisibility() ? level.getBoundingClientRect().left : null,
            end: right(level),
          };
        }),
      };
    });
    const card = at.page + at.card;
    expect(at.rows.length).toBeGreaterThan(5);
    for (const row of at.rows) {
      expect(row.row).toBeLessThanOrEqual(card - 20);
      expect(row.text).toBeLessThanOrEqual(row.row);
      expect(row.chip).not.toBeNull();
      expect(row.chip!).toBeGreaterThanOrEqual(row.text);
      expect(row.level!).toBeGreaterThanOrEqual(row.chipEnd);
      expect(row.end).toBeLessThanOrEqual(row.row);
    }
    // The states stand under each other.
    expect(new Set(at.rows.map((r) => r.chip && Math.round(r.chip))).size).toBe(1);
  });

test("the list stays where it is when the card is closed far from its row", async ({ page }) => {
  await open(page, MANY);
  await openCard(page, 2);
  await scrollTo(page, 50_000);
  const before = await seen(page);
  await card(page).getByRole("button", { name: "Close the card" }).click();
  await expect(card(page)).toBeHidden();
  await frames(page, 6);
  expect(await seen(page)).toEqual(before);
});

test("the bar of the chosen words and the list's menu work beside the open card", async ({
  page,
}) => {
  await open(page, `${PAGE}&state=decide`, 1024, 768);
  await openCard(page);
  await rows(page).nth(1).getByRole("checkbox").click();
  const bar = page.locator(".k-selectbar");
  const left = (await card(page).boundingBox())!.x;
  for (const button of await bar.getByRole("button").all()) {
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(left);
    expect(box.y + box.height).toBeLessThanOrEqual(768);
  }
  await page.getByRole("button", { name: "Menu of the word list" }).first().click();
  await expect(page.getByRole("menuitem", { name: "Select all" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(card(page)).toBeVisible();
  await bar.getByRole("button", { name: "Add to my words" }).click();
  await expect(bar).toBeHidden();
  await expect(card(page)).toBeVisible();
});

test("12,000 words: J through hundreds, and the chosen row stays in sight", async ({ page }) => {
  await open(page, MANY);
  await openCard(page);
  const at = () => chosen(page).getAttribute("aria-posinset");
  const inSight = async () => {
    await frames(page, 4);
    const box = (await chosen(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height).toBeLessThanOrEqual(901);
  };
  for (let i = 1; i <= 300; i++) {
    await page.keyboard.press("j");
    if (i % 50 === 0) {
      expect(await at()).toBe(String(i + 1));
      await inSight();
    }
  }
  expect(await page.evaluate(() => !!document.activeElement?.closest(".wl-row[data-on]"))).toBe(
    true,
  );
  await expect(card(page)).toContainText("All words, 301 of");
  await expect(card(page).getByRole("heading", { level: 2 }).first()).toBeVisible();
  for (let i = 0; i < 40; i++) await page.keyboard.press("k");
  expect(await at()).toBe("261");
  await inSight();
  // Scrolled away from it, the chosen word is still the one on the card and J goes on from it.
  await scrollTo(page, 300_000);
  expect(await at()).toBe("261");
  await page.keyboard.press("j");
  expect(await at()).toBe("262");
  await inSight();
});

test("I marks the word on the card, the next one opens, Undo brings it back", async ({ page }) => {
  await open(page, `${PAGE}&state=decide`);
  const first = await rows(page).first().getAttribute("data-key");
  const second = await rows(page).nth(1).getAttribute("data-key");
  await openCard(page);
  await expect(card(page).locator('button[data-act="know"]:enabled')).toBeVisible();
  await expect(card(page)).toContainText(/Then .+ opens\./);
  await rows(page).first().getByRole("button").focus();
  await page.keyboard.press("i");
  await expect(chosen(page)).toHaveAttribute("data-key", second!);
  await expect(page.locator(`.wl-row[data-key="${first}"]`)).toHaveCount(0);
  // The focus is on the word that is on the card now.
  await expect(chosen(page).getByRole("button")).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(chosen(page)).toHaveAttribute("data-key", first!);
});

test("200% zoom has the narrower layout, and works with the keys", async ({ page }) => {
  await open(page, PAGE, 720, 450);
  await expect(cols(page)).toHaveAttribute("data-cols", "1");
  expect(await past(page)).toBeLessThanOrEqual(0);
  await rows(page).first().getByRole("button").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("200% text has the narrower layout", async ({ page }) => {
  await open(page, PAGE);
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await page.setViewportSize({ width: 1441, height: 900 });
  await expect(cols(page)).toHaveAttribute("data-cols", "1");
  expect(await past(page)).toBeLessThanOrEqual(0);
});

test("less motion: the card's foot stays at the bottom too", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, MANY);
  await openCard(page);
  await scrollTo(page, 40_000);
  const box = (await card(page).boundingBox())!;
  expect(Math.abs(box.y + box.height - 900)).toBeLessThanOrEqual(1);
});

test("the foot of the card is as high as in the mock, and stands still for words with a card", async ({
  page,
}) => {
  await open(page, `${PAGE}&state=learning`);
  await openCard(page);
  const foot = card(page).locator(".k-card-foot");
  const button = foot.getByRole("button", { name: "I know it" });
  await expect(button).toBeVisible();
  const at = async () => (await foot.boundingBox())!;
  const first = await at();
  // 102 px and the 24 px of room under it.
  expect(first.height).toBeCloseTo(102, 0);
  expect(900 - (first.y + first.height)).toBeCloseTo(24, 0);
  await rows(page).first().locator(".wl-open").focus();
  await page.keyboard.press("j");
  await expect(rows(page).nth(1)).toHaveAttribute("data-on", "");
  await expect(button).toBeVisible();
  expect((await at()).y).toBeCloseTo(first.y, 0);
});

test("768 px: the word's sheet stands beside the rail, at its peek and pulled up", async ({
  page,
}) => {
  await open(page, PAGE, 768, 1024);
  const rail = (await page.locator(".sidebar").boundingBox())!;
  await rows(page).nth(2).locator(".wl-open").click();
  const sheet = page.locator('.k-sheet[data-live="page"][data-state="open"]');
  await expect(sheet).toHaveAttribute("data-size", "peek");
  const beside = async (what: string) => {
    const box = (await page.locator(what).boundingBox())!;
    expect(box.x).toBeCloseTo(rail.x + rail.width, 0);
    expect(box.x + box.width).toBeCloseTo(768, 0);
  };
  await beside(".k-sheet");
  await sheet.getByRole("button", { name: "Word details" }).click();
  await expect(sheet).toHaveAttribute("data-size", "full");
  await beside(".k-sheet");
  await beside(".k-sheet-scrim");
});

test("a chosen row with the focus of the keyboard has one frame", async ({ page }) => {
  await open(page, PAGE);
  await rows(page).first().locator(".wl-open").focus();
  await page.keyboard.press("j");
  await expect(rows(page).nth(1).locator(".wl-open")).toBeFocused();
  const drawn = await rows(page)
    .nth(1)
    .evaluate((row) =>
      [row, row.querySelector(".wl-open")!].map((el) => {
        const s = getComputedStyle(el);
        return [s.outlineStyle, s.boxShadow];
      }),
    );
  expect(drawn).toEqual([
    ["solid", "none"],
    ["none", "none"],
  ]);
});

test("at 1024 px a row is one line too", async ({ page }) => {
  await open(page, PAGE, 1024, 768);
  const off = await rows(page).evaluateAll((all) =>
    all.map((row) => {
      const [word, meaning] = row.querySelector(".wl-text")!.children;
      return word!.getBoundingClientRect().right - meaning!.getBoundingClientRect().left;
    }),
  );
  expect(Math.max(...off)).toBeLessThanOrEqual(0);
});

test("a row is 46 px high, with the word at the middle of its sentence", async ({ page }) => {
  await open(page, PAGE, 1920, 1000);
  await expect(page.locator(".wl-sent mark").first()).toBeVisible();
  const at = await rows(page).evaluateAll((all) =>
    all.map((row) => {
      const column = row.querySelector(".wl-sent")?.getBoundingClientRect();
      const word = row.querySelector(".wl-sent mark")?.getBoundingClientRect();
      return {
        height: row.getBoundingClientRect().height,
        off: column && word ? word.left - (column.left + column.width / 2) : 0,
      };
    }),
  );
  expect(at.length).toBeGreaterThan(10);
  for (const { height, off } of at) {
    expect(height).toBe(46);
    expect(Math.abs(off)).toBeLessThanOrEqual(1);
  }
});

test("with Recall and Decks on, a sentence never cuts off its own word", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren-words-columns", JSON.stringify({ recall: true, decks: true })),
  );
  let shown = 0;
  for (const [width, height] of [
    [1920, 1000],
    [1600, 900],
    [1440, 900],
    [1280, 800],
    [1024, 768],
  ] as const) {
    await open(page, PAGE, width, height);
    await expect(page.locator(".wl-decks").first()).toBeVisible();
    for (let top = 0; top < 15_000; top += 1500) {
      await scrollTo(page, top);
      const cut = await page.locator(".wl-sent:not([data-whole])").evaluateAll((all) =>
        all.flatMap((el) => {
          if (!el.checkVisibility()) return [];
          const word = el.querySelector("mark")!.getBoundingClientRect();
          return [word.right - el.getBoundingClientRect().right];
        }),
      );
      shown += cut.length;
      expect(Math.max(0, ...cut), `${width}`).toBe(0);
    }
  }
  expect(shown).toBeGreaterThan(0);
});

test("at 1280 px the filters, the search and the menu are on one line", async ({ page }) => {
  await open(page, PAGE, 1280, 640);
  await expect(page.locator(".wf-n").first()).toBeVisible();
  const mids = await page
    .locator(".wb-row :is(.k-fchip, .wb-menu, .wf-field, .wm-acts .k-btn)")
    .evaluateAll((all) =>
      all.map((el) => {
        const box = el.getBoundingClientRect();
        return Math.round(box.top + box.height / 2);
      }),
    );
  expect(mids).toHaveLength(11);
  expect(Math.max(...mids) - Math.min(...mids)).toBeLessThanOrEqual(1);
});

test("the names in Levels start under each other", async ({ page }) => {
  await open(page, PAGE);
  await page.getByRole("button", { name: "Levels", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Levels" });
  await expect(menu.locator("button.lv-band").first()).toBeVisible();
  const starts = await menu.locator("button.lv-band, .lv-text").evaluateAll((all) =>
    all.map((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return Math.round(text.getBoundingClientRect().left);
    }),
  );
  expect(new Set(starts).size).toBe(1);
});

test("forced colors: a line between the rows, and the chosen row and view stand out", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await open(page, PAGE);
  const styles = await page.evaluate(() => {
    const of = (sel: string) => getComputedStyle(document.querySelector(sel)!);
    const row = of(".wl-row:not([data-on])");
    const on = of(".wl-row[data-on]");
    return {
      line: [row.borderBottomStyle, row.borderBottomWidth],
      height: document.querySelector(".wl-row:not([data-on])")!.getBoundingClientRect().height,
      frame: [on.outlineStyle, on.outlineWidth],
      view: of(".wb-row .k-fchip[aria-pressed='true']").backgroundColor,
      others: of(".wb-row .k-fchip[aria-pressed='false']").backgroundColor,
    };
  });
  expect(styles).toMatchObject({ line: ["solid", "1px"], height: 46, frame: ["solid", "2px"] });
  expect(styles.view).not.toBe(styles.others);
});

test("Levels and From texts open over the page, and Escape gives the focus back", async ({
  page,
}) => {
  await open(page, PAGE, 1024, 768);
  for (const name of ["Levels", "From texts"]) {
    const button = page.getByRole("button", { name, exact: true });
    await button.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("dialog", { name });
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
  }
});

/** The three things a person does here, on a phone and on a computer. */
for (const phone of [true, false])
  test.describe(phone ? "a phone" : "a computer", () => {
    test.use(
      phone
        ? { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1440, height: 900 } },
    );
    const own = (page: Page) => page.goto("/words?demo&day=normal");
    const cardOf = (page: Page) => (phone ? page.getByRole("dialog") : card(page));
    const press = (page: Page, name: RegExp) => {
      const button = page.getByRole("main").getByRole("button", { name }).first();
      return phone ? button.tap() : button.click();
    };

    test("find a word, learn it, and see it in Learning", async ({ page }) => {
      await own(page);
      await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
      // By its English.
      await page.getByRole("searchbox").fill("to depart");
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page)).toContainText("Met while reading");
      await rows(page).getByRole("button").first().click();
      await cardOf(page)
        .getByRole("button", { name: /^Learn “to depart”/ })
        .click();
      await expect(cardOf(page)).toContainText("Added, new card");
      await expect(cardOf(page).getByRole("button", { name: "Undo" })).toBeFocused();
      if (phone) {
        await page.keyboard.press("Escape");
        await expect(cardOf(page)).toBeHidden();
      }
      await expect(rows(page)).toContainText("Learning");
      await page.getByRole("searchbox").fill("");
      await press(page, /^Learning/);
      // The address loses the search after a pause. The list is then too long to draw this word,
      // so it is looked for in Learning.
      await expect(page).toHaveURL(/state=learning/);
      await expect(page).not.toHaveURL(/[?&]q=/);
      await expect(rows(page).nth(1)).toBeVisible();
      await page.getByRole("searchbox").fill("to depart");
      await expect(rows(page)).toHaveCount(1);
      await expect(page.locator('.wl-row[data-key="vertrekken"]')).toBeVisible();
      await expect(rows(page)).toContainText("Learning");
    });

    test("sort three words and take them back", async ({ page }) => {
      await own(page);
      const left = async () =>
        Number((await page.locator(".word-stack-count").innerText()).replace(/\D/g, ""));
      await page.getByRole("link", { name: /^Sort new words/ }).click();
      // Not the copy that flies off.
      const word = page.getByRole("group", { name: /Swipe right/ }).locator("h2");
      await expect(word).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(".word-stack-count")).toContainText("words to go");
      const start = await left();
      const met: string[] = [];
      for (let n = 1; n <= 3; n++) {
        met.push(await word.innerText());
        // The focus is where the page put it: the arrows work from there.
        if (phone) {
          // The buttons take a press 300 ms after a card has come (the arming rule).
          await page.waitForTimeout(350);
          await press(page, n === 2 ? /^Keep learning/ : /^I know it/);
        } else await page.keyboard.press(n === 2 ? "ArrowLeft" : "ArrowRight");
        await expect(word).not.toHaveText(met.at(-1)!);
        await expect.poll(left).toBe(start - n);
      }
      for (let n = 2; n >= 0; n--) {
        await page.getByRole("button", { name: "Undo" }).click();
        await expect(word).toHaveText(met[n]!);
        await expect.poll(left).toBe(start - n);
      }
      await page.getByRole("main").getByRole("link", { name: "Words" }).click();
      await expect(page.getByRole("link", { name: /^Sort new words/ })).toContainText(`${start} `);
    });

    test("select two words and add them", async ({ page }) => {
      await page.goto("/words?demo&day=normal&state=decide");
      await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
      if (phone) await press(page, /^Select words/);
      const keys: string[] = [];
      for (const at of [0, 1]) {
        keys.push((await rows(page).nth(at).getAttribute("data-key"))!);
        await rows(page).nth(at).getByRole("checkbox").click();
      }
      const bar = page.locator(".k-selectbar");
      await expect(bar).toContainText("2 words to add");
      await bar.getByRole("button", { name: "Add to my words" }).click();
      await expect(page.locator(".k-toast-title", { hasText: "Added 2 words" })).toBeVisible();
      await expect(bar).toBeHidden();
      for (const key of keys)
        await expect(page.locator(`.wl-row[data-key="${key}"]`)).toHaveCount(0);
    });
  });

test("after Add on the card the next word has the focus, and J goes on", async ({ page }) => {
  await open(page, `${PAGE}&state=decide`);
  const second = await rows(page).nth(1).getAttribute("data-key");
  const third = await rows(page).nth(2).getAttribute("data-key");
  await openCard(page);
  await card(page).locator('button[data-act="add"]').click();
  await expect(chosen(page)).toHaveAttribute("data-key", second!);
  await expect(card(page).locator("h2:focus")).toBeVisible();
  await page.keyboard.press("j");
  await expect(chosen(page)).toHaveAttribute("data-key", third!);
});
