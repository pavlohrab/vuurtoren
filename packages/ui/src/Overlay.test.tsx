/**
 * AnchoredPopover: when its anchor goes away, the popover closes where it was. It keeps its last
 * place while the close animation runs, never the window's top-left corner.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AnchoredPopover } from "./Overlay.js";

const AT = new DOMRect(300, 400, 40, 20);

/** The wrapper Radix places the popover with. */
const wrapper = () => document.querySelector<HTMLElement>("[data-radix-popper-content-wrapper]")!;

let style: typeof window.getComputedStyle;
beforeEach(() => {
  // A close animation, as in the app: Radix keeps the closing popover until it ends.
  style = window.getComputedStyle;
  window.getComputedStyle = ((el: Element, p?: string | null) => {
    const s = style(el, p);
    if (!(el instanceof HTMLElement) || !el.classList.contains("k-popover")) return s;
    return new Proxy(s, {
      get: (t, k) => {
        if (k === "animationName")
          return el.getAttribute("data-state") === "closed" ? "k-fade-out" : "k-fade-in";
        const v = Reflect.get(t, k) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    });
  }) as typeof window.getComputedStyle;
});
afterEach(() => {
  window.getComputedStyle = style;
});

describe("AnchoredPopover", () => {
  for (const kind of ["element", "measure"] as const) {
    it(`a closing popover keeps its last place (${kind} anchor)`, async () => {
      // As the app's bars do: once closed, the anchor and the measure say nothing (an empty box).
      let shown = true;
      const box = () => (shown ? AT : new DOMRect());
      const anchor = document.createElement("span");
      document.body.append(anchor);
      anchor.getBoundingClientRect = box;
      const props = kind === "measure" ? { measure: box } : {};
      const view = (a: HTMLElement | null) => (
        <AnchoredPopover anchor={a} onClose={() => {}} label="Bar" side="top" {...props}>
          <button type="button">In the bar</button>
        </AnchoredPopover>
      );
      const { rerender } = render(view(anchor));
      await screen.findByRole("dialog", { name: "Bar" });
      await waitFor(() => expect(wrapper().style.transform).toMatch(/translate\(3\d\dpx/));
      const open = wrapper().style.transform;
      shown = false;
      rerender(view(null));
      // Placed again on its way out (as a resize, a scroll or a frame does): still where it was.
      await act(async () => {
        window.dispatchEvent(new Event("resize"));
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(document.querySelector(".k-popover")?.getAttribute("data-state")).toBe("closed");
      expect(wrapper().style.transform).toBe(open);
      anchor.remove();
    });
  }
});

describe("AnchoredPopover, closing", () => {
  it("keeps what it showed while it closes, so it does not change size on its way out", async () => {
    const anchor = document.createElement("span");
    document.body.append(anchor);
    anchor.getBoundingClientRect = () => AT;
    const view = (a: HTMLElement | null, pane: boolean) => (
      <AnchoredPopover anchor={a} onClose={() => {}} label="Bar" side="top">
        <button type="button">In the bar</button>
        {pane ? <p>The pane</p> : null}
      </AnchoredPopover>
    );
    const { rerender } = render(view(anchor, true));
    await screen.findByText("The pane");
    // The app closes the bar and its pane in one go.
    rerender(view(null, false));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(document.querySelector(".k-popover")?.getAttribute("data-state")).toBe("closed");
    expect(screen.getByText("The pane")).toBeInTheDocument();
    anchor.remove();
  });
});

describe("AnchoredPopover, open", () => {
  for (const kind of ["element", "measure"] as const) {
    it(`follows its anchor to a new place while open (${kind} anchor)`, async () => {
      const there = new DOMRect(600, 150, 40, 20);
      const a = document.createElement("span");
      const b = document.createElement("span");
      document.body.append(a, b);
      a.getBoundingClientRect = () => AT;
      b.getBoundingClientRect = () => there;
      const view = (el: HTMLElement) => (
        <AnchoredPopover
          anchor={el}
          onClose={() => {}}
          label="Bar"
          side="top"
          {...(kind === "measure" ? { measure: () => el.getBoundingClientRect() } : {})}
        >
          <button type="button">In the bar</button>
        </AnchoredPopover>
      );
      const { rerender } = render(view(a));
      await screen.findByRole("dialog", { name: "Bar" });
      await waitFor(() => expect(wrapper().style.transform).toMatch(/translate\(3\d\dpx/));
      // A new selection: the same popover, a new anchor.
      rerender(view(b));
      await waitFor(() => expect(wrapper().style.transform).toMatch(/translate\(6\d\dpx/));
      a.remove();
      b.remove();
    });
  }
});

it("follows a measure that changes while open, with the same anchor (a longer selection)", async () => {
  const a = document.createElement("span");
  document.body.append(a);
  a.getBoundingClientRect = () => AT;
  let box = AT;
  const view = (n: number) => (
    <AnchoredPopover anchor={a} onClose={() => {}} label="Bar" side="top" measure={() => box}>
      <button type="button">In the bar {n}</button>
    </AnchoredPopover>
  );
  const { rerender } = render(view(1));
  await screen.findByRole("dialog", { name: "Bar" });
  await waitFor(() => expect(wrapper().style.transform).toMatch(/translate\(3\d\dpx/));
  box = new DOMRect(600, 150, 40, 20);
  rerender(view(2));
  await waitFor(() => expect(wrapper().style.transform).toMatch(/translate\(6\d\dpx/));
  a.remove();
});
