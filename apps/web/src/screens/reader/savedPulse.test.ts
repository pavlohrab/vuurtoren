import { afterEach, expect, it, vi } from "vitest";
import { pulseSaved } from "./savedPulse.js";

const motion = (reduced: boolean) => vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
const text = () => {
  document.body.innerHTML = `<p class="k-reader"><span class="k-tok" data-i="3">kerk</span>.</p>`;
  const el = document.querySelector<HTMLElement>(".k-tok")!;
  el.getClientRects = () => [{ left: 5, top: 9, width: 40, height: 20 }] as unknown as DOMRectList;
  return el;
};
let ends: (() => void)[] = [];
Element.prototype.animate = vi.fn(function () {
  const a = { finished: new Promise<void>((r) => ends.push(r)) };
  return a as unknown as Animation;
});
afterEach(() => {
  ends = [];
  vi.unstubAllGlobals();
  vi.mocked(Element.prototype.animate).mockClear();
});

it("a saved word pulses once, over the text, which stays as it was", async () => {
  motion(false);
  const el = text();
  const before = document.querySelector("p")!.childNodes.length;
  pulseSaved(el);
  const over = document.querySelector<HTMLElement>(".word-saved")!;
  expect(over).toHaveTextContent("kerk");
  expect(over).toHaveAttribute("aria-hidden", "true");
  expect(over.querySelector("[data-i]")).toBeNull();
  expect(document.querySelector("p")!.childNodes).toHaveLength(before);
  expect(document.querySelector(".k-tok")).toBe(el);
  ends.forEach((end) => end());
  await vi.waitFor(() => expect(document.querySelector(".word-saved")).toBeNull());
  expect(el.style.opacity).toBe("");
});

it("with reduced motion nothing lifts", () => {
  motion(true);
  pulseSaved(text());
  expect(document.querySelector(".word-saved")).toBeNull();
});
