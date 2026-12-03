const tokens = (s: string): string[] => s.toLowerCase().match(/\p{L}+|\d+/gu) ?? [];

// Share of the text's words that sit inside a run of n words that also occurs in the facts.
export function copiedShare(text: string, facts: string, n = 5): number {
  const words = tokens(text);
  if (words.length === 0) return 0;
  const source = tokens(facts);
  const runs = new Set<string>();
  for (let i = 0; i + n <= source.length; i++) runs.add(source.slice(i, i + n).join(" "));
  const covered = new Array<boolean>(words.length).fill(false);
  for (let i = 0; i + n <= words.length; i++) {
    if (runs.has(words.slice(i, i + n).join(" "))) covered.fill(true, i, i + n);
  }
  return covered.filter(Boolean).length / words.length;
}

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
