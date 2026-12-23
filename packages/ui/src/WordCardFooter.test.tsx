import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WordInspector } from "./WordInspector.js";
import { entry } from "./test-wordCard.js";
import { WordCardFooter } from "./WordCardFooter.js";
import { wordCardState } from "./wordCardState.js";
import type { InspectorEntry } from "@app/core";

/** What the card of 0.4 does, which the new footer keeps (C28, C31). */
describe("today's word card", () => {
  it("a word studied by two meanings has no Learn (C28)", () => {
    const studied = [
      { gloss: "to live", key: "wonen~live", state: "learning" as const },
      { gloss: "to stay", key: "wonen~stay", state: "learning" as const },
    ];
    render(<WordInspector entry={{ ...entry, studiedMeanings: studied }} />);
    expect(screen.getByText("You study “to live” and “to stay”")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Learn/ })).toBeNull();
  });

  it("a word that did not load says why and offers Try again (C31)", async () => {
    const retry = vi.fn();
    render(<WordInspector entry={null} error="Failed to fetch" onRetry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This word didn't load. Failed to fetch");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});

/** Every state the footer has, by name. */
const STATES: Record<string, Partial<Parameters<typeof wordCardState>[0]>> = {
  none: { meaning: "to live", deck: "Core 2k" },
  added: { canUndo: "added" },
  known: { canUndo: "known" },
  learning: {
    entry: {
      ...entry,
      state: "learning",
      anki: { ...entry.anki, status: "review", noteIds: [1], detail: "In review · due in 6 days" },
    },
  },
  ignored: { entry: { ...entry, state: "ignored" } },
  loading: { entry: null },
  failed: { entry: null, error: true },
};
const stateOf = (name: string, busy = false) =>
  wordCardState({
    entry,
    error: false,
    native: true,
    canUndo: null,
    ...STATES[name],
    busy,
  });
const footer = (name: string, key = "wonen", busy = false) => (
  <WordCardFooter state={stateOf(name, busy)} stateKey={key} onAct={() => {}} />
);
const root = (c: HTMLElement) => c.querySelector(".k-card-foot") as HTMLElement;
const popped = (c: HTMLElement) => c.querySelector("[data-pop]")?.textContent;

const lessMotion = (less: boolean) =>
  vi.stubGlobal("matchMedia", () => ({
    matches: less,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe("WordCardFooter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says the state, and each button does its act", async () => {
    const onAct = vi.fn();
    render(<WordCardFooter state={stateOf("none")} stateKey="wonen" onAct={onAct} />);
    expect(screen.getByRole("status")).toHaveTextContent("Not in your words");
    await userEvent.click(screen.getByRole("button", { name: "Learn “to live”" }));
    await userEvent.click(screen.getByRole("button", { name: "I know it" }));
    expect(onAct.mock.calls).toEqual([["add"], ["know"]]);
    expect(screen.getByText("New cards go to Core 2k")).toBeInTheDocument();
  });

  it("the picker of the deck takes the place of the line about it", () => {
    const deck = <button type="button">Core 2k</button>;
    const { rerender } = render(
      <WordCardFooter state={stateOf("none")} stateKey="wonen" onAct={() => {}} deck={deck} />,
    );
    expect(screen.getByRole("button", { name: "Core 2k" })).toBeInTheDocument();
    expect(screen.queryByText("New cards go to Core 2k")).toBeNull();
    // No new card to make, so no deck to choose.
    rerender(
      <WordCardFooter state={stateOf("learning")} stateKey="wonen" onAct={() => {}} deck={deck} />,
    );
    expect(screen.queryByRole("button", { name: "Core 2k" })).toBeNull();
  });

  it("the footer's height is the same in every state", () => {
    // jsdom lays nothing out: the same hidden shapes share the one cell with every state.
    const shapes = Object.keys(STATES).map((name) => {
      const { container, unmount } = render(footer(name));
      const held = [...container.querySelectorAll(".k-card-foot > [aria-hidden]")].map(
        (el) => el.outerHTML,
      );
      unmount();
      return held.join("");
    });
    expect(shapes[0]).not.toBe("");
    expect(new Set(shapes).size).toBe(1);
  });

  it("busy turns the buttons off and says so", () => {
    const { container, rerender } = render(footer("none", "wonen", true));
    expect(root(container)).toHaveAttribute("aria-busy", "true");
    for (const b of screen.getAllByRole("button")) expect(b).toBeDisabled();
    rerender(footer("none"));
    expect(root(container)).not.toHaveAttribute("aria-busy");
    for (const b of screen.getAllByRole("button")) expect(b).toBeEnabled();
  });

  it("one live line carries every state, so a new one is read once", () => {
    const { rerender } = render(footer("none"));
    const line = screen.getByRole("status");
    rerender(footer("added"));
    expect(screen.getAllByRole("status")).toEqual([line]);
    expect(line).toHaveTextContent("Added, new card");
  });

  it("the state word pops when the same word changes its state", () => {
    const { container, rerender } = render(footer("loading"));
    expect(popped(container)).toBeUndefined();
    // Loading ends, which is not a change of the word.
    rerender(footer("learning"));
    expect(popped(container)).toBeUndefined();
    rerender(footer("known"));
    expect(popped(container)).toBe("Known");
    // Another word: its state is not a change.
    rerender(footer("added", "huis"));
    expect(popped(container)).toBeUndefined();
    rerender(footer("known", "huis"));
    expect(popped(container)).toBe("Known");
    // Once played it does not play again.
    fireEvent(
      container.querySelector("[data-pop]") as Element,
      new Event("webkitAnimationEnd", { bubbles: true }),
    );
    expect(popped(container)).toBeUndefined();
  });

  describe("the focus after a press", () => {
    const button = (name: string) => screen.getByRole("button", { name });
    const press = async (name: string) => {
      button(name).focus();
      await userEvent.keyboard("{Enter}");
    };

    it("goes to the first button when the pressed one is taken away", async () => {
      const { rerender } = render(footer("none"));
      await press("Learn “to live”");
      rerender(footer("none", "wonen", true));
      rerender(footer("added"));
      expect(button("Undo")).toHaveFocus();
    });

    it("goes to the first button when Undo goes without a press", async () => {
      const { rerender } = render(footer("added"));
      await userEvent.tab();
      expect(button("Undo")).toHaveFocus();
      rerender(footer("none"));
      expect(button("Learn “to live”")).toHaveFocus();
    });

    it("comes back when the buttons were off for a while and lost it", async () => {
      const { rerender } = render(footer("none"));
      await press("I know it");
      rerender(footer("none", "wonen", true));
      // A browser takes the focus off a button that is turned off.
      (document.activeElement as HTMLElement).blur();
      rerender(footer("none"));
      expect(button("Learn “to live”")).toHaveFocus();
    });

    it("comes back to Try again when the word fails a second time", async () => {
      const { rerender } = render(footer("failed"));
      await press("Try again");
      rerender(footer("failed", "wonen", true));
      (document.activeElement as HTMLElement).blur();
      rerender(footer("loading"));
      rerender(footer("failed"));
      expect(button("Try again")).toHaveFocus();
    });

    it("stays where the person has moved it", async () => {
      const page = (name: string, busy = false) => (
        <>
          <input aria-label="elsewhere" />
          {footer(name, "wonen", busy)}
        </>
      );
      const { rerender } = render(page("none"));
      await press("Learn “to live”");
      rerender(page("none", true));
      screen.getByRole("textbox").focus();
      rerender(page("added"));
      expect(screen.getByRole("textbox")).toHaveFocus();
    });

    it("is not taken back once the person has left, even for nowhere", async () => {
      const page = (name: string, busy = false) => (
        <>
          <p>a paragraph</p>
          {footer(name, "wonen", busy)}
        </>
      );
      const { rerender } = render(page("none"));
      await press("Learn “to live”");
      rerender(page("none", true));
      await userEvent.click(screen.getByText("a paragraph"));
      rerender(page("added"));
      expect(document.body).toHaveFocus();
    });

    it("is not moved without a press, or to another word", async () => {
      const { rerender } = render(footer("none"));
      rerender(footer("added"));
      expect(document.body).toHaveFocus();
      await press("Undo");
      rerender(footer("none", "huis"));
      expect(document.body).toHaveFocus();
    });
  });

  it("no pop for a person with reduced motion", () => {
    lessMotion(true);
    const { container, rerender } = render(footer("learning"));
    rerender(footer("known"));
    expect(popped(container)).toBeUndefined();
  });
});

/**
 * WordInspector.tsx stays as it is for the reader and does not give out its rules, so the two are
 * held against each other: the same word offers the same acts in both.
 */
describe("the footer offers what today's card offers", () => {
  const ACT: [RegExp, string][] = [
    [/^I know it$/, "know"],
    [/^Learn it again$/, "relearn"],
    [/^Unsuspend/, "learn"],
    [/^Stop ignoring$/, "unignore"],
    [/^Follow your practice/, "followPractice"],
    [/^Follow your Anki/, "followAnki"],
  ];
  const statuses = ["absent", "new", "suspended", "learning", "review", "unavailable"] as const;
  const cases = statuses.flatMap((status) =>
    (["unknown", "learning", "known"] as const).flatMap((state) =>
      [false, true].flatMap((markedKnown) =>
        [false, true].flatMap((overridden) =>
          [false, true].map((native) => ({ status, state, markedKnown, overridden, native })),
        ),
      ),
    ),
  );

  it.each(cases)(
    "$status, $state, marked $markedKnown, by hand $overridden, own cards $native",
    ({ state, native, ...anki }) => {
      const e: InspectorEntry = {
        ...entry,
        state,
        anki: {
          ...entry.anki,
          ...anki,
          native,
          noteIds: anki.status === "absent" ? [] : [1],
        },
      };
      const noop = () => {};
      const { container } = render(
        <WordInspector
          entry={e}
          onAddToAnki={noop}
          onLearnNext={noop}
          onMarkKnown={noop}
          onReset={noop}
          onRelearn={noop}
        />,
      );
      const today = [
        ...container.querySelectorAll<HTMLButtonElement>("button:not(.k-inspector-expand)"),
      ].map((b) => {
        const name = b.textContent ?? "";
        const act =
          ACT.find(([re]) => re.test(name))?.[1] ?? (e.anki.noteIds.length ? "learn" : "add");
        return { act, off: b.disabled };
      });
      const now = wordCardState({ entry: e, error: false, native, busy: false, canUndo: null });
      const acts = now.acts.map((a) => ({ act: a.act, off: now.disabled ?? false }));
      // Set by hand and Anki away: the footer keeps only the button that still works. A known
      // word of your own cards needs no Anki and is as today.
      if (anki.status === "unavailable" && anki.overridden && !(native && state === "known"))
        expect(acts).toEqual([{ act: native ? "followPractice" : "followAnki", off: false }]);
      else expect(acts).toEqual(today);
    },
  );
});
