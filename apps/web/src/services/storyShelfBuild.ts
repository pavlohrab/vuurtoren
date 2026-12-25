/**
 * The story shelf's summary, made at build time from content/stories/stories.json by a Vite plugin
 * (vite.config.ts, `virtual:story-shelf`). The shelf shows covers, how much of each
 * story you know and how many words are new: for that it needs each story's words, not their
 * analysis, sentences or English. So a story here is its card plus its word shapes: every
 * different (text, lemma, alternatives, split verb, unlisted, part of speech, Zipf, name) of its
 * words, with how often it occurs.
 * The full stories load only when one opens. No imports: the build runs this in Node.
 */

/**
 * [text, lemma, alternative lemmas, split verb (1) or not (0), unlisted (1) or not (0), count,
 * part of speech, Zipf, name (1) or not (0)]: what the reader's coverage and new words need.
 */
type WordShape = [string, string, string[], 0 | 1, 0 | 1, number, string, number, 0 | 1];

export interface ShelfStory {
  slug: string;
  title: string;
  level: string;
  /** Counted as `countWords` of @app/db does for the text it becomes. */
  words: number;
  summary: string;
  kind: string;
  credit?: string;
  /** Its first sentence. */
  line: string;
  /** The story's words that count for coverage and level (no numbers or particles). */
  shapes: WordShape[];
  /** The grammar topics it has, once per hit (for its grammar level). */
  topics: string[];
}

interface Packed {
  slug: string;
  title: string;
  level: string;
  words: number;
  summary: string;
  kind: string;
  credit?: string;
  content: string;
  /** [lemma, alt, pos, morph, dep, head, sent, start, end, flags, particleOf, zipf, ...] */
  tokens: [
    string,
    string[],
    string,
    string,
    string,
    number,
    number,
    number,
    number,
    number,
    number | null,
    number,
    ...unknown[],
  ][];
  grammar?: [string, number[], string?][];
}

export function firstLine(content: string): string {
  const [first] = new Intl.Segmenter("nl", { granularity: "sentence" }).segment(content);
  return first?.segment.split("\n")[0]!.trim() ?? "";
}

export function buildShelf(bundle: { stories: Packed[] }): ShelfStory[] {
  return bundle.stories.map((p) => {
    const split = new Set<number>();
    for (const t of p.tokens) if (t[10] !== null) split.add(t[10]);
    const shapes = new Map<string, WordShape>();
    p.tokens.forEach((t, i) => {
      const [lemma, alt, pos, , , , , start, end, flags, particleOf, zipf] = t;
      // A word, not a number, not a detached particle (those count with their verb).
      if (!(flags & 1) || flags & 4 || particleOf !== null) return;
      const text = p.content.slice(start, end);
      const shape: WordShape = [
        text,
        lemma,
        alt,
        split.has(i) ? 1 : 0,
        flags & 8 ? 1 : 0,
        0,
        pos,
        zipf,
        flags & 2 ? 1 : 0,
      ];
      const key = JSON.stringify([...shape.slice(0, 5), ...shape.slice(6)]);
      const had = shapes.get(key) ?? shape;
      had[5] += 1;
      shapes.set(key, had);
    });
    return {
      slug: p.slug,
      title: p.title,
      level: p.level,
      words: p.content.match(/\p{L}+/gu)?.length ?? 0,
      summary: p.summary,
      kind: p.kind,
      ...(p.credit ? { credit: p.credit } : {}),
      line: firstLine(p.content),
      shapes: [...shapes.values()],
      topics: (p.grammar ?? []).map((g) => g[0]),
    };
  });
}
