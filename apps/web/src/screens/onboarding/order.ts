/**
 * Which steps the first visit has for a person, and in which order.
 */
import { PROFILE_LANGUAGES } from "@app/core";

/** Every step in the order the first visit can show them (each person sees some of them). */
const ORDER = [
  "language",
  "uses",
  "join",
  "server",
  "choice",
  "anki",
  "decks",
  "apkg",
  "destinations",
  "moving",
  "placement",
  // The Anki words become Vuurtoren words, then what the reviews say you know.
  "convert",
  "known",
  "level",
  "minutes",
  "starter",
  // A phone that joined: its dictionary and recordings.
  "phone",
  // Three questions with the first words, opened from the last step.
  "practise",
  "ready",
] as const;
export type StepId = (typeof ORDER)[number];

export interface VisitFacts {
  /** The app on an Android phone. */
  phone: boolean;
  /** AnkiConnect needs Anki on a computer: a phone or an iPad brings its decks in as a file. */
  ankiFile: boolean;
  /** This device joined data of another one, and there the words live in Vuurtoren or in Anki. */
  joined: "native" | "anki" | null;
  /** The profile of that data is here: its first sync has finished. */
  hasProfile: boolean;
  /** Yes to "Do you use Anki?". */
  anki: boolean;
  /** Keep using Anki, so the words stay there. */
  keepsAnki: boolean;
  /** No deck is ticked: Vuurtoren makes its own in Anki. */
  freshDecks: boolean;
  /** A phone that is not connected yet. */
  asksServer: boolean;
  /** "I already use Vuurtoren on another device" was pressed. */
  otherDevice: boolean;
  /** Notes came in that can become Vuurtoren words. */
  converts: boolean;
  /** The reviews of the Anki words say how much Dutch this person knows. */
  reviewsKnown: boolean;
}

/** The language is asked only when there is more than one to choose. */
export const FIRST_STEP: StepId =
  PROFILE_LANGUAGES.filter((l) => l.enabled).length > 1 ? "language" : "uses";

export function visitSteps(f: VisitFacts): StepId[] {
  const steps: StepId[] = FIRST_STEP === "language" ? ["language", "uses"] : ["uses"];
  if (f.otherDevice && !f.joined) return [...steps, "join", "ready"];
  if (f.asksServer) steps.push("server");
  const fromReviews: StepId[] = [
    ...(f.converts ? (["convert"] as const) : []),
    ...(f.reviewsKnown ? (["known"] as const) : []),
  ];
  if (f.anki && f.ankiFile) {
    // A deck file here would say that the words live in Vuurtoren, on every device. So there is
    // none beside words in Anki, nor before the first sync says where they live.
    if (!f.joined ? f.phone || !f.keepsAnki : f.joined === "native" && f.hasProfile)
      steps.push("apkg", ...fromReviews);
  } else if (f.anki && !f.joined) {
    steps.push("choice", "anki", "decks", "destinations");
    if (f.keepsAnki) steps.push(...(f.freshDecks ? (["placement"] as const) : []));
    else if (!f.freshDecks) steps.push("moving", ...fromReviews);
  }
  // The other device has answered the rest.
  if (f.joined) return [...steps, ...(f.phone ? (["phone"] as const) : []), "ready"];
  steps.push("level");
  // With words in Anki there are no lessons, so no minutes and no new words.
  if (!(f.anki && f.keepsAnki && !f.phone)) steps.push("minutes", "starter");
  return [...steps, "ready"];
}

const rank = (id: string) => (ORDER as readonly string[]).indexOf(id);

/** The step after `id`. For an id that is not in the list, the first later one that is. */
export function nextStep(id: string, f: VisitFacts): StepId {
  const at = rank(id);
  return (at < 0 ? undefined : visitSteps(f).find((s) => rank(s) > at)) ?? "ready";
}

/** The step before `id`, or the first one. */
export function stepBefore(id: string, f: VisitFacts): StepId {
  const steps = visitSteps(f);
  return steps.findLast((s) => rank(s) < rank(id)) ?? steps[0]!;
}

/** "Step 2 of 5": a step that is not in the list counts as the last one before it. */
export function stepNumber(id: string, f: VisitFacts): { at: number; of: number } {
  const steps = visitSteps(f);
  return { at: Math.max(1, steps.filter((s) => rank(s) <= rank(id)).length), of: steps.length };
}

/** Does the first visit know this step? */
export const isStep = (id: unknown): id is StepId =>
  typeof id === "string" && (ORDER as readonly string[]).includes(id);
