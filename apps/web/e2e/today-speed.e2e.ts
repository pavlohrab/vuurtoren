/**
 * How long Today takes for someone with years of answers (spec 5.7): 20,000 answers over 400 days
 * and 3,000 cards, on a processor slowed down 4 times, the stand-in for a phone.
 */
import { type Page, expect, test } from "@playwright/test";
import type { AppServices } from "../src/services/types.js";
import { loadDatabase, prepare } from "./dbWorker.js";
import { type BigLogOptions, buildBigDatabase } from "./fixtures/bigLog.js";
import { finishOnboarding } from "./onboarding.js";

test.setTimeout(600_000);

const LEARNER: Omit<BigLogOptions, "projectionVersion"> = {
  answers: 20_000,
  days: 400,
  cards: 3_000,
  seed: 7,
};
const SLOWER = 4;
const RUNS = 3;
/** The app is done with its start when the database had nothing to do for this long. */
const QUIET_MS = 2_000;

interface TestWindow {
  __vuurtoren?: { services: AppServices };
  dbWorker: Worker;
  lastAnswer: number;
}

const median = (list: readonly number[]) => [...list].sort((a, b) => a - b)[list.length >> 1]!;

/** The app with the hooks of this test, and a clock that `setDay` moves ahead. */
async function prepareTimed(page: Page): Promise<void> {
  await prepare(page);
  await page.addInitScript(() => {
    (globalThis as { __vuurtorenTiming?: boolean }).__vuurtorenTiming = true;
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
}

/** The app says `n` days later from now on, so the next look at Today makes a plan. */
const setDay = (page: Page, n: number) =>
  page.evaluate((days) => sessionStorage.setItem("daysAhead", String(days)), n);

const slowDown = async (page: Page) =>
  (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", {
    rate: SLOWER,
  });

const started = async (page: Page) => {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 300_000 });
  await page.waitForFunction(() => "__vuurtoren" in window);
};

/** A new learner's app on Read, for another database to take its place. */
async function openNew(page: Page): Promise<void> {
  await prepareTimed(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/");
  await started(page);
}

const quiet = (page: Page) =>
  page.evaluate(async (ms) => {
    const w = window as unknown as TestWindow;
    w.lastAnswer = performance.now();
    w.dbWorker.addEventListener("message", () => (w.lastAnswer = performance.now()));
    while (performance.now() - w.lastAnswer < ms) await new Promise((r) => setTimeout(r, 100));
  }, QUIET_MS);

/** The time of one look at Today, which has no plan for the day yet. */
const look = (page: Page) =>
  page.evaluate(async () => {
    const { services } = (window as unknown as TestWindow).__vuurtoren!;
    const t0 = performance.now();
    const view = await services.today();
    const ms = performance.now() - t0;
    if (!view || view.progress.total < 50) throw new Error("Today has no full day");
    return Math.round(ms);
  });

test("Today's first look takes under 300 ms with 20,000 answers on a slow phone", async ({
  page,
}) => {
  const bytes = await buildBigDatabase({ ...LEARNER, projectionVersion: 19 });
  await openNew(page);
  await loadDatabase(page, bytes);
  await started(page);
  await slowDown(page);
  const runs: number[] = [];
  const atStart: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    await setDay(page, 2 * i + 1);
    await page.reload();
    await started(page);
    // In a row with everything else the app reads at its start: written down, without a limit.
    atStart.push(await look(page));
    await quiet(page);
    await setDay(page, 2 * i + 2);
    runs.push(await look(page));
  }
  console.log(`today() first look, ms: ${runs.join(", ")}`);
  console.log(`today() while the app starts, ms: ${atStart.join(", ")}`);
  expect(median(runs)).toBeLessThan(300);
});

test("the first open of a 0.4.9 database rebuilds once, timed", async ({ page }) => {
  const bytes = await buildBigDatabase({ ...LEARNER, projectionVersion: 18 });
  await openNew(page);
  await slowDown(page);
  const rebuilds: number[] = [];
  const starts: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    await loadDatabase(page, bytes);
    await started(page);
    const times = await page.evaluate(() => ({
      rebuilds: performance.getEntriesByName("projections:rebuild").map((m) => m.duration),
      start: performance.now(),
    }));
    expect(times.rebuilds).toHaveLength(1);
    rebuilds.push(Math.round(times.rebuilds[0]!));
    starts.push(Math.round(times.start));
  }
  console.log(`version-19 rebuild, ms: ${rebuilds.join(", ")}`);
  console.log(`the whole start with it, ms: ${starts.join(", ")}`);
  expect(rebuilds.every((ms) => ms > 0)).toBe(true);
});
