/**
 * The one rule for numbers that go by what the learner did: whatever writes an answer, a tap, a
 * card or a mark makes every number that reads them old. The rule stands around the services, so a
 * page can't forget it.
 */
import type { Query, QueryClient } from "@tanstack/react-query";
import { saving } from "./screens/answerSaves.js";
import type { AppServices } from "./services/types.js";
import { TODAY_KEYS } from "./todayQuery.js";

/** What reads the answers, taps, words and cards, by the first part of its key. */
const READERS: ReadonlySet<unknown> = new Set([
  ...TODAY_KEYS.map(([key]) => key),
  "moreToday",
  "firstWeek",
  "practice",
  "review",
  "activity",
  "progress",
  "words",
  "learner",
  "textWords",
  "texts",
  "suggested-words",
  "route",
  "wordSkills",
  "wordRungs",
  "grammarScores",
]);
/** Those of grammar that go by answers. The others ask the server and go by texts. */
const GRAMMAR: ReadonlySet<unknown> = new Set(["scores", "practised"]);
/** How many exercises are due, as Practice counts them. */
const isCount = ({ queryKey: [first, second] }: Query): boolean =>
  first === "practice" && second === "overview";
/** Offers with a number that start a lesson. On screen they are read again at once. */
const OFFERS: ReadonlySet<unknown> = new Set(["slips", "moreToday"]);

type Writer = {
  [K in keyof AppServices]-?: NonNullable<AppServices[K]> extends (
    ...args: never[]
  ) => Promise<unknown>
    ? K
    : never;
}[keyof AppServices];

/** The services that write them. A sync tells `learnerChanged` itself, once changes came in. */
const WRITERS: ReadonlySet<PropertyKey> = new Set<Writer>([
  "answerExercise",
  "markTopicPractised",
  "answerReview",
  "undoReview",
  "recordLookup",
  "recordClozeAnswer",
  "finishSegment",
  "markNotRead",
  "deleteText",
  "addToAnki",
  "addSuggestedToAnki",
  "removeWord",
  "dismissSuggestion",
  "learnNext",
  "undoLearnNext",
  "markKnown",
  "undoKnown",
  "resetWordState",
  "relearnWord",
  "setWordState",
  "savePlacement",
  "mergeWords",
  "mergePair",
  "addStarterLevels",
  "setStarterFrom",
  "addUnitWords",
  "addMissingUnitWords",
  "learnNextForUnit",
  "importPackage",
  "convertAnkiWords",
  "moveFromAnki",
  "saveSettings",
  "addConversationWord",
  "checkBookItem",
  "saveLanguageProfile",
  "syncAnki",
]);
/** The same for a press that is kept first: they give the save, and that writes. */
const KEEPERS: ReadonlySet<PropertyKey> = new Set<keyof AppServices>([
  "keepReview",
  "keepUndo",
  "keepKnown",
]);
/** A tap in a text is one word met: only the offers and Practice's count go by it. */
const TAPS: ReadonlySet<PropertyKey> = new Set<Writer>(["recordLookup"]);

/**
 * A press on one word that reads before it writes. It is on its way from the press, so what starts a
 * lesson waits for it. Review and the piles of Words have a line of their own that does the same
 * (screens/saveLine.ts).
 */
const PRESSES: ReadonlySet<PropertyKey> = new Set<Writer>([
  "markKnown",
  "undoKnown",
  "recordLookup",
]);

const reads = ({ queryKey: [first, second] }: Query): boolean =>
  READERS.has(first) || (first === "grammar" && GRAMMAR.has(second));

/**
 * Something was written: what reads it is old, and is read again when it is next shown. Only offers
 * on the screen are read again at once, so a lesson starts no reads with its answers. A read
 * that began before the write would come back as new with old numbers: it is dropped, or begins again
 * when a page waits for it.
 */
export async function learnerChanged(qc: QueryClient, onlyOffers = false): Promise<void> {
  const old = (q: Query) => (onlyOffers ? OFFERS.has(q.queryKey[0]) || isCount(q) : reads(q));
  const underWay = (q: Query) => q.state.fetchStatus === "fetching";
  const again = new Set(
    qc
      .getQueryCache()
      .findAll({ type: "active", predicate: old })
      .filter((q) => OFFERS.has(q.queryKey[0]) || underWay(q)),
  );
  // Also a first read: a refetch alone would wait for the one that is under way.
  await qc.cancelQueries({ predicate: (q) => old(q) && underWay(q) });
  void qc.invalidateQueries({ predicate: old, refetchType: "none" });
  void qc.refetchQueries({ predicate: (q) => again.has(q) });
}

/**
 * A plan of the day was made or changed: the slips of Practice leave its words out. Those in view
 * are read again at once, and a read under way begins again. The count compares the plan itself
 * while it is made, so it is only marked.
 */
export async function planChanged(qc: QueryClient): Promise<void> {
  const slips = { queryKey: ["slips", "practice"] };
  await qc.cancelQueries({ ...slips, predicate: (q) => q.state.fetchStatus === "fetching" });
  void qc.invalidateQueries({ predicate: isCount, refetchType: "none" });
  void qc.invalidateQueries(slips);
}

/** The services, with the rule around those that write. */
export function watchLearner(services: AppServices, qc: QueryClient): AppServices {
  type Call = (...args: unknown[]) => Promise<unknown>;
  const watched = async (write: () => Promise<unknown>, onlyOffers = false) => {
    try {
      return await write();
    } finally {
      // Also after a failure: a part of it can be saved.
      await learnerChanged(qc, onlyOffers);
    }
  };
  return new Proxy(services, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver);
      if (typeof value !== "function") return value;
      if (KEEPERS.has(name))
        return (...args: unknown[]) => {
          const save = (value as (...args: unknown[]) => Call).apply(target, args);
          return () => watched(save);
        };
      if (!WRITERS.has(name)) return value;
      return (...args: unknown[]) => {
        const write = watched(() => (value as Call).apply(target, args), TAPS.has(name));
        return PRESSES.has(name) ? saving(write) : write;
      };
    },
  });
}
