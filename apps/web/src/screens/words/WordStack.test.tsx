import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOTION } from "@app/ui";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, InspectorEntry } from "../../services/types.js";
import { saveAnswer } from "./WordStack.js";
import { loadStarterIndex } from "./levelData.js";

/** Every words-left count the stack shows, in order. */
const left = vi.hoisted(() => [] as number[]);
vi.mock("@app/ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("@app/ui")>();
  return {
    ...ui,
    Count: (props: ComponentProps<typeof ui.Count>) => {
      if (props.suffix?.includes(" to go")) left.push(props.value);
      return ui.Count(props);
    },
  };
});

/** What `Element.animate` played, in order: jsdom has none, so a recorder stands in. */
let played: { el: Element; keyframes: Keyframe[]; timing: KeyframeAnimationOptions }[] = [];
beforeEach(() => {
  played = [];
  Element.prototype.animate = function (this: Element, keyframes, timing) {
    played.push({
      el: this,
      keyframes: keyframes as Keyframe[],
      timing: timing as KeyframeAnimationOptions,
    });
    return { cancel() {}, finish() {}, onfinish: null, oncancel: null } as unknown as Animation;
  };
});
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The Global fake clock: timers, frames and `performance.now()` move together. */
const fakeTime = () =>
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
    ],
  });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * The sort buttons take a press 100 ms after a card shows (the arming rule); after a thrown
 * answer, 300 ms ("the sort buttons wait for the next card").
 */
const pastFirstArming = () => wait(120);
const copies = () => document.querySelectorAll(".k-swipe-copy");
/** The numbers in a transform: translate x and y, rotate, and scale when there is one. */
function parts(transform: string) {
  const n = (re: RegExp) => Number(re.exec(transform)?.[1] ?? NaN);
  const t = /translate\(([-\d.]+)px(?:,\s*([-\d.]+)px)?\)/.exec(transform);
  return {
    x: Number(t?.[1] ?? NaN),
    y: Number(t?.[2] ?? 0),
    rotate: n(/rotate\(([-\d.]+)deg\)/),
    scale: n(/scale\(([-\d.]+)\)/),
  };
}
/** A press and click on a button, as a pointer gives them. */
function press(button: HTMLElement) {
  fireEvent.pointerDown(button);
  fireEvent.click(button);
}
const sheet = () => document.querySelector(".shell")?.getAttribute("data-inspector");

function setup(url = "/words/sort") {
  const services: AppServices = createMockServices({ latencyMs: 0, native: true });
  const markKnown = vi.spyOn(services, "markKnown");
  const learnNext = vi.spyOn(services, "learnNext");
  const addToAnki = vi.spyOn(services, "addToAnki");
  const history = createMemoryHistory({ initialEntries: [url] });
  const view = render(<App services={services} history={history} />);
  return { services, markKnown, learnNext, addToAnki, history, view, user: userEvent.setup() };
}

const card = () => screen.findByRole("group", { name: /Swipe right/ });
const wordOf = async () => (await card()).querySelector("h2")?.textContent ?? "";
/** The top card with its details loaded (its sentence or meaning shown), focused. */
async function ready(): Promise<void> {
  await waitFor(async () =>
    expect((await card()).querySelector(".word-stack-meaning")?.textContent).not.toBe(""),
  );
  (await card()).focus();
}

/**
 * A pointer event with its own time; jsdom's timeStamp is read-only, so it is defined on the
 * event. The times start at 1000 ms: React reads a zero timeStamp as missing.
 */
function pointer(
  el: Element,
  type: string,
  x: number,
  t: number,
  y = 100,
  pointerType = "mouse",
  // A button is down from the press to the release.
  { button = 0, buttons = type === "pointerup" ? 0 : 1, id = 1 } = {},
) {
  const ev = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button, buttons });
  Object.defineProperty(ev, "pointerId", { value: id });
  Object.defineProperty(ev, "isPrimary", { value: id === 1 });
  Object.defineProperty(ev, "pointerType", { value: pointerType });
  Object.defineProperty(ev, "timeStamp", { value: 1000 + t });
  fireEvent(el, ev);
}
/** A drag of `dx` px in `ms`, in 3 moves, then let go right after the last one. */
function drag(el: Element, dx: number, ms: number) {
  pointer(el, "pointerdown", 100, 0);
  for (let i = 1; i <= 3; i++) pointer(el, "pointermove", 100 + (dx * i) / 3, (ms * i) / 3);
  pointer(el, "pointerup", 100 + dx, ms + 5);
}

describe("the word stack", () => {
  it("keeps I know it when it goes to be saved, not when the save before it is done", async () => {
    const { services, user } = setup();
    const kept: string[] = [];
    services.keepKnown = (word) => {
      kept.push(typeof word === "string" ? word : word.key);
      return () => new Promise(() => undefined);
    };
    const words: string[] = [];
    for (let i = 0; i < 3; i++) {
      await ready();
      words.push(await wordOf());
      await user.keyboard("{ArrowRight}");
      await waitFor(async () => expect(await wordOf()).not.toBe(words[i]));
    }
    // The first save never ends; the last answer still waits for its Undo.
    expect(kept).toHaveLength(2);
  });

  it("opens Your words as cards; → is I know it, saved when the next answer comes", async () => {
    const { markKnown, user } = setup();
    // The set that Words counts: the learner's level.
    expect(await screen.findByRole("radio", { name: /^(A1|A2|B1|B2)$/ })).toBeChecked();
    const first = await wordOf();
    await ready();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("status")).toHaveTextContent(/Marked as known/);
    // Waiting for Undo: nothing saved yet, and the next word is on top.
    expect(markKnown).not.toHaveBeenCalled();
    await waitFor(async () => expect(await wordOf()).not.toBe(first));
    await ready();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(1));
    expect(markKnown.mock.calls[0]![0].key).toBe(first.replace(/^(de|het) /, ""));
  });

  it("a quick 40px flick right is I know it; the same 40px slowly springs back", async () => {
    const { markKnown } = setup();
    const c = await card();
    drag(c, 40, 1000);
    // It springs back to rest, answering nothing.
    expect(parts(c.style.transform).x).toBe(40);
    await waitFor(() => expect(c.style.transform).toBe(""));
    expect(screen.queryByRole("status")).toBeNull();
    drag(c, 40, 30);
    expect(await screen.findByRole("status")).toHaveTextContent(/Marked as known/);
    // Saved when the next answer comes, as before.
    expect(markKnown).not.toHaveBeenCalled();
  });

  it("a quick pull back toward the middle is no answer", async () => {
    setup();
    const c = await card();
    // Slowly 70 px right, then quickly 20 px back, let go at 50 px: past a flick's reach.
    pointer(c, "pointerdown", 100, 0);
    pointer(c, "pointermove", 170, 500);
    pointer(c, "pointermove", 150, 530);
    pointer(c, "pointerup", 150, 535);
    await waitFor(() => expect(c.style.transform).toBe(""));
    expect(copies()).toHaveLength(0);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a fast throw mostly down is no sideways answer", async () => {
    setup();
    const c = await card();
    // Slowly 40 px right, then quickly 5 px right and 60 px down.
    pointer(c, "pointerdown", 100, 0);
    pointer(c, "pointermove", 140, 500);
    pointer(c, "pointermove", 145, 530, 160);
    pointer(c, "pointerup", 145, 535, 160);
    await waitFor(() => expect(c.style.transform).toBe(""));
    expect(copies()).toHaveLength(0);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the card moves by its own transform, translate(x, 0px), not by variables", async () => {
    setup();
    const c = await card();
    pointer(c, "pointerdown", 100, 0);
    pointer(c, "pointermove", 130, 500);
    expect(parts(c.style.transform)).toEqual({ x: 30, y: 0, rotate: 1, scale: NaN });
    expect(c.style.transform).toMatch(/^translate\(30px(, 0px)?\) rotate\(1deg\)$/);
    expect(c.style.getPropertyValue("--drag-x")).toBe("");
  });

  it("a finger that moves 12 px and lets go opens the word; a drag that springs back does not", async () => {
    setup();
    await ready();
    const c = await card();
    // 40 px slowly: the card springs back, and its click opens nothing.
    pointer(c, "pointerdown", 100, 0, 100, "touch");
    pointer(c, "pointermove", 140, 500, 100, "touch");
    pointer(c, "pointerup", 140, 505, 100, "touch");
    fireEvent.click(c);
    await wait(50);
    expect(sheet()).toBe("closed");
    expect(screen.queryByRole("status")).toBeNull();
    // 12 px with a finger is under its 16 px: still a tap.
    pointer(c, "pointerdown", 100, 1000, 100, "touch");
    pointer(c, "pointermove", 112, 1050, 100, "touch");
    pointer(c, "pointerup", 112, 1060, 100, "touch");
    fireEvent.click(c);
    await waitFor(() => expect(sheet()).toBe("open"));
    // No answer: the only status is the word card's own line.
    expect(screen.queryByText(/^(Marked as known|Kept for learning)/)).toBeNull();
  });

  it("the play button on the card plays and does not open the word", async () => {
    setup();
    await ready();
    const play = (await card()).querySelector("button")!;
    fireEvent.pointerDown(play);
    fireEvent.pointerUp(play);
    fireEvent.click(play);
    await wait(50);
    expect(sheet()).toBe("closed");
  });

  it("a finger that moves 20 px opens the word when it lets go, and the click after keeps it open", async () => {
    setup();
    await ready();
    const c = await card();
    // Past the finger's 16 px the card is taken; within 24 px of the start it is still a tap.
    pointer(c, "pointerdown", 100, 0, 100, "touch");
    pointer(c, "pointermove", 120, 50, 100, "touch");
    pointer(c, "pointerup", 120, 60, 100, "touch");
    await waitFor(() => expect(sheet()).toBe("open"));
    // No answer: the only status is the word card's own line.
    expect(screen.queryByText(/^(Marked as known|Kept for learning)/)).toBeNull();
    // A browser that still sends the click sends it to the card: it opens nothing more.
    fireEvent.click(c);
    await wait(100);
    expect(sheet()).toBe("open");
  });

  it("a press on the play button does not start a swipe", async () => {
    setup();
    await ready();
    const c = await card();
    const play = c.querySelector("button")!;
    pointer(play, "pointerdown", 100, 0);
    pointer(play, "pointermove", 160, 20);
    pointer(play, "pointermove", 230, 40);
    pointer(play, "pointerup", 230, 45);
    expect(c.style.transform).toBe("");
    expect(c).not.toHaveAttribute("data-lean");
    expect(copies()).toHaveLength(0);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("under reduced motion a button's copy fades where it is in 150 ms, and the next card fades in", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    setup();
    await ready();
    const c = await card();
    await pastFirstArming();
    press(screen.getByRole("button", { name: /I know it/ }));
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
    const copy = copies()[0]!;
    const fade = played.find((p) => p.el === copy)!;
    expect(fade.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(fade.timing).toMatchObject({ duration: 150 });
    // The next card does not move: it fades in.
    const rise = played.find((p) => p.el === c)!;
    expect(rise.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(rise.timing).toMatchObject({ duration: 150 });
    expect(c.style.transform).toBe("");
  });

  it("a card whose button answer could not be saved is simply there again", async () => {
    const { markKnown } = setup();
    markKnown.mockRejectedValue(new Error("offline"));
    await ready();
    const first = await wordOf();
    await pastFirstArming();
    press(screen.getByRole("button", { name: /I know it/ }));
    await waitFor(async () => expect(await wordOf()).not.toBe(first));
    await ready();
    await wait(320);
    // The next answer saves the first, which fails: the first word is back, and does not rise
    // with the rise its next card had begun.
    press(screen.getByRole("button", { name: /I know it/ }));
    await waitFor(() => expect(markKnown).toHaveBeenCalled());
    await waitFor(async () => expect(await wordOf()).toBe(first));
    const c = await card();
    expect(c).not.toHaveAttribute("data-enter");
    expect(c.style.transform).toBe("");
  });

  it("90 px right is I know it; 89 px springs back", async () => {
    setup();
    await ready();
    const c = await card();
    const first = await wordOf();
    drag(c, 89, 1000);
    expect(screen.queryByRole("status")).toBeNull();
    await waitFor(() => expect(c.style.transform).toBe(""));
    expect(await wordOf()).toBe(first);
    drag(c, 90, 1000);
    expect(await screen.findByRole("status")).toHaveTextContent(/Marked as known/);
    expect(screen.getByRole("status")).toHaveTextContent(first.replace(/^(de|het) /, ""));
  });

  it("a mouse let go outside the card: a click on it later sorts nothing", async () => {
    setup();
    await ready();
    const c = await card();
    pointer(c, "pointerdown", 100, 0);
    pointer(document.body, "pointerup", 95, 20);
    pointer(c, "pointermove", 230, 300, 100, "mouse", { buttons: 0 });
    expect(c.style.transform).toBe("");
    pointer(c, "pointerdown", 230, 400);
    pointer(c, "pointerup", 230, 450);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    ["mouse, the right button", "mouse", 2, 2],
    ["mouse, the middle button", "mouse", 1, 4],
    ["pen, its side button", "pen", 2, 2],
  ])("a drag with another button sorts nothing (%s)", async (_, type, button, buttons) => {
    setup();
    await ready();
    const c = await card();
    pointer(c, "pointerdown", 100, 0, 100, type, { button, buttons });
    pointer(c, "pointermove", 230, 300, 100, type, { button: -1, buttons });
    expect(c.style.transform).toBe("");
    pointer(c, "pointerup", 230, 320, 100, type, { button });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a pen that only hovers after a lost release moves nothing; its next drag sorts", async () => {
    setup();
    await ready();
    const c = await card();
    pointer(c, "pointerdown", 100, 0, 100, "pen");
    pointer(c, "pointermove", 230, 300, 100, "pen", { buttons: 0 });
    expect(c.style.transform).toBe("");
    pointer(c, "pointerdown", 100, 400, 100, "pen");
    pointer(c, "pointermove", 230, 900, 100, "pen");
    pointer(c, "pointerup", 230, 905, 100, "pen");
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
  });

  it("a second finger does not take the card from the first", async () => {
    setup();
    await ready();
    const c = await card();
    pointer(c, "pointerdown", 100, 0, 100, "touch");
    pointer(c, "pointermove", 160, 300, 100, "touch");
    pointer(c, "pointerdown", 300, 310, 100, "touch", { id: 2 });
    pointer(c, "pointermove", 100, 400, 100, "touch", { id: 2 });
    pointer(c, "pointerup", 100, 410, 100, "touch", { id: 2 });
    expect(parts(c.style.transform).x).toBe(60);
    expect(screen.queryByRole("status")).toBeNull();
    pointer(c, "pointermove", 220, 700, 100, "touch");
    pointer(c, "pointerup", 220, 705, 100, "touch");
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
  });

  it.each(["contextmenu", "blur"])("a mouse drag cut short by %s sorts nothing", async (kind) => {
    setup();
    await ready();
    const c = await card();
    pointer(c, "pointerdown", 100, 0);
    pointer(c, "pointermove", 230, 300);
    act(() => void window.dispatchEvent(new Event(kind)));
    // The release was lost too: the next thing the card hears is a click.
    pointer(c, "pointerdown", 230, 400);
    pointer(c, "pointerup", 230, 450);
    expect(screen.queryByRole("status")).toBeNull();
    await waitFor(() => expect(c.style.transform).toBe(""));
  });

  it("Undo in the middle of a drag: the word that comes back does not take the swipe", async () => {
    const { user } = setup();
    await ready();
    const first = await wordOf();
    await user.keyboard("{ArrowRight}");
    await waitFor(async () => expect(await wordOf()).not.toBe(first));
    const c = await card();
    pointer(c, "pointerdown", 100, 0);
    pointer(c, "pointermove", 230, 300);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await wordOf()).toBe(first));
    expect(c.style.transform).toBe("");
    pointer(c, "pointerup", 230, 320);
    // Only the word that is back is said.
    expect(screen.getByRole("status").textContent).toBe(first.replace(/^(de|het) /, ""));
    expect(await wordOf()).toBe(first);
  });

  it("three fast swipes sort three words, each once", async () => {
    const { markKnown } = setup();
    await ready();
    const c = await card();
    const words: string[] = [];
    for (let n = 0; n < 3; n++) {
      words.push(await wordOf());
      pointer(c, "pointerdown", 100, n * 60, 100, "touch");
      pointer(c, "pointermove", 170, n * 60 + 20, 100, "touch");
      pointer(c, "pointermove", 230, n * 60 + 40, 100, "touch");
      pointer(c, "pointerup", 230, n * 60 + 50, 100, "touch");
    }
    expect(new Set(words).size).toBe(3);
    expect(words).not.toContain(await wordOf());
    // The third waits for its Undo; the two before it are saved.
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("status")).toHaveTextContent(words[2]!.replace(/^(de|het) /, ""));
  });

  it("the card tilts one degree per 30 px and has no opacity step when it rises", async () => {
    setup();
    await ready();
    const c = await card();
    pointer(c, "pointerdown", 100, 0);
    pointer(c, "pointermove", 160, 500);
    expect(parts(c.style.transform)).toMatchObject({ x: 60, y: 0, rotate: 2 });
    // The label leans the same way, as far as the card does.
    expect(c).toHaveAttribute("data-lean", "right");
    expect(c.style.getPropertyValue("--lean")).toBe("0.571");
    pointer(c, "pointermove", 220, 520);
    pointer(c, "pointerup", 220, 525);
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
    // The next card (the same element, with the next word) rises from 8 px lower and scale 0.96,
    // at full opacity.
    const next = c;
    expect(next).toHaveAttribute("data-enter");
    expect(parts(next.style.transform)).toEqual({ x: 0, y: 8, rotate: 0, scale: 0.96 });
    expect(next.style.opacity).toBe("");
    await waitFor(() => expect(next).not.toHaveAttribute("data-enter"));
    expect(next.style.transform).toBe("");
    expect(next.style.opacity).toBe("");
  });

  it("the sort buttons wait for the next card", async () => {
    setup();
    await ready();
    const c = await card();
    fakeTime();
    // A swipe left answers Keep learning; the next card rises for 200 ms.
    drag(c, -120, 100);
    expect(screen.getByRole("status")).toHaveTextContent(/Kept for learning/);
    const known = screen.getByRole("button", { name: /I know it/ });
    act(() => void vi.advanceTimersByTime(150));
    press(known);
    expect(screen.getByRole("status")).toHaveTextContent(/Kept for learning/);
    act(() => void vi.advanceTimersByTime(170));
    press(known);
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
  });

  it("the first card's buttons work 100 ms after it shows", async () => {
    fakeTime();
    setup();
    const shown = () => screen.queryByRole("group", { name: /Swipe right/ });
    for (let ms = 0; ms < 5000 && !shown(); ms += 4)
      await act(() => vi.advanceTimersByTimeAsync(4));
    expect(shown()).not.toBeNull();
    const known = screen.getByRole("button", { name: /I know it/ });
    // It showed in the last 4 ms: 46 to 50 ms later is too soon.
    act(() => void vi.advanceTimersByTime(46));
    press(known);
    expect(screen.queryByRole("status")).toBeNull();
    // Nothing was taken, nor is it given later.
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.queryByRole("status")).toBeNull();
    press(known);
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
  });

  it("→ answers at once, without a flight", async () => {
    const { user } = setup();
    await ready();
    const c = await card();
    await user.keyboard("{ArrowRight}");
    expect(copies()).toHaveLength(0);
    expect(played).toHaveLength(0);
    expect(c.style.transform).toBe("");
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
  });

  it("the arrows answer from the whole page, but not from a chip, and a held one once", async () => {
    const { user } = setup();
    await ready();
    await card();
    const first = await wordOf();
    act(() => screen.getByRole("heading", { level: 1 }).focus());
    await user.keyboard("{ArrowRight>3/}");
    await waitFor(async () => expect(await wordOf()).not.toBe(first));
    expect(screen.getByRole("status")).toHaveTextContent(`Marked as known: ${first}`);
    const second = await wordOf();
    act(() => screen.getByRole("radio", { name: "Learning" }).focus());
    await user.keyboard("{ArrowLeft}");
    expect(await wordOf()).toBe(second);
  });

  it("the first card is just there; after a swipe or a button the next rises, after a key it is just there; a new set's first is there", async () => {
    const { user } = setup();
    await ready();
    expect(await card()).not.toHaveAttribute("data-enter");
    const first = await wordOf();
    // A key: nothing flies and the next card is simply there.
    await user.keyboard("{ArrowRight}");
    await waitFor(async () => expect(await wordOf()).not.toBe(first));
    expect(await card()).not.toHaveAttribute("data-enter");
    // A button: the next card rises.
    await ready();
    await pastFirstArming();
    const second = await wordOf();
    await user.click(screen.getByRole("button", { name: /I know it/ }));
    await waitFor(async () => expect(await wordOf()).not.toBe(second));
    expect(await card()).toHaveAttribute("data-enter");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await wordOf()).toBe(second));
    expect(await card()).not.toHaveAttribute("data-enter");
    // A swipe: the next card rises.
    await ready();
    drag(await card(), 120, 100);
    await waitFor(async () => expect(await card()).toHaveAttribute("data-enter"));
    const other = screen
      .getAllByRole("radio")
      .find((r) => r.getAttribute("aria-checked") !== "true")!;
    await user.click(other);
    await waitFor(() => expect(other).toHaveAttribute("aria-checked", "true"));
    expect(await card()).not.toHaveAttribute("data-enter");
  });

  it("a card whose answer could not be saved is just there again, without coming in", async () => {
    const { markKnown, user } = setup();
    markKnown.mockRejectedValue(new Error("offline"));
    await ready();
    const first = await wordOf();
    await user.keyboard("{ArrowRight}");
    await waitFor(async () => expect(await wordOf()).not.toBe(first));
    await ready();
    // The next answer saves the first, which fails: the first word is back on top.
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(markKnown).toHaveBeenCalled());
    await waitFor(async () => expect(await wordOf()).toBe(first));
    expect(await card()).not.toHaveAttribute("data-enter");
  });

  it("a button throws a copy in 200 ms and the next card rises", async () => {
    setup();
    await ready();
    const c = await card();
    const first = await wordOf();
    await pastFirstArming();
    press(screen.getByRole("button", { name: /I know it/ }));
    const risingFrom = c.style.transform;
    // The answer is given at once.
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
    // The copy goes right after the card and flies in 200 ms.
    expect(copies()).toHaveLength(1);
    const copy = copies()[0] as HTMLElement;
    expect(c.nextElementSibling).toBe(copy);
    expect(copy.querySelector("h2")?.textContent).toBe(first);
    expect(copy).toHaveAttribute("aria-hidden", "true");
    expect(copy).not.toHaveAttribute("data-enter");
    const thrown = played.find((p) => p.el === copy)!;
    expect(thrown.timing).toMatchObject({ duration: 200, easing: MOTION.easeOut });
    // The card shows the next word at once, rising.
    expect(await card()).toBe(c);
    expect(c.querySelector("h2")?.textContent).not.toBe(first);
    expect(c).toHaveAttribute("data-enter");
    expect(parts(risingFrom)).toEqual({ x: 0, y: 8, rotate: 0, scale: 0.96 });
    await waitFor(() => expect(copies()).toHaveLength(0));
  });

  it("two answers in a row answer two cards; the first copy lands at once", async () => {
    const { markKnown, view } = setup();
    await ready();
    const first = await wordOf();
    await pastFirstArming();
    press(screen.getByRole("button", { name: /I know it/ }));
    expect(copies()).toHaveLength(1);
    const second = await wordOf();
    expect(second).not.toBe(first);
    // → while the copy still flies: it lands now, and → answers the card now on top.
    fireEvent.keyDown(await card(), { key: "ArrowRight" });
    expect(copies()).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent(second.replace(/^(de|het) /, ""));
    await waitFor(async () => expect(await wordOf()).not.toBe(second));
    view.unmount();
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(2));
    expect(markKnown.mock.calls.map((c) => c[0].key)).toEqual(
      [first, second].map((w) => w.replace(/^(de|het) /, "")),
    );
  });

  it("opens the word's details again after they were closed", async () => {
    const { user } = setup();
    await ready();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(sheet()).toBe("open"));
    const close = () =>
      user.click(
        within(screen.getByRole("complementary", { name: "Inspector" })).getByRole("button", {
          name: "Close",
        }),
      );
    await close();
    await waitFor(() => expect(sheet()).toBe("closed"));
    (await card()).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(sheet()).toBe("open"));
    await close();
    await waitFor(() => expect(sheet()).toBe("closed"));
    await user.pointer([{ keys: "[MouseLeft>]", target: await card() }, { keys: "[/MouseLeft]" }]);
    await waitFor(() => expect(sheet()).toBe("open"));
  });

  it("the buttons carry the arrow of their swipe, hidden from screen readers; no help line", async () => {
    setup();
    await card();
    const keep = screen.getByRole("button", { name: "Learn it" });
    const known = screen.getByRole("button", { name: "I know it" });
    const arrow = (b: HTMLElement) => b.querySelector("svg.swipe-arrow");
    expect(arrow(keep)?.getAttribute("class")).toMatch(/lucide-arrow-left/);
    expect(arrow(known)?.getAttribute("class")).toMatch(/lucide-arrow-right/);
    expect(arrow(keep)).toHaveAttribute("aria-hidden", "true");
    expect(arrow(known)).toHaveAttribute("aria-hidden", "true");
    // The arrow sits on the side its swipe goes: before Learn it, after I know it.
    expect(keep.firstElementChild).toBe(arrow(keep));
    expect(known.lastElementChild).toBe(arrow(known));
    expect(screen.queryByText(/Swipe right if you already know a word/)).toBeNull();
    expect(screen.queryByText(/Tap a word for more/)).toBeNull();
  });

  it("Undo brings the card back and saves nothing", async () => {
    const { markKnown, learnNext, addToAnki, user, view } = setup();
    const first = await wordOf();
    await pastFirstArming();
    await user.click(screen.getByRole("button", { name: /Learn it/ }));
    expect(await screen.findByRole("status")).toHaveTextContent(/Kept for learning/);
    await user.click(screen.getByRole("button", { name: /Undo/ }));
    await waitFor(async () => expect(await wordOf()).toBe(first));
    // Only the word that is back is said.
    expect(screen.getByRole("status").textContent).toBe(first.replace(/^(de|het) /, ""));
    view.unmount();
    expect(learnNext).not.toHaveBeenCalled();
    expect(addToAnki).not.toHaveBeenCalled();
    expect(markKnown).not.toHaveBeenCalled();
  });

  it("leaving the page saves the waiting answer", async () => {
    const { learnNext, addToAnki, user, view } = setup();
    await card();
    await pastFirstArming();
    await user.click(screen.getByRole("button", { name: /Learn it/ }));
    await screen.findByRole("status");
    view.unmount();
    await waitFor(() => expect(addToAnki.mock.calls.length + learnNext.mock.calls.length).toBe(2));
  });

  it("leaving the page right after a thrown answer saves it once", async () => {
    const { markKnown, view } = setup();
    const first = await wordOf();
    await ready();
    await pastFirstArming();
    press(screen.getByRole("button", { name: /I know it/ }));
    expect(copies()).toHaveLength(1);
    view.unmount();
    expect(copies()).toHaveLength(0);
    await waitFor(() => expect(markKnown).toHaveBeenCalledOnce());
    expect(markKnown.mock.calls[0]![0].key).toBe(first.replace(/^(de|het) /, ""));
    await wait(400);
    expect(markKnown).toHaveBeenCalledOnce();
  });

  it("the search icon opens the list with its search field ready", async () => {
    const { history, user } = setup();
    await user.click(await screen.findByRole("button", { name: "Find a word" }));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    expect(await screen.findByRole("searchbox")).toHaveFocus();
  });

  it("Find a word opens the whole list, without the stack's level filter", async () => {
    const { history, user } = setup("/words/all?layout=cards&level=3");
    await user.click(await screen.findByRole("button", { name: "Find a word" }));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    expect(history.location.search).not.toContain("level");
  });
});

describe("a meaning met while reading, in the stack", () => {
  const sentence = "Ze zit op de bank in het park.";
  async function meaningSetup() {
    const services: AppServices = createMockServices({ latencyMs: 0, native: true });
    services.wordsToDecide = async () => [
      {
        key: "bank~bench",
        state: "unknown",
        pKnown: 0,
        source: "app",
        decks: [],
        lookups: 0,
        noteIds: [],
        gloss: "bench, sofa",
        sentence,
      },
    ];
    const base = await services.inspectWord("boek");
    services.inspectWord = async (key) => ({
      ...base,
      key,
      lemma: "bank",
      state: "unknown",
      anki: { ...base.anki, status: "absent", noteIds: [], cardIds: [] },
      glosses: ["money bank", "bench, sofa"],
      sentence: "",
      sentenceHighlight: [0, 0],
    });
    const markKnown = vi.spyOn(services, "markKnown");
    const addToAnki = vi.spyOn(services, "addToAnki");
    const history = createMemoryHistory({ initialEntries: ["/words/sort?pile=reading"] });
    const view = render(<App services={services} history={history} />);
    await ready();
    return { markKnown, addToAnki, view, user: userEvent.setup() };
  }

  it("I know it acts on the meaning's key with the sentence it was met in", async () => {
    const { markKnown, view, user } = await meaningSetup();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("status")).toHaveTextContent(/^Marked as known: bank$/);
    view.unmount();
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(1));
    expect(markKnown.mock.calls[0]![0]).toMatchObject({ key: "bank~bench", sentence });
  });

  it("Learn it adds the meaning's own card with that sentence", async () => {
    const { addToAnki, view, user } = await meaningSetup();
    await pastFirstArming();
    await user.click(screen.getByRole("button", { name: /Learn it/ }));
    await screen.findByRole("status");
    view.unmount();
    await waitFor(() => expect(addToAnki).toHaveBeenCalledTimes(1));
    expect(addToAnki.mock.calls[0]![0]).toMatchObject({ key: "bank~bench", sentence });
    expect(addToAnki.mock.calls[0]![0].glosses[0]).toBe("bench, sofa");
  });
});

describe("saveAnswer", () => {
  const entry = (status: InspectorEntry["anki"]["status"]) =>
    ({ key: "fiets", anki: { status, noteIds: [1], cardIds: [2] } }) as InspectorEntry;
  const services = () => {
    const s = createMockServices({ latencyMs: 0 });
    return {
      ...s,
      markKnown: vi.fn(async () => ({})),
      learnNext: vi.fn(async () => ({ deck: "d" })),
      addToAnki: vi.fn(async () => ({ noteId: 1, deck: "d" })),
      inspectWord: vi.fn(async () => entry("new")),
    } satisfies AppServices;
  };

  it("I know it is the word sheet's mark known, with the chosen deck", async () => {
    const s = services();
    await saveAnswer(s, entry("review"), "known", "Mijn woorden");
    expect(s.markKnown).toHaveBeenCalledWith(entry("review"), { deck: "Mijn woorden" });
  });

  it("Keep learning: Learn next for a new card; add first without one; nothing while learning", async () => {
    const s = services();
    await saveAnswer(s, entry("new"), "learn", undefined);
    expect(s.learnNext).toHaveBeenCalledTimes(1);
    await saveAnswer(s, entry("absent"), "learn", undefined);
    expect(s.addToAnki).toHaveBeenCalledTimes(1);
    expect(s.learnNext).toHaveBeenCalledTimes(2);
    await saveAnswer(s, entry("learning"), "learn", undefined);
    await saveAnswer(s, entry("review"), "learn", undefined);
    expect(s.learnNext).toHaveBeenCalledTimes(2);
    expect(s.markKnown).not.toHaveBeenCalled();
  });
});

describe("the word stack's first set and order", () => {
  it("with nothing met while reading yet, opens on the current starter level", async () => {
    const services: AppServices = {
      ...createMockServices({ latencyMs: 0, native: true }),
      wordsToDecide: async () => [],
      // With words in Anki there are no words to sort at a level.
      wordsGoal: async () => null,
    };
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/words/sort"] })}
      />,
    );
    await screen.findByRole("button", { name: /^Levels ?(A1|A2|B1|B2) [\d,]+ to [\d,]+$/ });
    expect(screen.getByRole("radio", { name: "Met while reading" })).not.toBeChecked();
  });

  it("New is most common first (starter rank), not alphabetical", async () => {
    const index = await loadStarterIndex();
    const byRank = [...index.rank.entries()].sort((a, b) => a[1] - b[1]);
    const common = byRank[3]![0];
    const rarer = byRank[400]![0];
    const base = createMockServices({ latencyMs: 0, native: true });
    const words: AppServices["words"] = async (opts = {}) =>
      opts.state === "unknown"
        ? [
            { key: "zzz-niet-in-de-lijst", state: "unknown" },
            { key: rarer, state: "unknown" },
            { key: common, state: "unknown" },
          ].map((w) => ({ ...w, gloss: "" }) as Awaited<ReturnType<AppServices["words"]>>[number])
        : opts.state === "seen"
          ? []
          : base.words(opts);
    render(
      <App
        services={{ ...base, words }}
        history={createMemoryHistory({ initialEntries: ["/words/sort"] })}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "New" }));
    await waitFor(async () => expect(await wordOf()).toMatch(new RegExp(`${common}$`)));
  });
});

describe("the word stack's words left", () => {
  it("stays down after a saved answer until the level's counts come back with it", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    // The level's counts read every starter word; they can be held back.
    let hold: Promise<void> | null = null;
    let release = () => {};
    let synced = false;
    const services: AppServices = {
      ...base,
      words: async (opts = {}) => {
        if (hold && (opts.keys?.length ?? 0) > 1000) await hold;
        return base.words(opts);
      },
      autoSync: async (why) => why === "focus" && synced,
    };
    const markKnown = vi.spyOn(services, "markKnown");
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/words/sort"] })}
      />,
    );
    const user = userEvent.setup();
    left.length = 0;
    await user.click(await screen.findByRole("button", { name: "Levels" }));
    await user.click(await screen.findByRole("button", { name: /^A1 1 to 500 / }));
    await waitFor(() => expect(left.length).toBeGreaterThan(0));
    const start = left.at(-1)!;
    await ready();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(left.at(-1)).toBe(start - 1));
    await ready();
    left.length = 0;
    hold = new Promise((done) => (release = done));
    // Keep learning saves the first answer at once; its counts are asked for again.
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    // A sync comes in meanwhile and asks for every count again: the save is done before they are.
    synced = true;
    act(() => {
      dispatchEvent(new Event("focus"));
    });
    await new Promise((r) => setTimeout(r, 200));
    hold = null;
    release();
    await new Promise((r) => setTimeout(r, 200));
    // One word fewer for each answer, never back up for a moment.
    for (const n of left) expect(n).toBeLessThanOrEqual(start - 2);
    expect(left.at(-1) ?? start - 2).toBe(start - 2);
  });

  it("does not go down and up for a word that counts as known already", async () => {
    // Its card is still learning, but it was right on two days.
    const base = createMockServices({ latencyMs: 0, native: true });
    const { rank } = await loadStarterIndex();
    const [word] = (await base.words({ state: "learning", limit: 1000 })).filter(
      (w) => (rank.get(w.key) ?? 9999) <= 500,
    );
    const services: AppServices = {
      ...base,
      words: async (opts = {}) =>
        (await base.words(opts)).map((w) =>
          // More cards than this one.
          w.state === "known" ? { ...w, state: "learning" as const } : w,
        ),
      wordRungs: async () => [
        ...(await base.wordRungs()).filter((r) => r.key !== word!.key),
        { key: word!.key, rank: rank.get(word!.key)!, credit: 1, use: false },
      ],
    };
    const markKnown = vi.spyOn(services, "markKnown");
    left.length = 0;
    const view = render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/words/all?layout=cards&level=1"] })}
      />,
    );
    await waitFor(() => expect(left.length).toBeGreaterThan(0));
    const start = left.at(-1)!;
    await ready();
    const user = userEvent.setup();
    // Keep learning goes on to its card and changes no number.
    let gone = 0;
    while ((await card()).querySelector("h2")!.textContent!.split(" ").at(-1) !== word!.key) {
      await user.keyboard("{ArrowLeft}");
      await ready();
      if (++gone > 60) throw new Error("the word is not in the pile");
    }
    // One word fewer for each answer.
    await waitFor(() => expect(left.at(-1)).toBe(start - gone));
    left.length = 0;
    await user.keyboard("{ArrowRight}");
    await screen.findByText(/Marked as known/);
    await wait(50);
    view.unmount();
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(1));
    expect(left.length).toBeGreaterThan(0);
    for (const n of left) expect(n).toBeLessThanOrEqual(start - gone);
    expect(left.at(-1)).toBe(start - gone - 1);
  });

  it("goes by the words of its own level only", async () => {
    // The first word met while reading is not in this level.
    const { user } = setup("/words/all?layout=cards&level=9");
    left.length = 0;
    await waitFor(() => expect(left.length).toBeGreaterThan(0));
    const start = left.at(-1)!;
    const menu = () => screen.getByRole("button", { name: /^Levels/ });
    const level = menu().textContent!.slice("Levels".length);
    await user.click(screen.getByRole("radio", { name: "Met while reading" }));
    await ready();
    await user.keyboard("{ArrowRight}");
    await screen.findByText(/Marked as known/);
    left.length = 0;
    await user.click(menu());
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${level} `) }));
    await waitFor(() => expect(left.length).toBeGreaterThan(0));
    expect(new Set(left)).toEqual(new Set([start]));
  });
});
