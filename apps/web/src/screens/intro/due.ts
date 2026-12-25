/**
 * Whether this start shows the intro. Only a new person sees it, and whatever goes wrong here ends
 * at the questions. The mark is the only thing that is stored.
 */
import type { AppServices } from "../../services/types.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { onboardingUnfinished } from "../onboarding/unfinished.js";
import { canDraw } from "./canDraw.js";
import { loadIntro } from "./load.js";

/** In localStorage: "seen". On this device only, never synced. */
export const INTRO_SEEN = "vuurtoren.intro";
/** The start waits this long for the facts and the intro's file. */
const WAIT_MS = 3000;

/** Seen in this visit, where the storage is blocked. */
let seenNow = false;

export function introSeen(): boolean {
  return seenNow || readLocal(INTRO_SEEN) === "seen";
}

export function markIntroSeen(): void {
  writeLocal(INTRO_SEEN, "seen");
  seenNow = readLocal(INTRO_SEEN) !== "seen";
}

interface StartFacts {
  profile: boolean;
  /** The questions were begun and not finished, or the app was opened at them or from Settings. */
  draft: boolean;
  seen: boolean;
  /** Opened with a pairing link. */
  link: boolean;
  demo: boolean;
  canDraw: boolean;
}

export function introDue(f: StartFacts): boolean {
  return f.canDraw && !(f.profile || f.draft || f.seen || f.link || f.demo);
}

type Services = Pick<AppServices, "languageProfile" | "pendingConnectLink">;
type Profile = Awaited<ReturnType<AppServices["languageProfile"]>>;

interface Start {
  answer: Promise<boolean>;
  /** What the start read, or is still reading. The app's first question takes it from here. */
  profile: { data?: Profile; pending?: Promise<Profile> };
}
const starts = new WeakMap<object, Start>();

/** The app wraps its services (App.tsx). The wrapped ones get the answer that the start has. */
export function sameStart(from: object, to: object): void {
  const start = starts.get(from);
  if (start) starts.set(to, start);
}

export function profileAtStart(services: object): Start["profile"] {
  return starts.get(services)?.profile ?? {};
}

/** At these addresses no intro comes to take over the loading screen. */
const takesOverNothing = () =>
  /^\/welcome\/?$/.test(location.pathname) ||
  (location.pathname === "/intro" &&
    new URLSearchParams(location.search).get("from") === "settings");

async function ask(services: Services, demo: boolean, start: Start): Promise<boolean> {
  const facts: StartFacts = {
    profile: false,
    draft: onboardingUnfinished() || takesOverNothing(),
    seen: introSeen(),
    link: false,
    demo,
    canDraw: true,
  };
  if (!introDue(facts)) return false;
  const pending = services.languageProfile();
  start.profile = { pending };
  try {
    const data = await pending;
    start.profile = { data };
    facts.profile = data !== null;
  } catch (e) {
    start.profile = {};
    throw e;
  }
  facts.link = !facts.profile && (await services.pendingConnectLink()) !== null;
  if (facts.profile || facts.link) markIntroSeen();
  facts.canDraw = canDraw();
  if (!introDue(facts)) return false;
  await loadIntro();
  return true;
}

/**
 * Asks for the facts and loads the intro's file. False when anything fails or takes over 3 s. One
 * answer per services object.
 */
export function introAtStart(services: Services, demo: boolean): Promise<boolean> {
  const known = starts.get(services);
  if (known) return known.answer;
  const start: Start = { answer: Promise.resolve(false), profile: {} };
  starts.set(services, start);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((done) => {
    timer = setTimeout(() => done(false), WAIT_MS);
  });
  const asked = ask(services, demo, start).catch((e: unknown) => {
    console.warn("The intro does not show:", e);
    return false;
  });
  start.answer = Promise.race([asked, late]).finally(() => clearTimeout(timer));
  return start.answer;
}
