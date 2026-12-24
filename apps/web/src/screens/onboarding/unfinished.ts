import { type LanguageProfile, type Minutes, type ProfileSource, defaultProfile } from "@app/core";
import { START_LEVEL_KEY, type StoryLevel } from "../../services/stories.js";
import { readLocal, readLocalJSON, writeLocal, writeLocalJSON } from "../../storage/local.js";
import type { LevelEstimate } from "./FirstSteps.js";
import { FIRST_STEP, type StepId, isStep } from "./order.js";

/** Where the onboarding wizard keeps its step and answers (kept apart so the shell reads it cheaply). */
export const ONBOARDING_DRAFT = "vuurtoren.onboarding";

/**
 * Onboarding was started and not finished. The profile is saved early (after "Do you use
 * Anki?"), so a profile alone doesn't mean it's done: the app sends the learner back until the
 * last step clears the draft.
 */
export function onboardingUnfinished(): boolean {
  return readLocal(ONBOARDING_DRAFT) !== null;
}

/**
 * Every question has its answer: the visit is over, or at its last step, whose line says what Today
 * has. The day is the same then as after Open Today.
 */
export function onboardingAnswered(): boolean {
  const draft = readLocalJSON(ONBOARDING_DRAFT) as Partial<Draft> | undefined;
  return !onboardingUnfinished() || draft?.step === "ready" || draft?.step === "practise";
}

/** The step and the answers so far. Fields with `?` are not in a draft of 0.4.x. */
export interface Draft {
  step: StepId;
  lang: string;
  sources: ProfileSource[];
  /** Suggested decks were pre-ticked once (later visits keep the learner's choice). */
  decksInit: boolean;
  /** Continue without Anki or no decks: start fresh. */
  noAnki: boolean;
  /** The answer to "Do you use Anki?" (null: not answered yet). */
  usesAnki: boolean | null;
  /** Import the Anki decks and review in Vuurtoren (else keep using Anki). */
  move: boolean;
  profile: LanguageProfile;
  /**
   * "I already use Vuurtoren on another device" was pressed. It stays for the whole visit, also
   * after Back: with it, a device that syncs has joined here (joined.ts).
   */
  otherDevice?: boolean;
  /** The page that a row of Connect your phone opened. */
  connect?: "computer" | "server" | undefined;
  /** What came in from Anki: words to convert, and reviews that say a level. */
  converts?: boolean;
  reviewsKnown?: boolean;
  /** The level that was chosen or checked. */
  level?: StoryLevel | undefined;
  /** The level step shows the 20 words, or what they said. */
  check?: "words" | "result" | undefined;
  estimate?: LevelEstimate | undefined;
  minutes?: Minutes;
  /** The Anki decks have moved in: from then on the words live in Vuurtoren. */
  moved?: boolean;
}

/** What a step of its own file gets. */
export interface StepProps {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  next: () => void;
  back: () => void;
}

const fresh = (): Draft => ({
  step: FIRST_STEP,
  lang: "nl",
  sources: [],
  decksInit: false,
  noAnki: false,
  usesAnki: null,
  move: true,
  profile: defaultProfile("nl"),
});

export function readDraft(): Draft {
  const saved = readLocalJSON(ONBOARDING_DRAFT) as Partial<Draft> | undefined;
  if (!saved || typeof saved !== "object") {
    // Starting over: the level an earlier run found no longer applies.
    writeLocal(START_LEVEL_KEY, null);
    return fresh();
  }
  const d = { ...fresh(), ...saved };
  if (d.step === "language") return { ...d, step: FIRST_STEP };
  // A step of 0.4.x that is gone ("first") was the last one.
  return isStep(d.step) ? d : { ...d, step: "ready" };
}

export function writeDraft(d: Draft | null): void {
  writeLocalJSON(ONBOARDING_DRAFT, d);
}
