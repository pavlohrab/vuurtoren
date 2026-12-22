/**
 * AnchoredPopover: when its anchor goes away, the popover closes where it was. It keeps its last
 * place while the close animation runs, never the window's top-left corner.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AnchoredPopover, Dialog, Popover } from "./Overlay.js";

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

describe("the focus when a Dialog closes", () => {
  // No close animation here: what closes is gone at once.
  beforeEach(() => {
    window.getComputedStyle = style;
  });
  /** A list of texts; `Delete` asks first, and the row goes with its button. */
  function Texts({ menu = false, field = false }: { menu?: boolean; field?: boolean }) {
    const [rows, setRows] = useState(["Het weer", "De buren"]);
    const [asked, setAsked] = useState<string | null>(null);
    const [shown, setShown] = useState<string | null>(null);
    const ask = (r: string, label: ReactNode) => (
      <button
        type="button"
        onClick={() => {
          setShown(null);
          setAsked(r);
        }}
      >
        {label}
      </button>
    );
    return (
      <main>
        <input aria-label="Search" />
        <button type="button">Add text</button>
        <ul>
          {rows.map((r) => (
            <li key={r}>
              {menu ? (
                <Popover
                  open={shown === r}
                  onOpenChange={(o) => setShown(o ? r : null)}
                  label={`Menu of ${r}`}
                  trigger={<button type="button">More for {r}</button>}
                >
                  {ask(r, "Delete…")}
                </Popover>
              ) : (
                ask(r, `Delete ${r}`)
              )}
            </li>
          ))}
        </ul>
        <Dialog title="Delete this text" open={asked !== null} onOpenChange={() => setAsked(null)}>
          {field ? <input aria-label="Name" autoFocus /> : null}
          <button type="button" onClick={() => setAsked(null)}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setRows((all) => all.filter((r) => r !== asked));
              setAsked(null);
            }}
          >
            Delete
          </button>
        </Dialog>
      </main>
    );
  }
  const button = (name: string) => screen.getByRole("button", { name });
  const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  it.each([false, true])(
    "goes back to the button that opened it (a field in the dialog takes it first: %s)",
    async (field) => {
      const user = userEvent.setup();
      render(<Texts field={field} />);
      await user.click(button("Delete De buren"));
      expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
      await user.keyboard("{Escape}");
      await closed();
      await waitFor(() => expect(button("Delete De buren")).toHaveFocus());
    },
  );
  it("goes back too when the screen takes the whole dialog off the page", async () => {
    function Course() {
      const [adding, setAdding] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setAdding(true)}>
            Add words
          </button>
          {adding ? <Dialog title="Add the course's words" open onOpenChange={setAdding} /> : null}
        </>
      );
    }
    const user = userEvent.setup();
    render(<Course />);
    await user.click(button("Add words"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button("Add words")).toHaveFocus());
  });
  it("goes back to the menu's button when a menu item opened it", async () => {
    const user = userEvent.setup();
    render(<Texts menu />);
    await user.click(button("More for De buren"));
    await user.click(button("Delete…"));
    await user.click(button("Cancel"));
    await closed();
    await waitFor(() => expect(button("More for De buren")).toHaveFocus());
  });
  it("goes to what is left nearest when its button went with the row", async () => {
    const user = userEvent.setup();
    render(<Texts />);
    await user.click(button("Delete De buren"));
    await user.click(button("Delete"));
    await closed();
    await waitFor(() => expect(button("Delete Het weer")).toHaveFocus());
  });
  it("goes to a button of the page, not to a text field, when the whole list is gone", async () => {
    const user = userEvent.setup();
    render(<Texts />);
    for (const r of ["Het weer", "De buren"]) {
      await user.click(button(`Delete ${r}`));
      await user.click(button("Delete"));
      await closed();
    }
    await waitFor(() => expect(button("Add text")).toHaveFocus());
  });
  it("stays where the screen or the learner put it", async () => {
    function Next() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <h1 tabIndex={-1}>Lesson 2</h1>
          <Dialog title="Go on?" open={open} onOpenChange={setOpen}>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setTimeout(() => document.querySelector("h1")!.focus());
              }}
            >
              Yes
            </button>
          </Dialog>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Next />);
    await user.click(button("Open"));
    await user.click(button("Yes"));
    await closed();
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.getByRole("heading")).toHaveFocus();
  });
  it("nothing had the focus: nothing gets it", async () => {
    const user = userEvent.setup();
    const dialog = (open: boolean) => (
      <main>
        <button type="button">Add text</button>
        <Dialog title="A phone wants to connect" open={open} onOpenChange={() => {}} />
      </main>
    );
    const { rerender } = render(dialog(true));
    await user.tab();
    rerender(dialog(false));
    await closed();
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(document.body).toHaveFocus();
  });
});
