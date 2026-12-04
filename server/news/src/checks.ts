const tokens = (s: string): string[] => s.toLowerCase().match(/\p{L}+|\d+/gu) ?? [];

/** The share of the text's words that sit in copied runs, and those runs in the text's words. */
export interface Copied {
  share: number;
  runs: string[];
}

// Share of the text's words that sit inside a run of n words that also occurs in the facts.
export function copiedRuns(text: string, facts: string, n = 5): Copied {
  const words = tokens(text);
  if (words.length === 0) return { share: 0, runs: [] };
  const source = tokens(facts);
  const runs = new Set<string>();
  for (let i = 0; i + n <= source.length; i++) runs.add(source.slice(i, i + n).join(" "));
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
