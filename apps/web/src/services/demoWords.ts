/**
 * The demo's words: one person on the way to A2, with 2,104 words known and 331 being learned.
 * Meanings and articles are the starter list's; what it lacks, or says for another sentence than
 * the demo's, is written here.
 */
import { type StarterWord, starterKey } from "@app/anki";
import starter from "../../../../content/starter/nl-5000.json";

const byKey = new Map<string, StarterWord>();
for (const w of (starter as unknown as { words: StarterWord[] }).words) {
  const key = starterKey(w);
  if ((byKey.get(key)?.rank ?? Infinity) > w.rank) byKey.set(key, w);
}
/** The starter words by key, each at its best rank, most common first. */
export const DEMO_STARTER: ReadonlyMap<string, StarterWord> = new Map(
  [...byKey].sort((a, b) => a[1].rank - b[1].rank),
);

/** The forms in the demo's texts, by the word they are a form of. */
export const DEMO_FORMS: Record<string, string> = {
  begint: "beginnen",
  belt: "bellen",
  bent: "zijn",
  buren: "buur",
  dagen: "dag",
  donkere: "donker",
  elke: "elk",
  andere: "ander",
  fietsers: "fietser",
  gaat: "gaan",
  geopend: "openen",
  gevonden: "vinden",
  gewerkt: "werken",
  golven: "golf",
  gracht: "gracht",
  graden: "graad",
  grote: "groot",
  heeft: "hebben",
  hele: "heel",
  hoort: "horen",
  huizen: "huis",
  is: "zijn",
  kan: "kunnen",
  kijkt: "kijken",
  kommen: "kom",
  komt: "komen",
  kozen: "kiezen",
  lacht: "lachen",
  lees: "lezen",
  ligt: "liggen",
  loopt: "lopen",
  maakt: "maken",
  mensen: "mens",
  minuten: "minuut",
  nieuwe: "nieuw",
  onze: "ons",
  vrienden: "vriend",
  oude: "oud",
  pakt: "pakken",
  plaatsen: "plaats",
  regende: "regenen",
  roept: "roepen",
  schijnt: "schijnen",
  slaapkamers: "slaapkamer",
  sneller: "snel",
  treinen: "trein",
  trekt: "aantrekken",
  vindt: "vinden",
  voetgangers: "voetganger",
  vriest: "vriezen",
  warmer: "warm",
  was: "zijn",
  werkt: "werken",
  wijst: "wijzen",
  wil: "willen",
  wordt: "worden",
  zegt: "zeggen",
  ziet: "zien",
  zit: "zitten",
  zoekt: "zoeken",
};

type Own = [gloss: string, pos: string, article?: "de" | "het"];

/** Meanings the starter list lacks, or gives for another sentence. */
export const DEMO_MEANINGS: Record<string, Own> = {
  aantrekken: ["to put on", "VERB"],
  ander: ["other", "ADJ"],
  beginnen: ["to begin", "VERB"],
  bellen: ["to ring, to phone", "VERB"],
  beste: ["dear", "ADJ"],
  beter: ["better", "ADJ"],
  buur: ["neighbour", "NOUN", "de"],
  donker: ["dark", "ADJ"],
  elk: ["each, every", "DET"],
  feestje: ["party", "NOUN", "het"],
  fietser: ["cyclist", "NOUN", "de"],
  golf: ["wave", "NOUN", "de"],
  gracht: ["canal", "NOUN", "de"],
  graad: ["degree", "NOUN", "de"],
  harte: ["warmly (van harte)", "NOUN", "het"],
  horen: ["to hear", "VERB"],
  kiezen: ["to choose", "VERB"],
  kom: ["bowl", "NOUN", "de"],
  komen: ["to come", "VERB"],
  lezen: ["to read", "VERB"],
  liggen: ["to lie", "VERB"],
  meer: ["more", "DET"],
  mens: ["person", "NOUN", "de"],
  minuut: ["minute", "NOUN", "de"],
  nieuw: ["new", "ADJ"],
  ons: ["our", "DET"],
  openen: ["to open", "VERB"],
  oud: ["old", "ADJ"],
  paar: ["a few, a pair", "NOUN", "het"],
  pakken: ["to take", "VERB"],
  patat: ["chips, fries", "NOUN", "de"],
  plaats: ["place", "NOUN", "de"],
  roepen: ["to call", "VERB"],
  schijnen: ["to shine", "VERB"],
  slaapkamer: ["bedroom", "NOUN", "de"],
  tweehonderd: ["two hundred", "NUM"],
  verbaasd: ["surprised", "ADJ"],
  vinden: ["to find, to think", "VERB"],
  voetganger: ["pedestrian", "NOUN", "de"],
  vriezen: ["to freeze", "VERB"],
  warm: ["warm", "ADJ"],
  weg: ["road", "NOUN", "de"],
  wijzen: ["to point", "VERB"],
  willen: ["to want", "VERB"],
  zeggen: ["to say", "VERB"],
  zien: ["to see", "VERB"],
  zoeken: ["to look for", "VERB"],
  zondagmiddag: ["Sunday afternoon", "NOUN", "de"],
  gezellig: ["cosy, pleasant", "ADJ"],
  afspraak: ["appointment", "NOUN", "de"],
};

/** Names in the demo's texts, by their lower case form. */
export const DEMO_NAMES: Record<string, [name: string, gloss: string]> = {
  amsterdam: ["Amsterdam", "a city"],
  rotterdam: ["Rotterdam", "a city"],
  utrecht: ["Utrecht", "a city"],
  zandvoort: ["Zandvoort", "a town on the coast"],
  nederland: ["Nederland", "the Netherlands"],
  bob: ["Bob", "a name"],
  lotte: ["Lotte", "a name"],
  sanne: ["Sanne", "a name"],
  sem: ["Sem", "a name"],
};

export function demoMeaning(
  key: string,
): { gloss: string; pos: string; article?: string | undefined } | undefined {
  const own = DEMO_MEANINGS[key];
  if (own) return { gloss: own[0], pos: own[1], article: own[2] };
  const w = DEMO_STARTER.get(key);
  return w && { gloss: w.gloss, pos: w.pos.toUpperCase(), article: w.article ?? undefined };
}

/** Known and learning words by level of the route: A1, A2 and what lies above. */
const TARGETS = [
  { to: 1000, known: 900, learning: 40 },
  { to: 2000, known: 652, learning: 100 },
  { to: Infinity, known: 552, learning: 191 },
];

/**
 * The words to add to `had`, so that each level holds its share of the known and learning words.
 * A word `had` already counts for its level.
 */
export function demoFill(
  had: ReadonlyMap<string, { state: string }>,
): { key: string; word: StarterWord; state: "known" | "learning" }[] {
  const bands = TARGETS.map((t) => ({ ...t }));
  const bandOf = (rank: number) => bands.find((b) => rank <= b.to)!;
  for (const [key, e] of had) {
    const rank = DEMO_STARTER.get(key)?.rank ?? Infinity;
    if (e.state === "known") bandOf(rank).known--;
    else if (e.state === "learning") bandOf(rank).learning--;
  }
  const out: ReturnType<typeof demoFill> = [];
  for (const [key, word] of DEMO_STARTER) {
    if (had.has(key) || (word.pos === "noun" && !word.article)) continue;
    const band = bandOf(word.rank);
    if (band.known > 0) {
      band.known--;
      out.push({ key, word, state: "known" });
    } else if (band.learning > 0) {
      band.learning--;
      out.push({ key, word, state: "learning" });
    }
  }
  return out;
}
