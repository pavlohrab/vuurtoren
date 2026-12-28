/**
 * A whole day over the real services and a real database, on a phone: the flashcards, their end, the
 * lesson with sentences and grammar, and the end of the day (300, 303), with a reload in the middle.
 * The second one mixes flashcards and exercises (304). Every server is faked.
 */
import { type Page, expect, test } from "@playwright/test";
import type { Exercise } from "@app/core";
import type { AppServices, Settings } from "../src/services/types.js";
import { bar, cards, start as todays } from "./dayWalk.js";
import { prepare } from "./dbWorker.js";
import { answerQuestions, passIntro } from "./onboarding.js";

test.use({ viewport: { width: 412, height: 915 } });
test.setTimeout(240_000);
test.describe.configure({ mode: "parallel" });

interface TestWindow {
  __vuurtoren: { services: AppServices };
  /** The exercises of the lesson that was opened last. */
  lesson: Exercise[];
  dbWorker: Worker;
}

/** The app's services for the test, a clock that `setDay` moves on, and a server with sentences. */
async function start(page: Page): Promise<void> {
  await prepare(page);
  await page.route("**/nlp/sentences", (route) => {
    const { lemmas } = route.request().postDataJSON() as { lemmas: string[] };
    const of = (l: string) => ({
      ...{ text: `Wij zien ${l} niet.`, translation: `We do not see ${l}.`, source: "tatoeba" },
      target: [9, 9 + l.length],
    });
    return route.fulfill({ json: Object.fromEntries(lemmas.map((l) => [l, [of(l)]])) });
  });
  await page.route("**/nlp/grammar/examples*", (route) => {
    const things = [
      "boot",
      "fiets",
      "brug",
      "jas",
      "kamer",
      "tafel",
      "deur",
      "stoel",
      "tuin",
      "bus",
    ];
    const examples = things.map((w) => ({
      ...{ text: `Ik zie de ${w} niet.`, translation: `I do not see the ${w}.`, note: "" },
      ...{ marks: [[10 + w.length + 1, 10 + w.length + 5]], source: "tatoeba" },
    }));
    return route.fulfill({ json: examples });
  });
  await page.addInitScript(() => {
    const w = window as unknown as TestWindow;
    (globalThis as { __vuurtorenTiming?: boolean }).__vuurtorenTiming = true;
    let made: TestWindow["__vuurtoren"];
    Object.defineProperty(w, "__vuurtoren", {
      get: () => made,
      set: (to: TestWindow["__vuurtoren"]) => {
        made = to;
        const { services } = to;
        const real = services.startToday.bind(services);
        services.startToday = async (o) => {
          const day = await real(o);
          w.lesson = day?.exercises ?? [];
          return day;
        };
      },
    });
    const now = Date.now.bind(Date);
    const ahead = () => Number(sessionStorage.getItem("daysAhead") ?? 0) * 86_400_000;
    window.Date = class extends Date {
      constructor(...a: [] | [number]) {
        if (a.length > 0) super(...(a as [number]));
        else super(now() + ahead());
      }
      static override now = () => now() + ahead();
    } as DateConstructor;
  });
  await page.goto("/");
  await passIntro(page);
  await answerQuestions(page);
  await expect(heading(page, "Today")).toBeVisible();
}

const setDay = (page: Page, n: number) =>
  page.evaluate((days) => sessionStorage.setItem("daysAhead", String(days)), n);

/**
 * `days` days on which `cards` flashcards of the list are answered with Good, without the screens,
 * and the day after them with these settings. The words around the fake sentences are known.
 */
async function after(
  page: Page,
  { days, cards, settings }: { days: number; cards: number; settings: Partial<Settings> },
): Promise<void> {
  for (let day = 0; day < days; day++) {
    await setDay(page, day);
    await page.evaluate(async (most) => {
      const { services } = (window as unknown as TestWindow).__vuurtoren;
      await services.today();
      const { cards } = await services.reviewQueue();
      for (const c of cards.slice(0, most)) {
        await services.answerReview(c.cardId, 3, 4000);
        // The second Good of a new word ends its learning steps.
        if (c.returns?.[3]) await services.answerReview(c.cardId, 3, 4000);
      }
    }, cards);
  }
  await page.evaluate(async (to) => {
    const { services } = (window as unknown as TestWindow).__vuurtoren;
    for (const key of ["wij", "zien", "niet"]) await services.setWordState(key, "known");
    await services.saveSettings(to);
  }, settings);
  await setDay(page, days);
  await page.goto("/");
  await expect(heading(page, "Today")).toBeVisible();
}

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { level: 1, name });
/** The numbers of the day as the services have them. */
const dayNow = (page: Page) =>
  page.evaluate(async () => {
    const v = (await (window as unknown as TestWindow).__vuurtoren.services.today())!;
    const parts = v.parts.map(({ kind, round, done, total }) => ({ kind, round, done, total }));
    return { parts, finished: v.progress.finished };
  });
/** When the cards that were answered before today come again, by card. */
const dates = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown>((done) => {
        const { dbWorker } = window as unknown as TestWindow;
        const answered = (ev: MessageEvent<{ id: number; result: unknown }>) => {
          if (ev.data.id !== -21) return;
          dbWorker.removeEventListener("message", answered);
          done(ev.data.result);
        };
        dbWorker.addEventListener("message", answered);
        const sql = "SELECT id, schedule FROM native_cards WHERE schedule IS NOT NULL ORDER BY id";
        dbWorker.postMessage({ id: -21, op: "exec", sql, params: [] });
      }),
  );
/** Does `act` until `then` holds: a card takes no press in its first moments. */
const until = (act: () => Promise<unknown>, then: () => Promise<void>) =>
  expect(async () => {
    await act().catch(() => undefined);
    await then();
  }).toPass({ timeout: 15_000, intervals: [50, 100, 200] });

/** Answers flashcards with the keys until `count` are done, or all; a new word takes two Goods. */
async function review(page: Page, count = Infinity): Promise<number> {
  const show = page.getByRole("button", { name: /^Show answer/ });
  const good = page.getByRole("button", { name: /^Good/ });
  await expect(show.or(page.locator(".cs-end"))).toBeVisible();
  const [before] = await bar(page);
  const done = async () => (await bar(page))[0] - before;
  while ((await done()) < count) {
    await expect(show.or(page.locator(".cs-end"))).toBeVisible();
    if (!(await show.isVisible())) break;
    await page.keyboard.press("Space");
    await expect(good).toBeVisible();
    await page.keyboard.press("3");
    await expect(good).toBeHidden();
  }
  return done();
}

/** Answers `count` exercises of the open lesson right, or all of them. */
async function answer(page: Page, count = Infinity): Promise<Exercise[]> {
  const card = page.locator(".practice-card");
  const strip = page.locator(".k-lesson > .ex-strip");
  await expect(card).toBeVisible();
  const lesson = await page.evaluate(() => (window as unknown as TestWindow).lesson);
  const asked = lesson.slice(0, count);
  for (const e of asked) {
    const field = card.locator("input, textarea");
    const choice = card.locator(".ex-choice");
    const pieces = card.locator(".ex-pieces button:not([disabled])");
    await expect(field.or(choice).or(pieces).first()).toBeVisible();
    const said = () => expect(strip).toBeVisible({ timeout: 500 });
    if (await field.count()) {
      await field.fill(e.answer);
      await until(() => page.keyboard.press("Enter"), said);
    } else if (await choice.count()) {
      const right = choice.filter({ hasText: new RegExp(`^\\d*${e.answer}$`) });
      await until(() => right.click({ timeout: 500 }), said);
    } else {
      for (const word of e.answer.replace(/[.?!]$/, "").split(" ")) {
        const left = await pieces.count();
        const piece = pieces.filter({ hasText: new RegExp(`^\\d*${word}$`, "i") }).first();
        // Pressed again only when nothing was taken: twice would take another piece.
        await until(
          async () => {
            if ((await pieces.count()) === left) await piece.click({ timeout: 500 });
          },
          () => expect(pieces).toHaveCount(left - 1, { timeout: 500 }),
        );
      }
      await until(() => page.getByRole("button", { name: /^Check/ }).click({ timeout: 500 }), said);
    }
    await until(
      () => page.keyboard.press("Enter"),
      () => expect(strip).toBeHidden({ timeout: 300 }),
    );
  }
  return asked;
}

/** Presses Continue at the end of a part, which takes no press in its first moments. */
const goOn = (page: Page) =>
  until(
    () =>
      page
        .locator(".ld-acts")
        .locator("a, button")
        .filter({ hasText: /^(Continue|Next lesson)/ })
        .click({ timeout: 300 }),
    () => expect(page.locator(".ld-acts")).toHaveCount(0, { timeout: 300 }),
  );

/** The end of a part, or of the day. */
const atEnd = (page: Page, name: string | RegExp) =>
  expect(heading(page, name)).toBeVisible({ timeout: 20_000 });

test("a first day of 10 flashcards, and two days on: Stop here, a reload, the lesson", async ({
  page,
}) => {
  await start(page);
  await todays(page).click();
  expect(await cards(page)).toBe(10);
  await atEnd(page, "Your first 10 words");
  await page.evaluate(async () => {
    const { services } = (window as unknown as TestWindow).__vuurtoren;
    for (const key of ["wij", "zien", "niet"]) await services.setWordState(key, "known");
  });
  await setDay(page, 2);
  await page.goto("/");
  await todays(page).click();
  // The second day on which these words are remembered: they can have a sentence today.
  expect(await cards(page)).toBeGreaterThanOrEqual(10);
  await atEnd(page, "Your flashcards are done");
  const before = await dates(page);
  // The end takes no press in its first moments.
  await until(
    () => page.getByRole("link", { name: "Stop here" }).click({ timeout: 300 }),
    () => expect(heading(page, "Today")).toBeVisible({ timeout: 300 }),
  );
  await page.reload();
  await todays(page).click();
  await expect(page).toHaveURL(/\/lesson/);
  const asked = await answer(page);
  expect(asked.flatMap((e) => e.planRefs ?? []).some((r) => r.startsWith("s:"))).toBe(true);
  await atEnd(page, "Done for today");
  expect((await dayNow(page)).finished).toBe(true);
  // No sentence moved a flashcard.
  expect(await dates(page)).toEqual(before);
});

test("the flashcards, then the lessons, with a reload in each", async ({ page }) => {
  await start(page);
  await after(page, { days: 4, cards: 8, settings: { minutesPerDay: 10, lessonSize: 5 } });
  const { parts } = await dayNow(page);
  expect(parts[0]!.kind).toBe("cards");
  expect(parts.slice(1).every((p) => p.kind === "lesson")).toBe(true);
  await expect(page.getByText(/cards? that (is|are) due and \d+ new words/)).toBeVisible();
  await page.getByRole("link", { name: "Continue", exact: true }).click();

  const { total } = parts[0]!;
  await review(page, 4);
  await expect.poll(() => bar(page)).toEqual([4, total]);
  await page.reload();
  await expect.poll(() => bar(page)).toEqual([4, total]);
  expect(await review(page)).toBe(total - 4);
  await atEnd(page, "Your flashcards are done");
  await expect(page.getByRole("link", { name: "Stop here" })).toBeVisible();

  // From here on no answer changes when a flashcard comes again (300).
  const before = await dates(page);
  await goOn(page);
  await expect(page).toHaveURL(/\/lesson/);
  const lessons: string[] = [];
  for (let n = 1; n < parts.length; n++) {
    let asked = 0;
    if (n === 1) {
      asked += (await answer(page, 2)).length;
      await page.reload();
    }
    const rest = await answer(page);
    asked += rest.length;
    lessons.push(...rest.flatMap((e) => e.planRefs ?? []));
    expect(asked).toBe(parts[n]!.total);
    await atEnd(page, n < parts.length - 1 ? /^Lesson \d of \d is done$/ : "Done for today");
    if (n < parts.length - 1) await goOn(page);
  }
  expect(lessons.some((r) => r.startsWith("s:"))).toBe(true);
  expect(lessons.some((r) => r.startsWith("g:"))).toBe(true);
  expect(await dates(page)).toEqual(before);
  expect((await dayNow(page)).finished).toBe(true);
  await page.goto("/");
  await expect(page.getByText(new RegExp(`^${total} flashcards, `)).first()).toBeVisible();
});

test("rounds of flashcards and exercises, with a reload in the second", async ({ page }) => {
  await start(page);
  const settings = { minutesPerDay: 45, lessonSize: 5, mixRounds: true } as const;
  await after(page, { days: 4, cards: 8, settings });
  const { parts } = await dayNow(page);
  // Two rounds of cards with a lesson after each; what is left comes in lessons at the end.
  const order = parts.map((p) => `${p.kind} ${p.round}`);
  expect(order.slice(0, 4)).toEqual(["cards 1", "lesson 1", "cards 2", "lesson 2"]);
  await page.getByRole("link", { name: "Continue", exact: true }).click();
  for (const [i, part] of parts.slice(0, 4).entries()) {
    await expect(page).toHaveURL(part.kind === "cards" ? /\/review/ : /\/lesson/);
    if (part.kind === "cards") {
      // In the second round the page is loaded again halfway.
      const first = i === 2 ? await review(page, 3) : 0;
      if (first > 0) await page.reload();
      expect(first + (await review(page))).toBe(part.total);
    } else expect(await answer(page)).toHaveLength(part.total);
    await expect(page.locator(".ld-acts")).toBeVisible();
    if (i < 3) await goOn(page);
  }
  // The lessons that are left have no cards before them: the first test plays those to the end.
  await expect(page.getByText(/^Next is lesson 3, with /)).toBeVisible();
  const now = await dayNow(page);
  expect(now.parts.map((p) => p.done)).toEqual(parts.map((p, i) => (i < 4 ? p.total : 0)));
  expect(now.finished).toBe(false);
});
