/**
 * What a word pair says in English: the text shown for a tapped word, from the English pieces its
 * Dutch word was paired with.
 *
 * The pairing cuts "doesn't" into "doesn" and "'t", and it may give a word pieces from two ends of
 * the sentence. The numbers of the pieces are shared with the language server and stored with
 * texts, so the pieces stay as they are and the words are put together here.
 */
import type { AnalyzedToken, SentencePairs } from "../reading/types.js";

type Piece = SentencePairs["englishTokens"][number];

const words = (list: string) => new Set(list.split(" "));

/** Words that belong to the sentence and not to one word of it, whatever its part of speech. */
const SMALL = words(
  "a an the to i you he she it we they me him us them my your his her its our their",
);
const MODALS = "will would shall should can could may might must";
const BE = "am is are was were be been being";
const DO = "do does did";
const HAVE = "have has had";
/** The same for a verb: its auxiliaries, a negation, and what stands before or after its subject. */
const SMALL_FOR_VERB = words(
  `${MODALS} ${BE} ${DO} ${HAVE} ` +
    "not no never only just also but this that these those every there",
);
/** The auxiliaries that are the meaning itself of a Dutch verb: "Wilt u …" is "Would you …". */
const OWN_AUXILIARIES: [RegExp, Set<string>][] = [
  [/^(kunnen|moeten|mogen|willen|zullen)$/, words(MODALS)],
  [/hebben$/, words(HAVE)],
  [/^zijn$/, words(BE)],
  [/^doen$/, words(DO)],
];
/**
 * The same, for a verb that is paired with the auxiliary alone: "word" is "be", "hoeft" is "have
 * (to)", "gaan koken" is "will cook" and "liet … bouwen" is "had … built". Beside another word
 * that word says it: "was … becoming" is "becoming".
 */
const OWN_WHEN_ALONE: typeof OWN_AUXILIARIES = [
  ...OWN_AUXILIARIES,
  [/^worden$/, words(BE)],
  [/^(moeten|hoeven|laten)$/, words(HAVE)],
  [/^gaan$/, words("will would shall")],
  [/^(horen|dienen)$/, words("should must")],
];
const AUXILIARIES = words(`${MODALS} ${BE} ${DO} ${HAVE}`);
/** What is left of these without "n't", and "cannot", by the auxiliary they are made with. */
const NEGATED: Record<string, string> = { ca: "can", cannot: "can", wo: "will", sha: "shall" };
/** What a verb is made with ("give up", "look at"). */
const PARTICLES = words(
  "about across after again along apart around at away back by down for from in into off on onto out " +
    "over past round through together under up with",
);
const ARTICLE = /^(a|an|the)$/i;
const OTHER_FUNCTION_WORDS = words("and or as of than if so");

const lower = (w: string) => w.toLocaleLowerCase("en").replace(/’/g, "'");

/** The Dutch word of a pair, as far as it decides which English words are small beside it. */
type DutchWord = Pick<AnalyzedToken, "pos" | "lemma">;
const VERB: DutchWord = { pos: "VERB", lemma: "" };
const isVerb = (nl: DutchWord) => nl.pos === "VERB" || nl.pos === "AUX";

function isSmall(w: string, nl: DutchWord): boolean {
  // "doesn't" is a small word as "does" is, and "he's" as "he" is.
  const [base = "", end] = lower(w).split("'");
  if (SMALL.has(base)) return true;
  if (!isVerb(nl)) return false;
  if (OWN_AUXILIARIES.some(([verb, own]) => verb.test(nl.lemma) && own.has(base))) return false;
  return SMALL_FOR_VERB.has(base) || end === "t";
}

/**
 * Only auxiliaries, and none of them the verb's own: "maak" in "Ik maak me zorgen" (I am worried)
 * is not "am".
 */
function isOnlyAuxiliary(all: readonly string[], nl: DutchWord): boolean {
  // Without a lemma we do not know whose auxiliary it is.
  if (nl.pos !== "VERB" || !nl.lemma) return false;
  const bases = all.map((w) => {
    const base = lower(w).replace(/(n't|'.*)$/, "");
    return NEGATED[base] ?? base;
  });
  const own = (w: string) =>
    OWN_WHEN_ALONE.some(([verb, list]) => verb.test(nl.lemma) && list.has(w));
  return bases.every((w) => AUXILIARIES.has(w)) && !bases.some(own);
}

/** Can the word be the meaning on its own? "Away" can for "weg", not for a verb or a noun. */
const isContent = (w: string, nl: DutchWord) =>
  !isSmall(w, isVerb(nl) ? nl : VERB) &&
  !OTHER_FUNCTION_WORDS.has(lower(w)) &&
  (nl.pos === "ADV" || nl.pos === "ADP" || !PARTICLES.has(lower(w)));

/** The usual second halves of a contraction. After these the first half can be a word. */
const ENDING = /^'(s|m|re|ve|ll|d|t)$/;

/** Is the piece at `n` the second half of a word ("'t" of "doesn't"), not a word in quotes? */
function isSecondHalf(pieces: readonly Piece[], n: number): boolean {
  const before = pieces[n - 1];
  const p = pieces[n];
  return (
    !!p &&
    !!before &&
    /^['’]./.test(p.text) &&
    before.end === p.start &&
    /[\p{L}\p{N}]$/u.test(before.text)
  );
}

/** Is the piece at `n` a word without the half after it: "can" of "can't", not "doesn"? */
function standsAlone(pieces: readonly Piece[], n: number): boolean {
  if (!isSecondHalf(pieces, n + 1)) return true;
  const half = lower(pieces[n + 1]!.text);
  if (!ENDING.test(half)) return false;
  const first = lower(pieces[n]!.text);
  return half !== "'t" || first === "can" || !first.endsWith("n");
}

/** Pieces next to each other, with the words they make. */
interface Run {
  first: number;
  last: number;
  end: number;
  words: string[];
}

function runsOf(english: string, pieces: readonly Piece[], en: readonly number[]): Run[] {
  const given = [...new Set(en)].filter((n) => pieces[n]).sort((a, b) => a - b);
  const kept = new Set<number>();
  for (const n of given) {
    const whole = isSecondHalf(pieces, n)
      ? kept.has(n - 1)
      : given.includes(n + 1) || standsAlone(pieces, n);
    if (whole) kept.add(n);
  }
  const runs: Run[] = [];
  for (const n of kept) {
    const p = pieces[n]!;
    const run = runs.at(-1);
    const between = run ? english.slice(run.end, p.start) : "";
    if (run && (between === "" || between === "-")) {
      run.words.push(run.words.pop()! + between + p.text);
    } else {
      const word = p.text.replace(/^['’](?=.)/, "");
      if (run?.last === n - 1) run.words.push(word);
      else runs.push({ first: n, last: n, end: p.end, words: [word] });
    }
    Object.assign(runs.at(-1)!, { last: n, end: p.end });
  }
  return runs;
}

/**
 * The English of a pair: the pieces `en` of `english`, for the Dutch word `nl`.
 * Undefined when they are no meaning.
 *
 * - A contraction is shown as it is written, and half of one is left out.
 * - Words next to each other are shown as they are.
 * - Of words that stand apart, the small ones go ("does … know" is "know"). What is left is the
 *   meaning when it stands together, or when it is a verb and its particle ("give … up") or its
 *   object ("ring the bell", "make such a fuss").
 */
export function pairText(
  english: string,
  pieces: readonly Piece[],
  en: readonly number[],
  nl: DutchWord,
): string | undefined {
  // "geen" beside "don't … a": without "'t" the rest says the opposite.
  const negated = en.some(
    (n) => isSecondHalf(pieces, n) && lower(pieces[n]!.text) === "'t" && !en.includes(n - 1),
  );
  if (negated && !isVerb(nl)) return undefined;
  const runs = runsOf(english, pieces, en);
  const said = new Map(runs.map((r) => [lower(r.words.join(" ")), r]));
  if (said.size < 2) {
    const all = runs[0]?.words;
    return all && !isOnlyAuxiliary(all, nl) ? all.join(" ") : undefined;
  }
  // The English of a pronoun or an article is a small word itself.
  if (nl.pos === "PRON" || nl.pos === "DET") return undefined;
  const [first, second, ...more] = [...said.values()].filter(
    (r) => !r.words.every((w) => isSmall(w, nl)),
  );
  if (!first?.words.some((w) => isContent(w, nl)) || more.length) return undefined;
  if (!second) return first.words.join(" ");
  if (!isVerb(nl)) return undefined;
  const between = second.first === first.last + 2 ? pieces[first.last + 1]!.text : "";
  if (ARTICLE.test(between)) return [...first.words, between, ...second.words].join(" ");
  const object = between && /^an?$/i.test(second.words[0]!);
  if (!object && !second.words.every((w) => PARTICLES.has(lower(w)))) return undefined;
  // "pick the … up": the article belongs to the words left out.
  const start = [...first.words];
  while (ARTICLE.test(start.at(-1)!)) start.pop();
  return [...start, ...second.words].join(" ");
}

/** A verb's English without the small words at its ends: "went with her" is "went with". */
export function withoutSmallWords(text: string): string {
  const all = text.split(/\s+/).filter(Boolean);
  while (all.length && isSmall(all[0]!, VERB)) all.shift();
  while (all.length && isSmall(all.at(-1)!, VERB)) all.pop();
  return all.join(" ");
}
