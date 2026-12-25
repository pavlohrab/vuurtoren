/**
 * Grammar for the mock services: hand-labelled hits on the sample texts (what the server's
 * detectors find there), a few Tatoeba-style examples per topic and topic sessions built by the
 * real engine (`buildTopicSession`).
 */
import {
  type AnalyzedToken,
  type Exercise,
  type GrammarHit,
  type TopicScore,
  type TopicSentence,
  type WordData,
  MIN_TOPIC_ITEMS,
  buildTopicSession,
  countHits,
  createRng,
  topicScore,
} from "@app/core";
import type { StoredText } from "@app/db";
import type {
  GrammarOverview,
  LibraryGrammarExample,
  TatoebaGrammarExample,
  TopicExamples,
  TopicPracticeOptions,
} from "./types.js";

/** [topic, words of the construction in order (first one unique in the text), note] */
type HitSpec = [string, string[], string];

const SAMPLE_HITS: Record<string, HitSpec[]> = {
  "t-utrecht": [
    ["separable-verbs", ["bel", "op"], "«bel … op» is «opbellen»: the particle goes to the end."],
    ["adjective-inflection", ["mooie", "stad"], "«mooie» before «stad»: -e with a de-word."],
    ["plural-nouns", ["grachten"], "«grachten» is the plural of «gracht» (-en)."],
    [
      "inversion",
      ["staat", "zij"],
      "«Vandaag» comes first, so the verb «staat» goes before the subject «zij».",
    ],
    [
      "separable-verbs",
      ["staat", "op"],
      "«staat … op» is «opstaan»: the particle goes to the end.",
    ],
    [
      "subordinate-clauses",
      ["omdat", "vertrekt"],
      "«omdat» starts a subordinate clause: the verb «vertrekt» goes to the end.",
    ],
    [
      "separable-verbs",
      ["neemt", "mee"],
      "«neemt … mee» is «meenemen»: the particle goes to the end.",
    ],
    ["conjunctions", ["want"], "«want» joins two main clauses; the word order stays the same."],
  ],
  "t-markt": [
    ["adjective-inflection", ["verse", "kaas"], "«verse» before «kaas»: -e with a de-word."],
    ["plural-nouns", ["kinderen"], "«kinderen» is the plural of «kind» (irregular)."],
    [
      "adjective-inflection",
      ["grote", "hond"],
      "«grote» before «hond»: -e after «een» with a de-word.",
    ],
    [
      "subordinate-clauses",
      ["als", "langskomt"],
      "«als» starts a subordinate clause: the verb «langskomt» goes to the end.",
    ],
  ],
  "t-weer": [
    ["plural-nouns", ["dagen"], "«dagen» is the plural of «dag» (-en)."],
    ["conjunctions", ["en"], "«en» joins two main clauses; the word order stays the same."],
    [
      "inversion",
      ["wordt", "het"],
      "«Morgen» comes first, so the verb «wordt» goes before the subject «het».",
    ],
    ["comparison", ["beter"], "«beter» is the comparative of «goed»."],
  ],
  "t-regen": [
    [
      "inversion",
      ["bel", "ik"],
      "«Morgen» comes first, so the verb «bel» goes before the subject «ik».",
    ],
    [
      "separable-verbs",
      ["bel", "op"],
      "«bel»…«op» is one verb: «opbellen», with the particle split off.",
    ],
    [
      "subordinate-clauses",
      ["omdat", "regende"],
      "After «Omdat» the finite verb «regende» moves to the end of the clause.",
    ],
    [
      "inversion",
      ["bleven", "we"],
      "«Omdat» comes first, so the verb «bleven» goes before the subject «we».",
    ],
    [
      "perfect-tense",
      ["hebben", "gekeken"],
      "Perfect tense: «hebben» + participle «gekeken» (kijken).",
    ],
    [
      "relative-pronouns",
      ["die", "kozen"],
      "«die» introduces a relative clause; the verb «kozen» stands at its end.",
    ],
  ],
};

/** [topic, sentence, construction words, translation, note] */
type ExampleSpec = [string, string, string[], string, string];

const TATOEBA: ExampleSpec[] = [
  [
    "inversion",
    "Morgen ga ik naar school.",
    ["ga", "ik"],
    "Tomorrow I am going to school.",
    "«Morgen» comes first, so the verb «ga» goes before the subject «ik».",
  ],
  [
    "inversion",
    "Gisteren kocht hij een nieuwe fiets.",
    ["kocht", "hij"],
    "Yesterday he bought a new bike.",
    "«Gisteren» comes first, so the verb «kocht» goes before the subject «hij».",
  ],
  [
    "subordinate-clauses",
    "Ik blijf thuis omdat het regent.",
    ["omdat", "regent"],
    "I am staying home because it is raining.",
    "«omdat» starts a subordinate clause: the verb «regent» goes to the end.",
  ],
  [
    "subordinate-clauses",
    "Ik weet niet of hij komt.",
    ["of", "komt"],
    "I do not know whether he is coming.",
    "«of» starts a subordinate clause: the verb «komt» goes to the end.",
  ],
  [
    "separable-verbs",
    "Hij belt zijn moeder elke dag op.",
    ["belt", "op"],
    "He calls his mother every day.",
    "«belt … op» is «opbellen»: the particle goes to the end.",
  ],
  [
    "negation",
    "Ik heb geen tijd vandaag.",
    ["geen"],
    "I have no time today.",
    "«geen» negates a noun without an article or with «een».",
  ],
  [
    "negation",
    "Hij komt vanavond niet.",
    ["niet"],
    "He is not coming tonight.",
    "«niet» negates the verb or the word after it.",
  ],
  [
    "diminutives",
    "Het meisje heeft een hondje.",
    ["hondje"],
    "The girl has a little dog.",
    "«hondje» is a diminutive (-je), so it is a het-word.",
  ],
  [
    "diminutives",
    "Wil je een kopje thee?",
    ["kopje"],
    "Would you like a cup of tea?",
    "«kopje» is a diminutive (-je), so it is a het-word.",
  ],
  [
    "perfect-tense",
    "Zij heeft het boek gelezen.",
    ["heeft", "gelezen"],
    "She has read the book.",
    "Perfect tense: «heeft» + the participle «gelezen» at the end.",
  ],
  [
    "plural-nouns",
    "De kinderen spelen buiten.",
    ["kinderen"],
    "The children are playing outside.",
    "«kinderen» is the plural of «kind» (irregular).",
  ],
  [
    "er",
    "Er staat een kat op het dak.",
    ["Er"],
    "There is a cat on the roof.",
    "«Er» introduces something new: «er is… / er staat…».",
  ],
  // The topic-cloze topics: each blanked word is from the topic's family (TOPIC_CLOZE_FAMILIES).
  [
    "prepositions",
    "De kat slaapt onder de tafel.",
    ["onder"],
    "The cat is sleeping under the table.",
    "«onder» means under.",
  ],
  [
    "prepositions",
    "Het station ligt naast het museum.",
    ["naast"],
    "The station is next to the museum.",
    "«naast» means next to.",
  ],
  [
    "prepositions",
    "Ik zit tussen mijn broer en mijn zus.",
    ["tussen"],
    "I am sitting between my brother and my sister.",
    "«tussen» means between.",
  ],
  [
    "prepositions",
    "Hij drinkt zijn koffie zonder suiker.",
    ["zonder"],
    "He drinks his coffee without sugar.",
    "«zonder» means without.",
  ],
  [
    "prepositions",
    "Na het eten gaan we wandelen.",
    ["Na"],
    "After dinner we are going for a walk.",
    "«na» means after.",
  ],
  [
    "prepositions",
    "De fiets staat achter het huis.",
    ["achter"],
    "The bike is behind the house.",
    "«achter» means behind.",
  ],
  [
    "numbers",
    "Ik heb twee broers en een zus.",
    ["twee"],
    "I have two brothers and a sister.",
    "«twee» is two.",
  ],
  [
    "numbers",
    "De winkel gaat om negen uur open.",
    ["negen"],
    "The shop opens at nine o'clock.",
    "«negen» is nine.",
  ],
  [
    "numbers",
    "Mijn dochter is twaalf jaar oud.",
    ["twaalf"],
    "My daughter is twelve years old.",
    "«twaalf» is twelve.",
  ],
  [
    "numbers",
    "Er wonen honderd mensen in dit dorp.",
    ["honderd"],
    "A hundred people live in this village.",
    "«honderd» is a hundred, without «een».",
  ],
  [
    "numbers",
    "We wonen op de derde verdieping.",
    ["derde"],
    "We live on the third floor.",
    "«derde» is the ordinal of «drie».",
  ],
  [
    "numbers",
    "Een week heeft zeven dagen.",
    ["zeven"],
    "A week has seven days.",
    "«zeven» is seven.",
  ],
  [
    "dates-and-time",
    "Op maandag ga ik naar de sportschool.",
    ["maandag"],
    "On Monday I go to the gym.",
    "Days are written in small letters: «maandag».",
  ],
  [
    "dates-and-time",
    "Mijn verjaardag is in mei.",
    ["mei"],
    "My birthday is in May.",
    "Months are written in small letters: «mei».",
  ],
  [
    "dates-and-time",
    "Ik lees 's avonds graag een boek.",
    ["avonds"],
    "I like to read a book in the evening.",
    "«'s avonds» means in the evening.",
  ],
  [
    "dates-and-time",
    "De les begint om half negen.",
    ["negen"],
    "The lesson starts at half past eight.",
    "«half negen» is half an hour before nine: 8:30.",
  ],
  [
    "dates-and-time",
    "In december is het vaak koud.",
    ["december"],
    "In December it is often cold.",
    "Months are written in small letters: «december».",
  ],
  [
    "dates-and-time",
    "Zaterdag gaan we naar het strand.",
    ["Zaterdag"],
    "On Saturday we are going to the beach.",
    "«zaterdag» is Saturday.",
  ],
  [
    "indefinite-pronouns",
    "Er staat iemand voor de deur.",
    ["iemand"],
    "Someone is at the door.",
    "«iemand» means someone.",
  ],
  [
    "indefinite-pronouns",
    "Niemand weet het antwoord.",
    ["Niemand"],
    "Nobody knows the answer.",
    "«niemand» means nobody.",
  ],
  [
    "indefinite-pronouns",
    "Iedereen is welkom op het feest.",
    ["Iedereen"],
    "Everyone is welcome at the party.",
    "«iedereen» means everyone.",
  ],
  [
    "indefinite-pronouns",
    "Ik heb niets gegeten.",
    ["niets"],
    "I haven't eaten anything.",
    "«niets» means nothing.",
  ],
  [
    "indefinite-pronouns",
    "Wil je iets drinken?",
    ["iets"],
    "Would you like something to drink?",
    "«iets» means something.",
  ],
  [
    "indefinite-pronouns",
    "Sommige mensen werken in het weekend.",
    ["Sommige"],
    "Some people work at the weekend.",
    "«sommige» means some.",
  ],
  [
    "indefinite-pronouns",
    "Alles is klaar.",
    ["Alles"],
    "Everything is ready.",
    "«alles» means everything.",
  ],
  ["adverbs", "Het is vandaag erg warm.", ["erg"], "It is very warm today.", "«erg» means very."],
  [
    "adverbs",
    "Ik ben nog nooit in Japan geweest.",
    ["nooit"],
    "I have never been to Japan.",
    "«nooit» means never.",
  ],
  [
    "adverbs",
    "Mijn sleutels liggen boven.",
    ["boven"],
    "My keys are upstairs.",
    "«boven» means upstairs.",
  ],
  [
    "adverbs",
    "Wij blijven vanavond thuis.",
    ["thuis"],
    "We are staying home tonight.",
    "«thuis» means at home.",
  ],
  [
    "adverbs",
    "Ik drink liever thee dan koffie.",
    ["liever"],
    "I prefer tea to coffee.",
    "«liever» means rather.",
  ],
  [
    "adverbs",
    "Ze komt straks terug.",
    ["straks"],
    "She is coming back soon.",
    "«straks» means soon, later today.",
  ],
];

/** Token indices of `words` in order inside one sentence, the first word's first occurrence. */
function findTokens(tokens: AnalyzedToken[], words: string[]): AnalyzedToken[] | null {
  const low = (t: AnalyzedToken) => t.text.toLowerCase();
  const first = tokens.find((t) => low(t) === words[0]);
  if (!first) return null;
  const out = [first];
  for (const w of words.slice(1)) {
    const next = tokens.find(
      (t) => t.i > (out[out.length - 1]?.i ?? 0) && t.sent === first.sent && low(t) === w,
    );
    if (!next) return null;
    out.push(next);
  }
  return out;
}

/** Character span of a sentence, from its tokens. */
function sentenceSpan(tokens: AnalyzedToken[], sent: number): [number, number] {
  const ts = tokens.filter((t) => t.sent === sent);
  return [ts[0]?.start ?? 0, ts[ts.length - 1]?.end ?? 0];
}

/** Hits of a mock text from SAMPLE_HITS (imported texts have none). */
function mockHits(text: StoredText): GrammarHit[] {
  const tokens = text.tokens ?? [];
  const hits: GrammarHit[] = [];
  for (const [topic, words, note] of SAMPLE_HITS[text.id] ?? []) {
    const found = findTokens(tokens, words);
    if (!found) continue;
    const sent = found[0]!.sent;
    const [start, end] = sentenceSpan(tokens, sent);
    hits.push({ topic, tokens: found.map((t) => t.i), sent, start, end, note });
  }
  return hits.sort((a, b) => a.start - b.start || (a.tokens[0] ?? 0) - (b.tokens[0] ?? 0));
}

function marksIn(sentence: string, words: string[]): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  for (const w of words) {
    const at = sentence.indexOf(w, from);
    if (at < 0) continue;
    out.push([at, at + w.length]);
    from = at + w.length;
  }
  return out;
}

export function createMockGrammar(
  wait: () => Promise<void>,
  texts: () => StoredText[],
  articles: (lemma: string) => string | undefined,
) {
  const hitsOf = (t: StoredText) => mockHits(t);
  const practised = new Set<string>();
  // Demo scores: one topic mastered, one mastered and due for a refresh, one in progress.
  const scored = (right: number, of: number, daysAgo: number) => {
    const now = Date.now();
    const at = now - daysAgo * 86_400_000;
    const answers = Array.from({ length: of }, (_, i) => ({
      correct: i >= of - right,
      at: at + i,
    }));
    return topicScore(answers, now);
  };

  function library(detects: Set<string>): (LibraryGrammarExample & { hit: GrammarHit })[] {
    const out: (LibraryGrammarExample & { hit: GrammarHit })[] = [];
    for (const t of texts()) {
      for (const hit of hitsOf(t).filter((h) => detects.has(h.topic))) {
        const tokens = t.tokens ?? [];
        out.push({
          textId: t.id,
          title: t.title,
          topic: hit.topic,
          sentence: t.content.slice(hit.start, hit.end),
          marks: hit.tokens.map((i) => {
            const tok = tokens[i]!;
            return [tok.start - hit.start, tok.end - hit.start] as [number, number];
          }),
          note: hit.note,
          hit,
        });
      }
    }
    return out;
  }

  function tatoeba(detects: Set<string>): TatoebaGrammarExample[] {
    return TATOEBA.filter(([topic]) => detects.has(topic)).map(
      ([topic, text, words, translation, note]) => ({
        topic,
        text,
        translation,
        marks: marksIn(text, words),
        note,
      }),
    );
  }

  return {
    /** A topic's score from `of` demo answers, the last `right` of them right. */
    scored,

    async textGrammar(textId: string): Promise<GrammarHit[]> {
      await wait();
      const t = texts().find((x) => x.id === textId);
      return t ? hitsOf(t) : [];
    },

    async practisedTopics(): Promise<string[]> {
      await wait();
      return [...practised];
    },

    async grammarScores(): Promise<Record<string, TopicScore>> {
      await wait();
      return {
        "de-het": scored(11, 12, 2),
        "separable-verbs": scored(10, 10, 45),
        inversion: scored(5, 8, 1),
      };
    },

    async markTopicPractised(topicId: string): Promise<void> {
      await wait();
      practised.add(topicId);
    },

    async grammarOverview(): Promise<GrammarOverview> {
      await wait();
      const counts: Record<string, number> = {};
      const textCounts: Record<string, number> = {};
      const all = texts().filter((t) => t.tokens);
      for (const t of all) {
        for (const [topic, n] of Object.entries(countHits(hitsOf(t)))) {
          counts[topic] = (counts[topic] ?? 0) + n;
          textCounts[topic] = (textCounts[topic] ?? 0) + 1;
        }
      }
      return { counts, textCounts, texts: all.length, missing: 0 };
    },

    async grammarExamples(
      detects: string[],
      opts: { limit?: number } = {},
    ): Promise<TopicExamples> {
      await wait();
      const set = new Set(detects);
      const limit = opts.limit ?? 8;
      return {
        library: library(set)
          .slice(0, limit)
          .map(({ textId, title, topic, sentence, marks, note }) => ({
            textId,
            title,
            topic,
            sentence,
            marks,
            note,
          })),
        tatoeba: tatoeba(set).slice(0, limit),
        tatoebaUnavailable: false,
      };
    },

    startTopicPractice,

    async topicPracticeReady(opts: Pick<TopicPracticeOptions, "detects" | "kinds" | "topicId">) {
      const session = await startTopicPractice({ ...opts, size: 10 });
      return session.length >= MIN_TOPIC_ITEMS;
    },
  };

  async function startTopicPractice(opts: TopicPracticeOptions): Promise<Exercise[]> {
    await wait();
    const set = new Set(opts.detects);
    const sentences: TopicSentence[] = [
      ...library(set).map((e) => ({
        text: e.sentence,
        marks: e.marks,
        note: e.note,
        source: "text" as const,
        key: e.sentence.slice(...(e.marks[0] ?? [0, 0])).toLowerCase(),
      })),
      ...tatoeba(set).map((e) => ({
        text: e.text,
        translation: e.translation,
        marks: e.marks,
        note: e.note,
        source: "tatoeba" as const,
        key: e.text.slice(...(e.marks[0] ?? [0, 0])).toLowerCase(),
      })),
    ];
    // Nouns of the hits for gender exercises (articles from the demo lexicon or -je = het).
    const words: WordData[] = [];
    for (const s of sentences) {
      for (const [a, b] of s.marks) {
        const lemma = s.text.slice(a, b).toLowerCase();
        const article = /je$/.test(lemma) ? "het" : articles(lemma);
        if (!article || words.some((w) => w.key === lemma)) continue;
        words.push({
          key: lemma,
          lemma,
          pos: "NOUN",
          article: article as "de" | "het",
          glosses: [],
          zipf: 4,
          state: "learning",
          pKnown: 0.5,
          sentences: [{ text: s.text, target: [a, b], source: s.source }],
        });
      }
    }
    const session = buildTopicSession(
      { topicId: opts.topicId, kinds: opts.kinds, sentences, words, size: opts.size ?? 10 },
      createRng(42),
    );
    return session.length < MIN_TOPIC_ITEMS ? [] : session;
  }
}
