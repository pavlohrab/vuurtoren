/** The line that corrects a wrong choice: "de gracht is the canal. The garden is de tuin." */
import type { Exercise } from "./types.js";

const words = (list: string) => new Set(list.trim().split(/\s+/));

/** English nouns that read wrong with "the" when nothing else is said: "love", "drinking water". */
const NO_THE = words(`
  absence abuse access accountability advice aggression agriculture aid alcohol aluminium
  amazement amber ammunition anger applause architecture art assistance asylum attention audio
  autumn availability baggage basketball beauty beer behavior behaviour being biology blood bread
  breakfast bronze butter cancer care chaos cheese childbirth childcare chocolate civilization
  clarity clothing coffee cola comfort communication compensation concentration concrete
  confidence confusion consumption cooperation copper corruption cotton courage cream creativity
  crime culture cycling damage danger data daylight death democracy depression destiny destruction
  dinner discipline discrimination drought dust ease economics education electricity employment
  energy enforcement enthusiasm equality equipment evidence evolution exile expertise faith fame
  fashion fat fatherhood fear feedback fiction fishing flour flu food football fraud freedom
  friendship fruit fuel fun gas genocide gold grass gratitude greed grief growth hair ham harm
  harmony haste hatred health healthcare heat heaven hell heritage hockey homework honesty honey
  honor honour hope hospitality housing humanity humour hunger ice imagination immigration
  imprisonment independence inflation influenza information infrastructure injustice ink
  innovation integration integrity intelligence internet involvement iron jam jazz joy juice
  justice knowledge labour laughter leadership leather legislation leisure liberation life
  lighting literature livestock logic logistics love luck luggage lunch luxury magic mail
  maintenance mankind mathematics meat mercy metal migration milk misery mobility money motherhood
  motivation mud music nature news nobility noise nonsense obesity oil oxygen pain paint panic
  paper parking participation passion pasta patience peace peat perfume permission philosophy
  photography physics plastic pleasure poetry poison poker politics porridge postage poverty power
  practice praise prevention pride privacy progress proof propaganda prosperity protection
  psychology publicity radiation rain rainfall rape reality recognition recovery relief religion
  research resistance respect responsibility revenge rice rubbish safety salt sand satisfaction
  science sex shame shipping silence silver slavery sleep smoke snow soap society software
  solidarity soup splendour spring stability steel strength stress stuff sugar suicide summer
  supervision support sustainability sweat swimming tea technology tennis tension terror theft
  therapy thunder tobacco trade traffic training transparency transport transportation treason
  trouble trust uncertainty understanding underwear unemployment unity unrest upbringing violence
  volleyball warmth water wealth weed well-being wheat wine winter wisdom wood wool work yoga
  youth
`);

/** The same for two words, where the last one alone can have it. */
const NO_THE_TOGETHER = new Set([
  "air conditioning",
  "climate change",
  "criminal law",
  "real estate",
]);

/** Days, holidays and languages: names that need no article. A month has none in Dutch. */
const NAMES = words(`
  Monday Tuesday Wednesday Thursday Friday Saturday Sunday Christmas Easter Halloween
  Christianity Islam Judaism Hinduism Buddhism Dutch English French German Spanish Italian Latin Hebrew Arabic Turkish Greek
  Irish Russian Chinese Japanese Portuguese Polish Frisian Swedish Danish Norwegian
`);

/** Ends in -s and is one thing, or takes "is" all the same. */
const ONE_WITH_S =
  /(?:ss|us|is|news|gas|atlas|canvas|lens|chaos|physics|politics|economics|mathematics|gymnastics|series|crossroads|headquarters|diabetes|pancreas|christmas|alas|bias)$/i;
const PLURALS = words("people police children men women cattle livestock feet teeth mice geese");

/** The word a noun phrase is about: "work" of "work of art", "water" of "drinking water". */
const headOf = (en: string) =>
  en
    .split(/ (?:of|from|for|in|on|at|or|with|to) /)[0]!
    .split(" ")
    .at(-1)!;

/** "-ness" and "-ism" with a few exceptions: a witness can be counted. */
const NESS = /(?<!^wit|^busi|^ill|^wilder|^weak|^har)ness$|ism$/;

const withoutThe = (en: string): boolean => {
  const head = headOf(en).toLowerCase();
  if (NO_THE_TOGETHER.has(en.toLowerCase())) return true;
  // "The loss of blood", but "loss".
  return en.toLowerCase().endsWith(head) && (NO_THE.has(head) || NESS.test(head));
};

/** A count or a pronoun, which takes no article: "around ten", "someone excellent". */
const NO_NOUN =
  /^(?:around|about|some|many|several|few|most|all|being|someone|something|this|that)\b/i;

/**
 * An English noun as a sentence says it: "the canal". Unchanged when it is no noun, has an article or
 * more than one meaning, or needs none ("love", "Monday").
 */
export function withThe(en: string, noun: boolean): string {
  if (!noun || /^(?:the|an?) |^\p{Lu}|,/u.test(en) || NO_NOUN.test(en) || withoutThe(en)) return en;
  return `the ${en}`;
}

/** Whether a Dutch word is said with its article, so it is a noun. */
export const isNoun = (nl: string): boolean => /^(?:de|het) /.test(nl);

/** A meaning without what stands in brackets. */
const plain = (en: string) => en.replace(/\s*\([^)]*\)/g, "").trim() || en;
const firstOf = (en: string) => plain(en).split(/[,;]/)[0]!.trim();

/** The article is part of the meaning: "the past". */
const HAS_THE = /^the /i;

/**
 * How the choices of an exercise are said: each with "the" ("the canal") when all of them can have
 * it, else each as it is, so that the article gives nothing away.
 */
export function choiceWords(ex: Exercise): (choice: string) => string {
  const all =
    ex.kind === "meaning-choice" &&
    !!ex.choices?.every((c) => {
      const word = ex.pairOf && Object.hasOwn(ex.pairOf, c) ? ex.pairOf[c] : undefined;
      if (!word || !isNoun(word.nl)) return false;
      return HAS_THE.test(c) || withThe(firstOf(c), true) !== firstOf(c);
    });
  return all ? (c) => (HAS_THE.test(c) ? c : `the ${c}`) : (c) => c;
}

/**
 * The right choice as the title says it, a noun by its first meaning. Null where it would need an
 * article that the app can't choose ("Dutch person").
 */
export function answerWords(ex: Exercise): string | null {
  const answer = ex.answer.replace(/\.$/, "");
  const nl = ex.kind === "meaning-choice" ? ex.pairOf?.[ex.answer]?.nl : undefined;
  if (!nl || !isNoun(nl)) return answer;
  const first = firstOf(answer);
  if (/^\p{Lu}/u.test(first) && !NAMES.has(first)) return null;
  return choiceWords(ex)(ex.answer) === ex.answer ? first : `the ${first}`;
}

/** Longer English is an explanation, not a meaning. */
const MAX_WORDS = 5;

/** One word's English for the line; null when "is" would not read well with it. */
function said({ nl, en }: { nl: string; en: string }): string | null {
  // A note, two spellings at once or the end of a sentence.
  if (/[()[\]/+.!?…:"“”]/.test(en)) return null;
  const first = en.split(/[,;]/)[0]!.trim();
  if (!first || first.split(/\s+/).length > MAX_WORDS) return null;
  if (!isNoun(nl)) return first.toLowerCase() === nl.toLowerCase() ? null : first;
  if (/^to /.test(first) || NO_NOUN.test(first)) return null;
  if (/^\p{Lu}/u.test(first) && !NAMES.has(first)) return null;
  const head = headOf(first);
  const plural = PLURALS.has(head.toLowerCase()) || (/s$/i.test(head) && !ONE_WITH_S.test(head));
  return plural && !/^an? /.test(first) ? null : withThe(first, true);
}

/**
 * The line under a wrong choice, with both words and their meanings. Null for a right answer, for a
 * choice whose word is not known, and where it would be odd English.
 */
export function correctionLine(ex: Exercise, given: string): string | null {
  const of = (choice: string) =>
    ex.pairOf && Object.hasOwn(ex.pairOf, choice) ? ex.pairOf[choice] : undefined;
  const right = of(ex.answer);
  const wrong = of(given);
  if (!right || !wrong || given === ex.answer) return null;
  const rightEn = said(right);
  const wrongEn = said(wrong);
  if (!rightEn || !wrongEn) return null;
  return `${right.nl} is ${rightEn}. ${wrongEn[0]!.toUpperCase()}${wrongEn.slice(1)} is ${wrong.nl}.`;
}
