/** The word sheet listens to how fast it is flicked, not only how far. */
import { act, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { forgetLastPeek, sheetAfterDrag, useBottomSheet } from "./useBottomSheet.js";

describe("letting go of the word sheet", () => {
  it("a long drag decides, a short slow one springs back", () => {
    expect(sheetAfterDrag("peek", 80, 0.1)).toBe("close");
    expect(sheetAfterDrag("peek", -80, -0.1)).toBe("full");
    expect(sheetAfterDrag("full", 80, 0.1)).toBe("peek");
    expect(sheetAfterDrag("peek", 30, 0.1)).toBe("stay");
  });

  it("a quick short flick down closes the peek, as a long drag does", () => {
    expect(sheetAfterDrag("peek", 40, 0.9)).toBe("close");
    expect(sheetAfterDrag("full", 40, 0.9)).toBe("peek");
  });

  it("a quick short flick up opens the details", () => {
    expect(sheetAfterDrag("peek", -40, -0.9)).toBe("full");
  });

  it("a flick against the drag is not a decision (moved down, flicked back up)", () => {
    expect(sheetAfterDrag("peek", 30, -0.9)).toBe("stay");
  });
});

/** The sheet as AppShell has it: `data-sheet` follows the size, on a phone-sized window. */
function harness() {
  forgetLastPeek();
  const panel = document.createElement("aside");
  panel.className = "inspector-panel";
  panel.dataset["sheet"] = "peek";
  panel.innerHTML = `<div class="inspector-scroll"><div class="inspector-body"><div class="k-inspector">
    <div class="k-inspector-peek"><div class="card-senses">x</div></div></div></div></div>
    <button class="sheet-grip"></button>`;
  document.body.append(panel);
  Object.defineProperty(panel, "offsetHeight", { configurable: true, get: () => 734 });
  panel.style.setProperty("--sheet-peek", "511px");
  const mm = window.matchMedia;
  window.matchMedia = ((q: string) => ({
    matches: q.includes("max-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  const close = vi.fn();
  const ref = { current: panel };
  const h = renderHook(
    ({ open }: { open: boolean }) => {
      const s = useBottomSheet(ref, open, close);
      useLayoutEffect(() => {
        panel.dataset["sheet"] = s.size;
      }, [s.size]);
      return s;
    },
    { initialProps: { open: true } },
  );
  // The handle toggles on its click, as in AppShell.
  const grip = panel.querySelector<HTMLElement>(".sheet-grip")!;
  grip.addEventListener("click", () => h.result.current.toggle());
  const at = (type: string, y: number, on: Element = panel, id = 1) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: y });
    Object.defineProperty(e, "pointerId", { value: id });
    act(() => void (type === "pointerdown" ? on : window).dispatchEvent(e));
  };
  /** A tap on the handle: down, up, click. */
  const tapGrip = () => {
    at("pointerdown", 100, grip);
    at("pointerup", 100, grip);
    act(() => grip.click());
  };
  /** A key on the handle: jsdom has no activation, so Enter and Space click it as a browser does. */
  const pressGrip = (key: string) => {
    act(() => {
      grip.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      grip.click();
      grip.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
    });
  };
  return {
    panel,
    close,
    h,
    at,
    tapGrip,
    pressGrip,
    restore: () => {
      h.unmount();
      panel.remove();
      window.matchMedia = mm;
    },
  };
}
const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

/**
 * The sheet's transform as index.css computes it (jsdom has no stylesheet): the inline one while
 * the card moves, else its rest at the peek (734 - 511 = 223 px) plus `--sheet-drag`.
 */
function sheetCss(panel: HTMLElement) {
  const real = window.getComputedStyle.bind(window);
  const transform = () => {
    const inline = /translateY\((-?[\d.]+)px\)/.exec(panel.style.transform);
    const drag = parseFloat(panel.style.getPropertyValue("--sheet-drag")) || 0;
    const y = inline
      ? Number(inline[1])
      : panel.dataset["sheet"] === "full"
        ? Math.max(0, drag)
        : 223 + drag;
    return `matrix(1, 0, 0, 1, 0, ${y})`;
  };
  return vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
    const cs = real(el, pseudo);
    if (el !== panel) return cs;
    return new Proxy(cs, {
      get(target, key) {
        if (key === "transform") return transform();
        const v: unknown = Reflect.get(target, key);
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
  });
}
/**
 * The peek part laid out as in a layout where it keeps its box at full: its bottom `atPeek()` px
 * below the sheet's top at the peek (495: a peek of 495 + 16 = 511 px), 695 px at full.
 */
function peekBoxes(atPeek = () => 495) {
  const rects = vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
    this: Element,
  ) {
    return (this.matches(".k-inspector-peek") ? [{}] : []) as unknown as DOMRectList;
  });
  const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    const full = this.closest<HTMLElement>(".inspector-panel")?.dataset["sheet"] === "full";
    const bottom = this.matches(".k-inspector-peek") ? (full ? 695 : atPeek()) : 0;
    return { top: 0, bottom, height: bottom, left: 0, width: 0 } as DOMRect;
  });
  return () => {
    rects.mockRestore();
    box.mockRestore();
  };
}
const resize = () => act(() => void window.dispatchEvent(new Event("resize")));
const yOf = (panel: HTMLElement) =>
  Number(/translateY\((-?[\d.]+)px\)/.exec(panel.style.transform)?.[1]);

describe("the word card's moves, one after the other", () => {
  it("a handle tap during the card's move turns it back; the state and the card agree", async () => {
    const t = harness();
    try {
      act(() => t.h.result.current.toggle());
      await wait(40);
      act(() => t.h.result.current.toggle());
      await wait(500);
      expect(t.h.result.current.size).toBe("peek");
      expect(t.panel.dataset["sheet"]).toBe("peek");
      expect(t.panel.style.transform).toBe("");
    } finally {
      t.restore();
    }
  });

  it("a finger on the moving card takes it from where it is", async () => {
    const t = harness();
    const y = () => Number(/translateY\((-?[\d.]+)px\)/.exec(t.panel.style.transform)?.[1]);
    try {
      act(() => t.h.result.current.toggle());
      await wait(60);
      t.at("pointerdown", 400);
      const grabbed = y();
      expect(grabbed).toBeGreaterThan(0);
      expect(grabbed).toBeLessThan(223);
      t.at("pointermove", 440);
      await wait(40);
      // It stays under the finger: 40 px lower than where it was taken.
      expect(y()).toBeCloseTo(grabbed + 40, 0);
      t.at("pointerup", 440);
      await wait(500);
      expect(t.panel.dataset["sheet"]).toBe(t.h.result.current.size);
      expect(t.panel.style.transform).toBe("");
    } finally {
      t.restore();
    }
  });

  it("up a little, then down to close: it closes at once, without playing back first", () => {
    const t = harness();
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 390);
      t.at("pointermove", 520);
      t.at("pointerup", 520);
      expect(t.close).toHaveBeenCalledTimes(1);
      expect(t.panel.style.transform).toBe("");
      expect(t.panel.dataset["sheet"]).toBe("peek");
    } finally {
      t.restore();
    }
  });

  it("closed with a finger still on it (Back): the card is put back as it was", () => {
    const t = harness();
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 340);
      expect(t.panel.dataset["dragging"]).toBe("");
      t.h.rerender({ open: false });
      expect(t.panel.dataset["dragging"]).toBeUndefined();
      expect(t.panel.style.transform).toBe("");
      expect(t.panel.style.getPropertyValue("--sheet-drag")).toBe("");
      expect(t.panel.dataset["sheet"]).toBe("peek");
    } finally {
      t.restore();
    }
  });

  it("closed during the card's move (a tap outside): the move stops, nothing comes after", async () => {
    const t = harness();
    try {
      act(() => t.h.result.current.toggle());
      await wait(40);
      t.h.rerender({ open: false });
      await wait(400);
      expect(t.panel.style.transform).toBe("");
      expect(t.h.result.current.size).toBe("peek");
    } finally {
      t.restore();
    }
  });

  it("while the first word loads, the card waits out of sight with a peek the page can keep clear of", () => {
    const t = harness();
    try {
      // No peek part yet: the word is loading.
      t.h.rerender({ open: false });
      t.panel.querySelector(".k-inspector")!.remove();
      t.panel.style.removeProperty("--sheet-peek");
      t.h.rerender({ open: true });
      expect(t.panel.style.getPropertyValue("--sheet-peek")).not.toBe("0px");
    } finally {
      t.restore();
    }
  });
});

describe("the word card, second look", () => {
  it("an early tap on the handle during the move turns it back", async () => {
    const t = harness();
    try {
      t.tapGrip();
      await wait(20);
      t.tapGrip();
      await wait(500);
      expect(t.h.result.current.size).toBe("peek");
      expect(t.panel.dataset["sheet"]).toBe("peek");
    } finally {
      t.restore();
    }
  });

  it("the first card does not stay below the screen when its timer comes a little early", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const t = harness();
    try {
      t.h.rerender({ open: false });
      t.panel.querySelector(".k-inspector")!.remove();
      t.h.rerender({ open: true });
      expect(t.panel.dataset["sheetWait"]).toBe("");
      // The clock has not moved when the hold's timer fires: the hold is over all the same.
      await wait(1300);
      expect(t.panel.dataset["sheetWait"]).toBeUndefined();
    } finally {
      now.mockRestore();
      t.restore();
    }
  });

  it("the handle or a key during a finger's drag leaves the card under the finger", async () => {
    const t = harness();
    const y = () => t.panel.style.transform;
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 340);
      const held = y();
      expect(held).not.toBe("");
      act(() => t.h.result.current.toggle());
      await wait(60);
      expect(y()).toBe(held);
      t.at("pointerup", 340);
    } finally {
      t.restore();
    }
  });
});

describe("the word card, third look", () => {
  it("up from the peek and back near the start: the card goes back to the peek", async () => {
    const t = harness();
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 380);
      t.at("pointermove", 398);
      t.at("pointerup", 398);
      await wait(500);
      expect(t.h.result.current.size).toBe("peek");
      expect(t.panel.dataset["sheet"]).toBe("peek");
      expect(t.panel.style.transform).toBe("");
    } finally {
      t.restore();
    }
  });

  it("pulled down from the peek, then up past the start: the card follows the finger", () => {
    const t = harness();
    const css = sheetCss(t.panel);
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 450);
      t.at("pointermove", 390);
      // 10 px above its rest at the peek (223 px below its full place), under the finger.
      expect(yOf(t.panel)).toBeCloseTo(213, 0);
      t.at("pointermove", 370);
      expect(yOf(t.panel)).toBeCloseTo(193, 0);
      t.at("pointerup", 370);
    } finally {
      css.mockRestore();
      t.restore();
    }
  });

  it("a measure while the card moves or is full leaves the peek as it was", async () => {
    const boxes = peekBoxes();
    const t = harness();
    try {
      expect(t.panel.style.getPropertyValue("--sheet-peek")).toBe("511px");
      t.at("pointerdown", 400);
      t.at("pointermove", 300);
      resize();
      expect(t.panel.style.getPropertyValue("--sheet-peek")).toBe("511px");
      t.at("pointerup", 300);
      await wait(500);
      expect(t.panel.dataset["sheet"]).toBe("full");
      resize();
      expect(t.panel.style.getPropertyValue("--sheet-peek")).toBe("511px");
    } finally {
      t.restore();
      boxes();
    }
  });

  it("after a full card, the next card opens at the last peek while its word loads", async () => {
    const boxes = peekBoxes();
    const t = harness();
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 300);
      t.at("pointerup", 300);
      await wait(500);
      resize();
      t.h.rerender({ open: false });
      t.panel.querySelector(".k-inspector")!.remove();
      t.panel.style.removeProperty("--sheet-peek");
      t.h.rerender({ open: true });
      expect(t.panel.style.getPropertyValue("--sheet-peek")).toBe("511px");
    } finally {
      t.restore();
      boxes();
    }
  });

  it("a word that changes while the card is full gets its own peek back at the peek", async () => {
    let bottom = 495;
    const boxes = peekBoxes(() => bottom);
    const t = harness();
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 300);
      t.at("pointerup", 300);
      await wait(500);
      // Another word, with a shorter peek, while the card is full.
      bottom = 395;
      resize();
      t.at("pointerdown", 100);
      t.at("pointermove", 300);
      t.at("pointerup", 300);
      await wait(500);
      expect(t.panel.dataset["sheet"]).toBe("peek");
      expect(t.panel.style.getPropertyValue("--sheet-peek")).toBe("411px");
    } finally {
      t.restore();
      boxes();
    }
  });

  // After the tests above measured a peek: each test starts as a new visit.
  it("a visit's first card waits below the screen for its word", () => {
    const t = harness();
    try {
      t.h.rerender({ open: false });
      t.panel.querySelector(".k-inspector")!.remove();
      t.h.rerender({ open: true });
      expect(t.panel.dataset["sheetWait"]).toBe("");
    } finally {
      t.restore();
    }
  });

  it("a second finger during a drag leaves the card to the first", () => {
    const t = harness();
    try {
      t.at("pointerdown", 400);
      t.at("pointermove", 340);
      const held = yOf(t.panel);
      t.at("pointerdown", 200, t.panel, 2);
      t.at("pointermove", 100, t.panel, 2);
      expect(yOf(t.panel)).toBeCloseTo(held, 0);
      t.at("pointermove", 330);
      expect(yOf(t.panel)).toBeCloseTo(held - 10, 0);
      t.at("pointerup", 100, t.panel, 2);
      t.at("pointerup", 330);
    } finally {
      t.restore();
    }
  });
});

describe("the word card, fourth look", () => {
  it("Enter on the handle while the first card waits below the screen: the card shows at full", async () => {
    const t = harness();
    try {
      t.h.rerender({ open: false });
      t.panel.querySelector(".k-inspector")!.remove();
      t.h.rerender({ open: true });
      expect(t.panel.dataset["sheetWait"]).toBe("");
      t.pressGrip("Enter");
      await wait(500);
      expect(t.panel.dataset["sheet"]).toBe("full");
      expect(t.panel.dataset["sheetWait"]).toBeUndefined();
    } finally {
      t.restore();
    }
  });

  it("a drag whose let-go never comes (the pointer lost to another window): hover leaves the card, the keys work", async () => {
    const t = harness();
    try {
      t.at("pointerdown", 400);
      t.at("lostpointercapture", 400);
      // The mouse goes on over the page with no button down.
      t.at("pointermove", 520);
      expect(t.panel.style.getPropertyValue("--sheet-drag")).toBe("");
      expect(t.panel.style.transform).toBe("");
      t.pressGrip("Enter");
      await wait(500);
      expect(t.panel.dataset["sheet"]).toBe("full");
    } finally {
      t.restore();
    }
  });

  it("a drag left when the window loses focus: hover leaves the card, the keys work", async () => {
    const t = harness();
    try {
      t.at("pointerdown", 400);
      act(() => void window.dispatchEvent(new Event("blur")));
      t.at("pointermove", 520);
      expect(t.panel.style.getPropertyValue("--sheet-drag")).toBe("");
      t.pressGrip("Enter");
      await wait(500);
      expect(t.panel.dataset["sheet"]).toBe("full");
    } finally {
      t.restore();
    }
  });

  it("the same pointer down again with no let-go between: the new drag moves the card from where it began", () => {
    const t = harness();
    try {
      t.at("pointerdown", 100);
      t.at("pointerdown", 400);
      t.at("pointermove", 380);
      // 20 px above its rest at the peek (223 px below its full place).
      expect(yOf(t.panel)).toBeCloseTo(203, 0);
      t.at("pointerup", 380);
    } finally {
      t.restore();
    }
  });

  it("another finger down after the first was lost without a word: the new finger moves the card", () => {
    // Pointer capture as a browser keeps it (the test DOM accepts it but holds nothing).
    const holding = new Set<number>();
    const set = vi
      .spyOn(Element.prototype, "setPointerCapture")
      .mockImplementation((id: number) => void holding.add(id));
    const has = vi
      .spyOn(Element.prototype, "hasPointerCapture")
      .mockImplementation((id: number) => holding.has(id));
    const t = harness();
    try {
      t.at("pointerdown", 100);
      // Finger 1 is still held: finger 2 leaves the card to it.
      t.at("pointerdown", 400, t.panel, 2);
      t.at("pointermove", 380, t.panel, 2);
      expect(t.panel.style.transform).toBe("");
      t.at("pointerup", 380, t.panel, 2);
      // Finger 1 is gone with no event: the next finger takes the card.
      holding.clear();
      t.at("pointerdown", 400, t.panel, 3);
      t.at("pointermove", 380, t.panel, 3);
      expect(yOf(t.panel)).toBeCloseTo(203, 0);
      t.at("pointerup", 380, t.panel, 3);
    } finally {
      t.restore();
      set.mockRestore();
      has.mockRestore();
    }
  });

  it("a press and slide on a button in the moving card: the card does not follow, then goes on", async () => {
    const t = harness();
    const button = document.createElement("button");
    t.panel.querySelector(".k-inspector-peek")!.append(button);
    try {
      act(() => t.h.result.current.toggle());
      await wait(60);
      t.at("pointerdown", 400, button);
      const held = yOf(t.panel);
      t.at("pointermove", 440);
      expect(yOf(t.panel)).toBeCloseTo(held, 0);
      t.at("pointerup", 440);
      await wait(500);
      expect(t.panel.dataset["sheet"]).toBe("full");
      expect(t.h.result.current.size).toBe("full");
      expect(t.panel.style.transform).toBe("");
    } finally {
      t.restore();
    }
  });

  it("another word in the open card after the hold: the loading card keeps the last peek", async () => {
    const boxes = peekBoxes();
    const t = harness();
    try {
      expect(t.panel.style.getPropertyValue("--sheet-peek")).toBe("511px");
      await wait(1300);
      // A word in the card is tapped: its peek part goes while the new word loads.
      t.panel.querySelector(".k-inspector-peek")!.remove();
      resize();
      expect(t.panel.style.getPropertyValue("--sheet-peek")).toBe("511px");
    } finally {
      t.restore();
      boxes();
    }
  });
});

describe("the word card, held by the finger", () => {
  it("a mouse drag up on the handle opens the details; its click does not turn the card back", async () => {
    const t = harness();
    const grip = t.panel.querySelector<HTMLElement>(".sheet-grip")!;
    const toggle = vi.fn();
    grip.addEventListener("click", toggle);
    try {
      t.at("pointerdown", 400, grip);
      t.at("pointermove", 360);
      t.at("pointermove", 320);
      t.at("pointerup", 320);
      // The browser sends the drag's click to the handle, which holds the pointer.
      act(() => grip.click());
      await wait(500);
      expect(toggle).not.toHaveBeenCalled();
      expect(t.panel.dataset["sheet"]).toBe("full");
      expect(t.h.result.current.size).toBe("full");
      // A real tap afterwards still toggles.
      t.tapGrip();
      expect(toggle).toHaveBeenCalledTimes(1);
    } finally {
      t.restore();
    }
  });

  it("the part under the finger re-rendered away: the card still follows the finger", () => {
    // Pointer capture as a browser keeps it: on one element, lost when that element leaves.
    const holder = new Map<number, Element>();
    const set = vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(function (
      this: Element,
      id: number,
    ) {
      holder.set(id, this);
    });
    const has = vi.spyOn(Element.prototype, "hasPointerCapture").mockImplementation(function (
      this: Element,
      id: number,
    ) {
      return holder.get(id) === this && this.isConnected;
    });
    const t = harness();
    try {
      const part = t.panel.querySelector(".card-senses")!;
      t.at("pointerdown", 400, part);
      // The word arrives: the part goes, and its hold with it.
      act(() => part.remove());
      if (holder.get(1) === part) {
        holder.delete(1);
        t.at("lostpointercapture", 400);
      }
      t.at("pointermove", 380);
      // 20 px above its rest at the peek (223 px below its full place).
      expect(yOf(t.panel)).toBeCloseTo(203, 0);
      t.at("pointermove", 340);
      expect(yOf(t.panel)).toBeCloseTo(163, 0);
      t.at("pointerup", 340);
    } finally {
      t.restore();
      set.mockRestore();
      has.mockRestore();
    }
  });
});
