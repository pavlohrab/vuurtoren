// @vitest-environment jsdom
/** Your route on a computer: the stops at the left, one open at a time, and the map at the right. */
import { STOPS, type StopStatus } from "@app/core";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteView } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { demo, renderApp } from "../today/testKit.js";

beforeEach(() => layout("computer"));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const NOV = new Date(new Date().getFullYear(), 10, 2, 19).getTime();

type Change = {
  place?: (typeof STOPS)[number];
  status?: StopStatus[];
  reachedAt?: (number | null)[];
  words?: null;
  times?: RouteView["times"];
  listUsedUp?: boolean;
};

async function view(c: Change = {}): Promise<RouteView> {
  const v = await demo({ day: "normal" }).route();
  const place = c.place ?? v.state.place;
  const stops = v.state.stops.map((s, i) => ({
    ...s,
    goals: { ...s.goals, ...(c.words === null ? { words: null } : {}) },
    status: c.status?.[i] ?? s.status,
    reachedAt: c.reachedAt ? (c.reachedAt[i] ?? null) : s.reachedAt,
  }));
  return {
    ...v,
    state: { ...v.state, place, stops },
    current: stops[STOPS.indexOf(place)]!.goals,
    times: c.times === undefined ? v.times : c.times,
    listUsedUp: c.listUsedUp ?? false,
  };
}
const movedOn = () =>
  view({
    place: "B1",
    status: ["reached", "reached", "current", "later"],
    reachedAt: [NOV, NOV],
    times: null,
  });

const open = (v: RouteView, more: object = {}) =>
  renderApp("/route", { ...demo({ day: "normal" }), route: async () => v, ...more });
const list = () => screen.findByRole("list", { name: "Your route" });
const stop = async (name: RegExp) => within(await list()).getByRole("listitem", { name });
const head = async (name: RegExp) => within(await list()).getByRole("button", { name });
const tower = (name: RegExp) =>
  within(screen.getByRole("group", { name: "Your route along the coast" })).getByRole("button", {
    name,
  });
/** The stops that are open, in the list and on the map. */
const opened = async () => {
  const stops = await list();
  const names = (root: HTMLElement, open: string) =>
    [...root.querySelectorAll(`button[${open}="true"]`)].map((b) =>
      (b.getAttribute("aria-label") ?? b.textContent).slice(0, 2),
    );
  const map = screen.getByRole("group", { name: "Your route along the coast" });
  return { list: names(stops, "aria-expanded"), map: names(map, "aria-current") };
};
/** The part of a stop that opens. */
const body = async (name: RegExp) =>
  document.getElementById((await head(name)).getAttribute("aria-controls")!)!;

describe("one stop is open at a time", () => {
  it("the place at first, and the closed ones can't be reached", async () => {
    open(await view());
    expect(await opened()).toEqual({ list: ["A2"], map: ["A2"] });
    expect(await body(/^A2/)).not.toHaveAttribute("inert");
    for (const name of [/^A1/, /^B1/, /^B2/]) expect(await body(name)).toHaveAttribute("inert");
  });

  it("each stop is a heading with a button", async () => {
    open(await view());
    await list();
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual([
      "A1 Westkapelle",
      "A2 Scheveningen",
      "B1 Egmond aan Zee",
      "B2 Terschelling",
    ]);
  });

  it("from the list, and a second press closes it", async () => {
    open(await view());
    await userEvent.click(await head(/^A1/));
    expect(await opened()).toEqual({ list: ["A1"], map: ["A1"] });
    await userEvent.click(await head(/^A1/));
    expect(await opened()).toEqual({ list: [], map: [] });
  });

  it("from a lighthouse, which stays open on a second press and keeps the focus", async () => {
    open(await view());
    await list();
    const b1 = tower(/^B1/);
    await userEvent.click(b1);
    await userEvent.click(b1);
    expect(await opened()).toEqual({ list: ["B1"], map: ["B1"] });
    expect(b1).toHaveFocus();
  });

  it("by keyboard, in the order of the route", async () => {
    open(await view());
    (await head(/^A1/)).focus();
    await userEvent.keyboard("{Enter}");
    expect((await opened()).list).toEqual(["A1"]);
    await userEvent.tab();
    expect(await head(/^A2/)).toHaveFocus();
    await userEvent.keyboard(" ");
    expect((await opened()).list).toEqual(["A2"]);
  });

  it("the map is not one picture and not in a link, so its buttons are there", async () => {
    open(await view());
    await list();
    expect(screen.queryByRole("img", { name: /route/i })).toBeNull();
    expect(tower(/^A1/).closest('a, [role="img"], [aria-hidden="true"]')).toBeNull();
    expect(document.querySelectorAll(".cm-beam").length).toBeGreaterThan(0);
  });
});

describe("what a stop says", () => {
  it("the place has its goals as links, their times and one way on", async () => {
    open(await view());
    const li = within(await stop(/^A2/));
    expect(li.getByText("You are on your way here.")).toBeVisible();
    expect(li.getByRole("link", { name: /^Words for A2 .*about 2 to 4 months$/ })).toHaveAttribute(
      "href",
      "/words/map",
    );
    expect(li.getByRole("link", { name: /^Grammar 9 .*of 17 topics/ })).toHaveAttribute(
      "href",
      "/grammar",
    );
    expect(li.getByRole("link", { name: /^Reading .*of 5,000 words/ })).toHaveAttribute(
      "href",
      "/library",
    );
    expect(li.getByText(/^At your pace so far, you reach the A2 goals/)).toBeVisible();
    expect(li.getByRole("link", { name: "Open Today" })).toHaveAttribute("href", "/");
    expect(screen.getAllByRole("link", { name: "Open Today" })).toHaveLength(1);
    expect(li.queryByText(/started/)).toBeNull();
  });

  it("before 8 weeks the goals have no time", async () => {
    open(await view({ times: null }));
    const li = within(await stop(/^A2/));
    expect(li.getByRole("link", { name: /^Words for A2/ })).toBeVisible();
    expect(li.queryByText(/about|estimate/)).toBeNull();
  });

  it("a reached stop has its day and its numbers, a later one what it asks", async () => {
    open(await view());
    const a1 = within(await stop(/^A1/));
    expect(a1.getByText(/^You reached it on 2 November/)).toBeInTheDocument();
    expect(a1.getByText("13 of 13 topics")).toBeInTheDocument();
    const b2 = within(await stop(/^B2/));
    expect(b2.getByText("It comes after B1.")).toBeInTheDocument();
    expect(b2.getByText("20,000 words")).toBeInTheDocument();
    expect(b2.queryByText(/^0 of/)).toBeNull();
  });

  it("a skipped stop has its line and no goals, and its lighthouse is not lit", async () => {
    open(await view({ status: ["skipped"], reachedAt: [] }));
    const li = within(await stop(/^A1/));
    expect(li.getByText("You started at a higher level.")).toBeInTheDocument();
    expect(li.queryByText("Grammar")).toBeNull();
    expect(document.querySelector(".cm-tower")).toHaveAttribute("data-look", "past");
  });

  it("a stop that was left has its goals as links and no time", async () => {
    open(await view({ status: ["left", "current"], reachedAt: [] }));
    const li = within(await stop(/^A1/));
    expect(
      li.getByRole("link", { name: /^Grammar .*of 13 topics/, hidden: true }),
    ).toBeInTheDocument();
    expect(li.queryByText(/about/)).toBeNull();
  });

  it("with words in Anki there are two goals, and nothing about moving or an estimate alone", async () => {
    open(await view({ words: null, times: null }));
    expect(screen.queryByText(/^Words for/)).toBeNull();
    const li = within(await stop(/^A2/));
    expect(li.queryByRole("link", { name: "Move my words" })).toBeNull();
    expect(screen.queryByText("This is an estimate.")).toBeNull();
    expect(li.getByRole("link", { name: "Open Today" })).toBeVisible();
    expect(within(await stop(/^B1/)).getByText("Grammar")).toBeInTheDocument();
    expect(screen.queryByText(/^Words for/)).toBeNull();
  });

  it("nothing names a stamp", async () => {
    open(await view());
    await list();
    expect(document.body.textContent).not.toMatch(/stamp|check/i);
    expect(document.querySelector("[class*=stamp]")).toBeNull();
  });
});

describe("the way on", () => {
  it("is offered once the word list is used up, with goals open", async () => {
    open(await view({ listUsedUp: true }));
    expect(within(await stop(/^A2/)).getByRole("button", { name: "Go on to B1" })).toBeVisible();
  });

  it("asks, moves, and opens the new stop with the focus on it", async () => {
    let now = await view({ reachedAt: [NOV, NOV], times: null });
    const after = await movedOn();
    const moveOn = vi.fn(async () => void (now = after));
    open(now, { route: async () => now, moveOn });
    await userEvent.click(await screen.findByRole("button", { name: "Go on to B1" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Go on to B1" }),
    );
    expect(moveOn).toHaveBeenCalledWith("A2");
    await waitFor(async () => expect((await opened()).list).toEqual(["B1"]));
    await waitFor(async () => expect(await head(/^B1/)).toHaveFocus());
    expect(within(await stop(/^B1/)).getByText("You are on your way here.")).toBeVisible();
  });

  it("keeps its question when a sync moves on", async () => {
    const before = await view({ reachedAt: [NOV, NOV], times: null });
    const after = await movedOn();
    let synced = false;
    open(before, { route: async () => (synced ? after : before), autoSync: async () => synced });
    await userEvent.click(await screen.findByRole("button", { name: "Go on to B1" }));
    await screen.findByRole("alertdialog");
    synced = true;
    act(() => void dispatchEvent(new Event("focus")));
    await waitFor(() =>
      expect(document.querySelectorAll('.cm-tower[data-look="lit"]')).toHaveLength(2),
    );
    await waitFor(() =>
      expect(document.querySelector('.cm-stop[aria-current="true"]')).toHaveAccessibleName(/^B1/),
    );
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Go on to B1?");
  });

  it("at the end B2 is open and nothing goes on", async () => {
    open(
      await view({
        place: "B2",
        status: ["reached", "reached", "reached", "current"],
        reachedAt: [NOV, NOV, NOV, NOV],
        times: null,
      }),
    );
    expect(await screen.findByText("You reached B2.")).toBeVisible();
    expect((await opened()).list).toEqual(["B2"]);
    expect(screen.queryByRole("button", { name: /^Go on to/ })).toBeNull();
    expect(document.querySelectorAll('.cm-tower[data-look="lit"]')).toHaveLength(4);
  });
});

it("while it loads the sheet has bars, and a route that fails has Try again on the sheet", async () => {
  const v = await view();
  let fail!: (e: Error) => void;
  const route = vi
    .fn<() => Promise<RouteView>>()
    .mockImplementationOnce(() => new Promise((_, no) => (fail = no)))
    .mockRejectedValue(new Error("no"));
  open(v, { route });
  await waitFor(() => expect(document.querySelector(".k-psheet .rt-wait")).not.toBeNull());
  // The map's half is kept, so the bars stand where the stops will.
  expect(document.querySelector(".k-psheet > .k-psheet-aside > .rt-map")).not.toBeNull();
  act(() => fail(new Error("no")));
  const line = await screen.findByText("Your route could not be loaded.");
  expect(document.querySelector(".k-psheet")).toContainElement(line);
  expect(document.querySelector(".rt-wait")).toBeNull();
  expect(document.querySelector(".k-psheet > .k-psheet-aside > .rt-map")).not.toBeNull();
  route.mockResolvedValue(v);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await opened()).toEqual({ list: ["A2"], map: ["A2"] });
  await waitFor(() =>
    expect(screen.getByRole("heading", { level: 1, name: "Your route" })).toHaveFocus(),
  );
});

describe("from Today, while the times are read", () => {
  it("shows the stops at once, and keeps the room of the times", async () => {
    const bare = { ...(await view()), times: null, timed: true };
    const asked = vi.fn((o?: { times?: boolean }) =>
      o?.times ? new Promise<RouteView>(() => undefined) : Promise.resolve(bare),
    );
    const { history } = renderApp("/", { ...demo({ day: "normal" }), route: asked });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    act(() => history.push("/route"));
    const li = await stop(/^A2/);
    expect(within(li).getByText("Words for A2")).toBeInTheDocument();
    expect(li.querySelectorAll(".k-textwait")).toHaveLength(4);
  });
});
