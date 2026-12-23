/** Sentences of texts, and of plain text (Talk messages, practice sentences). */
import type { AnalyzedToken } from "@app/core";

/** Character range [start, end) of every sentence, by sentence number. */
export function sentenceSpans(tokens: readonly AnalyzedToken[]): Map<number, [number, number]> {
  const spans = new Map<number, [number, number]>();
  for (const t of tokens) {
    const s = spans.get(t.sent);
    if (s) s[1] = t.end;
    else spans.set(t.sent, [t.start, t.end]);
  }
  return spans;
}

/** The sentences of a text with their start, by its analysis when there is one on this device. */
export function sentencesOf(text: {
  content: string;
  tokens: readonly AnalyzedToken[] | null;
}): { start: number; text: string }[] {
  const { content, tokens } = text;
  if (tokens?.length)
    return [...sentenceSpans(tokens).values()].map(([start, end]) => ({
      start,
      text: content.slice(start, end),
    }));
  const parts = new Intl.Segmenter("nl", { granularity: "sentence" }).segment(content);
  return [...parts].map((p) => ({ start: p.index, text: p.segment }));
}

/** The sentence of `text` that contains `form` as a word (the whole text when none does). */
export function sentenceWith(text: string, form: string): string {
  const sentences = text.match(/[^.!?…]+[.!?…]*/gu) ?? [text];
  const word = new RegExp(
    `(^|[^\\p{L}])${form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`,
    "iu",
  );
  return (sentences.find((s) => word.test(s)) ?? text).trim();
}
