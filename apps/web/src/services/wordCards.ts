/**
 * The first flashcard of a word that has none: a word of the day's list that was only tapped, or
 * practiced before it had a card. Review shows it like any new card. It is written with its first
 * answer and not before, so a card that was never asked is nowhere: no count changes, and nothing
 * stays behind when the app closes.
 */
import {
  type AddWordRequest,
  type NativeWordAddedEvent,
  type StarterWord,
  VUURTOREN_NOTETYPE,
  firstCardAt,
  firstCardOf,
  highlightSentence,
  starterKey,
  starterKeys,
  starterNote,
  starterSecondNote,
  starterTags,
} from "@app/anki";
import {
  type DeckOptions,
  type LanguageProfile,
  type NativeCard,
  meaningKey,
  splitMeaningKey,
  studyDayStart,
} from "@app/core";
import {
  type NativeCardView,
  type Turn,
  type VuurtorenRepository,
  type WordInfo,
  takeTurn,
} from "@app/db";
import {
  type Dictionary,
  type LiveDictionary,
  composeGlosses,
  entryOfMeaning,
  serverAnswered,
} from "./liveDictionary.js";

export interface WordCardsDeps {
  repo: VuurtorenRepository;
  lang: () => Promise<string>;
  profile: () => Promise<LanguageProfile>;
  starterWords: () => Promise<readonly StarterWord[]>;
  /** What is on the device. Without a `pack` a word that is not found may still have English. */
  dictionaryHere: LiveDictionary["dictionaryHere"];
  /** Asks the server for the others; nobody waits for it but `soon`. */
  searchDictionary?: (lemmas: string[]) => Promise<Dictionary>;
  now?: () => number;
}

/** A card that is shown and not written yet. */
export interface UnsavedCard {
  key: string;
  event: NativeWordAddedEvent;
}

export interface MadeCards {
  made: Map<string, UnsavedCard>;
  /** Words without English: no card can be made. */
  without: string[];
  /** Words whose English only the server can give, and it has not. */
  later: string[];
  /** The open question to the server: whether it answered, in the end. */
  soon: Promise<boolean> | null;
}

/** A question that failed is not asked again sooner, unless the learner presses Try again. */
const AGAIN_MS = 10_000;

/** What was made on a study day. `able`: words that can have a card whose id is not chosen yet. */
const noneKept = (day: number) => ({
  day,
  cards: new Map<string, UnsavedCard | null>(),
  able: new Map<string, UnsavedCard>(),
});

/** The card of a word that Review asks: the one with a date first, never one on hold. */
export function askedCard(cards: readonly NativeCard[]): NativeCard | undefined {
  const place = (c: NativeCard) => c.schedule?.due ?? c.position;
  return cards
    .filter((c) => !c.suspended)
    .sort(
      (a, b) => Number(!a.schedule) - Number(!b.schedule) || a.ord - b.ord || place(a) - place(b),
    )[0];
}

/** An unsaved card as the database would give it. */
export const viewOf = ({ event }: UnsavedCard, options: DeckOptions): NativeCardView => ({
  card: event.cards[0]!,
  note: event.notes[0]!,
  notetype: VUURTOREN_NOTETYPE,
  origin: event.origin,
  options,
});

export function createWordCards(deps: WordCardsDeps) {
  const { repo } = deps;
  const clock = deps.now ?? Date.now;
  /** The card of each word looked at in this study day; null for one without English. */
  let kept = noneKept(0);
  /** Every unsaved card that was given out, by its id. */
  const byId = new Map<number, UnsavedCard>();
  /** What the server said of a lemma. */
  const said = new Map<string, Dictionary[string]>();
  const askedAt = new Map<string, number>();
  let asking: Promise<boolean> | null = null;

  /** `pressed`: when the learner pressed Try again. What was asked before then is asked now. */
  function ask(lemmas: readonly string[], pressed = -Infinity): void {
    if (asking || !deps.searchDictionary) return;
    const now = clock();
    const open = [...new Set(lemmas)].filter((l) => {
      const last = askedAt.get(l) ?? -Infinity;
      return now - last >= AGAIN_MS || last < pressed;
    });
    if (open.length === 0) return;
    for (const l of open) askedAt.set(l, now);
    const mine = deps
      .searchDictionary(open)
      .then(
        (got) => {
          for (const l of open)
            if (got[l]?.length || serverAnswered(got)) said.set(l, got[l] ?? []);
          return serverAnswered(got);
        },
        () => false,
      )
      .finally(() => {
        if (asking === mine) asking = null;
      });
    asking = mine;
  }

  /** The word as Add to my words has it; null without English. */
  function requestOf(
    key: string,
    info: WordInfo | null,
    entries: Dictionary[string] | undefined,
    profile: LanguageProfile,
  ): (AddWordRequest & { key: string }) | null {
    const { lemma, sense } = splitMeaningKey(key);
    const own = entryOfMeaning(key, entries) ?? entries?.[0];
    const pos = info?.article ? "NOUN" : (own?.pos ?? "");
    const { glosses, article } = composeGlosses(info, entries, pos, key);
    // A meaning's card teaches that meaning.
    const gloss =
      sense === null
        ? glosses[0]
        : (info?.gloss ?? glosses.find((g) => meaningKey(lemma, g) === key));
    if (!gloss) return null;
    const sentence = info?.sentence ?? "";
    const at = sentence.toLocaleLowerCase().indexOf(lemma.toLocaleLowerCase());
    return {
      profile,
      context: { source: "reading" },
      word: article ? `${article} ${lemma}` : lemma,
      key,
      gloss,
      ...(sentence
        ? { sentence: highlightSentence(sentence, Math.max(0, at), at < 0 ? 0 : at + lemma.length) }
        : {}),
      ...(info?.sentenceTranslation ? { sentenceTranslation: info.sentenceTranslation } : {}),
    };
  }

  /**
   * These cards, each on an id that no card of another word has: its own, else the first free one of
   * a row that the language and the word give. So devices with the same cards choose the same id.
   */
  async function onFreeIds(cards: readonly UnsavedCard[]): Promise<UnsavedCard[]> {
    const out = [...cards];
    if (out.length === 0) return out;
    const lang = await deps.lang();
    const [words, merged] = await Promise.all([repo.nativeWordsNow(lang), repo.nativeMerged(lang)]);
    const cardNow = new Map([...merged.cards].flatMap(([to, from]) => from.map((id) => [id, to])));
    const idOf = (card: UnsavedCard) => card.event.cards[0]!.id;
    const keyOf = (card: UnsavedCard) => card.event.notes[0]!.key;
    const storedAs = (card: UnsavedCard) => cardNow.get(idOf(card)) ?? idOf(card);
    let open = out.map((_, i) => i);
    for (let turn = 0; ; turn++) {
      const facts = await repo.nativeCardFacts(
        lang,
        open.map((i) => storedAs(out[i]!)),
      );
      const stored = new Map(facts.map((c) => [c.id, c.key]));
      /** Of the cards that are not stored either. */
      const given = new Map(
        out.flatMap((c, i) => (open.includes(i) ? [] : [[idOf(c), keyOf(c)] as const])),
      );
      open = open.filter((i) => {
        const card = out[i]!;
        const [id, key] = [idOf(card), keyOf(card)!];
        const there = stored.get(storedAs(card));
        const shown = byId.get(id);
        const taken =
          (there !== undefined && there !== (words.get(key) ?? key)) ||
          (shown !== undefined && keyOf(shown) !== key) ||
          (given.has(id) && given.get(id) !== key);
        if (!taken) given.set(id, key);
        return taken;
      });
      if (open.length === 0) return out;
      for (const i of open) {
        const card = cards[i]!;
        out[i] = { key: card.key, event: firstCardAt(card.event, turn) };
      }
    }
  }

  /** The cards of these words, which have none. It writes nothing and waits for no server. */
  async function make(
    keys: readonly string[],
    /**
     * `look`: only which words can't have a card, for Today. `made` then has no card whose id is not
     * known yet, and the ids are not read. `turn`: how early Today needs it. `pressed`: as in `ask`.
     */
    { look, turn, pressed }: { look?: true; turn?: () => Turn; pressed?: number | undefined } = {},
  ): Promise<MadeCards> {
    const now = clock();
    const day = studyDayStart(now);
    if (kept.day !== day) kept = noneKept(day);
    const { cards, able } = kept;
    const open = [...new Set(keys)].filter((key) => !cards.has(key) && !able.has(key));
    const later: string[] = [];
    if (open.length > 0) {
      const db = turn ? takeTurn(repo, turn) : repo;
      const lemmaOf = (key: string) => splitMeaningKey(key).lemma;
      const lemmas = [...new Set(open.map(lemmaOf))];
      const [infos, starter, profile, here] = await Promise.all([
        db.wordsByKeys(await deps.lang(), open),
        deps.starterWords().catch(() => []),
        deps.profile(),
        deps.dictionaryHere(lemmas),
      ]);
      const infoOf = new Map(infos.map((w) => [w.key, w]));
      const wanted = new Set(open);
      const listed = new Map<string, StarterWord>();
      for (const w of starter)
        for (const key of starterKeys(w))
          if (wanted.has(key) && !listed.has(key)) listed.set(key, w);
      for (const key of open) {
        const w = listed.get(key);
        const lemma = lemmaOf(key);
        const entries = here.found[lemma] ?? said.get(lemma);
        let req = requestOf(key, infoOf.get(key) ?? null, entries, profile);
        if (w) {
          // The starter's own note, so that its level, added later, has the same word.
          const tags = starterTags(profile.tags);
          const note = await (key === starterKey(w) ? starterNote : starterSecondNote)(w, tags);
          req = { profile, context: { source: "reading" }, word: w.word, key, note };
        }
        if (req) able.set(key, { key, event: firstCardOf(req, now) });
        else if (here.pack || said.has(lemma)) cards.set(key, null);
        else later.push(key);
      }
      if (later.length > 0) ask(later.map(lemmaOf), pressed);
    }
    const fresh = look ? [] : [...new Set(keys)].flatMap((key) => able.get(key) ?? []);
    for (const card of await onFreeIds(fresh)) {
      cards.set(card.key, card);
      able.delete(card.key);
      byId.set(card.event.cards[0]!.id, card);
    }
    const made = new Map<string, UnsavedCard>();
    const without: string[] = [];
    for (const key of new Set(keys)) {
      const card = cards.get(key);
      if (card) made.set(key, card);
      else if (card === null) without.push(key);
    }
    return { made, without, later, soon: later.length > 0 ? asking : null };
  }

  /**
   * The id of a card for each of these words, for Review: the card there is, or one that is written
   * with its first answer. A word whose cards are all on hold has none.
   */
  async function ensure(
    keys: readonly string[],
  ): Promise<{ made: Map<string, number>; without: string[] }> {
    const lang = await deps.lang();
    const held = new Map<string, NativeCard[]>();
    for (const { key, card } of await repo.nativeKeyCards(
      lang,
      [...new Set(keys)],
      studyDayStart(clock()),
    ))
      held.set(key, [...(held.get(key) ?? []), card]);
    const cards = await make(keys.filter((key) => !held.has(key)));
    const made = new Map<string, number>();
    const without: string[] = [];
    for (const key of new Set(keys)) {
      const id = held.has(key)
        ? askedCard(held.get(key)!)?.id
        : cards.made.get(key)?.event.cards[0]!.id;
      if (id !== undefined) made.set(key, id);
      else if (!cards.later.includes(key)) without.push(key);
    }
    return { made, without };
  }

  return {
    make,
    ensure,
    onFreeIds,
    /** The unsaved card with this id. */
    unsaved: (id: number) => byId.get(id),
    /** It is written, or its word has another card. */
    saved: (id: number) => {
      const card = byId.get(id);
      if (!card) return;
      byId.delete(id);
      kept.cards.delete(card.key);
    },
    /** Words or meanings changed. A card on the screen can still be answered. */
    forget: () => {
      kept = noneKept(0);
    },
  };
}
export type WordCards = ReturnType<typeof createWordCards>;
