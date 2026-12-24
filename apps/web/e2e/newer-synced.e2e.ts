/**
 * After a newer Vuurtoren synced here, Today and Settings say so, on a phone and on a computer.
 * Sync is set up with a faked server. What a newer app's sync leaves behind (an event of a kind
 * this version does not know, and the note about it) is then written into the database.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { fakeServer } from "../src/sync/fake-places.test-util.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

test.describe.configure({ timeout: 150_000 });
test.use({ serviceWorkers: "block" });

const NEWER = "A newer Vuurtoren synced to this device. Update to see the same numbers.";
const SERVER = "https://vuurtoren.example";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, PUT, POST, DELETE",
};

async function fakePlace(page: Page): Promise<void> {
  const server = fakeServer(new Map(), "ksync_t");
  await page.route(`${SERVER}/**`, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const body = req.postDataBuffer();
    const res = await server(req.url(), {
      method: req.method(),
      headers: await req.allHeaders(),
      ...(body ? { body: new Uint8Array(body) } : {}),
    });
    await route.fulfill({
      status: res.status,
      headers: { ...CORS, "content-type": res.headers.get("content-type") ?? "text/plain" },
      body: Buffer.from(await res.arrayBuffer()),
    });
  });
}

/** The app's database worker as `dbWorker`, so the test can write to the database. */
async function keepWorker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, opts?: WorkerOptions) {
        super(url, opts);
        if (/\/worker-/.test(String(url))) Object.assign(window, { dbWorker: this });
      }
    };
  });
}

async function setUpSync(page: Page): Promise<void> {
  await page.goto("/settings?section=sync");
  await page.getByRole("radio", { name: /Start syncing from this device/ }).check();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("textbox", { name: "Server address", exact: true }).fill(SERVER);
  await page.getByLabel("Sync token").fill("ksync_t");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Passphrase", { exact: true }).fill("lange zinnen lezen");
  await page.getByRole("button", { name: "Start syncing" }).click();
  await page.getByRole("button", { name: "I have saved it" }).click({ timeout: 40_000 });
  await expect(page.getByText("In sync", { exact: true })).toBeVisible();
}

async function newerAppSynced(page: Page): Promise<void> {
  const statements = [
    `INSERT INTO events (id, device_id, hlc, type, payload, created_at, v) VALUES
       ('01JZZZZZZZZZZZZZZZZZZZZZZZ', 'ZZZZZZZZZZZZ', '001795165200000-00000-ZZZZZZZZZZZZ',
        'FromTheFuture', '{"type":"FromTheFuture","lang":"nl"}', 1795165200000, 1)`,
    "INSERT INTO meta (key, value) VALUES ('unapplied_events', 'true')",
  ];
  for (const [i, sql] of statements.entries()) {
    await page.evaluate(
      ({ sql, id }) =>
        new Promise<void>((resolve, reject) => {
          const worker = (window as unknown as { dbWorker: Worker }).dbWorker;
          const listen = (ev: MessageEvent<{ id: number; error?: unknown }>) => {
            if (ev.data.id !== id) return;
            worker.removeEventListener("message", listen);
            if (ev.data.error) reject(new Error(JSON.stringify(ev.data.error)));
            else resolve();
          };
          worker.addEventListener("message", listen);
          worker.postMessage({ id, op: "exec", sql, params: [] });
        }),
      { sql, id: -10 - i },
    );
  }
}

const box = async (at: Locator) => (await at.boundingBox())!;

/** The whole sentence shows: inside the window, not clipped, clear of what is above and below. */
async function clear(page: Page, at: Locator, above: Locator, below: Locator): Promise<void> {
  const [own, up, down] = [await box(at), await box(above), await box(below)];
  expect(own.x).toBeGreaterThanOrEqual(0);
  expect(own.x + own.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(up.y + up.height).toBeLessThanOrEqual(own.y);
  expect(own.y + own.height).toBeLessThanOrEqual(down.y);
  expect(
    await at.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
  ).toBe(true);
}

for (const [device, width, height] of [
  ["phone", 412, 915],
  ["computer", 1440, 900],
] as const) {
  test(`${device}: a newer app synced here, Today and Settings say so`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await keepWorker(page);
    await fakeNlp(page);
    await fakePlace(page);
    await page.goto("/");
    await finishOnboarding(page);
    await setUpSync(page);
    await expect(page.getByText(NEWER)).toHaveCount(0);
    await newerAppSynced(page);

    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });

      await page.goto("/");
      const note = page.getByRole("status").filter({ hasText: NEWER });
      await expect(note).toBeVisible({ timeout: 40_000 });
      // The page is loaded: nothing above or below the note still moves.
      await expect(page.locator(".k-skeleton")).toHaveCount(0, { timeout: 40_000 });
      // The note stands between the page's head and its first card.
      const head = page.locator(".td-page > .k-pagehead");
      const card = page.locator(".td-plate");
      await expect(head).toBeVisible();
      await expect(card).toBeVisible();
      await clear(page, note, head, card);
      // And inside the window, over the tab bar on a phone.
      await expect(note).toBeInViewport({ ratio: 1 });
      const tabs = page.getByRole("navigation", { name: "Main" });
      if (device === "phone") await clear(page, note, head, tabs);
      await page.screenshot({ path: info.outputPath(`read-${device}-${theme}.png`) });

      await page.goto("/settings?section=sync");
      const line = page.locator(".k-noteline", { hasText: NEWER });
      await expect(line).toBeVisible({ timeout: 40_000 });
      await clear(
        page,
        line,
        line.locator("xpath=preceding-sibling::*[1]"),
        line.locator("xpath=following::ul[1]"),
      );
      await line.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`settings-${device}-${theme}.png`) });
    }
  });
}
