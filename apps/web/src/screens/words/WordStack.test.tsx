import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, InspectorEntry } from "../../services/types.js";
import { saveAnswer } from "./WordStack.js";
import { loadStarterIndex } from "./WordsRoom.js";

/** Every words-left count the stack shows, in order. */
const left = vi.hoisted(() => [] as number[]);
vi.mock("@app/ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("@app/ui")>();
  return {
    ...ui,
    Count: (props: ComponentProps<typeof ui.Count>) => {
      if (props.suffix?.includes(" left in ")) left.push(props.value);
      return ui.Count(props);
    },
  };
});

function setup(url = "/words/all") {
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

/** A pointer event with its own time; jsdom's timeStamp is read-only, so it is defined on the event. */
function pointer(el: Element, type: string, x: number, t: number, y = 100) {
  const ev = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 });
  Object.defineProperty(ev, "pointerId", { value: 1 });
  Object.defineProperty(ev, "timeStamp", { value: t });
  fireEvent(el, ev);
}
/** A drag of `dx` px in `ms`, in 3 moves, then let go right after the last one. */
function drag(el: Element, dx: number, ms: number) {
  pointer(el, "pointerdown", 100, 0);
  for (let i = 1; i <= 3; i++) pointer(el, "pointermove", 100 + (dx * i) / 3, (ms * i) / 3);
  pointer(el, "pointerup", 100 + dx, ms + 5);
}

describe("the word stack", () => {
  it("opens Your words as cards; → is I know it, saved when the next answer comes", async () => {
    const { markKnown, user } = setup();
    expect(await screen.findByRole("radio", { name: "Met while reading" })).toBeChecked();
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
    expect(c.style.transform).toBe("");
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
    expect(c.style.transform).toBe("");
    expect(c).not.toHaveAttribute("data-leaving");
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
    expect(c.style.transform).toBe("");
    expect(c).not.toHaveAttribute("data-leaving");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the card moves by its own transform, not by variables", async () => {
    setup();
    const c = await card();
    pointer(c, "pointerdown", 100, 0);
    pointer(c, "pointermove", 130, 500);
    expect(c.style.transform).toBe("translateX(30px) rotate(1.67deg)");
    expect(c.style.getPropertyValue("--drag-x")).toBe("");
  });

  it("→ answers at once, without a flight", async () => {
    const { user } = setup();
    await ready();
    const c = await card();
    await user.keyboard("{ArrowRight}");
    expect(c).not.toHaveAttribute("data-leaving");
    expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
  });

  it("the first card is just there; the card after an answer comes in; a new set's first is there", async () => {
    const { user } = setup();
    await ready();
    expect(await card()).not.toHaveAttribute("data-enter");
    const first = await wordOf();
    await user.keyboard("{ArrowRight}");
    await waitFor(async () => expect(await wordOf()).not.toBe(first));
    expect(await card()).toHaveAttribute("data-enter");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await wordOf()).toBe(first));
    expect(await card()).not.toHaveAttribute("data-enter");
    (await card()).focus();
    await user.keyboard("{ArrowRight}");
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

  it("a button flies the card in --dur from where it is", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    try {
      setup();
      const c = await card();
      await ready();
      act(() => screen.getByRole("button", { name: /I know it/ }).click());
      expect(c).toHaveAttribute("data-leaving", "known");
      expect(screen.queryByRole("status")).toBeNull();
      act(() => vi.advanceTimersByTime(200));
      expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a second answer during the flight lands the flying card now, answered once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { markKnown } = setup();
      const first = await wordOf();
      await ready();
      const c = await card();
      act(() => screen.getByRole("button", { name: /I know it/ }).click());
      // → 50 ms into the flight: the flying card lands now; the next card waits for its own answer.
      act(() => vi.advanceTimersByTime(50));
      act(() => {
        fireEvent.keyDown(c, { key: "ArrowRight" });
      });
      expect(screen.getByRole("status")).toHaveTextContent(/Marked as known/);
      await waitFor(async () => expect(await wordOf()).not.toBe(first));
      act(() => vi.advanceTimersByTime(500));
      expect(markKnown).not.toHaveBeenCalled();
      expect(await card()).not.toHaveAttribute("data-leaving");
      // Undo brings back the first card: it was the only answer.
      act(() => screen.getByRole("button", { name: /Undo/ }).click());
      await waitFor(async () => expect(await wordOf()).toBe(first));
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the word's details again after they were closed", async () => {
    const { user } = setup();
    await ready();
    const sheet = () => document.querySelector(".shell")?.getAttribute("data-inspector");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(sheet()).toBe("open"));
    const close = () => user.click(screen.getByRole("button", { name: /Close the word panel/ }));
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
    const keep = screen.getByRole("button", { name: "Keep learning" });
    const known = screen.getByRole("button", { name: "I know it" });
    const arrow = (b: HTMLElement) => b.querySelector("svg.swipe-arrow");
    expect(arrow(keep)?.getAttribute("class")).toMatch(/lucide-arrow-left/);
    expect(arrow(known)?.getAttribute("class")).toMatch(/lucide-arrow-right/);
    expect(arrow(keep)).toHaveAttribute("aria-hidden", "true");
    expect(arrow(known)).toHaveAttribute("aria-hidden", "true");
    // The arrow sits on the side its swipe goes: before Keep learning, after I know it.
    expect(keep.firstElementChild).toBe(arrow(keep));
    expect(known.lastElementChild).toBe(arrow(known));
    expect(screen.queryByText(/Swipe right if you already know a word/)).toBeNull();
    expect(screen.queryByText(/Tap a word for more/)).toBeNull();
  });

  it("Undo brings the card back and saves nothing", async () => {
    const { markKnown, learnNext, addToAnki, user, view } = setup();
    const first = await wordOf();
    await user.click(screen.getByRole("button", { name: /Keep learning/ }));
    expect(await screen.findByRole("status")).toHaveTextContent(/Kept for learning/);
    await user.click(screen.getByRole("button", { name: /Undo/ }));
    await waitFor(async () => expect(await wordOf()).toBe(first));
    expect(screen.queryByRole("status")).toBeNull();
    view.unmount();
    expect(learnNext).not.toHaveBeenCalled();
    expect(addToAnki).not.toHaveBeenCalled();
    expect(markKnown).not.toHaveBeenCalled();
  });

  it("leaving the page saves the waiting answer", async () => {
    const { learnNext, addToAnki, user, view } = setup();
    await card();
    await user.click(screen.getByRole("button", { name: /Keep learning/ }));
    await screen.findByRole("status");
    view.unmount();
    await waitFor(() => expect(addToAnki.mock.calls.length + learnNext.mock.calls.length).toBe(2));
  });

  it("leaving the page while a card flies saves its answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { markKnown, view } = setup();
      const first = await wordOf();
      await ready();
      act(() => screen.getByRole("button", { name: /I know it/ }).click());
      // 50 ms into the 200 ms flight.
      act(() => vi.advanceTimersByTime(50));
      view.unmount();
      await waitFor(() => expect(markKnown).toHaveBeenCalledOnce());
      expect(markKnown.mock.calls[0]![0].key).toBe(first.replace(/^(de|het) /, ""));
    } finally {
      vi.useRealTimers();
    }
  });

  it("the search icon opens the list with its search field ready", async () => {
    const { history, user } = setup();
    await user.click(await screen.findByRole("button", { name: "Find a word" }));
    // The phone has no list layout: Find a word opens the list as a search.
    await waitFor(() => expect(history.location.search).toContain("layout=search"));
    expect(await screen.findByLabelText("Search")).toHaveFocus();
  });

  it("Find a word opens the whole list, without the stack's level filter", async () => {
    const { history, user } = setup("/words/all?layout=cards&level=3");
    await user.click(await screen.findByRole("button", { name: "Find a word" }));
    await waitFor(() => expect(history.location.search).toContain("layout=search"));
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
    const history = createMemoryHistory({ initialEntries: ["/words/all"] });
    const view = render(<App services={services} history={history} />);
    await ready();
    return { markKnown, addToAnki, view, user: userEvent.setup() };
  }

  it("I know it acts on the meaning's key with the sentence it was met in", async () => {
    const { markKnown, view, user } = await meaningSetup();
    await user.keyboard("{ArrowRight}");
    await screen.findByRole("status");
    view.unmount();
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(1));
    expect(markKnown.mock.calls[0]![0]).toMatchObject({ key: "bank~bench", sentence });
  });

  it("Keep learning adds the meaning's own card with that sentence", async () => {
    const { addToAnki, view, user } = await meaningSetup();
    await user.click(screen.getByRole("button", { name: /Keep learning/ }));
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
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/words/all"] })} />,
    );
    const level = await screen.findByRole("radio", {
      name: /^(A1|A2|B1|B2) · \d+–\d+$/,
      checked: true,
    });
    expect(screen.getByRole("radio", { name: "Met while reading" })).not.toBeChecked();
    const summary = await screen.findByLabelText("Where you are");
    // The strip names the same band ("A1 · 0 of 500 known").
    await waitFor(() => expect(summary).toHaveTextContent(level.textContent!.split(" · ")[0]!));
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
        history={createMemoryHistory({ initialEntries: ["/words/all"] })}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "New" }));
    await waitFor(async () => expect(await wordOf()).toMatch(new RegExp(`${common}$`)));
  });

  it("the header follows a saved answer and says known once", async () => {
    const { user } = setup();
    const summary = await screen.findByLabelText("Where you are");
    await waitFor(() => expect(summary).toHaveTextContent(/of [\d,]+ known/));
    expect(summary.textContent!.match(/known/g)).toHaveLength(1);
    const before = summary.textContent;
    await ready();
    await user.keyboard("{ArrowRight}");
    await ready();
    // The next answer saves the first at once; then the header is asked again.
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(summary.textContent).not.toBe(before));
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
      <App services={services} history={createMemoryHistory({ initialEntries: ["/words/all"] })} />,
    );
    const user = userEvent.setup();
    left.length = 0;
    await user.click(await screen.findByRole("radio", { name: "A1 · 1–500" }));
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
    // One word fewer the whole time, never back up for a moment.
    expect(left).not.toContain(start);
    expect(left.at(-1)).toBe(start - 1);
  });
});
