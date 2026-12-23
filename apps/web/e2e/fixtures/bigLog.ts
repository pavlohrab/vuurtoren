/** A database of someone who used Vuurtoren for more than a year, for the speed tests. */
import { VUURTOREN_NOTETYPE, type StarterWord, addStarterWords, starterKey } from "@app/anki";
import {
  type CardSchedule,
  type DayPlan,
  type ExerciseKind,
  type ItemRef,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  SKILL_OF,
  answerCard,
  cardNotBefore,
  defaultProfile,
  nextStudyDayStart,
  practiceParamsKey,
  ref,
  studyDayStart,
} from "@app/core";
import { type AppEvent, SCHEMA_VERSION, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface BigLogOptions {
  /** Answers to exercises. */
  answers: number;
  /** Study days, the last one yesterday. */
  days: number;
  /** Starter words, each with its card and reviews (and those of its second meaning). */
  cards: number;
  /** 18: as 0.4.9 left it, so the app migrates it and makes its tables at the next start. */
  projectionVersion: 18 | 19;
  seed: number;
}

const HERE = dirname(fileURLToPath(import.meta.url));
// Not under test-results/, which Playwright empties before each run.
const CACHE = join(HERE, "../../node_modules/.cache/big-log");
/** Raise it when `write` makes another database from the same options. */
const FIXTURE = 4;
const STARTER = join(HERE, "../../../../content/starter/nl-5000.json");

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Words with an answer, and the answers of grammar lessons among all of them. */
const KEYS = 2_500;
const TOPIC_ANSWERS = 300;
const RIGHT = 0.75;
const PLAN_DAYS = 60;
const TEXTS = 40;
const REVIEWS_A_DAY = 40;
const TOPICS = ["negation", "inversion", "separable-verbs", "perfect-tense", "modal-verbs"];
const KINDS: readonly ExerciseKind[] = [
  "meaning-choice",
  "word-choice",
  "cloze-choice",
  "gender",
  "adjective-e",
  "separable",
  "scramble",
  "perfect",
  "cloze-typed",
  "dictation",
  "verb-form",
];
/** The schema of 0.4.9, and what takes a database of today back to it. */
const SCHEMA_049 = 23;
const BACK_TO_049 = [
  ...[
    "today_plans",
    "known_marks",
    "last_active",
    "talk_langs",
    "start_days",
    "word_rung",
    "topic_score",
    "study_day",
    "native_note_moves",
    "native_card_moves",
  ].map((t) => `DROP TABLE ${t}`),
  ...["practice_items_due", "practice_answers_key", "practice_answers_topic", "events_type"].map(
    (i) => `DROP INDEX ${i}`,
  ),
  "ALTER TABLE practice_answers DROP COLUMN plan_refs",
  "ALTER TABLE native_reviews DROP COLUMN not_before",
  ...["held", "joined", "again_at", "in_anki"].map(
    (c) => `ALTER TABLE native_cards DROP COLUMN ${c}`,
  ),
  "ALTER TABLE practice_items DROP COLUMN due",
  "ALTER TABLE practice_items DROP COLUMN last_review",
  "ALTER TABLE practice_items DROP COLUMN stability",
  "UPDATE meta SET value = '18' WHERE key = 'projection_version'",
  `PRAGMA user_version = ${SCHEMA_049}`,
];

/** Numbers from 0 to 1, the same for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The start of each study day, the oldest first and yesterday last. */
function studyDays(n: number): number[] {
  const days: number[] = [];
  for (let day = studyDayStart(Date.now()); days.length < n;) {
    day = studyDayStart(day - 1);
    days.unshift(day);
  }
  return days;
}

/** The file of such a database. The same options give the same one, kept for the next run. */
export async function buildBigDatabase(o: BigLogOptions): Promise<Uint8Array> {
  const days = studyDays(o.days);
  const name = [
    `f${FIXTURE}`,
    SCHEMA_VERSION,
    o.projectionVersion,
    o.answers,
    o.days,
    o.cards,
    o.seed,
    days[0],
  ];
  const cached = join(CACHE, `${name.join("-")}.db`);
  if (existsSync(cached)) return new Uint8Array(readFileSync(cached));
  const dir = mkdtempSync(join(tmpdir(), "big-log-"));
  try {
    const path = join(dir, "big.db");
    await write(path, days, o);
    const bytes = readFileSync(path);
    mkdirSync(CACHE, { recursive: true });
    // Another day's file of the same options is of no use any more.
    const same = `${name.slice(0, -1).join("-")}-`;
    for (const f of readdirSync(CACHE)) if (f.startsWith(same)) rmSync(join(CACHE, f));
    writeFileSync(cached, bytes);
    return new Uint8Array(bytes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function write(path: string, days: readonly number[], o: BigLogOptions): Promise<void> {
  const random = randomFrom(o.seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const driver = await createNodeDriver(path);
  // A file made for a test: nothing to keep when the computer stops.
  await driver.exec("PRAGMA synchronous = OFF");
  await driver.exec("PRAGMA journal_mode = MEMORY");
  let now = days[0]! + HOUR;
  const repo = await createRepository(driver, { deviceId: "big", now: () => now });
  const append = async (at: number, event: AppEvent) => {
    now = Math.max(now, at);
    return repo.append(event);
  };

  await append(now, {
    type: "LanguageProfileSet",
    profile: { ...defaultProfile("nl", [], "native"), starterFrom: 3 },
  });
  await append(now, {
    type: "SettingChanged",
    key: "settings",
    value: { minutesPerDay: 20, lessonSize: 10 },
  });
  const starter = (JSON.parse(readFileSync(STARTER, "utf8")) as { words: StarterWord[] }).words;
  // With the cards of second meanings, which the app would add itself: then no word of a level up
  // to A2 is new, and the day looks for early words.
  const words = starter.slice(0, o.cards);
  await addStarterWords((e) => append(now, e), {
    lang: "nl",
    words,
    levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    held: new Map(),
  });
  // Words saved while reading, no card answered yet.
  await append(now, savedWords(20, days.at(-1)!));

  const text = "Wij lezen elke dag een stukje van dit verhaal en dan gaan we naar huis. ".repeat(
    30,
  );
  for (let i = 0; i < TEXTS; i++) {
    const id = `text-${i}`;
    await append(now, {
      type: "TextImported",
      textId: id,
      title: `Tekst ${i}`,
      lang: "nl",
      source: { kind: "paste" },
      content: `${i} ${text}`,
    } as AppEvent);
    const [stored] = await repo.getTexts([id]);
    if (!stored) throw new Error("The text was not stored");
    const contentHash = String(
      (await driver.exec("SELECT content_hash FROM texts WHERE id = ?", [id]))[0]!["content_hash"],
    );
    await repo.saveTextAnalysis({ textId: id, contentHash, tokens: [], analyzerVersion: "big" });
    await repo.saveTextGrammar({
      textId: id,
      contentHash,
      version: 1,
      hits: Array.from({ length: 60 }, (_, n) => ({
        topic: pick(TOPICS),
        tokens: [n],
        sent: n,
        start: n * 30,
        end: n * 30 + 29,
        note: "",
      })),
    });
  }
  await append(now, {
    type: "CourseImported",
    course: {
      id: "course",
      title: "Cursus",
      lang: "nl",
      source: { kind: "pdf" },
      pageCount: 10,
      created: now,
    },
  } as AppEvent);
  await append(now, {
    type: "ConversationStarted",
    conversationId: "talk",
    lang: "nl",
    topic: "wonen",
    targetWords: [],
  });

  const keys = [
    ...words.map(starterKey),
    ...Array.from({ length: Math.max(0, KEYS - words.length) }, (_, i) => `woord${i}`),
    // Half of the answered words have no card, so they have a practice schedule of their own.
  ].map((key, i) => (i % 2 ? key : `los${i}`));
  const answered = keys.slice(0, KEYS);
  const cards = (
    await driver.exec("SELECT id FROM native_cards WHERE position > 0 ORDER BY position")
  ).map((r) => ({ id: Number(r["id"]), schedule: undefined as CardSchedule | undefined }));
  const perDay = o.answers / days.length;
  const topicEvery = Math.floor(o.answers / TOPIC_ANSWERS);
  let done = 0;
  let begun = 0;

  for (const [d, day] of days.entries()) {
    const dayEnd = nextStudyDayStart(day);
    let at = day + 5 * HOUR;
    const planned = days.length - d <= PLAN_DAYS;
    const items = Array.from({ length: 10 }, (_, i) => ref.newWord(answered[(d * 10 + i) % KEYS]!));
    const grammar = Array.from({ length: 8 }, (_, i) => ref.grammar(TOPICS[d % 5]!, i));
    if (planned) {
      // In the last 14 days some days hold a second and a third plan of another device.
      const plans = days.length - d <= 14 ? 1 + (d % 3) : 1;
      for (let p = 0; p < plans; p++)
        await append(at + p, {
          type: "TodayPlanned",
          lang: "nl",
          day,
          dayEnd,
          plan: planOf(day, dayEnd, [...items.slice(p), ref.newWord(`plan${p}`)], grammar),
        });
    }

    for (const until = Math.round((d + 1) * perDay); done < until; done++) {
      at += 12_000 + Math.floor(random() * 20_000);
      const correct = random() < RIGHT;
      const topic = done % topicEvery === 0 ? TOPICS[done % 5]! : null;
      const key = topic ? "k" : answered[Math.floor(random() * KEYS)]!;
      const kind = topic ? "scramble" : pick(KINDS);
      const skill = SKILL_OF[kind];
      await append(at, {
        type: "ExerciseAnswered",
        lang: "nl",
        key,
        skill,
        kind,
        grade: correct ? "good" : "again",
        correct,
        ms: 3_000 + Math.floor(random() * 20_000),
        at,
        ...(topic
          ? { topic, fromTopic: true as const, ...(planned ? { planRefs: [grammar[0]!] } : {}) }
          : {
              state: {
                key,
                skill,
                due: at + (1 + Math.floor(random() * 40)) * 24 * HOUR,
                stability: 8,
                difficulty: 5,
                state: 2,
                reps: 3,
                lapses: 0,
                scheduledDays: 8,
                elapsedDays: 8,
                learningSteps: 0,
                lastReview: at,
              },
            }),
      });
    }

    const toBegin = Math.ceil(((d + 1) / days.length) * cards.length);
    const due = cards
      .slice(0, begun)
      .filter((c) => c.schedule && c.schedule.due < dayEnd)
      .slice(0, REVIEWS_A_DAY);
    for (const card of [...due, ...cards.slice(begun, toBegin)]) {
      at += 8_000;
      const rating = card.schedule && random() > 0.85 ? 1 : 3;
      const schedule = cardNotBefore(
        answerCard(card.schedule, rating, at, {
          options: DEFAULT_DECK_OPTIONS,
          params: DEFAULT_FSRS_PARAMS,
          fuzz: false,
        }),
        dayEnd,
      );
      await append(at, {
        type: "CardReviewed",
        lang: "nl",
        cardId: card.id,
        rating,
        at,
        durationMs: 4_000,
        schedule,
        ...(card.schedule ? { previous: card.schedule } : {}),
        notBefore: dayEnd,
      });
      card.schedule = schedule;
    }
    begun = toBegin;

    // Every other kind of activity.
    const textId = `text-${d % TEXTS}`;
    for (let i = 0; i < 4; i++) {
      at += MIN;
      const start = i * 500;
      await append(at, { type: "TextRangeSeen", textId, start, end: start + 500, at });
      await append(at, {
        type: "ReadingProgress",
        textId,
        segment: i,
        clozeAccuracy: null,
        lookupsPer100: 2,
        rangesRecorded: true,
      });
      await append(at, {
        type: "WordLookedUp",
        lang: "nl",
        key: `tik${(d * 4 + i) % 600}`,
        textId,
      } as AppEvent);
    }
    at += MIN;
    if (d % 7 === 0)
      await append(at, {
        type: "MessageAdded",
        conversationId: "talk",
        messageId: `m${d}`,
        role: "user",
        text: "Ik woon in Utrecht.",
      });
    if (d % 10 === 0)
      await append(at, {
        type: "BookExerciseAnswered",
        courseId: "course",
        unitN: 1,
        number: 1,
        item: d,
        answer: "huis",
        correct: true,
        at,
        lang: "nl",
      });
    if (d % 30 === 0)
      await append(at, {
        type: "ExamAttempt",
        lang: "nl",
        exam: "nl-a2",
        part: "lezen",
        mode: "practice",
        setId: "set:1",
        correct: 18,
        total: 25,
        passMark: 17,
        durationMs: 30 * MIN,
        at,
      });
  }

  // Tuned the day before, so the app has no tuning to do at its start.
  const reviews = (await repo.nativeStats("nl")).reviews;
  const log = await repo.practiceLog("nl", o.answers);
  const tuned = [{ lang: "nl", history: reviews }];
  for (const skill of new Set(log.map((a) => a.skill)))
    tuned.push({
      lang: practiceParamsKey("nl", skill),
      history: log.filter((a) => a.skill === skill && !a.fromTopic).length,
    });
  for (const t of tuned)
    await append(now, {
      type: "FsrsParamsSet",
      lang: t.lang,
      params: [...DEFAULT_FSRS_PARAMS],
      reviews: t.history,
      historySize: t.history,
      logLoss: 0.3,
      rmse: 0.05,
      previousLogLoss: 0.3,
      previousRmse: 0.05,
    });

  if (o.projectionVersion === 18) {
    for (const sql of BACK_TO_049) await driver.exec(sql);
  }
  await repo.close();
}

const planOf = (day: number, dayEnd: number, items: ItemRef[], grammar: ItemRef[]): DayPlan => ({
  day,
  dayEnd,
  stop: "A2",
  minutes: 20,
  pace: 30,
  lessonSize: 10,
  steps: [
    { kind: "words", items },
    { kind: "grammar", items: grammar, topic: "negation" },
  ],
  spread: 0,
  grammarSaved: 0,
});

/** `n` words with a new card, saved at `at`. */
const savedWords = (n: number, at: number): AppEvent => ({
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notetypes: [VUURTOREN_NOTETYPE],
  notes: Array.from({ length: n }, (_, i) => ({
    id: 5_000_000 + i,
    notetypeId: VUURTOREN_NOTETYPE.id,
    fields: [`bewaard${i}`, `saved ${i}`, "", "", ""],
    tags: [],
    key: `bewaard${i}`,
    gloss: `saved ${i}`,
  })),
  cards: Array.from({ length: n }, (_, i) => ({
    id: 6_000_000 + i,
    noteId: 5_000_000 + i,
    ord: 0,
    deck: "Vuurtoren::Reading",
    position: -(at + i),
  })),
});
