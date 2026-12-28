import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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

it("keeps no height from before the fonts are there", async () => {
  let loaded = () => {};
  const ready = new Promise<void>((done) => (loaded = done));
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { status: "loading", ready },
  });
  let height = 242;
  const part = document.createElement("div");
  vi.spyOn(part, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 0, height));
  renderHook(() => {
    const [ref] = usePlace("words", 200, true);
    ref.current = part;
  });
  expect(localStorage.getItem("vuurtoren.practice.place.words")).toBeNull();
  height = 264;
  loaded();
  await ready;
  expect(localStorage.getItem("vuurtoren.practice.place.words")).toBe("264");
  delete (document as { fonts?: unknown }).fonts;
});
