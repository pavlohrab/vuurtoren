/** Native mode for the demo and screen tests: a few cards held in memory. */
import {
  type CardRating,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  LEARN_AHEAD_MS,
  type ItemRef,
  type LanguageProfile,
  answerCard,
  formatWait,
  nextStudyDayStart,
  previewCard,
  ref,
  studyDayStart,
} from "@app/core";
import { type StarterWord, starterKey } from "@app/anki";
import type { NativeServices, ReviewCard, TuningInfo } from "./nativeTypes.js";

interface MockCard {
  card: Omit<ReviewCard, "intervals" | "isNew">;
  /** The word of the card's note, like a note's key in the app (vocab cards: their word). */
  key?: string;
  schedule?: CardSchedule;
  /** A card of the demo's day that is not of today's list: it waits for a button after the list. */
  later?: boolean;
  /** Answered in this page, or before it on a day that is under way. */
  answered?: boolean;
  /** A new word of the demo's day: its first flashcard has "I know it". */
  newWord?: boolean;
  /** Marked "I know it": it is not asked. */
  known?: boolean;
}

/** The cards of the demo's day: `due` and `fresh` are today's list, in its order. */
export interface DemoCards {
  due: readonly StarterWord[];
  fresh: readonly StarterWord[];
  /** How many of each were answered before the page opened. */
  done: { due: number; fresh: number };
  /** What the list has no room for. */
  laterDue: readonly StarterWord[];
  laterFresh: readonly StarterWord[];
}

const DECK = "Vuurtoren::Nederlands";
const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };

const vocab = (
  cardId: number,
  word: string,
  gloss: string,
  sentence: string,
  extra: Partial<ReviewCard> = {},
): MockCard => ({
  key: word.replace(/^(de|het) /, ""),
  card: {
    cardId,
    deck: DECK,
    layout: "vocab",
    word,
    gloss,
    sentence,
    // The demo's audio pack has the words' clips (silent) and no sentence clips.
    spoken: word,
    wordAudio: `word-demo${cardId}`,
    sentenceAudio: `sentence-demo${cardId}`,
    front: "",
    back: "",
    audioFront: [],
    audioBack: [],
    media: {},
    ...extra,
  },
});

function demoCards(now: number): MockCard[] {
  const day = 86_400_000;
  const reviewed = (c: MockCard, daysAgo: number): MockCard => {
    let s = answerCard(undefined, 3, now - daysAgo * day, ctx);
    s = answerCard(s, 3, now - daysAgo * day + 600_000, ctx);
    return { ...c, schedule: { ...s, due: now - 1000 } };
  };
  return [
    reviewed(
      vocab(1, "de fiets", "bicycle", "Ik ga met de fiets naar mijn werk.", {
        sentenceTranslation: "I cycle to work.",
        ownSentence: {
          text: "Hij zet zijn fiets tegen de muur.",
          title: "Een dag in Utrecht",
          highlight: [13, 18],
        },
      }),
      3,
    ),
    reviewed(vocab(2, "gezellig", "cosy, pleasant", "Het was een gezellige avond."), 2),
    {
      key: "lopen",
      card: {
        cardId: 3,
        deck: "Opmaat",
        layout: "cloze",
        front: 'Wij <span class="cloze">[…]</span> elke dag naar school.',
        back: 'Wij <span class="cloze">lopen</span> elke dag naar school.<br>We walk to school every day.',
        audioFront: [],
        audioBack: [],
        media: {},
      },
    },
    {
      key: "afspraak",
      card: {
        cardId: 4,
        deck: "Opmaat",
        layout: "template",
        front: "<div>Wat betekent <b>de afspraak</b>?</div>",
        back: "<div>Wat betekent <b>de afspraak</b>?</div><hr id=answer>the appointment",
        audioFront: [],
        audioBack: [],
        media: {},
      },
    },
  ];
}

/** The four above come first among the due ones. The numbers of the cards are those of the list. */
function dayCards(now: number, demo: DemoCards): MockCard[] {
  const base = demoCards(now);
  const card = (w: StarterWord, id: number) => {
    const key = starterKey(w);
    const of = vocab(id, w.article ? `${w.article} ${key}` : key, w.gloss, w.sentence ?? "", {
      ...(w.translation ? { sentenceTranslation: w.translation } : {}),
    });
    return { ...of, key };
  };
  const own = new Set(base.map((c) => c.key));
  const others = demo.due.filter((w) => !own.has(starterKey(w)));
  const { schedule } = base[0]!;
  const answered = answerCard(schedule, 3, now, ctx, nextStudyDayStart(now));
  let id = 0;
  const list = <T>(of: readonly T[], make: (one: T, id: number, at: number) => MockCard) =>
    of.map((one, at) => make(one, ++id, at));
  return [
    ...list([...base, ...others].slice(0, demo.due.length), (c, id, at) => ({
      ...("card" in c ? c : card(c, id)),
      ...(at < demo.done.due
        ? { schedule: answered, answered: true }
        : { schedule: ("schedule" in c ? c.schedule : null) ?? schedule! }),
    })),
    ...list(demo.fresh, (w, id, at) => ({
      ...card(w, id),
      newWord: true,
      ...(at < demo.done.fresh && { schedule: answered, answered: true }),
    })),
    ...list(demo.laterDue, (w, id) => ({ ...card(w, id), schedule: schedule!, later: true })),
    ...list(demo.laterFresh, (w, id) => ({ ...card(w, id), newWord: true, later: true })),
  ];
}

export interface MockDayCards {
  answered: { cardId: number; key: string; word: string; gloss: string }[];
  laterDue: { cardId: number; key: string }[];
  laterFresh: { cardId: number; key: string }[];
  /** Marked "I know it": done for the day without an answer. */
  known: { cardId: number; key: string }[];
  /** In a learning step: answered, and not done yet. */
  inStep: { cardId: number; key: string }[];
}

export function createMockNative(
  wait: () => Promise<void>,
  profile: {
    current: () => LanguageProfile;
    save: (p: LanguageProfile) => Promise<void>;
  },
  now: () => number = Date.now,
  demo?: DemoCards,
  /** Today's cards that are asked now: with rounds those of the open one. */
  openCards?: () => readonly ItemRef[],
  /** The done flashcards of that open part. */
  doneCards?: () => number,
): NativeServices & {
  todayWords(): { key: string; due: number }[];
  /** What Today says of the cards: which were answered, and which wait after its list. */
  dayCards(): MockDayCards;
  /** "I know it" on the cards of a word; gives the way back, or null without such a card. */
  knowCard(key: string): (() => void) | null;
} {
  const cards = demo ? dayCards(now(), demo) : demoCards(now());
  const starter = new Set<number>();
  let starterFrom = 1;
  // Near matches merged or kept apart in Settings → Cards and new words (mergeWords).
  const merged = new Set<number>();
  const keptApart = new Set<string>();
  const undo = new Map<
    string,
    { cardId: number; schedule: CardSchedule | undefined; answered: boolean; at: number }
  >();
  let seq = 0;
  let tuning: TuningInfo = { tuned: false, at: null, reviewsUsed: 0, history: 6 };
  const isDue = (c: MockCard) => !c.schedule || c.schedule.due <= now();
  const isToday = (c: MockCard) =>
    c.schedule !== undefined && c.schedule.lastReview >= studyDayStart(now());
  /** The cards of today's list without an answer. What waits after it has its own ways. */
  const offered = () => cards.filter((c) => !c.known && !c.later && isDue(c) && !isToday(c));
  const dueAt = (c: MockCard) => c.schedule!.due;
  /** The cards in a learning step of today, the step that ends first in front. */
  const inStep = () =>
    cards
      .filter(
        (c) =>
          !c.known && isToday(c) && c.schedule!.state !== 2 && dueAt(c) < nextStudyDayStart(now()),
      )
      .sort((a, b) => dueAt(a) - dueAt(b));
  /** The step cards that come now and those that wait, as the app's queue has them. */
  function stepsNow(steps: readonly MockCard[], nothingElse: boolean) {
    const ready = steps.filter(isDue);
    const soon = steps.filter((c) => !isDue(c) && dueAt(c) <= now() + LEARN_AHEAD_MS);
    const early = nothingElse ? [...soon] : [];
    // The card just answered lets the next one go first.
    const last = [...undo.values()].at(-1)?.cardId;
    if (ready.length === 0 && early.length > 1 && early[0]!.card.cardId === last)
      early.splice(0, 2, early[1]!, early[0]!);
    return { now: [...ready, ...early], waiting: soon.length - early.length };
  }
  const view = (c: MockCard): ReviewCard => {
    const at = now();
    const p = previewCard(c.schedule, at, ctx, nextStudyDayStart(at));
    const intervals = {} as Record<CardRating, string>;
    const returns = {} as Record<CardRating, boolean>;
    for (const r of [1, 2, 3, 4] as const) {
      intervals[r] = formatWait(p[r].due, at);
      returns[r] = p[r].state !== 2 && p[r].due < nextStudyDayStart(at);
    }
    const newWord = c.newWord && !c.schedule ? { newWord: c.key! } : {};
    const answered = c.schedule ? { lastReview: c.schedule.lastReview } : {};
    return { ...c.card, ...newWord, ...answered, isNew: !c.schedule, intervals, returns };
  };
  const native = () => profile.current().mode === "native";
  const named = (of: MockCard[]) => of.map((c) => ({ cardId: c.card.cardId, key: c.key! }));
  return {
    dayCards: () => ({
      answered: cards
        .filter((c) => c.answered)
        .map(({ card, key }) => ({
          ...{ cardId: card.cardId, key: key! },
          ...{ word: card.word ?? key!, gloss: card.gloss ?? "" },
        })),
      laterDue: named(cards.filter((c) => c.later && !c.answered && !c.known && c.schedule)),
      laterFresh: named(cards.filter((c) => c.later && !c.answered && !c.known && !c.schedule)),
      known: named(cards.filter((c) => c.known)),
      inStep: named(inStep()),
    }),
    knowCard(key) {
      const of = cards.filter((c) => c.key === key && !c.known);
      if (of.length === 0) return null;
      for (const c of of) c.known = true;
      return () => {
        for (const c of of) delete c.known;
      };
    },
    /** The words of today's cards (Words → Due), each with when its card came due. */
    todayWords() {
      if (!native()) return [];
      const start = new Date(now()).setHours(0, 0, 0, 0);
      return [...offered(), ...inStep()]
        .filter((c) => c.key)
        .map((c) => ({ key: c.key!, due: c.schedule?.due ?? start }))
        .sort((a, b) => a.due - b.due || a.key.localeCompare(b.key));
    },
    async reviewOverview() {
      await wait();
      if (!native()) return { native: false, due: 0, fresh: 0 };
      const now = offered();
      const due = now.filter((c) => c.schedule).length;
      return { native: true, due, fresh: now.length - due, waiting: inStep().length };
    },
    async reviewQueue(extra, _retries, o) {
      await wait();
      const open = o?.today && openCards ? new Set(openCards()) : null;
      // Named cards are a run of their own, as in the app.
      const today = extra?.ids
        ? []
        : offered().filter(
            (c) => !open || open.has(ref.card(c.card.cardId)) || open.has(ref.newWord(c.key ?? "")),
          );
      const more = extra
        ? cards
            .filter((c) => {
              if (c.known) return false;
              // An answered one leaves by itself, or is in a step.
              if (extra.ids) return extra.ids.includes(c.card.cardId) && isDue(c) && !isToday(c);
              return extra.kind === "new"
                ? !c.schedule && !today.includes(c)
                : c.schedule && !isDue(c) && !isToday(c);
            })
            .slice(0, extra.count)
        : [];
      const queue = [...today, ...more];
      const steps = inStep().filter((c) => !extra?.ids || extra.ids.includes(c.card.cardId));
      const { now: back, waiting } = stepsNow(steps, queue.length === 0);
      return {
        cards: [...back, ...queue].map(view),
        remaining: back.length + queue.length,
        waiting,
        steps: back.length + waiting,
        ...(open && { done: doneCards?.() }),
        due: queue.filter((c) => c.schedule).length,
        fresh: queue.filter((c) => !c.schedule).length,
        nextDue:
          cards
            .filter((c) => c.schedule && !isDue(c))
            .map((c) => c.schedule!.due)
            .sort((a, b) => a - b)[0] ?? null,
      };
    },
    async answerReview(cardId, rating) {
      await wait();
      const c = cards.find((x) => x.card.cardId === cardId);
      if (!c) throw new Error("This card no longer exists.");
      const reviewId = String(++seq);
      undo.set(reviewId, {
        cardId,
        schedule: c.schedule,
        answered: c.answered ?? false,
        at: now(),
      });
      c.schedule = answerCard(c.schedule, rating, now(), ctx, nextStudyDayStart(now()));
      c.answered = true;
      return { reviewId };
    },
    async undoReview(cardId, reviewId) {
      await wait();
      const u = undo.get(reviewId);
      const c = cards.find((x) => x.card.cardId === cardId);
      if (u && c) {
        if (u.schedule) c.schedule = u.schedule;
        else delete c.schedule;
        c.answered = u.answered;
      }
      undo.delete(reviewId);
    },
    async mediaFile() {
      return null;
    },
    async nativeDecks() {
      await wait();
      return [DECK, "Opmaat"].map((name) => {
        const own = cards.filter((c) => c.card.deck === name);
        return {
          name,
          options: DEFAULT_DECK_OPTIONS,
          total: own.length,
          fresh: own.filter((c) => !c.schedule).length,
          due: own.filter((c) => c.schedule && isDue(c)).length,
          suspended: 0,
          // Demo: a deck of about 400 reviewed cards.
          load: [0.8, 0.85, 0.87, 0.9, 0.92, 0.95, 0.97].map((retention) => ({
            retention,
            perDay: Math.round(20 + 12 / (1 - retention) / 4),
          })),
        };
      });
    },
    async setDeckOptions() {
      await wait();
    },
    async openPackage(file) {
      await wait();
      return {
        token: file.name,
        decks: [
          { name: "De Opmaat::Thema 01", notes: 48, cards: 48, reviews: 0 },
          { name: "De Opmaat::Thema 02", notes: 52, cards: 52, reviews: 0 },
        ],
      };
    },
    async mergeWords() {
      await wait();
      const word = (
        id: number,
        key: string,
        front: string,
        gloss: string,
        origin: string,
        reviews: number,
      ) => ({
        note: {
          id,
          notetypeId: "mock",
          fields: [front, gloss],
          tags: [],
          key,
          gloss,
          ...(front.startsWith("de ") ? { article: "de" } : {}),
        },
        origin,
        reviews,
      });
      const pairs = [
        {
          keep: word(1, "fiets", "fiets", "bike", "apkg", 23),
          drop: word(2, "fietsen", "fietsen", "bikes", "vuurtoren", 0),
          why: "form" as const,
        },
      ].filter(
        (p) => !keptApart.has(`${p.keep.note.id}-${p.drop.note.id}`) && !merged.has(p.drop.note.id),
      );
      return { merged: 0, pairs };
    },
    async mergePair(pair) {
      await wait();
      merged.add(pair.drop.note.id);
    },
    // A move makes the words Vuurtoren words itself, so none are left to convert.
    async ankiConversion() {
      await wait();
      return { words: 0, levels: 0, rarer: 0, stay: 0 };
    },
    async convertAnkiWords() {
      await wait();
      return 0;
    },
    async finishWords() {
      return { done: 0, merged: 0, waiting: false };
    },
    async wordSources() {
      await wait();
      return { fromAnki: [], rarer: [] };
    },
    keepPairApart(pair) {
      keptApart.add(`${pair.keep.note.id}-${pair.drop.note.id}`);
    },
    async importPackage(_token, decks, onProgress) {
      onProgress?.("Reading headwords");
      await wait();
      const notes = decks.length * 50;
      if (profile.current().mode !== "native")
        await profile.save({ ...profile.current(), mode: "native" });
      return {
        notes,
        cards: notes,
        reviews: 0,
        vocabNotes: notes,
        media: 0,
        skippedMedia: 0,
        words: notes,
        other: 0,
        dueADay: 0,
      };
    },
    async moveFromAnki(onProgress) {
      onProgress?.("Reading your decks in Anki");
      await wait();
      await profile.save({ ...profile.current(), mode: "native" });
      return {
        notes: 2412,
        cards: 4824,
        reviews: 31877,
        vocabNotes: 2390,
        media: 12,
        skippedMedia: 0,
        words: 2390,
        other: 22,
        dueADay: 40,
      };
    },
    async exportPackage(decks) {
      await wait();
      const reviewed = cards.filter((c) => c.schedule).length;
      return {
        // Demo data: an empty zip stands in for the package.
        bytes: new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]),
        fileName: `${decks.length === 1 ? decks[0]!.replace(/::/g, "-") : "Vuurtoren"}.apkg`,
        summary: { notes: cards.length, cards: cards.length, reviews: reviewed * 3, media: 0 },
      };
    },
    async moveToAnki(withHistory, onProgress) {
      onProgress?.("Adding your words to Anki");
      await wait();
      await profile.save({ ...profile.current(), mode: "connected" });
      return {
        added: cards.length,
        existing: 0,
        skipped: 0,
        scheduled: cards.filter((c) => c.schedule).length,
        reviews: withHistory ? cards.filter((c) => c.schedule).length * 3 : 0,
      };
    },
    async tuning() {
      await wait();
      return tuning;
    },
    async optimiseNow(onProgress) {
      onProgress?.("Learning from your reviews…");
      await wait();
      tuning = {
        tuned: true,
        at: now(),
        reviewsUsed: 31877,
        history: 31877,
        logLoss: 0.3121,
        rmse: 0.0234,
        previousLogLoss: 0.3378,
        previousRmse: 0.0412,
      };
      return { ...tuning, improved: true };
    },
    async autoTune() {
      return null;
    },
    async lastReview() {
      await wait();
      const last = [...undo].at(-1);
      return last ? { cardId: last[1].cardId, reviewId: last[0], at: last[1].at } : null;
    },
    async starterLevels() {
      await wait();
      return { held: [...starter].sort((a, b) => a - b), all: 10, from: starterFrom };
    },
    async addStarterLevels({ levels, from }, onProgress) {
      await wait();
      const fresh = levels.filter((l) => !starter.has(l));
      for (let i = 1; i <= fresh.length; i++) onProgress?.(i * 500, fresh.length * 500);
      for (const l of fresh) starter.add(l);
      if (from !== undefined) starterFrom = from;
      return { added: fresh.length * 500, skipped: 0 };
    },
    async setStarterFrom(level) {
      await wait();
      starterFrom = level;
    },
  };
}
