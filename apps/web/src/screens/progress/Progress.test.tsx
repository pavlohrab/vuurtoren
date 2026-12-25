import { NONE_KEY } from "../today/useHadNoList.js";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";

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

const open = (over: Partial<AppServices> = {}, more = {}, address = "/progress") => {
  const services = { ...createMockServices({ latencyMs: 0, native: true }), ...over, ...more };
  const history = createMemoryHistory({ initialEntries: [address] });
  render(<App services={services} history={history} />);
  return { services, history };
};
const never = () => new Promise<never>(() => {});
const demo = (options: Parameters<typeof createMockServices>[0] = {}) =>
  createMockServices({ latencyMs: 0, native: true, demoLibrary: true, ...options });
const page = () => document.querySelector<HTMLElement>(".progress")!;
const titles = (level = 2) =>
  within(page())
    .queryAllByRole("heading", { level })
    .map((h) => h.textContent);
const ADDED = "Cards added in the last 12 weeks that you know today";

describe("Progress", () => {
  it("holds boxes for its parts while they load", async () => {
    open({ learnerSummary: never, activity: never, activityWeeks: never, route: never });
    await waitFor(() =>
      expect(document.querySelectorAll(".progress .k-skeleton").length).toBeGreaterThan(1),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("the order of the sections, with the demo's numbers", async () => {
    open(demo());
    await waitFor(() =>
      expect(titles()).toEqual([
        "On your way to A2",
        "Words",
        "Days in a row",
        "Each week",
        "Grammar at A2",
        "Reading",
      ]),
    );
    expect(screen.getByRole("heading", { level: 1, name: "Progress" })).toBeVisible();
    await screen.findByRole("heading", { level: 3, name: ADDED });
    await waitFor(() => expect(within(page()).getByText("Mastered 9")).toBeVisible());
    expect(within(page()).getByText("In progress 6")).toBeVisible();
    expect(within(page()).getByText("Not practiced yet 2")).toBeVisible();
    expect(within(page()).getByText("Finished")).toBeVisible();
    expect(within(page()).getByText(/minutes? left$/)).toBeVisible();
  });

  it("the first day: charts, today in the calendar, no postcard and no shelf", async () => {
    open(demo({ day: "first" }));
    await waitFor(() =>
      expect(within(page()).getAllByText("Your first week shows here as you study.")).toHaveLength(
        2,
      ),
    );
    await screen.findByRole("heading", { level: 2, name: "Grammar at A1" });
    expect(titles(3)).toEqual([ADDED, "Reviews per week", "Practice per week", "Reading per week"]);
    expect(page().querySelectorAll("li[data-today]")).toHaveLength(1);
    expect(titles()).not.toContain("Reading");
    expect(screen.queryByRole("button", { name: "Last week's postcard" })).toBeNull();
  });

  it("known words with no recent activity are not a first day", async () => {
    const services = demo();
    const empty = (await services.activityWeeks()).map((w) => ({
      ...w,
      reviews: 0,
      exercises: 0,
      pages: 0,
    }));
    open(services, { activityWeeks: async () => empty });
    await screen.findByText("No reviews yet");
    expect(screen.queryByText("Your first week shows here as you study.")).toBeNull();
  });

  it("draws no week before it is known whether this is the first day", async () => {
    const services = demo();
    const weeks = vi.fn(() => services.activityWeeks());
    open(services, { activityWeeks: weeks, learnerSummary: never });
    await screen.findByRole("heading", { level: 3, name: "Reading per week" });
    await waitFor(() => expect(weeks).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("table", { name: "Reading per week" })).toBeNull();
  });

  it("with words in Anki: no Words, no added cards, no Reviews per week", async () => {
    const skills = vi.fn(never);
    open(demo({ native: false }), { addedOverTime: skills });
    await screen.findByRole("heading", { level: 3, name: "Practice per week" });
    expect(titles()).not.toContain("Words");
    expect(titles(3)).toEqual(["Practice per week", "Reading per week"]);
    expect(skills).not.toHaveBeenCalled();
  });

  it("one failed section leaves the page, and nothing is asked without end", async () => {
    const no = () => Promise.reject(new Error("no log"));
    const services = demo();
    const weeks = vi.fn(no);
    const added = vi.fn(no);
    const skills = vi.fn(no);
    open({ ...services, activityWeeks: weeks, addedOverTime: added, wordSkills: skills });
    await screen.findByText("Your reviews could not be loaded.");
    await screen.findByText("The history could not be loaded.");
    await screen.findByText("Your word counts could not be loaded.");
    await screen.findByRole("heading", { level: 2, name: "Grammar at A2" });
    expect(titles()).toContain("Days in a row");
    await new Promise((r) => setTimeout(r, 300));
    for (const f of [weeks, added, skills]) expect(f.mock.calls.length).toBeLessThan(3);
    const before = weeks.mock.calls.length;
    const notice = screen.getByText("Your reviews could not be loaded.").closest(".wchart")!;
    await userEvent
      .setup()
      .click(within(notice as HTMLElement).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(weeks.mock.calls.length).toBeGreaterThan(before));
  });

  it("back leads to Today, and none on a computer", async () => {
    layout("phone");
    open(demo());
    await screen.findByRole("heading", { level: 1, name: "Progress" });
    expect(within(page()).getByRole("link", { name: "Today" })).toHaveAttribute("href", "/");
  });

  it("has no back on a computer", async () => {
    layout("computer");
    open(demo());
    await screen.findByRole("heading", { level: 1, name: "Progress" });
    expect(within(page()).queryByRole("link", { name: "Today" })).toBeNull();
  });

  it("from=practice in an old address opens the page", async () => {
    layout("phone");
    open(demo(), {}, "/progress?from=practice");
    await screen.findByRole("heading", { level: 2, name: "Words" });
    expect(within(page()).getByRole("link", { name: "Today" })).toHaveAttribute("href", "/");
  });

  it("the counts do not roll as the page opens, and roll to a sync's later", async () => {
    const services = demo();
    // A count no other part shows, so every Count asked for it is the Words section's.
    let understand = 4321;
    let synced = false;
    open({
      ...services,
      wordSkills: async () => ({ ...(await services.wordSkills())!, understand }),
      autoSync: async (why) => why === "focus" && synced,
    });
    await waitFor(() => expect(shown.some((c) => c.value === 4321)).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(shown.find((c) => c.value === 4321)?.animated).not.toBe(true);
    understand = 4322;
    synced = true;
    act(() => {
      dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(shown.some((c) => c.value === 4322)).toBe(true));
    expect(shown.find((c) => c.value === 4322)?.animated).toBe(true);
  });

  it("with Movement off no count rolls, also not to a sync's", async () => {
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: false }));
    const services = demo();
    let understand = 4321;
    let synced = false;
    shown.length = 0;
    open({
      ...services,
      wordSkills: async () => ({ ...(await services.wordSkills())!, understand }),
      autoSync: async (why) => why === "focus" && synced,
    });
    await waitFor(() => expect(shown.some((c) => c.value === 4321)).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    understand = 4322;
    synced = true;
    act(() => {
      dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(shown.some((c) => c.value === 4322)).toBe(true));
    localStorage.removeItem("vuurtoren.practice.feel");
    expect(shown.filter((c) => c.animated)).toEqual([]);
  });

  it("a learner summary that can't be read says so where the added cards stand", async () => {
    let fail = true;
    const services = demo();
    const read = vi.fn(async () => {
      if (fail) throw new Error("no");
      return services.learnerSummary();
    });
    open(services, { learnerSummary: read });
    const said = await screen.findByText("The history could not be loaded.");
    const notice = said.closest<HTMLElement>(".wchart")!;
    expect(within(notice).getByRole("heading", { level: 3, name: ADDED })).toBeVisible();
    fail = false;
    await userEvent.setup().click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("The history could not be loaded.")).toBeNull());
    expect(await screen.findByRole("table", { name: ADDED })).toBeInTheDocument();
  });

  it("keeps the room of Words and the added cards while the mode is read", async () => {
    const added = vi.fn(never);
    open(demo(), { reviewOverview: never, addedOverTime: added });
    await screen.findByRole("heading", { level: 3, name: "Reading per week" });
    expect(document.querySelector(".progress-room")).not.toBeNull();
    // Nothing is drawn in it: with words in Anki neither section comes.
    expect(titles()).not.toContain("Words");
    expect(added).not.toHaveBeenCalled();
  });

  it("keeps no room for them when the last visit found the words in Anki", async () => {
    localStorage.setItem(NONE_KEY, "1");
    open(demo(), { reviewOverview: never });
    await screen.findByRole("heading", { level: 3, name: "Reading per week" });
    expect(titles()).not.toContain("Words");
    expect(document.querySelector(".progress-room")).toBeNull();
    localStorage.removeItem(NONE_KEY);
  });
});
