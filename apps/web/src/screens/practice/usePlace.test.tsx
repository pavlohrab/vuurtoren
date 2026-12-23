import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { usePlace } from "./usePlace.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it.each(["99999", "-4", "tall"])("a kept height of %s is not believed", (kept) => {
  localStorage.setItem("vuurtoren.practice.place.words", kept);
  expect(renderHook(() => usePlace("words", 200, false)).result.current[1]).toBe(200);
});

it("takes the height of the last visit", () => {
  localStorage.setItem("vuurtoren.practice.place.words", "420");
  expect(renderHook(() => usePlace("words", 200, false)).result.current[1]).toBe(420);
});
