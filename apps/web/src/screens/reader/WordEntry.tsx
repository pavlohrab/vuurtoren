/**
 * The word card's dictionary parts, from dictionary v2 (`services.wordEntry`): the meaning lines,
 * the forms table and the related words. Rows that have nothing aren't there: the card must look
 * whole without them. A tapped word opens its own card in the same place (`onOpen`).
 */
import { useQuery } from "@tanstack/react-query";
import { frequencyLabel, type InspectorEntry, type SenseCard, oneMeaning } from "@app/core";
import type { EntryResult, EntrySense, WordEntry as Entry } from "@app/nlp-client";
import { useState } from "react";
import { flushSync } from "react-dom";
import { WordStateChip } from "@app/ui";
import { useServices } from "../../services/context.js";
import { sameMeaning } from "../../services/liveDictionary.js";
// The card's styles: Words shows this card too, and may open before the reader has loaded.
import "./reader.css";

/** spaCy's part of speech → the dictionary's (Kaikki's). */
const KAIKKI_POS: Record<string, string> = {
  VERB: "verb",
  AUX: "verb",
  NOUN: "noun",
  ADJ: "adj",
  ADV: "adv",
  PROPN: "name",
};

/** A form row: its label, the form, and what it is in one line (said when it's tapped). */
type Row = { label: string; form: string; what: string };

const asString = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** "is" / "heeft" for the perfect, when it's known. */
export function helperOf(f: Record<string, unknown>): string | null {
  // aux_best: decided when the pack was built (Wiktionary, curated lists, Tatoeba); aux_nl: the
  // Dutch Wiktionary's alone, in packs built without the sentences.
  const aux = asString(f["aux"]) ?? asString(f["aux_best"]) ?? asString(f["aux_nl"]);
  return aux === "zijn" ? "is" : aux === "both" ? "heeft / is" : aux ? "heeft" : null;
}

/** The forms in a fixed order: the first four on the card, all of them under "All forms". */
function formRows(entry: Entry): { short: Row[]; all: Row[] } {
  const f = entry.forms ?? {};
  if (entry.pos === "verb") {
    const present = (f["present"] ?? {}) as Record<string, string>;
    const past = asList(f["past"]);
    const participle = asString(f["participle"]);
    const helper = helperOf(f);
    const sep = (f["separable"] ?? null) as { particle?: string } | null;
    const perfect: Row | null = participle
      ? helper
        ? { label: "perfect", form: `${helper} ${participle}`, what: "perfect" }
        : { label: "participle", form: participle, what: "past participle" }
      : null;
    const ik = present["ik"];
    const hij = present["hij"];
    const short: Row[] = [
      ik ? { label: "ik", form: ik, what: "present, ik" } : null,
      hij ? { label: "hij, zij, het", form: hij, what: "present, hij/zij/het" } : null,
      past[0] ? { label: "past", form: past[0], what: "past, ik/hij/zij" } : null,
      perfect,
    ].filter((r): r is Row => r !== null);
    const jij = present["jij"];
    // A separable verb joins up in a subordinate clause: "… omdat ze de deur opendoet".
    const joined =
      sep?.particle && hij && hij.endsWith(` ${sep.particle}`)
        ? `… ${sep.particle}${hij.slice(0, -sep.particle.length - 1)}`
        : null;
    const all: Row[] = [
      ik ? { label: "ik", form: ik, what: "present, ik" } : null,
      jij && jij !== hij ? { label: "jij", form: jij, what: "present, jij" } : null,
      hij
        ? {
            label: jij === hij ? "jij, hij, zij, het" : "hij, zij, het",
            form: hij,
            what: "present, singular",
          }
        : null,
      present["wij"]
        ? { label: "wij, jullie, zij", form: present["wij"], what: "present, plural" }
        : null,
      past[0] ? { label: "past", form: past[0], what: "past, singular" } : null,
      past[1] ? { label: "past, plural", form: past[1], what: "past, plural" } : null,
      perfect,
      joined
        ? { label: "in a joined clause", form: joined, what: "in a subordinate clause" }
        : null,
      ik ? { label: "command", form: `${ik}!`, what: "command" } : null,
    ].filter((r): r is Row => r !== null);
    return { short, all };
  }
  if (entry.pos === "noun") {
    const rows: Row[] = [];
    const plural = asString(f["plural"]);
    const dim = asString(f["diminutive"]);
    if (plural) rows.push({ label: "plural", form: plural, what: "plural" });
    if (dim) rows.push({ label: "small", form: dim, what: "small (diminutive)" });
    return { short: rows, all: rows };
  }
  if (entry.pos === "adj") {
    const rows: Row[] = [];
    for (const [k, label, what] of [
      ["inflected", "with -e", "with -e (de grote man)"],
      ["comparative", "more", "comparative"],
      ["superlative", "most", "superlative"],
    ] as const) {
      const v = asString(f[k]);
      if (v) rows.push({ label, form: v, what });
    }
    return { short: rows, all: rows };
  }
  return { short: [], all: [] };
}

/** The opposites: of the first everyday sense that has them, else the entry's own. */
function opposites(entry: Entry): string[] {
  // Not an old or specialist sense: "kleine burgemeester" is the gull's word, not the mayor's.
  const sense = entry.extras?.senses?.find((s) => !s.mark && s.antonyms?.length);
  return (sense?.antonyms ?? entry.extras?.antonyms ?? []).slice(0, 4);
}

/** The entry of the word's part of speech, else its first. */
function entryFor(result: EntryResult | null | undefined, pos: string): Entry | null {
  if (!result?.entries.length) return null;
  const want = KAIKKI_POS[pos];
  return result.entries.find((e) => e.pos === want) ?? result.entries[0] ?? null;
}

/** The dictionary entry of a word (one request per word, shared by the card's parts). */
export function useWordEntry(lemma: string | null | undefined, pos: string): Entry | null {
  const services = useServices();
  const q = useQuery({
    queryKey: ["word-entry", lemma, pos],
    queryFn: () => services.wordEntry?.(lemma!, KAIKKI_POS[pos]) ?? null,
    enabled: !!services.wordEntry && !!lemma,
    staleTime: Infinity,
  });
  return entryFor(q.data, pos);
}

/**
 * The forms table under its title: shaded rows, the page's own form marked. A tapped form is said
 * and explained in one line under the table; nothing else moves. "All forms" opens the rest in
 * place.
 */
export function CardForms({
  entry,
  surface,
  onSay,
  word,
  title,
}: {
  entry: Entry;
  surface: string;
  onSay?: ((text: string) => void) | undefined;
  /** Said with "All forms", so the button names its word. */
  word: string;
  /** Over the table, with "All forms" beside it. */
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const [tapped, setTapped] = useState<Row | null>(null);
  const { short, all } = formRows(entry);
  const rows = open ? all : short;
  const heading = <h3>{title}</h3>;
  if (!rows.length) return heading;
  // Whole words: "afspraak" is not the "afspraakje" that contains it.
  const words = (s: string) =>
    ` ${
      s
        .toLowerCase()
        .match(/[\p{L}'’-]+/gu)
        ?.join(" ") ?? ""
    } `;
  const here = words(surface);
  const toggle =
    all.length > short.length ? (
      <button
        type="button"
        className="k-link card-forms-all"
        onClick={() => setOpen(!open)}
        aria-label={`${open ? "Fewer forms" : "All forms"} of ${word}`}
      >
        {open ? "Fewer forms" : "All forms"}
      </button>
    ) : null;
  return (
    <div className="card-forms">
      <div className="card-forms-head">
        {heading}
        {toggle}
      </div>
      <table>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.label}
              {...(words(r.form).includes(here) ? { "data-here": "" } : {})}
              {...(tapped?.label === r.label ? { "data-tapped": "" } : {})}
            >
              <th scope="row">{r.label}</th>
              <td>
                <button
                  type="button"
                  lang="nl"
                  onClick={() => {
                    setTapped(r);
                    onSay?.(r.form.replace(/^… /, "").replace(/!$/, ""));
                  }}
                >
                  {r.form}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {tapped ? (
        <p className="card-forms-said" role="status">
          <span lang="nl">{tapped.form}</span>, {tapped.what}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The meaning: one line when the sentence's meaning is the dictionary's; when they differ, both
 * ("Here: for a moment" and "Dictionary: equal, even; just").
 */
export function CardMeaning({ word }: { word: InspectorEntry }) {
  const dictionary = word.glosses[0] ?? null;
  const here =
    word.sentenceGloss ??
    (word.glossNote === "in this sentence" ? (word.glosses[0] ?? null) : null);
  if (here && dictionary && !sameMeaning(here, dictionary)) {
    const other = word.glosses.find((g) => !sameMeaning(g, here)) ?? dictionary;
    return (
      <dl className="card-meaning" data-two="">
        <div>
          <dt>Here</dt>
          <dd>{here}</dd>
        </div>
        <div>
          <dt>Dictionary</dt>
          <dd>{other}</dd>
        </div>
      </dl>
    );
  }
  const one = dictionary ?? here;
  return (
    <p className="card-meaning">
      {one ?? <span className="card-meaning-none">No meaning yet</span>}
      {one && word.glossNote && word.glossNote !== "in this sentence" ? (
        <span className="k-gloss-note">, {word.glossNote}</span>
      ) : null}
    </p>
  );
}

export const POS_NAME: Record<string, string> = {
  verb: "verb",
  noun: "noun",
  adj: "adjective",
  adv: "adverb",
  prep: "preposition",
  pron: "pronoun",
  conj: "conjunction",
  num: "number",
  name: "name",
};

/** Study on a meaning's row: what it does, and whether an action is running. */
export interface SenseStudy {
  onStudy?: ((row: SenseCard) => void) | undefined;
  busy?: boolean | undefined;
}

/**
 * What a meaning's row offers: Learn (named "Learn next" for a card not studied yet), else its
 * state. The meaning the card's main button acts on has
 * nothing of its own here.
 */
function SenseAction({
  row,
  word,
  onStudy,
  busy,
}: { row: SenseCard; word: InspectorEntry } & SenseStudy) {
  const own = row.key === word.key;
  if (row.state === "learning" || row.state === "known")
    // The card's foot says the state of the meaning it acts on.
    return own ? null : (
      <span className="card-sense-act">
        <WordStateChip state={row.state} />
      </span>
    );
  if (own || !onStudy) return null;
  // A card already in review is studied; the state chip above covers learning and known.
  if (!["absent", "new", "suspended"].includes(row.anki.status)) return null;
  const first = row.anki.status !== "absent";
  return (
    <span className="card-sense-act">
      <button
        type="button"
        className="k-link"
        aria-label={`${first ? "Learn next" : "Learn"} “${row.gloss}”`}
        disabled={busy}
        onClick={() => onStudy(row)}
      >
        {`${first ? "Learn next" : "Learn"} “${oneMeaning(row.gloss)}”`}
      </button>
    </span>
  );
}

/**
 * The meanings as a dictionary has them: numbered in circles, the one in this sentence marked,
 * same-meaning words under their own meaning, an example in italics with its English.
 * All of them: the card is the whole entry. Old and specialist meanings come last.
 */
export function CardSenses({
  word,
  entry,
  onOpen,
  onStudy,
  busy,
}: {
  word: InspectorEntry;
  entry: Entry;
  onOpen?: ((word: string) => void) | undefined;
} & SenseStudy) {
  const senses: EntrySense[] = entry.extras?.senses?.length
    ? [...entry.extras.senses.filter((s) => !s.mark), ...entry.extras.senses.filter((s) => s.mark)]
    : entry.glosses.map((gloss) => ({ gloss }));
  if (!senses.length) return null;
  const here =
    word.sentenceGloss ?? (word.glossNote === "in this sentence" ? word.glosses[0] : null);
  // The meaning the sentence uses was decided once, when the card was opened, and is the one
  // Study saves. A word with one meaning has none decided: its row is marked as it always was.
  const hereAt = word.senseHere
    ? senses.findIndex((s) => !s.mark && s.gloss === word.senseHere)
    : here
      ? senses.findIndex((s) => !s.mark && sameMeaning(s.gloss, here))
      : -1;
  return (
    <div className="card-senses">
      <ol>
        {senses.map((s, n) => {
          // Old and specialist meanings are not studied on their own.
          const row = s.mark ? undefined : word.senseCards?.find((r) => r.gloss === s.gloss);
          // Two meanings with the same key ("to hold, …" twice) are one card: Study on the first.
          const first = word.senseCards?.find((r) => r.key === row?.key) === row;
          const act = row ? (
            <SenseAction row={row} word={word} onStudy={first ? onStudy : undefined} busy={busy} />
          ) : null;
          return (
            <li key={n} data-n={n + 1} {...(s.mark ? { "data-mark": s.mark } : {})}>
              <span className="card-sense-gloss">
                {s.gloss}
                {/* The spaces keep a screen reader from running the words together. */}
                {n === hereAt ? " " : null}
                {n === hereAt ? <span className="card-here">in this sentence</span> : null}
                {s.mark ? " " : null}
                {s.mark ? <span className="card-sense-mark">{s.mark}</span> : null}
              </span>
              {s.synonyms?.length ? (
                <span className="card-sense-same">
                  <span className="card-sense-label">Same meaning</span>
                  {s.synonyms.slice(0, 4).map((w, k) => (
                    <span key={w}>
                      {k ? ", " : " "}
                      {onOpen && !w.includes(" ") ? (
                        <button
                          type="button"
                          className="card-word"
                          lang="nl"
                          onClick={() => onOpen(w)}
                        >
                          {w}
                        </button>
                      ) : (
                        <span lang="nl">{w}</span>
                      )}
                    </span>
                  ))}
                </span>
              ) : null}
              {/* Every example (one entry, nothing the full entry had is cut). */}
              {s.examples?.map((ex, k) => (
                <span key={k} className="card-sense-example">
                  <span lang="nl">{ex.nl}</span>
                  {ex.en ? <span className="card-sense-en">{ex.en}</span> : null}
                </span>
              ))}
              {act}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Related words: a label and its first six words, the rest behind "+5". */
export function CardRelated({
  entry,
  onOpen,
}: {
  entry: Entry;
  onOpen?: ((word: string) => void) | undefined;
}) {
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const rows: [string, string[]][] = [
    ["Base verb", entry.base ? [entry.base] : []],
    ["Opposite", opposites(entry)],
    ["Family", entry.family ?? []],
    ["Related", entry.extras?.related ?? []],
  ];
  const shown = rows.filter(([, v]) => v.length);
  if (!shown.length) return null;
  return (
    <dl className="card-related">
      {shown.map(([label, list]) => {
        const hidden = !unfolded.includes(label) ? Math.max(0, list.length - 6) : 0;
        const words = hidden ? list.slice(0, 6) : list;
        return (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {words.map((w, k) => (
                <span key={w}>
                  {onOpen && !w.includes(" ") ? (
                    <button type="button" className="card-word" lang="nl" onClick={() => onOpen(w)}>
                      {w}
                    </button>
                  ) : (
                    <span className="card-word" data-plain="" lang="nl">
                      {w}
                    </span>
                  )}
                  {/* The comma stays with the word before it. */}
                  {k < words.length - 1 ? "," : null}
                </span>
              ))}
              {hidden ? (
                <button
                  type="button"
                  className="k-link card-more"
                  aria-label={`${hidden} more in ${label}`}
                  onClick={(e) => {
                    // The button goes: the focus moves to the first word it showed.
                    const row = e.currentTarget.closest("dd");
                    const before = row?.querySelectorAll("button.card-word").length ?? 0;
                    flushSync(() => setUnfolded([...unfolded, label]));
                    row?.querySelectorAll<HTMLElement>("button.card-word")[before]?.focus();
                  }}
                >
                  +{hidden}
                </button>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** How common the word is, then its level. */
export const levelLine = (zipf: number | undefined, level: string | undefined | null): string =>
  [frequencyLabel(zipf), level ? `about ${level}` : null].filter(Boolean).join(", ");
