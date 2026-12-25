import { ToastProvider } from "@app/ui";
import { act, render, renderHook, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAutosave } from "./useAutosave.js";

afterEach(() => vi.useRealTimers());

/** A section of Settings: the page around it, with its toasts, stays when it closes. */
function section(save: (n: number) => Promise<void>) {
  function Section({ n }: { n: number | null }) {
    const { status } = useAutosave(n, save);
    return createElement("p", null, `status ${status}`);
  }
  const page = (n: number | null, open = true) =>
    createElement(ToastProvider, null, open ? createElement(Section, { n }) : null);
  const { rerender } = render(page(null));
  return { change: (n: number) => rerender(page(n)), close: () => rerender(page(null, false)) };
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("settings autosave", () => {
  it("saves a moment after the last change, once", async () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { rerender, result } = renderHook(({ d }) => useAutosave(d, save), {
      wrapper: ToastProvider,
      initialProps: { d: null as { fill: boolean } | null },
    });
    rerender({ d: { fill: true } });
    rerender({ d: { fill: false } });
    expect(save).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(save).toHaveBeenCalledExactlyOnceWith({ fill: false });
    expect(result.current.status).toBe("saved");
  });

  it("saves a waiting change at once when the section closes", () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { rerender, unmount } = renderHook(({ d }) => useAutosave(d, save), {
      wrapper: ToastProvider,
      initialProps: { d: null as { fill: boolean } | null },
    });
    rerender({ d: { fill: true } });
    vi.advanceTimersByTime(100);
    unmount();
    expect(save).toHaveBeenCalledExactlyOnceWith({ fill: true });
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledOnce();
  });

  it("saves a waiting change when the app goes to the background; nothing when invalid", () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const { rerender, unmount } = renderHook(({ d, valid }) => useAutosave(d, save, { valid }), {
      wrapper: ToastProvider,
      initialProps: { d: { n: 1 } as { n: number } | null, valid: true },
    });
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    hidden.mockRestore();
    expect(save).toHaveBeenCalledExactlyOnceWith({ n: 1 });
    rerender({ d: { n: 2 }, valid: false });
    unmount();
    expect(save).toHaveBeenCalledOnce();
  });

  it("says so when the save of a section that closed fails", async () => {
    vi.useFakeTimers();
    const { change, close } = section(() => Promise.reject(new Error("The disk is full.")));
    change(1);
    await wait(100);
    close();
    await wait(0);
    expect(screen.getAllByText("Not saved: The disk is full.")).toHaveLength(1);
  });

  it("says so when the section closes while the save that fails is on its way", async () => {
    vi.useFakeTimers();
    let fail: (e: Error) => void = () => {};
    const { change, close } = section(() => new Promise((_, no) => (fail = no)));
    change(1);
    await wait(600);
    close();
    fail(new Error("The disk is full."));
    await wait(0);
    expect(screen.getAllByText("Not saved: The disk is full.")).toHaveLength(1);
  });

  it("a save that fails in the background shows in the section, without a toast", async () => {
    vi.useFakeTimers();
    const { change } = section(() => Promise.reject(new Error("The disk is full.")));
    change(1);
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    hidden.mockRestore();
    await wait(0);
    expect(screen.getByText("status error")).toBeInTheDocument();
    expect(screen.queryByText(/^Not saved/)).toBeNull();
  });
});
