/**
 * The first start after an update that makes the tables again from the log: in the database's
 * worker, so the page goes on. A stop in the middle leaves the log whole, and the next start makes
 * the tables.
 */
import { type Page, expect, test } from "@playwright/test";
import { loadDatabase, prepare } from "./dbWorker.js";
import { type BigLogOptions, buildBigDatabase } from "./fixtures/bigLog.js";
import { finishOnboarding } from "./onboarding.js";

test.setTimeout(240_000);

/** Long enough to do something in the middle, as an app before this version left it. */
const LOG: BigLogOptions = {
  answers: 5_000,
  days: 100,
  cards: 700,
  projectionVersion: 18,
  seed: 3,
};

interface TestWindow {
  dbWorker: Worker;
  /** The replay the app asked its worker for. */
  replay?: "running" | "done";
}

/** The app's page, which says in `replay` where the rebuild of its start is. */
async function watched(page: Page): Promise<void> {
  await prepare(page);
  await page.addInitScript(() => {
    // Not the first start on this device: the logo stands there at once.
    localStorage.setItem("vuurtoren-boot-seen", "1");
    const w = window as unknown as TestWindow;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...a: [{ op?: string; id: number }]) {
      if (a[0].op === "replay") {
        w.replay = "running";
        this.addEventListener("message", (ev: MessageEvent<{ id: number }>) => {
          if (ev.data.id === a[0].id) w.replay = "done";
        });
      }
      post.apply(this, a);
    } as typeof post;
  });
}

/** An app whose next start makes the tables again; it is in the middle of that. */
async function inTheMiddle(page: Page): Promise<void> {
  const bytes = await buildBigDatabase(LOG);
  await watched(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await loadDatabase(page, bytes);
  await page.waitForFunction(() => (window as unknown as TestWindow).replay === "running");
}

const query = (page: Page, sql: string) =>
  page.evaluate(
    (q) =>
      new Promise<Record<string, unknown>[]>((done) => {
        const { dbWorker } = window as unknown as TestWindow;
        dbWorker.addEventListener("message", (ev) => {
          const { id, result } = ev.data as { id: number; result: Record<string, unknown>[] };
          if (id === -3) done(result);
        });
        dbWorker.postMessage({ id: -3, op: "exec", sql: q, params: [] });
      }),
    sql,
  );

/** The app is open, and its file is sound and has the tables of the whole log. */
async function expectWhole(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible({
    timeout: 120_000,
  });
  const [whole] = await query(
    page,
    `SELECT (SELECT integrity_check FROM pragma_integrity_check) AS file,
            (SELECT count(*) FROM events WHERE type = 'ExerciseAnswered') AS log,
            (SELECT count(*) FROM practice_answers) AS answers,
            (SELECT sum(answers) FROM study_day) > ${LOG.answers} AS days,
            (SELECT count(*) > 0 FROM word_rung) AS rungs`,
  );
  expect(whole).toEqual({ file: "ok", log: LOG.answers, answers: LOG.answers, days: 1, rungs: 1 });
}

test("the page goes on while the tables are made again, and its light moves", async ({ page }) => {
  await inTheMiddle(page);
  const seen = await page.evaluate(async () => {
    const w = window as unknown as TestWindow;
    const beam = document.querySelector("#boot .boot-beam")!;
    const light: number[] = [];
    while (w.replay === "running") {
      await new Promise(requestAnimationFrame);
      if (beam.isConnected) light.push(Number(getComputedStyle(beam).opacity));
    }
    return { frames: light.length, low: Math.min(...light), high: Math.max(...light) };
  });
  expect(seen.frames).toBeGreaterThan(20);
  // The beam's full light is 0.8 in the mock.
  expect(seen.high).toBeGreaterThan(0.9 * 0.8);
  expect(seen.low).toBeLessThan(0.7 * 0.8);
  await expectWhole(page);
});

test("a reload in the middle: the next start makes the tables", async ({ page }) => {
  await inTheMiddle(page);
  await page.reload();
  await expectWhole(page);
});

test("another tab takes the database in the middle", async ({ page, context }) => {
  await inTheMiddle(page);
  const other = await context.newPage();
  await prepare(other);
  await other.goto("/");
  await other.getByRole("button", { name: "Use Vuurtoren in this tab" }).click();
  await expect(page.getByRole("heading", { name: "Opened in another tab" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as TestWindow).replay)).toBe("running");
  await expectWhole(other);
});
