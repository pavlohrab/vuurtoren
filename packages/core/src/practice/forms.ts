/**
 * Word forms by slot (present by person, past, plural, -e, ...), from the language server's
 * `/forms` or, without it, from forms seen in analysed text on the device. A seen form is a real
 * word on a page; no form is ever made by rule. Pure.
 */
import type { AnalyzedToken } from "../reading/types.js";
import type { FormSlot, WordData, WordForms } from "./types.js";

/** Present-tense persons, hij first: "bakt" is read as the hij form when jij has it too. */
const PERSONS = ["hij", "jij", "ik", "wij", "jullie", "zij"] as const;
type Person = (typeof PERSONS)[number];

/** Every slot of a word with its form, lemma first ("" counts as no form). */
export function slotsOf(w: Pick<WordData, "lemma" | "forms">): [FormSlot, string | undefined][] {
  const f = w.forms;
  return [
    ["lemma", w.lemma],
    ...PERSONS.map((p): [FormSlot, string | undefined] => [`present-${p}`, f?.present?.[p]]),
    ["past-sg", f?.past?.[0] || undefined],
    ["past-pl", f?.past?.[1] || undefined],
    ["participle", f?.participle],
    ["plural", f?.plural],
    ["diminutive", f?.diminutive],
    ["inflected", f?.inflected],
    ["comparative", f?.comparative],
    ["superlative", f?.superlative],
  ];
}

const feat = (morph: string, name: string): string | undefined =>
  morph
    .split("|")
    .find((f) => f.startsWith(`${name}=`))
    ?.slice(name.length + 1);

/** Subject pronouns and the present-tense person they take. */
const PERSON_OF: Record<string, Person> = {
  ik: "ik",
  jij: "jij",
  je: "jij",
  u: "jij",
  hij: "hij",
  zij: "hij",
  ze: "hij",
  het: "hij",
  men: "hij",
};
/** Present hij/jij forms without -t (zijn, kunnen, willen, zullen, mogen). */
const NO_T = new Set(["is", "kan", "wil", "zal", "mag"]);
/** Plural pronouns: a singular verb with one of these is a parse error. */
const PLURAL_PRONOUNS = new Set(["wij", "we", "jullie"]);

/** One text's tokens indexed once: by index, the subject of each head, the particle of each verb. */
interface TokenIndex {
  byI: Map<number, AnalyzedToken>;
  subjectOf: Map<number, AnalyzedToken>;
  particleOf: Map<number, AnalyzedToken>;
}

function indexTokens(tokens: readonly AnalyzedToken[]): TokenIndex {
  const ix: TokenIndex = { byI: new Map(), subjectOf: new Map(), particleOf: new Map() };
  for (const t of tokens) {
    ix.byI.set(t.i, t);
    // The first subject of a head, as a search from the start would find it.
    if (t.head !== t.i && t.dep.startsWith("nsubj") && !ix.subjectOf.has(t.head))
      ix.subjectOf.set(t.head, t);
    if (t.particle_of !== null && !ix.particleOf.has(t.particle_of))
      ix.particleOf.set(t.particle_of, t);
  }
  return ix;
}

/** The present-tense person of a singular verb, from its subject; null when unsure. */
function personOf(ix: TokenIndex, t: AnalyzedToken): Person | null {
  // The verb's own subject, or that of the verb an auxiliary belongs to.
  const subject = ix.subjectOf.get(t.i) ?? (t.head !== t.i ? ix.subjectOf.get(t.head) : undefined);
  if (!subject || subject.sent !== t.sent) return null;
  const word = subject.text.toLowerCase();
  if (PLURAL_PRONOUNS.has(word)) return null;
  const person = PERSON_OF[word];
  // After the verb, jij and je take the ik form ("Loop je?"): that form is not jij's.
  if (person === "jij" && word !== "u" && subject.i > t.i) return null;
  if (person) return person;
  return subject.pos === "PRON" ? null : "hij";
}

/**
 * Which form of its lemma each token is (see tokenSlot), for many tokens of one text: the
 * tokens are indexed once, so a whole text is read in one pass.
 */
export function slotReader(tokens: readonly AnalyzedToken[]): (i: number) => FormSlot | null {
  const ix = indexTokens(tokens);
  return (i) => slotIn(ix, i);
}

/**
 * Which form of its lemma token `i` is, from its part of speech, morphology and subject; null
 * when it is the dictionary form or the analysis does not say for sure. For many tokens of one
 * text use slotReader.
 */
export function tokenSlot(tokens: readonly AnalyzedToken[], i: number): FormSlot | null {
  return slotIn(indexTokens(tokens), i);
}

function slotIn(ix: TokenIndex, i: number): FormSlot | null {
  const t = ix.byI.get(i);
  if (!t) return null;
  const text = t.text.toLowerCase();
  const lemma = t.lemma.toLowerCase();
  if (text === lemma) return null;
  const number = feat(t.morph, "Number");
  if (t.pos === "VERB" || t.pos === "AUX") {
    const form = feat(t.morph, "VerbForm");
    if (form === "Part") return "participle";
    if (form !== "Fin") return null;
    const tense = feat(t.morph, "Tense");
    if (tense === "Past")
      return number === "Sing" ? "past-sg" : number === "Plur" ? "past-pl" : null;
    if (tense !== "Pres" || number !== "Sing") return null;
    const person = personOf(ix, t);
    // The hij and jij forms end in -t but for these five (Dutch grammar); any other is a misparse.
    if ((person === "hij" || person === "jij") && !text.endsWith("t") && !NO_T.has(text))
      return null;
    return person ? `present-${person}` : null;
  }
  if (t.pos === "NOUN") {
    // A small form: -je/-jes on a word that is not itself a -je word (the plural of one has no slot).
    if (/jes?$/.test(text) && !/je$/.test(lemma))
      return number === "Sing" && text.endsWith("je") ? "diminutive" : null;
    return number === "Plur" ? "plural" : null;
  }
  if (t.pos === "ADJ") {
    const degree = feat(t.morph, "Degree");
    // The dictionary's comparative and superlative are the bare ones (groter, grootst).
    if (degree === "Cmp") return text.endsWith("er") ? "comparative" : null;
    if (degree === "Sup") return text.endsWith("st") ? "superlative" : null;
    return text.endsWith("e") && !lemma.endsWith("e") ? "inflected" : null;
  }
  return null;
}

/**
 * The forms seen in analysed texts, by lemma (lowercase). A split verb's present form carries its
 * particle ("belt op"), as the server's does. A slot seen with two different forms is left out.
 */
export function observedForms(
  texts: readonly (readonly AnalyzedToken[])[],
): Map<string, WordForms> {
  const seen = new Map<string, Map<FormSlot, string | null>>();
  const particles = new Map<string, { particle: string; stem: string }>();
  for (const tokens of texts) {
    const ix = indexTokens(tokens);
    for (const t of tokens) {
      if (!t.is_word || t.particle_of !== null) continue;
      const slot = slotIn(ix, t.i);
      if (!slot) continue;
      const lemma = t.lemma.toLowerCase();
      let form = t.text.toLowerCase();
      const particle = ix.particleOf.get(t.i)?.text.toLowerCase();
      if (particle) {
        if (!lemma.startsWith(particle) || !slot.startsWith("present-")) continue;
        form = `${form} ${particle}`;
        particles.set(lemma, { particle, stem: lemma.slice(particle.length) });
      }
      const slots = seen.get(lemma) ?? new Map<FormSlot, string | null>();
      seen.set(lemma, slots);
      const before = slots.get(slot);
      slots.set(slot, before === undefined || before === form ? form : null);
    }
  }
  const out = new Map<string, WordForms>();
  for (const [lemma, slots] of seen) {
    const f: WordForms = {};
    for (const [slot, form] of slots) {
      if (form === null) continue;
      if (slot === "lemma") continue;
      if (slot === "past-sg" || slot === "past-pl") {
        const past: [string, string] = f.past ?? ["", ""];
        past[slot === "past-sg" ? 0 : 1] = form;
        f.past = past;
      } else if (slot.startsWith("present-")) {
        f.present = { ...f.present, [slot.slice("present-".length)]: form };
      } else {
        f[slot as Exclude<FormSlot, `present-${string}` | "lemma" | "past-sg" | "past-pl">] = form;
      }
    }
    const sep = particles.get(lemma);
    if (sep && f.present) f.separable = sep;
    if (Object.keys(f).length > 0) out.set(lemma, f);
  }
  return out;
}

/** Server forms with the seen forms filling only what the server lacks. */
export function withObserved(
  server: WordForms | undefined,
  observed: WordForms | undefined,
): WordForms | undefined {
  if (!observed) return server;
  if (!server) return observed;
  const out: WordForms = { ...observed, ...server };
  if (observed.present || server.present) out.present = { ...observed.present, ...server.present };
  if (observed.past && server.past) {
    out.past = [server.past[0] || observed.past[0], server.past[1] || observed.past[1]];
  }
  return out;
}
