/** An Anki in memory and the native services over a database in memory, for the move from Anki. */
import { DatabaseSync } from "node:sqlite";
import {
  AnkiConnectClient,
  type CreateSqlite,
  type OpenSqlite,
  type StarterWord,
  VUURTOREN_NOTETYPE,
  addStarterWords,
  starterLevelOfRank,
} from "@app/anki";
import { type LanguageProfile, defaultProfile, splitMeaningKey } from "@app/core";
import {
  type AppEvent,
  type NativeWordNote,
  type SqlDriver,
  type VuurtorenRepository,
  createRepository,
} from "@app/db";
import { createNodeDriver } from "@app/db/node";
import type { NlpClient } from "@app/nlp-client";
import { createLiveNative } from "./liveNative.js";
import { loadStarterWords } from "./starterWords.js";
import { memoryStorage } from "./todayTestKit.js";

const DAY = 86_400_000;
export const NOW = Date.UTC(2026, 5, 1, 12);

/** Deck files read and written with Node's SQLite. */
export const nodeSqlite = () => ({
  open: (async (bytes) => {
    const db = new DatabaseSync(":memory:");
    db.deserialize(bytes);
    return {
      all: async (sql: string) => db.prepare(sql).all() as Record<string, unknown>[],
      close: async () => db.close(),
    };
  }) satisfies OpenSqlite,
  create: (async () => {
    const db = new DatabaseSync(":memory:");
    return {
      exec: async (sql: string, params: readonly (string | number | null)[] = []) => {
        db.prepare(sql).run(...params);
      },
      bytes: async () => new Uint8Array(db.serialize()),
      close: async () => db.close(),
    };
  }) satisfies CreateSqlite,
  dispose: () => undefined,
});

interface AnkiNote {
  id: number;
  model: "word" | "sentence" | "cloze";
  fields: string[];
  tags: string[];
  /** Answers on each card. */
  answers: number[];
  suspended?: boolean;
  /** The last answer, in days before NOW. */
  last?: number;
  /** Answers given after those, and the interval in days that Anki gave then. */
  since?: { at: number; ease: number }[];
  interval?: number;
}
interface FakeCollection {
  notes: AnkiNote[];
  newPerDay: number;
}

const MODELS = {
  word: { id: 1, type: 0, fields: ["Woord", "Betekenis", "Zin", "Extra"] },
  sentence: { id: 2, type: 0, fields: ["Tekst", "Vertaling"] },
  cloze: { id: 3, type: 1, fields: ["Tekst", "Meer"] },
};

/** Notes of a word: its answers, or a meaning and answers for each. The meaning is `word-en`. */
export function collection(
  words: Record<string, number | [gloss: string, answers: number][]>,
  o: { newPerDay?: number; sentences?: number; notes?: Partial<AnkiNote>[] } = {},
): FakeCollection {
  const notes: AnkiNote[] = [];
  const add = (n: Partial<AnkiNote>) =>
    notes.push({
      id: 1_500_000_000_000 + notes.length,
      model: "word",
      fields: [],
      tags: [],
      answers: [0],
      ...n,
    });
  for (const [word, given] of Object.entries(words))
    for (const [gloss, answers] of typeof given === "number"
      ? ([[`${word}-en`, given]] as const)
      : given)
      add({ fields: [word, gloss, "", ""], answers: [answers] });
  for (let i = 0; i < (o.sentences ?? 0); i++)
    add({ model: "sentence", fields: [`Dit is zin ${i}.`, `This is sentence ${i}.`] });
  for (const n of o.notes ?? []) add(n);
  return { notes, newPerDay: o.newPerDay ?? 20 };
}

/** `n` words no list has. */
export const manyWords = (n: number): Record<string, number> =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`woord${i}`, i % 3]));

const READS = new Set([
  "deckNames",
  "getDeckConfig",
  "findNotes",
  "notesInfo",
  "findModelsByName",
  "cardsInfo",
  "getReviewsOfCards",
  "retrieveMediaFile",
]);

/** AnkiConnect over `col`. `closed` makes the next calls of these actions fail. */
export function fakeAnki(col: FakeCollection) {
  const writes: string[] = [];
  const closed = new Set<string>();
  const cardsOf = (n: AnkiNote) => n.answers.map((_, ord) => n.id * 10 + ord);
  const allCards = () => col.notes.flatMap((n) => cardsOf(n).map((id, ord) => ({ id, ord, n })));
  const reviews = (n: AnkiNote, ord: number, id: number) =>
    Array.from({ length: n.answers[ord]! }, (_, i) => ({
      // Each card in its own second.
      id: NOW - ((n.last ?? 2) + 5 * (n.answers[ord]! - 1 - i)) * DAY - ((id % 50_000) + 1) * 1000,
      ease: 3,
      type: i ? 1 : 0,
      time: 3000,
    })).concat(
      (ord ? [] : (n.since ?? [])).map(({ at, ease }, i) => ({
        id: at,
        ease,
        type: n.answers[ord] || i ? 1 : 0,
        time: 3000,
      })),
    );
  const answersOf = (n: AnkiNote, ord: number) => reviews(n, ord, 0).length;
  const answer = (action: string, params: Record<string, readonly unknown[]>): unknown => {
    const asked = <X>(name: string, list: readonly X[], id: (x: X) => number) => {
      const ids = new Set(params[name]!.map(Number));
      return list.filter((x) => ids.has(id(x)));
    };
    switch (action) {
      case "deckNames":
        return ["Dutch"];
      case "getDeckConfig":
        return { new: { delays: [1, 10], perDay: col.newPerDay }, lapse: { delays: [10] } };
      case "findNotes":
        return col.notes.map((n) => n.id);
      case "notesInfo":
        return asked("notes", col.notes, (n) => n.id).map((n) => ({
          noteId: n.id,
          modelName: n.model,
          tags: n.tags,
          fields: Object.fromEntries(
            MODELS[n.model].fields.map((f, order) => [f, { value: n.fields[order] ?? "", order }]),
          ),
          cards: cardsOf(n),
        }));
      case "findModelsByName":
        return Object.entries(MODELS).map(([name, m]) => ({
          id: m.id,
          name,
          type: m.type,
          css: "",
          flds: m.fields.map((f, ord) => ({ name: f, ord })),
          tmpls: [
            { name: "Card 1", ord: 0, qfmt: `{{${m.fields[0]}}}`, afmt: `{{${m.fields[1]}}}` },
          ],
        }));
      case "cardsInfo":
        return asked("cards", allCards(), (c) => c.id).map(({ id, ord, n }) => ({
          cardId: id,
          note: n.id,
          deckName: "Dutch",
          modelName: n.model,
          interval: answersOf(n, ord) ? (n.interval ?? 10) : 0,
          type: answersOf(n, ord) ? 2 : 0,
          queue: n.suspended ? -1 : answersOf(n, ord) ? 2 : 0,
          reps: answersOf(n, ord),
          lapses: 0,
          ord,
          due: 3,
        }));
      case "getReviewsOfCards":
        return Object.fromEntries(
          asked("cards", allCards(), (c) => c.id).map((c) => [c.id, reviews(c.n, c.ord, c.id)]),
        );
      case "retrieveMediaFile":
        return btoa("file");
      case "multi":
        return params["actions"]!.map(() => ({ result: true, error: null }));
      default:
        return null;
    }
  };
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/api/v1")) return new Response("{}", { status: 404 });
    const { action, params } = JSON.parse(String(init?.body)) as {
      action: string;
      params: Record<string, readonly unknown[]>;
    };
    if (closed.has(action)) throw new TypeError("fetch failed");
    if (!READS.has(action)) writes.push(action);
    return new Response(JSON.stringify({ result: answer(action, params), error: null }));
  }) as typeof globalThis.fetch;
  /** The word's first note is answered in Anki, and its first card is then due after `interval`. */
  const answered = (
    word: string,
    at: readonly number[],
    o: { interval?: number; ease?: number } = {},
  ) => {
    const n = col.notes.find((x) => x.fields[0] === word)!;
    n.since = [...(n.since ?? []), ...at.map((t) => ({ at: t, ease: o.ease ?? 3 }))];
    n.interval = o.interval ?? 10;
  };
  return {
    client: new AnkiConnectClient({ url: "http://anki", fetch }),
    writes,
    closed,
    answered,
    col,
  };
}

/** A language server with these senses. Without any for a word it does not know it. */
function fakeServer(senses: Record<string, string[]>, calls: string[][]): NlpClient {
  return {
    detect: () => Promise.reject(new Error("by field name")),
    analyzeTerms: async (_l: string, terms: string[]) =>
      terms.map((t) => {
        const [first, ...rest] = t.split(" ");
        const article = rest.length && /^(de|het)$/.test(first!) ? first! : null;
        return { key: article ? rest.join(" ") : t, aliases: [], article };
      }),
    gloss: async (_l: string, words: string[]) => {
      calls.push(words);
      return Object.fromEntries(
        words.map((w) => [
          w,
          senses[w] ? [{ pos: "noun", article: "de", glosses: senses[w] }] : [],
        ]),
      );
    },
    analyzeText: async (_l: string, texts: string[]) =>
      texts.map((t) => ({ tokens: [{ text: t, is_word: true, zipf: 2.5 }] })),
  } as unknown as NlpClient;
}

interface MoveKit {
  anki?: FakeCollection;
  /** Starter words the learner holds, never answered unless in `answered`. */
  starter?: string[];
  answered?: Record<string, number>;
  /** "off", or the senses its dictionary has. */
  server?: "off" | Record<string, string[]>;
  /** The database refuses the event after this many of the move. */
  failAfterEvents?: number;
  mode?: "connected" | "native";
  deviceId?: string;
  events?: AppEvent[];
  storage?: ReturnType<typeof memoryStorage>;
  /** English to Dutch cards on. */
  reverse?: boolean;
  /** The backup file can't be saved. */
  backupFails?: boolean;
  /** A device that saves no file (the Android app). */
  noBackup?: boolean;
}

const open: VuurtorenRepository[] = [];
export async function closeAll(): Promise<void> {
  for (const r of open.splice(0)) await r.close();
}

export async function setup(o: MoveKit) {
  let t = NOW;
  let left = Infinity;
  const base = await createNodeDriver();
  const driver: SqlDriver = {
    ...base,
    exec: (sql, params) => {
      if (sql.startsWith("INSERT INTO events") && left-- === 0)
        return Promise.reject(new Error("Disk is full"));
      return base.exec(sql, params);
    },
  };
  const repo = await createRepository(driver, { deviceId: o.deviceId ?? "d", now: () => t });
  open.push(repo);
  let profile: LanguageProfile = defaultProfile("nl", [{ deck: "Dutch" }], o.mode ?? "connected");
  await repo.append({ type: "LanguageProfileSet", profile });
  if (o.starter) {
    const words: StarterWord[] = (await loadStarterWords()).filter((w) =>
      o.starter!.includes(w.word),
    );
    await addStarterWords((e) => repo.append(e), {
      lang: "nl",
      words: words.map((w) => {
        const only = { ...w };
        delete only.second;
        return only;
      }),
      levels: [...new Set(words.map((w) => starterLevelOfRank(w.rank)))],
      held: new Map(),
    });
  }
  if (o.events) await repo.appendAll(o.events);
  const storage = o.storage ?? memoryStorage();
  const backups: string[] = [];
  const state = { server: o.server ?? {}, reverse: o.reverse ?? false };
  const calls: string[][] = [];
  const anki = fakeAnki(o.anki ?? collection({}));
  const native = createLiveNative({
    repo,
    storage,
    now: () => t,
    plan: async () => null,
    lang: async () => "nl",
    profile: async () => profile,
    saveProfile: async (p) => {
      profile = p;
      await repo.append({ type: "LanguageProfileSet", profile: p });
    },
    anki: async () => anki.client,
    nlp: async () => {
      if (state.server === "off") throw new Error("no server");
      return fakeServer(state.server, calls);
    },
    changed: () => undefined,
    optimizer: () => Promise.reject(new Error("no optimizer")),
    sqlite: nodeSqlite,
    ...(o.noBackup
      ? {}
      : {
          saveBackup: (_bytes: Uint8Array, name: string) => {
            if (o.backupFails) throw new Error("No place for the file");
            backups.push(name);
          },
        }),
    reverseCards: async () => state.reverse,
  });
  for (const [key, n] of Object.entries(o.answered ?? {})) {
    const [held] = await repo.nativeKeyCards("nl", [key], NOW);
    for (let i = n; i > 0; i--) {
      t = NOW - i * 7 * DAY;
      await native.services.answerReview(held!.card.id, 3, 1000);
    }
    t = NOW;
  }
  if (o.failAfterEvents !== undefined) left = o.failAfterEvents;
  return {
    repo,
    live: native.services,
    anki,
    storage,
    backups,
    /** The words asked of the dictionary, per request. */
    calls,
    profile: () => profile,
    server: (s: MoveKit["server"]) => void (state.server = s!),
    reverse: (on: boolean) => void (state.reverse = on),
    failAfter: (n: number) => void (left = n),
    tick: (ms: number) => void (t += ms),
  };
}
type Kit = Awaited<ReturnType<typeof setup>>;

/** What 0.4.x stored for a move or a deck file: Anki's own notes, not made Vuurtoren words. */
export async function storedBy04x(anki: FakeCollection): Promise<AppEvent[]> {
  const s = await setup({ anki, server: "off" });
  await s.live.moveFromAnki();
  return (await s.repo.exportEvents())
    .map((e) => e.event)
    .filter((e) => e.type === "NativeNotesAdded");
}

/** These notes as a deck file from Anki. */
export async function deckFile(anki: FakeCollection): Promise<File> {
  const s = await setup({ mode: "native", events: await storedBy04x(anki) });
  const { bytes, fileName } = await s.live.exportPackage([]);
  return new File([bytes as BlobPart], fileName);
}

/** Import every deck of a file. */
export async function importFile({ live }: Kit, file: File) {
  const { token, decks } = await live.openPackage(file);
  return live.importPackage(
    token,
    decks.map((d) => d.name),
  );
}

export const keysOf = (notes: readonly NativeWordNote[], word: string) =>
  notes.flatMap((n) => (splitMeaningKey(n.note.key!).lemma === word ? [n.note.key!] : []));

/** The word's notes, cards and answers as the learner has them. */
export async function wordsOf(repo: VuurtorenRepository) {
  const col = await repo.nativeCollection("nl", []);
  return (await repo.nativeWordNotes("nl"))
    .map((n) => ({
      key: n.note.key!,
      answers: n.reviews,
      ordinary: n.note.notetypeId === VUURTOREN_NOTETYPE.id,
      note: n.note,
      cards: col.cards.filter((c) => c.noteId === n.note.id),
    }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Both devices get each other's events. */
export async function sync(a: Kit, b: Kit): Promise<void> {
  const [ofA, ofB] = [await a.repo.exportEvents(), await b.repo.exportEvents()];
  await a.repo.importEvents(ofB.filter((e) => e.deviceId !== a.repo.deviceId));
  await b.repo.importEvents(ofA.filter((e) => e.deviceId !== b.repo.deviceId));
}
