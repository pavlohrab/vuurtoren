/** Why "Say this sentence" cannot work on this device, and the line that says what to do. */

/**
 * `denied`: the microphone isn't allowed. `none`: there is no microphone. `stt`: the device can't
 * turn speech into text. `dutch`: a phone that can, without Dutch yet. `server`: nothing here
 * can listen without a server.
 */
export type MicCause = "denied" | "none" | "stt" | "dutch" | "server";

/** Where the app runs, because each place has its own way to allow the microphone. */
export type MicPlace = "phone" | "desktop" | "linux" | "browser";

/** An error whose cause is already known, such as one from Android's speech recognition. */
export class MicError extends Error {
  override readonly name = "MicError";
  constructor(
    override readonly cause: MicCause,
    message?: string,
  ) {
    super(message);
  }
}

/**
 * The cause behind an error, or null when another try can help. It goes by the name, because
 * WebKit's OverconstrainedError (what the Linux app throws without a microphone) is not a
 * DOMException.
 */
export function micCause(err: unknown): MicCause | null {
  if (err instanceof MicError) return err.cause;
  switch ((err as { name?: unknown } | null | undefined)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "none";
    default:
      return null;
  }
}

const DENIED: Record<MicPlace, string> = {
  phone:
    "Vuurtoren is not allowed to use the microphone. Allow it in Settings → Apps → Vuurtoren → Permissions → Microphone. You can skip this one.",
  desktop:
    "Vuurtoren is not allowed to use the microphone. Allow it in your computer's settings, under Privacy and security → Microphone. You can skip this one.",
  linux:
    "Vuurtoren cannot use the microphone. Check in your computer's sound settings that the microphone is connected and turned on. You can skip this one.",
  browser:
    "Vuurtoren is not allowed to use the microphone. Press the icon to the left of the web address, then allow Microphone. You can skip this one.",
};
const OTHER: Record<Exclude<MicCause, "denied">, string> = {
  none: "No microphone was found on this device. You can skip this one.",
  stt: "This device cannot turn speech into text. You can skip this one.",
  dutch:
    "This phone can't turn Dutch speech into text yet. Open your phone's settings, search for “speech” and download Dutch. You can skip this one.",
  server: "Speaking needs the server that prepares texts. You can skip this one.",
};

const LINUX_NONE =
  "Vuurtoren can't use a microphone on this computer. Check that a microphone is connected, or skip this exercise.";

/** The line for a cause. A refusal differs from place to place, and Linux has its own. */
export function micLine(cause: MicCause, place: MicPlace): string {
  if (cause === "denied") return DENIED[place];
  return cause === "none" && place === "linux" ? LINUX_NONE : OTHER[cause];
}
