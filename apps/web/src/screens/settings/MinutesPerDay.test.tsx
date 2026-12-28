import { defaultProfile, type StopLevel } from "@app/core";
import { ToastProvider } from "@app/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { carryOver050 } from "../../services/carryOver.js";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { firstLevelOf } from "../../services/startStop.js";
import type { AppServices, Settings } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { MinutesPerDay, MinutesSlider } from "./MinutesPerDay.js";

type Row = Partial<Settings> & {
  level?: StopLevel;
  /** The level where the learner began. */
  began?: StopLevel;
  /** The goals of `level` are done. */
  reached?: boolean;
  mode?: "native" | "connected";
  saveSettings?: (patch: Partial<Settings>) => Promise<void>;
};

/** The row over fake services that keep what is saved. */
function row({
  level = "A2",
  began = level,
  reached = false,
  mode = "native",
  saveSettings,
  ...stored
}: Row = {}) {
  const base = createMockServices({ latencyMs: 0 });
  let settings = stored;
  const save = saveSettings ?? (async () => {});
  const profile = vi.fn(async () => ({
    ...defaultProfile("nl", [], mode),
    starterFrom: firstLevelOf(began),
  }));
  const services: AppServices = {
    ...base,
    languageProfile: profile,
    // The learner is at `level` on the route, which a test may set apart from where they began.
    route: async () => {
      const view = await base.route();
      const stops = view.state.stops.map((s) => ({
        ...s,
        reachedAt: s.stop === level && reached ? 1 : null,
      }));
      return { ...view, state: { ...view.state, place: level, stops } };
    },
    getSettings: async () => ({ ...(await base.getSettings()), ...settings }),
    saveSettings: async (patch) => {
      await save(patch);
      settings = { ...settings, ...patch };
    },
  };
  const qc = new QueryClient();
  const dropped = vi.spyOn(qc, "invalidateQueries");
  const view = render(
    <QueryClientProvider client={qc}>
      <ServicesProvider services={services}>
        <ToastProvider>
          <MinutesPerDay />
        </ToastProvider>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return { ...view, profile, dropped };
}

const slider = () => screen.findByRole("slider", { name: "Minutes a day, at most" });
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** jsdom moves no range input by its arrow keys, so a step is the change a browser makes. */
const stepUp = (s: HTMLElement, times = 1) => {
  for (let i = 0; i < times; i++)
    fireEvent.change(s, { target: { value: String(Number((s as HTMLInputElement).value) + 1) } });
};

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Minutes a day, at most", () => {
  it("the row says the minutes and what they mean", async () => {
    row({ minutesPerDay: 20, level: "A2" });
    const s = await slider();
    expect(s).toHaveAttribute("aria-valuetext", "20 minutes");
    expect(screen.getByText("20 minutes")).toBeVisible();
    const line = screen.getByText(/you reach the A2 goals in about 11 to 23 months/);
    expect(line).toBeVisible();
    expect(line).toHaveAttribute("aria-live", "polite");
  });

  it("names the goals from where the learner is now, not from where they began", async () => {
    row({ minutesPerDay: 20, began: "A1", level: "A2" });
    await slider();
    expect(screen.getByText(/you reach the A2 goals in about 11 to 23 months/)).toBeVisible();
    expect(screen.queryByText(/the A1 goals/)).toBeNull();
  });

  it("names the next goals once those of the learner's stop are done", async () => {
    row({ minutesPerDay: 20, level: "A1", reached: true });
    await slider();
    expect(screen.getByText(/you reach the A2 goals in about 11 to 23 months/)).toBeVisible();
    expect(screen.queryByText(/the A1 goals/)).toBeNull();
  });

  it("the value and the line follow the slider at once", async () => {
    row({ minutesPerDay: 20 });
    stepUp(await slider());
    expect(screen.getByText("30 minutes")).toBeVisible();
    expect(screen.getByText(/you reach the A2 goals in about 7 to 15 months/)).toBeVisible();
  });

  it("keeps the room of the longest line, which a screen reader does not hear", async () => {
    row({ minutesPerDay: 10 });
    await slider();
    const rooms = [...document.querySelectorAll("[data-room]")];
    expect(rooms).toHaveLength(6);
    for (const r of rooms) {
      expect(r).toHaveAttribute("aria-hidden", "true");
      expect(r.textContent).toBe("");
    }
    expect(rooms[3]!.getAttribute("data-room")).toContain("11 to 23 months");
  });

  it("three quick steps save once, and not the old new words a day", async () => {
    const save = vi.fn(async () => {});
    const { dropped } = row({ minutesPerDay: 10, saveSettings: save });
    stepUp(await slider(), 3);
    expect(save).not.toHaveBeenCalled();
    await advance(600);
    expect(save.mock.calls).toEqual([[{ minutesPerDay: 30 }]]);
    await waitFor(() =>
      expect(dropped.mock.calls.map((c) => c[0]?.queryKey)).toEqual([
        ["settings"],
        ["today"],
        ["review"],
      ]),
    );
    expect(await slider()).toHaveAttribute("aria-valuetext", "30 minutes");
  });

  it("leaving at once still saves", async () => {
    const save = vi.fn(async () => {});
    const { unmount } = row({ minutesPerDay: 10, saveSettings: save });
    stepUp(await slider());
    unmount();
    expect(save).toHaveBeenCalledWith({ minutesPerDay: 15 });
  });

  it("says when it could not save, and keeps the choice", async () => {
    row({
      minutesPerDay: 10,
      saveSettings: async () => {
        throw new Error("The disk is full.");
      },
    });
    stepUp(await slider());
    await advance(600);
    expect(await screen.findByText(/^Not saved:/)).toBeVisible();
    expect(await slider()).toHaveAttribute("aria-valuetext", "15 minutes");
  });

  it("what came over from new words a day stands on the slider", async () => {
    row(await carriedOver({ newWordsPerDay: 10 }));
    expect(await slider()).toHaveAttribute("aria-valuetext", "20 minutes");
  });

  it("no row with words in Anki, and one without any deck", async () => {
    const { profile } = row({ mode: "connected" });
    await waitFor(() => expect(profile).toHaveBeenCalled());
    await advance(50);
    expect(screen.queryByRole("slider")).toBeNull();
    cleanup();
    row();
    expect(await slider()).toBeVisible();
  });
});

describe("the slider with its sentence, without saving", () => {
  it("shows the value it is given and tells the caller each step", () => {
    const onChange = vi.fn();
    render(<MinutesSlider value={20} start="A2" label="Minutes a day" onChange={onChange} />);
    const s = screen.getByRole("slider", { name: "Minutes a day" });
    expect(s).toHaveAttribute("aria-valuetext", "20 minutes");
    expect(screen.getByText(/you reach the A2 goals in about 11 to 23 months/)).toBeVisible();
    stepUp(s);
    expect(onChange).toHaveBeenCalledWith(30);
  });
});

/** What is stored after the carry-over from 0.4.x ran over these settings. */
async function carriedOver(stored: Partial<Settings>): Promise<Partial<Settings>> {
  let after = stored;
  const kept = new Map<string, string>();
  await carryOver050({
    stored: async () => after,
    inTurn: (work) => work(),
    save: async (patch) => void (after = { ...after, ...patch }),
    storage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    } as Storage,
    synced: async () => {},
  });
  return after;
}

describe("Settings → Cards and new words", { timeout: 20_000 }, () => {
  it("the section has the name that the line on Today says", async () => {
    render(
      <App
        services={createMockServices({ latencyMs: 0, native: true })}
        history={createMemoryHistory({ initialEntries: ["/settings?section=words"] })}
      />,
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Cards and new words" }),
    ).toBeVisible();
    expect(await screen.findByRole("slider", { name: "Minutes a day, at most" })).toBeVisible();
    expect(screen.queryByText("New words a day")).toBeNull();
  });

  it("on a phone the list says under the name that the minutes are there", async () => {
    layout("phone");
    render(
      <App
        services={createMockServices({ latencyMs: 0, native: true })}
        history={createMemoryHistory({ initialEntries: ["/settings"] })}
      />,
    );
    expect(await screen.findByText("Your cards, the minutes a day, and deck files.")).toBeVisible();
  });
});
