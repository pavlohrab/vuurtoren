/**
 * Opening the saved database in the browser, apart from the worker so it can be tested. The
 * files can be busy: the worker of the page before keeps them until its last statement ends.
 * Busy is told apart from no storage at all (a private window) by the error, and only the second
 * gets an in-memory database.
 */
import type { OpenedDb } from "./protocol.js";

/** The options of `installOpfsSAHPoolVfs` used here. */
export interface PoolOptions {
  name: string;
  preserveOnInitFailure?: boolean;
  forceReinitIfPreviouslyFailed?: boolean;
}

/** Another worker holds the saved database. The data is there; try again. */
export class DatabaseBusyError extends Error {
  override readonly name = "DatabaseBusyError";
}

/** What opening needs from the browser and sqlite-wasm (fakes in tests). */
export interface OpenSteps<Pool> {
  install(opts: PoolOptions): Promise<Pool>;
  /** Open the database in the installed pool. */
  use(pool: Pool): OpenedDb;
  /** Is there saved data of the pool `name`? */
  hasSaved(name: string): Promise<boolean>;
  /** An empty in-memory database, for a browser without storage. */
  memory(cause: unknown): OpenedDb;
}

/** The error for a file another access handle holds (older Safari: InvalidStateError). */
function isBusy(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === "NoModificationAllowedError" || name === "InvalidStateError";
}

/**
 * One try to open the saved database.
 * @throws DatabaseBusyError while another worker holds the files; any other error when there is
 * saved data that does not open
 */
export async function openOnce<Pool>(steps: OpenSteps<Pool>, name: string): Promise<OpenedDb> {
  const pool = `opfs-sahpool-${name}`;
  // Asked first: installing makes empty files.
  const saved = await steps.hasSaved(pool);
  try {
    return steps.use(
      await steps.install({
        name: pool,
        // By default a failed start DELETES the pool's files, so the whole saved database, when
        // the other worker lets go of them at that moment.
        preserveOnInitFailure: true,
        // By default the first failure is remembered and every later try fails with it.
        forceReinitIfPreviouslyFailed: true,
      }),
    );
  } catch (err) {
    if (isBusy(err)) {
      throw new DatabaseBusyError(err instanceof Error ? err.message : String(err), {
        cause: err,
      });
    }
    if (saved) throw err;
    return steps.memory(err);
  }
}
