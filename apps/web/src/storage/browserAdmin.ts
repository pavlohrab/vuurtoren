import { type DataAdmin, type VuurtorenRepository, databaseStats } from "@app/db";
import { forgetCarryOver } from "../services/carryOver.js";
import { markRestored } from "../services/restored.js";
import { forgetOnTheWay } from "../services/settingsOnTheWay.js";

/** The part of the web driver backup needs (see `@app/db/web`). */
export interface BackupDriver {
  exec(sql: string): Promise<Record<string, unknown>[]>;
  exportFile(): Promise<Uint8Array>;
  importFile(bytes: Uint8Array): Promise<void>;
  /** Let go of the database at once (the browser worker). */
  terminate?(): void;
}

/**
 * Backup/restore of the browser (OPFS) database. Reads run under the repository's lock so
 * no transaction is open while the file is copied.
 */
export function createBrowserAdmin(repo: VuurtorenRepository, driver: BackupDriver): DataAdmin {
  return {
    info: () =>
      repo.exclusive(async () => ({
        ...(await databaseStats(driver as Parameters<typeof databaseStats>[0])),
        deviceId: repo.deviceId,
      })),
    exportBackup: () => repo.exclusive(() => driver.exportFile()),
    importBackup: (bytes) =>
      new Promise((done, fail) => {
        void repo.exclusive(async () => {
          try {
            await driver.importFile(bytes);
          } catch (e) {
            fail(e);
            return;
          }
          forgetCarryOver(localStorage);
          forgetOnTheWay(localStorage);
          markRestored(localStorage);
          // This page still has the old device id and a sync may be halfway: nothing it writes
          // may reach the restored data. Its calls wait here until the page reloads.
          driver.terminate?.();
          done();
          await new Promise(() => undefined);
        });
      }),
  };
}
