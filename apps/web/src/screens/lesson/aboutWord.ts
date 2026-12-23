import type { Exercise } from "@app/core";

/** The word an exercise asks for, as the exercise knows it. */
export interface AboutWord {
  key: string;
  /** Its English. */
  meaning?: string | undefined;
  /** The word as the exercise's sentence has it. */
  form?: string | undefined;
}

/** Undefined for a grammar topic: its sentence is about the rule, not about a word. */
export function aboutWord({
  kind,
  key,
  prompt,
  answer,
  fromTopic,
}: Exercise): AboutWord | undefined {
  if (fromTopic || kind === "topic-cloze" || kind === "pairs") return undefined;
  const meaning =
    kind === "meaning-choice"
      ? answer
      : kind === "word-choice" || kind === "write"
        ? prompt.text
        : prompt.hint;
  const form = prompt.sentence && prompt.blank ? prompt.sentence.slice(...prompt.blank) : undefined;
  return { key, meaning, form };
}
