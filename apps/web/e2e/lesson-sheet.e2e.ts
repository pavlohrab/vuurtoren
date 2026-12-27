/**
 * A lesson on a computer: the question on a sheet over the full width, the answers under its line
 * and the button at the lower right. The button keeps its place under a short and a long result,
 * the question does not move when an answer comes, and nothing has to be scrolled to. A phone has the
 * same sheet and line, over its own answers.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { KINDS, quietVoice } from "./look/lesson.js";
import { demoLesson, takesTaps } from "./motionStills.js";

test.use({ contextOptions: { reducedMotion: "reduce" } });

const measure = (page: Page) =>
  page.evaluate(() => {
    const box = (s: string) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null;
    };
    const room = document.querySelector(".k-lesson-scroll")!;
    return {
      sheet: box(".ex-q"),
      word: box(".ex-prompt"),
      answers: box(".ex-choices"),
      panel: box(".k-lesson > .k-result"),
      button: box(".ex-continue"),
      scrolls: [room.scrollWidth - room.clientWidth, room.scrollHeight - room.clientHeight],
    };
  });

for (const [width, height] of [
  [1440, 900],
  [1280, 640],
  [1024, 768],
] as const)
  test(`${width} x ${height}: an answer moves nothing, and nor does a longer result`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const choice = await demoLesson(page);
    const before = await measure(page);
    expect([before.sheet![0], before.sheet![2]]).toEqual([0, width]);
    expect(before.scrolls).toEqual([0, 0]);
    const tops = await page
      .locator(".ex-choice")
      .evaluateAll((all) => new Set(all.map((el) => el.getBoundingClientRect().top)).size);
    expect(tops, "the answers stand in one row").toBe(1);

    await choice.click();
    await expect(page.locator(".ex-continue")).toBeFocused();
    const after = await measure(page);
    expect(after.word).toEqual(before.word);
    expect(after.answers).toEqual(before.answers);
    expect(after.scrolls).toEqual([0, 0]);

    await page.locator(".k-result-text").evaluate((text) => {
      for (let i = 0; i < 3; i++) {
        const p = document.createElement("p");
        p.textContent = "Een regel die de uitslag langer maakt dan hij meestal is.";
        text.append(p);
      }
    });
    const long = await measure(page);
    expect(long.button).toEqual(after.button);
    expect(long.panel![1], "the answers stay over the panel").toBeGreaterThanOrEqual(
      long.answers![3]!,
    );
    expect(long.scrolls).toEqual([0, 0]);
  });

/** Kinds whose answer is made on the sheet, and what is typed there. Tiles take their numbers. */
const MADE: Record<string, string> = {
  order: "1234",
  fill: "brug",
  dictation: "het huis",
  "hear-order": "1234",
};

for (const [width, height, top] of [
  [1440, 900, 311],
  [1280, 800, 237],
  [1024, 768, 213],
  [1440, 540, 113],
] as const)
  test(`${width} x ${height}: an answer that is typed or built is made on the sheet`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await quietVoice(page);
    await page.goto("/?demo");
    await page.goto("/lesson?demo&day=kinds");
    const ask = page.locator(".practice-card .ex-ask");
    const place = async (l: Locator) => {
      const { x, y } = (await l.boundingBox())!;
      return [x, y].map(Math.round);
    };
    for (const [id, task, pass] of KINDS.slice(0, 8)) {
      await expect(ask).toHaveText(task);
      // It takes no tap in the first moment, and its result none either.
      await page.waitForTimeout(450);
      if (!MADE[id]) {
        await pass(page);
        continue;
      }
      const button = await place(page.locator(".ex-check"));
      expect((await place(ask))[1], task).toBe(top);
      await page.keyboard.type(MADE[id]);
      await expect(page.locator(".ex-q :is(.ex-built, .ex-input)")).toBeVisible();
      expect((await place(ask))[1], `${task}, answered`).toBe(top);
      expect(await place(page.locator(".ex-check"))).toEqual(button);
      expect((await measure(page)).scrolls).toEqual([0, 0]);
      await page.keyboard.press("Enter");
      await expect(page.locator(".ex-continue")).toBeFocused();
      expect(await place(page.locator(".ex-continue"))).toEqual(button);
      await page.waitForTimeout(450);
      await page.locator(".ex-continue").click();
    }
  });

for (const width of [412, 360, 320])
  test(`a phone has the question on the sheet, and an answer moves nothing (${width})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 915 });
    const choice = await demoLesson(page);
    await expect(page.locator(".k-lesson[data-parts], .ex-wire")).toHaveCount(0);
    const before = await measure(page);
    expect([before.sheet![0], before.sheet![2]]).toEqual([0, width]);
    expect(before.word![3]).toBeLessThan(before.sheet![3]!);
    expect(before.answers![1]).toBeGreaterThan(before.sheet![3]!);
    expect(before.scrolls).toEqual([0, 0]);
    await choice.click();
    await expect(page.locator(".ex-continue")).toBeFocused();
    const after = await measure(page);
    for (const part of ["sheet", "word", "answers"] as const)
      expect(after[part], part).toEqual(before[part]);
    expect(after.scrolls).toEqual([0, 0]);
  });

/** How far the page moved for a result before a phone had the sheet (0.5.1), in the demo's lesson. */
for (const [width, height, was] of [
  [360, 640, 63],
  [320, 568, 135],
] as const)
  test(`a low phone moves no more for a result than without the sheet (${width} x ${height})`, async ({
    browser,
  }) => {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
      reducedMotion: "reduce",
    });
    await page.goto("/?demo");
    await page.goto("/lesson?demo&day=kinds");
    const got = page.getByRole("button", { name: /^Got it/ });
    await takesTaps(page, got);
    await got.click();
    await expect(page.locator(".practice-card .ex-ask")).toHaveText("Choose the meaning");
    await page.waitForTimeout(450);
    const room = page.locator(".k-lesson-scroll");
    expect(await room.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    await page.getByRole("button", { name: /bridge/ }).click();
    await expect(page.locator(".ex-continue")).toBeFocused();
    await page.waitForTimeout(300);
    expect(await room.evaluate((el) => el.scrollTop)).toBeLessThanOrEqual(was);
    await page.close();
  });

/** The lesson of short and very long words (`?day=long`), at its `at`th exercise. */
async function longLesson(page: Page, at: number): Promise<void> {
  await page.goto("/?demo");
  await page.goto("/lesson?demo&day=long");
  for (let i = 0; ; i++) {
    await expect(page.getByRole("progressbar").first()).toBeVisible();
    await expect(page.locator(".practice-card .ex-ask")).toHaveText(TASKS[i]!);
    // It takes no tap and no Enter in the first moment.
    await page.waitForTimeout(450);
    if (i === at) return;
    if (TASKS[i] !== "A new word") {
      await page
        .locator(".ex-choice")
        .nth(i === 3 ? 1 : 0)
        .click();
      await page.waitForTimeout(450);
    }
    await page.locator(".k-lesson > :is(.k-lesson-pinned, .k-result) .k-btn--primary").click();
    await expect(page.locator(".k-lesson > .k-result")).toHaveCount(0);
  }
}
const TASKS = [
  "A new word",
  "A new word",
  "Choose the missing word",
  "Choose the Dutch word",
  "Choose the missing word",
  "Choose the Dutch word",
];

/** Whether the line runs through words or a control that it does not join. */
const crosses = (page: Page) =>
  page.evaluate(() => {
    const card = document.querySelector(".ex-card")!;
    const path = card.querySelector<SVGPathElement>(".ex-wire path");
    const length = path?.getAttribute("d") ? path.getTotalLength() : 0;
    const zero = card.querySelector(".ex-wire")!.getBoundingClientRect();
    const boxes = [...card.querySelectorAll(".ex-choice, .ex-say")].map((el) =>
      el.getBoundingClientRect(),
    );
    const words = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(words.currentNode);
      boxes.push(...range.getClientRects());
    }
    const through: number[] = [];
    // The last pixel is the edge of the answer it goes into.
    for (let at = 0; at < length - 1; at++) {
      const p = path!.getPointAtLength(at);
      const [x, y] = [p.x + zero.left, p.y + zero.top];
      if (boxes.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom))
        through.push(at);
    }
    return { length, through: through.length };
  });

for (const [width, height] of [
  [1440, 900],
  [1280, 640],
] as const)
  test(`${width} x ${height}: the green line never runs through words`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await longLesson(page, 2);
    await page.locator(".ex-choice").first().click();
    await expect(page.locator(".ex-continue")).toBeFocused();
    expect(await crosses(page)).toEqual({ length: 0, through: 0 });
  });

test("a word alone keeps its green line", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await (await demoLesson(page)).click();
  await expect(page.locator(".ex-continue")).toBeFocused();
  const line = await crosses(page);
  expect(line.length).toBeGreaterThan(40);
  expect(line.through).toBe(0);
});

test.describe("with movement", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  test("the green line draws in its place, also after the first exercise", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await (await demoLesson(page)).click();
    // As from the second exercise on.
    await page
      .locator(".practice-card")
      .evaluate((card) => card.classList.remove("practice-first"));
    const names = await page
      .locator(".ex-wire")
      .evaluate((wire) =>
        wire.getAnimations({ subtree: true }).map((a) => (a as CSSAnimation).animationName),
      );
    expect(names).not.toContain("practice-in");
  });
});

for (const [width, at, answer] of [
  [1440, 3, "one very long word"],
  [1024, 3, "one very long word"],
  [720, 3, "one very long word"],
  [1024, 4, "two words"],
  [1024, 5, "short words with a speaker"],
] as const)
  test(`${width}: no answer breaks in a word or grows, ${answer}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await longLesson(page, at);
    const sizes = () =>
      page.locator(".ex-choice").evaluateAll((all) =>
        all.map((el) => {
          const text = el.querySelector("[lang], span:not(.ex-mark-place)")!;
          // After the answer each word of a Dutch one has its own element.
          const place = (at: number): [Node, number] => {
            const nodes = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
            let node = nodes.nextNode()!;
            for (; at > node.textContent!.length; node = nodes.nextNode()!)
              at -= node.textContent!.length;
            return [node, at];
          };
          const lines = (from: number, to: number) => {
            const range = document.createRange();
            range.setStart(...place(from));
            range.setEnd(...place(to));
            return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
          };
          const broken = [...text.textContent!.matchAll(/\S+/g)].filter(
            (w) => lines(w.index, w.index + w[0].length) > 1,
          );
          return { broken: broken.length, height: el.getBoundingClientRect().height };
        }),
      );
    const before = await sizes();
    expect(before.map((b) => b.broken)).toEqual([0, 0, 0, 0]);
    await page
      .locator(".ex-choice")
      .nth(at === 3 ? 1 : 0)
      .click();
    await expect(page.locator(".ex-continue")).toBeFocused();
    expect(await sizes()).toEqual(before);
  });

test("1280 x 640: a right answer with a line about its word moves nothing", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await longLesson(page, 2);
  const before = await measure(page);
  await page.locator(".ex-choice").first().click();
  await expect(page.locator(".ex-continue")).toBeFocused();
  await expect(page.locator(".k-result-text")).toContainText("moves up");
  const after = await measure(page);
  expect(after.word).toEqual(before.word);
  expect(after.answers).toEqual(before.answers);
});

test("1024 x 640: answers in two rows keep their place, and so does the question", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await longLesson(page, 5);
  const tops = await page
    .locator(".ex-choice")
    .evaluateAll((all) => new Set(all.map((el) => el.getBoundingClientRect().top)).size);
  expect(tops).toBe(2);
  const before = await measure(page);
  await page.locator(".ex-choice").first().click();
  await expect(page.locator(".ex-continue")).toBeFocused();
  const after = await measure(page);
  expect(after.sheet).toEqual(before.sheet);
  expect(after.word).toEqual(before.word);
  expect(after.answers).toEqual(before.answers);
  expect(after.scrolls).toEqual([0, 0]);
});

test("a very long word in a narrow window breaks with a hyphen", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 768 });
  await longLesson(page, 1);
  await expect(page.locator(".ex-meet-word")).toHaveCSS("hyphens", "auto");
});

for (const [width, height] of [
  [1440, 900],
  [1280, 640],
  [1024, 768],
] as const)
  for (const [at, word] of [
    [0, "a short word without a sentence"],
    [1, "a very long word with a long meaning"],
  ] as const)
    test(`${width} x ${height}: a line from ${word} to its meaning`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await longLesson(page, at);
      const line = await crosses(page);
      expect(line.length).toBeGreaterThan(20);
      expect(line.through).toBe(0);
      expect((await measure(page)).scrolls).toEqual([0, 0]);
      const button = await page.getByRole("button", { name: /Got it/ }).boundingBox();
      expect(button!.y + button!.height).toBeLessThan(height);
    });

test.describe("a new word that slides in", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  test("has its line where the word comes to stand", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await longLesson(page, 1);
    await expect(page.locator(".ex-wire path")).toHaveAttribute("d", /^M140 /);
  });
});

test("a narrow column beside the word panel: the result stands over its button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await demoLesson(page);
  await page.keyboard.press("2");
  // The result takes no tap while it rises.
  await page.waitForTimeout(600);
  await page.locator(".k-result").getByRole("button", { name: "tuin" }).click();
  await expect(page.locator(".inspector-panel:not([inert])")).toBeVisible();
  const text = (await page.locator(".k-result-text").boundingBox())!;
  const button = (await page.locator(".ex-continue").boundingBox())!;
  const column = (await page.locator(".k-lesson").boundingBox())!;
  expect(text.width, "the text has the column").toBeGreaterThan(column.width - 100);
  expect(text.y + text.height).toBeLessThanOrEqual(button.y);
  expect(button.y + button.height).toBeLessThanOrEqual(450);
});
