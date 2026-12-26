/**
 * The word card under a finger, in the element gallery: the sheet up and down, the tabs sideways,
 * the panes' own scroll and Android's Back zone share one card, and each drag is one of them. The
 * touches go through the browser's own input, so it also decides what scrolls.
 */
import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

const LONG = "arbeidsongeschiktheidsverzekeraars";
type Point = [number, number];

const sheet = (page: Page) => page.locator(".k-sheet");
const word = (page: Page, name: string) =>
  page.locator("[data-card-text]").getByRole("button", { name, exact: true });
const tab = (page: Page, name: string) => sheet(page).getByRole("tab", { name });
/** At rest: nothing drives it any more. */
const rests = async (page: Page, size: "peek" | "full") => {
  await expect(page.locator(`.k-sheet[data-size="${size}"]:not([data-moving])`)).toBeVisible();
};
const top = (page: Page) => sheet(page).evaluate((el) => el.getBoundingClientRect().top);
const footEnd = (page: Page) =>
  sheet(page)
    .locator(".k-wc-foot")
    .evaluate((el) => el.getBoundingClientRect().bottom);

async function open(page: Page, name = "woont") {
  await page.goto("/elements?demo");
  const text = page.locator("[data-card-text]");
  const none = page.getByRole("heading", { level: 1 });
  await expect(text.or(none).first()).toBeVisible({ timeout: 20_000 });
  test.skip(
    (await page.locator("[data-gallery]").count()) === 0,
    "the gallery is in a build with VITE_ELEMENTS=1 only",
  );
  await word(page, name).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await word(page, name).click();
}
async function openFull(page: Page) {
  await open(page);
  await rests(page, "peek");
  await page.getByRole("button", { name: "Word details" }).click();
  await rests(page, "full");
}

/** One finger, by the browser's own touch input. */
async function finger(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: Point) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
    });
  let at: Point = [0, 0];
  return {
    down: (p: Point) => send("touchStart", (at = p)),
    /** To a point in steps of about 12 px. */
    async to(p: Point, each?: () => Promise<void>) {
      const from = at;
      const n = Math.max(1, Math.round(Math.hypot(p[0] - from[0], p[1] - from[1]) / 12));
      for (let i = 1; i <= n; i++) {
        at = [from[0] + ((p[0] - from[0]) * i) / n, from[1] + ((p[1] - from[1]) * i) / n];
        await send("touchMove", at);
        await page.waitForTimeout(16);
        await each?.();
      }
    },
    up: () => send("touchEnd"),
  };
}

test.describe("the word card on a phone", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("a finger pulls it up from the peek, and the foot stays at the screen's bottom", async ({
    page,
  }) => {
    await open(page);
    await rests(page, "peek");
    expect(await top(page)).toBeCloseTo(915 - 401, 0);
    const f = await finger(page);
    await f.down([200, 640]);
    await f.to([200, 340], async () => {
      expect(Math.abs((await footEnd(page)) - 915)).toBeLessThan(1);
    });
    await expect(sheet(page)).toHaveAttribute("aria-modal", "true");
    await f.up();
    await rests(page, "full");
    expect(await top(page)).toBeCloseTo(44, 0);
    expect(await footEnd(page)).toBeCloseTo(915, 0);
  });

  test("sideways it changes the tab and never moves the sheet", async ({ page }) => {
    await openFull(page);
    const f = await finger(page);
    await f.down([330, 400]);
    await f.to([290, 402]);
    // Once it is sideways, a finger that turns down still only swipes.
    await f.to([120, 640], async () => {
      await expect(sheet(page)).not.toHaveAttribute("data-moving");
    });
    await f.up();
    await expect(tab(page, "Sentence")).toHaveAttribute("aria-selected", "true");
    await rests(page, "full");
    await expect(page.locator(".k-sheet .k-wc-pane[inert]")).toHaveCount(2);
    expect(await top(page)).toBeCloseTo(44, 0);
  });

  test("the names of the tabs stay whole at 360 px and 200% text", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openFull(page);
    await page.addStyleTag({
      content:
        ':root .k-wc[data-look="0.5"] .k-tabs-list--ruled .k-tabs-trigger { font-size: 30px }',
    });
    const names = await page.locator('.k-sheet [role="tab"]').evaluateAll((tabs) =>
      tabs.map((el) => {
        const text = el.firstChild!;
        // A word on one line has one box.
        const lines = [...text.textContent!.matchAll(/\S+/g)].map((m) => {
          const r = document.createRange();
          r.setStart(text, m.index);
          r.setEnd(text, m.index + m[0].length);
          return r.getClientRects().length;
        });
        return { lines, over: el.scrollWidth - el.clientWidth };
      }),
    );
    expect(names).toEqual([
      { lines: [1], over: 0 },
      { lines: [1], over: 0 },
      { lines: [1, 1], over: 0 },
    ]);
  });

  test("a swipe from the screen's edge is Android's", async ({ page }) => {
    await openFull(page);
    await tab(page, "Sentence").click();
    const f = await finger(page);
    await f.down([10, 400]);
    await f.to([300, 402]);
    await f.up();
    await page.waitForTimeout(400);
    await expect(tab(page, "Sentence")).toHaveAttribute("aria-selected", "true");
    await rests(page, "full");
  });

  test("down from the top of the content it goes to the peek, and back to Word", async ({
    page,
  }) => {
    await openFull(page);
    await tab(page, "Sentence").click();
    const f = await finger(page);
    await f.down([200, 300]);
    await f.to([200, 620]);
    await page.waitForTimeout(120);
    await f.up();
    await rests(page, "peek");
    await expect(sheet(page)).not.toHaveAttribute("aria-modal");
    await expect(page.locator(".k-sheet .k-wc-sentence")).toBeVisible();
  });

  test("down in scrolled content it scrolls, and the sheet stays", async ({ page }) => {
    await openFull(page);
    const pane = page.locator(".k-sheet .k-wc-pane").first();
    await pane.evaluate((el) => (el.scrollTop = 300));
    const f = await finger(page);
    await f.down([200, 300]);
    await f.to([203, 480], async () => {
      await expect(sheet(page)).not.toHaveAttribute("data-moving");
    });
    await f.up();
    expect(await pane.evaluate((el) => el.scrollTop)).toBeLessThan(200);
    await rests(page, "full");
  });

  test("a finger catches it on its way, and a second word and Esc interrupt it", async ({
    page,
  }) => {
    await open(page);
    // Another word while it rises.
    await word(page, "afspraak").click();
    await expect(sheet(page)).toHaveAccessibleName("de afspraak");
    await rests(page, "peek");

    const f = await finger(page);
    await f.down([200, 640]);
    await f.to([200, 340]);
    await f.up();
    await f.down([200, 600]);
    await expect(sheet(page)).toHaveAttribute("data-drag");
    const held = await top(page);
    await page.waitForTimeout(200);
    expect(await top(page)).toBeCloseTo(held, 0);
    await f.up();
    await rests(page, "full");

    await page.getByRole("button", { name: "Show less" }).click();
    await rests(page, "peek");
    await page.getByRole("button", { name: "Word details" }).click();
    await page.waitForTimeout(80);
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    await expect(word(page, "afspraak")).toBeFocused();
  });

  test("at full a drag, the wheel and a tap on the scrim do not reach the text under it", async ({
    page,
  }) => {
    await openFull(page);
    // Another word in the strip over the card. It is hidden from a screen reader, so not by role.
    const under = page.locator("[data-card-text] button", { hasText: /^afspraak$/ });
    await under.evaluate((el) => {
      const over = el.getBoundingClientRect().top - 12;
      for (let box = el.parentElement; box; box = box.parentElement)
        if (/auto|scroll/.test(getComputedStyle(box).overflowY))
          return void (box.scrollTop += over);
      window.scrollBy(0, over);
    });
    const at = (await under.boundingBox())!;
    const [x, y]: Point = [at.x + at.width / 2, at.y + at.height / 2];
    expect(y).toBeLessThan(40);
    const stays = async () => {
      await page.waitForTimeout(300);
      expect((await under.boundingBox())!.y).toBeCloseTo(at.y, 0);
      await expect(sheet(page)).toHaveAccessibleName("wonen");
      await rests(page, "full");
    };

    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 300);
    await stays();
    const f = await finger(page);
    await f.down([x, y]);
    await f.to([x, y + 200]);
    await f.up();
    await stays();

    // The tap closes the card, and the word under it opens none.
    await page.touchscreen.tap(x, y);
    await expect(sheet(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(sheet(page)).toHaveCount(0);
    expect((await under.boundingBox())!.y).toBeCloseTo(at.y, 0);
  });
});

test.describe("a long word", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("a word of 34 letters fits at 320 px, at the peek and at full", async ({ page }) => {
    await open(page, LONG);
    for (const size of ["peek", "full"] as const) {
      await rests(page, size);
      const out = await sheet(page).evaluate((el) =>
        [...el.querySelectorAll(".k-wc-pane:not([inert]) *, .k-wc-foot *")]
          .filter((n) => {
            const r = n.getBoundingClientRect();
            return r.width > 0 && (r.left < 0 || r.right > 320.5 || n.scrollWidth > 320);
          })
          .map((n) => n.className),
      );
      expect(out).toEqual([]);
      const head = (await sheet(page).locator("h2").first().boundingBox())!;
      const play = (await sheet(page).getByRole("button", { name: "Play" }).first().boundingBox())!;
      const close = (await sheet(page).getByRole("button", { name: "Close" }).boundingBox())!;
      expect(head.x + head.width).toBeLessThanOrEqual(play.x);
      expect(play.x + play.width).toBeLessThanOrEqual(close.x);
      if (size === "peek") await page.getByRole("button", { name: "Word details" }).click();
    }
  });
});

test.describe("the word card at the peek", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("the foot is as tall in every state, and the sentence is not cut", async ({ page }) => {
    await open(page);
    await rests(page, "peek");
    const foot = () =>
      sheet(page)
        .locator(".k-wc-foot")
        .evaluate((el) => el.getBoundingClientRect().height);
    const want = await foot();
    const [end, top] = await sheet(page).evaluate((el) => [
      el.querySelector(".k-wc-dutch")!.getBoundingClientRect().bottom,
      el.querySelector(".k-wc-foot")!.getBoundingClientRect().top,
    ]);
    // Its last line's own space may go under the foot.
    expect(end).toBeLessThanOrEqual(top! + 5);
    for (const name of ["A word that loads", "A word that did not load", "afspraak"]) {
      await page.keyboard.press("Escape");
      await expect(sheet(page)).toHaveCount(0);
      await page.getByRole("button", { name, exact: true }).click();
      await rests(page, "peek");
      expect(await foot(), name).toBeCloseTo(want, 0);
    }
  });
});

test.describe("320px with text at 200%", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  test("the low card shows its word unbroken and the meaning's first line", async ({ page }) => {
    await fakeNlp(page);
    await page.goto("/");
    await finishOnboarding(page);
    await page
      .locator(".book > .book-inner .k-tok", { hasText: /^woont$/ })
      .first()
      .tap();
    const card = page.locator('.k-sheet[data-live="page"] .k-wc');
    await expect(card.locator(".card-meaning")).toBeVisible();
    // Text at 200%, as a phone's font setting draws it.
    await page.locator(".k-sheet").evaluate((sheet) => {
      const all = [sheet, ...sheet.querySelectorAll("*")] as HTMLElement[];
      const px = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
      all.forEach((el, k) => (el.style.fontSize = `${px[k]! * 2}px`));
      window.dispatchEvent(new Event("resize"));
    });
    const seen = () =>
      card.evaluate((el) => {
        const word = el.querySelector("h2")!;
        const meaning = el.querySelector(".card-meaning")!;
        const line = parseFloat(getComputedStyle(meaning).lineHeight);
        const r = meaning.getBoundingClientRect();
        // What is on top where the meaning's first line is.
        const at = document.elementFromPoint(r.left + 4, r.top + line / 2);
        const range = document.createRange();
        range.selectNodeContents(word);
        return { wordLines: range.getClientRects().length, meaning: meaning.contains(at) };
      });
    await expect.poll(seen).toEqual({ wordLines: 1, meaning: true });
  });
});

test.describe("the word card with a person's own words", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("Undo after I know it gives the word its color back", async ({ page }) => {
    await fakeNlp(page);
    await page.goto("/");
    await finishOnboarding(page);
    const word = page.locator(".book > .book-inner .k-tok", { hasText: /^straat$/ }).first();
    await word.tap();
    const card = page.locator('.k-sheet[data-live="page"]');
    const know = card.getByRole("button", { name: "I know it", exact: true });
    await expect(know).toBeVisible();
    const before = (await word.getAttribute("data-label"))!;
    await know.tap();
    await expect(word).toHaveAttribute("data-label", "known");
    // A press right after another counts as its double tap and does nothing.
    await page.waitForTimeout(600);
    await card.getByRole("button", { name: "Undo", exact: true }).tap();
    await expect(know).toBeVisible();
    await expect(word).toHaveAttribute("data-label", before);
  });

  test("a word marked known can be learned again after a reload, in a new card's color", async ({
    page,
  }) => {
    await fakeNlp(page);
    await page.goto("/");
    await finishOnboarding(page);
    const word = page.locator(".book > .book-inner .k-tok", { hasText: /^straat$/ }).first();
    await word.tap();
    const card = page.locator('.k-sheet[data-live="page"]');
    const button = (name: string) => card.getByRole("button", { name, exact: true });
    await expect(button("I know it")).toBeVisible();
    const before = (await word.getAttribute("data-label"))!;
    await button("I know it").tap();
    await expect(word).toHaveAttribute("data-label", "known");
    await page.reload();
    await word.tap();
    await expect(button("Learn it again")).toBeEnabled();
    await expect(card.getByText(/, marked by you/)).toBeVisible();
    await button("Learn it again").tap();
    await expect(button("I know it")).toBeVisible();
    await expect(word).toHaveAttribute("data-label", before);
    await page.reload();
    await word.tap();
    await expect(button("I know it")).toBeVisible();
    await expect(word).toHaveAttribute("data-label", before);
  });
});

test.describe("a low word over the phone's home bar", () => {
  test.use({ viewport: { width: 412, height: 842 }, hasTouch: true, isMobile: true });

  for (const bar of [0, 20, 48])
    test(`with a bar of ${bar} px the word stands 24 px over the card`, async ({ page }) => {
      await page.addInitScript((bottom) => {
        (window as { VuurtorenInsets?: { get(): string } }).VuurtorenInsets = {
          get: () => JSON.stringify({ top: 0, right: 0, bottom, left: 0 }),
        };
      }, bar);
      await fakeNlp(page);
      await page.goto("/");
      await finishOnboarding(page);
      const words = page.locator(".book > .book-inner .k-tok");
      await expect(words.first()).toBeVisible();
      // The last word on the screen: the card would stand over it.
      const low = await words.evaluateAll((all) => {
        const ends = all.map((el) => {
          const r = el.getBoundingClientRect();
          const seen = r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
          return seen ? r.bottom : 0;
        });
        return ends.lastIndexOf(Math.max(...ends));
      });
      const word = words.nth(low);
      expect((await word.boundingBox())!.y).toBeGreaterThan(842 - 401);
      await word.tap();
      await rests(page, "peek");
      expect(await top(page)).toBeCloseTo(842 - 401 - bar, 0);
      const gap = async () => {
        const r = (await word.boundingBox())!;
        return Math.round((await top(page)) - r.y - r.height);
      };
      await expect.poll(gap).toBe(24);
    });
});
