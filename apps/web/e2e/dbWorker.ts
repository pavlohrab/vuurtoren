/** The app's database worker in a test: talk to it, or give the app another database. */
import { type Page, expect } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";

/** The fakes, and the app's database worker as `dbWorker`, so a test can talk to it. */
export async function prepare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, opts?: WorkerOptions) {
        super(url, opts);
        if (!/\/worker-/.test(String(url))) return;
        Object.assign(window, { dbWorker: this });
        // What `stopAt` in storage.e2e.ts sends.
        this.addEventListener("message", (ev: MessageEvent<{ id: number }>) => {
          if (ev.data.id === -2) Object.assign(window, { stopped: true });
        });
      }
    };
  });
  await fakeNlp(page);
  await fakeAnki(page);
}

/** Put `bytes` in the place of the app's database, as Restore a backup does, and start again. */
export async function loadDatabase(page: Page, bytes: Uint8Array): Promise<void> {
  // The file comes over the network: a megabyte as an argument takes seconds.
  await page.route("**/big-log.db", (route) =>
    route.fulfill({ body: Buffer.from(bytes), contentType: "application/octet-stream" }),
  );
  const load = () =>
    page.evaluate(async () => {
      const file = new Uint8Array(await (await fetch("/big-log.db")).arrayBuffer());
      const { dbWorker } = window as unknown as { dbWorker: Worker };
      return new Promise<string | null>((done) => {
        const answered = (ev: MessageEvent<{ id: number; ok: boolean; error?: string }>) => {
          if (ev.data.id !== -10) return;
          dbWorker.removeEventListener("message", answered);
          done(ev.data.ok ? null : (ev.data.error ?? "failed"));
        };
        dbWorker.addEventListener("message", answered);
        dbWorker.postMessage({ id: -10, op: "import", bytes: file });
      });
    });
  // The app may have a transaction open: not between its statements.
  await expect.poll(load, { timeout: 60_000 }).toBeNull();
  await page.unroute("**/big-log.db");
  await page.reload();
}
