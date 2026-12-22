/**
 * Each grammar topic's level, without the grammar content: the start of the app needs only this
 * (a text's grammar level), and the content is 404 KB. grammarLevels.test.ts keeps it equal to
 * @app/content; when a topic is added there, add its level here.
 */
import type { CefrLevel, GrammarTopic } from "@app/content";

export const GRAMMAR_LEVELS: Readonly<Record<string, CefrLevel>> = {
  "dates-and-time": "A1",
  "de-het": "A1",
  "modal-verbs": "A1",
  numbers: "A1",
  "plural-nouns": "A1",
  "possessive-pronouns": "A1",
  questions: "A1",
  negation: "A1",
  "spelling-rules": "A1",
  "personal-pronouns": "A1",
  imperative: "A1",
  "present-tense": "A1",
  "word-order-v2": "A1",
  demonstratives: "A1",
  "adjective-inflection": "A2",
  comparison: "A2",
  diminutives: "A2",
  "hebben-or-zijn": "A2",
  "indefinite-pronouns": "A2",
  inversion: "A2",
  conjunctions: "A2",
  "object-pronouns": "A2",
  prepositions: "A2",
  "reflexive-verbs": "A2",
  "separable-verbs": "A2",
  "irregular-verbs": "A2",
  "subordinate-clauses": "A2",
  future: "A2",
  "perfect-tense": "A2",
  "imperfect-tense": "A2",
  "verb-bracket": "A2",
  "time-manner-place": "A2",
  adverbs: "B1",
  "word-formation": "B1",
  progressive: "B1",
  "verb-pairs": "B1",
  "pronominal-adverbs": "B1",
  "te-infinitive": "B1",
  "inseparable-prefixes": "B1",
  laten: "B1",
  "modal-particles": "B1",
  "om-te-infinitive": "B1",
  "relative-pronouns": "B1",
  "indirect-speech": "B1",
  "position-verbs": "B1",
  "infinitive-as-noun": "B1",
  passive: "B1",
  "past-perfect": "B1",
  er: "B1",
  "verbs-with-prepositions": "B1",
  "niet-position": "B1",
  conditional: "B1",
  "conditional-inversion": "B2",
  "conjunctional-adverbs": "B2",
  participles: "B2",
  "impersonal-passive": "B2",
  "verb-clusters": "B2",
  "conditional-perfect": "B2",
  "flemish-dutch": "C1",
  register: "C1",
  "extended-attributes": "C1",
  subjunctive: "C1",
  "er-combined": "C1",
};

/**
 * Topics too frequent to point out or to say anything about a text's level: their detector finds
 * them in at least 10% of the 97,108 Tatoeba sentences of 5 to 14 words (Task 1.1 of 0.4.8).
 * Shares: personal-pronouns 47%, prepositions 32%, present-tense 32%, adverbs 13%; the next is
 * indefinite-pronouns at 5%. They never get a margin mark (FOCUS_ONLY in grammarMarks.ts).
 */
export const FREQUENT: ReadonlySet<string> = new Set([
  "personal-pronouns",
  "present-tense",
  "prepositions",
  "adverbs",
]);

/**
 * The topics whose detectors came in 0.4.8. The level rule (the first level holding 80% of the
 * hits) moves whenever a detector is added, so a text's grammar level uses only the topics it
 * used before 0.4.8, until the level rule is redesigned.
 */
export const NEW_IN_0_4_8: ReadonlySet<string> = new Set([
  "personal-pronouns",
  "numbers",
  "dates-and-time",
  "present-tense",
  "prepositions",
  "indefinite-pronouns",
  "adverbs",
  "infinitive-as-noun",
]);

/** Topics left out of `grammarLevel` (textLevel.ts). grammarLevels.test.ts pins both lists. */
export const OUT_OF_TEXT_LEVEL: ReadonlySet<string> = new Set([...FREQUENT, ...NEW_IN_0_4_8]);

/**
 * What the topic page offers for practice: the topic's exercises when a detector finds its
 * sentences, else AI sentences when a provider is set and the topic supports them, else nothing.
 * AI sentences are only kept when the topic's detector confirms them (packages/ai
 * validateSentence), so AI fill needs a detector and a sentence-based kind (scramble).
 */
export function practiceOffer(topic: GrammarTopic, aiReady: boolean): "practise" | "ai" | null {
  if (topic.detects.length > 0 && topic.practice.length > 0) return "practise";
  const aiFill = topic.detects.length > 0 && topic.practice.includes("scramble");
  return aiReady && aiFill ? "ai" : null;
}

/**
 * The topics whose page offers no practice: no detector finds their sentences.
 * grammarLevels.test.ts keeps the list equal to the content.
 */
const NO_PRACTICE: ReadonlySet<string> = new Set([
  "spelling-rules",
  "time-manner-place",
  "word-formation",
  "verb-pairs",
  "participles",
  "flemish-dutch",
  "register",
  "extended-attributes",
  "subjunctive",
]);

/** The topics of a level that the day's grammar may take, in the order of `GRAMMAR_LEVELS`. */
export const practicableTopics = (level: CefrLevel): string[] =>
  Object.keys(GRAMMAR_LEVELS).filter((id) => GRAMMAR_LEVELS[id] === level && !NO_PRACTICE.has(id));
