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

// Written numbers up to twenty. "een" is left out: it is mostly the article.
const WRITTEN = new Map(
  "één twee drie vier vijf zes zeven acht negen tien elf twaalf dertien veertien vijftien zestien zeventien achttien negentien twintig"
    .split(" ")
    .map((w, i) => [w, String(i + 1)]),
);
// Ordinals up to twentieth. They count in the facts only: "de derde dag" allows "drie", while
// a text's "voor het eerst" needs no 1 in the facts.
const ORDINAL = new Map(
  (
    "eerste tweede derde vierde vijfde zesde zevende achtste negende tiende elfde twaalfde " +
    "dertiende veertiende vijftiende zestiende zeventiende achttiende negentiende twintigste"
  )
    .split(" ")
    .map((w, i) => [w, String(i + 1)]),
);
const CALENDAR = new Set(
  (
    "maandag dinsdag woensdag donderdag vrijdag zaterdag zondag januari februari maart april mei " +
    "juni juli augustus september oktober november december"
  ).split(" "),
);
const SCALE: Record<string, number> = {
  duizend: 1e3,
  miljoen: 1e6,
  mln: 1e6,
  miljard: 1e9,
  mld: 1e9,
};
// A number keeps its separators ("18.00", "1,24", "31.000.000"), with an optional scale word
// after it; or a word that may be a written number or a day or month name.
// A digit ordinal ("3e", "2de", "8ste") keeps its ending.
const NUMBER_OR_WORD =
  /(\d+(?:[.,:]\d+)*)(?:(e|de|ste)\b|\s+(duizend|miljoen|mln|miljard|mld)\b)?|\p{L}+/giu;

// The values a number or word can stand for; any shared value is a match. Ordinals have a
// value only in the facts.
function valuesOf(m: RegExpMatchArray, facts: boolean): string[] {
  const [raw, digits, ordinal, scale] = m;
  if (!digits) {
    const w = raw.toLowerCase();
    const value = WRITTEN.get(w) ?? (facts ? ORDINAL.get(w) : undefined);
    return value ? [value] : CALENDAR.has(w) ? [w] : [];
  }
  if (ordinal) return facts ? [String(Number(digits))] : [];
  const [head = "", ...rest] = digits.split(/[.,:]/);
  // "09.00" and "9:00" are the same time; "1,24" and "1.24" the same amount.
  const forms = [[String(Number(head)), ...rest].join(".")];
  // "31.000.000" may be a whole number with thousands separators.
  if (rest.length && rest.every((g) => g.length === 3))
    forms.push(String(Number(head + rest.join(""))));
  // "18.00" is also "18" ("18 uur").
  if (rest.length === 1 && /^0+$/.test(rest[0]!)) forms.push(String(Number(head)));
  if (!scale) return forms;
  return forms.map((f) => String(Math.round(Number(f) * SCALE[scale.toLowerCase()]!)));
}

/**
 * The numbers, amounts, times, dates and day or month names of a text that are not in its
 * facts, as written in the text, each once.
 */
export function numbersNotInFacts(text: string, facts: string): string[] {
  const known = new Set([...facts.matchAll(NUMBER_OR_WORD)].flatMap((m) => valuesOf(m, true)));
  const missing = new Set<string>();
  for (const m of text.matchAll(NUMBER_OR_WORD)) {
    const values = valuesOf(m, false);
    if (values.length && !values.some((v) => known.has(v))) missing.add(m[0].replace(/\s+/g, " "));
  }
  return [...missing];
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
