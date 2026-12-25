/** One example of a topic on a computer's sheet, and the bar of its score. */
import type { GrammarTopic } from "@app/content";
import type { TopicScore } from "@app/core";
import { Lit, Meter } from "@app/ui";

/** Up to this many letters stay on one line of the sheet, so nothing under it moves. */
const ONE_LINE = 45;

/** The Dutch of an example, with the places of the words between its `**`. */
export function litSpans(nl: string): { text: string; spans: [number, number][] } {
  let text = "";
  const spans: [number, number][] = [];
  nl.split("**").forEach((part, i) => {
    const from = text.length;
    text += part;
    if (i % 2 && part) spans.push([from, text.length]);
  });
  return { text, spans };
}

/**
 * The topic's first example with marked words that fits on one line, else its first one.
 * `at` is its place in the list.
 */
export function sheetExample(topic: GrammarTopic) {
  const all = topic.examples.map((e, at) => ({ ...litSpans(e.nl), en: e.en, at }));
  return all.find((e) => e.spans.length > 0 && e.text.length <= ONE_LINE) ?? all[0];
}

/** The topic's example with its words lit, for `NextUp`'s `line`. */
export function TopicLine({ topic }: { topic: GrammarTopic }) {
  const example = sheetExample(topic);
  return example ? <Lit text={example.text} spans={example.spans} /> : null;
}

/** The share that was right. Empty before the first answer. The words beside it say the number. */
export const TopicMeter = ({ score }: { score: TopicScore | undefined }) => (
  <Meter value={score?.answers ? score.percent : 0} />
);
