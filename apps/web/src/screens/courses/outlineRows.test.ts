import { describe, expect, it } from "vitest";
import type { OutlineRow } from "../../services/courseTypes.js";
import { addUnit, draftOf, keepDraft, outlineProblem, withIds } from "./outlineRows.js";

const row = (from: number, to: number): OutlineRow => ({
  title: `P${from}`,
  pages: [from, to],
  kind: "theme",
});

describe("outlineProblem", () => {
  it.each<[string, OutlineRow[], number, 0 | 1]>([
    ["a first page that is empty", [row(1, 4), row(0, 8)], 1, 0],
    ["a last page before the first", [row(5, 2)], 0, 1],
    ["a last page after the book", [row(1, 4), row(5, 41)], 1, 1],
    ["a page in two units", [row(1, 9), row(9, 12)], 0, 1],
    ["a page in two units, not in the order of the book", [row(20, 30), row(1, 25)], 1, 1],
  ])("%s stands at its field", (_, rows, at, end) => {
    expect(outlineProblem(rows, 40)).toMatchObject({ row: at, end });
  });
  it("is null for an outline that can be saved", () => {
    expect(outlineProblem([row(1, 9), row(10, 40)], 40)).toBeNull();
  });
});

describe("addUnit", () => {
  const add = (rows: OutlineRow[], count: number) => {
    const { rows: out, at } = addUnit(withIds(rows), count);
    return { pages: out.map((r) => r.pages), at };
  };
  it("goes after the last unit, and not past the book", () => {
    expect(add([row(1, 9)], 40)).toEqual({ pages: [[1, 9], [10, 19]], at: 1 }); // prettier-ignore
    expect(add([row(1, 35)], 40)).toEqual({ pages: [[1, 35], [36, 40]], at: 1 }); // prettier-ignore
    expect(add([], 4)).toEqual({ pages: [[1, 4]], at: 0 });
  });
  it("takes pages that no unit has when the book is full to its end", () => {
    expect(add([row(3, 9), row(20, 40)], 40)).toEqual({
      pages: [[3, 9], [10, 19], [20, 40]], // prettier-ignore
      at: 1,
    });
  });
  it("without a free page it says so at the field", () => {
    const { rows } = addUnit(withIds([row(1, 40)]), 40);
    expect(outlineProblem(rows, 40)).toMatchObject({ row: 1, end: 1 });
  });
});

describe("draftOf", () => {
  it("is nothing when a change was taken back", () => {
    const stored = [row(1, 9), row(10, 20)];
    keepDraft("c", stored, withIds(stored));
    expect(draftOf("c", stored)).toBeNull();
    keepDraft("c", stored, null);
  });
});
