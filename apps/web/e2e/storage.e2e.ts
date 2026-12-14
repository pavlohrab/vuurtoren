/**
 * The saved database over a reload (browser storage, OPFS). The browser lets one worker hold the
 * files at a time, and the worker of a closed page keeps them until its last statement ends. The
 * new page has to wait for them: it never opens empty, and it never deletes them.
 */
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

const TITLE = "De tekst die blijft";

/** The text on Read (a cover writes its title too, and hides it). */
const theText = (page: Page) => page.getByText(TITLE).filter({ visible: true }).first();

/** A learner with one text of their own, on Read. */
async function withOneText(page: Page): Promise<void> {
  // The app's database worker, so the test can give it a long statement.
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, opts?: WorkerOptions) {
        super(url, opts);
        if (/\/worker-/.test(String(url))) Object.assign(window, { dbWorker: this });
      }
    };
  });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  await page.getByLabel("Title").fill(TITLE);
  await page.getByLabel("Dutch text", { exact: true }).fill(SAMPLE_TEXT);
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page).toHaveURL(/\/read\//);
  await page.goto("/");
  await expect(theText(page)).toBeVisible();
}

test("a reload during a long statement finds the texts again", async ({ page }) => {
  await withOneText(page);
  // Longer than the browser lets a closed page's worker go on (2 s in Chromium).
  await page.evaluate(() => {
    const sql =
      "WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 1e9) SELECT count(*) FROM c";
    (window as unknown as { dbWorker: Worker }).dbWorker.postMessage({
      id: -1,
      op: "exec",
      sql,
      params: [],
    });
  });
  await page.reload();
  await expect(theText(page)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("files that stay busy: the page says so, waits, and opens the texts", async ({
  page,
  context,
}) => {
  // The second screen comes after 10 s of waiting.
  test.setTimeout(120_000);
  await withOneText(page);
  await page.goto("/manifest.webmanifest");
  // Another page holds every file of the saved database until it closes.
  const other = await context.newPage();
  await other.goto("/manifest.webmanifest");
  await other.evaluate(async () => {
    const hold = async () => {
      const root = await navigator.storage.getDirectory();
      const pool = await root.getDirectoryHandle(".opfs-sahpool-vuurtoren");
      const files = await pool.getDirectoryHandle(".opaque");
      const held: unknown[] = [];
      for await (const f of (files as unknown as { values(): AsyncIterable<unknown> }).values()) {
        held.push(
          await (f as { createSyncAccessHandle(): Promise<unknown> }).createSyncAccessHandle(),
        );
      }
      Object.assign(self, { held });
      postMessage(held.length);
    };
    const url = URL.createObjectURL(new Blob([`(${hold.toString()})()`]));
    const worker = new Worker(url);
    Object.assign(window, { worker });
    await new Promise((done) => (worker.onmessage = done));
  });
  await page.goto("/");
  await expect(page.getByText("The last page of Vuurtoren is still closing.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your data is still in use" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The last page of Vuurtoren is still closing.")).toBeVisible();
  await other.close();
  await expect(theText(page)).toBeVisible();
});

/** Code to run first in the app's database worker; `broken` in localStorage turns it on. */
async function breakStorage(page: Page, code: string): Promise<void> {
  await page.route(/\/worker-[^/]*\.js$/, async (route) => {
    const broken = await page.evaluate(() => localStorage.getItem("broken")).catch(() => null);
    const res = await route.fetch();
    await route.fulfill({ response: res, body: `${broken ? code : ""}\n${await res.text()}` });
  });
}
const setBroken = (page: Page, on: boolean) =>
  page.evaluate(
    (v) => (v ? localStorage.setItem("broken", "1") : localStorage.removeItem("broken")),
    on,
  );

const NO_FOLDER =
  "StorageManager.prototype.getDirectory = () => Promise.reject(new DOMException('no', 'UnknownError'));";
const NO_FILES =
  "FileSystemFileHandle.prototype.createSyncAccessHandle = () => Promise.reject(new DOMException('Invalid platform file handle', 'UnknownError'));";

test.describe("storage that fails", () => {
  // The worker's script comes from the server, where the test can change it.
  test.use({ serviceWorkers: "block" });

  for (const [what, code] of [
    ["the folder", NO_FOLDER],
    ["the files", NO_FILES],
  ] as const) {
    test(`saved data that does not open (${what}): the page says so, never empty or demo`, async ({
      page,
    }) => {
      await breakStorage(page, code);
      await withOneText(page);
      await setBroken(page, true);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Vuurtoren could not start" })).toBeVisible();
      await expect(page).toHaveURL(/\/$/);
      await setBroken(page, false);
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(theText(page)).toBeVisible();
    });
  }

  test("a browser that never saved anything opens without storage", async ({ page }) => {
    await breakStorage(page, NO_FOLDER);
    await fakeNlp(page);
    await fakeAnki(page);
    await page.addInitScript(() => localStorage.setItem("broken", "1"));
    await page.goto("/manifest.webmanifest");
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
  });
});

test("the draft an empty session left does not bring onboarding back over the saved data", async ({
  page,
}) => {
  await withOneText(page);
  // As the version before left it: no mark, a draft, and the address of the welcome.
  await page.evaluate(() => {
    localStorage.removeItem("vuurtoren.saved");
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "starter" }));
    history.replaceState(null, "", "/welcome");
  });
  await page.reload();
  await expect(theText(page)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("onboarding again on purpose goes on after a reload", async ({ page }) => {
  await withOneText(page);
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Yes" }).first().click();
  const draft = () => page.evaluate(() => localStorage.getItem("vuurtoren.onboarding"));
  await expect.poll(draft).not.toBeNull();
  const before = await draft();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/welcome$/);
  expect(await draft()).toBe(before);
});

/** Another tab takes the database while this one is at `moment` of its start. */
async function takeOver(
  page: Page,
  context: BrowserContext,
  moment: "reading the database" | "asking to keep the data",
): Promise<void> {
  await withOneText(page);
  await page.addInitScript((at) => {
    if (at === "reading the database") {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, msg: { op?: string }) {
        if (msg.op === "exec") Object.assign(window, { waiting: true });
        else post.call(this, msg);
      } as typeof post;
      return;
    }
    const later = window.setTimeout;
    navigator.storage.persist = () => {
      Object.assign(window, { waiting: true });
      return new Promise(() => undefined);
    };
    window.setTimeout = ((f: () => void, ms?: number) =>
      later(f, ms === 500 ? 4_000 : ms)) as typeof window.setTimeout;
  }, moment);
  await page.reload();
  await page.waitForFunction(() => "waiting" in window);
  const other = await context.newPage();
  await fakeNlp(other);
  await other.goto("/");
  await other.getByRole("button", { name: "Use Vuurtoren in this tab" }).click();
  await expect(theText(other)).toBeVisible();
  // Past the wait above, so a late answer would have replaced the screen.
  await page.waitForTimeout(4_500);
  await expect(page.getByRole("heading", { name: "Opened in another tab" })).toBeVisible();
}

for (const moment of ["reading the database", "asking to keep the data"] as const) {
  test(`another tab takes the database while this one is ${moment}`, async ({ page, context }) => {
    await takeOver(page, context, moment);
  });
}
