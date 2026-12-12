import { type PlaceKind, placeName } from "@app/db";

/** Why a sync place did not answer as expected, in words Settings can show. */
export class SyncPlaceError extends Error {
  override readonly name = "SyncPlaceError";
}

/** A readable error from a failed response (a JSON `error`/`message`, or the status). */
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
    detail
      ? `${placeName(kind, "The")} returned an error: ${detail}`
      : `${placeName(kind, "The")} returned an error (${res.status}). Try again later.`,
  );
}
