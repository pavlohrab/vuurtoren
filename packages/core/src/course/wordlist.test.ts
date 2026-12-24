import { describe, expect, it } from "vitest";
import type { Block, Unit } from "./types.js";
import { readingTexts } from "./wordlist.js";

describe("readingTexts", () => {
  it("titles a unit's text with a colon, and knows the title it had before", () => {
    const unit = { n: 1, title: "Thema 1", pages: [1, 2], kind: "theme" } as unknown as Unit;
    const block = {
      page: 1,
      kind: "text",
      label: "Oefening 1",
      text: "Hallo.",
    } as unknown as Block;
    expect(readingTexts([block], unit)[0]).toMatchObject({
      title: "Thema 1: Oefening 1",
      oldTitle: "Thema 1 · Oefening 1",
      part: "Oefening 1",
    });
  });
});
