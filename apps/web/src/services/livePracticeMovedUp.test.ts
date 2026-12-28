/** An answer that opens the next rung of its word says so. */
import { type Exercise, type ExerciseKind, SKILL_OF } from "@app/core";
import type { SqlDriver } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  type Kit,
  type TodayKit,
  answer,
  answered,
  cards,
  closeAll,
  memoryStorage,
  reviewed,
  stateSet,
  todaySetup,
} from "./todayTestKit.js";

afterEach(closeAll);

const SEEN = "vuurtoren.movedUp";
const setup = (o: Kit = {}) => todaySetup({ starter: [], ...o });
/** Right at Understand yesterday. */
const oneDay = (...keys: string[]) =>
  keys.map((key) => answered(key, AT_9 - DAY, { skill: "recognition", kind: "meaning-choice" }));

const ex = (key: string, kind: ExerciseKind = "meaning-choice", o: Partial<Exercise> = {}) =>
  ({
    id: `${kind}:${key}`,
    kind,
    skill: SKILL_OF[kind],
    key,
    instruction: "",
    prompt: { text: key },
    answer: `${key}-en`,
    ...o,
  }) as Exercise;
const movedUp = async (kit: TodayKit, e: Exercise, correct = true) =>
  (await answer(kit, e, correct)).movedUp;

describe("a word that moves up", () => {
  it("the second day right at Understand opens Build, and says so once in full", async () => {
    const storage = memoryStorage();
    const kit = await setup({ storage });
    expect(await movedUp(kit, ex("gracht"))).toBeUndefined();
    expect(storage.getItem(SEEN)).toBeNull();
    kit.clock.set(kit.clock.now() + DAY);
    expect(await movedUp(kit, ex("gracht"))).toEqual({ rung: 2, first: true });
    expect(await movedUp(kit, ex("gracht"))).toBeUndefined();
  });

  it("a word remembered on two days was at Build already, so it says nothing", async () => {
    const card = cards([{ key: "gracht", id: 9 }]);
    const events = [...oneDay("gracht"), card, reviewed(9, AT_9 - 3 * DAY)];
    const twice = await setup({ events: [...events, reviewed(9, AT_9 - 2 * DAY)] });
    expect(await movedUp(twice, ex("gracht"))).toBeUndefined();
    // Its own answer opens Build here, whatever the card gets at that moment.
    const once = await setup({ events });
    const asked = ex("gracht", "meaning-choice", { cardId: 9, askedRung: 1 });
    expect(await movedUp(once, asked)).toEqual({ rung: 2, first: true });
    expect((await once.repo.remembered("nl")).get("gracht")!.rightDays).toBe(2);
  });

  it("the next word that moves up is not the first", async () => {
    const kit = await setup({ events: oneDay("gracht", "tuin") });
    expect(await movedUp(kit, ex("gracht"))).toEqual({ rung: 2, first: true });
    expect(await movedUp(kit, ex("tuin"))).toEqual({ rung: 2, first: false });
  });

  it("the second day right at Build opens Write, for a known word too", async () => {
    const built = (key: string) => answered(key, AT_9 - DAY, { skill: "form", kind: "scramble" });
    const kit = await setup({
      events: [built("gracht"), built("tuin"), stateSet("tuin", "known")],
    });
    await kit.repo.append(answered("brug", AT_9 - DAY, { skill: "form", kind: "scramble" }));
    expect(await movedUp(kit, ex("gracht", "scramble"))).toEqual({ rung: 3, first: true });
    expect(await movedUp(kit, ex("tuin", "scramble"))).toEqual({ rung: 3, first: false });
  });

  it("a second meaning of a word that is at Build says nothing", async () => {
    const kit = await setup({
      events: [
        stateSet("bank", "learning"),
        stateSet("bank~bench", "learning"),
        ...oneDay("bank", "bank~bench"),
      ],
    });
    expect(await movedUp(kit, ex("bank"))).toEqual({ rung: 2, first: true });
    expect(await movedUp(kit, ex("bank~bench"))).toBeUndefined();
  });

  it("the word says nothing when its other meaning is at Build", async () => {
    const kit = await setup({
      events: [
        stateSet("bank", "learning"),
        stateSet("bank~bench", "learning"),
        ...oneDay("bank", "bank~bench"),
      ],
    });
    expect(await movedUp(kit, ex("bank~bench"))).toEqual({ rung: 2, first: true });
    expect(await movedUp(kit, ex("bank"))).toBeUndefined();
  });

  it.each<[string, Partial<Exercise>, boolean]>([
    ["a miss", {}, false],
    ["a topic session", { fromTopic: true, topic: "de-het" }, true],
    ["a second go", { repeat: true }, true],
    ["a second go on a day without a plan", { id: "x-again" }, true],
    ["another example on a day without a plan", { id: "x-more" }, true],
    ["a known check", { knownCheck: true }, true],
  ])("%s says nothing", async (_, o, correct) => {
    const storage = memoryStorage();
    const kit = await setup({ storage, events: oneDay("gracht") });
    expect(await movedUp(kit, ex("gracht", "meaning-choice", o), correct)).toBeUndefined();
    expect(storage.getItem(SEEN)).toBeNull();
  });

  it("a full storage loses no answer", async () => {
    const storage = {
      ...memoryStorage(),
      setItem: () => {
        throw new Error("full");
      },
    };
    const kit = await setup({ storage, events: oneDay("gracht") });
    expect(await movedUp(kit, ex("gracht"))).toEqual({ rung: 2, first: true });
  });

  it("a slow look-up holds up no answer, and the first one stays for the next word", async () => {
    let slow = false;
    const storage = memoryStorage();
    const kit = await setup({
      storage,
      events: oneDay("gracht", "tuin"),
      driver: (d): SqlDriver => ({
        ...d,
        exec: async (sql, params) => {
          if (slow && /FROM practice_answers/.test(sql))
            await new Promise((r) => setTimeout(r, 1500));
          return d.exec(sql, params);
        },
      }),
    });
    slow = true;
    const got = await answer(kit, ex("gracht"));
    slow = false;
    expect(got).toMatchObject({ correct: true });
    expect(got.movedUp).toBeUndefined();
    expect(storage.getItem(SEEN)).toBeNull();
    expect((await kit.repo.events()).at(-1)!.event).toMatchObject({ key: "gracht" });
  });
});
