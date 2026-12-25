import { beforeEach, expect, it, vi } from "vitest";
import { addTapped, dropTapped, forgetTapped, readTapped } from "./tappedWords.js";

beforeEach(() => localStorage.clear());

const list = () => [...readTapped("t1")];

it("a second tab keeps the words of the first", () => {
  const empty = new Map<number, string[]>();
  addTapped("t1", empty, 0, "trein");
  // Its own list is older: it has not seen "trein".
  expect([...addTapped("t1", empty, 1, "gracht")]).toEqual([
    [0, ["trein"]],
    [1, ["gracht"]],
  ]);
});

it("a word taken out, or a text read to the end, does not come back from another tab", () => {
  const empty = new Map<number, string[]>();
  const first = addTapped("t1", empty, 0, "trein");
  const second = addTapped("t1", first, 0, "gracht");
  dropTapped("t1", second, "trein");
  addTapped("t1", second, 0, "brug");
  expect(list()).toEqual([[0, ["gracht", "brug"]]]);
  forgetTapped("t1");
  addTapped("t1", second, 1, "toren");
  expect(list()).toEqual([[1, ["toren"]]]);
});

it("with site data blocked, the taps last for this visit", () => {
  const blocked = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  try {
    const first = addTapped("t1", new Map(), 0, "trein");
    expect([...addTapped("t1", first, 0, "gracht")]).toEqual([[0, ["trein", "gracht"]]]);
  } finally {
    blocked.mockRestore();
  }
});
