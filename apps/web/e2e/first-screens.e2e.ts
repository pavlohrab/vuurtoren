/**
 * A person's day, from Today through the lessons to the end of the list: what each page says after
 * the last one, also after a reload, with the keyboard alone, without a network and with Anki.
 */
import { type Page, expect, test } from "@playwright/test";
import { type Learned, answer, go, leaveEnd, lessonEnd, title } from "./dayWalk.js";
import { fakeNlp } from "./fakeNlp.js";
import { answerQuestions, passIntro } from "./onboarding.js";

const start = (page: Page) => page.getByRole("link", { name: "Start lesson" });

/** The demo's ten words after its list. */
const TEN_MORE = [
  ["de buurvrouw", "neighbour (f.)"],
  ["blaffen", "to bark"],
  ["langskomen", "to come by"],
  ["de wind", "wind"],
  ["grijs", "grey"],
  ["de weerman", "weatherman"],
  ["grappig", "funny"],
  ["regenen", "to rain"],
  ["de lucht", "sky, air"],
  ["vers", "fresh"],
] as const;

for (const [width, height] of [
  [412, 915],
  [1440, 900],
] as const) {
  test.describe(`${width} px`, () => {
    const phone = width < 600;
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });

    test("a new person's first day: left after six, gone on with after a reload, done", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await fakeNlp(page);
      await page.goto("/");
      await passIntro(page);
      await answerQuestions(page);
      await start(page).click();
      const learned: Learned = new Map();
      await answer(page, learned, { count: 6 });
      await page.getByRole("button", { name: "Close the lesson" }).click();
      const stopped = page.getByText("You stopped after 6 of 10");
      await expect(title(page, "Today")).toBeVisible();
      await expect(stopped).toBeVisible();
      await page.reload();
      await expect(stopped).toBeVisible();
      await page.getByRole("link", { name: "Go on", exact: true }).click();
      await answer(page, learned);
      await expect(lessonEnd(page)).toBeFocused();
      await leaveEnd(page, "Back to Today");

      // The day is done, and Practice has the same number.
      const today = page.locator("#content");
      const done = page.getByRole("button", { name: "10 of 10 done" });
      await expect(today.getByText("Done for today")).toBeVisible();
      await expect(done).toBeVisible();
      await go(page, "Practice");
      await expect(title(page, "Practice")).toBeVisible();
      await expect(today).toContainText("10 of 10 done");
      await page.goBack();
      await expect(title(page, "Today")).toBeVisible();

      // Ten more are offered, and the first is one that the list did not have.
      await page.getByRole("link", { name: "Learn 10 more new words" }).click();
      await expect(page.locator(".practice-card .ex-ask")).toHaveText("A new word");
      const word = (await page.locator(".practice-card").innerText()).split(/\n+/)[1]!;
      expect(learned.size).toBe(10);
      expect([...learned.keys()]).not.toContain(word);
    });

    test("ten more words after the day's list, once", async ({ page }) => {
      await page.goto("/?demo&day=clear");
      await page.getByRole("link", { name: "Learn 10 more new words" }).click();
      await answer(page, new Map(TEN_MORE));
      await expect(lessonEnd(page)).toBeFocused();
      await expect(page.getByText("10 of 10 correct.")).toBeVisible();
      await leaveEnd(page, "Back to Today");
      await expect(page.getByRole("button", { name: "40 of 40 done" })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Learn \d+ more/ })).toHaveCount(0);
    });

    test("a day of four lessons, one after the other", async ({ page }) => {
      await page.goto("/?demo&day=walk");
      await start(page).click();
      for (let n = 1; n <= 4; n++) {
        await answer(page, new Map());
        await expect(lessonEnd(page)).toHaveText(`Lesson ${n} of 4 is done`);
        await expect(lessonEnd(page)).toBeFocused();
        if (n < 4) await leaveEnd(page, /^Next lesson/);
      }
      await leaveEnd(page, "Back to Today");
      await expect(page.locator("#content").getByText("Done for today")).toBeVisible();
      await expect(page.getByRole("button", { name: "40 of 40 done" })).toBeVisible();
      await go(page, "Practice");
      await expect(title(page, "Practice")).toBeVisible();
      await expect(page.locator("#content")).toContainText("40 of 40 done");
    });

    test("Back on every page leads to the page before it", async ({ page }) => {
      await page.goto("/?demo&day=normal");
      const back = async (to: string) => {
        await page.goBack();
        await expect(title(page, to)).toBeVisible();
      };
      await expect(start(page)).toBeVisible();
      for (const name of ["Library", "Words", "Practice", "Grammar", "Exam", "Courses"]) {
        await go(page, name);
        await expect(title(page, name)).toBeVisible();
        await back("Today");
      }
      await page
        .getByRole("link", { name: /Open Progress$/ })
        .first()
        .click();
      await expect(title(page, "Progress")).toBeVisible();
      await back("Today");
      await start(page).click();
      await expect(page.locator(".practice-card")).toBeVisible();
      await back("Today");
      await page.locator(".td-reading .cr-go").click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await back("Today");
    });
  });
}

test("the day with the keyboard alone", async ({ page }) => {
  const press = async (name: string | RegExp) => {
    const link = page.getByRole("link", { name });
    await expect(link).toBeVisible();
    await expect
      .poll(
        async () => {
          if (await link.evaluate((el) => el === document.activeElement)) return true;
          await page.keyboard.press("Tab");
          return false;
        },
        { intervals: [20], timeout: 20_000 },
      )
      .toBe(true);
    await page.keyboard.press("Enter");
  };
  await page.goto("/?demo&day=walk");
  await press("Start lesson");
  for (let n = 1; n <= 4; n++) {
    await answer(page, new Map(), { keys: true });
    await expect(lessonEnd(page)).toHaveText(`Lesson ${n} of 4 is done`);
    await expect(lessonEnd(page)).toBeFocused();
    // The end takes no press in its first moments, which could still be the last Continue.
    await expect(async () => {
      await press(n < 4 ? /^Next lesson/ : "Back to Today");
      await expect(lessonEnd(page)).toHaveCount(0, { timeout: 500 });
    }).toPass({ timeout: 10_000, intervals: [100] });
  }
  await expect(page.locator("#content").getByText("Done for today")).toBeVisible();
  await press("Practice");
  await expect(page.locator("#content")).toContainText("40 of 40 done");
});

test("offline after the first load: a lesson, and its answers after a new start", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await passIntro(page);
  await answerQuestions(page);
  await expect(start(page)).toBeVisible();
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await context.setOffline(true);
  await page.goto("/");
  await start(page).click();
  const learned: Learned = new Map();
  await answer(page, learned, { count: 1 });
  await page.getByRole("button", { name: "Close the lesson" }).click();
  await expect(page.getByText("You stopped after 1 of 10")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "Go on", exact: true }).click();
  await answer(page, learned, { count: 1 });
  await page.getByRole("button", { name: "Close the lesson" }).click();
  await expect(page.getByText("You stopped after 2 of 10")).toBeVisible();
});

test("with the words in Anki: the text first, no lesson and no Review", async ({ page }) => {
  await page.goto("/?demo&day=anki");
  await expect(page.locator("#content h2").first()).toHaveText("Continue reading");
  await expect(page.locator(".td-reading").getByRole("link", { name: "Continue" })).toHaveClass(
    /k-btn--primary/,
  );
  await expect(start(page)).toHaveCount(0);
  await expect(page.locator(".td-plate")).toHaveCount(0);
  await expect(page.locator("a[href^='/review'], a[href^='/lesson']")).toHaveCount(0);
  await go(page, "Practice");
  await expect(title(page, "Practice")).toBeVisible();
  await expect(page.locator("a[href^='/review'], a[href^='/lesson']")).toHaveCount(0);
});
