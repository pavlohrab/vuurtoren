import { expect, it } from "vitest";
import { shiftFor } from "./heldPage.js";

it("the page moves up only as far as the field needs", () => {
  expect(shiftFor({ top: 200, bottom: 300 }, 24, 420), "it shows already").toBe(0);
  expect(shiftFor({ top: 500, bottom: 600 }, 24, 420), "16 px above the keyboard").toBe(196);
});

it("what is taller than the room keeps its top in view", () => {
  expect(shiftFor({ top: 100, bottom: 700 }, 24, 420)).toBe(76);
});
