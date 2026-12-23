import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";

/** Every number a Count is asked to show, and whether it may roll to it. */
const shown = vi.hoisted(() => [] as { value: number; animated: boolean | undefined }[]);
vi.mock("@app/ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("@app/ui")>();
  return {
    ...ui,
    Count: (props: ComponentProps<typeof ui.Count>) => {
      shown.push({ value: props.value, animated: props.animated });
      return ui.Count(props);
    },
  };
});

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
    const history = createMemoryHistory({ initialEntries: ["/library"] });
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

  it("do not roll to counts the opening refetch brings, and roll to a sync's later", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    // Counts no other screen shows, so every Count asked for them is Progress's Known words.
    let known = 4321;
    let synced = false;
    const services: AppServices = {
      ...base,
      learnerSummary: async () => ({ ...(await base.learnerSummary()), known }),
      autoSync: async (why) => why === "focus" && synced,
    };
    const history = createMemoryHistory({ initialEntries: ["/library"] });
    render(<App services={services} history={history} />);
    await waitFor(() => expect(document.querySelector(".today, .library")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
    // The refetch on opening brings a different count than the one the cache had.
    known = 4322;
    history.push("/progress");
    await screen.findByRole("link", { name: /Known words/ });
    await waitFor(() => expect(shown.some((c) => c.value === 4322)).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(shown.find((c) => c.value === 4322)?.animated).not.toBe(true);
    // A sync while the page is open brings new counts: those roll.
    known = 4323;
    synced = true;
    act(() => {
      dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(shown.some((c) => c.value === 4323)).toBe(true));
    expect(shown.find((c) => c.value === 4323)?.animated).toBe(true);
    vi.restoreAllMocks();
  });
});

describe("Progress charts", () => {
  const open = (over: Partial<AppServices>) => {
    const base = createMockServices({ latencyMs: 0, native: true });
    const services: AppServices = {
      ...base,
      // Enough known words for the line of added cards.
      learnerSummary: async () => ({ ...(await base.learnerSummary()), known: 30 }),
      ...over,
    };
    const history = createMemoryHistory({ initialEntries: ["/progress"] });
    render(<App services={services} history={history} />);
  };
  const day = { pages: 0, exercises: 0, added: 0, reviews: 0 };

  it("each chart is also a table", async () => {
    open({
      activity: async () => [
        ...Array.from({ length: 83 }, (_, i) => ({
          date: new Date(Date.UTC(2026, 8, 23 + i)).toISOString().slice(0, 10),
          ...day,
        })),
        { date: "2026-12-15", ...day, reviews: 1811 },
      ],
      knownOverTime: async () => [
        { date: "2026-12-08", known: 2 },
        { date: "2026-12-15", known: 1204 },
      ],
    });
    const reviews = await screen.findByRole("table", { name: "Reviews per week" });
    expect(reviews.querySelectorAll("tbody tr")).toHaveLength(12);
    expect(reviews.querySelector("tbody tr:last-child td:last-child")).toHaveTextContent("1,811");
    const known = await screen.findByRole("table", {
      name: "Cards added in the last 12 weeks that you know today",
    });
    expect([...known.querySelectorAll("tbody td:last-child")].map((c) => c.textContent)).toEqual([
      "2",
      "1,204",
    ]);
  });
});
