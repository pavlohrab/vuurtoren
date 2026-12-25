/**
 * Asking for support, quietly. The Support button lives in the menu all the time; the card in
 * Library shows up at every 10 openings of the app and stays until it is answered. Don't ask
 * again is final, also when it was chosen in an older version. Counted on this device only:
 * nothing is synced or sent anywhere.
 */
import { readLocalJSON, writeLocalJSON } from "./storage/local.js";

/**
 * Where Support goes: "Why I made it" on the website, which has the bunq.me and Ko-fi
 * links. Not those links themselves: Google Play does not allow an app to link to another way
 * of paying.
 */
export const SUPPORT_URL = "https://vuurtoren.app/#why";

/** What Vuurtoren keeps and sends, on the website. */
export const PRIVACY_URL = "https://vuurtoren.app/privacy";

/** Openings of the app from one ask to the next. */
const ASK_EVERY = 10;

const KEY = "vuurtoren-support";

export type SupportState = {
  /** Starts of the app. */
  opens: number;
  /** The opening at which the card was last answered (Support or Not now); null before that. */
  askedAt: number | null;
  /** "Don't ask again": the card never comes back. */
  never: boolean;
};

const EMPTY: SupportState = { opens: 0, askedAt: null, never: false };

export function countOpening(state: SupportState): SupportState {
  return { ...state, opens: state.opens + 1 };
}

/** Whether the card should show now. */
export function shouldAsk(state: SupportState): boolean {
  return !state.never && state.opens - (state.askedAt ?? 0) >= ASK_EVERY;
}

/**
 * The stored state; anything missing or malformed counts as a fresh start. 0.4 counted days of
 * use (`days`, `askedAt`): those are left, so an old count asks for nothing.
 */
export function readSupport(): SupportState {
  const raw = readLocalJSON(KEY);
  if (!raw || typeof raw !== "object") return EMPTY;
  const r = raw as { opens?: unknown; askedAtOpen?: unknown; never?: unknown };
  return {
    opens: typeof r.opens === "number" && r.opens >= 0 ? Math.floor(r.opens) : 0,
    askedAt: typeof r.askedAtOpen === "number" ? r.askedAtOpen : null,
    never: r.never === true,
  };
}

export function writeSupport({ opens, askedAt, never }: SupportState): void {
  writeLocalJSON(KEY, { opens, askedAtOpen: askedAt, never });
}

/** The card was answered: the next ask is ten openings from now. */
export function answerSupport(never: boolean): void {
  const state = readSupport();
  writeSupport(never ? { ...state, never } : { ...state, askedAt: state.opens });
}

/** Count one start of the app. */
export function recordUse(): void {
  writeSupport(countOpening(readSupport()));
}

const COUNTED = "vuurtoren-counted";

/** One opening for each start of the app or session of a tab: a reload is not another. */
export function countStart(): void {
  try {
    if (sessionStorage.getItem(COUNTED)) return;
    sessionStorage.setItem(COUNTED, "1");
  } catch {
    // No session storage: every load counts.
  }
  recordUse();
}
