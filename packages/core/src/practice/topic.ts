/**
 * Topic exercises: a short session for one grammar topic, built with the ordinary
 * generators but only from sentences in which the topic's detector fired.
 *
 * - Sentence kinds (scramble, topic-cloze) take every hit sentence as its own item; a topic cloze
 *   also needs the topic's word family (topicCloze.ts).
 * - Word kinds (separable, perfect, gender, adjective-e, verb-form) take the words of the hits
 *   (chosen by the caller); their example sentences are narrowed to hit sentences, so a
 *   separable-verb exercise is always built on a sentence where the verb really splits.
 */
import { STEP_OF } from "./choose.js";
import { generate } from "./generate.js";
import { unknownOthers } from "./known.js";
import { shuffle, type Rng } from "./rng.js";
import { TOPIC_CLOZE_FAMILIES, topicCloze } from "./topicCloze.js";
import type { Exercise, ExampleSentence, ExerciseKind, WordData } from "./types.js";

/** A sentence in which the topic was detected. */
export interface TopicSentence {
  text: string;
  translation?: string;
  /** The English is machine-made (the offline translator or the AI): no topic cloze. */
  machineEnglish?: boolean;
  /** [start, end) spans of the construction's words in `text` (UTF-16); at least one. */
  marks: [number, number][];
  /** The detector's note, shown after answering. */
  note?: string;
  source: "text" | "ai" | "tatoeba";
  /** Practice key of the answer (normally the lemma of the first marked word; a topic cloze is
   * keyed by its blanked word instead). */
  key: string;
}

export interface TopicSessionInput {
  /** The grammar page the session is for: every exercise carries it, with `fromTopic`. */
  topicId: string;
  /** Exercise kinds of the topic page (`practice:` in its front matter). */
  kinds: readonly ExerciseKind[];
  sentences: readonly TopicSentence[];
  /** Words of the hits, for the word kinds; also the distractor pool. */
  words: readonly WordData[];
  /** When a word was last asked, 0 for never: those that waited longest come first. */
  lastAsked?: (key: string) => number;
  /** Number of exercises (default 10). */
  size?: number;
  /** Does the learner know this word form? Absent: every word counts as known. */
  known?: (form: string) => boolean;
}

/** Fewest exercises a topic session needs; with fewer there is no session. */
export const MIN_TOPIC_ITEMS = 5;
/** Most exercises a session has on one key, over the word kinds and the topic cloze (not scramble). */
export const MAX_PER_KEY = 2;

/** Kinds built from a sentence alone (no word data needed). */
export const SENTENCE_KINDS: ReadonlySet<ExerciseKind> = new Set<ExerciseKind>([
  "scramble",
  "topic-cloze",
]);

/**
 * True when a topic session with these kinds can use AI sentences: a sentence kind other than the
 * topic cloze (an AI sentence's English is machine-made, which the topic cloze shows).
 */
export function aiCanFillTopic(kinds: readonly ExerciseKind[]): boolean {
  return kinds.some((k) => SENTENCE_KINDS.has(k) && k !== "topic-cloze");
}

/** Same sentence? Whitespace and case do not count. */
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Keep only the example sentences that are hit sentences of the topic. */
export function sentencesWithHits(
  sentences: readonly ExampleSentence[],
  hits: Iterable<string>,
): ExampleSentence[] {
  const wanted = new Set([...hits].map(norm));
  return sentences.filter((s) => wanted.has(norm(s.text)));
}

/** A one-sentence pseudo-word so the scramble generator can work on a topic sentence. */
function sentenceItem(s: TopicSentence): WordData {
  const [start, end] = s.marks[0] ?? [0, 0];
  const example: ExampleSentence = { text: s.text, target: [start, end], source: s.source };
  if (s.translation) example.translation = s.translation;
  return {
    key: s.key,
    lemma: s.key,
    pos: "X",
    glosses: [],
    zipf: 0,
    state: "learning",
    pKnown: 0,
    sentences: [example],
  };
}

/**
 * Sentences with at most one unknown word first, in a random order; then the rest by fewest
 * unknown words, ties in a random order. Among equals the learner's own texts and the other
 * sources take turns, so the server's 400 examples do not crowd out the learner's 40.
 */
export function orderTopicSentences(
  sentences: readonly TopicSentence[],
  known: (form: string) => boolean,
  rng: Rng,
): TopicSentence[] {
  const scored = shuffle(sentences, rng).map((s) => ({
    s,
    n: Math.max(1, unknownOthers(s.text, [0, 0], known)),
  }));
  // A stable sort keeps the shuffled order within each count.
  scored.sort((x, y) => x.n - y.n);
  const out: TopicSentence[] = [];
  for (let from = 0; from < scored.length;) {
    let to = from;
    while (to < scored.length && scored[to]!.n === scored[from]!.n) to++;
    const equals = scored.slice(from, to).map((x) => x.s);
    out.push(
      ...takeTurns(
        equals.filter((s) => s.source === "text"),
        equals.filter((s) => s.source !== "text"),
      ),
    );
    from = to;
  }
  return out;
}

/** One of each list in turn; what is left of the longer one at the end. */
function takeTurns<T>(a: readonly T[], b: readonly T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]!);
    if (i < b.length) out.push(b[i]!);
  }
  return out;
}

/**
 * Build a topic session: exercises of the topic's kinds, word and sentence exercises
 * interleaved, at most MAX_PER_KEY per key (scramble excepted) and one per sentence. Empty when
 * nothing fits.
 */
export function buildTopicSession(input: TopicSessionInput, rng: Rng): Exercise[] {
  const size = Math.max(1, input.size ?? 10);
  const hitTexts = input.sentences.map((s) => s.text);
  const wordKinds = input.kinds.filter((k) => !SENTENCE_KINDS.has(k));
  const sentenceKinds = input.kinds.filter((k) => SENTENCE_KINDS.has(k));

  const fromWords: Exercise[] = [];
  const pool = [...input.words];
  // A stable sort: words asked on the same day stay shuffled.
  const last = input.lastAsked ?? (() => 0);
  for (const w of shuffle(input.words, rng).sort((a, b) => last(a.key) - last(b.key))) {
    const narrowed: WordData = { ...w, sentences: sentencesWithHits(w.sentences, hitTexts) };
    for (const kind of shuffle(wordKinds, rng)) {
      const ex = generate(kind, narrowed, pool, rng);
      if (ex) fromWords.push(ex);
    }
  }

  const family = TOPIC_CLOZE_FAMILIES[input.topicId];
  const fromSentences: Exercise[] = [];
  const known = input.known ?? (() => true);
  for (const s of orderTopicSentences(input.sentences, known, rng)) {
    for (const kind of sentenceKinds) {
      const ex =
        kind === "topic-cloze"
          ? family
            ? topicCloze(s, family, rng)
            : null
          : generate(kind, sentenceItem(s), pool, rng);
      if (!ex) continue;
      if (s.note && !ex.explanation) ex.explanation = s.note;
      fromSentences.push(ex);
    }
  }

  // Interleave the two streams, skipping a key used MAX_PER_KEY times or a repeated sentence.
  const out: Exercise[] = [];
  const seen = new Set<string>();
  const perKey = new Map<string, number>();
  const a = [...fromWords];
  const b = [...fromSentences];
  while (out.length < size && (a.length || b.length)) {
    for (const src of [a, b]) {
      const ex = src.shift();
      if (!ex || out.length >= size) continue;
      const sentence = ex.kind === "topic-cloze" ? ex.prompt.sentence : ex.answer;
      const text = sentence && SENTENCE_KINDS.has(ex.kind) ? `s\u0000${norm(sentence)}` : null;
      // A scramble's key is the topic's marker word (niet, te, er), the same on every sentence:
      // only the per-sentence rule limits it.
      const used = perKey.get(ex.key) ?? 0;
      if (ex.kind !== "scramble" && used >= MAX_PER_KEY) continue;
      if (text && seen.has(text)) continue;
      perKey.set(ex.key, used + 1);
      if (text) seen.add(text);
      out.push({ ...ex, topic: input.topicId, fromTopic: true });
    }
  }
  return out;
}

/** What makes a topic exercise another one: its sentence, or for a word kind its word. */
const identity = (ex: Exercise) =>
  SENTENCE_KINDS.has(ex.kind)
    ? norm((ex.kind === "topic-cloze" ? ex.prompt.sentence : ex.answer) ?? "")
    : `${ex.kind}\u0000${ex.key}`;

/**
 * The exercise for a missed one at the end of its topic session: another of the same topic, on an
 * easier step where the topic has one, never harder. `shown` are the session's exercises, not to
 * be repeated. null when the topic has no other.
 */
export function topicComeBack(
  missed: Exercise,
  shown: readonly Exercise[],
  input: Omit<TopicSessionInput, "size">,
  rng: Rng,
): Exercise | null {
  const had = new Set([missed, ...shown].map(identity));
  // Without the shown ones, which would take the places a word has in a session.
  const sentences = input.sentences.filter((s) => !had.has(norm(s.text)));
  const steps = [...new Set(input.kinds.map((k) => STEP_OF[k]))]
    .filter((step) => step < STEP_OF[missed.kind])
    .sort((a, b) => b - a);
  for (const step of [...steps, STEP_OF[missed.kind]]) {
    const kinds = input.kinds.filter((k) => STEP_OF[k] === step);
    // As many as there can be: a word kind can still give a word that was shown.
    const size = sentences.length + input.words.length * kinds.length;
    const other = buildTopicSession({ ...input, sentences, kinds, size }, rng).find(
      (ex) => !had.has(identity(ex)),
    );
    if (other) return other;
  }
  return null;
}
