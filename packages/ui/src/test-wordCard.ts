import type { InspectorEntry } from "@app/core";

/** A word with no card, for the word card's tests. */
export const entry: InspectorEntry = {
  textId: "t1",
  tokenIndex: 1,
  surface: "woont",
  lemma: "wonen",
  key: "wonen",
  label: "new",
  state: "unknown",
  pKnown: 0.1,
  pos: "VERB",
  glosses: ["to live"],
  decks: [],
  inAnki: false,
  anki: {
    status: "absent",
    noteIds: [],
    cardIds: [],
    prioritized: false,
    markedKnown: false,
    overridden: false,
  },
  sentence: "Ze woont in Utrecht.",
  sentenceHighlight: [3, 8],
};
