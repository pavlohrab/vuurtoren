/**
 * The saved database over a reload (browser storage, OPFS). The browser lets one worker hold the
 * files at a time, and the worker of a closed page keeps them until its last statement ends. The
 * new page has to wait for them: it never opens empty, and it never deletes them.
 */
import { type Page, expect, test } from "@playwright/test";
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
