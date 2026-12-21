/**
 * Topic cloze: a hit sentence of a grammar topic with the marked word blanked, the English shown,
 * and choices from the topic page's closed word family. Wrong choices come from the blank's class
 * (words that fit the same slot) but never from its meaning group, so only one choice is right.
 */
import { normalizeKey } from "../match.js";
import { shuffle, type Rng } from "./rng.js";
import { occurrences } from "./sentences.js";
import type { TopicSentence } from "./topic.js";
import type { Exercise } from "./types.js";

/**
 * The words of one topic in lower case, as classes of words that fit the same slot, each class
 * split into meaning groups. A word with two senses sits in every group it belongs to.
 */
export interface ClozeFamily {
  classes: readonly (readonly (readonly string[])[])[];
}

const one = (words: string) => words.split(" ").map((w) => [w]);

/** The closed word families of the cloze topics, by topic id; each word belongs on its topic page. */
export const TOPIC_CLOZE_FAMILIES: Readonly<Record<string, ClozeFamily>> = {
  numbers: {
    classes: [
      one(
        "twee drie vier vijf zes zeven acht negen tien elf twaalf dertien veertien vijftien zestien zeventien achttien negentien twintig dertig veertig vijftig honderd duizend",
      ),
      one("eerste tweede derde vierde vijfde achtste twintigste honderdste"),
    ],
  },
  "dates-and-time": {
    classes: [
      one("maandag dinsdag woensdag donderdag vrijdag zaterdag zondag"),
      one(
        "januari februari maart april mei juni juli augustus september oktober november december",
      ),
      [["ochtends", "morgens"], ["middags"], ["avonds"], ["nachts"]],
      one("drie vier vijf zes acht negen tien"),
    ],
  },
  prepositions: {
    classes: [
      one(
        "in op aan bij naar uit van met voor onder boven naast achter tussen tegenover door over om tot sinds zonder na tijdens",
      ).concat([
        ["onder", "tijdens"], // during (onder het eten)
        ["boven", "over"], // above, over (boven / over de stad)
      ]),
    ],
  },
  "indefinite-pronouns": {
    classes: [
      [["iemand"], ["niemand"], ["iedereen"]],
      [["iets"], ["niets", "niks"], ["alles"]],
      [["elk", "elke", "ieder", "iedere"], ["alle"], ["sommige"]],
    ],
  },
  adverbs: {
    classes: [
      [
        // A word with two senses sits in both groups. Time: zo (zo terug). Degree: nog (nog groter),
        // net (net zo groot). Other: best (dat kan best).
        ["heel", "erg", "zeer", "te", "zo", "nogal", "vrij", "best", "nog", "net"],
        [
          "al",
          "zo",
          "nog",
          "pas",
          "net",
          "meteen",
          "direct",
          "straks",
          "later",
          "vroeger",
          "ooit",
          "nooit",
        ],
        [
          "hier",
          "daar",
          "binnen",
          "buiten",
          "boven",
          "beneden",
          "thuis",
          "overal",
          "nergens",
          "ergens",
        ],
        [
          "graag",
          "liever",
          "ook",
          "misschien",
          "zeker",
          "waarschijnlijk",
          "helaas",
          "gelukkig",
          "best",
        ],
      ],
    ],
  },
  "modal-particles": {
    // toch and nou both urge (kom toch, kom nou).
    classes: [[["even", "eens", "maar"], ["toch", "nou"], ["hoor"]]],
  },
};

const BLANK = "____";
const MIN_DISTRACTORS = 2;
const MAX_DISTRACTORS = 3;

const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const isCapitalized = (s: string) => s !== "" && s[0] !== s[0]!.toLowerCase();

/** The class of the family that holds `word`, if any. */
function classOf(family: ClozeFamily, word: string) {
  return family.classes.find((cls) => cls.some((g) => g.includes(word)));
}

/**
 * A topic cloze for one hit sentence, or null when it has no English or only machine-made English,
 * no mark fits the family, or fewer than two wrong choices are left. The English is what makes one
 * choice right, so it has to be the sentence's own. The exercise is keyed by the blanked word.
 */
export function topicCloze(s: TopicSentence, family: ClozeFamily, rng: Rng): Exercise | null {
  if (!s.translation || s.machineEnglish) return null;
  let blank: { span: [number, number]; text: string; cls: readonly (readonly string[])[] } | null =
    null;
  for (const [start, end] of s.marks) {
    const text = s.text.slice(start, end);
    const word = text.toLowerCase();
    const cls = classOf(family, word);
    if (!cls || /\d/.test(word) || occurrences(s.text, text) !== 1) continue;
    blank = { span: [start, end], text, cls };
    break;
  }
  if (!blank) return null;

  const word = blank.text.toLowerCase();
  // A word with two senses sits in both groups: it shares a group with more words.
  const cls = blank.cls;
  const sharesGroup = (w: string) => cls.some((g) => g.includes(w) && g.includes(word));
  const candidates = [...new Set(cls.flat())].filter(
    (w) => !sharesGroup(w) && occurrences(s.text, w) === 0,
  );
  const wrong = shuffle(candidates, rng).slice(0, MAX_DISTRACTORS);
  if (wrong.length < MIN_DISTRACTORS) return null;
  const shown = isCapitalized(blank.text) ? wrong.map(capitalize) : wrong;

  const [start, end] = blank.span;
  const key = normalizeKey(blank.text);
  const id = `topic-cloze:${key}:${Math.floor(rng() * 36 ** 6).toString(36)}`;
  const ex: Exercise = {
    id,
    kind: "topic-cloze",
    skill: "recognition",
    key,
    instruction: "Choose the missing word",
    prompt: {
      text: s.text.slice(0, start) + BLANK + s.text.slice(end),
      sentence: s.text,
      blank: [start, end],
      translation: s.translation,
    },
    choices: shuffle([blank.text, ...shown], rng),
    answer: blank.text,
  };
  if (s.note) ex.explanation = s.note;
  return ex;
}
