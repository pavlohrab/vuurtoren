/**
 * Today for someone with years of answers: 20,000 answers over 400 days and more than
 * 3,000 cards. What the first look of a day reads has a limit on every computer. The time, on a
 * processor slowed down 4 times (the stand-in for a phone), says something on a quiet one only, so
 * it has its own command: `pnpm --filter @app/web speed`.
 */
import { type Page, expect, test } from "@playwright/test";
import { loadavg } from "node:os";
import type { AppServices } from "../src/services/types.js";
import { loadDatabase, prepare } from "./dbWorker.js";
import { type BigLogOptions, buildBigDatabase } from "./fixtures/bigLog.js";
import { finishOnboarding } from "./onboarding.js";
import { type Statement, sqliteSteps } from "./sqliteSteps.js";

test.setTimeout(600_000);

const LEARNER: Omit<BigLogOptions, "projectionVersion"> = {
  answers: 20_000,
  days: 400,
  cards: 3_000,
  seed: 7,
};
const TIMED = process.env["SPEED"] === "1";
const SLOWER = 4;
const RUNS = 3;
/**
 * The most one first look may read. In December 2026 it did 38 reads, 2,495 rows, 2,107 KB and
 * 1,540,133 steps. Rows and steps have a tenth more.
 */
const MOST = { reads: 38, rows: 2_750, kilobytes: 2_210, steps: 1_700_000 };
/** The app is done with its start when the database had nothing to do for this long. */
const QUIET_MS = 2_000;
/** By then it has looked whether a skill is to be tuned (20 s after the start). */
const LOOKED_MS = 25_000;

interface TestWindow {
  __vuurtoren?: { services: AppServices };
  dbWorker: Worker;
  lastAnswer: number;
  /** What the app asked its database, while `recorded` runs. */
  asked: (Statement & { id: number; rows: number; size: number })[];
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
  page.evaluate(
    async ([ms, looked]) => {
      await new Promise((r) => setTimeout(r, looked - performance.now()));
      const w = window as unknown as TestWindow;
      w.lastAnswer = performance.now();
      w.dbWorker.addEventListener("message", () => (w.lastAnswer = performance.now()));
      while (performance.now() - w.lastAnswer < ms) await new Promise((r) => setTimeout(r, 100));
    },
    [QUIET_MS, LOOKED_MS] as const,
  );

/**
 * One look at Today, which has no plan for the day yet: its time, and how many statements the app
 * had sent by its end. The count of sentences starts right after it and is no part of it.
 */
const look = (page: Page) =>
  page.evaluate(async () => {
    const { services } = (window as unknown as TestWindow).__vuurtoren!;
    const t0 = performance.now();
    const view = await services.today();
    const ms = performance.now() - t0;
    const sent = (window as unknown as Partial<TestWindow>).asked?.length ?? 0;
    if (!view || view.progress.total < 50) throw new Error("Today has no full day");
    return { ms: Math.round(ms), sent };
  });

/** The app's database file, over the network: megabytes as a result take seconds. */
async function databaseOf(page: Page): Promise<Uint8Array> {
  let file: Buffer | null = null;
  await page.route("**/database-now", async (route) => {
    file = route.request().postDataBuffer();
    await route.fulfill({ body: "" });
  });
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const { dbWorker } = window as unknown as TestWindow;
        dbWorker.addEventListener("message", (ev: MessageEvent<{ id: number; result: Blob }>) => {
          if (ev.data.id !== -11) return;
          void fetch("/database-now", { method: "POST", body: ev.data.result }).then(() => done());
        });
        dbWorker.postMessage({ id: -11, op: "export" });
      }),
  );
  await page.unroute("**/database-now");
  return new Uint8Array(file!);
}

/** Write down every statement the app sends from now on, with the rows and size of its answer. */
const record = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as TestWindow;
    w.asked = [];
    const { dbWorker } = w;
    const post = dbWorker.postMessage.bind(dbWorker);
    dbWorker.postMessage = (m: { id: number; op: string } & Statement) => {
      if (m.op === "exec")
        w.asked.push({ id: m.id, sql: m.sql, params: m.params, rows: 0, size: 0 });
      post(m);
    };
    dbWorker.addEventListener("message", (ev: MessageEvent<{ id: number; result?: unknown }>) => {
      const one = w.asked.find((x) => x.id === ev.data.id);
      if (!one || !Array.isArray(ev.data.result)) return;
      one.rows = ev.data.result.length;
      one.size = JSON.stringify(ev.data.result).length;
    });
  });

const loadNow = () => loadavg()[0]!.toFixed(1);

test("Today's first look reads little of 20,000 answers", async ({ page }) => {
  const bytes = await buildBigDatabase({ ...LEARNER, projectionVersion: 19 });
  await openNew(page);
  await loadDatabase(page, bytes);
  await started(page);
  await record(page);
  // Two days without a plan yet.
  for (const day of [1, 2]) {
    // The count of sentences after the look before reads on for a while.
    await quiet(page);
    await setDay(page, day);
    const before = await databaseOf(page);
    await page.evaluate(() => void ((window as unknown as TestWindow).asked = []));
    const { ms, sent } = await look(page);
    const all = await page.evaluate(() => (window as unknown as TestWindow).asked);
    const asked = all.slice(0, sent);
    const reads = asked.filter((x) => /^\s*(SELECT|WITH)/i.test(x.sql));
    const sum = (of: (x: (typeof reads)[number]) => number) => reads.reduce((n, x) => n + of(x), 0);
    const steps = await sqliteSteps(before, asked);
    const took = {
      reads: reads.length,
      rows: sum((x) => x.rows),
      kilobytes: Math.round(sum((x) => x.size) / 1000),
      steps: steps.reduce((n, x) => n + x, 0),
    };
    console.log(
      `today() first look, day ${day}: ${JSON.stringify(took)}, ${ms} ms, load ${loadNow()}`,
    );
    const most = asked.map((x, i) => [steps[i]!, x.sql.replace(/\s+/g, " ").slice(0, 90)] as const);
    console.log(
      most
        .sort((a, b) => b[0] - a[0])
        .slice(0, 8)
        .join("\n"),
    );
    // The words that can have a sentence without being due: the longest way through the plan.
    // The second part is in the read of `remembered` over all answers, and in no other read.
    for (const part of ["FROM word_rung", "json_array(r.card_id, r.at, r.rating,"])
      expect(reads.some((x) => x.sql.includes(part))).toBe(true);
    for (const what of ["reads", "rows", "kilobytes", "steps"] as const)
      expect(took[what], what).toBeLessThanOrEqual(MOST[what]);
  }
});

test("Today's first look takes under 300 ms on a slow phone", async ({ page }) => {
  test.skip(!TIMED, "only with SPEED=1, on a quiet computer");
  const bytes = await buildBigDatabase({ ...LEARNER, projectionVersion: 19 });
  await openNew(page);
  await loadDatabase(page, bytes);
  await started(page);
  await slowDown(page);
  const runs: number[] = [];
  const atStart: number[] = [];
  const loads: string[] = [];
  for (let i = 0; i < RUNS; i++) {
    await quiet(page);
    await setDay(page, 2 * i + 1);
    loads.push(loadNow());
    runs.push((await look(page)).ms);
    await setDay(page, 2 * i + 2);
    await page.reload();
    await started(page);
    // In a row with everything else the app reads at its start: written down, without a limit.
    atStart.push((await look(page)).ms);
  }
  console.log(`today() first look, ms: ${runs.join(", ")}; load ${loads.join(", ")}`);
  console.log(`today() while the app starts, ms: ${atStart.join(", ")}`);
  expect(median(runs)).toBeLessThan(300);
});

test("the first open of a 0.4.9 database rebuilds once, timed", async ({ page }) => {
  const bytes = await buildBigDatabase({ ...LEARNER, projectionVersion: 18 });
  await openNew(page);
  if (TIMED) await slowDown(page);
  await loadDatabase(page, bytes);
  await started(page);
  const times = await page.evaluate(() => ({
    rebuilds: performance.getEntriesByName("projections:rebuild").map((m) => m.duration),
    start: performance.now(),
  }));
  expect(times.rebuilds).toHaveLength(1);
  const [rebuild, start] = [times.rebuilds[0]!, times.start].map(Math.round);
  console.log(`the rebuild ${rebuild} ms, the whole start ${start} ms, load ${loadNow()}`);
});
