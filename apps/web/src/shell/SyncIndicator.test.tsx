import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@app/ui";
import { noteSync } from "../services/syncSeen.js";
import { SyncIndicator } from "./SyncIndicator.js";

afterEach(() => vi.useRealTimers());

const MIN = 60_000;

describe("when it last synced", () => {
  it.each([
    [0, "Synced just now"],
    [1, "Synced 1 minute ago"],
    [2, "Synced 2 minutes ago"],
    [60, "Synced 1 hour ago"],
    [150, "Synced 2 hours ago"],
    [24 * 60, "Synced 1 day ago"],
    [50 * 60, "Synced 2 days ago"],
  ])("after %i minutes: %s", (minutes, text) => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 12) });
    noteSync(0);
    act(() => void vi.advanceTimersByTime(minutes * MIN));
    render(<SyncIndicator />, { wrapper: ToastProvider });
    expect(screen.getByRole("status", { name: text })).toBeInTheDocument();
  });

  it("has a sign for the narrow sidebar", () => {
    noteSync(0);
    render(<SyncIndicator />);
    expect(screen.getByRole("status").querySelector("svg")).not.toBeNull();
  });
});
