import { afterEach, expect, it, vi } from "vitest";
import { mockMatchMedia } from "../../../../packages/ui/src/test-fixtures.js";
import { leaveThen } from "./listMotion.js";

/** A stand-in for `Element.animate`: its arguments are read from the mock's calls. */
const anim = (...args: unknown[]) => {
  void args;
  return { finished: Promise.resolve(), cancel: vi.fn() };
};
function list(n: number) {
  const ul = document.createElement("ul");
  for (let i = 0; i < n; i++) ul.append(document.createElement("li"));
  document.body.append(ul);
  return [...ul.children];
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (Element.prototype as Partial<Element>).animate;
  document.body.replaceChildren();
});

it("the item fades, the rest close up, then the change is saved", async () => {
  const animate = vi.fn(anim);
  Element.prototype.animate = animate as never;
  const [, b, c] = list(3);
  vi.spyOn(c!, "getBoundingClientRect")
    .mockReturnValueOnce(new DOMRect(0, 80, 10, 10))
    .mockReturnValue(new DOMRect(0, 40, 10, 10));
  const commit = vi.fn();
  await leaveThen([b!], commit);
  expect(animate.mock.calls[0]![1]).toMatchObject({
    duration: 150,
    easing: "cubic-bezier(0.23, 1, 0.32, 1)",
  });
  expect(animate.mock.calls[0]![0]).toEqual([
    { opacity: 1, scale: 1 },
    { opacity: 0, scale: 0.98 },
  ]);
  expect(
    animate.mock.calls.some(([, o]) => (o as unknown as KeyframeAnimationOptions).duration === 200),
  ).toBe(true);
  expect(commit).toHaveBeenCalledOnce();
});

it("a list of 300 moves only what is in sight", async () => {
  const animate = vi.fn(anim);
  Element.prototype.animate = animate as never;
  const [first, ...rest] = list(300);
  rest.forEach((el, i) =>
    vi
      .spyOn(el, "getBoundingClientRect")
      .mockReturnValueOnce(new DOMRect(0, 40 * (i + 1), 10, 40))
      .mockReturnValue(new DOMRect(0, 40 * i, 10, 40)),
  );
  await leaveThen([first!], vi.fn());
  // The window is 768 px high.
  expect(animate.mock.calls.length).toBeLessThan(25);
  expect(animate.mock.calls.length).toBeGreaterThan(15);
});

it("where nothing may move, the item only fades", async () => {
  const animate = vi.fn(anim);
  Element.prototype.animate = animate as never;
  const [, b] = list(3);
  await leaveThen([b!], vi.fn(), false);
  expect(animate.mock.calls.map(([f]) => f)).toEqual([[{ opacity: 1 }, { opacity: 0 }]]);
});

it("the item collapses before the change is saved", async () => {
  Element.prototype.animate = vi.fn(anim) as never;
  const [, b] = list(2);
  let gone: string | null = null;
  await leaveThen([b!], () => {
    gone = b!.getAttribute("data-gone");
  });
  expect(gone).toBe("");
});

it("a failed change puts the item back", async () => {
  const fade = anim();
  Element.prototype.animate = vi.fn(() => fade) as never;
  const [, b] = list(2);
  await expect(leaveThen([b!], () => Promise.reject(new Error("x")))).rejects.toThrow("x");
  expect(b).not.toHaveAttribute("data-gone");
  expect(fade.cancel).toHaveBeenCalled();
});

it("a failed change moves the rest back from where they are, no snap", async () => {
  const animate = vi.fn(anim);
  Element.prototype.animate = animate as never;
  const [, b, c] = list(3);
  // c sits at 80, and at 40 while b is gone.
  vi.spyOn(c!, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, b!.hasAttribute("data-gone") ? 40 : 80, 10, 10),
  );
  const commit = () => Promise.reject(new Error("x"));
  await expect(leaveThen([b!], commit)).rejects.toThrow("x");
  const moves = animate.mock.calls.filter(([k]) =>
    JSON.stringify(k).includes("translate(0px, -40px)"),
  );
  expect(moves).toHaveLength(1);
});

it("an item the data kept comes back", async () => {
  Element.prototype.animate = vi.fn(anim) as never;
  const [, b] = list(2);
  await leaveThen([b!], () => Promise.resolve());
  expect(b).not.toHaveAttribute("data-gone");
});

it("reduced motion: a fade only, no scale and no closing up", async () => {
  mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
  const animate = vi.fn(anim);
  Element.prototype.animate = animate as never;
  const [, b] = list(3);
  await leaveThen([b!], vi.fn());
  expect(animate).toHaveBeenCalledOnce();
  expect(animate.mock.calls[0]![0]).toEqual([{ opacity: 1 }, { opacity: 0 }]);
});

it("with no items, or no animation support, it only saves", async () => {
  const commit = vi.fn();
  await leaveThen([], commit);
  const [, b] = list(2);
  await leaveThen([b!], commit);
  expect(commit).toHaveBeenCalledTimes(2);
});
