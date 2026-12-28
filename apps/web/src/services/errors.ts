/**
 * Plain-language errors. Transport errors from the language server (NLP) and
 * AnkiConnect arrive as technical strings, often through the server's RPC, so they are
 * recognised by their message rather than their class. Each becomes a cause the learner can
 * understand, one next step, and the original text as details.
 */

import type { AIError } from "@app/ai";
import { lostConnection } from "@app/core";
import { DEMO_SITE } from "../platform/demoSite.js";
import { plural } from "../format.js";

type ErrorSource = "nlp" | "anki" | "network" | "other";

export interface FriendlyError {
  /** What went wrong, in plain words. */
  message: string;
  /** The one thing to do next. */
  next?: string;
  /** Which part of the app failed; "nlp" and "anki" are fixed in Settings. */
  source: ErrorSource;
  /** The original technical message, for a details disclosure. */
  details?: string;
  /** Where the fix is (a message says where to go, with a button that goes there). */
  go?: SettingsPlace;
}

/** A Settings section, as a button's target and label. */
export type SettingsPlace = {
  section: "words" | "reading" | "devices" | "ai" | "data";
  /** The part of the page that is folded away and has it. */
  fold?: "advanced";
  label: string;
};
export const SETTINGS_PLACES = {
  words: { section: "words", label: "Cards and new words" },
  devices: { section: "devices", label: "Your devices" },
  ai: { section: "ai", label: "AI settings" },
  data: { section: "data", label: "Data" },
  reading: { section: "reading", label: "Reading" },
  /** The address of the server that prepares texts. */
  server: { section: "devices", fold: "advanced", label: "Your devices" },
  /** AnkiConnect's address and key. */
  ankiConnect: { section: "words", fold: "advanced", label: "Cards and new words" },
} as const satisfies Record<string, SettingsPlace>;

const rawMessage = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === "string" ? e : e == null ? "" : String(e);

/** By name, with a type-only import: `@app/ai` stays out of the app's first chunk. */
const isAIError = (e: unknown): e is AIError => e instanceof Error && e.name === "AIError";

/**
 * The text without the learner's own addresses: they never go on screen or into a report. One
 * may be written without http ("192.168.1.5:8000"), so the word after "unreachable at" and
 * "parse URL from" goes too, and the host an AI error names.
 */
export function withoutAddress(text: string, e: unknown): string {
  const host = isAIError(e) ? e.address?.host : undefined;
  return (host ? text.replaceAll(host, "<server>") : text)
    .replace(/\bhttps?:\/\/[^\s)]+/g, "<server>")
    .replace(/(unreachable at |parse URL from )[^\s)]+/g, "$1<server>");
}

/** A provider's error: what to say, and whether the fix is in Settings → AI settings. */
function describeAI(e: AIError, raw: string): Omit<FriendlyError, "details"> {
  const say = (text: keyof typeof AI_TEXTS, button = false): Omit<FriendlyError, "details"> => ({
    source: "other",
    ...AI_TEXTS[text],
    ...(button ? { go: SETTINGS_PLACES.ai } : {}),
  });
  switch (e.kind) {
    case "auth":
      return say("auth", true);
    case "quota":
      return say("quota");
    case "rate-limit":
      return say("rateLimit");
    case "cors":
    case "network":
      return e.address?.check ? say("local", true) : say("offline");
    case "timeout":
      return say("timeout");
    case "model":
      return say("model", true);
    case "bad-request":
      return say("badRequest", true);
    case "unusable":
      return say("unusable", true);
    case "server":
      if (e.status !== undefined) return say("server");
      // Our own plain words stay as they are.
      return raw && !technical(raw) ? { source: "other", message: raw } : say("unusable", true);
  }
}

/**
 * An error whose message we wrote for the learner. It is shown as it is, whatever its length;
 * any other error is judged by its text (`technical`).
 */
/** Why a lesson can't start when the day's list is missing. */
export const NO_DAY_LIST = "The day's list could not be made.";

export class OurError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OurError";
  }
}

/** A move from Anki that was told to stop (`moveFromAnki`): the words stay where they live. */
export class MoveStopped extends Error {
  constructor() {
    super("The move stopped.");
    this.name = "MoveStopped";
  }
}

/** What an AI provider's error says, one entry per cause. Each text is here once. */
const AI_TEXTS = {
  auth: {
    message: "Your AI provider did not accept your API key.",
    next: "Open Settings → AI settings, enter the key again or enter a new one, and press Save key.",
  },
  quota: {
    message: "Your AI provider says that you have no credit left or have reached your limit.",
    next: "Check your account on their website.",
  },
  rateLimit: {
    message: "Your AI provider is asking you to wait.",
    next: "Try again in a few minutes.",
  },
  offline: {
    message: "Vuurtoren can't reach your AI provider.",
    next: "Check your internet connection, then try again.",
  },
  local: {
    message: "Vuurtoren can't reach your AI provider.",
    next: "Make sure that it is running and that its address is right in Settings → AI settings → Advanced. If you use Ollama or LM Studio, also follow the note under Provider.",
  },
  timeout: { message: "Your AI provider took too long to answer.", next: "Try again." },
  server: { message: "Your AI provider has a problem right now.", next: "Try again later." },
  model: {
    message: "Your AI provider can't find the AI model that is set in Vuurtoren.",
    next: "Open Settings → AI settings and choose another one under Model.",
  },
  badRequest: {
    message: "Your AI provider did not accept what Vuurtoren sent.",
    next: "Open Settings → AI settings, choose another AI model under Model, then try again.",
  },
  locked: {
    message: "Your API key is locked.",
    next: "Open Settings → AI settings, enter your passphrase under Unlock saved key and press Unlock.",
  },
  unusable: {
    message: "The AI's reply could not be read.",
    next: "Try again. If it happens again, open Settings → AI settings and choose another AI model under Model.",
  },
} as const;
/** In a lesson, said before the message of a check that failed. */
export const AI_CHECK_LEAD =
  "The AI could not check your sentence. If you go on, it will not count as right or wrong.";
/** Said before the reason when the AI could not write a story. */
export const STORY_NOT_WRITTEN = "The text couldn't be written.";

/** The saved API key needs its passphrase, once per session. Not a key the provider refused. */
export class AILockedError extends Error {
  override readonly name = "AILockedError";
  constructor() {
    super(`${AI_TEXTS.locked.message} ${AI_TEXTS.locked.next}`);
  }
}

/**
 * The AI could not check a sentence in Practice. Nothing was written, so the lesson may go on
 * without grading it. It is described by its cause.
 */
export class AICheckError extends Error {
  override readonly name = "AICheckError";
  constructor(override readonly cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/** Where adding texts works, said in the browser app, also when it has a server of its own. */
export const ADD_TEXTS_ELSEWHERE = "To add your own texts, use the desktop app.";
/** A phone paired with its computer adds texts through it: said when the computer is away. */
export const COMPUTER_AWAY =
  "Adding a text needs your computer on the same Wi-Fi, with Vuurtoren open.";
/** A phone gets its computer's sync again by scanning its code, which Your devices offers. */
export const SCAN_AGAIN = "Open Settings → Your devices and press Scan the code again.";
/** The computer moved to another sync option (410); the computer says the same (`lan.rs` MOVED). */
export const COMPUTER_MOVED =
  "Your computer syncs through another sync option now. On your phone, scan its new code, or choose that sync option in Settings → Your devices.";
/** The computer no longer knows this phone (404 to its token). */
export const COMPUTER_UNPAIRED = `Your computer did not accept this device. ${SCAN_AGAIN}`;
/** A phone paired with its computer whose sync token can't be read from the key store. */
export const COMPUTER_NO_TOKEN = `This phone no longer has its sync token for your computer. ${SCAN_AGAIN}`;
/** The computer is on Vuurtoren 0.4.3 or older: it syncs with this phone but has no `/nlp`. */
export const OLD_COMPUTER =
  "Vuurtoren on your computer is too old to add texts from your phone. Update it.";
/** The computer answered, without saying why its language server did not. */
export const COMPUTER_NO_LANGUAGE_SERVER =
  "The language server on your computer did not answer. Try again in a moment.";
/** The same for a textbook. */
export const ADD_COURSE_ELSEWHERE = "Adding a textbook needs the desktop app.";
/** On a phone, which adds a textbook through its server or computer. */
export const ADD_COURSE_ELSEWHERE_PHONE =
  "Adding a textbook needs the desktop app or your own server.";
/** Said when the server has no `/ocr/text` yet (404 or 405): the scan stays on the phone. */
export const OLD_SERVER_SCAN =
  "Your server is too old to read scanned pages. Update it, then try again.";
/** The same through the phone's computer, which answered its own `/health`. */
export const OLD_COMPUTER_SCAN =
  "Vuurtoren on your computer is too old to read scanned pages. Update it, then try again.";
/**
 * The Photo tab's note when scanned pages are read from the words ML Kit found on the phone,
 * because the server or computer can't read their photos: it has no engine (`-slim`).
 */
export const SCAN_WORDS_NO_PHOTOS =
  "Your server can't read photos, so it reads scanned pages from the words your phone found.";
export const SCAN_WORDS_NO_PHOTOS_COMPUTER =
  "Vuurtoren on your computer can't read photos, so it reads scanned pages from the words your phone found.";
/** It reads photos (`ocr`), but has no engine for scanned pages (`scanEngine` false). */
export const SCAN_WORDS_NO_SCANS =
  "Your server can read photos but not scanned pages, so it reads them from the words your phone found.";
export const SCAN_WORDS_NO_SCANS_COMPUTER =
  "Vuurtoren on your computer can read photos but not scanned pages, so it reads them from the words your phone found.";
/** Progress note when one page's photo failed to upload or was refused mid-scan. */
export const scanFallbackNote = (n: number): string =>
  `Page ${n} could not be read from its photo, so Vuurtoren reads the whole scan from the words your phone found.`;
/** The check screen of a photo that careful mode was ticked for, read the old way (`/ocr`). */
export const CAREFUL_SKIPPED =
  "The sentences were not made better with AI, because the server that prepares your texts cannot read this photo page by page.";
/** Retry of a text started with careful mode, once the AI named by the tick is no longer set up. */
export const CAREFUL_DROPPED =
  "The AI does not check the sentences this time, because the AI in Settings has changed since you started.";
/** The topic page's Practice slot when the ready check could not reach the language server. */
export const PRACTICE_NEEDS_SERVER =
  "Practice needs the server that prepares texts, and Vuurtoren can't reach it right now. Try again later.";
/** A check that needed the language server, which did not answer (`unreachable` says so). */
export class ServerUnreachableError extends OurError {
  readonly unreachable = true;
  constructor(message: string = PRACTICE_NEEDS_SERVER) {
    super(message);
    this.name = "ServerUnreachableError";
  }
}
const NO_CONNECTION = {
  message: "Vuurtoren could not reach its server.",
  next: "Check your connection, then try again.",
} as const;
/** Said by Review when only the server can give the English of the words that are left. */
export const noEnglish = (words: number) => ({
  message: `We could not get the English of ${plural(words, "word")}.`,
  next: NO_CONNECTION.next,
});
/** True when `e` says the language server did not answer (`ServerUnreachableError`). */
export const serverUnreachable = (e: unknown): boolean => e instanceof ServerUnreachableError;

/** Said where a language server was expected and does not answer. */
export const NO_LANGUAGE_SERVER_SAID =
  "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.";

/**
 * Said when a text has no analysis here and no language server can make one. The words differ
 * by device: a phone sends the learner to a computer or a server; the browser app never says
 * a server is missing.
 */
export function waitingForAnalysis(
  device: "browser" | "desktop" | "android",
  demoSite: boolean = DEMO_SITE,
): string {
  if (device === "android")
    return "This text needs your computer or a server. Add it there, and it comes here when you sync.";
  if (demoSite) return ADD_TEXTS_ELSEWHERE;
  return NO_LANGUAGE_SERVER_SAID;
}

/** True for words only a developer reads: a status, a path, a stack line, code. */
export const looksTechnical = (m: string) =>
  /HTTP \d{3}|not JSON|ECONN|fetch|TypeError|Error:|\/[a-z]+\/|\bat \w+ \(|[{}[\]]/i.test(m);

/** True for messages that only make sense to a developer. */
const technical = (m: string) => looksTechnical(m) || m.length > 160;

/**
 * The error under a plain message as the program gave it (an HTTP status, the server's words),
 * for a small line under the message and for a feedback report. For one of our own messages,
 * the error it came from. Undefined when it says no more than the message.
 */
export function underlyingError(e: unknown): string | undefined {
  let at = e;
  while (at instanceof OurError && at.cause !== undefined) at = at.cause;
  const raw = withoutAddress(rawMessage(at).trim(), at);
  return raw && raw !== describeError(e).message ? raw : undefined;
}

/** Map any thrown value to a plain message, a next step and the technical details. */
export function describeError(e: unknown, fallback = "Something went wrong."): FriendlyError {
  // A cause with no plain words of its own counts as an answer that could not be used.
  if (e instanceof AICheckError) return describeError(e.cause, AI_TEXTS.unusable.message);
  const raw = rawMessage(e).trim();
  const details = raw || undefined;
  const withDetails = (f: Omit<FriendlyError, "details">): FriendlyError =>
    details ? { ...f, details } : f;

  if (e instanceof OurError && raw)
    return {
      source: "other",
      message: raw,
      ...(raw === NO_LANGUAGE_SERVER_SAID ? { go: SETTINGS_PLACES.server } : {}),
    };

  if (e instanceof AILockedError)
    return { source: "other", ...AI_TEXTS.locked, go: SETTINGS_PLACES.ai };

  if (isAIError(e)) {
    const said = describeAI(e, raw);
    return said.message === raw ? said : { ...said, details: withoutAddress(raw, e) };
  }

  if (raw.includes("no language server on this device")) {
    // A browser on its own says where texts are added, and no server is missing.
    if (DEMO_SITE) return withDetails({ source: "nlp", message: ADD_TEXTS_ELSEWHERE });
    return withDetails({
      source: "nlp",
      message: "On a phone, a new text is prepared by your server or your computer.",
      next: "Connect your server, or add the text on your computer: it comes here when you sync.",
      go: SETTINGS_PLACES.devices,
    });
  }
  if (/^NLP\b/.test(raw) || /NLP service/.test(raw)) {
    if (/no answer within/.test(raw)) {
      return withDetails({
        source: "nlp",
        message: "The server that prepares texts took too long to answer.",
        next: "Long texts take a while; try again, or import a shorter part.",
      });
    }
    if (/unreachable|HTTP 50[234]/.test(raw)) {
      return withDetails({
        source: "nlp",
        message:
          "Vuurtoren can't reach the server that prepares texts, so the text could not be analyzed.",
        next: "Check that it is running and that its address is right in Settings → Your devices → Advanced, then try again.",
        go: SETTINGS_PLACES.server,
      });
    }
    // The server said why in words ("The page could not be fetched (HTTP 404).", "The PDF is
    // password-protected."): show that, not a general line.
    const said = /^NLP \S+: HTTP 4\d\d (.{8,200})$/s.exec(raw)?.[1]?.trim();
    if (said && /^[A-Z][^{}<>]*[.!]$/.test(said)) {
      // "Check it" only where the learner can: their own file or link.
      const theirs = /\b(PDF|EPUB|file|page|link|site|web address)\b/i.test(said);
      return withDetails({
        source: "nlp",
        message: said,
        next: theirs ? "Check it and try again." : "Try again.",
      });
    }
    return withDetails({
      source: "nlp",
      message: "The server that prepares texts could not process it.",
      next: "Press Try again. If it fails again, the technical details below help when you report it.",
    });
  }
  if (/AnkiConnect|Anki is not reachable|Anki not reachable/.test(raw)) {
    if (/no answer within/.test(raw)) {
      return withDetails({
        source: "anki",
        go: SETTINGS_PLACES.words,
        message: "Anki did not answer in time.",
        next: "Close any open dialog in Anki, then try again.",
      });
    }
    if (/origin not allowed|forbidden|403/.test(raw)) {
      return withDetails({
        source: "anki",
        go: SETTINGS_PLACES.ankiConnect,
        message: "Anki refused the connection from Vuurtoren.",
        next: "Open Settings → Cards and new words and press Connect to Anki.",
      });
    }
    if (/cannot reach|not reachable|HTTP 5\d\d|not JSON/.test(raw)) {
      return withDetails({
        source: "anki",
        go: SETTINGS_PLACES.words,
        message: "Anki is not reachable.",
        next: "Open Anki with the AnkiConnect add-on installed, then try again.",
      });
    }
    if (/API v1|Anki ≥/.test(raw)) {
      return withDetails({
        source: "anki",
        go: SETTINGS_PLACES.words,
        message: "This needs a newer Anki and AnkiConnect.",
        next: "Update Anki and the AnkiConnect add-on, then try again.",
      });
    }
    return withDetails({
      source: "anki",
      go: SETTINGS_PLACES.words,
      message: "Anki could not do this.",
      next: "Check Anki for a message, then try again.",
    });
  }
  if (lostConnection(raw)) {
    return withDetails({
      source: "network",
      ...NO_CONNECTION,
    });
  }
  if (raw && !technical(raw)) return { source: "other", message: raw };
  return withDetails({ source: "other", message: fallback, next: "Try again." });
}

/** One line for a toast: the message and the next step. */
export function errorText(e: unknown, fallback?: string): string {
  const f = describeError(e, fallback);
  return f.next ? `${f.message} ${f.next}` : f.message;
}
