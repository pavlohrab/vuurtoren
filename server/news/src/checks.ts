// A word keeps its apostrophe: "euro's" is one word.
const WORD = /\p{L}+(?:['’]\p{L}+)*|\d+/gu;
const fold = (w: string) => w.toLowerCase().replace(/’/g, "'");
const tokens = (s: string): string[] => (s.match(WORD) ?? []).map(fold);

// Words that join the parts of a name or title: "de Tweede Kamer", "minister van Defensie".
const GLUE = new Set(
  "de het een van in op aan voor met en bij uit naar over door te tot om of der den".split(" "),
);

// The headline of each facts line ("source: headline. summary"), as [start, end) offsets.
// A headline may be in Title Case, so its capitals do not mark names.
function headlines(facts: string): [number, number][] {
  const spans: [number, number][] = [];
  let at = 0;
  for (const line of facts.split("\n")) {
    const colon = line.indexOf(":");
    if (colon >= 0) {
      const dot = line.indexOf(".", colon);
      spans.push([at + colon, at + (dot >= 0 ? dot : line.length)]);
    }
    at += line.length + 1;
  }
  return spans;
}

// The facts' words with whether each is capitalized inside a sentence, which marks a name.
function sourceWords(facts: string): { word: string; name: boolean }[] {
  const titles = headlines(facts);
  let end = 0;
  return [...facts.matchAll(WORD)].map((m) => {
    // A word right after the start, an end mark or a line break starts a sentence.
    const starts = end === 0 || /[.!?:\n]/.test(facts.slice(end, m.index));
    end = m.index + m[0].length;
    const inTitle = titles.some(([a, b]) => m.index > a && m.index < b);
    return { word: fold(m[0]), name: !starts && !inTitle && /^\p{Lu}/u.test(m[0]) };
  });
}

// A run is a name or fixed title when most of its words are names, or when it is names
// joined by glue words. Such runs are not counted as copied.
const nameRun = (run: { word: string; name: boolean }[]): boolean => {
  const names = run.filter((w) => w.name).length;
  return names * 2 > run.length || (names > 0 && run.every((w) => w.name || GLUE.has(w.word)));
};

/** The share of the text's words that sit in copied runs, and those runs in the text's words. */
export interface Copied {
  share: number;
  runs: string[];
}

// Share of the text's words that sit inside a run of n words that also occurs in the facts.
// Runs that are names or fixed titles in the facts do not count.
export function copiedRuns(text: string, facts: string, n = 5): Copied {
  const words = tokens(text);
  if (words.length === 0) return { share: 0, runs: [] };
  const source = sourceWords(facts);
  const runs = new Set<string>();
  for (let i = 0; i + n <= source.length; i++) {
    const run = source.slice(i, i + n);
    if (!nameRun(run)) runs.add(run.map((w) => w.word).join(" "));
  }
  const covered = new Array<boolean>(words.length).fill(false);
  for (let i = 0; i + n <= words.length; i++) {
    if (runs.has(words.slice(i, i + n).join(" "))) covered.fill(true, i, i + n);
  }
  // Neighboring copied words join into one run.
  const spans: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (!covered[i]) continue;
    let j = i;
    while (j < words.length && covered[j]) j++;
    spans.push(words.slice(i, j).join(" "));
    i = j;
  }
  return { share: covered.filter(Boolean).length / words.length, runs: spans };
}

export const copiedShare = (text: string, facts: string, n = 5): number =>
  copiedRuns(text, facts, n).share;

export function slugify(title: string): string {
  return title
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}
