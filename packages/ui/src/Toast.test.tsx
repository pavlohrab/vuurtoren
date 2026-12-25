import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "./Toast.js";

function Push({ title }: { title: string }) {
  const toast = useToast();
  return <button onClick={() => toast(title)}>push</button>;
}

describe("toasts", () => {
  it("a closed toast stays until its exit animation ends, then leaves", async () => {
    render(
      <ToastProvider>
        <Push title="Saved" />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "push" }));
    const toast = screen.getByText("Saved").closest(".k-toast")!;
    act(() => {
      toast.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(toast).toHaveAttribute("data-state", "closed");
    expect(toast).toBeInTheDocument();
    fireEvent.animationEnd(toast);
    await waitFor(() => expect(screen.queryByText("Saved")).toBeNull());
  });
  it("a toast can be taken back by whoever showed it", async () => {
    let takeBack = () => {};
    function Show() {
      const toast = useToast();
      return <button onClick={() => (takeBack = toast("Removed"))}>show</button>;
    }
    render(
      <ToastProvider>
        <Show />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "show" }));
    const toast = screen.getByText("Removed").closest(".k-toast")!;
    act(() => takeBack());
    expect(toast).toHaveAttribute("data-state", "closed");
    fireEvent.animationEnd(toast);
    await waitFor(() => expect(screen.queryByText("Removed")).toBeNull());
  });
  it("leaves no timer behind when the page goes while a closed toast waits to leave", () => {
    // A timer that outlives the page fires after a test's DOM is gone ("window is not defined").
    vi.useFakeTimers();
    try {
      const view = render(
        <ToastProvider>
          <Push title="Saved" />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "push" }));
      const toast = screen.getByText("Saved").closest(".k-toast")!;
      act(() => {
        toast.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(toast).toHaveAttribute("data-state", "closed");
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("toasts are marked to keep their fade under reduced motion, and carry their id", async () => {
    render(
      <ToastProvider>
        <Push title="Saved" />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "push" }));
    const toast = screen.getByText("Saved").closest(".k-toast");
    expect(toast).toHaveAttribute("data-rm-fade");
    expect(toast).toHaveAttribute("data-toast-id");
  });
});

describe("how long a toast stays", () => {
  afterEach(() => vi.useRealTimers());
  function Long({ title, description }: { title: string; description: string }) {
    const toast = useToast();
    return <button onClick={() => toast(title, description)}>push</button>;
  }
  /** Whether the toast is still up. Closed long enough, it has left the page. */
  const upAfter = (ms: number, description: string) => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Long title="Imported" description={description} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "push" }));
    const toast = screen.getByText("Imported").closest(".k-toast")!;
    act(() => {
      vi.advanceTimersByTime(ms);
    });
    return toast.isConnected && toast.getAttribute("data-state") === "open";
  };
  it("a short one closes after 4 seconds", () => {
    expect(upAfter(4100, "3 cards.")).toBe(false);
  });
  it("a long one is still there after 4 seconds", () => {
    expect(upAfter(6900, "a".repeat(93))).toBe(true);
  });
  it("a long one closes after 7 seconds", () => {
    expect(upAfter(7100, "a".repeat(93))).toBe(false);
  });
});

describe("toast stack moves (FLIP)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });
  /**
   * The stack as a bottom-anchored list: each toast is 40px high with 10px between, so a new
   * one lifts the others by 50px. Every WAAPI move is recorded.
   */
  function stage() {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const all = [...document.querySelectorAll(".k-toast[data-toast-id]")];
      const i = all.indexOf(this);
      return new DOMRect(0, i < 0 ? 0 : 400 - (all.length - i) * 50, 300, 40);
    });
    const moves: { el: Element; cancel: ReturnType<typeof vi.fn> }[] = [];
    Object.assign(HTMLElement.prototype, {
      animate(this: Element) {
        const move = { el: this, cancel: vi.fn() };
        moves.push(move);
        return move;
      },
    });
    return moves;
  }
  function Page() {
    const toast = useToast();
    return <button onClick={() => toast("Saved")}>push</button>;
  }
  async function twoToasts() {
    const moves = stage();
    const view = render(
      <ToastProvider>
        <Page />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "push" }));
    expect(moves).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "push" }));
    // The second toast lifts the first.
    expect(moves).toHaveLength(1);
    return { moves, view };
  }
  it("a render that changes no toast leaves a running move alone", async () => {
    const { moves, view } = await twoToasts();
    view.rerender(
      <ToastProvider>
        <Page />
        <p>more</p>
      </ToastProvider>,
    );
    expect(moves[0]!.cancel).not.toHaveBeenCalled();
    expect(moves).toHaveLength(1);
  });
  it("a toast whose box stays put keeps its move when another changes", async () => {
    const { moves } = await twoToasts();
    const second = screen.getAllByText("Saved")[1]!.closest(".k-toast")!;
    act(() => {
      second.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    // Closing, the second toast is still in the page: the first has not moved.
    expect(second).toHaveAttribute("data-state", "closed");
    expect(moves[0]!.cancel).not.toHaveBeenCalled();
    expect(moves).toHaveLength(1);
  });
});

describe("a toast that just came", () => {
  // Radix lets presses through to its list one step after the toast is drawn.
  it("takes a press on its button from the first moment", async () => {
    let push: ReturnType<typeof useToast>;
    const Page = () => {
      push = useToast();
      return null;
    };
    render(
      <ToastProvider>
        <Page />
      </ToastProvider>,
    );
    const seen: string[] = [];
    const watch = new MutationObserver(() => {
      const button = document.querySelector(".k-toast-action");
      if (button) seen.push(getComputedStyle(button).pointerEvents);
    });
    watch.observe(document.body, { subtree: true, childList: true });
    // As in the page, where nothing waits for React's effects.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
    const was = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      push!("Marked as known", undefined, { label: "Undo", onAct: () => {} });
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = was;
      watch.disconnect();
    }
    expect(seen[0]).not.toBe("none");
  });
});
