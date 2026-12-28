/** The cards that Review goes on with after the day's list: new words, and words met while reading. */
import { afterEach, expect, it } from "vitest";
import { defaultProfile } from "@app/core";
import type { AppEvent } from "@app/db";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  type TodayKit,
  answered,
  closeAll,
  dueCards,
  itemsOf,
  saved,
  starterList,
  stateSet,
  storyText,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";
import { createTodayCards } from "./todayCards.js";

afterEach(closeAll);

const looked = (key: string, textId = "lesson"): AppEvent => ({
  type: "WordLookedUp",
  lang: "nl",
  key,
  textId,
});
const setup = (o: Kit = {}) =>
  todaySetup({
    starter: starterList(1, 500),
    ...o,
    events: [...usedApp(), dueCards(3), ...(o.events ?? [])],
  });
/** The words of these cards, as Review shows them. */
async function wordsOf(kit: TodayKit, ids: number[], kind: "new" | "due" = "new") {
  const q = await kit.services.reviewQueue({ kind, count: ids.length, ids });
  const of = new Map(q.cards.map((c) => [c.cardId, c.word]));
  return ids.map((id) => of.get(id));
}

it("gives the next ten new words, in the order of the day's list, and none that is on it", async () => {
  const kit = await setup();
  const { plan } = (await kit.services.today())!;
  const listed = itemsOf(plan).filter((r) => r.startsWith("n:"));
  expect(listed.length).toBeGreaterThan(0);
  const ids = await kit.services.moreNewCards();
  const from = listed.length + 1;
  expect(await kit.repo.nativeCardFacts("nl", ids)).toHaveLength(10);
  const facts = new Map((await kit.repo.nativeCardFacts("nl", ids)).map((c) => [c.id, c.key]));
  expect(ids.map((id) => facts.get(id))).toEqual(
    Array.from({ length: 10 }, (_, i) => `w${from + i}`),
  );
  expect(new Set(ids).size).toBe(10);
});

it("a run asks its own words alone, also while the day's list is open", async () => {
  const kit = await setup();
  const { plan } = (await kit.services.today())!;
  expect(itemsOf(plan).length).toBeGreaterThan(3);
  const ids = await kit.services.moreNewCards();
  const q = await kit.services.reviewQueue({ kind: "new", count: ids.length, ids });
  expect(q.cards.map((c) => c.cardId)).toEqual(ids);
  expect([q.remaining, q.due, q.waits]).toEqual([10, 0, 0]);
});

it("words looked up in a lesson come first, the last one first, also without a card", async () => {
  const kit = await setup();
  await kit.services.today();
  kit.clock.set(AT_9 + HOUR);
  // A level word far back, then one without a card, a known one and one tapped in a text.
  await kit.repo.append(looked("w400"));
  await kit.repo.append(looked("ooit"));
  await kit.repo.append(looked("w401"));
  await kit.repo.append(stateSet("w401", "known"));
  await kit.repo.append(looked("w402", "t"));
  kit.clock.set(AT_9 + 2 * HOUR);
  await kit.repo.append(looked("sluis"));
  const seq = (await kit.repo.head()).seq;
  const ids = await kit.services.moreNewCards();
  expect(ids).toHaveLength(10);
  // "ooit" was practiced before, so it is no new word.
  const words = await wordsOf(kit, ids);
  expect(words.slice(0, 2)).toEqual(["sluis", "w400"]);
  expect(words).not.toContain("w401");
  expect(words).not.toContain("w402");
  // Nothing is written for a word that is only offered.
  expect((await kit.repo.head()).seq).toBe(seq);
  await kit.services.answerReview(ids[0]!, 3, 1000);
  expect(await kit.repo.nativeKeyCards("nl", ["sluis"], DAY0)).toHaveLength(1);
  // The run keeps its cards, and the answered one is gone from it.
  const q = await kit.services.reviewQueue({ kind: "new", count: 10, ids });
  expect(q.cards.map((c) => c.cardId)).not.toContain(ids[0]);
});

it("saved words come before those of the level", async () => {
  const kit = await setup();
  await kit.services.today();
  await kit.repo.append(saved(["duin"], 9000));
  expect((await kit.services.moreNewCards())[0]).toBe(9000);
});

it("another meaning of a word answered today is left out: a word is asked once a day", async () => {
  const kit = await setup();
  await kit.services.today();
  await kit.repo.append(saved(["bank~bench", "duin"], 9000));
  expect(await kit.services.moreNewCards()).toEqual(expect.arrayContaining([9000, 9001]));
  await kit.repo.append(answered("bank", AT_9 + 1));
  const ids = await kit.services.moreNewCards();
  expect(ids).not.toContain(9000);
  expect(ids).toContain(9001);
  // Only for today.
  kit.clock.set(AT_9 + DAY);
  const { plan } = (await kit.services.today())!;
  const listed = itemsOf(plan).some((r) => r.includes("bank~bench"));
  expect(listed || (await kit.services.moreNewCards()).includes(9000)).toBe(true);
});

it("with words in Anki it gives none, also when a list and cards of before are there (197)", async () => {
  const words = ["gracht", "brug", "fiets", "haven", "sluis"];
  const kit = await setup({
    events: [
      ...storyText("t1", "Een gracht. Een brug. Een fiets. Een haven. Een sluis."),
      ...words.map((k) => looked(k, "t1")),
    ],
  });
  await kit.services.today();
  const now = await kit.today.listNow();
  const { met } = await kit.services.slips("practice");
  const asked: string[][] = [];
  const of = (mode: "native" | "connected") =>
    createTodayCards({
      repo: kit.repo,
      lang: async () => "nl",
      profile: async () => defaultProfile("nl", [], mode),
      starterWords: async () => starterList(1, 500),
      list: { listNow: async () => now },
      services: () => ({ slips: async () => ({ met }) }),
      wordCards: {
        ensure: async (keys: readonly string[]) => {
          asked.push([...keys]);
          return { made: new Map(keys.map((k, i) => [k, i])), without: [] };
        },
      },
    } as unknown as Parameters<typeof createTodayCards>[0]);
  // The same list and words give cards when the words live here.
  expect(await of("native").moreNewCards()).toHaveLength(10);
  expect((await of("native").metCards()).length).toBeGreaterThan(0);
  asked.length = 0;
  expect(await of("connected").moreNewCards()).toEqual([]);
  expect(await of("connected").metCards()).toEqual([]);
  expect(asked).toEqual([]);
});

it("gives what there is when there are fewer than ten, and nothing without new words", async () => {
  const kit = await setup({ starter: [] });
  await kit.services.today();
  expect(await kit.services.moreNewCards()).toEqual([]);
  await kit.repo.append(looked("sluis"));
  expect(await kit.services.moreNewCards()).toHaveLength(1);
});

it("words met while reading are flashcards, in the order of the slip", async () => {
  const words = ["gracht", "brug", "fiets", "haven", "sluis"];
  const kit = await setup({
    events: [
      ...storyText("t1", "Een gracht. Een brug. Een fiets. Een haven. Een sluis."),
      ...words.map((k) => looked(k, "t1")),
    ],
  });
  await kit.services.today();
  const { met } = await kit.services.slips("practice");
  expect(met!.keys.length).toBeGreaterThan(0);
  const ids = await kit.services.metCards("practice");
  expect(await wordsOf(kit, ids, "due")).toEqual(met!.keys);
  const seq = (await kit.repo.head()).seq;
  kit.clock.set(AT_9 + DAY);
  expect((await kit.repo.head()).seq).toBe(seq);
});
