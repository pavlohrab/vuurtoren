import { describe, expect, it } from "vitest";
import { NEW_TEXTS } from "./texts050.js";

describe("the approved lines", () => {
  it("are word for word as approved", () => {
    expect(NEW_TEXTS.noStory).toBe(
      "There is no new story at your level right now. Choose another text in Library.",
    );
    expect(NEW_TEXTS.todayFailed).toBe(
      "Vuurtoren could not load your lessons for today. Press Try again.",
    );
    expect(NEW_TEXTS.topicBack).toBe("This exercise comes back at the end of the lesson.");
    expect(NEW_TEXTS.toWrite("de gracht")).toBe(
      "de gracht moves up to Write, so next you write it yourself.",
    );
    expect(NEW_TEXTS.nothingHere).toBe(
      "There is nothing to practice here right now. Choose another exercise.",
    );
    expect(NEW_TEXTS.storiesFailed).toBe("Vuurtoren could not load the stories. Press Try again.");
  });
});
