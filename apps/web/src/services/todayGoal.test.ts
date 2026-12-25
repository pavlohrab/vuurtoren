import { afterEach, describe, expect, it } from "vitest";
import { starterBand } from "@app/anki";
import * as kit from "./todayTestKit.js";

afterEach(kit.closeAll);

const { DAY, DAY0, MIN } = kit;
/** The whole list's sizes, with names for two ranks. */
const list = kit.starterList(1, 4930, { 3: "huis", 1500: "brug" });

const setup = (o: kit.Kit = {}) =>
  kit.todaySetup({
    starter: [],
    profile: { starterFrom: 3 },
    deps: { starterWords: async () => list },
    practice: { starter: { words: async () => list, stop: async () => "A2" } },
    ...o,
  });

/** Right at Understand on 2 days, so it counts from the second. */
const twice = (key: string) =>
  [DAY0 - 2 * DAY, DAY0 - DAY].map((at) => kit.answered(key, at + MIN, { kind: "meaning-choice" }));

describe("the words goal", () => {
  it("counts the learner's words for the stop they start at", async () => {
    const { services } = await setup({ events: [...twice("brug"), ...twice("huis")] });
    expect(await services.wordsGoal()).toEqual({
      stop: "A2",
      label: "Words for A2",
      have: 1,
      need: 1600,
      parts: [
        { level: "A2", rung: 1, have: 1, need: 800 },
        { level: "A1", rung: 2, have: 0, need: 800 },
      ],
    });
  });

  it("takes the level sizes from the starter list", async () => {
    const short = kit.starterList(1, 500);
    const { services } = await setup({
      profile: {},
      deps: { starterWords: async () => short },
    });
    expect((await services.wordsGoal())!.need).toBe(400);
  });

  it("the goal and Words' level bands never share a label", async () => {
    const { services } = await setup();
    expect((await services.wordsGoal())!.label).toBe("Words for A2");
    expect(Array.from({ length: 10 }, (_, i) => starterBand(i + 1))).not.toContain("Words for A2");
  });

  it("counts a word marked I know it from then on, and not after Undo", async () => {
    const { services } = await setup();
    const have = async () => (await services.wordsGoal())!.have;
    expect(await have()).toBe(0);
    const { undo } = await services.markKnown(await services.inspectWord("brug"));
    expect(await have()).toBe(1);
    await services.undoKnown!(undo!);
    expect(await have()).toBe(0);
  });

  it("answers a learner without starter words", async () => {
    const { services } = await setup();
    expect(await services.wordsGoal()).toMatchObject({ stop: "A2", have: 0, need: 1600 });
  });

  it("is not there with the words in Anki", async () => {
    const { services } = await setup({ profile: { mode: "connected" } });
    expect(await services.wordsGoal()).toBeNull();
  });
});
