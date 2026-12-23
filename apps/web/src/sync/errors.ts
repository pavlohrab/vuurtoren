import { type PlaceKind, placeName } from "@app/db";
import { OurError, looksTechnical } from "../services/errors.js";

/** Why a sync place did not answer as expected, in words Settings can show (whole, also when long). */
export class SyncPlaceError extends OurError {
  override readonly name: string = "SyncPlaceError";
  /** The place refused this device's sign-in (a 401): sync stops (`isRefused` in @app/db). */
  readonly refused: boolean;
  /** No answer came at all (offline, a wrong address). Any answer, even a 500, is not this. */
  readonly unreachable: boolean;
  /** The place asked to wait this long before the next try (a 429's Retry-After). */
  readonly retryAfterMs?: number;
  /** A start (Try again, opening the app) may try before the wait ends: the person may have fixed it. */
  readonly startSkipsWait: boolean;
  constructor(
    message: string,
    opts: {
      refused?: boolean;
      unreachable?: boolean;
      retryAfterMs?: number;
      startSkipsWait?: boolean;
    } = {},
  ) {
    super(message);
    this.refused = opts.refused === true;
    this.unreachable = opts.unreachable === true;
    if (opts.retryAfterMs !== undefined) this.retryAfterMs = opts.retryAfterMs;
    this.startSkipsWait = opts.startSkipsWait === true;
  }
}

/** What a failed sync says when no answer came from the place. */
export const cannotReach = (kind: PlaceKind): string => `Cannot reach ${placeName(kind)}.`;

/**
 * A phone pairs with its computer again by scanning, and nobody typed a token there. Only where a
 * person typed the sync token does the sentence name it.
 */
const refusedText = (kind: PlaceKind, typed: boolean): string =>
  kind === "computer"
    ? "Your computer did not accept this device. Press Scan the code again and scan the QR code on your computer."
    : typed
      ? `${placeName(kind, "The")} did not accept the sync token.`
      : `${placeName(kind, "The")} did not accept this device.`;

/**
 * Your server or computer did not accept this device's sync token (a 401). Trying again cannot
 * help, so sync stops until this device connects again.
 */
export class TokenRefusedError extends SyncPlaceError {
  override readonly name: string = "TokenRefusedError";
  constructor(kind: PlaceKind = "server", message?: string, typed = false) {
    super(message ?? refusedText(kind, typed), { refused: true });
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
      "The server logged this device out. Press Stop syncing, then connect this device again.",
    );
  }
}

/** How long a 429 asks to wait (its Retry-After in seconds), or a minute when it does not say. */
export function retryAfterMs(res: Response): number {
  const seconds = Number(res.headers.get("retry-after"));
  return (seconds > 0 ? seconds : 60) * 1000;
}

/**
 * A readable error from a failed response. A Vuurtoren server or computer answers
 * `{ ok: false, error }` with a sentence we wrote, so it is shown as it is. The JSON `error` or
 * `message` of anything else (a proxy, a WebDAV server) comes with the place in front. The status
 * is shown when there is no text, or when it only makes sense to a developer (a crash with a file
 * path). A proxy's 502-504 without our sentence says the place can't be reached.
 */
export async function readError(res: Response, kind: PlaceKind): Promise<SyncPlaceError> {
  let detail = "";
  let ours = false;
  try {
    const text = await res.text();
    const parsed = JSON.parse(text) as { ok?: unknown; error?: unknown; message?: unknown };
    detail = String(parsed.error ?? parsed.message ?? "");
    ours = kind !== "webdav" && parsed.ok === false && typeof parsed.error === "string";
  } catch {
    // Not JSON: the status says enough.
  }
  // A proxy's 502-504 without our sentence: the place behind it did not answer.
  if (!ours && res.status >= 502 && res.status <= 504) {
    return new SyncPlaceError(cannotReach(kind), { unreachable: true });
  }
  return new SyncPlaceError(
    detail && !looksTechnical(detail)
      ? ours
        ? detail
        : `${placeName(kind, "The")} returned an error: ${detail}`
      : `${placeName(kind, "The")} returned an error (${res.status}). Try again later.`,
  );
}
