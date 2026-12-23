import type { Annotation } from "@app/db";
import { describe, expect, it } from "vitest";
import { NoteDrafts } from "./noteDrafts.js";

const at = (first: number, last = first, a: Partial<Annotation> | null = null) => ({
  first,
  last,
  a: a as Annotation | null,
});

describe("NoteDrafts", () => {
  it("keeps what was typed for its words, also when another part of them is chosen", () => {
    const d = new NoteDrafts();
    d.keep(at(4, 8), "Een stad", []);
    expect(d.find(at(4, 8), [])?.text).toBe("Een stad");
    expect(d.find(at(6), [])?.text).toBe("Een stad");
    expect(d.find(at(9), [])).toBeUndefined();
  });

  it("a text for exactly these words comes before one for some of them", () => {
    const d = new NoteDrafts();
    d.keep(at(4), "Vier", []);
    d.keep(at(8), "Acht", []);
    // Opened on all of them, the last text shows; written on, it is theirs.
    expect(d.find(at(4, 8), [])?.text).toBe("Acht");
    d.keep(at(4, 8), "Acht!", []);
    expect(d.find(at(4, 8), [])?.text).toBe("Acht!");
    expect(d.find(at(4), [])?.text).toBe("Vier");
  });

  it("the text of a highlight's note stays its own while the highlight is there", () => {
    const d = new NoteDrafts();
    const a = { annId: "a", note: "Mooi" };
    d.keep(at(4, 8, a), "Mooi en lief", ["a"]);
    expect(d.find(at(4, 8, a), ["a"])?.text).toBe("Mooi en lief");
    expect(d.find(at(4, 8, { annId: "b", note: "Stad" }), ["a", "b"])).toBeUndefined();
    expect(d.find(at(4, 8), ["a"])).toBeUndefined();
    // Gone on another device: its words have the text.
    expect(d.find(at(4, 8), [])?.text).toBe("Mooi en lief");
  });

  it("never stands in for the saved note of a highlight it was not typed on", () => {
    const d = new NoteDrafts();
    d.keep(at(4), "Los", []);
    expect(d.find(at(4, 8, { annId: "a", note: "Mooi" }), ["a"])).toBeUndefined();
    expect(d.find(at(4, 8, { annId: "a" }), ["a"])?.text).toBe("Los");
  });

  it("a saved text goes, and what was typed since stays", () => {
    const d = new NoteDrafts();
    d.keep(at(4), "Een", []);
    const saved = d.find(at(4), []);
    d.keep(at(4), "Een twee", []);
    d.drop(saved);
    expect(d.find(at(4), [])?.text).toBe("Een twee");
    d.drop(d.find(at(4), []));
    expect(d.find(at(4), [])).toBeUndefined();
  });
});
