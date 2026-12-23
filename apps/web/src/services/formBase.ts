/**
 * The word a form belongs to, from the dictionary on the device, for when no language server can
 * say it ("grachten" → gracht). A form that can be two words gives none, unless the word beside it
 * tells a noun from a verb ("de boeken" → boek).
 */
import { formOfTarget, normalizeKey } from "@app/core";
import type { Dictionary } from "./liveDictionary.js";

type Look = (words: string[]) => Promise<Dictionary>;
interface Candidate {
  word: string;
  pos: string;
  /** "belt", "belde": its particle may stand further on in the sentence. */
  finite: boolean;
}

/** Only ever the subject, so a verb follows. */
const SUBJECTS = new Set(["ik", "jij", "hij", "wij", "we", "zij", "men"]);
/** After a verb these are its subject too ("nu loop ik"). */
const SUBJECTS_AFTER = new Set(["ik", "jij", "hij", "wij", "men"]);
/** Only before a noun or its adjective. "het", "dat" and "die" also stand alone ("het was"). */
const BEFORE_NOUN = new Set(
  "de een geen mijn jouw onze deze twee drie vier vijf zes zeven acht negen tien veel".split(" "),
);
/** The particles that are never a preposition: anywhere in the clause they go with its verb. */
const ADVERBS = new Set("af dicht heen los mee neer open samen terug toe vast weg".split(" "));
const PARTICLES = new Set([
  ...ADVERBS,
  ..."aan achter bij binnen buiten door in langs na om onder op over tegen uit voor voorbij".split(
    " ",
  ),
]);
/** "Waar wacht je op?": the particle goes with this word, not with the verb. */
const STRANDS = new Set(["er", "daar", "hier", "waar"]);

const INFLECTED =
  /\b(inflection|plural|diminutive|participle|indicative|imperative|comparative|superlative|genitive)\b/i;
/** The clause starts with the subject: before it nothing, or one of these. */
const OPENS = new Set("dat als en maar want of omdat toen wat waar die terwijl".split(" "));
const OPEN_POS = new Set(["noun", "verb", "adj"]);

/** The word a sense only points to. "A form of government" is a meaning. */
const pointsTo = (sense: string): string | null =>
  INFLECTED.test(sense) && !/^(an?|the|any|some)\s/i.test(sense) ? formOfTarget(sense) : null;

const words = (s: string): string[] => normalizeKey(s).match(/[\p{L}'-]+/gu) ?? [];

/** The words before the form, and those after it up to the end of its clause. */
function around(
  form: string,
  sentence: string,
): { before: string[]; after: string[]; capital?: boolean } {
  const at = [...normalizeKey(sentence).matchAll(/[\p{L}'-]+/gu)].find((m) => m[0] === form);
  if (!at) return { before: [], after: [] };
  const text = normalizeKey(sentence);
  const clause = text.slice(at.index + form.length).split(/[.,;:!?…]|\s(?:en|of|maar|want)\s/)[0]!;
  const raw = sentence
    .normalize("NFC")
    .trim()
    .slice(at.index, at.index + 1);
  const before = words(text.slice(0, at.index));
  return { before, after: words(clause), capital: !!before.length && raw !== raw.toLowerCase() };
}

function candidatesOf(entries: Dictionary[string], form: string): Candidate[] {
  const out = new Map<string, Candidate>();
  for (const { pos, glosses } of entries) {
    // "Huizen" is a town too.
    if (pos === "name") continue;
    for (const sense of glosses) {
      // Hardly met, and it looks like an adjective: "ruime" is ruim, not ruimen.
      if (/subjunctive/i.test(sense)) continue;
      const word = normalizeKey(pointsTo(sense) ?? form);
      const finite = pos === "verb" && !/participle/i.test(sense);
      const had = out.get(`${word} ${pos}`);
      out.set(`${word} ${pos}`, { word, pos, finite: finite || !!had?.finite });
    }
  }
  return [...out.values()];
}

/** Null when the dictionary does not know, or names more than one word. */
export async function formBase(
  form: string,
  sentence: string | undefined,
  look: Look,
  /** The lemma of a form with no entry of its own. */
  lemmaOf: (form: string) => Promise<string | null>,
): Promise<string | null> {
  const entries = (await look([form]))[form] ?? [];
  const sensesOf = async (word: string, pos: string) =>
    ((await look([word]))[word] ?? []).filter((e) => e.pos === pos).flatMap((e) => e.glosses);
  /** The word with a meaning that `word` leads to: mooiste, mooist, mooi. */
  const real = async (word: string, pos: string, steps = 3): Promise<string | null> => {
    const senses = await sensesOf(word, pos);
    if (senses.some((g) => !pointsTo(g))) return word;
    const next = senses[0] && normalizeKey(pointsTo(senses[0])!);
    return next && steps ? real(next, pos, steps - 1) : null;
  };
  const { before, after, capital } = around(form, sentence ?? "");
  // "Ze komt uit Zweden": the name.
  if (capital && entries.some((e) => e.pos === "name")) return null;
  let found = candidatesOf(entries, form);
  if (found.length && found.every((c) => c.word === form)) {
    // The entries may be those of the word the form belongs to.
    const lemma = normalizeKey((await lemmaOf(form)) ?? form);
    // More entries than that word has: it belongs to another word as well.
    if (lemma !== form) {
      const own = (await look([lemma]))[lemma] ?? [];
      if (own.length !== entries.length) return null;
      found = candidatesOf(own, lemma);
    }
  }
  const last = before.at(-1) ?? "";
  for (const c of found) if (c.word !== form) c.word = (await real(c.word, c.pos)) ?? "";
  // "Verliefde" is verliefd before it is verlieven.
  if (
    form.endsWith("e") &&
    found.length &&
    found.every((c) => c.pos === "verb" && c.word !== form)
  ) {
    const adj = form.slice(0, -1);
    if (
      (await sensesOf(adj, "adj")).some((g) => !pointsTo(g)) &&
      found.every((c) => c.word !== adj)
    )
      found = SUBJECTS.has(last) ? found : [{ word: adj, pos: "adj", finite: false }];
  }
  // "Maar ik": a small word is no verb.
  const small = found.some((c) => c.word === form && !OPEN_POS.has(c.pos));
  if (!small && new Set(found.map((c) => c.word)).size > 1) {
    if (BEFORE_NOUN.has(last)) found = found.filter((c) => c.pos !== "verb");
    else if (
      (SUBJECTS.has(last) && (before.length === 1 || OPENS.has(before.at(-2)!))) ||
      SUBJECTS_AFTER.has(after[0] ?? "")
    )
      found = found.filter((c) => c.finite);
  }
  const word = found[0]?.word;
  if (!word || found.some((c) => c.word !== word)) return null;

  // "Hij belt zijn moeder op" is opbellen, another word than bellen.
  if (found.some((c) => c.finite)) {
    for (const [i, p] of after.entries()) {
      const ends = i === after.length - 1;
      if (!PARTICLES.has(p) || !(ends || ADVERBS.has(p))) continue;
      if ((await real(p + word, "verb")) !== p + word) continue;
      const stranded = [...before, ...after].some((w) => STRANDS.has(w));
      return ends && !stranded ? p + word : null;
    }
  }
  return word === form ? null : word;
}
