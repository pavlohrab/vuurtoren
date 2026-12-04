import { describe, expect, it } from "vitest";
import type { DailyCard } from "../../services/news.js";
import { pickStory } from "./dailyPick.js";

function card(level: DailyCard["level"]): DailyCard {
  const slug = `verhaal-2026-12-04-${level.toLowerCase()}`;
  return {
    date: "2026-12-04",
    slug,
    title: slug,
    summary: "",
    words: 100,
    sources: [],
    opened: false,
    newWords: 0,
    level,
  };
}

describe("pickStory", () => {
  const both = [card("A2"), card("B1")];

  it("gives A1 and A2 learners the A2 story", () => {
    expect(pickStory(both, "A1")?.level).toBe("A2");
    expect(pickStory(both, "A2")?.level).toBe("A2");
  });

  it("gives B1 learners and up the B1 story", () => {
    expect(pickStory(both, "B1")?.level).toBe("B1");
    expect(pickStory(both, "B2")?.level).toBe("B1");
    expect(pickStory(both, "C1")?.level).toBe("B1");
  });

  it("gives the other level when the learner's is missing that day", () => {
    expect(pickStory([card("B1")], "A2")?.level).toBe("B1");
    expect(pickStory([card("A2")], "B2")?.level).toBe("A2");
  });

  it("is null on a day without a story", () => {
    expect(pickStory([], "A2")).toBeNull();
  });
});
