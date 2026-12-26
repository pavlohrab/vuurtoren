/**
 * Exercise generators. Each returns an Exercise or null when the word lacks the data the
 * kind needs. Pure: all randomness comes from the injected rng.
 */
import { isMeaningKey, meaningKey } from "../meaning.js";
import { distractors, wrongChoices } from "./distractors.js";
import { slotsOf } from "./forms.js";
import { countsInWrite, triesAgain } from "./inBlank.js";
import { pick, shuffle, type Rng } from "./rng.js";
import { occurrences, rankSentences, targetSurface, wordCount } from "./sentences.js";
import {
  SKILL_OF,
  type Exercise,
  type ExampleSentence,
  type ExerciseKind,
  type FormSlot,
  type WordData,
} from "./types.js";

/** Minimum number of wrong options for a choice exercise (so at least 3 choices). */
const MIN_DISTRACTORS = 2;
const BLANK = "____";

type Generator = (word: WordData, pool: readonly WordData[], rng: Rng) => Exercise | null;

/** Shared skeleton: id, kind, skill, key. */
function base(
  kind: ExerciseKind,
  word: WordData,
  rng: Rng,
  rest: Omit<Exercise, "id" | "kind" | "skill" | "key">,
): Exercise {
  const id = `${kind}:${word.key}:${Math.floor(rng() * 36 ** 6).toString(36)}`;
  const named = word.pos === "NOUN" && word.article ? { named: withArticle(word) } : {};
  return { id, kind, skill: SKILL_OF[kind], key: word.key, ...named, ...rest };
}

const withArticle = (w: WordData) =>
  w.pos === "NOUN" && w.article ? `${w.article} ${w.lemma}` : w.lemma;
const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const lowerFirst = (s: string) => (s ? s[0]!.toLowerCase() + s.slice(1) : s);

/** Cloze prompt fields for a sentence: blanked text, original sentence, span, translation. */
function clozePrompt(s: ExampleSentence): Exercise["prompt"] {
  const prompt: Exercise["prompt"] = {
    text: s.text.slice(0, s.target[0]) + BLANK + s.text.slice(s.target[1]),
    sentence: s.text,
    blank: [s.target[0], s.target[1]],
  };
  if (s.translation) prompt.translation = s.translation;
  return prompt;
}

/**
 * Best sentence for a cloze: ranked like rankSentences, but sentences where the target surface
 * occurs more than once are skipped (the other copy would give the answer away).
 */
function clozeSentence(word: WordData): ExampleSentence | undefined {
  return rankSentences(word.sentences).find((s) => occurrences(s.text, targetSurface(s)) === 1);
}

/** The sentence where the learner met the word: the first one from Anki or a text. */
export const metIn = (word: WordData): ExampleSentence | undefined =>
  word.sentences.find((x) => x.source === "anki" || x.source === "text");

/**
 * For lessons and sessions that are not from a plan: the card does not show a meaning choice's
 * sentence, so it is taken off and stays under "Where you met it".
 */
export function withoutMetSentence(ex: Exercise): Exercise {
  if (ex.kind !== "meaning-choice") return ex;
  const prompt = { ...ex.prompt };
  delete prompt.sentence;
  return { ...ex, prompt };
}

const metSentence = (word: WordData): { sentence?: string } => {
  const s = metIn(word);
  return s ? { sentence: s.text } : {};
};

/** The word that each choice belongs to, for the line under a wrong one. */
function pairOf(choices: readonly { w: WordData; out: string }[]): Pick<Exercise, "pairOf"> {
  const pairs = choices.flatMap(({ w, out }) =>
    w.glosses[0] && (w.pos !== "NOUN" || w.article)
      ? [[out, { nl: withArticle(w), en: w.glosses[0] }] as const]
      : [],
  );
  return { pairOf: Object.fromEntries(pairs) };
}

/**
 * meaning-choice: "de hond" -> four English glosses (answer = first gloss), with the first
 * sentence from Anki or a text that the word was met in.
 */
const meaningChoice: Generator = (word, pool, rng) => meaningOf(word, pool, rng, false);

/** meaning-choice for a word with too few others of its own part of speech: "en" beside "huis". */
export const meaningAmongAll: Generator = (word, pool, rng) => meaningOf(word, pool, rng, true);

function meaningOf(
  word: WordData,
  pool: readonly WordData[],
  rng: Rng,
  anySort: boolean,
): Exercise | null {
  const gloss = word.glosses[0];
  if (!gloss) return null;
  const wrong = wrongChoices(word, pool, 3, rng, "gloss", anySort);
  if (wrong.length < MIN_DISTRACTORS) return null;
  return base("meaning-choice", word, rng, {
    instruction: "Choose the meaning",
    prompt: { text: withArticle(word), ...metSentence(word) },
    choices: shuffle([gloss, ...wrong.map((c) => c.out)], rng),
    ...pairOf([{ w: word, out: gloss }, ...wrong]),
    answer: gloss,
  });
}

/** word-choice: English gloss -> four Dutch lemmas. */
const wordChoice: Generator = (word, pool, rng) => {
  const gloss = word.glosses[0];
  if (!gloss) return null;
  const wrong = wrongChoices(word, pool, 3, rng, "lemma");
  if (wrong.length < MIN_DISTRACTORS) return null;
  return base("word-choice", word, rng, {
    instruction: `Which Dutch word means “${gloss}”?`,
    prompt: { text: gloss, speak: withArticle(word) },
    choices: shuffle([word.lemma, ...wrong.map((c) => c.out)], rng),
    ...pairOf([{ w: word, out: word.lemma }, ...wrong]),
    answer: word.lemma,
  });
};

/**
 * How a separable verb's form ("belt op") stands in a sentence: whole, split ("belt ... op",
 * the finite verb alone in the blank) or joined ("dat hij opbelt").
 */
type Shape = "whole" | "split" | "joined";

/** A form in a shape; undefined when the shape does not apply to it. */
function shaped(w: WordData, form: string, shape: Shape): string | undefined {
  const parts = form.split(/\s+/);
  if (parts.length === 1) return form; // not split: the same in every shape
  const particle = w.forms?.separable?.particle;
  if (parts.length !== 2 || !particle || parts[1] !== particle) return undefined;
  if (shape === "split") return parts[0];
  if (shape === "joined") return particle + parts[0];
  return undefined;
}

/** The slots that hold the answer form, in the first shape that has it; null when none does. */
function formOf(word: WordData, surface: string): { slots: FormSlot[]; shape: Shape } | null {
  const s = surface.toLowerCase();
  const all = slotsOf(word);
  for (const shape of ["whole", "split", "joined"] as const) {
    const slots = all
      .filter(([, form]) => form && shaped(word, form.toLowerCase(), shape) === s)
      .map(([slot]) => slot);
    if (slots.length > 0) return { slots, shape };
  }
  return null;
}

/**
 * cloze-choice: choices are the sentence's surface form plus other words of the same part of
 * speech in the same form ("bakt" with "loopt", "gaat"; "mooie" with "grote"), so the ending
 * gives nothing away (Gierl et al. 2017, Table 1 rule 13, avoid clues). Forms come from the
 * words' data only: a candidate without that form is skipped, never guessed, and with no known
 * form for the answer there is no exercise. When the answer fills several slots ("kan" is ik
 * and hij), the sentence's own slot decides if its analysis gave one; otherwise a candidate must
 * have one form for all of them ("wil", not "gaat" beside "ga"). The distractor is capitalised
 * when the blank starts a sentence.
 */
const clozeChoice: Generator = (word, pool, rng) => {
  const s = clozeSentence(word);
  if (!s) return null;
  const surface = targetSurface(s);
  const found = formOf(word, surface);
  if (!found) return null;
  // The infinitive is also the plural present: lemmas are the same form there.
  const slots: FormSlot[] = found.slots.includes("lemma")
    ? ["lemma"]
    : s.slot && found.slots.includes(s.slot)
      ? [s.slot]
      : found.slots;
  const formIn = (w: WordData): string | undefined => {
    const all = slotsOf(w);
    const forms = slots.map((slot) => {
      const form = all.find(([x]) => x === slot)?.[1];
      return form ? shaped(w, form, found.shape) : undefined;
    });
    return forms.every((f) => f !== undefined && f === forms[0]) ? forms[0] : undefined;
  };
  // distractors() never returns the word's own form, so the answer is not shown twice.
  const wrong = distractors(word, pool, 3, rng, formIn);
  if (wrong.length < MIN_DISTRACTORS) return null;
  const upper = surface[0] !== surface[0]?.toLowerCase();
  const options = wrong.map((w) => (upper ? capitalize(w) : w));
  return base("cloze-choice", word, rng, {
    instruction: "Choose the missing word",
    prompt: clozePrompt(s),
    choices: shuffle([surface, ...options], rng),
    answer: surface,
  });
};

/**
 * cloze-typed: type the surface form; the English gloss is the hint. In its basic form `accept` has
 * the other words with that English, which get another try (`meansTheSame`).
 */
const clozeTyped: Generator = (word, _pool, rng) => {
  const s = clozeSentence(word);
  if (!s) return null;
  const prompt = clozePrompt(s);
  if (word.glosses[0]) prompt.hint = word.glosses[0];
  const answer = targetSurface(s);
  const others =
    answer.toLowerCase() === word.lemma.toLowerCase()
      ? (word.sameAnswers ?? []).filter((x) => triesAgain(word, x))
      : [];
  return base("cloze-typed", word, rng, {
    instruction: "Fill in the missing word",
    prompt,
    answer,
    ...(others.length
      ? { accept: others.map((x) => x.word.replace(/^(de|het)\s+(?=\S)/i, "")) }
      : {}),
  });
};

/** "een paar" (a few) is said with "een" and never with "het", which the dictionary gives it. */
const A_FEW = meaningKey("paar", "a few, a couple, some");

/**
 * write: the English meaning → type the Dutch word; a noun with its article. Another word that the
 * English is right for counts too, because nothing here says which one is meant. A noun whose
 * article is not known here, or that takes both, counts with either.
 */
const write: Generator = (word, _pool, rng) => {
  const gloss = word.glosses[0];
  if (!gloss) return null;
  const others = (word.sameAnswers ?? []).filter((x) => countsInWrite(word, x)).map((x) => x.word);
  if (word.pos === "NOUN" && !word.article) others.push(`de ${word.lemma}`, `het ${word.lemma}`);
  const aFew = word.key === A_FEW ? `een ${word.lemma}` : undefined;
  return base("write", word, rng, {
    instruction: "Write it in Dutch",
    prompt: { text: gloss },
    answer: aFew ?? withArticle(word),
    ...(aFew ? { named: aFew } : {}),
    ...(others.length ? { accept: others } : {}),
  });
};

/**
 * The start of a sentence to finish: an example sentence up to and with the word, at least two
 * words; null when the word has no sentence or the start would be the whole sentence.
 */
function starterOf(word: WordData): string | null {
  const s = clozeSentence(word);
  if (!s) return null;
  let end = s.target[1];
  if (s.text.slice(0, end).trim().split(/\s+/).length < 2) {
    const next = /\S+/.exec(s.text.slice(end).replace(/^\s+/, ""));
    if (next) end = s.text.indexOf(next[0], end) + next[0].length;
  }
  const start = s.text.slice(0, end).replace(/[\s,;:]+$/, "");
  return start.length < s.text.replace(/[.!?]+$/, "").length ? start : null;
}

/** Small words that make poor building blocks (articles, pronouns, little linking words). */
const LITTLE = new Set(
  "de het een en of maar dat die dit deze is zijn was waren ik je jij u hij zij ze we wij jullie mijn jouw zijn haar ons onze hun er niet ook al nog wel dan als om te in op aan van met voor naar bij uit tot door over".split(
    " ",
  ),
);

/** Up to three words of an example sentence to build with, the word itself left out. */
function blocksOf(word: WordData, rng: Rng): string[] {
  const s = clozeSentence(word);
  if (!s) return [];
  const target = s.text.slice(s.target[0], s.target[1]).toLowerCase();
  const words = [
    ...new Set(
      (s.text.match(/\p{L}+/gu) ?? [])
        .map((w) => w.toLowerCase())
        .filter((w) => w.length >= 3 && w !== target && !LITTLE.has(w)),
    ),
  ];
  return shuffle(words, rng).slice(0, 3);
}

/** use: make your own sentence with the word (the AI checks it, not `checkAnswer`). */
const use: Generator = (word, _pool, rng) => {
  if (!word.glosses[0]) return null;
  const starter = starterOf(word);
  const blocks = blocksOf(word, rng);
  return base("use", word, rng, {
    instruction: "Make a sentence with this word",
    prompt: {
      text: withArticle(word),
      hint: word.glosses[0],
      ...(starter ? { starter } : {}),
      ...(blocks.length >= 2 ? { blocks } : {}),
    },
    answer: word.lemma,
  });
};

/** Gender rules shown after answering; only used when they agree with the real article. */
function genderExplanation(word: WordData): string {
  const { lemma, article } = word;
  if (article === "het" && /je$/.test(lemma)) return "Diminutives (-je) are always het.";
  if (article === "het" && /(ment|isme)$/.test(lemma))
    return "Nouns ending in -ment or -isme are het.";
  // A vowel before the ending: in "ring" and "knie" the letters are no suffix, and neither are
  // they in koning, honing and ketting. The -schap nouns are half het, so they get no rule.
  if (article === "de" && /[aeiouy]\p{L}*(?:heid|teit|(?<!kon|hon|kett)ing|ie)$/u.test(lemma)) {
    return "Nouns ending in -heid, -teit, -ing or -ie are almost always de.";
  }
  const plural = "Plurals always take de.";
  return `${article} ${lemma}: the gender has to be learned with the word. ${plural}`;
}

/**
 * Nouns "de or het?" is not asked for. blog, figuur, tablet, omslag, soort, commentaar, icoon (the
 * sign on a screen), weblog (as blog), schilderij, eigendom, personage and label take both
 * articles: nl.wiktionary gives blog m/n, figuur and tablet m/f/n, omslag m/n, schilderij n/f,
 * eigendom and label m/n and personage f/n. They were not checked in the Woordenlijst, whose service
 * gave no gender. pony (fringe) and sloop (pillowcase) take both by the English Wiktionary. opzet is
 * "de" for a design and "het" for an intention, by the English Wiktionary alone. The others have a
 * plural only.
 */
export const NOT_ASKED: ReadonlySet<string> = new Set([
  "blog",
  "opzet",
  "figuur",
  "tablet",
  "omslag",
  "icoon",
  "weblog",
  "soort",
  "commentaar",
  "schilderij",
  "eigendom",
  "personage",
  "label",
  "pony",
  "sloop",
  "data",
  "financiën",
  "hersenen",
  "inkomsten",
  "kleren",
  "manschappen",
  "middeleeuwen",
  "strijdkrachten",
]);

/** Nouns with one article for each of two meanings: the question says which meaning it asks. */
const TWO_GENDERS: ReadonlySet<string> = new Set([
  "blik",
  "cv",
  "golf",
  "jacht",
  "koper",
  "port",
  "stof",
]);

/** gender: de or het? */
const gender: Generator = (word, _pool, rng) => {
  if (word.pos !== "NOUN" || !word.article) return null;
  if (NOT_ASKED.has(word.lemma.toLowerCase()) || word.key === A_FEW) return null;
  const says = isMeaningKey(word.key) || TWO_GENDERS.has(word.lemma.toLowerCase());
  const hint = says ? word.glosses[0] : undefined;
  return base("gender", word, rng, {
    instruction: "de or het?",
    prompt: { text: word.lemma, ...(hint ? { hint } : {}) },
    choices: ["de", "het"],
    answer: word.article,
    explanation: genderExplanation(word),
  });
};

/** Letters-only form of a whitespace token (strip sentence punctuation around it). */
const FINAL_PUNCT = /[.!?…]+$/u;

/**
 * Build wrong versions of a sentence containing a split separable verb.
 * Words are whitespace tokens; final punctuation is detached and re-attached.
 * Variants: unsplit ("Ik opbel hem"), particle right before the verb ("Ik op bel hem"),
 * particle right after the verb ("Ik bel op hem"). Returns [] when the sentence has no
 * particle token after the verb.
 */
function separableVariants(s: ExampleSentence, particle: string): string[] {
  const tail = FINAL_PUNCT.exec(s.text.trimEnd())?.[0] ?? "";
  const words = [...s.text.trimEnd().matchAll(/\S+/g)].map((m) => ({
    text: m[0],
    start: m.index ?? 0,
  }));
  const cores = words.map((w) => w.text);
  const last = cores.length - 1;
  if (last >= 0) cores[last] = cores[last]!.slice(0, cores[last]!.length - tail.length);
  const v = words.findIndex((w) => w.start <= s.target[0] && s.target[0] < w.start + w.text.length);
  const p = cores.findIndex((c, i) => i > v && c.toLowerCase() === particle.toLowerCase());
  if (v < 0 || p < 0) return [];

  const join = (parts: string[]) => parts.join(" ") + tail;
  const verb = cores[v]!;
  const part = cores[p]!;
  const without = cores.filter((_, i) => i !== p);
  const initial = v === 0; // sentence-initial verb: move the capital to the new first word
  const unsplit = [...without];
  unsplit[v] = initial ? capitalize(particle) + lowerFirst(verb) : particle + verb;
  const early = [...without];
  early.splice(v, 1, initial ? capitalize(part) : part, initial ? lowerFirst(verb) : verb);
  const after = [...without];
  after.splice(v + 1, 0, part);
  return [join(unsplit), join(early), join(after)];
}

/**
 * separable: "Choose the correct sentence" among the real sentence and wrong builds
 * (see separableVariants). Needs a sentence where the particle stands apart after the verb.
 */
const separable: Generator = (word, _pool, rng) => {
  const sep = word.forms?.separable;
  if (word.pos !== "VERB" || !sep) return null;
  for (const s of rankSentences(word.sentences)) {
    const answer = s.text.trim();
    const seen = new Set([answer.toLowerCase()]);
    const wrong: string[] = [];
    for (const v of separableVariants(s, sep.particle)) {
      if (!seen.has(v.toLowerCase())) {
        seen.add(v.toLowerCase());
        wrong.push(v);
      }
    }
    if (wrong.length < MIN_DISTRACTORS) continue;
    const prompt: Exercise["prompt"] = { text: word.lemma };
    if (s.translation) prompt.translation = s.translation;
    if (word.glosses[0]) prompt.hint = word.glosses[0];
    return base("separable", word, rng, {
      instruction: "Choose the correct sentence",
      prompt,
      choices: shuffle([answer, ...wrong], rng),
      answer,
      explanation: `${word.lemma} is separable: in a main clause the particle "${sep.particle}" goes to the end.`,
    });
  }
  return null;
};

const PERFECT_SUBJECTS = [
  { subject: "ik", hebben: "heb", zijn: "ben" },
  { subject: "hij", hebben: "heeft", zijn: "is" },
  { subject: "wij", hebben: "hebben", zijn: "zijn" },
] as const;

/** perfect: "Ik ____ (lezen) - perfect tense" -> "heb gelezen" (typed). */
const perfect: Generator = (word, _pool, rng) => {
  const participle = word.forms?.participle;
  const aux = word.forms?.aux;
  if (word.pos !== "VERB" || !participle || !aux) return null;
  const subj = pick(PERFECT_SUBJECTS, rng)!;
  const primary = aux === "zijn" ? "zijn" : "hebben";
  const answer = `${subj[primary]} ${participle}`;
  const prompt: Exercise["prompt"] = {
    text: `${capitalize(subj.subject)} ${BLANK} (${word.lemma}), perfect tense`,
  };
  if (word.glosses[0]) prompt.hint = word.glosses[0];
  const explanations = {
    zijn: "zijn: verbs of motion to a destination and of change of state take zijn.",
    hebben: "hebben is the default auxiliary: most verbs, and almost all with an object, use it.",
    both: "Both hebben and zijn are used: zijn for movement or change, hebben for the activity itself.",
  } as const;
  const ex = base("perfect", word, rng, {
    instruction: "Complete the perfect tense",
    prompt,
    answer,
    explanation: explanations[aux],
  });
  if (aux === "both") ex.accept = [`${subj.zijn} ${participle}`];
  return ex;
};

type VerbSlot = { label: string; tense: "past" | "present"; person: string; form: string };

/** All filled-in verb slots of a word. */
function verbSlots(word: WordData): VerbSlot[] {
  const f = word.forms;
  const out: VerbSlot[] = [];
  // A past form can be "" (not known, e.g. only one of them seen in a text): no slot then.
  if (f?.past?.[0]) out.push({ label: "past", tense: "past", person: "ik", form: f.past[0] });
  if (f?.past?.[1]) out.push({ label: "past", tense: "past", person: "wij", form: f.past[1] });
  for (const [person, form] of Object.entries(f?.present ?? {})) {
    if (form) out.push({ label: "present", tense: "present", person, form });
  }
  return out;
}

/** verb-form: random filled slot, typed: "Put the verb in the past tense: lopen" / "wij ____". */
const verbForm: Generator = (word, _pool, rng) => {
  const slot = pick(verbSlots(word), rng);
  if (word.pos !== "VERB" || !slot) return null;
  const prompt: Exercise["prompt"] = { text: `${slot.person} ${BLANK}` };
  if (word.glosses[0]) prompt.hint = word.glosses[0];
  return base("verb-form", word, rng, {
    instruction: `Put the verb in the ${slot.tense} tense: ${word.lemma}`,
    prompt,
    answer: slot.form,
  });
};

/**
 * Adjective templates. Rule: an adjective takes -e, except directly after "een" before a
 * het-word (een mooi huis). Definite article + het-word (het mooie huis) and all de-words
 * (een mooie man, de mooie man) take -e.
 */
const ADJECTIVE_TEMPLATES = [
  { text: `een ${BLANK} huis`, inflect: false, why: "een + het-word: no -e" },
  { text: `het ${BLANK} huis`, inflect: true, why: "definite (het/de): -e" },
  { text: `een ${BLANK} man`, inflect: true, why: "de-word: -e" },
  { text: `de ${BLANK} man`, inflect: true, why: "definite (het/de): -e" },
] as const;

/** adjective-e: choose between base and inflected form in a small template. */
const adjectiveE: Generator = (word, _pool, rng) => {
  const inflected = word.forms?.inflected;
  if (word.pos !== "ADJ" || !inflected || inflected === word.lemma) return null;
  const t = pick(ADJECTIVE_TEMPLATES, rng)!;
  const answer = t.inflect ? inflected : word.lemma;
  const prompt: Exercise["prompt"] = { text: t.text };
  if (word.glosses[0]) prompt.hint = word.glosses[0];
  return base("adjective-e", word, rng, {
    instruction: "Choose the correct form of the adjective",
    prompt,
    choices: shuffle([word.lemma, inflected], rng),
    answer,
    explanation: `${t.why}: ${t.text.replace(BLANK, answer)}.`,
  });
};

const SCRAMBLE_MIN = 4;
const SCRAMBLE_MAX = 9;

/** scramble: 4-9 word sentence; last punctuation detached; shuffled until the order differs. */
const scramble: Generator = (word, _pool, rng) => {
  const s = rankSentences(word.sentences, SCRAMBLE_MIN, SCRAMBLE_MAX).find((x) => {
    const n = wordCount(x.text);
    return n >= SCRAMBLE_MIN && n <= SCRAMBLE_MAX;
  });
  if (!s) return null;
  const text = s.text.trim().replace(/\s+/g, " ");
  const words = text.split(" ");
  const pieces = words.map((w, i) => (i === words.length - 1 ? w.replace(FINAL_PUNCT, "") : w));
  // The sentence-initial capital would identify the first piece; lowercase it unless the
  // word is a proper noun (or has inner capitals, e.g. an acronym).
  const first = pieces[0]!;
  const keepCase = word.pos === "PROPN" || /\p{Lu}/u.test(first.slice(1));
  if (!keepCase) pieces[0] = lowerFirst(first);
  if (new Set(pieces.map((p) => p.toLowerCase())).size < 2) return null;
  let order = shuffle(pieces, rng);
  for (let i = 0; i < 10 && order.join(" ") === pieces.join(" "); i++) order = shuffle(pieces, rng);
  if (order.join(" ") === pieces.join(" ")) order = [...pieces.slice(1), pieces[0]!];
  const prompt: Exercise["prompt"] = { text: s.translation ?? "" };
  if (s.translation) prompt.translation = s.translation;
  else if (word.glosses[0]) prompt.hint = word.glosses[0];
  return base("scramble", word, rng, {
    instruction: "Put the words in order",
    prompt,
    pieces: order,
    answer: text,
  });
};

const DICTATION_MAX_WORDS = 8;

/** dictation: speak a short sentence containing the word, else the lemma. */
const dictation: Generator = (word, _pool, rng) => {
  const s = rankSentences(word.sentences, 3, DICTATION_MAX_WORDS).find(
    (x) => wordCount(x.text) <= DICTATION_MAX_WORDS,
  );
  const speak = s ? s.text.trim() : word.lemma;
  if (!speak) return null;
  const prompt: Exercise["prompt"] = { text: "", speak };
  if (!s && word.glosses[0]) prompt.hint = word.glosses[0];
  return base("dictation", word, rng, {
    instruction: "Write what you hear",
    prompt,
    answer: speak,
  });
};

/** listen-build: hear a short sentence, build it from the same tiles as scramble. */
const listenBuild: Generator = (word, pool, rng) => {
  const ex = scramble(word, pool, rng);
  if (!ex || !ex.prompt.translation) return null;
  return {
    ...ex,
    id: ex.id.replace(/^scramble/, "listen-build"),
    kind: "listen-build",
    skill: "listening",
    instruction: "Put what you hear in order",
    prompt: { text: "", speak: ex.answer, translation: ex.prompt.translation },
  };
};

const SAY_MAX_WORDS = 8;

/** say: read a short sentence with the word out loud (its English under it). */
const say: Generator = (word, _pool, rng) => {
  const s = rankSentences(word.sentences, 3, SAY_MAX_WORDS).find(
    (x) => wordCount(x.text) <= SAY_MAX_WORDS && x.translation,
  );
  if (!s) return null;
  const text = s.text.trim();
  return base("say", word, rng, {
    instruction: "Say this sentence",
    prompt: { text, sentence: text, speak: text, translation: s.translation! },
    answer: text,
  });
};

const GENERATORS: Record<ExerciseKind, Generator> = {
  "meaning-choice": meaningChoice,
  "word-choice": wordChoice,
  "cloze-choice": clozeChoice,
  "cloze-typed": clozeTyped,
  gender,
  separable,
  perfect,
  "verb-form": verbForm,
  "adjective-e": adjectiveE,
  scramble,
  dictation,
  say,
  "listen-build": listenBuild,
  // Lessons make these (lesson.ts); a word alone can't.
  meet: () => null,
  pairs: () => null,
  write,
  use,
  // Topic sessions make it from a hit sentence (topicCloze.ts); a word alone can't.
  "topic-cloze": () => null,
};

/**
 * Generate one exercise of `kind` for `word`, or null when the word lacks the needed data
 * (glosses, sentences, forms, enough same-POS distractors in `pool`).
 */
export function generate(
  kind: ExerciseKind,
  word: WordData,
  pool: readonly WordData[],
  rng: Rng,
): Exercise | null {
  return GENERATORS[kind](word, pool, rng);
}
