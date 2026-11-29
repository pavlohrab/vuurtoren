/**
 * Sentence variety in practice, automatic (VAR-1, research 29 Nov in polish-plan.md): after a
 * right answer without help, a word's next exercise prefers a sentence it hasn't shown yet;
 * after a miss, the familiar sentence comes back first. The same number of reviews and the same
 * spacing; only which sentence is picked changes. Kept on this device, per language.
 */
import type { KeyValueStorage } from "@app/ai";
import type { ExampleSentence, Grade } from "@app/core";

interface WordMemory {
  /** The sentence shown last, and whether it was answered right without help. */
  last: string;
  ok: boolean;
  /** How often each sentence was shown. */
  seen: Record<string, number>;
}
type Memory = Record<string, WordMemory>;

/** Words remembered at most (the oldest go first). */
const MAX_WORDS = 1500;
/** Sentences remembered per word at most. */
const MAX_SENTENCES = 12;

const keyOf = (lang: string) => `vuurtoren.sentences.${lang}`;

function read(storage: KeyValueStorage | undefined, lang: string): Memory {
  try {
    const raw = JSON.parse(storage?.getItem(keyOf(lang)) ?? "{}") as unknown;
    return raw && typeof raw === "object" ? (raw as Memory) : {};
  } catch {
    return {};
  }
}

/** An answer to an exercise that showed `sentence` for `key`. */
export function rememberSentence(
  storage: KeyValueStorage | undefined,
  lang: string,
  key: string,
  sentence: string,
  correct: boolean,
  grade: Grade,
): void {
  if (!storage || !sentence) return;
  const memory = read(storage, lang);
  const prev = memory[key];
  const seen = { ...(prev?.seen ?? {}) };
  seen[sentence] = (seen[sentence] ?? 0) + 1;
  const kept = Object.entries(seen)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SENTENCES);
  delete memory[key];
  // Unaided: right, and not with hints (a hint makes the grade "hard").
  memory[key] = { last: sentence, ok: correct && grade !== "hard", seen: Object.fromEntries(kept) };
  const keys = Object.keys(memory);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_WORDS))) delete memory[k];
  try {
    storage.setItem(keyOf(lang), JSON.stringify(memory));
  } catch {
    // Full storage: this lesson's variety is simply not remembered.
  }
}

/**
 * Mark each word's sentences for the ranking (`ExampleSentence.variety`, lower first): after an
 * unaided success the last sentence and often seen ones step back; after a miss the last one
 * steps forward. Words without memory are left as they are.
 */
export function markVariety(
  storage: KeyValueStorage | undefined,
  lang: string,
  words: readonly { key: string; sentences: ExampleSentence[] }[],
): void {
  const memory = read(storage, lang);
  for (const w of words) {
    const m = memory[w.key];
    for (const s of w.sentences) {
      delete s.variety;
      if (!m) continue;
      const seen = m.seen[s.text] ?? 0;
      if (m.ok) s.variety = (s.text === m.last ? 3 : 0) + Math.min(seen, 3);
      else if (s.text === m.last) s.variety = -3;
    }
  }
}
