/**
 * The saved database over a reload (browser storage, OPFS). The browser lets one worker hold the
 * files at a time, and the worker of a closed page keeps them until its last statement ends. The
 * new page has to wait for them: it never opens empty, and it never deletes them.
 */
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { prepare } from "./dbWorker.js";
import { fakeAnki } from "./fakeAnki.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { finishOnboarding, passIntro } from "./onboarding.js";

// Several tests start the app three times or more, and onboarding alone takes 30 s on a busy
// computer.
test.describe.configure({ timeout: 120_000 });

const TITLE = "De tekst die blijft";

/** The text on Read (a cover writes its title too, and hides it). */
const theText = (page: Page, title = TITLE) =>
  page.getByText(title).filter({ visible: true }).first();

/** A learner with one text of their own, in Library. */
async function withOneText(page: Page): Promise<void> {
  await prepare(page);
  await page.goto("/");
  await finishOnboarding(page);
  await addText(page, TITLE);
  await expect(theText(page)).toBeVisible();
}

/** Add a text, and go back to Library. */
async function addText(page: Page, title: string): Promise<void> {
  await page.goto("/import");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Dutch text", { exact: true }).fill(SAMPLE_TEXT);
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page).toHaveURL(/\/read\//);
  await page.goto("/library");
}

test("an opening is counted once: not for a reload, a paused tab or the demo", async ({
  page,
  context,
}) => {
  const opens = (p: Page) =>
    p.evaluate(
      () =>
        (JSON.parse(localStorage.getItem("vuurtoren-support") ?? "{}") as { opens?: number })
          .opens ?? 0,
    );
  await withOneText(page);
  expect(await opens(page)).toBe(1);
  await page.reload();
  await expect(theText(page)).toBeVisible();
  expect(await opens(page)).toBe(1);
  const other = await context.newPage();
  await fakeNlp(other);
  await other.goto("/library");
  await expect(
    other.getByRole("heading", { name: "Vuurtoren is open in another tab" }),
  ).toBeVisible();
  expect(await opens(other)).toBe(1);
  const demo = await context.newPage();
  await demo.goto("/library?demo");
  await expect(demo.getByText("Demo data")).toBeVisible();
  expect(await opens(demo)).toBe(1);
});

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
  await expect(page).toHaveURL(/\/library$/);
});

test("files that stay busy: the page says so, waits, and opens the texts", async ({
  page,
  context,
}) => {
  // The second screen comes after 10 s of waiting.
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
        // The worker of the page before may still hold it for a moment.
        for (let handle: unknown; !handle;) {
          handle = await (f as { createSyncAccessHandle(): Promise<unknown> })
            .createSyncAccessHandle()
            .catch(async (e: DOMException) => {
              if (e.name !== "NoModificationAllowedError" && e.name !== "InvalidStateError")
                throw e;
              await new Promise((r) => setTimeout(r, 100));
            });
          if (handle) held.push(handle);
        }
      }
      Object.assign(self, { held });
      postMessage(held.length);
    };
    const url = URL.createObjectURL(new Blob([`(${hold.toString()})()`]));
    const worker = new Worker(url);
    Object.assign(window, { worker });
    await new Promise((done) => (worker.onmessage = done));
  });
  await page.goto("/library");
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
      await expect(page).toHaveURL(/\/library$/);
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
    await passIntro(page);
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
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  // Today offers a text only once some of it was read, so the saved data is looked up in Library.
  await page.goto("/library");
  await expect(theText(page)).toBeVisible();
});

test("onboarding again on purpose goes on after a reload", async ({ page }) => {
  await withOneText(page);
  // A device whose first visit was not finished here, for example one that only synced: on any
  // other /welcome opens Today.
  await page.evaluate(() => localStorage.removeItem("vuurtoren.tour"));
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
  await other.goto("/library");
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

const LATER = "Een tekst van na de backup";

/**
 * Two texts saved here, and a backup from before the second. So the saved data shows both, and
 * the restored backup shows the first alone.
 */
async function withBackup(page: Page): Promise<string> {
  await withOneText(page);
  await page.goto("/settings?section=data");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Make a backup/ }).click();
  const file = await (await download).path();
  await addText(page, LATER);
  await expect(theText(page, LATER)).toBeVisible();
  return file;
}

/** On Settings → Data: restore `file`. */
async function restoreBackup(page: Page, file: string): Promise<void> {
  await page.getByLabel("Backup file").setInputFiles(file);
  await page.getByRole("button", { name: "Replace", exact: true }).click();
}

/**
 * The first start after a restore builds every table again from the events, after the worker of
 * the page before let go: 2 s on a quiet computer, more than 10 s on a busy one. Library's heading
 * comes when it is done.
 */
async function startedAfterRestore(page: Page): Promise<void> {
  await page.getByRole("heading", { name: "Library", level: 1 }).waitFor({ timeout: 30_000 });
}

/** SQLite reads every page of the open database and finds nothing wrong. */
async function expectWhole(page: Page): Promise<void> {
  const answer = await page.evaluate(
    () =>
      new Promise((done) => {
        const { dbWorker } = window as unknown as { dbWorker: Worker };
        dbWorker.addEventListener(
          "message",
          (ev: MessageEvent<{ id: number; result: unknown }>) => {
            if (ev.data.id === -3) done(ev.data.result);
          },
        );
        dbWorker.postMessage({ id: -3, op: "exec", sql: "PRAGMA integrity_check", params: [] });
      }),
  );
  expect(answer).toEqual([{ integrity_check: "ok" }]);
}

test("a restored backup replaces the texts", async ({ page }) => {
  const file = await withBackup(page);
  await page.goto("/settings?section=data");
  // Until the app reloads itself, the page shows no error and throws none.
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const reloaded = page.waitForEvent("load");
  await restoreBackup(page, file);
  // The restore itself (7 MB here) took more than 10 s on a busy computer.
  await page.getByText("Backup restored").first().waitFor({ timeout: 30_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await reloaded;
  expect(errors).toEqual([]);
  await page.goto("/library");
  await startedAfterRestore(page);
  await expect(theText(page)).toBeVisible();
  await expect(theText(page, LATER)).toBeHidden();
  await expectWhole(page);
});

/**
 * Stops the database worker for good halfway one write of a restore: write number `at`, or
 * ("journal") the write that throws SQLite's journal away (it clears the file's name).
 */
const stopAt = (at: string) => `{
  let writes = -1;
  addEventListener("message", (ev) => { if (ev.data.op === "import") writes = 0; });
  const write = FileSystemSyncAccessHandle.prototype.write;
  FileSystemSyncAccessHandle.prototype.write = function (bytes, opts) {
    if (writes < 0) return write.call(this, bytes, opts);
    writes++;
    const here = ${JSON.stringify(at)} === "journal"
      ? opts.at === 0 && bytes[0] === 0
      : writes === ${Number(at) || 0};
    if (!here) return write.call(this, bytes, opts);
    write.call(this, bytes.subarray(0, bytes.length >> 1), opts);
    postMessage({ id: -2 });
    for (;;);
  };
}`;

test.describe("a restore the browser kills", () => {
  test.use({ serviceWorkers: "block" });

  for (const [moment, at, how, kept] of [
    ["the first write", "1", "reloaded", "old"],
    ["the third write", "3", "closed", "old"],
    ["write 300", "300", "reloaded", "old"],
    ["the last step", "journal", "closed", "new"],
  ] as const) {
    test(`${moment}, page ${how}: the next start has the whole ${kept} data`, async ({
      page,
      context,
    }) => {
      const file = await withBackup(page);
      await page.route(/\/worker-[^/]*\.js$/, async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: `${stopAt(at)}\n${await res.text()}` });
      });
      await page.goto("/settings?section=data");
      await restoreBackup(page, file);
      await page.waitForFunction(() => "stopped" in window);

      let next = page;
      await page.unroute(/\/worker-[^/]*\.js$/);
      if (how === "reloaded") await page.reload();
      else {
        next = await context.newPage();
        await prepare(next);
        await page.close();
      }
      await next.goto("/library");
      await startedAfterRestore(next);
      await expect(theText(next)).toBeVisible();
      if (kept === "old") await expect(theText(next, LATER)).toBeVisible();
      else await expect(theText(next, LATER)).toBeHidden();
      await expectWhole(next);
    });
  }
});

test("a restore without space for it: the page says so, and the texts stay", async ({
  page,
  context,
  baseURL,
}) => {
  const file = await withBackup(page);
  await page.goto("/settings?section=data");
  const { usage } = await page.evaluate(() => navigator.storage.estimate());
  const browser = await context.newCDPSession(page);
  const quota = (quotaSize?: number) =>
    browser.send("Storage.overrideQuotaForOrigin", {
      origin: baseURL!,
      ...(quotaSize === undefined ? {} : { quotaSize }),
    });
  await quota(usage! + 50_000);
  await restoreBackup(page, file);
  await expect(page.getByRole("alert")).toHaveText(
    "The backup could not be restored on this device. Your data has not changed. Free some space on the device and restore the backup again.",
  );
  await quota();
  await page.goto("/library");
  await expect(theText(page, LATER)).toBeVisible();
  await expectWhole(page);
});
