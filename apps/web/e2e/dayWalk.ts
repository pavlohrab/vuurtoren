/** What the walks through the whole app share: going to a page, and answering a lesson as a learner does. */
import { type Locator, type Page, expect } from "@playwright/test";

/** Words and their English, as the new-word cards showed them. */
export type Learned = Map<string, string>;

export const lessonEnd = (page: Page) =>
  // The last lesson of a day ends the day, and says that. The first day ends with its words.
  page.getByRole("heading", {
    level: 1,
    name: /( is|^Lesson) done$|^Done for today$|^Your first \d+ words$/,
  });

/** Presses a link of the lesson's end, which takes no press in its first moments. */
export const leaveEnd = (page: Page, name: string | RegExp) => {
  const link = page.getByRole("link", { name });
  return until(
    () => link.click({ timeout: 500 }),
    async () => (await lessonEnd(page).count()) === 0,
  );
};

/** Today's own Continue: flashcards while one is open, and else the lesson. */
export const start = (page: Page) =>
  page.locator(".td-act").getByRole("link", { name: "Continue", exact: true });

/** The bar over the flashcards: how many are done, and of how many. */
export async function bar(page: Page): Promise<[done: number, all: number]> {
  const text = await page.getByRole("progressbar").first().getAttribute("aria-valuetext");
  const [, done, all] = /^(\d+) of (\d+)$/.exec(text ?? "") ?? [];
  return [Number(done), Number(all)];
}

/**
 * Answers flashcards until `count` of them are done, or all up to "Your flashcards are done" (or
 * the end of the day): shows the answer and presses `rate`. A new word takes more than one answer
 * and counts once (307). Returns how many were done.
 */
export async function cards(
  page: Page,
  { count = Infinity, rate = "Good" }: { count?: number; rate?: string } = {},
): Promise<number> {
  const show = page.getByRole("button", { name: /^Show answer/ });
  const grade = page.getByRole("button", { name: new RegExp(`^${rate}`) });
  const end = page.locator(".cs-end, .review-end");
  await expect(show.or(grade).or(end).first()).toBeVisible();
  const [before] = await bar(page);
  const given = async () => (await bar(page))[0] - before;
  while ((await given()) < count) {
    await expect(show.or(grade).or(end).first()).toBeVisible();
    if (await end.isVisible()) break;
    await until(
      () => show.click({ timeout: 500 }),
      () => grade.isVisible(),
    );
    await until(
      () => grade.click({ timeout: 500 }),
      async () => !(await grade.isVisible()),
    );
  }
  return given();
}

/** Does `act` until `then` holds: a question takes no press in its first moments. */
async function until(act: () => Promise<unknown>, then: () => Promise<boolean>): Promise<void> {
  await expect
    .poll(
      async () => {
        if (await then()) return true;
        // It fails when the last press is only now taken: the next look says so.
        await act().catch(() => undefined);
        return then();
      },
      { timeout: 15_000, intervals: [100, 200, 400] },
    )
    .toBe(true);
}

/**
 * Answers right until `count` answers are in (a new word and the pairs count for none), or until the
 * lesson's end. With `keys` only the keyboard is used.
 */
export async function answer(
  page: Page,
  learned: Learned,
  { count = Infinity, keys = false }: { count?: number; keys?: boolean } = {},
): Promise<void> {
  const card = page.locator(".practice-card");
  const ask = card.locator(".ex-ask");
  const foot = page.getByTestId("lesson-foot");
  const strip = page.locator(".k-lesson > .ex-strip");
  for (let given = 0; given < count;) {
    await expect(ask.or(lessonEnd(page))).toHaveCount(1);
    if (await lessonEnd(page).isVisible()) return;
    const task = await ask.innerText();
    const question = await card.innerText();
    // The next card stands there, or the end.
    const gone = async () => !(await card.allInnerTexts()).includes(question);
    if (task === "A new word") {
      const [, word, english] = question.split(/\n+/);
      learned.set(word!, english!);
      const got = foot.getByRole("button", { name: /^Got it/ });
      await until(() => (keys ? page.keyboard.press("Enter") : got.click({ timeout: 500 })), gone);
      continue;
    }
    if (task === "Match the pairs") {
      for (const [word, english] of learned) {
        const nl = card.getByRole("button", { name: word, exact: true });
        const en = card.getByRole("button", { name: english, exact: true });
        if (!(await nl.count())) continue;
        const press = (tile: Locator) =>
          keys ? tile.press("Enter", { timeout: 500 }) : tile.click({ timeout: 500 });
        // Either column can start a pair, so the word has to be chosen before its meaning.
        await until(
          () => press(nl),
          async () => (await nl.getAttribute("aria-pressed")) === "true",
        );
        await press(en);
      }
      const on = foot.getByRole("button", { name: /^Continue/ });
      await expect(on).toBeEnabled();
      await until(
        () => (keys ? page.keyboard.press("Enter") : on.click({ timeout: 500 })),
        async () => !(await ask.allInnerTexts()).includes(task),
      );
      continue;
    }
    // A choice of meanings: the one that the word's card said.
    const word = question.split(/\n+/)[1]!;
    const choices = card.locator(".ex-choice");
    const texts = (await choices.allInnerTexts()).map((t) => t.replace(/^\d\s+/, ""));
    const right = Math.max(0, texts.indexOf(learned.get(word) ?? ""));
    await until(
      () =>
        keys ? page.keyboard.press(String(right + 1)) : choices.nth(right).click({ timeout: 500 }),
      () => strip.isVisible(),
    );
    given += 1;
    const on = page.locator(".ex-continue");
    await until(
      () => (keys ? page.keyboard.press("Enter") : on.click({ timeout: 500 })),
      async () => !(await strip.isVisible()),
    );
  }
}

export const title = (page: Page, name: string) =>
  // Courses has "Beta" in its title.
  page.getByRole("heading", { level: 1, name: new RegExp(`^${name}( Beta)?$`) });

/** Opens a place of the sidebar or the tab bar, or of the sheet of More on a phone. */
export async function go(page: Page, name: string): Promise<void> {
  const link = page.locator(".nav-link:visible, .tabbar a:visible", { hasText: name }).first();
  const more = page.locator(".tabbar").getByRole("button", { name: "More" });
  await expect(link.or(more).first()).toBeVisible();
  if (await link.isVisible()) return link.click();
  await more.click();
  await page.getByRole("dialog", { name: "More" }).getByRole("link", { name }).click();
}
