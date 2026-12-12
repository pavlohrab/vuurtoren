/** Native mode for the demo and screen tests: a few cards held in memory. */
import {
  type CardRating,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type LanguageProfile,
  answerCard,
  formatInterval,
  previewCard,
} from "@app/core";
import type { NativeServices, ReviewCard, TuningInfo } from "./nativeTypes.js";

interface MockCard {
  card: Omit<ReviewCard, "intervals" | "isNew">;
  /** The word of the card's note, like a note's key in the app (vocab cards: their word). */
  key?: string;
  schedule?: CardSchedule;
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

export function createMockNative(
  wait: () => Promise<void>,
  profile: {
    current: () => LanguageProfile;
    save: (p: LanguageProfile) => Promise<void>;
  },
  now: () => number = Date.now,
): NativeServices & { todayWords(): { key: string; due: number }[] } {
  const cards = demoCards(now());
  const starter = new Set<number>();
  let starterFrom = 1;
  // Near matches merged or kept apart in Settings → Your words (mergeWords).
  const merged = new Set<number>();
  const keptApart = new Set<string>();
  // Make my Anki words Vuurtoren words: after an import from Anki, once.
  let ankiWords = false;
  const undo = new Map<
    string,
    { cardId: number; schedule: CardSchedule | undefined; at: number }
  >();
  let seq = 0;
  let tuning: TuningInfo = { tuned: false, at: null, reviewsUsed: 0, history: 6 };
  const isDue = (c: MockCard) => !c.schedule || c.schedule.due <= now();
  const view = (c: MockCard): ReviewCard => {
    const p = previewCard(c.schedule, now(), ctx);
    const intervals = {} as Record<CardRating, string>;
    for (const r of [1, 2, 3, 4] as const) intervals[r] = formatInterval(p[r].due - now());
    return { ...c.card, isNew: !c.schedule, intervals };
  };
  const native = () => profile.current().mode === "native";
  return {
    /** The words of today's cards (Words → Due), each with when its card came due. */
    todayWords() {
      if (!native()) return [];
      const start = new Date(now()).setHours(0, 0, 0, 0);
      return cards
        .filter((c) => isDue(c) && c.key)
        .map((c) => ({ key: c.key!, due: c.schedule?.due ?? start }))
        .sort((a, b) => a.due - b.due || a.key.localeCompare(b.key));
    },
    async reviewOverview() {
      await wait();
      if (!native()) return { native: false, due: 0, fresh: 0 };
      const due = cards.filter((c) => c.schedule && isDue(c)).length;
      return { native: true, due, fresh: cards.filter((c) => !c.schedule).length };
    },
    async reviewQueue(extra) {
      await wait();
      const today = cards.filter(isDue);
      const more = extra
        ? cards
            .filter((c) =>
              extra.kind === "new" ? !c.schedule && !today.includes(c) : c.schedule && !isDue(c),
            )
            .slice(0, extra.count)
        : [];
      const queue = [...today, ...more];
      return {
        cards: queue.map(view),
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
      undo.set(reviewId, { cardId, schedule: c.schedule, at: now() });
      c.schedule = answerCard(c.schedule, rating, now(), ctx);
      return { reviewId };
    },
    async undoReview(cardId, reviewId) {
      await wait();
      const u = undo.get(reviewId);
      const c = cards.find((x) => x.card.cardId === cardId);
      if (u && c) {
        if (u.schedule) c.schedule = u.schedule;
        else delete c.schedule;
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
    async ankiConversion() {
      await wait();
      if (!ankiWords) return { words: 0, levels: 0, rarer: 0, stay: 0 };
      return {
        words: 1240,
        levels: 1130,
        rarer: 110,
        stay: 180,
        example: {
          before: {
            word: "fiets",
            gloss: "bike",
            picture: true,
            deck: "Dutch::Week 3",
            reviews: 23,
          },
          after: {
            headword: "de fiets",
            gloss: "bike, bicycle",
            sentence: "Ik ga met de fiets naar mijn werk.",
            picture: true,
            deck: "Vuurtoren · Woorden 1–500",
          },
        },
      };
    },
    async convertAnkiWords(onProgress) {
      for (const done of [300, 600, 900, 1240]) {
        await wait();
        onProgress?.(done, 1240);
      }
      ankiWords = false;
      return 1240;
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
      ankiWords = true;
      return { notes, cards: notes, reviews: 0, vocabNotes: notes, media: 0, skippedMedia: 0 };
    },
    async moveFromAnki(onProgress) {
      onProgress?.("Reading your decks in Anki");
      await wait();
      await profile.save({ ...profile.current(), mode: "native" });
      ankiWords = true;
      return {
        notes: 2412,
        cards: 4824,
        reviews: 31877,
        vocabNotes: 2390,
        media: 12,
        skippedMedia: 0,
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
