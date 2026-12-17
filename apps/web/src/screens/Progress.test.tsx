import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";

describe("Progress numbers", () => {
  it("do not roll when the page opens and its counts refetch", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    let hold: Promise<void> | null = null;
    let release = () => {};
    const services: AppServices = {
      ...base,
      learnerSummary: async () => {
        if (hold) await hold;
        return base.learnerSummary();
      },
    };
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={services} history={history} />);
    // Another screen has the learner's counts; by the time Progress opens they are stale.
    await waitFor(() => expect(document.querySelector(".today, .library")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 120_000);
    hold = new Promise((done) => (release = done));
    history.push("/progress");
    const known = await screen.findByRole("link", { name: /Known words/ });
    const count = () => known.querySelector(".k-count");
    await waitFor(() => expect(count()).not.toBeNull());
    expect(count()).toHaveAttribute("data-motion", "off");
    hold = null;
    release();
    await waitFor(() => expect(count()).toHaveAttribute("data-motion", "on"));
    vi.restoreAllMocks();
  });
});
