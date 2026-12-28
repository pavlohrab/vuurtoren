/** What the ends of the day read: the words of the first day, and the words looked up in a lesson. */
import { afterEach, describe, expect, it } from "vitest";
import type { AppEvent } from "@app/db";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  type TodayKit,
  bare,
  cards,
  closeAll,
  dueCards,
  itemsOf,
  memoryStorage,
  starterList,
  stateSet,
  storyText,
  todaySetup,
  topicAnswered,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const NAMES = { 1: "stad", 2: "fiets", 3: "helpen" };
const list = starterList(1, 500, NAMES).map((w) =>
  w.rank === 1 ? { ...w, article: "de" as const } : w,
);
const setup = async (o: Kit = {}) => {
  const kit = await todaySetup({ starter: list, ...o });
  const day = (await kit.services.today())!;
  return { kit, plan: day.plan };
};
/** Answers the first `n` flashcards of the list. */
async function answer(kit: TodayKit, n: number) {
  const { cards } = await kit.services.reviewQueue(undefined, undefined, { today: true });
  for (const c of cards.slice(0, n)) await kit.services.answerReview(c.cardId, 3, 1000);
  return cards;
}

describe("the flashcards of the day, opened again", () => {
  it("say how many of them are done", async () => {
    const { kit } = await setup();
    const today = () => kit.services.reviewQueue(undefined, undefined, { today: true });
    expect((await today()).done).toBe(0);
    await answer(kit, 3);
    const again = await today();
    expect([again.done, again.cards.length]).toEqual([3, 7]);
    expect((await kit.services.reviewQueue()).done).toBeUndefined();
  });
});

describe("the words of the first day", () => {
  it("are those that were answered, with article and English, in the order of the list", async () => {
    const { kit, plan } = await setup();
    const listed = itemsOf(plan).map((r) => r.slice(2));
    expect(listed).toHaveLength(10);
    expect(await kit.services.firstDayWords()).toEqual([]);
    await answer(kit, 10);
    const words = (await kit.services.firstDayWords())!;
    expect(words.map((w) => w.key)).toEqual(listed);
    expect(words.find((w) => w.key === "stad")).toEqual({
      ...{ key: "stad", word: "de stad", gloss: "english 1" },
    });
    expect(words.find((w) => w.key === "fiets")).toMatchObject({ word: "fiets" });
  });

  it("are without one that was marked as known, and without one that was not asked", async () => {
    const { kit, plan } = await setup();
    const [known] = itemsOf(plan).map((r) => r.slice(2));
    await kit.repo.append(stateSet(known!, "known"));
    const shown = await answer(kit, 8);
    const words = (await kit.services.firstDayWords())!;
    expect(words).toHaveLength(8);
    expect(words.map((w) => w.key)).not.toContain(known);
    expect(words.map((w) => w.word.replace("de ", "")).sort()).toEqual(
      shown.slice(0, 8).map((c) => c.word!.replace("de ", "")).sort(), // prettier-ignore
    );
  });

  it("are without a word that got no card, because it has no English", async () => {
    const { kit, plan } = await setup({
      starter: list.slice(0, 2),
      events: [
        ...storyText("t1", "Een gracht. Een brug."),
        ...["gracht", "brug"].map(
          (key) =>
            ({
              ...{ type: "WordLookedUp", lang: "nl", key, textId: "t1", at: AT_9 - HOUR },
            }) as AppEvent,
        ),
      ],
      practice: bare(["gracht"]),
      wordCards: { dictionaryHere: bare(["gracht"]).dictionaryHere! },
    });
    expect(itemsOf(plan)).toContain("n:gracht");
    await answer(kit, 10);
    const words = (await kit.services.firstDayWords())!;
    expect(words.map((w) => w.key).sort()).toEqual(["brug", "fiets", "stad"]);
    expect(words.find((w) => w.key === "brug")?.gloss).toBe("brug-en");
    expect((await kit.services.today())!.progress.finished).toBe(true);
  });

  it("is nothing on the second day", async () => {
    const { kit } = await setup();
    await answer(kit, 10);
    kit.clock.set(AT_9 + DAY);
    await kit.services.today();
    expect(await kit.services.firstDayWords()).toBeNull();
  });

  it("is nothing for someone who studied before, with cards or without", async () => {
    const used = await setup({ events: [...usedApp(), dueCards(3)] });
    expect(await used.kit.services.firstDayWords()).toBeNull();
    // Cards of another app, with their dates, and none of them due today.
    const later = cards([{ key: "oud", id: 900, due: DAY0 + 30 * DAY, lastReview: DAY0 - DAY }], {
      origin: "apkg",
    });
    const moved = await setup({ events: [later] });
    expect(await moved.kit.services.firstDayWords()).toBeNull();
  });

  it("is nothing with words in Anki (197)", async () => {
    const kit = await todaySetup({ profile: { mode: "connected" } });
    expect(await kit.services.firstDayWords()).toBeNull();
  });
});

describe("the words looked up in a lesson", () => {
  const looked = (key: string): AppEvent => ({
    type: "WordLookedUp",
    lang: "nl",
    key,
    textId: "lesson",
  });

  it("are those since its first answer, in the database and so after a reload too", async () => {
    const { kit } = await setup({ events: usedApp(), storage: memoryStorage() });
    const { services, repo, clock } = kit;
    const refs = ["g:articles:1", "g:articles:2"] as const;
    expect(await services.lookedUpInLesson(refs)).toEqual([]);
    clock.set(AT_9 + HOUR);
    await repo.append(looked("eerder"));
    await repo.append(topicAnswered("articles", AT_9 + 2 * HOUR, [refs[0]]));
    clock.set(AT_9 + 3 * HOUR);
    await repo.append(looked("sluis"));
    expect(await services.lookedUpInLesson(refs)).toEqual(["sluis"]);
    // The next lesson of the day has not begun.
    expect(await services.lookedUpInLesson(["g:articles:3"])).toEqual([]);
  });

  it("leave out one from when the clock of the device was ahead", async () => {
    const { kit } = await setup({ events: usedApp(), storage: memoryStorage() });
    const { services, repo, clock } = kit;
    clock.set(AT_9 + 365 * DAY);
    await repo.append(looked("later"));
    clock.set(AT_9);
    await services.today();
    await repo.append(topicAnswered("articles", AT_9 + HOUR, ["g:articles:1"]));
    clock.set(AT_9 + 2 * HOUR);
    await repo.append(looked("sluis"));
    expect(await services.lookedUpInLesson(["g:articles:1"])).toEqual(["sluis"]);
  });
});
