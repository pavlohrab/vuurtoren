/**
 * The starter verbs that "The perfect tense" and "hebben or zijn" ask when the learner's own texts
 * give too few, and what this device knows of their forms. The participle and its auxiliary come
 * from the language server only: a verb without both is not asked.
 */
import { type StarterWord, starterKey } from "@app/anki";
import type { KeyValueStorage } from "@app/ai";
import type { WordForms } from "@app/core";

export interface StarterVerb {
  key: string;
  lemma: string;
  gloss: string;
  rank: number;
}

const words = (list: string) => list.trim().split(/\s+/);

const LEFT_OUT: ReadonlySet<string> = new Set([
  // The exercise asks with ik, hij or wij and nothing after the verb. These are odd that way: they
  // need a thing as their subject or more of a sentence, or say "Ik ben overleden".
  ...words(`gebeuren lukken mislukken kosten duren betekenen blijken gelden betreffen ontbreken
    spijten ontstaan bestaan schijnen lijken klinken bevatten omvatten bedragen verlopen vervallen
    regenen vriezen schelen smaken luiden resulteren dateren volstaan grenzen kenmerken vereisen
    behoren bevallen geraken overlijden sterven
    kunnen moeten willen mogen hoeven zullen laten heten`),
  // hebben and zijn are both right, and the server gives one of them.
  ...words(`vergeten volgen trouwen starten eindigen verhuizen verbeteren herstellen verblijven
    drijven stappen treden naderen passeren verbranden genezen verminderen drogen stromen keren
    dringen schuiven storten zeilen smelten bevriezen toeren`),
  // The server's auxiliary or participle is wrong.
  ...words(`baren betrekken verbieden interesseren scheiden wennen liggen leveren plegen begaan
    evacueren scheren tochten blaken`),
  // Only with "zich", which the list does not say.
  ...words(`bemoeien specialiseren concentreren gedragen`),
]);

/** The starter verbs that can be asked once their forms are here, most common first. */
export function starterVerbs(list: readonly StarterWord[]): StarterVerb[] {
  return list
    .filter(
      (w) =>
        w.pos === "verb" &&
        !/[\s'’]/.test(w.word) &&
        !/\bzich\b/.test(w.gloss) &&
        !LEFT_OUT.has(w.word.toLowerCase()),
    )
    .map((w) => ({ key: starterKey(w), lemma: w.word, gloss: w.gloss, rank: w.rank }))
    .sort((a, b) => a.rank - b.rank);
}

type PerfectForms = Required<Pick<WordForms, "participle" | "aux">>;
/** By lemma: the participle and its auxiliary, or 0 for a verb the server was asked for in vain. */
type Stored = Record<string, unknown>;

const FORMS_KEY = "vuurtoren.verbForms";
const AUX: ReadonlySet<unknown> = new Set(["hebben", "zijn", "both"]);

/** What the server said of verbs, or nothing when storage is blocked or holds something broken. */
export function verbForms(storage: KeyValueStorage | undefined): Stored {
  try {
    const raw = JSON.parse(storage?.getItem(FORMS_KEY) ?? "{}") as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Stored) : {};
  } catch {
    return {};
  }
}

/** Keeps what the server said of these verbs. A separable verb is kept as one that is not asked. */
export function rememberVerbForms(
  storage: KeyValueStorage | undefined,
  lemmas: readonly string[],
  got: Readonly<Record<string, WordForms>>,
): void {
  const said = lemmas.map((lemma) => {
    const f = got[lemma];
    return [lemma, f?.participle && f.aux && !f.separable ? [f.participle, f.aux] : 0];
  });
  try {
    const all = { ...verbForms(storage), ...Object.fromEntries(said) };
    storage?.setItem(FORMS_KEY, JSON.stringify(all));
  } catch {
    // Full or blocked storage: not remembered this time.
  }
}

/** The verbs whose participle and auxiliary are on the device, with them. */
export function verbsWithForms(
  verbs: readonly StarterVerb[],
  stored: Stored,
): (StarterVerb & { forms: PerfectForms })[] {
  return verbs.flatMap((v) => {
    const said = stored[v.lemma];
    if (!Array.isArray(said)) return [];
    const [participle, aux] = said as unknown[];
    if (typeof participle !== "string" || !participle || !AUX.has(aux)) return [];
    return [{ ...v, forms: { participle, aux: aux as PerfectForms["aux"] } }];
  });
}

/**
 * Asks for the forms of the verbs that were never asked for. True when any came. An answer without
 * any forms is what a server that is away gives, so those verbs are asked for again later.
 */
export async function askVerbForms(
  storage: KeyValueStorage | undefined,
  verbs: readonly StarterVerb[],
  ask: (items: { lemma: string; pos: string }[]) => Promise<Record<string, WordForms>>,
): Promise<boolean> {
  const stored = verbForms(storage);
  const open = [...new Set(verbs.map((v) => v.lemma))].filter((l) => !Object.hasOwn(stored, l));
  if (open.length === 0) return false;
  const got = await ask(open.map((lemma) => ({ lemma, pos: "VERB" }))).catch(() => null);
  if (!got || Object.keys(got).length === 0) return false;
  rememberVerbForms(storage, open, got);
  return true;
}
