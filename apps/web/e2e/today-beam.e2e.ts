/** The beam after a lesson: it plays once, nothing under a finger moves, and a tap ends it. */
import { start } from "./dayWalk.js";
import { type Page, expect, test } from "@playwright/test";

const back = (page: Page) => page.getByRole("link", { name: /^(Stop here|Back to Today)/ });

/** Counts what plays on the beam, and where the button of the card stands meanwhile. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const w = window as { played?: string[]; places?: number[] };
    w.played = [];
    w.places = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...a) {
      if (this.closest(".td-page")) w.played!.push(String(this.className));
      return animate.apply(this, a);
    };
    const look = () => {
      const at = document
        .querySelector(".td-plate:not([aria-busy]) .td-act")
        ?.getBoundingClientRect().top;
      if (at !== undefined && w.places!.at(-1) !== Math.round(at)) w.places!.push(Math.round(at));
      requestAnimationFrame(look);
    };
    look();
  });
const fills = (page: Page) =>
  page.evaluate(
    () =>
      (window as { played?: string[] }).played!.filter((name) => name === "td-beam-fill").length,
  );

/** Does the lesson of the demo, which has one exercise, up to its end. */
async function lesson(page: Page) {
  await start(page).click();
  const finish = page.getByRole("button", { name: /^Finish/ });
  // A question and its panel take no tap in their first moment.
  await expect(async () => {
    if (!(await finish.isVisible()))
      await page.getByRole("button", { name: /sister/ }).click({ timeout: 500 });
    await expect(finish).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(async () => {
    if (await finish.isVisible()) await finish.click({ timeout: 500 });
    await expect(back(page)).toBeVisible({ timeout: 500 });
  }).toPass();
  // The end of a lesson takes no tap in its first moment either.
  await page.waitForTimeout(450);
}

for (const viewport of [
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport });

    test("plays once, moves nothing, and not after a new start or on a visit", async ({ page }) => {
      await watch(page);
      await page.goto("/?demo&day=walk");
      await lesson(page);
      await page.evaluate(() => void ((window as { places?: number[] }).places = []));
      await back(page).click();
      // The first of the four lessons has 18 of the 40 exercises.
      await expect(page.getByRole("button", { name: "18 of 40 done" })).toBeVisible();
      await expect.poll(() => fills(page)).toBe(1);
      await expect(page.locator(".td-ghost, .td-beam-glow")).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as { places?: number[] }).places!.length),
        "the places of the button",
      ).toBe(1);
      await start(page).click();
      await page.getByRole("button", { name: "Close the lesson" }).click();
      await expect(start(page)).toBeVisible();
      expect(await fills(page)).toBe(1);
      // The demo's address again: the tab is the same, and the app starts anew.
      await page.goto("/?demo&day=walkend");
      await expect(start(page)).toBeVisible();
      expect(await fills(page)).toBe(0);
    });
  });
}

test("Continue can be pressed while it plays", async ({ page }) => {
  await page.goto("/?demo&day=walk");
  await lesson(page);
  await back(page).click();
  await start(page).click();
  await expect(page).toHaveURL(/\/lesson/);
});

/** A real press where the button is, without Playwright's wait until it takes one. */
for (const touch of [false, true])
  for (const [name, day] of [
    ["Continue", "walk"],
    ["Learn 10 more new words", "walkend"],
  ] as const)
    test.describe(`a ${touch ? "touch" : "mouse"} press on ${name}`, () => {
      test.use({ viewport: { width: 412, height: 915 }, hasTouch: touch });
      for (const ms of [0, 20, 60, 120])
        test(`${ms} ms after Today came back opens one lesson`, async ({ page }) => {
          await page.goto(`/?demo&day=${day}`);
          await lesson(page);
          const at = page.evaluate(
            (name) =>
              new Promise<{ x: number; y: number }>((done) => {
                const look = () => {
                  const el = [
                    ...document.querySelectorAll(".td-plate .td-act :is(a, button)"),
                  ].find((e) => e.textContent?.startsWith(name));
                  if (!el) return void requestAnimationFrame(look);
                  const r = el.getBoundingClientRect();
                  done({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
                };
                look();
              }),
            name,
          );
          await back(page).click();
          const { x, y } = await at;
          await page.waitForTimeout(ms);
          if (touch) await page.touchscreen.tap(x, y);
          else await page.mouse.click(x, y);
          // New words after the list are flashcards (244).
          await expect(page).toHaveURL(day === "walk" ? /\/lesson/ : /\/review\?more=new/);
        });
    });

for (const [width, day] of [
  [360, "walkend"],
  [412, "walk"],
  [412, "walkend"],
  [600, "walk"],
] as const)
  test(`the end of a lesson at ${width} px (${day}): a key's name never breaks`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 915 });
    await page.goto(`/?demo&day=${day}`);
    await lesson(page);
    const lines = await page.locator(".ld-acts > .k-btn").evaluateAll((buttons) =>
      buttons.map((button) => {
        // The lines of the button's words and of its key, each by itself.
        const lines = (node: Node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        };
        const key = button.querySelector("kbd");
        const words = [...button.childNodes].filter(
          (n) => n.nodeType === 3 && n.textContent!.trim(),
        );
        return [Math.max(...words.map(lines)), key?.offsetParent ? lines(key) : 0];
      }),
    );
    expect(lines.length).toBeGreaterThan(0);
    // A key stands only in one line with its words. Without it, two words can take two lines.
    for (const [words, key] of lines) {
      expect(key).toBeLessThanOrEqual(1);
      expect(words).toBeLessThanOrEqual(key ? 1 : 2);
    }
    // Where there is room, the key stands.
    if (width === 600) await expect(page.locator(".ld-acts kbd").first()).toBeVisible();
  });

test("a tap ends it in its last state", async ({ page }) => {
  await page.goto("/?demo&day=walklit");
  await lesson(page);
  await back(page).click();
  await page.locator(".td-ghost").first().waitFor({ state: "attached" });
  await page.getByRole("heading", { name: "Done for today" }).click();
  await expect(page.locator(".td-ghost, .td-beam-glow, .td-spark")).toHaveCount(0);
  const left = await page.locator(".td-plate").evaluate((e) => {
    const moving = e.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
    return moving.map((a) => (a as CSSAnimation).animationName ?? "one");
  });
  expect(left).toEqual([]);
});

test("with less motion the piece fades and nothing moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watch(page);
  await page.goto("/?demo&day=walkend");
  await lesson(page);
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Done for today" })).toBeVisible();
  expect(await page.evaluate(() => (window as { played?: string[] }).played)).toEqual([
    "td-beam-fill",
  ]);
});

test.describe("the postcard", () => {
  test.use({ viewport: { width: 412, height: 915 } });
  const card = (page: Page) => page.getByRole("region", { name: "Your week in Dutch" });
  const open = async (page: Page, day = "monday") => {
    await page.addInitScript(() => localStorage.setItem("vuurtoren.note050", "seen"));
    await page.goto(`/?demo&day=${day}`);
    await expect(card(page)).toBeVisible();
  };

  test("turns over with a hidden side that Tab does not reach, closes, and is gone", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Turn the card" }).press("Enter");
    const back = page.getByRole("button", { name: "Turn it back" });
    await expect(back).toBeFocused();
    // Playwright's roles do not know inert: that Tab leaves the card says it.
    await expect(page.locator(".pc-front")).toHaveAttribute("inert");
    await page.keyboard.press("Tab");
    await expect(start(page)).toBeFocused();
    const close = page.locator(".pc-back").getByRole("button", { name: "Close the postcard" });
    // Measured once the card lies still: while it turns, the button is seen from the side.
    await expect
      .poll(async () => {
        const box = (await close.boundingBox())!;
        return Math.min(box.width, box.height);
      })
      .toBeGreaterThanOrEqual(43.9);
    await close.click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeFocused();
    await page.goto("/?demo&day=monday");
    await expect(start(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test("a tap while the page closes the gap reaches its button", async ({ page }) => {
    await open(page, "mondayplain");
    await page.getByRole("button", { name: "Close the postcard" }).click();
    await start(page).click();
    await expect(page).toHaveURL(/\/review/);
  });

  test("a tap halfway through the closing counts on what is under the finger", async ({ page }) => {
    await open(page, "mondayplain");
    const slow = await page.context().newCDPSession(page);
    await slow.send("Animation.enable");
    await slow.send("Animation.setPlaybackRate", { playbackRate: 0.02 });
    await page.getByRole("button", { name: "Close the postcard" }).click();
    await page.waitForTimeout(1500);
    // Playwright's own click waits until the button stands still.
    const box = (await start(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 60 });
    await expect(page).toHaveURL(/\/review/);
  });

  for (const [name, size] of [
    ["360 px", { width: 360, height: 740 }],
    ["a phone on its side", { width: 740, height: 360 }],
  ] as const)
    test(`fits at 200% text on ${name}`, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page);
      await page.addStyleTag({ content: "html { font-size: 200% }" });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
      const cut = await card(page).evaluate((e) =>
        [...e.querySelectorAll("li, p, h2, button")]
          .filter((x) => x.textContent && x.scrollWidth > x.clientWidth + 1)
          .map((x) => x.textContent),
      );
      expect(cut).toEqual([]);
    });

  test("with less motion it fades and does not turn", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page);
    await page.getByRole("button", { name: "Turn the card" }).click();
    await expect(page.getByText("A sentence you read this week")).toBeVisible();
    await expect(page.locator(".pc-back")).toHaveCSS("transform", "none");
    await expect(page.locator(".pc-front")).toHaveCSS("opacity", "0");
  });
});
