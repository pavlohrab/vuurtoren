/** A unit's Dutch on a computer: its first sentences, from its first text in Your texts. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";

/** Longer ones take too much of the sheet. */
const LONGEST = 110;

/**
 * The first `n` whole sentences of a text. A heading or a list, which has no full stop, is not one,
 * and neither is a line that is too long.
 */
export function sentencesOf(content: string, n: number): string[] {
  const out: string[] = [];
  for (const { segment } of new Intl.Segmenter("nl", { granularity: "sentence" }).segment(
    content,
  )) {
    const s = segment.trim();
    if (!s || s.includes("\n") || s.length > LONGEST || !/^\P{Ll}.*\p{L}.*[.!?]["'”’)]*$/u.test(s))
      continue;
    out.push(s);
    if (out.length === n) break;
  }
  return out;
}

/** The first sentences of the unit's first text; empty when it has none in Your texts. */
export function useUnitSentences(courseId: string, n: number | undefined, on: boolean) {
  const services = useServices();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["unit-sentences", courseId, n],
    queryFn: async () => {
      // The unit's own page asks for the same, so it opens at once.
      const unit = await qc.fetchQuery({
        queryKey: ["unit", courseId, n],
        queryFn: () => services.unit(courseId, n!),
      });
      const textId = unit?.texts.find((t) => t.textId)?.textId;
      const view = textId ? await services.getReading(textId) : null;
      return view ? sentencesOf(view.text.content, 5) : [];
    },
    enabled: on && n !== undefined,
    // The page is whole without it.
    retry: false,
  });
}
