import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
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
