import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./Overlay.js";
import { Sheet, type SheetProps } from "./Sheet.js";
import { mockMatchMedia } from "./test-fixtures.js";
import type { SheetPlace } from "./useDragSheet.js";

type SpringOpts = { velocity: number; onUpdate(v: number): void; onComplete(): void } & Record<
  string,
  unknown
>;
const springs = vi.hoisted(
  () => [] as { from: number; to: number; opts: SpringOpts; stop: ReturnType<typeof vi.fn> }[],
);
vi.mock("motion", () => ({
  animate: (from: number, to: number, opts: SpringOpts) => {
    const run = { from, to, opts, stop: vi.fn() };
    springs.push(run);
    return { stop: run.stop };
  },
}));

const PEEK = 400;
const FULL = 800;
/** Where a closed sheet waits: its height and 32 px for its shadow. */
const GONE = FULL + 32;

const heights = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
let played: {
  el: Element;
  keyframes: Keyframe[];
  ms: number;
  easing: string | undefined;
  cancel: ReturnType<typeof vi.fn>;
}[];
beforeEach(() => {
  springs.length = 0;
  played = [];
  // jsdom lays nothing out: the sheet is as tall as its layout says.
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.classList.contains("k-sheet")) return 0;
      return this.dataset["size"] === "peek" && !this.hasAttribute("data-moving") ? PEEK : FULL;
    },
  });
  Element.prototype.animate = function (this: Element, keyframes, timing) {
    const cancel = vi.fn();
    const { duration, easing } = timing as KeyframeAnimationOptions;
    played.push({
      el: this,
      keyframes: keyframes as Keyframe[],
      ms: duration as number,
      easing,
      cancel,
    });
    return { cancel } as unknown as Animation;
  };
});
afterEach(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", heights);
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const sheet = () => screen.getByRole("dialog", { hidden: true });
const gone = () => screen.queryByRole("dialog", { hidden: true }) === null;
const scrim = () => document.querySelector<HTMLElement>(".k-sheet-scrim")!;
const body = () => document.querySelector<HTMLElement>(".k-sheet-body")!;
const inert = (el: Element) => el.closest("[inert]") !== null;
/** Out of a screen reader's reach, as the page under a word card at full. */
const covered = (el: Element) => el.closest('[aria-hidden="true"]') !== null;

type Props = Partial<SheetProps>;
/** A page with a tab bar and a button that opens the sheet, which holds three rows. */
function Page(p: Props & { start?: boolean; onPage?(): void; onTab?(): void }) {
  const { start = false, onPage, onTab, ...rest } = p;
  const [open, setOpen] = useState(start);
  const [size, setSize] = useState<"peek" | "full">("peek");
  return (
    <>
      <main>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        <button type="button" onClick={onPage}>
          A word
        </button>
      </main>
      <nav>
        <button type="button" onClick={onTab}>
          Today
        </button>
        <button type="button">More</button>
      </nav>
      <Sheet
        kind="menu"
        label="Menu of Het weer"
        size={size}
        {...rest}
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          p.onOpenChange?.(o);
        }}
        onSizeChange={(s) => {
          setSize(s);
          p.onSizeChange?.(s);
        }}
      >
        {p.children ?? (
          <>
            <button type="button">Rename</button>
            <button type="button">Move</button>
            <button type="button">Delete</button>
          </>
        )}
      </Sheet>
    </>
  );
}
const button = (name: string) => screen.getByRole("button", { name, hidden: true });
const TABS: Props = { live: "tabs", inertParts: () => [document.querySelector("main")!] };

describe("focus and what stays live", () => {
  it("a menu sheet is a dialog named by its caller, with focus on its first row and no handle", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<Page onOpenChange={onOpenChange} />);
    await user.click(button("Open"));
    const d = screen.getByRole("dialog", { name: "Menu of Het weer" });
    expect(d).toHaveAttribute("aria-modal", "true");
    expect(button("Rename")).toHaveFocus();
    expect(document.querySelector(".k-sheet-handle")).toBeNull();
    await user.keyboard("{Escape}");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(button("Open")).toHaveFocus();
  });
  it("a title names the sheet when the caller gives no label", () => {
    render(
      <Sheet kind="menu" open onOpenChange={() => {}} title="Het weer">
        <button type="button">Rename</button>
      </Sheet>,
    );
    expect(screen.getByRole("dialog", { name: "Het weer" })).toBeInTheDocument();
  });
  it("a label wins over the title, and labelledBy over both", () => {
    const { rerender } = render(<Page start title="Het weer" />);
    expect(sheet()).toHaveAccessibleName("Menu of Het weer");
    rerender(
      <>
        <p id="other">Another name</p>
        <Sheet kind="menu" open onOpenChange={() => {}} title="Het weer" labelledBy="other">
          <button type="button">Rename</button>
        </Sheet>
      </>,
    );
    expect(sheet()).toHaveAccessibleName("Another name");
  });
  it("Tab wraps inside a sheet", async () => {
    const user = userEvent.setup();
    render(<Page start />);
    button("Delete").focus();
    await user.tab();
    expect(button("Rename")).toHaveFocus();
    await user.tab({ shift: true });
    expect(button("Delete")).toHaveFocus();
  });
  it("a menu sheet has a Close button for a screen reader, outside the Tab order", async () => {
    const onOpenChange = vi.fn();
    render(<Page start onOpenChange={onOpenChange} />);
    expect(button("Close")).toHaveAttribute("tabindex", "-1");
    await userEvent.click(button("Close"));
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });
  it.each(["menu", "drag"] as const)("a %s whose content has a Close has no second one", (kind) => {
    render(
      <Sheet kind={kind} ownClose open onOpenChange={() => undefined} label="Goals">
        <button type="button">Close</button>
      </Sheet>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
  it("the page is inert while a sheet is open, and live again after close and after unmount", async () => {
    const { unmount } = render(<Page start />);
    const page = document.querySelector("main")!;
    const nav = document.querySelector("nav")!;
    expect(inert(page) && inert(nav)).toBe(true);
    expect(inert(sheet())).toBe(false);
    await userEvent.keyboard("{Escape}");
    expect(document.querySelectorAll("body > [inert]")).toHaveLength(0);
    unmount();
    const again = render(<Page start />);
    expect(inert(document.querySelector("main")!)).toBe(true);
    const root = again.container;
    again.unmount();
    expect(root).not.toHaveAttribute("inert");
  });
  it("what was inert before stays inert, and two sheets share the page", () => {
    const own = document.createElement("div");
    own.setAttribute("inert", "");
    document.body.append(own);
    const two = (a: boolean, b: boolean) => (
      <>
        <main />
        <Sheet kind="menu" label="A" open={a} onOpenChange={() => {}}>
          a
        </Sheet>
        <Sheet kind="menu" label="B" open={b} onOpenChange={() => {}}>
          b
        </Sheet>
      </>
    );
    const { rerender } = render(two(true, false));
    rerender(two(true, true));
    rerender(two(false, true));
    expect(inert(document.querySelector("main")!)).toBe(true);
    rerender(two(false, false));
    expect(inert(document.querySelector("main")!)).toBe(false);
    expect(own).toHaveAttribute("inert");
    own.remove();
  });
  it("a tap on the scrim closes it once; a press outside by itself does not", async () => {
    const onOpenChange = vi.fn();
    render(<Page start onOpenChange={onOpenChange} />);
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(onOpenChange).not.toHaveBeenCalled();
    await userEvent.click(scrim());
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("with the tabs live, a tap on a tab reaches it once and the sheet leaves it to the caller", async () => {
    const onTab = vi.fn();
    const onOpenChange = vi.fn();
    render(<Page start {...TABS} onTab={onTab} onOpenChange={onOpenChange} />);
    expect(inert(document.querySelector("main")!)).toBe(true);
    expect(inert(button("Today"))).toBe(false);
    expect(sheet()).not.toHaveAttribute("aria-modal");
    expect(scrim()).toHaveAttribute("data-live", "tabs");
    await userEvent.click(button("Today"));
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(onTab).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it("with the tabs live, Tab goes through the rows, then the tab bar, then the rows again", async () => {
    const user = userEvent.setup();
    render(<Page start {...TABS} />);
    button("Delete").focus();
    await user.tab();
    expect(button("Today")).toHaveFocus();
    await user.tab();
    expect(button("More")).toHaveFocus();
    await user.tab();
    expect(button("Rename")).toHaveFocus();
    await user.tab({ shift: true });
    expect(button("More")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(gone()).toBe(true);
  });

  const CARD: Props = { kind: "drag", live: "page", peek: "min(401px, 50dvh)", label: "wonen" };
  it("with the page live, a tap on the page at the peek reaches it and the sheet stays", async () => {
    const onPage = vi.fn();
    const onOpenChange = vi.fn();
    render(<Page start {...CARD} onPage={onPage} onOpenChange={onOpenChange} />);
    expect(document.querySelector("[inert]")).toBeNull();
    expect(sheet()).not.toHaveAttribute("aria-modal");
    expect(scrim().style.visibility).toBe("hidden");
    await userEvent.click(button("A word"));
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it("with the page live, Tab leaves the peek for the page and wraps inside at full", async () => {
    const user = userEvent.setup();
    render(<Page start {...CARD} />);
    button("Delete").focus();
    await user.tab();
    expect(button("Open")).toHaveFocus();
    // A press on the handle while the sheet still moves only catches it.
    const arrive = () => act(async () => springs.at(-1)!.opts.onComplete());
    await arrive();
    await user.click(button("Show more"));
    expect(sheet()).toHaveAttribute("aria-modal", "true");
    expect(covered(button("Open"))).toBe(true);
    button("Delete").focus();
    await user.tab();
    expect(button("Show less")).toHaveFocus();
    await user.tab({ shift: true });
    expect(button("Delete")).toHaveFocus();
    await arrive();
    await user.click(button("Show less"));
    expect(document.querySelector("[inert]")).toBeNull();
    expect(covered(button("Open"))).toBe(false);
  });
  it("the page's focus comes into the sheet when it goes modal", () => {
    const card = (size: "peek" | "full") => (
      <>
        <button type="button">A word</button>
        <Sheet {...CARD} kind="drag" open onOpenChange={() => {}} size={size}>
          <button type="button">Learn</button>
        </Sheet>
      </>
    );
    const { rerender } = render(card("peek"));
    button("A word").focus();
    rerender(card("full"));
    expect(sheet()).toHaveFocus();
  });
  it("a drag sheet takes the focus itself, and leaves it on a page the learner went on with", async () => {
    render(<Page {...CARD} />);
    await userEvent.click(button("Open"));
    expect(sheet()).toHaveFocus();
    button("A word").focus();
    await userEvent.keyboard("{Escape}");
    expect(sheet()).toHaveAttribute("data-state", "closed");
    expect(button("A word")).toHaveFocus();
  });
});

describe("the focus after a dialog or a sheet", () => {
  it("a dialog in a sheet gives it back to the sheet, and Escape then closes the sheet", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const page = (child: boolean) => (
      <Page start kind="drag" onOpenChange={onOpenChange}>
        <button type="button">Move</button>
        <Dialog title="Delete?" open={child} onOpenChange={() => rerender(page(false))} />
      </Page>
    );
    const { rerender } = render(page(false));
    expect(sheet()).toHaveFocus();
    rerender(page(true));
    await user.keyboard("{Escape}");
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(document.querySelector(".k-sheet")).toHaveFocus();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });
  it("a sheet whose opener is gone gives it to what is left nearest", async () => {
    const user = userEvent.setup();
    const page = (open: boolean, row: boolean) => (
      <main>
        <ul>
          <li>{row ? <button type="button">Menu of Het weer</button> : null}</li>
          <li>
            <button type="button">Menu of De buren</button>
          </li>
        </ul>
        <Sheet
          kind="menu"
          label="Menu"
          open={open}
          onOpenChange={() => rerender(page(false, false))}
        >
          <button type="button">Delete</button>
        </Sheet>
      </main>
    );
    const { rerender } = render(page(false, true));
    button("Menu of Het weer").focus();
    rerender(page(true, true));
    expect(button("Delete")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(button("Menu of De buren")).toHaveFocus();
  });
});

describe("the menu sheet's exit", () => {
  it("a menu sheet leaves in 200 ms and stays mounted until then", async () => {
    const style = document.createElement("style");
    style.textContent = `.k-sheet[data-state="closed"] { animation-name: k-sheet-out; }`;
    document.head.append(style);
    render(<Page start />);
    await userEvent.keyboard("{Escape}");
    expect(sheet()).toHaveAttribute("data-state", "closed");
    expect(sheet()).toHaveAttribute("inert");
    const end = new Event("animationend", { bubbles: true });
    Object.assign(end, { animationName: "k-sheet-out" });
    act(() => void sheet().dispatchEvent(end));
    expect(gone()).toBe(true);
    style.remove();
  });
  it("aboveTabBar ends it at the tab bar's top", () => {
    render(<Page start aboveTabBar />);
    expect(sheet()).toHaveAttribute("data-above", "");
  });
});

describe("the drag sheet", () => {
  beforeEach(() => {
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
    vi.advanceTimersByTime(1008);
  });

  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const settle = async () => {
    await act(async () => {
      for (const s of springs.splice(0)) {
        if (s.stop.mock.calls.length) continue;
        s.opts.onUpdate(s.to);
        s.opts.onComplete();
      }
    });
  };
  type Kind = "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel";
  function fire(
    el: Element,
    kind: Kind,
    y: number,
    x = 0,
    type = "touch",
    init: PointerEventInit = {},
  ) {
    const ev = createEvent[kind](el, {
      pointerId: 1,
      pointerType: type,
      isPrimary: true,
      buttons: kind === "pointerDown" || kind === "pointerMove" ? 1 : 0,
      clientX: 100 + x,
      clientY: 300 + y,
      ...init,
    });
    Object.defineProperty(ev, "timeStamp", { value: performance.now() });
    act(() => void fireEvent(el, ev));
  }
  /** The finger goes `dy` px at `speed` px/ms, a move each 10 ms. */
  function pull(el: Element, dy: number, speed: number, o: { down?: boolean; up?: boolean } = {}) {
    if (o.down !== false) fire(el, "pointerDown", 0);
    const step = Math.sign(dy) * speed * 10;
    for (let y = step; Math.abs(y) <= Math.abs(dy) + 1e-6; y += step) {
      wait(10);
      fire(el, "pointerMove", y);
    }
    if (o.up !== false) fire(el, "pointerUp", dy);
  }
  function touch(el: Element, kind: "touchStart" | "touchMove", y: number, x = 0) {
    const ev = createEvent[kind](el, {
      cancelable: true,
      touches: [{ clientX: 100 + x, clientY: 300 + y } as Touch],
    });
    act(() => void fireEvent(el, ev));
    return ev;
  }
  const yOf = () => {
    const m = /^translateY\((-?[\d.]+)px\)$/.exec(sheet().style.transform);
    return m ? +m[1]! : 0;
  };
  /** An open drag sheet at rest. */
  async function opened(p: Props = {}) {
    const onOpenChange = vi.fn();
    const onSizeChange = vi.fn();
    const r = render(
      <Page
        start
        kind="drag"
        label="Send feedback"
        onOpenChange={onOpenChange}
        onSizeChange={onSizeChange}
        {...p}
      />,
    );
    await settle();
    played = [];
    return { onOpenChange, onSizeChange, ...r };
  }
  const WITH_PEEK: Props = { peek: "min(401px, 50dvh)" };
  const handle = () => document.querySelector(".k-sheet-handle")!;

  it("the caller can give it another full height, and without one the style sheet's holds", async () => {
    const plain = await opened(WITH_PEEK);
    expect(sheet().style.getPropertyValue("--sheet-full")).toBe("");
    plain.unmount();
    await opened({ ...WITH_PEEK, full: "calc(100dvh - 44px)" });
    expect(sheet().style.getPropertyValue("--sheet-full")).toBe("calc(100dvh - 44px)");
    expect(sheet().style.getPropertyValue("--sheet-peek")).toBe("min(401px, 50dvh)");
  });
  it("rises on the sheet spring from below the screen", async () => {
    render(<Page start kind="drag" />);
    expect(yOf()).toBe(GONE);
    expect(springs.at(-1)).toMatchObject({ from: GONE, to: 0, opts: { velocity: 0 } });
    expect(springs.at(-1)!.opts).toMatchObject({ stiffness: 273.4, damping: 29.76 });
    await settle();
    expect(sheet().style.transform).toBe("");
    expect(scrim().style.opacity).toBe("1");
  });
  it("a drag sheet's handle says what a tap does", async () => {
    const plain = await opened();
    fireEvent.click(button("Close"));
    expect(plain.onOpenChange.mock.calls).toEqual([[false]]);
    plain.unmount();
    const { onSizeChange } = await opened(WITH_PEEK);
    fireEvent.click(button("Show more"));
    expect(onSizeChange.mock.calls).toEqual([["full"]]);
    expect(springs.at(-1)).toMatchObject({ from: FULL - PEEK, to: 0 });
    await settle();
    fireEvent.click(button("Show less"));
    expect(onSizeChange.mock.calls).toEqual([["full"], ["peek"]]);
    expect(springs.at(-1)).toMatchObject({ from: 0, to: FULL - PEEK });
  });
  it("keeps its own size when the caller gives none", async () => {
    const onSizeChange = vi.fn();
    render(
      <Sheet
        {...WITH_PEEK}
        kind="drag"
        label="A"
        open
        onOpenChange={() => {}}
        {...{ onSizeChange }}
      >
        a
      </Sheet>,
    );
    await settle();
    fireEvent.click(button("Show more"));
    expect(button("Show less")).toBeInTheDocument();
    expect(onSizeChange.mock.calls).toEqual([["full"]]);
  });

  it("let go 300 px down from the peek at 1 px/ms, it closes at the finger's speed", async () => {
    const { onOpenChange } = await opened(WITH_PEEK);
    pull(handle(), 300, 1);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(springs.at(-1)).toMatchObject({ from: FULL - PEEK + 300, to: GONE });
    expect(springs.at(-1)!.opts.velocity).toBeCloseTo(1000, 0);
  });
  it("let go 50 px up slowly, it goes back to the peek with the finger's speed", async () => {
    const { onOpenChange, onSizeChange } = await opened(WITH_PEEK);
    pull(handle(), -50, 0.1);
    expect(springs.at(-1)).toMatchObject({ from: FULL - PEEK - 50, to: FULL - PEEK });
    expect(springs.at(-1)!.opts.velocity).toBeCloseTo(-100, 0);
    await settle();
    expect(sheet().style.transform).toBe("");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSizeChange).not.toHaveBeenCalled();
  });
  it("let go past the midpoint, it goes full", async () => {
    const { onSizeChange } = await opened(WITH_PEEK);
    pull(handle(), -250, 0.5);
    expect(onSizeChange.mock.calls).toEqual([["full"]]);
    expect(springs.at(-1)).toMatchObject({ from: FULL - PEEK - 250, to: 0 });
    await settle();
    expect(sheet().dataset["size"]).toBe("full");
    expect(sheet()).not.toHaveAttribute("data-moving");
  });
  it("leaves at 5 px/ms at most, and springs past its place by less than 48 px", async () => {
    await opened(WITH_PEEK);
    fire(handle(), "pointerDown", 0);
    wait(1);
    fire(handle(), "pointerMove", -300);
    fire(handle(), "pointerUp", -300);
    const s = springs.at(-1)!;
    expect(s.to).toBe(0);
    expect(s.opts.velocity).toBe(-5000);
    act(() => s.opts.onUpdate(-120));
    expect(yOf()).toBeLessThan(0);
    expect(yOf()).toBeGreaterThan(-48);
    // The paper goes on under it, so no gap shows at the screen's bottom.
    expect(sheet().style.getPropertyValue("--sheet-over")).toMatch(/px$/);
  });
  it("past the top it gives a third of the pull", async () => {
    await opened();
    pull(handle(), -300, 1, { up: false });
    expect(sheet().style.transform).toBe("translateY(-46.67px)");
    fire(handle(), "pointerUp", -300);
    // A flick up there would only lift it further off its place.
    expect(springs.at(-1)).toMatchObject({ to: 0, opts: { velocity: 0 } });
  });
  it("at the peek the drag starts anywhere, after 16 px with a finger and 10 px with a mouse", async () => {
    await opened(WITH_PEEK);
    fire(button("Move"), "pointerDown", 0);
    fire(button("Move"), "pointerMove", 15);
    expect(yOf()).toBe(0);
    fire(button("Move"), "pointerMove", 16);
    expect(yOf()).toBe(FULL - PEEK + 16);
    fire(button("Move"), "pointerCancel", 16);
    await settle();
    fire(button("Move"), "pointerDown", 0, 0, "mouse");
    fire(button("Move"), "pointerMove", 10, 0, "mouse");
    expect(yOf()).toBe(FULL - PEEK + 10);
  });
  it("at full a press on the content leaves the sheet where it is", async () => {
    await opened();
    pull(body(), 200, 1);
    expect(sheet().style.transform).toBe("");
    expect(springs).toHaveLength(0);
  });
  it("a drag gives no click; one that ends within 24 px of its start is still a tap", async () => {
    const onRow = vi.fn();
    await opened({
      ...WITH_PEEK,
      children: (
        <button type="button" onClick={onRow}>
          Row
        </button>
      ),
    });
    pull(button("Row"), -60, 0.1);
    fireEvent.click(button("Row"), { detail: 1 });
    expect(onRow).not.toHaveBeenCalled();
    await settle();
    pull(button("Row"), 20, 0.1);
    expect(onRow).toHaveBeenCalledTimes(1);
    // The browser's own click after it is the same tap.
    fireEvent.click(button("Row"), { detail: 1 });
    expect(onRow).toHaveBeenCalledTimes(1);
    wait(1);
    fireEvent.click(button("Row"), { detail: 1 });
    expect(onRow).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a row, 60 px up", 60, -1],
    ["a row, 150 px down", 150, 1],
  ])("a drag out and back is no press: %s", async (_, far, dir) => {
    const onRow = vi.fn();
    const { onSizeChange, onOpenChange } = await opened({
      ...WITH_PEEK,
      children: (
        <button type="button" onClick={onRow}>
          Row
        </button>
      ),
    });
    pull(button("Row"), far * dir, 0.5, { up: false });
    for (let y = far; y >= 5; y -= 5) {
      wait(10);
      fire(button("Row"), "pointerMove", y * dir);
    }
    wait(200);
    fire(button("Row"), "pointerUp", 5 * dir);
    expect(onRow).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSizeChange).not.toHaveBeenCalled();
    expect(springs.at(-1)).toMatchObject({ to: FULL - PEEK });
  });
  it("pulled down by its handle and back, the sheet stays open", async () => {
    const { onOpenChange } = await opened();
    pull(handle(), 150, 0.5, { up: false });
    for (let y = 150; y >= 5; y -= 5) {
      wait(10);
      fire(handle(), "pointerMove", y);
    }
    wait(200);
    fire(handle(), "pointerUp", 5);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(springs.at(-1)).toMatchObject({ from: 5, to: 0 });
  });
  it("a finger that trembles while it taps still presses", async () => {
    const { onOpenChange } = await opened();
    fire(handle(), "pointerDown", 0);
    for (const y of [9, -8, 20, -21, 6]) {
      wait(10);
      fire(handle(), "pointerMove", y);
    }
    fire(handle(), "pointerUp", 4);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it("a tap that moved reaches the words in the content where the finger was", async () => {
    const onText = vi.fn();
    await opened({
      ...WITH_PEEK,
      children: (
        <p onClick={(e) => onText(e.clientX, e.clientY)}>
          <span>Zij woont hier.</span>
        </p>
      ),
    });
    pull(screen.getByText("Zij woont hier."), 20, 0.1);
    expect(onText.mock.calls).toEqual([[100, 300]]);
  });
  it("content shorter than the peek leaves the page live and without a scrim", async () => {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get: () => 200,
    });
    await opened({ ...WITH_PEEK, live: "page" });
    expect(scrim().style.visibility).toBe("hidden");
    pull(handle(), -30, 1, { up: false });
    expect(sheet()).not.toHaveAttribute("aria-modal");
    expect(scrim().style.visibility).toBe("hidden");
  });

  it("scroll-to-drag: a pull down at the top of the content moves the sheet", async () => {
    const add = vi.spyOn(HTMLElement.prototype, "addEventListener");
    await opened();
    const at = add.mock.calls.findIndex(
      ([type], i) => type === "touchmove" && add.mock.contexts[i] === body(),
    );
    expect(add.mock.calls[at]![2]).toMatchObject({ passive: false });
    add.mockRestore();
    const row = button("Move");
    fire(row, "pointerDown", 0);
    touch(row, "touchStart", 0);
    expect(touch(row, "touchMove", -20).defaultPrevented).toBe(false);
    body().scrollTop = 40;
    expect(touch(row, "touchMove", 20).defaultPrevented).toBe(false);
    body().scrollTop = 0;
    expect(touch(row, "touchMove", 12, 30).defaultPrevented).toBe(false);
    expect(touch(row, "touchMove", 20).defaultPrevented).toBe(true);
    wait(10);
    fire(row, "pointerMove", 120);
    expect(yOf()).toBe(100);
    // Once the sheet has the finger it keeps it, also on the way up.
    expect(touch(row, "touchMove", 10).defaultPrevented).toBe(true);
  });
  it("a pane inside the content that is scrolled down keeps the finger", async () => {
    await opened({
      children: (
        <div data-testid="pane">
          <button type="button">Row</button>
        </div>
      ),
    });
    screen.getByTestId("pane").scrollTop = 40;
    fire(button("Row"), "pointerDown", 0);
    touch(button("Row"), "touchStart", 0);
    expect(touch(button("Row"), "touchMove", 20).defaultPrevented).toBe(false);
  });

  it("a press during the spring catches it where it is", async () => {
    await opened(WITH_PEEK);
    pull(handle(), -100, 0.1);
    const s = springs.at(-1)!;
    act(() => s.opts.onUpdate(360));
    fire(button("Move"), "pointerDown", 0);
    expect(s.stop).toHaveBeenCalledTimes(1);
    expect(yOf()).toBe(360);
    fire(button("Move"), "pointerMove", 5);
    expect(yOf()).toBe(365);
  });
  it("caught past the top, it does not jump", async () => {
    await opened(WITH_PEEK);
    pull(handle(), -250, 0.5);
    act(() => springs.at(-1)!.opts.onUpdate(-20));
    const y = yOf();
    fire(handle(), "pointerDown", 0);
    fire(handle(), "pointerMove", 0);
    expect(yOf()).toBeCloseTo(y, 1);
  });
  it("caught and let go without a drag, it goes on where it was going", async () => {
    const { onOpenChange } = await opened(WITH_PEEK);
    pull(handle(), 100, 0.1);
    act(() => springs.at(-1)!.opts.onUpdate(650));
    fire(handle(), "pointerDown", 0);
    fire(handle(), "pointerUp", 0);
    expect(springs.at(-1)).toMatchObject({ from: 650, to: FULL - PEEK });
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it("a finger on it gives it its layers before the first move, and lets them go", async () => {
    await opened(WITH_PEEK);
    expect(sheet()).not.toHaveAttribute("data-held");
    fire(handle(), "pointerDown", 0);
    expect(sheet()).toHaveAttribute("data-held");
    expect(sheet()).not.toHaveAttribute("data-moving");
    fire(handle(), "pointerUp", 0);
    expect(sheet()).not.toHaveAttribute("data-held");
  });
  it("over a live page, a drag past halfway covers the page, and its words keep their style", async () => {
    await opened({ ...WITH_PEEK, live: "page" });
    const main = document.querySelector("main")!;
    main.insertAdjacentHTML(
      "beforeend",
      '<div class="k-toast-viewport"><button>Undo</button></div>',
    );
    expect(covered(main)).toBe(false);
    pull(handle(), -300, 1, { up: false });
    expect(sheet()).toHaveAttribute("aria-modal", "true");
    expect(covered(main)).toBe(true);
    expect(covered(sheet())).toBe(false);
    // `inert` gives every word of the text its style again. Only what is over the scrim has it.
    expect([...document.querySelectorAll("[inert]")].map((el) => el.className)).toEqual([
      "k-toast-viewport",
    ]);
    // The focus does not stay in the page.
    act(() => button("Open").focus());
    expect(sheet()).toHaveFocus();
    wait(200);
    fire(handle(), "pointerUp", -300);
    await settle();
    expect(covered(main)).toBe(true);
    pull(handle(), 300, 1, { up: false });
    expect(covered(main)).toBe(false);
    expect(document.querySelector("[inert]")).toBeNull();
  });
  it("over a live page, the line about a new version is off with the toasts", async () => {
    await opened({ ...WITH_PEEK, live: "page" });
    const main = document.querySelector("main")!;
    main.insertAdjacentHTML("beforeend", '<div class="pwa-update"><button>Reload</button></div>');
    pull(handle(), -300, 1, { up: false });
    expect(inert(button("Reload"))).toBe(true);
    pull(handle(), 300, 1, { up: false });
    expect(inert(button("Reload"))).toBe(false);
  });
  it("over a live page, what was hidden before stays hidden", async () => {
    const own = document.body.appendChild(document.createElement("div"));
    own.setAttribute("aria-hidden", "true");
    await opened({ ...WITH_PEEK, live: "page" });
    pull(handle(), -300, 1, { up: false });
    pull(handle(), 300, 1, { up: false });
    expect(own).toHaveAttribute("aria-hidden", "true");
    own.remove();
  });
  it.each(["pointercancel", "lostpointercapture", "blur"])(
    "a lost pointer (%s) sends it back to its rest",
    async (how) => {
      const { onOpenChange } = await opened({ ...WITH_PEEK, live: "page" });
      pull(handle(), -300, 1, { up: false });
      expect(sheet()).toHaveAttribute("aria-modal", "true");
      expect(covered(document.querySelector("main")!)).toBe(true);
      if (how === "pointercancel") fire(handle(), "pointerCancel", -300);
      else if (how === "blur") act(() => void window.dispatchEvent(new Event("blur")));
      else act(() => void fireEvent.lostPointerCapture(sheet(), { pointerId: 1 }));
      expect(springs.at(-1)).toMatchObject({
        from: FULL - PEEK - 300,
        to: FULL - PEEK,
        opts: { velocity: 0 },
      });
      expect(document.querySelector("[inert]")).toBeNull();
      expect(covered(document.querySelector("main")!)).toBe(false);
      await settle();
      expect(scrim().style.visibility).toBe("hidden");
      expect(onOpenChange).not.toHaveBeenCalled();
    },
  );
  it.each(["touch", "mouse"])(
    "a %s let go outside the sheet before a drag ends the press, and the next drag works",
    async (type) => {
      await opened(WITH_PEEK);
      fire(handle(), "pointerDown", 0, 0, type);
      fire(document.body, "pointerUp", -9, 0, type);
      fire(sheet(), "pointerMove", -80, 0, type);
      expect(yOf()).toBe(0);
      expect(sheet()).not.toHaveAttribute("data-drag");
      fire(handle(), "pointerDown", 0, 0, type);
      fire(handle(), "pointerMove", -40, 0, type);
      expect(yOf()).toBe(FULL - PEEK - 40);
    },
  );
  it("a pen's side button moves nothing, and a pen that hovers has let go", async () => {
    await opened(WITH_PEEK);
    fire(handle(), "pointerDown", 0, 0, "pen", { button: 2, buttons: 2 });
    fire(handle(), "pointerMove", -80, 0, "pen", { buttons: 2 });
    expect(yOf()).toBe(0);
    fire(handle(), "pointerDown", 0, 0, "pen");
    fire(handle(), "pointerMove", -80, 0, "pen", { buttons: 0 });
    expect(yOf()).toBe(0);
    expect(sheet()).not.toHaveAttribute("data-drag");
  });
  it("a menu ends a mouse's drag, for it takes the release", async () => {
    await opened(WITH_PEEK);
    fire(handle(), "pointerDown", 0, 0, "mouse");
    fire(handle(), "pointerMove", -80, 0, "mouse");
    expect(sheet()).toHaveAttribute("data-drag");
    act(() => void window.dispatchEvent(new Event("contextmenu")));
    expect(sheet()).not.toHaveAttribute("data-drag");
    expect(springs.at(-1)).toMatchObject({ to: FULL - PEEK, opts: { velocity: 0 } });
  });
  it("a sheet caught and let go outside goes on to its rest", async () => {
    await opened(WITH_PEEK);
    pull(handle(), -100, 0.1);
    act(() => springs.at(-1)!.opts.onUpdate(360));
    fire(handle(), "pointerDown", 0);
    fire(document.body, "pointerUp", 0);
    expect(springs.at(-1)).toMatchObject({ from: 360, to: FULL - PEEK });
  });
  it("a mouse that moves with no button down does not drag, and a new press replaces a lost one", async () => {
    await opened(WITH_PEEK);
    fire(handle(), "pointerDown", 0, 0, "mouse");
    const over = createEvent.pointerMove(handle(), {
      pointerId: 1,
      pointerType: "mouse",
      buttons: 0,
      clientY: 200,
    });
    act(() => void fireEvent(handle(), over));
    expect(yOf()).toBe(0);
    // The browser never told of this press's end: another finger comes with another id.
    fire(handle(), "pointerDown", 0);
    fire(handle(), "pointerMove", 30);
    for (const [kind, y] of [
      ["pointerDown", 300],
      ["pointerMove", 340],
    ] as const)
      act(
        () =>
          void fireEvent[kind](handle(), {
            pointerId: 2,
            pointerType: "touch",
            isPrimary: true,
            clientY: y,
          }),
      );
    // From where the lost one left it.
    expect(yOf()).toBe(FULL - PEEK + 30 + 40);
  });
  it("a press that may drag is captured where it started, so its click stays there", async () => {
    const captured = vi.fn();
    HTMLElement.prototype.setPointerCapture = function (id) {
      captured(this, id);
    };
    await opened(WITH_PEEK);
    fire(handle(), "pointerDown", 0);
    expect(captured.mock.calls).toEqual([[handle(), 1]]);
    fire(handle(), "pointerMove", -20);
    expect(captured).toHaveBeenLastCalledWith(sheet(), 1);
    delete (HTMLElement.prototype as { setPointerCapture?: unknown }).setPointerCapture;
  });

  describe("a peek that changes", () => {
    /** The peek in px, as the CSS of `--sheet-peek` gives it. */
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get(this: HTMLElement) {
          return this.dataset["size"] === "peek" && !this.hasAttribute("data-moving")
            ? parseFloat(this.style.getPropertyValue("--sheet-peek"))
            : FULL;
        },
      });
    });
    const places: (SheetPlace | null)[] = [];
    const onPlace = (at: SheetPlace | null) => void places.push(at);
    const page = (px: number, p: Props = {}) => (
      <Page start kind="drag" live="page" size="peek" onPlace={onPlace} {...p} peek={`${px}px`} />
    );
    beforeEach(() => void (places.length = 0));

    it("on its way up it goes on to the new one, at the speed it had", async () => {
      const { rerender } = render(page(PEEK));
      const first = springs.at(-1)!;
      expect(first.to).toBe(FULL - PEEK);
      act(() => first.opts.onUpdate(700));
      wait(16);
      act(() => first.opts.onUpdate(684));
      rerender(page(PEEK + 100));
      expect(first.stop).toHaveBeenCalled();
      expect(springs.at(-1)).toMatchObject({ from: 684, to: FULL - PEEK - 100 });
      expect(springs.at(-1)!.opts.velocity).toBeCloseTo(-1000, 0);
      await settle();
      expect(sheet().style.transform).toBe("");
    });
    it.each([
      ["grows", 100],
      ["shrinks", -100],
    ])(
      "at rest it %s from where it stands, and its content stays as at the peek",
      async (_, by) => {
        const { rerender } = render(page(PEEK));
        await settle();
        expect(sheet()).not.toHaveAttribute("data-moving");
        places.length = 0;
        rerender(page(PEEK + by));
        expect(yOf()).toBe(FULL - PEEK);
        const run = springs.at(-1)!;
        expect(run).toMatchObject({ from: FULL - PEEK, to: FULL - PEEK - by });
        act(() => run.opts.onUpdate(FULL - PEEK - by / 2));
        for (const at of places) expect(at!.peek).toBe(at!.y);
        expect(places.at(-1)!.rest).toBe(FULL - PEEK - by);
        expect(scrim().style.visibility).toBe("hidden");
        await settle();
        expect(sheet()).not.toHaveAttribute("data-moving");
        expect(places.at(-1)).toBeNull();
      },
    );
    it("a finger that catches it takes it up from there", async () => {
      const { rerender } = render(page(PEEK));
      await settle();
      rerender(page(PEEK - 100));
      const run = springs.at(-1)!;
      act(() => run.opts.onUpdate(FULL - PEEK + 40));
      pull(handle(), -40, 1, { up: false });
      expect(yOf()).toBe(FULL - PEEK);
      // The place it was caught at is still what counts as the peek.
      expect(places.at(-1)!.peek).toBe(FULL - PEEK + 40);
    });
    it("at full nothing moves", async () => {
      const { rerender } = render(page(PEEK, { size: "full" }));
      await settle();
      const runs = springs.length;
      rerender(page(PEEK + 100, { size: "full" }));
      expect(springs).toHaveLength(runs);
      expect(sheet()).not.toHaveAttribute("data-moving");
    });
    it("with less motion it is there at once, and its content hears of it", async () => {
      mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
      const { rerender } = render(page(PEEK));
      await settle();
      places.length = 0;
      rerender(page(PEEK + 100));
      expect(sheet()).not.toHaveAttribute("data-moving");
      expect(places).toEqual([null]);
    });
  });

  describe("content that changes size while it moves", () => {
    let tall = FULL;
    let short = PEEK;
    let seen: (() => void)[] = [];
    beforeEach(() => {
      tall = FULL;
      short = PEEK;
      seen = [];
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get(this: HTMLElement) {
          return this.dataset["size"] === "peek" && !this.hasAttribute("data-moving")
            ? short
            : tall;
        },
      });
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(private f: () => void) {}
          observe() {
            seen.push(this.f);
          }
          disconnect() {
            seen = seen.filter((f) => f !== this.f);
          }
        },
      );
    });
    const resized = (h: { tall: number; short: number }) => {
      ({ tall, short } = h);
      act(() => seen.forEach((f) => f()));
    };
    /** Where the sheet's top edge is, from the screen's bottom. */
    const top = () => tall - yOf();

    it("a word that arrives during the rise leaves the top edge where it is, on its way to the peek", async () => {
      tall = short = 380;
      render(<Page start kind="drag" live="page" {...WITH_PEEK} />);
      const s = springs.at(-1)!;
      expect(s.to).toBe(0);
      act(() => s.opts.onUpdate(116));
      wait(16);
      act(() => s.opts.onUpdate(100));
      resized({ tall: FULL, short: PEEK });
      expect(s.stop).toHaveBeenCalled();
      expect(top()).toBe(280);
      const next = springs.at(-1)!;
      expect(next).toMatchObject({ from: FULL - 280, to: FULL - PEEK });
      // At the speed it had: 16 px up in 16 ms.
      expect(next.opts.velocity).toBeCloseTo(-1000, 0);
      act(() => next.opts.onUpdate(FULL - PEEK - 200));
      expect(top()).toBeLessThan(PEEK + 48);
      await settle();
      expect(sheet().dataset["size"]).toBe("peek");
      expect(sheet().style.transform).toBe("");
      expect(scrim().style.visibility).toBe("hidden");
    });
    it("already past the new peek, it turns back without its old speed", async () => {
      tall = short = 380;
      render(<Page start kind="drag" live="page" {...WITH_PEEK} />);
      act(() => springs.at(-1)!.opts.onUpdate(60));
      wait(16);
      act(() => springs.at(-1)!.opts.onUpdate(20));
      resized({ tall: 700, short: 300 });
      expect(springs.at(-1)).toMatchObject({ from: 340, to: 400, opts: { velocity: 0 } });
    });
    it("under the finger the top edge stays there too", async () => {
      await opened(WITH_PEEK);
      pull(handle(), -100, 1, { up: false });
      expect(top()).toBe(500);
      resized({ tall: 600, short: PEEK });
      expect(top()).toBe(500);
      fire(handle(), "pointerMove", -110);
      expect(top()).toBe(510);
    });
    it("a keyboard that opens during the move is a new rest and no jump", async () => {
      await opened(WITH_PEEK);
      pull(handle(), -100, 0.1);
      const from = springs.at(-1)!.from;
      vi.stubGlobal("innerHeight", window.innerHeight - 300);
      resized({ tall: 500, short: 250 });
      // 300 px less screen: the top edge is as far from the screen's top as it was.
      expect(springs.at(-1)).toMatchObject({ from: from - 300 + 300, to: 250 });
    });
    it("the 200 ms exit goes on from where it is, in the time left", async () => {
      await opened();
      fireEvent.click(button("Close"));
      wait(120);
      resized({ tall: 900, short: 900 });
      const run = played.filter((p) => p.el === sheet()).at(-1)!;
      expect(run.ms).toBe(80);
      expect(run.keyframes.at(-1)).toEqual({ transform: "translateY(932px)" });
      wait(80);
      expect(gone()).toBe(true);
    });
    it("content that shrinks under the finger gives no gap, and no jump on the next move", async () => {
      await opened();
      pull(handle(), 100, 1, { up: false });
      resized({ tall: 600, short: 600 });
      // As far as a pull past the top goes: the paper under the sheet is longer than that.
      expect(yOf()).toBe(-46.67);
      fire(handle(), "pointerMove", 103);
      expect(yOf()).toBe(-45.67);
      fire(handle(), "pointerMove", 240);
      expect(yOf()).toBe(0);
    });
    it("on a spring it shows no gap either", async () => {
      await opened(WITH_PEEK);
      pull(handle(), -100, 0.1);
      resized({ tall: 400, short: 300 });
      expect(springs.at(-1)).toMatchObject({ to: 100 });
      expect(springs.at(-1)!.from).toBeCloseTo(-46.67, 2);
    });
    it("the scrim goes on from where it is when the size changes during the exit", async () => {
      await opened({ ...WITH_PEEK, live: "page" });
      fireEvent.click(button("Show more"));
      await settle();
      expect(scrim().style.opacity).toBe("1");
      fireEvent.keyDown(document.body, { key: "Escape" });
      wait(50);
      // Past halfway to the peek, where a rest has no scrim, while the fade still shows it.
      vi.stubGlobal(
        "DOMMatrix",
        class {
          m42 = 500;
        },
      );
      resized({ tall: 1100, short: PEEK });
      expect(scrim().style.visibility).toBe("");
      const fade = played.filter((p) => p.el === scrim()).at(-1)!;
      expect(fade.ms).toBe(150);
      expect(fade.keyframes).toEqual([{ opacity: "1" }, { opacity: 0 }]);
    });
    it("an observer that tells nothing new changes nothing", async () => {
      await opened(WITH_PEEK);
      pull(handle(), -100, 0.1);
      const { length } = springs;
      resized({ tall: FULL, short: PEEK });
      expect(springs).toHaveLength(length);
      await settle();
      fireEvent.keyDown(document.body, { key: "Escape" });
      const { length: runs } = played;
      resized({ tall: FULL, short: PEEK });
      expect(played).toHaveLength(runs);
    });
    it("at rest it is left to CSS", async () => {
      await opened(WITH_PEEK);
      springs.length = 0;
      resized({ tall: 600, short: 300 });
      expect(springs).toHaveLength(0);
      expect(sheet().style.transform).toBe("");
    });
  });

  describe("caught on its way out", () => {
    const page = () => document.querySelector("main")!;
    it("it stops under the finger, asks to be open again, and is modal and focused as before", async () => {
      const { onOpenChange } = await opened();
      button("Open").focus();
      pull(handle(), 500, 1);
      const s = springs.at(-1)!;
      act(() => s.opts.onUpdate(600));
      expect(inert(page())).toBe(false);
      // Inert parts are skipped by a press: the sheet itself takes it, not the page under it.
      expect(sheet()).not.toHaveAttribute("inert");
      expect(inert(body())).toBe(true);
      fire(sheet(), "pointerDown", 0);
      expect(s.stop).toHaveBeenCalled();
      expect(onOpenChange.mock.calls).toEqual([[false], [true]]);
      expect(sheet()).toHaveAttribute("data-state", "open");
      expect(inert(page())).toBe(true);
      expect(inert(body())).toBe(false);
      expect(sheet()).toHaveFocus();
      fire(sheet(), "pointerMove", -40);
      expect(yOf()).toBe(560);
      for (let y = -60; y >= -400; y -= 20) {
        wait(10);
        fire(sheet(), "pointerMove", y);
      }
      wait(200);
      fire(sheet(), "pointerUp", -400);
      expect(springs.at(-1)).toMatchObject({ from: 200, to: 0 });
      await settle();
      expect(sheet()).toHaveAttribute("data-state", "open");
    });
    it("let go to close after all, it gives the page and the focus back", async () => {
      const { onOpenChange } = await opened();
      button("Open").focus();
      pull(handle(), 500, 1);
      act(() => springs.at(-1)!.opts.onUpdate(600));
      fire(sheet(), "pointerDown", 0);
      wait(200);
      fire(sheet(), "pointerUp", 0);
      expect(onOpenChange.mock.calls).toEqual([[false], [true], [false]]);
      expect(inert(page())).toBe(false);
      expect(button("Open")).toHaveFocus();
      expect(springs.at(-1)).toMatchObject({ from: 600, to: GONE });
      await settle();
      expect(gone()).toBe(true);
    });
    it("a 200 ms exit is caught too, and keeps its own size", async () => {
      function Own() {
        const [open, setOpen] = useState(true);
        return (
          <Sheet {...WITH_PEEK} kind="drag" label="A" open={open} onOpenChange={setOpen}>
            a
          </Sheet>
        );
      }
      render(<Own />);
      await settle();
      fireEvent.click(button("Show more"));
      await settle();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(sheet()).toHaveAttribute("data-state", "closed");
      wait(50);
      fire(sheet(), "pointerDown", 0);
      wait(500);
      expect(sheet()).toHaveAttribute("data-state", "open");
      expect(button("Show less")).toBeInTheDocument();
      fire(sheet(), "pointerMove", 30);
      expect(yOf()).toBe(30);
    });
    it("an owner that opens it at another size takes it from the finger", async () => {
      function Own() {
        const [open, setOpen] = useState(true);
        const [size, setSize] = useState<"peek" | "full">("full");
        return (
          <Sheet
            {...WITH_PEEK}
            kind="drag"
            label="A"
            open={open}
            size={size}
            onSizeChange={setSize}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) setSize("peek");
            }}
          >
            a
          </Sheet>
        );
      }
      render(<Own />);
      await settle();
      fireEvent.keyDown(document.body, { key: "Escape" });
      wait(50);
      fire(sheet(), "pointerDown", 0);
      const s = springs.at(-1)!;
      expect(s.to).toBe(FULL - PEEK);
      expect(sheet()).not.toHaveAttribute("data-drag");
      act(() => s.opts.onUpdate(150));
      fire(sheet(), "pointerMove", 50);
      expect(yOf()).toBe(150);
      fire(sheet(), "pointerUp", 50);
      expect(s.stop).not.toHaveBeenCalled();
      await settle();
      expect(sheet().dataset["size"]).toBe("peek");
      expect(sheet().style.transform).toBe("");
    });
    it.each(["Move", "Close"])(
      "its click never reaches %s, however late, and the next tap works",
      async (name) => {
        const got = vi.fn();
        const { onOpenChange } = await opened({
          onPage: got,
          children: (
            <button type="button" onClick={got}>
              Move
            </button>
          ),
        } as Props);
        onOpenChange.mockImplementation((o) => !o && got());
        pull(handle(), 500, 1);
        got.mockClear();
        act(() => springs.at(-1)!.opts.onUpdate(100));
        fire(sheet(), "pointerDown", 0);
        wait(200);
        fire(sheet(), "pointerUp", 0);
        wait(3000);
        fireEvent.click(button(name), { detail: 1 });
        expect(got).not.toHaveBeenCalled();
        await settle();
        expect(sheet()).toHaveAttribute("data-state", "open");
        fire(button(name), "pointerDown", 0);
        fire(button(name), "pointerUp", 0);
        fireEvent.click(button(name), { detail: 1 });
        expect(got).toHaveBeenCalledTimes(1);
      },
    );
    it("a click with no finger or mouse behind it reaches its row after a dragged catch", async () => {
      const got = vi.fn();
      await opened({
        children: (
          <button type="button" onClick={got}>
            Move
          </button>
        ),
      });
      pull(handle(), 500, 1);
      act(() => springs.at(-1)!.opts.onUpdate(100));
      // A dragged touch gives no click, so nothing has lifted the mark.
      pull(sheet(), -60, 0.5);
      await settle();
      expect(sheet()).toHaveAttribute("data-state", "open");
      fireEvent.click(button("Move"), { detail: 0 });
      expect(got).toHaveBeenCalledTimes(1);
      // The mark is still there for a late click of the browser.
      fireEvent.click(button("Move"), { detail: 1 });
      expect(got).toHaveBeenCalledTimes(1);
    });
    it("a key after a catch still presses the handle", async () => {
      const { onOpenChange } = await opened();
      pull(handle(), 500, 1);
      act(() => springs.at(-1)!.opts.onUpdate(100));
      fire(sheet(), "pointerDown", 0);
      wait(200);
      fire(sheet(), "pointerUp", 0);
      await settle();
      onOpenChange.mockClear();
      // The catch's own click has not come yet: a key's click has no press behind it, so it counts.
      fireEvent.keyDown(handle(), { key: "Enter" });
      fireEvent.click(handle(), { detail: 0 });
      expect(onOpenChange.mock.calls).toEqual([[false]]);
    });
    it("a key does not let the catch's late click through", async () => {
      const got = vi.fn();
      await opened({
        children: (
          <button type="button" onClick={got}>
            Move
          </button>
        ),
      });
      pull(handle(), 500, 1);
      act(() => springs.at(-1)!.opts.onUpdate(100));
      fire(sheet(), "pointerDown", 0);
      wait(200);
      fire(sheet(), "pointerUp", 0);
      fireEvent.keyDown(sheet(), { key: "Tab" });
      fireEvent.click(button("Move"), { detail: 1 });
      expect(got).not.toHaveBeenCalled();
    });
    describe("the scrim", () => {
      /** Full, let go with Escape, and caught early in its 200 ms: far down, the fade behind it. */
      async function caughtEarly(shown: string) {
        await opened({ ...WITH_PEEK, live: "page" });
        fireEvent.click(button("Show more"));
        await settle();
        fireEvent.keyDown(document.body, { key: "Escape" });
        wait(42);
        vi.stubGlobal(
          "DOMMatrix",
          class {
            m42 = 500;
          },
        );
        // What the browser shows is the fade's opacity, not the one in the style.
        const style = window.getComputedStyle.bind(window);
        const now = { opacity: shown };
        vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
          const s = style(el, pseudo);
          if (el !== scrim()) return s;
          return new Proxy(s, {
            get: (o, k) => (k === "opacity" ? now.opacity : (Reflect.get(o, k) as unknown)),
          });
        });
        fire(sheet(), "pointerDown", 0);
        return now;
      }
      const fades = () => played.filter((p) => p.el === scrim());
      afterEach(() => void vi.restoreAllMocks());

      it("comes back at once under reduced motion, with the sheet, and nothing plays on", async () => {
        mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
        const onOpenChange = vi.fn();
        render(<Page start kind="drag" onOpenChange={onOpenChange} />);
        wait(150);
        fireEvent.click(scrim());
        const out = played.slice(-2);
        expect(out.map((p) => p.ms)).toEqual([150, 150]);
        wait(60);
        const { length } = played;
        fire(sheet(), "pointerDown", 0);
        expect(onOpenChange.mock.calls).toEqual([[false], [true]]);
        for (const p of out) expect(p.cancel).toHaveBeenCalled();
        expect(scrim().style).toMatchObject({ opacity: "1", visibility: "" });
        fire(sheet(), "pointerUp", 0);
        wait(300);
        expect(played).toHaveLength(length);
        expect(springs).toHaveLength(0);
        expect(sheet()).toHaveAttribute("data-state", "open");
        expect(scrim().style.opacity).toBe("1");
      });

      it("goes to what belongs to its place in 200 ms, also while the finger holds still", async () => {
        await caughtEarly("0.34");
        // Past the peek there is no scrim. The style says so at once and the fade covers the step.
        expect(scrim().style.opacity).toBe("0");
        const fade = fades().at(-1)!;
        expect(fade.ms).toBe(200);
        expect(fade.easing).toBe("linear");
        // No end is given: it is the opacity of the style, which follows the finger.
        expect(fade.keyframes).toEqual([{ opacity: "0.34", visibility: "visible" }, {}]);
        const { length } = fades();
        fire(sheet(), "pointerMove", -400);
        expect(Number(scrim().style.opacity)).toBeCloseTo(0.5, 2);
        expect(fades()).toHaveLength(length);
        expect(fade.cancel).not.toHaveBeenCalled();
      });
      it("closed again halfway that fade, it leaves from what it shows", async () => {
        const now = await caughtEarly("0.34");
        const fade = fades().at(-1)!;
        wait(100);
        now.opacity = "0.2";
        fireEvent.keyDown(document.body, { key: "Escape" });
        expect(fade.cancel).toHaveBeenCalled();
        expect(fades().at(-1)!.keyframes).toEqual([{ opacity: "0.2" }, { opacity: 0 }]);
        expect(scrim().style.visibility).toBe("");
      });
      it("has no fade of its own when it already shows what belongs there", async () => {
        await opened();
        pull(handle(), 500, 1);
        const { length } = fades();
        act(() => springs.at(-1)!.opts.onUpdate(400));
        fire(sheet(), "pointerDown", 0);
        expect(scrim().style.opacity).toBe("0.5");
        expect(fades()).toHaveLength(length);
      });
    });
    it("with an owner that keeps it closed, it finishes closing from where it is", async () => {
      const asked = vi.fn();
      function Closed() {
        const [open, setOpen] = useState(true);
        return (
          <>
            <main />
            <Sheet
              kind="drag"
              label="A"
              open={open}
              onOpenChange={(o) => {
                asked(o);
                if (!o) setOpen(false);
              }}
            >
              a
            </Sheet>
          </>
        );
      }
      render(<Closed />);
      await settle();
      pull(handle(), 500, 1);
      act(() => springs.at(-1)!.opts.onUpdate(600));
      fire(sheet(), "pointerDown", 0);
      wait(10);
      fire(sheet(), "pointerMove", -300);
      wait(200);
      fire(sheet(), "pointerUp", -300);
      expect(asked.mock.calls).toEqual([[false], [true]]);
      expect(inert(page())).toBe(false);
      expect(springs.at(-1)).toMatchObject({ from: 300, to: GONE });
      await settle();
      expect(gone()).toBe(true);
    });
  });

  it.each([
    [-300, "peek"],
    [300, "full"],
  ] as const)(
    "a new size from the caller during a drag (%i px, to %s) ends the drag",
    async (dy, to) => {
      const card = (size: "peek" | "full") => (
        <>
          <main />
          <Sheet
            {...WITH_PEEK}
            kind="drag"
            live="page"
            label="A"
            open
            onOpenChange={() => {}}
            size={size}
          >
            a
          </Sheet>
        </>
      );
      const { rerender } = render(card(to === "peek" ? "full" : "peek"));
      await settle();
      pull(handle(), to === "peek" ? 100 : dy / 3, 1, { up: false });
      rerender(card(to));
      expect(sheet()).not.toHaveAttribute("data-drag");
      expect(covered(document.querySelector("main")!)).toBe(to === "full");
      fire(handle(), "pointerUp", dy);
      await settle();
      expect(sheet().hasAttribute("aria-modal")).toBe(to === "full");
    },
  );
  it("a caller that ignores the new size gets the sheet back at its rest at once", async () => {
    const onSizeChange = vi.fn();
    render(
      <Sheet
        {...WITH_PEEK}
        kind="drag"
        label="A"
        open
        onOpenChange={() => {}}
        size="peek"
        onSizeChange={onSizeChange}
      >
        a
      </Sheet>,
    );
    await settle();
    pull(handle(), -250, 0.5);
    expect(onSizeChange.mock.calls).toEqual([["full"]]);
    expect(springs.map((s) => s.to)).toEqual([FULL - PEEK]);
  });
  it("caught by its handle, it does not also press it", async () => {
    const { onOpenChange } = await opened();
    pull(handle(), 100, 0.1);
    act(() => springs.at(-1)!.opts.onUpdate(60));
    fire(handle(), "pointerDown", 0);
    fire(handle(), "pointerUp", 0);
    // On a phone the click comes a moment after the finger.
    wait(50);
    fireEvent.click(handle(), { detail: 1 });
    expect(onOpenChange).not.toHaveBeenCalled();
    await settle();
    fire(handle(), "pointerDown", 0);
    fire(handle(), "pointerUp", 0);
    fireEvent.click(handle(), { detail: 1 });
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });
  describe("a press on the handle of a rising sheet", () => {
    /** A card on its way up, caught by its handle and let go; `got` hears every press in it. */
    async function caught(o: { hold?: number; second?: boolean } = {}) {
      const got = vi.fn();
      render(
        <Page start kind="drag" live="page" {...WITH_PEEK} onSizeChange={() => got("size")}>
          <button type="button" onClick={() => got("Close")}>
            Close
          </button>
          <button type="button" onClick={() => got("Move")}>
            Move
          </button>
          <input aria-label="What happened?" onClick={() => got("field")} />
        </Page>,
      );
      act(() => springs.at(-1)!.opts.onUpdate(600));
      fire(handle(), "pointerDown", 0);
      wait(o.hold ?? 60);
      if (o.second)
        act(
          () =>
            void fireEvent.pointerDown(sheet(), {
              pointerId: 2,
              pointerType: "touch",
              isPrimary: false,
            }),
        );
      fire(handle(), "pointerUp", 0);
      return got;
    }
    const field = () => screen.getByRole("textbox", { hidden: true });
    const parts = {
      Close: () => button("Close"),
      Move: () => button("Move"),
      field,
      size: () => handle(),
    };
    const names = Object.keys(parts) as (keyof typeof parts)[];

    it.each(names)("its late click never reaches %s, and the next tap there counts", async (n) => {
      const got = await caught();
      wait(3000);
      const el = parts[n]();
      // The browser moves the focus on mousedown, and a phone's keyboard opens with it.
      expect(fireEvent.mouseDown(el, { detail: 1 })).toBe(false);
      fireEvent.click(el, { detail: 1 });
      expect(got).not.toHaveBeenCalled();
      await settle();
      fire(el, "pointerDown", 0);
      fire(el, "pointerUp", 0);
      expect(fireEvent.mouseDown(el, { detail: 1 })).toBe(true);
      fireEvent.click(el, { detail: 1 });
      expect(got.mock.calls).toEqual([[n]]);
    });
    it("a tap counts too when the browser never sent the first click", async () => {
      const got = await caught({ hold: 800 });
      await settle();
      fire(button("Move"), "pointerDown", 0);
      fire(button("Move"), "pointerUp", 0);
      fireEvent.click(button("Move"), { detail: 1 });
      expect(got.mock.calls).toEqual([["Move"]]);
    });
    it("a key and a screen reader's click count at once", async () => {
      const got = await caught();
      fireEvent.keyDown(button("Move"), { key: "Enter" });
      fireEvent.click(button("Move"), { detail: 0 });
      fireEvent.click(button("Close"), { detail: 0 });
      expect(got.mock.calls).toEqual([["Move"], ["Close"]]);
    });
    it("a second finger does not let the click through", async () => {
      const got = await caught({ second: true });
      fireEvent.click(button("Close"), { detail: 1 });
      expect(got).not.toHaveBeenCalled();
    });
    it.each([
      ["Move", false],
      ["Close", false],
      ["Row", true],
    ])(
      "a press on a row reaches only that row, wherever its click lands: %s",
      async (name, counts) => {
        const got = vi.fn();
        render(
          <Page start kind="drag" live="page" {...WITH_PEEK}>
            {["Close", "Row", "Move"].map((n) => (
              <button key={n} type="button" onClick={() => got(n)}>
                <span>{n}</span> <i data-testid={n} />
              </button>
            ))}
          </Page>,
        );
        act(() => springs.at(-1)!.opts.onUpdate(600));
        const pressed = screen.getByText("Row");
        fire(pressed, "pointerDown", 0);
        fire(pressed, "pointerUp", 0);
        // Another part of the same button is still the same button.
        const el = screen.getByTestId(name);
        expect(fireEvent.mouseDown(el, { detail: 1 })).toBe(counts);
        fireEvent.click(el, { detail: 1 });
        expect(got.mock.calls).toEqual(counts ? [["Row"]] : []);
        // One click for one press: the next one is nobody's late click.
        fireEvent.click(screen.getByTestId("Move"), { detail: 1 });
        expect(got).toHaveBeenLastCalledWith("Move");
      },
    );
    it("a press on a switch still switches when its click lands on the row's words", async () => {
      const got = vi.fn();
      render(
        <Page start kind="drag" live="page" {...WITH_PEEK}>
          <label>
            <span>Sounds</span>
            <input type="checkbox" onChange={got} />
          </label>
        </Page>,
      );
      act(() => springs.at(-1)!.opts.onUpdate(600));
      fire(screen.getByRole("checkbox"), "pointerDown", 0);
      fire(screen.getByRole("checkbox"), "pointerUp", 0);
      fireEvent.click(screen.getByText("Sounds"), { detail: 1 });
      expect(got).toHaveBeenCalledTimes(1);
    });
    it("a press on a word reaches only that word", async () => {
      const got = vi.fn();
      render(
        <Page start kind="drag" live="page" {...WITH_PEEK}>
          <p onClick={(e) => got((e.target as Element).textContent)}>
            <span>Zij</span> <span>woont</span>
          </p>
        </Page>,
      );
      act(() => springs.at(-1)!.opts.onUpdate(600));
      for (const [click, calls] of [
        ["woont", []],
        ["Zij", [["Zij"]]],
      ] as const) {
        fire(screen.getByText("Zij"), "pointerDown", 0);
        fire(screen.getByText("Zij"), "pointerUp", 0);
        fireEvent.click(screen.getByText(click), { detail: 1 });
        expect(got.mock.calls).toEqual(calls);
      }
    });
    it("a tap on a row of a rising sheet is still a tap on that row", async () => {
      const got = vi.fn();
      render(
        <Page start kind="drag" {...WITH_PEEK}>
          <button type="button" onClick={got}>
            Move
          </button>
        </Page>,
      );
      act(() => springs.at(-1)!.opts.onUpdate(600));
      fire(button("Move"), "pointerDown", 0);
      fire(button("Move"), "pointerUp", 0);
      fireEvent.click(button("Move"), { detail: 1 });
      expect(got).toHaveBeenCalledTimes(1);
    });
  });
  describe("caught by its handle on the way down, the finger is then over the page", () => {
    /** Pulled up from the peek, let go, caught on its way back and let go again. */
    async function caught(p: Props = {}) {
      const onPage = vi.fn();
      const r = await opened({ ...WITH_PEEK, live: "page", onPage, ...p } as Props);
      pull(handle(), -100, 0.1);
      act(() => springs.at(-1)!.opts.onUpdate(350));
      fire(handle(), "pointerDown", 0);
      wait(60);
      fire(handle(), "pointerUp", 0);
      return { ...r, onPage };
    }
    it("its late click does not close the sheet by the scrim, and the next tap there does", async () => {
      const { onOpenChange } = await caught({ live: "none" });
      expect(fireEvent.mouseDown(scrim(), { detail: 1 })).toBe(false);
      fireEvent.click(scrim(), { detail: 1 });
      expect(onOpenChange).not.toHaveBeenCalled();
      fire(scrim(), "pointerDown", 0);
      fireEvent.click(scrim(), { detail: 1 });
      expect(onOpenChange.mock.calls).toEqual([[false]]);
    });
    it("nor does it press a word of a live page; a press anywhere ends that", async () => {
      const { onPage } = await caught();
      expect(fireEvent.mouseDown(button("A word"), { detail: 1 })).toBe(false);
      fireEvent.click(button("A word"), { detail: 1 });
      expect(onPage).not.toHaveBeenCalled();
      await settle();
      fire(button("A word"), "pointerDown", 0);
      expect(fireEvent.mouseDown(button("A word"), { detail: 1 })).toBe(true);
      fireEvent.click(button("A word"), { detail: 1 });
      expect(onPage).toHaveBeenCalledTimes(1);
    });
    it("a tap on the page counts when the first click never came, also where the page keeps the press to itself", async () => {
      const { onPage } = await caught();
      button("A word").addEventListener("pointerdown", (e) => e.stopPropagation());
      fire(button("A word"), "pointerDown", 0);
      fireEvent.click(button("A word"), { detail: 1 });
      expect(onPage).toHaveBeenCalledTimes(1);
    });
    it("a key's and a screen reader's click on the page count at once", async () => {
      const { onPage } = await caught();
      fireEvent.click(button("A word"), { detail: 0 });
      expect(onPage).toHaveBeenCalledTimes(1);
    });
    it("nothing listens any more once the sheet is off the page", async () => {
      const add = vi.spyOn(window, "addEventListener");
      const off = vi.spyOn(window, "removeEventListener");
      const { unmount } = await caught();
      unmount();
      const word = document.createElement("button");
      const got = vi.fn();
      word.onclick = got;
      document.body.append(word);
      fireEvent.click(word, { detail: 1 });
      expect(got).toHaveBeenCalledTimes(1);
      const ours = (calls: unknown[][]) =>
        calls.filter(([t]) => t === "click" || t === "mousedown" || t === "pointerdown").length;
      expect(ours(add.mock.calls)).toBeGreaterThan(0);
      expect(ours(off.mock.calls)).toBeGreaterThanOrEqual(ours(add.mock.calls));
      word.remove();
      add.mockRestore();
      off.mockRestore();
    });
  });
  it("a text field, a slider and other controls keep the finger", async () => {
    await opened({
      ...WITH_PEEK,
      children: (
        <>
          <textarea />
          <input type="range" />
          <select />
          <div role="slider" tabIndex={0} />
        </>
      ),
    });
    for (const el of body().children) {
      pull(el, -60, 0.5);
      touch(el, "touchStart", 0);
      expect(touch(el, "touchMove", 20).defaultPrevented).toBe(false);
    }
    expect(springs).toHaveLength(0);
    expect(yOf()).toBe(0);
  });
  it("a second finger changes nothing while the first one drags", async () => {
    await opened(WITH_PEEK);
    const second = (kind: "pointerDown" | "pointerMove" | "pointerUp", clientY: number) =>
      act(
        () =>
          void fireEvent[kind](handle(), {
            pointerId: 2,
            pointerType: "touch",
            isPrimary: false,
            clientY,
          }),
      );
    pull(handle(), -60, 1, { up: false });
    second("pointerDown", 500);
    second("pointerMove", 700);
    second("pointerUp", 700);
    expect(springs).toHaveLength(0);
    expect(yOf()).toBe(FULL - PEEK - 60);
    fire(handle(), "pointerMove", -70);
    expect(yOf()).toBe(FULL - PEEK - 70);
  });
  it("a drag in a dialog that the content opened leaves the sheet where it is", async () => {
    await opened({
      ...WITH_PEEK,
      children: (
        <Dialog title="Delete?" open onOpenChange={() => {}}>
          <p>Gone for good.</p>
        </Dialog>
      ),
    });
    pull(screen.getByText("Gone for good."), 60, 0.5);
    expect(springs).toHaveLength(0);
    expect(document.querySelector<HTMLElement>(".k-sheet")!.style.transform).toBe("");
  });
  it.each(["menu", "drag"] as const)(
    "Escape during a %s sheet's exit reaches the layer under it before React's next task",
    async (kind) => {
      const style = document.createElement("style");
      style.textContent = `.k-sheet[data-state="closed"] { animation-name: k-sheet-out; }`;
      document.head.append(style);
      const onDialog = vi.fn();
      const two = (open: boolean) => (
        <>
          <Dialog title="Under" open onOpenChange={onDialog} />
          <Sheet kind={kind} label="A" open={open} onOpenChange={() => {}}>
            a
          </Sheet>
        </>
      );
      const { rerender } = render(two(true));
      await settle();
      rerender(two(false));
      expect(document.querySelector(".k-sheet")).not.toBeNull();
      // Outside act, React does its later work later, as in the app.
      const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      env.IS_REACT_ACT_ENVIRONMENT = false;
      const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      document.body.dispatchEvent(key);
      const { calls } = onDialog.mock;
      env.IS_REACT_ACT_ENVIRONMENT = true;
      expect(calls).toEqual([[false]]);
      expect(document.querySelector(".k-sheet")).toBeNull();
      style.remove();
    },
  );
  it.each(["menu", "drag"] as const)(
    "a leaving %s sheet passes Escape on to the layer under it",
    async (kind) => {
      const style = document.createElement("style");
      style.textContent = `.k-sheet[data-state="closed"] { animation-name: k-sheet-out; }`;
      document.head.append(style);
      const onDialog = vi.fn();
      const onPage = vi.fn();
      document.body.addEventListener("keydown", onPage);
      const two = (open: boolean) => (
        <>
          <Dialog title="Under" open onOpenChange={onDialog} />
          <Sheet kind={kind} label="A" open={open} onOpenChange={() => {}}>
            a
          </Sheet>
        </>
      );
      const { rerender } = render(two(false));
      rerender(two(true));
      await settle();
      rerender(two(false));
      expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
      fireEvent.keyDown(document.body, { key: "Escape" });
      wait(1);
      expect(onDialog.mock.calls).toEqual([[false]]);
      expect(onPage).toHaveBeenCalledTimes(1);
      expect(document.querySelector(".k-sheet")).toBeNull();
      document.body.removeEventListener("keydown", onPage);
      style.remove();
    },
  );

  it("a capture that moves from a row to the sheet is not a lost pointer", async () => {
    await opened(WITH_PEEK);
    pull(button("Move"), -60, 0.5, { up: false });
    act(() => void fireEvent.lostPointerCapture(button("Move"), { pointerId: 1 }));
    expect(springs).toHaveLength(0);
    expect(yOf()).toBe(FULL - PEEK - 60);
  });

  it("with the page live, the scrim comes in from halfway and the sheet goes modal there", async () => {
    await opened({ ...WITH_PEEK, live: "page" });
    pull(handle(), -190, 1, { up: false });
    expect(sheet()).not.toHaveAttribute("aria-modal");
    expect(document.querySelector("[inert]")).toBeNull();
    fire(handle(), "pointerMove", -300);
    expect(Number(scrim().style.opacity)).toBeCloseTo(0.5, 2);
    expect(sheet()).toHaveAttribute("aria-modal", "true");
    fire(handle(), "pointerMove", -190);
    expect(sheet()).not.toHaveAttribute("aria-modal");
    expect(document.querySelector("[inert]")).toBeNull();
  });
  it("the content is the same, with its scroll, from the peek to full and back", async () => {
    await opened({ ...WITH_PEEK, live: "page" });
    const row = button("Move");
    const box = body();
    box.scrollTop = 30;
    for (const name of ["Show more", "Show less"]) {
      fireEvent.click(button(name));
      await settle();
      expect(button("Move")).toBe(row);
      expect(body()).toBe(box);
      expect(box.scrollTop).toBe(30);
    }
  });

  it("a flicked-closed drag sheet unmounts when its spring finishes", async () => {
    await opened();
    pull(handle(), 500, 1);
    expect(sheet()).toHaveAttribute("data-state", "closed");
    expect(document.querySelectorAll("body > [inert]:not(.k-sheet)")).toHaveLength(0);
    wait(1000);
    expect(gone()).toBe(false);
    await settle();
    expect(gone()).toBe(true);
    expect(document.querySelector(".k-sheet-scrim")).toBeNull();
  });
  it("closed by Esc or its button it leaves in 200 ms, and unmounts then", async () => {
    await opened();
    fireEvent.click(button("Close"));
    const run = played.find((p) => p.el === sheet())!;
    expect(run.ms).toBe(200);
    expect(run.keyframes.at(-1)).toEqual({ transform: `translateY(${GONE}px)` });
    wait(199);
    expect(gone()).toBe(false);
    wait(1);
    expect(gone()).toBe(true);
    // Canceled there, it would show at its rest again until React takes it off the page.
    expect(run.cancel).not.toHaveBeenCalled();
  });
  it("opened again while it leaves, it turns round and stays", async () => {
    await opened();
    fireEvent.click(button("Close"));
    wait(100);
    fireEvent.click(button("Open"));
    wait(1000);
    await settle();
    expect(sheet()).toHaveAttribute("data-state", "open");
    expect(sheet().style.transform).toBe("");
  });
  it("a caller that keeps it open gets it back at its rest", async () => {
    render(
      <Sheet kind="drag" label="A" open onOpenChange={() => {}}>
        a
      </Sheet>,
    );
    await settle();
    pull(handle(), 500, 1);
    await settle();
    expect(springs.at(-1)).toMatchObject({ from: GONE, to: 0 });
  });
  it("unmounted in the middle of a spring, it stops", async () => {
    const { unmount } = await opened(WITH_PEEK);
    pull(handle(), -50, 0.1);
    const s = springs.at(-1)!;
    unmount();
    expect(s.stop).toHaveBeenCalled();
  });

  it("under reduced motion it fades, and a drag still follows the finger and lands at once", async () => {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    const onSizeChange = vi.fn();
    render(<Page start kind="drag" {...WITH_PEEK} onSizeChange={onSizeChange} />);
    expect(sheet()).toHaveAttribute("data-rm-fade");
    expect(scrim()).toHaveAttribute("data-rm-fade");
    expect(played.find((p) => p.el === sheet())).toMatchObject({
      keyframes: [{ opacity: 0 }, { opacity: 1 }],
      ms: 150,
    });
    pull(handle(), -250, 0.5, { up: false });
    expect(yOf()).toBe(FULL - PEEK - 250);
    fire(handle(), "pointerUp", -250);
    expect(onSizeChange.mock.calls).toEqual([["full"]]);
    expect(sheet().style.transform).toBe("");
    fireEvent.click(scrim());
    expect(played.at(-1)!.ms).toBe(150);
    wait(150);
    expect(gone()).toBe(true);
    expect(springs).toHaveLength(0);
  });
  it("the caller's own motion setting does the same", () => {
    render(<Page start kind="drag" motion={false} />);
    expect(springs).toHaveLength(0);
    expect(sheet()).toHaveAttribute("data-motion", "off");
    expect(played.find((p) => p.el === sheet())!.ms).toBe(150);
  });
  it("reduced motion that comes while it closes still ends closed", async () => {
    let less = false;
    const heard = new Set<() => void>();
    vi.stubGlobal("matchMedia", () => ({
      get matches() {
        return less;
      },
      addEventListener: (_: string, f: () => void) => heard.add(f),
      removeEventListener: (_: string, f: () => void) => heard.delete(f),
    }));
    await opened();
    pull(handle(), 500, 1);
    const s = springs.at(-1)!;
    less = true;
    act(() => heard.forEach((f) => f()));
    expect(s.stop).toHaveBeenCalled();
    wait(150);
    expect(gone()).toBe(true);
  });
});
