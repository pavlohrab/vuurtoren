import type { InspectorEntry } from "@app/core";
import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { entry as wonen } from "./test-wordCard.js";
import { type CardTab, WordCard, type WordCardProps, WordCardSentence } from "./WordCard.js";
import { WordCardFooter } from "./WordCardFooter.js";
import { WordCardSheet } from "./WordCardSheet.js";
import { wordCardState } from "./wordCardState.js";

type SpringOpts = { velocity: number; onUpdate(v: number): void; onComplete(): void };
type Run = { from: number; to: number; opts: SpringOpts; stop: ReturnType<typeof vi.fn> };
const springs = vi.hoisted(() => [] as Run[]);
vi.mock("motion", () => ({
  animate: (from: number, to: number, opts: SpringOpts) => {
    const run = { from, to, opts, stop: vi.fn() };
    springs.push(run);
    return { stop: run.stop };
  },
}));

const PEEK = 400;
const FULL = 800;
const WIDTH = 400;
/** The tabs over the panes. */
const TABS = 60;

const proto = HTMLElement.prototype;
const was = {
  offsetHeight: Object.getOwnPropertyDescriptor(proto, "offsetHeight")!,
  offsetTop: Object.getOwnPropertyDescriptor(proto, "offsetTop")!,
  clientWidth: Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!,
};
beforeEach(() => {
  springs.length = 0;
  // jsdom lays nothing out.
  Object.defineProperty(proto, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.classList.contains("k-sheet")) return 0;
      return this.dataset["size"] === "peek" && !this.hasAttribute("data-moving") ? PEEK : FULL;
    },
  });
  Object.defineProperty(proto, "offsetTop", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("k-wc-view") ? TABS : 0;
    },
  });
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => WIDTH });
  vi.stubGlobal("innerWidth", WIDTH);
});
afterEach(() => {
  Object.defineProperty(proto, "offsetHeight", was.offsetHeight);
  Object.defineProperty(proto, "offsetTop", was.offsetTop);
  Object.defineProperty(Element.prototype, "clientWidth", was.clientWidth);
  vi.unstubAllGlobals();
});

const huis: InspectorEntry = {
  ...wonen,
  surface: "huis",
  lemma: "huis",
  key: "huis",
  article: "het",
};
const ENTRIES: Record<string, InspectorEntry> = { woont: wonen, huis };

const mounted = vi.fn();
function Mounts({ what }: { what: string }) {
  useState(() => mounted(what));
  return <p>{what}</p>;
}
/** What the caller puts in the card for an entry. */
const parts = (entry: InspectorEntry | null, onTab: (t: CardTab) => void) => {
  const of = entry?.lemma ?? "nothing";
  return {
    play: <button type="button">Play {of}</button>,
    peek: (
      <>
        <p>Meaning of {of}</p>
        <WordCardSentence
          sentence={`Zin met ${of}.`}
          highlight={[8, 8 + of.length]}
          english={`Sentence with ${of}`}
          onOpen={() => onTab("sentence")}
        />
      </>
    ),
    word: <Mounts what={`Forms of ${of}`} />,
    sentence: <Mounts what={`Structure of ${of}`} />,
    yours: <Mounts what={`Reviews of ${of}`} />,
    footer: (
      <WordCardFooter
        state={wordCardState({ entry, error: null, native: true, busy: false, canUndo: null })}
        stateKey={of}
        onAct={() => {}}
      />
    ),
  };
};

/**
 * A text of two words that open the card. `late`: the entry it has, whatever the word, and
 * `lateFor` the word it asked for it with.
 */
function Page({
  late,
  lateFor = "woont",
  more,
}: {
  late?: InspectorEntry | null;
  lateFor?: string;
  more?: Partial<WordCardProps>;
}) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("woont");
  const [tab, setTab] = useState<CardTab>("word");
  const entry = late === undefined ? ENTRIES[word]! : late;
  return (
    <main>
      {["woont", "huis"].map((w) => (
        <button
          key={w}
          type="button"
          onClick={() => {
            setWord(w);
            setTab("word");
            setOpen(true);
          }}
        >
          {w}
        </button>
      ))}
      <WordCardSheet open={open} onOpenChange={setOpen}>
        {(size) => (
          <WordCard
            as="sheet"
            atPeek={size === "peek"}
            entry={entry}
            entryFor={late === undefined ? word : lateFor}
            wordId={word}
            tab={tab}
            onTab={setTab}
            onClose={() => setOpen(false)}
            {...parts(entry, setTab)}
            {...more}
          />
        )}
      </WordCardSheet>
    </main>
  );
}

const card = () => screen.getByRole("dialog", { hidden: true });
const tall = (el: Element, px: number) =>
  Object.defineProperty(el, "offsetHeight", { configurable: true, value: px });
const button = (name: string | RegExp) => screen.getByRole("button", { name, hidden: true });
const tabOf = (name: string) => screen.getByRole("tab", { name, hidden: true });
const chosen = () =>
  screen.getAllByRole("tab", { hidden: true }).find((t) => t.ariaSelected === "true")
    ?.textContent ?? document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const track = () => document.querySelector<HTMLElement>(".k-wc-track")!;
const foot = () => document.querySelector<HTMLElement>(".k-wc-foot")!;
const inert = (el: Element) => el.closest("[inert]") !== null;

/** Every spring that still runs arrives. */
const settle = async () => {
  for (let i = 0; i < 3; i++)
    await act(async () => {
      for (const s of springs.splice(0)) {
        if (s.stop.mock.calls.length) continue;
        s.opts.onUpdate(s.to);
        s.opts.onComplete();
      }
    });
};
/** The browser has nothing to do, once for each part that waits for that. */
const waiting = new Map<number, () => void>();
const idle = async () => {
  while (waiting.size)
    await act(async () => {
      const now = [...waiting.values()];
      waiting.clear();
      for (const then of now) then();
    });
};
let idleId = 0;
// Not stubs: a card unmounts after those are gone.
Object.assign(globalThis, {
  requestIdleCallback: (then: () => void) => (waiting.set(++idleId, then), idleId),
  cancelIdleCallback: (id: number) => waiting.delete(id),
});
beforeEach(() => waiting.clear());
async function atPeek(p: Parameters<typeof Page>[0] = {}) {
  const user = userEvent.setup();
  const r = render(<Page {...p} />);
  await user.click(button("woont"));
  await settle();
  return { user, ...r };
}
async function atFull(p: Parameters<typeof Page>[0] = {}) {
  const r = await atPeek(p);
  await r.user.click(button("Word details"));
  await settle();
  await idle();
  return r;
}

type Kind = "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel";
let now = 5000;
function fire(kind: Kind, x: number, y: number, type = "touch", el: Element = track()) {
  const ev = createEvent[kind](el, {
    pointerId: 1,
    pointerType: type,
    isPrimary: true,
    buttons: kind === "pointerUp" ? 0 : 1,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(ev, "timeStamp", { value: now });
  act(() => void fireEvent(el, ev));
}
/** A finger goes through the points, `ms` between two of them; with `hold` it stays down. */
function drag(pts: [number, number][], o: { type?: string; ms?: number; hold?: boolean } = {}) {
  const [first, ...rest] = pts;
  fire("pointerDown", ...first!, o.type);
  for (const p of rest) {
    now += o.ms ?? 40;
    fire("pointerMove", ...p, o.type);
  }
  if (!o.hold) fire("pointerUp", ...pts.at(-1)!, o.type);
}

describe("the sheet", () => {
  it("is named by its word and leaves the text live at the peek", async () => {
    await atPeek();
    expect(card()).toHaveAccessibleName("wonen");
    expect(card()).not.toHaveAttribute("aria-modal");
    expect(inert(button("huis"))).toBe(false);
    expect(card().style.getPropertyValue("--sheet-peek")).toBe("var(--card-peek)");
    expect(card().style.getPropertyValue("--sheet-full")).toBe("calc(100dvh - 44px)");
  });
  it("is as much taller at the peek as what stands under the sentence", async () => {
    await atPeek({
      more: { peek: <div data-wc-after ref={(el) => void (el && tall(el, 100))} />, atPeek: true },
    });
    expect(card().style.getPropertyValue("--sheet-peek")).toBe(
      "min(calc(var(--card-peek) + 100px), 78dvh)",
    );
  });
  it("moves to the height of the next word, with its content as at the peek", async () => {
    // As the CSS of the peek has it: 100 px more for what stands under the sentence.
    Object.defineProperty(proto, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.hasAttribute("data-wc-after")) return 100;
        if (!this.classList.contains("k-sheet")) return 0;
        if (this.dataset["size"] !== "peek" || this.hasAttribute("data-moving")) return FULL;
        return this.style.getPropertyValue("--sheet-peek").includes("100px") ? PEEK + 100 : PEEK;
      },
    });
    const y = () => Number(/-?[\d.]+/.exec(card().style.transform)?.[0]);
    const { user, rerender } = await atPeek();
    const more = { peek: <div data-wc-after /> };
    rerender(<Page more={more} />);
    expect(card()).toHaveAttribute("data-moving");
    expect(y()).toBe(FULL - PEEK);
    expect(springs.at(-1)).toMatchObject({ to: FULL - PEEK - 100 });
    await settle();
    expect(card()).not.toHaveAttribute("data-moving");
    rerender(<Page />);
    await user.click(button("huis"));
    expect(springs.at(-1)).toMatchObject({ from: FULL - PEEK - 100, to: FULL - PEEK });
    act(() => springs.at(-1)!.opts.onUpdate(FULL - PEEK - 50));
    // The tabs do not show, and the foot stands at the bottom of the screen.
    expect(document.querySelector(".k-wc")).not.toHaveAttribute("data-up");
    expect(document.querySelector<HTMLElement>(".k-wc-tabs")!.style.opacity).toBe("0");
    expect(foot().style.transform).toBe(`translateY(-${FULL - PEEK - 50}px)`);
  });
  it("Word details opens the card all the way", async () => {
    const { user } = await atPeek();
    await user.click(button("Word details"));
    expect(card()).toHaveAttribute("data-size", "full");
    expect(card()).toHaveAttribute("aria-modal", "true");
    // The button is gone: the focus is on the tab, which a screen reader says.
    expect(tabOf("Word")).toHaveFocus();
  });
  it("a tap on the sentence opens it on its tab, all the way", async () => {
    const { user } = await atPeek();
    await user.click(button(/Open the Sentence tab/));
    expect(chosen()).toBe("Sentence");
    expect(card()).toHaveAttribute("data-size", "full");
    expect(tabOf("Sentence")).toHaveFocus();
  });
  it("Esc closes it and the word has the focus", async () => {
    const { user } = await atFull();
    await user.keyboard("{Escape}");
    expect(card()).toHaveAttribute("data-state", "closed");
    expect(button("woont")).toHaveFocus();
  });
  it("after a second word at the peek, the focus goes back to the second", async () => {
    const { user } = await atPeek();
    await user.click(button("huis"));
    await user.click(button("Word details"));
    await settle();
    await user.keyboard("{Escape}");
    expect(button("huis")).toHaveFocus();
  });
  it("Close is beside the word and closes it", async () => {
    const { user } = await atPeek();
    await user.click(button("Close"));
    expect(card()).toHaveAttribute("data-state", "closed");
  });
  it("a word read while it rises is there, and the next one starts with its own", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Page late={null} />);
    await user.click(button("woont"));
    rerender(<Page late={wonen} />);
    expect(card()).toHaveAttribute("data-moving");
    expect(card()).toHaveAccessibleName("wonen");
    await settle();
    await user.keyboard("{Escape}");
    await new Promise((r) => setTimeout(r, 300));
    rerender(<Page />);
    const seen: string[] = [];
    const look = new MutationObserver(() => {
      seen.push(document.querySelector("h2")?.textContent ?? "");
    });
    look.observe(document.body, { childList: true, subtree: true, characterData: true });
    await user.click(button("huis"));
    look.disconnect();
    expect(seen.filter((s) => s.includes("wonen"))).toEqual([]);
    expect(card()).toHaveAccessibleName("het huis");
  });
  it("a word that is there when the page is drawn never shows as loading as the card rises", async () => {
    const said: (string | null | undefined)[] = [];
    function Drawn({ late }: { late: InspectorEntry | null }) {
      useLayoutEffect(() => void said.push(document.querySelector("h2")?.textContent), [late]);
      return null;
    }
    const page = (late: InspectorEntry | null) => (
      <>
        <Page late={late} />
        <Drawn late={late} />
      </>
    );
    const user = userEvent.setup();
    const { rerender } = render(page(null));
    await user.click(button("woont"));
    expect(card()).toHaveAttribute("data-moving");
    rerender(page(wonen));
    expect(said.at(-1)).toBe("wonen");
  });
  it("opened again on its way out, it starts at the peek", async () => {
    const { user } = await atFull();
    await user.keyboard("{Escape}");
    await user.click(button("huis"));
    expect(card()).toHaveAttribute("data-size", "peek");
    expect(card()).toHaveAccessibleName("het huis");
  });
  it("counts as still once it looks still", async () => {
    const { user } = await atPeek();
    await user.click(button("Word details"));
    const rise = springs.at(-1)!;
    act(() => rise.opts.onUpdate(40));
    act(() => rise.opts.onUpdate(0.4));
    // Fast yet: it goes on.
    expect(card()).toHaveAttribute("data-moving");
    await new Promise((r) => setTimeout(r, 40));
    act(() => rise.opts.onUpdate(0.3));
    expect(card()).not.toHaveAttribute("data-moving");
    expect(rise.stop).toHaveBeenCalled();
  });
  it("as it rises the tabs come in and the foot stays at the screen's bottom", async () => {
    const { user } = await atPeek();
    await user.click(button("Word details"));
    const rise = springs.at(-1)!;
    expect(rise).toMatchObject({ from: FULL - PEEK, to: 0 });
    const inner = document.querySelector<HTMLElement>(".k-wc-in")!;
    const tabs = document.querySelector<HTMLElement>(".k-wc-tabs")!;
    expect([foot().style.transform, inner.style.transform, tabs.style.opacity]).toEqual([
      "translateY(-400px)",
      "translateY(-60px)",
      "0",
    ]);
    act(() => rise.opts.onUpdate(200));
    expect([foot().style.transform, inner.style.transform, tabs.style.opacity]).toEqual([
      "translateY(-200px)",
      "translateY(-30px)",
      "0.5",
    ]);
    await settle();
    expect([foot().style.transform, inner.style.transform, tabs.style.opacity]).toEqual([
      "",
      "",
      "",
    ]);
  });
});

describe("what is not shown", () => {
  beforeEach(() => mounted.mockClear());
  it("the rest of Word mounts with the first move to full, the other tabs once it rests", async () => {
    const { user } = await atPeek();
    expect(mounted).not.toHaveBeenCalled();
    await user.click(button("huis"));
    expect(mounted).not.toHaveBeenCalled();
    await user.click(button("Word details"));
    expect(mounted.mock.calls.flat()).toEqual(["Forms of huis"]);
    // Nothing is built while it moves.
    await idle();
    expect(mounted).toHaveBeenCalledTimes(1);
    await settle();
    expect(mounted).toHaveBeenCalledTimes(1);
    await idle();
    expect(mounted.mock.calls.flat()).toEqual([
      "Forms of huis",
      "Structure of huis",
      "Reviews of huis",
    ]);
    await user.click(button("Show less"));
    await settle();
    mounted.mockClear();
    await user.click(button("woont"));
    expect(mounted).not.toHaveBeenCalled();
    expect(screen.queryByText("Reviews of huis")).toBeNull();
  });
  it("mounts under a finger that starts to pull it up", async () => {
    await atPeek();
    const at = card();
    fire("pointerDown", 200, 500, "touch", at);
    await act(async () => fire("pointerMove", 200, 460, "touch", at));
    expect(mounted.mock.calls.flat()).toEqual(["Forms of wonen"]);
  });
  it("at the peek the rest of Word mounts once the browser is idle", async () => {
    await atPeek();
    await idle();
    expect(mounted.mock.calls.flat()).toEqual(["Forms of wonen"]);
  });
  it("a tab pressed before the others are there is built at once", async () => {
    const { user } = await atPeek();
    await user.click(button("Word details"));
    await settle();
    mounted.mockClear();
    await user.click(tabOf("Your card"));
    expect(mounted.mock.calls.flat()).toEqual(["Reviews of wonen"]);
  });
  it("a swipe that starts before the others are there finds them", async () => {
    const { user } = await atPeek();
    await user.click(button("Word details"));
    await settle();
    drag(
      [
        [300, 300],
        [280, 300],
        [200, 300],
      ],
      { hold: true },
    );
    expect(screen.getByText("Structure of wonen")).toBeInTheDocument();
  });
  it("the card is not drawn again until it rests, up, down and out", async () => {
    const drawn = vi.fn();
    const { user } = await atPeek({
      more: {
        // Read each time the card is drawn.
        get failed() {
          drawn();
          return false;
        },
      },
    });
    await idle();
    for (const [press, size] of [
      ["Word details", "full"],
      ["Show less", "peek"],
    ] as const) {
      drawn.mockClear();
      await user.click(button(press));
      act(() => springs.at(-1)!.opts.onUpdate(200));
      expect(card()).toHaveAttribute("data-size", size);
      expect(drawn).not.toHaveBeenCalled();
      await settle();
      expect(drawn).toHaveBeenCalled();
      await idle();
    }
    drawn.mockClear();
    await user.click(button("Close"));
    expect(card()).toHaveAttribute("data-state", "closed");
    expect(drawn).not.toHaveBeenCalled();
  });
  it("is inert", async () => {
    const { user } = await atFull();
    expect(inert(screen.getByText("Forms of wonen"))).toBe(false);
    expect(inert(screen.getByText("Structure of wonen"))).toBe(true);
    await user.click(tabOf("Your card"));
    expect(inert(screen.getByText("Forms of wonen"))).toBe(true);
    expect(inert(screen.getByText("Reviews of wonen"))).toBe(false);
  });
});

describe("the tabs", () => {
  it("arrow keys change the tab", async () => {
    const { user } = await atFull();
    const seen = [];
    for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft", "End", "Home"]) {
      await user.keyboard(`{${key}}`);
      seen.push(document.activeElement?.textContent);
      expect(document.activeElement).toHaveAttribute("aria-selected", "true");
    }
    expect(seen).toEqual(["Sentence", "Your card", "Sentence", "Your card", "Word"]);
  });
  it("each tab names its pane, and each pane has the word", async () => {
    const { user } = await atFull();
    for (const name of ["Word", "Sentence", "Your card"]) {
      await user.click(tabOf(name));
      const pane = screen.getByRole("tabpanel", { name });
      expect(tabOf(name)).toHaveAttribute("aria-controls", pane.id);
      expect(pane.querySelector("h2")).toHaveTextContent("wonen");
    }
  });
  it("Show less goes back to Word", async () => {
    const { user } = await atFull();
    await user.click(tabOf("Your card"));
    await user.click(button("Show less"));
    expect(card()).toHaveAttribute("data-size", "peek");
    expect(chosen()).toBe("Word");
  });
});

describe("a swipe between the tabs", () => {
  it("follows the finger and goes one tab at most", async () => {
    await atFull();
    drag(
      [
        [390 - 20, 300],
        [270, 300],
        [20, 300],
      ],
      { ms: 200, hold: true },
    );
    expect(track().style.transform).toBe("translateX(-350px)");
    expect(inert(screen.getByText("Structure of wonen"))).toBe(false);
    fire("pointerUp", 20, 300);
    expect(chosen()).toBe("Sentence");
    expect(springs.at(-1)).toMatchObject({ from: -350, to: -WIDTH });
    await settle();
    expect(track().style.transform).toBe("");
    expect(inert(screen.getByText("Forms of wonen"))).toBe(true);
  });
  it("let go before the middle it goes back", async () => {
    await atFull();
    drag(
      [
        [300, 300],
        [250, 300],
        [200, 300],
      ],
      { ms: 200, hold: true },
    );
    now += 200;
    fire("pointerUp", 200, 300);
    expect(chosen()).toBe("Word");
    expect(springs.at(-1)).toMatchObject({ from: -100, to: 0, opts: { velocity: 0 } });
  });
  it("gives a third of the pull past Word", async () => {
    await atFull();
    drag(
      [
        [100, 300],
        [190, 300],
      ],
      { hold: true },
    );
    expect(track().style.transform).toBe("translateX(30px)");
  });
  it("a swipe under 10 px does nothing", async () => {
    await atFull();
    drag(
      [
        [200, 300],
        [191, 300],
      ],
      { hold: true },
    );
    expect(track().style.transform).toBe("");
    fire("pointerUp", 191, 300);
    expect(springs).toHaveLength(0);
    expect(chosen()).toBe("Word");
  });
  it.each([
    ["left", 19, 300],
    ["right", WIDTH - 19, 40],
  ])("a swipe from the edge does nothing: %s", async (_, from, to) => {
    const { user } = await atFull();
    await user.click(tabOf("Sentence"));
    drag(
      [
        [from, 300],
        [(from + to) / 2, 300],
        [to, 300],
      ],
      { ms: 20 },
    );
    expect(chosen()).toBe("Sentence");
    expect(springs).toHaveLength(0);
  });
  it("a mouse selects text and does not swipe", async () => {
    await atFull();
    drag(
      [
        [300, 300],
        [200, 300],
        [40, 300],
      ],
      { type: "mouse", ms: 20 },
    );
    expect(chosen()).toBe("Word");
  });
  it("the first 10 px decide: down stays down, and sideways never moves the sheet", async () => {
    await atFull();
    drag(
      [
        [200, 300],
        [201, 312],
        [60, 312],
      ],
      { ms: 20 },
    );
    expect(chosen()).toBe("Word");

    const touch = (kind: "touchStart" | "touchMove", x: number, y: number) => {
      const ev = createEvent[kind](track(), {
        cancelable: true,
        touches: [{ clientX: x, clientY: y } as Touch],
      });
      act(() => void fireEvent(track(), ev));
      return ev;
    };
    fire("pointerDown", 200, 300);
    touch("touchStart", 200, 300);
    // 4 px down is no decision yet.
    fire("pointerMove", 200, 304);
    touch("touchMove", 200, 304);
    expect(card()).not.toHaveAttribute("data-drag");
    fire("pointerMove", 180, 304);
    expect(touch("touchMove", 180, 304).defaultPrevented).toBe(true);
    fire("pointerMove", 170, 420);
    touch("touchMove", 170, 420);
    expect(card()).not.toHaveAttribute("data-drag");
    expect(track().style.transform).toBe("translateX(-30px)");
  });
  it("a turned phone ends a move: the tab is in place at once", async () => {
    await atFull();
    drag(
      [
        [300, 300],
        [250, 300],
        [100, 300],
      ],
      { ms: 200 },
    );
    const run = springs.at(-1)!;
    // A bar of the browser coming or going is no turn.
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(run.stop).not.toHaveBeenCalled();
    Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 900 });
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(run.stop).toHaveBeenCalled();
    expect(track().style.transform).toBe("");
    expect(chosen()).toBe("Sentence");
  });
  it("a press catches it on its way, and gives no click", async () => {
    await atFull();
    drag(
      [
        [300, 300],
        [250, 300],
        [100, 300],
      ],
      { ms: 200 },
    );
    const run = springs.at(-1)!;
    act(() => run.opts.onUpdate(-300));
    fire("pointerDown", 200, 300);
    expect(run.stop).toHaveBeenCalled();
    fire("pointerMove", 205, 300);
    expect(track().style.transform).toBe("translateX(-295px)");
    fire("pointerUp", 205, 300);
    const heard = vi.fn();
    track().addEventListener("click", heard);
    fireEvent.click(track(), { detail: 1 });
    expect(heard).not.toHaveBeenCalled();
  });
  it("a lost finger sends it back to its tab", async () => {
    await atFull();
    drag(
      [
        [300, 300],
        [100, 300],
      ],
      { hold: true },
    );
    fire("pointerCancel", 100, 300);
    expect(chosen()).toBe("Word");
    expect(springs.at(-1)).toMatchObject({ from: -200, to: 0 });
  });
  it("a tab pressed while it slides turns it there from where it is", async () => {
    const { user } = await atFull();
    drag(
      [
        [300, 300],
        [250, 300],
        [100, 300],
      ],
      { ms: 200 },
    );
    act(() => springs.at(-1)!.opts.onUpdate(-300));
    await user.click(tabOf("Your card"));
    expect(springs.at(-1)).toMatchObject({ from: -300, to: -2 * WIDTH });
  });
});

describe("what it says", () => {
  it("a late answer for another word is dropped", async () => {
    const { user, rerender } = await atPeek({ late: wonen });
    expect(screen.getByText("Meaning of wonen")).toBeInTheDocument();
    // The word is new and what comes with it is still the old one's.
    await user.click(button("huis"));
    expect(screen.queryByText("Meaning of wonen")).toBeNull();
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading the word");
    expect(card()).toHaveAccessibleName("Loading the word");
    rerender(<Page late={null} />);
    rerender(<Page late={wonen} />);
    expect(screen.queryByText("Meaning of wonen")).toBeNull();
    rerender(<Page late={huis} lateFor="huis" />);
    expect(card()).toHaveAccessibleName("het huis");
    expect(screen.getByText("Meaning of huis")).toBeInTheDocument();
  });
  /** The column, given what the caller has: the id it shows and the entry it asked for. */
  const asked = (wordId: string, entry: InspectorEntry | null, entryFor: string | null) => (
    <WordCard
      as="region"
      wordId={wordId}
      entry={entry}
      entryFor={entryFor}
      tab="word"
      onTab={() => {}}
      {...parts(entry, () => {})}
    />
  );
  const named = () => document.querySelector("h2")!.textContent;
  const loading = () => {
    expect(named()).toBe("Loading the word");
    expect(screen.queryByText(/^Meaning of/)).toBeNull();
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
  };
  it("the word before, fetched again, does not show under the next one", () => {
    const { rerender } = render(asked("a", wonen, "a"));
    rerender(asked("b", wonen, "a"));
    rerender(asked("b", { ...wonen }, "a"));
    loading();
    rerender(asked("c", null, "c"));
    rerender(asked("c", { ...wonen }, "a"));
    loading();
    rerender(asked("c", huis, "c"));
    expect(named()).toBe("het huis");
  });
  it("back to a word before the next one is here, it shows", () => {
    const { rerender } = render(asked("a", wonen, "a"));
    rerender(asked("b", wonen, "a"));
    rerender(asked("a", wonen, "a"));
    expect(named()).toBe("wonen");
    expect(screen.getByRole("button", { name: "I know it" })).toBeInTheDocument();
  });
  it("the same word under a new id, from the cache, shows", () => {
    const { rerender } = render(asked("a#1", wonen, "a#1"));
    rerender(asked("a#2", wonen, "a#2"));
    expect(named()).toBe("wonen");
    expect(screen.getByRole("button", { name: "I know it" })).toBeInTheDocument();
  });
  it("while it loads the tapped form stands for the word, and a failed one has no shape", async () => {
    const more = { said: "woont" };
    const { rerender } = await atPeek({ late: null, more });
    expect(card()).toHaveAccessibleName("woont");
    expect(document.querySelectorAll(".k-skeleton").length).toBeGreaterThan(0);
    rerender(<Page late={null} more={{ ...more, failed: true }} />);
    expect(card()).toHaveAccessibleName("woont");
    expect(document.querySelectorAll(".k-skeleton")).toHaveLength(0);
  });
  it("a word of 28 letters fits at 320 px", async () => {
    // Its size: the width itself is checked in a browser (word-card.e2e.ts).
    const long = "arbeidsongeschiktheidswetten";
    expect(long).toHaveLength(28);
    const of = (lemma: string) => ({ ...wonen, lemma, surface: lemma, article: "de" });
    const { rerender } = await atPeek({ late: of(long) });
    const word = () => document.querySelector("h2")!;
    expect(word()).toHaveAttribute("data-long");
    expect(word()).toHaveAttribute("lang", "nl");
    // The article does not count.
    rerender(<Page late={of("gemeentehuizen")} />);
    expect(word()).not.toHaveAttribute("data-long");
  });
  it.each([false, true])(
    "with no entry there are no details to open (failed: %s)",
    async (failed) => {
      const { rerender } = await atPeek({ late: null, more: { failed } });
      expect(screen.queryByRole("button", { name: "Word details" })).toBeNull();
      expect(document.querySelector(".k-wc")).toHaveAttribute("data-bare");
      rerender(<Page late={wonen} />);
      expect(button("Word details")).toBeInTheDocument();
      expect(document.querySelector(".k-wc")).not.toHaveAttribute("data-bare");
    },
  );
  it("with no entry, pulled all the way up, a swipe finds no other tab", async () => {
    await atPeek({ late: null });
    fire("pointerDown", 200, 500, "touch", card());
    fire("pointerMove", 200, 400, "touch", card());
    fire("pointerMove", 200, 100, "touch", card());
    fire("pointerUp", 200, 100, "touch", card());
    await settle();
    expect(card()).toHaveAttribute("data-size", "full");
    drag([
      [300, 300],
      [200, 300],
      [40, 300],
    ]);
    expect(track().style.transform).toBe("");
    expect(chosen()).toBe("Word");
  });
  it("← goes one word back", async () => {
    const onBack = vi.fn();
    const { user } = await atPeek({ more: { back: { label: "opendoen", onBack } } });
    await user.click(button("← opendoen"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
  it("the sentence has its word marked", async () => {
    await atPeek();
    expect(document.querySelector("mark")).toHaveTextContent("wonen");
  });
});

describe("as a region", () => {
  function Side({ word }: { word: string }) {
    const [tab, setTab] = useState<CardTab>("word");
    const entry = ENTRIES[word]!;
    return (
      <>
        <button type="button">The row</button>
        <WordCard
          as="region"
          entry={entry}
          entryFor={word}
          wordId={word}
          tab={tab}
          onTab={setTab}
          {...parts(entry, setTab)}
        />
      </>
    );
  }
  it("is named by its word, keeps the focus where it was and has no sheet's buttons", async () => {
    const { rerender } = render(<Side word="woont" />);
    button("The row").focus();
    rerender(<Side word="huis" />);
    expect(screen.getByRole("region", { name: "het huis" })).toBeInTheDocument();
    expect(button("The row")).toHaveFocus();
    for (const name of ["Close", "Word details", "Show less"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    await userEvent.click(tabOf("Sentence"));
    expect(screen.getByText("Structure of huis")).toBeInTheDocument();
  });
  it("mounts a pane when it is first chosen", async () => {
    mounted.mockClear();
    render(<Side word="woont" />);
    expect(mounted.mock.calls.flat()).toEqual(["Forms of wonen"]);
  });
  it("a finger does not swipe it", () => {
    render(<Side word="woont" />);
    drag(
      [
        [300, 300],
        [200, 300],
        [40, 300],
      ],
      { ms: 20 },
    );
    expect(chosen()).toBe("Word");
  });
});

describe("the sentence at the peek", () => {
  /** Lines of 25 px: the pane has `room`, the sentence starts at 100 and takes three. */
  function lay(room: number, moving = 0) {
    const saved = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) =>
      el.classList.contains("k-wc-dutch")
        ? ({ lineHeight: "25px" } as CSSStyleDeclaration)
        : saved(el, pseudo),
    );
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
      return this.classList.contains("k-wc-dutch") ? 75 : 0;
    });
    // Moving, the sheet is laid out at full: the pane is taller by what is below the screen, less
    // the tabs.
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      if (!this.classList.contains("k-wc-pane")) return 0;
      return this.closest(".k-sheet[data-moving]") ? room + moving : room;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return { top: this.classList.contains("k-wc-dutch") ? 100 : 0 } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("k-wc-english")) return 20;
      if (!this.classList.contains("k-sheet")) return 0;
      return this.dataset["size"] === "peek" && !this.hasAttribute("data-moving") ? PEEK : FULL;
    });
  }
  afterEach(() => vi.restoreAllMocks());
  const short = () => {
    const c = document.querySelector<HTMLElement>(".k-wc")!;
    return [c.dataset["short"] ?? null, c.style.getPropertyValue("--wc-lines")];
  };

  it.each([
    ["all of it fits", 197, [null, ""]],
    ["the English does not: all three lines", 180, ["3", "3"]],
    ["two whole lines", 160, ["2", "2"]],
    ["no line: the sentence is left out", 110, ["0", "1"]],
  ])("%s", async (_, room, want) => {
    lay(room);
    await atPeek();
    expect(short()).toEqual(want);
  });

  it.each([
    ["is cut by the foot: it goes first, and the foot under it", 100, true, "120px"],
    ["shows: nothing changes", 130, true, ""],
    ["is cut without a rule under the sentence: as it was", 100, false, ""],
  ])("with large letters the meaning %s", async (_, room, ruled, want) => {
    const box = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.matches(".card-meaning") ? box(60, 120) : box(0, this.matches("h2") ? 50 : 0);
    });
    // The card is as tall as its content: only the pane is too small.
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return this.classList.contains("k-wc-pane") ? room : 400;
    });
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(400);
    const peek = (
      <>
        <p className="card-meaning">to get up</p>
        {ruled ? <div data-wc-after ref={(el) => void (el && tall(el, 100))} /> : null}
      </>
    );
    await atPeek({ more: { peek } });
    const el = document.querySelector<HTMLElement>(".k-wc")!;
    expect(el.style.getPropertyValue("--wc-first")).toBe(want);
  });

  // The pane at full is 340 px taller: 400 below the screen, less 60 of tabs.
  it("is the same while it rises as at rest, also for a word that comes on the way", async () => {
    lay(160, FULL - PEEK - TABS);
    const user = userEvent.setup();
    const { rerender } = render(<Page late={null} />);
    await user.click(button("woont"));
    expect(card()).toHaveAttribute("data-moving");
    rerender(<Page late={wonen} />);
    expect(card()).toHaveAttribute("data-moving");
    expect(short()).toEqual(["2", "2"]);
    await settle();
    expect(short()).toEqual(["2", "2"]);
  });
  it("is fitted at the first frame of the rise", async () => {
    lay(160, FULL - PEEK - TABS);
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button("woont"));
    expect(card()).toHaveAttribute("data-moving");
    expect(short()).toEqual(["2", "2"]);
  });
});

describe("what a fault would go unnoticed in", () => {
  afterEach(() => vi.restoreAllMocks());
  const rightwards = [
    [100, 300],
    [160, 300],
    [300, 300],
  ] as [number, number][];
  const onSentence = async () => {
    const r = await atFull();
    await r.user.click(tabOf("Sentence"));
    return r;
  };
  /** A swipe back that starts on `el`. */
  function swipeOn(el: Element) {
    fire("pointerDown", 100, 300, "touch", el);
    fire("pointerMove", 160, 300, "touch", el);
  }

  it("a swipe to the right goes to the tab before, at the finger's speed", async () => {
    await onSentence();
    drag(rightwards, { ms: 40 });
    expect(chosen()).toBe("Word");
    expect(springs.at(-1)!.opts.velocity).toBeGreaterThan(0);
  });
  it("no swipe starts in an input", async () => {
    await onSentence();
    const input = screen
      .getByText("Structure of wonen")
      .appendChild(document.createElement("input"));
    swipeOn(input);
    expect(track().style.transform).toBe("");
  });
  it("no swipe starts in what scrolls sideways itself", async () => {
    await onSentence();
    const wide = screen.getByText("Structure of wonen");
    wide.style.overflowX = "auto";
    Object.defineProperty(wide, "scrollWidth", { get: () => 900 });
    swipeOn(wide);
    expect(track().style.transform).toBe("");
  });
  it("no swipe starts while the sheet moves", async () => {
    await onSentence();
    card().setAttribute("data-moving", "");
    swipeOn(track());
    expect(track().style.transform).toBe("");
  });
  it("a card caught on its way down stays at full", async () => {
    const { user } = await atFull();
    await user.click(button("Close"));
    expect(card()).toHaveAttribute("data-state", "closed");
    fire("pointerDown", 200, 500, "touch", card());
    fire("pointerMove", 200, 450, "touch", card());
    fire("pointerMove", 200, 300, "touch", card());
    fire("pointerUp", 200, 300, "touch", card());
    await settle();
    expect(card()).toHaveAttribute("data-state", "open");
    expect(card()).toHaveAttribute("data-size", "full");
  });
  it("Word details fades as the card rises", async () => {
    const { user } = await atPeek();
    await user.click(button("Word details"));
    act(() => springs.at(-1)!.opts.onUpdate(200));
    const details = foot().querySelector<HTMLElement>("button.k-card-details")!;
    expect(details.style.opacity).toBe("0.5");
  });
  it("the word is said as it changes at the peek, and not at full", async () => {
    const { user } = await atPeek();
    const word = () => document.querySelector("h2")!;
    expect(word()).toHaveAttribute("aria-live", "polite");
    await user.click(button("Word details"));
    await settle();
    expect(word()).not.toHaveAttribute("aria-live");
    // On its way down the text is live again, so the next word is said.
    await user.click(button("Show less"));
    expect(card()).toHaveAttribute("data-moving");
    expect(word()).toHaveAttribute("aria-live", "polite");
    // Sent up again before it came to rest.
    act(() => button("Word details").click());
    expect(word()).not.toHaveAttribute("aria-live");
    await settle();
    expect(word()).not.toHaveAttribute("aria-live");
  });
  it("more text than fits at the peek gets the line over the foot", async () => {
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(300);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(100);
    await atPeek();
    expect(document.querySelector(".k-wc")).toHaveAttribute("data-cut");
  });
  it("another word starts at the top", async () => {
    const { user } = await atPeek();
    const pane = document.querySelector<HTMLElement>(".k-wc-pane")!;
    let top = 50;
    Object.defineProperty(pane, "scrollTop", { get: () => top, set: (n: number) => (top = n) });
    await user.click(button("huis"));
    expect(top).toBe(0);
  });
  it("a tab fades over the one before", async () => {
    const { user } = await atFull();
    const animate = vi.fn(() => ({ cancel() {}, onfinish: null, oncancel: null }));
    const pane = document.querySelector<HTMLElement>(".k-wc-pane")!;
    Object.assign(pane, { animate });
    await user.click(tabOf("Sentence"));
    expect(animate).toHaveBeenCalledWith([{ opacity: 1 }, { opacity: 0 }], expect.anything());
    expect(pane).toHaveAttribute("data-out");
  });
});
