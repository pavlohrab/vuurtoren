import { type PlaceKind, placeName } from "@app/db";
import { OurError, looksTechnical } from "../services/errors.js";

/** Why a sync place did not answer as expected, in words Settings can show (whole, also when long). */
export class SyncPlaceError extends OurError {
  override readonly name: string = "SyncPlaceError";
  /** The place refused this device's sign-in (a 401): sync stops (`isRefused` in @app/db). */
  readonly refused: boolean;
  constructor(message: string, opts: { refused?: boolean } = {}) {
    super(message);
    this.refused = opts.refused === true;
  }
}

/**
 * The server did not accept this device's sync token (a 401). Trying again cannot help, so the
 * device stops syncing by itself until a Sync now works or it stops syncing.
 */
export class TokenRefusedError extends SyncPlaceError {
  override readonly name: string = "TokenRefusedError";
  constructor(kind: PlaceKind = "server", message?: string) {
    super(message ?? `${placeName(kind, "The")} did not accept the sync token.`, { refused: true });
  }
}

/**
 * The server logged this device out: its owner removed the device, started new sync or put
 * earlier sync data back. The token is gone for good, so the device connects again.
 */
export class LoggedOutError extends TokenRefusedError {
  override readonly name = "LoggedOutError";
  constructor() {
    super(
      "server",
      "The server logged this device out. Stop syncing on this device (Settings → Your devices → Stop syncing), then connect it again: open the server's page, choose Connect a phone, and scan the code or paste its link.",
    );
  }
}

/**
 * A readable error from a failed response: the server's JSON `error` or `message`, or the
 * status when there is none or it only makes sense to a developer (a crash with a file path).
 */
export async function readError(res: Response, kind: PlaceKind): Promise<SyncPlaceError> {
  let detail = "";
  try {
    const text = await res.text();
    const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
    detail = String(parsed.error ?? parsed.message ?? "");
  } catch {
    // Not JSON: the status says enough.
  }
  return new SyncPlaceError(
    detail && !looksTechnical(detail)
      ? `${placeName(kind, "The")} returned an error: ${detail}`
      : `${placeName(kind, "The")} returned an error (${res.status}). Try again later.`,
  );
}
