/** The answers that a page could not save before it went, at the next start of the app. */
import {
  DEFAULT_DECK_OPTIONS,
  type NativeNotetype,
  defaultProfile,
  studyDayStart,
} from "@app/core";
import { type KeptStore, type SqlDriver, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

const WORD: NativeNotetype = {
  id: "vuurtoren-word",
  name: "Vuurtoren Word",
  kind: "standard",
  fields: ["Word", "Gloss"],
  templates: [{ name: "R", front: "{{Word}}", back: "{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss" },
};

function device() {
  const items = new Map<string, string>();
  const acts = new Map<string, string>();
  const kept: KeptStore = {
    keep: (id, act) => void acts.set(id, act),
    drop: (id) => void acts.delete(id),
    all: () => [...acts],
  };
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  return { items, kept, storage };
}

/** One start of the app; `leave` stops every answer of the database. */
async function start(data: SqlDriver, d: ReturnType<typeof device>) {
  let gone = false;
  const never = () => new Promise<never>(() => undefined);
  const repo = await createRepository(
    {
      ...data,
      exec: (sql, params) => (gone ? never() : data.exec(sql, params)),
      transaction: (fn) => (gone ? never() : data.transaction(fn)),
    },
    { deviceId: "d", kept: d.kept },
  );
  const services = createLiveServices(repo, {
    platform: {
      fetch: (async () => new Response("", { status: 404 })) as unknown as typeof fetch,
      storage: d.storage,
    },
  });
  await services.askAgain?.();
  return { repo, services, leave: () => (gone = true) };
}

async function withCard() {
  const data = await createNodeDriver();
  const d = device();
  const first = await start(data, d);
  await first.repo.append({
    type: "LanguageProfileSet",
    profile: defaultProfile("nl", [], "native"),
  });
  await first.repo.append({
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "vuurtoren",
    notetypes: [WORD],
    decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
    notes: [{ id: 1, notetypeId: WORD.id, fields: ["huis", "house"], tags: [], key: "huis" }],
    cards: [{ id: 11, noteId: 1, ord: 0, deck: "Dutch", position: 0 }],
  });
  return { data, d, first };
}
const reviews = async (repo: { events(): Promise<{ event: { type: string } }[]> }) =>
  (await repo.events()).map((e) => e.event).filter((e) => e.type === "CardReviewed");

it("a Review answer counts from its moment, with the schedule it would have had", async () => {
  const { data, d, first } = await withCard();
  first.leave();
  void first.services.answerReview(11, 3, 900, NOW);
  expect(d.items.size).toBeGreaterThan(0);
  // Opened again two days later.
  vi.setSystemTime(NOW + 2 * DAY);
  const next = await start(data, d);
  const [answer, ...more] = await reviews(next.repo);
  expect(more).toEqual([]);

  const twin = await withCard();
  vi.setSystemTime(NOW);
  await twin.first.services.answerReview(11, 3, 900, NOW);
  expect(answer).toEqual((await reviews(twin.first.repo))[0]);
  // Not once more.
  expect(await reviews((await start(data, d)).repo)).toHaveLength(1);
});

it("a lesson's answer gives its card the review that was still to be written, once", async () => {
  const { data, d } = await withCard();
  const ask = (at: number) =>
    d.storage.setItem(
      "vuurtoren.asked",
      JSON.stringify([
        {
          id: "1",
          db: "d",
          name: "lessonCard",
          args: ["nl", { key: "huis", startsCard: true }, 11, true, { ms: 900, at }],
        },
      ]),
    );
  // Of an earlier day: the day asks the card again.
  ask(studyDayStart(NOW) - 1000);
  expect(await reviews((await start(data, d)).repo)).toEqual([]);
  ask(NOW - 1000);
  expect(await reviews((await start(data, d)).repo)).toHaveLength(1);
  ask(NOW - 1000);
  expect(await reviews((await start(data, d)).repo)).toHaveLength(1);
});

it("the language profile is kept from the moment it is saved", async () => {
  const { data, d, first } = await withCard();
  const profile = (await first.services.languageProfile())!;
  first.leave();
  void first.services.saveLanguageProfile({ ...profile, mode: "connected" });
  const next = await start(data, d);
  expect((await next.services.languageProfile())!.mode).toBe("connected");
});

it("presses that wait in a line behind a slow save are there afterwards", async () => {
  const { data, d, first } = await withCard();
  const { reviewId } = await first.services.answerReview(11, 3, 900, NOW);
  // None of them has its turn before the page goes.
  first.services.keepUndo!(11, reviewId);
  first.services.keepKnown!("fiets");
  first.leave();
  const next = await start(data, d);
  const types = (await next.repo.events()).map((e) => e.event.type);
  expect(types.filter((t) => t === "CardReviewUndone")).toHaveLength(1);
  expect((await next.repo.word("nl", "fiets"))?.state).toBe("known");
  next.services.keepReview!(11, 3, 900, NOW + 1);
  next.leave();
  const last = await start(data, d);
  expect(await reviews(last.repo)).toHaveLength(2);
  expect(d.items.get("vuurtoren.asked")).toBeUndefined();
});
