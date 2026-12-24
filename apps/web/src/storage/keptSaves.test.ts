// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { keptSaves } from "./keptSaves.js";

afterEach(() => localStorage.clear());

it("gives back what it holds in the order it was asked for, and nothing of the others", () => {
  localStorage.setItem("vuurtoren.other", "x");
  keptSaves.keep("02", "b");
  keptSaves.keep("01", "a");
  keptSaves.keep("02", "c");
  expect(keptSaves.all()).toEqual([
    ["01", "a"],
    ["02", "c"],
  ]);
  keptSaves.drop("01");
  keptSaves.drop("02");
  expect(keptSaves.all()).toEqual([]);
  expect(localStorage.length).toBe(1);
});
