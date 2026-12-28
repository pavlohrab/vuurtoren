// @vitest-environment jsdom
import { STOPS, type StopStatus } from "@app/core";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteServices, RouteView } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { demo, renderApp } from "../today/testKit.js";

// Your route on a computer is in RouteComputer.test.tsx.
beforeEach(() => layout("phone"));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const YEAR = new Date().getFullYear();
const NOV = new Date(2026, 10, 2, 19).getTime();
/** 2 November of this year, so no year is told. */
const THIS_NOV = new Date(YEAR, 10, 2, 19).getTime();
const base = () => demo({ day: "normal" }).route();

type Change = {
  place?: (typeof STOPS)[number];
  status?: StopStatus[];
  reachedAt?: (number | null)[];
  words?: null;
  done?: boolean;
  times?: RouteView["times"];
  listUsedUp?: boolean;
};

async function view(c: Change = {}): Promise<RouteView> {
  const v = await base();
  const place = c.place ?? v.state.place;
  const stops = v.state.stops.map((s, i) => {
    const goals = { ...s.goals, ...(c.words === null ? { words: null } : {}) };
    if (s.stop === place && c.done !== undefined) goals.done = c.done;
    return {
      ...s,
      goals,
      status: c.status?.[i] ?? s.status,
      reachedAt: c.reachedAt ? (c.reachedAt[i] ?? null) : s.reachedAt,
    };
  });
  return {
    ...v,
    state: { ...v.state, place, stops },
    current: stops[STOPS.indexOf(place)]!.goals,
    times: c.times === undefined ? null : c.times,
    listUsedUp: c.listUsedUp ?? false,
  };
}

const open = (v: RouteView, more: object = {}) =>
  renderApp("/route", { ...demo({ day: "normal" }), route: async () => v, ...more });
const rows = async () =>
  within(await screen.findByRole("list", { name: "Your route" })).getAllByRole("listitem", {
    name: /^(A1|A2|B1|B2) /,
  });
const row = async (i: number) => (await rows())[i]!;
const times = {
  words: [2, 4],
  grammar: [1, 2],
  reading: [1, 1],
  level: [2, 4],
} as RouteView["times"];

describe("the stops", () => {
  it.each<[string, Change, number, string | null, boolean]>([
    ["skipped", { status: ["skipped"], reachedAt: [] }, 0, "You started at a higher level.", false],
    ["reached", { reachedAt: [THIS_NOV] }, 0, "You reached it on 2 November.", false],
    ["the place, goals open", {}, 1, "You are on your way here.", false],
    [
      "the place, goals done",
      { done: true, reachedAt: [THIS_NOV, new Date(YEAR, 1, 1, 12).getTime()] },
      1,
      "You reached it on 1 February.",
      true,
    ],
    [
      "the place, goals done, words in Anki",
      { done: true, words: null, reachedAt: [] },
      1,
      "You are on your way here.",
      true,
    ],
    [
      "open",
      { status: ["reached", "current", "open", "later"] },
      2,
      "It is open to you now.",
      false,
    ],
    ["later", {}, 2, "It comes after A2.", false],
    ["left", { status: ["left", "current"], reachedAt: [] }, 0, null, false],
  ])("%s", async (_, change, i, line, go) => {
    open(await view(change));
    const li = await row(i);
    if (line) expect(within(li).getByText(line)).toBeVisible();
    else expect(within(li).queryByText(/You |It /)).toBeNull();
    expect(within(li).queryAllByRole("button", { name: /^Go on to/ })).toHaveLength(go ? 1 : 0);
  });

  it("has the goals of a stop that was left, with their numbers and no time", async () => {
    open(await view({ status: ["left", "current"], reachedAt: [], times }));
    const li = await row(0);
    expect(within(li).getByText("Words for A1")).toBeVisible();
    expect(within(li).getByText(/ of 13 topics/)).toBeVisible();
    expect(within(li).queryByText(/about/)).toBeNull();
  });

  it("does not light the lighthouse of a skipped stop", async () => {
    open(await view({ status: ["skipped"], reachedAt: [] }));
    await rows();
    const towers = document.querySelectorAll(".cm-tower");
    expect(towers[0]).toHaveAttribute("data-look", "past");
    expect(towers).toHaveLength(4);
  });

  it("lights the lighthouse of the place once it is reached, but not at B2's end", async () => {
    open(await view({ done: true, reachedAt: [NOV, NOV] }));
    await rows();
    const looks = [...document.querySelectorAll(".cm-tower")].map((t) =>
      t.getAttribute("data-look"),
    );
    expect(looks).toEqual(["lit", "lit", "next", "later"]);
  });

  it("gives the year of a stop reached in another year", async () => {
    open(await view({ reachedAt: [new Date(YEAR - 1, 10, 2, 19).getTime()] }));
    expect(
      within(await row(0)).getByText(`You reached it on 2 November ${YEAR - 1}.`),
    ).toBeVisible();
  });

  it("says that B2 is reached", async () => {
    open(
      await view({
        place: "B2",
        status: ["reached", "reached", "reached", "current"],
        reachedAt: [NOV, NOV, NOV, NOV],
        done: true,
      }),
    );
    expect(await screen.findByText("You reached B2.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Go on to/ })).toBeNull();
  });
});

it("offers the next level with goals open once the word list is used up, as Today does", async () => {
  open(await view({ listUsedUp: true }));
  const li = await row(1);
  expect(within(li).getByText("You are on your way here.")).toBeVisible();
  expect(within(li).getByRole("button", { name: "Go on to B1" })).toBeVisible();
});

describe("the times", () => {
  it("are told under the place", async () => {
    open(await view({ times }));
    const li = await row(1);
    expect(within(li).getByText("about 2 to 4 months")).toBeVisible();
    expect(within(li).getByText("about 1 to 2 months")).toBeVisible();
    expect(within(li).getByText("about 1 month")).toBeVisible();
    expect(
      within(li).getByText(
        "At your pace so far, you reach the A2 goals in about 2 to 4 months. This is an estimate.",
      ),
    ).toBeVisible();
  });

  it("only this page asks for them, not Today", async () => {
    const v = await view({ times });
    const route = vi.fn<RouteServices["route"]>(async () => v);
    open(v, { route });
    await rows();
    expect(route.mock.calls).toEqual([[{ times: true }]]);
    cleanup();
    route.mockClear();
    renderApp("/", { ...demo({ day: "normal" }), route });
    await waitFor(() => expect(route).toHaveBeenCalled());
    for (const [o] of route.mock.calls) expect(o?.times).toBeUndefined();
  });

  it("no times before 8 weeks", async () => {
    open(await view({ times: null }));
    await rows();
    expect(screen.queryByText(/about|estimate|Words for/)).toBeNull();
  });

  it("a goal without a time", async () => {
    open(await view({ times: { words: null, grammar: [0, 0], reading: [1, 1], level: null } }));
    const li = await row(1);
    expect(within(li).getByText("Words for A2")).toBeVisible();
    expect(within(li).getAllByText(/^about/)).toHaveLength(1);
    expect(within(li).getByText("This is an estimate.")).toBeVisible();
  });

  it("with words in Anki says it is an estimate, and how to move the words", async () => {
    open(
      await view({
        words: null,
        times: { words: null, grammar: [1, 2], reading: [1, 1], level: [1, 2] },
      }),
    );
    const li = await row(1);
    expect(within(li).getByText("This is an estimate.")).toBeVisible();
    expect(within(li).queryByText("Words for A2")).toBeNull();
    expect(within(li).getByRole("link", { name: "Move my words" })).toBeVisible();
  });

  it("with words in Anki the way to move them shows before 8 weeks too", async () => {
    open(await view({ words: null }));
    expect(within(await row(1)).getByRole("link", { name: "Move my words" })).toBeVisible();
  });
});

describe("the page", () => {
  it.each(["/route", "/progress"])("%s lights Progress in the sidebar, not Today", async (url) => {
    layout("computer");
    renderApp(url, demo({ day: "normal" }));
    const menu = await screen.findByRole("navigation", { name: "Main" });
    expect(within(menu).getByRole("link", { name: "Progress" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(menu.querySelectorAll("[aria-current=page]")).toHaveLength(1);
  });

  it("lights every reached stop, also the one after the place", async () => {
    open(await view({ status: ["reached", "current", "reached"], reachedAt: [NOV, NOV, NOV] }));
    await rows();
    const looks = [...document.querySelectorAll(".cm-tower")].map((t) =>
      t.getAttribute("data-look"),
    );
    expect(looks).toEqual(["lit", "lit", "lit", "next"]);
  });

  it("keeps the dialog when a sync moves on", async () => {
    const before = await view({ done: true, reachedAt: [NOV, NOV] });
    const after = await view({
      place: "B1",
      status: ["reached", "reached", "current", "later"],
      reachedAt: [NOV, NOV],
    });
    let synced = false;
    open(before, {
      route: async () => (synced ? after : before),
      autoSync: async () => synced,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Go on to B1" }));
    await screen.findByRole("alertdialog", { name: "Go on to B1?" });
    synced = true;
    act(() => void dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.getAllByText("You are on your way here.")).toHaveLength(1));
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Go on to B1?");
  });

  it("leads back to Progress and says what the map shows once", async () => {
    open(await view());
    await rows();
    expect(screen.getByRole("heading", { level: 1, name: "Your route" })).toBeVisible();
    expect(
      screen.getByText("Your route has four lighthouses on the Dutch coast, from A1 to B2."),
    ).toBeVisible();
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: "Progress" }),
    ).toHaveAttribute("href", "/progress");
    expect(screen.getAllByRole("img", { name: "Your route along the coast" })).toHaveLength(1);
  });

  it("nothing on the page names a stamp", async () => {
    open(await view({ done: true, reachedAt: [NOV, NOV] }));
    await rows();
    expect(document.body.textContent).not.toMatch(/stamp|check/i);
    expect(document.querySelector("[class*=stamp]")).toBeNull();
  });

  it("Go on asks first and Cancel changes nothing", async () => {
    const moveOn = vi.fn(async () => {});
    open(await view({ done: true, reachedAt: [NOV, NOV] }), { moveOn });
    await userEvent.click(await screen.findByRole("button", { name: "Go on to B1" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Go on to B1?" });
    expect(moveOn).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(moveOn).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("stays through Escape while it saves, and a failed save can be tried again", async () => {
    let done!: () => void;
    const moveOn = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("No room left on this phone"))
      .mockImplementation(() => new Promise<void>((r) => (done = r)));
    open(await view({ done: true, reachedAt: [NOV, NOV] }), { moveOn });
    await userEvent.click(await screen.findByRole("button", { name: "Go on to B1" }));
    const dialog = await screen.findByRole("alertdialog");
    const yes = within(dialog).getByRole("button", { name: "Go on to B1" });
    await userEvent.click(yes);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("No room left");
    await userEvent.click(yes);
    expect(moveOn).toHaveBeenCalledTimes(2);
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeVisible();
    act(() => done());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("shows the new level after the move", async () => {
    const before = await view({ done: true, reachedAt: [NOV, NOV] });
    let now = before;
    const after = await view({
      place: "B1",
      status: ["reached", "reached", "current", "later"],
      reachedAt: [NOV, NOV],
    });
    open(before, { route: async () => now, moveOn: async () => void (now = after) });
    await userEvent.click(await screen.findByRole("button", { name: "Go on to B1" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Go on to B1" }),
    );
    await waitFor(async () =>
      expect(within(await row(2)).getByText("You are on your way here.")).toBeVisible(),
    );
  });

  it("the route could not be loaded, with Try again", async () => {
    const v = await view();
    const route = vi.fn<() => Promise<RouteView>>().mockRejectedValue(new Error("no"));
    open(v, { route });
    expect(await screen.findByText("Your route could not be loaded.")).toBeVisible();
    route.mockResolvedValue(v);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await rows()).toHaveLength(4);
  });
});

describe("from Today, while the times are read", () => {
  /** Today's read has the route without times; the read with them waits for `come`. */
  async function fromToday(c: Change = {}, timed = true) {
    const bare = { ...(await view(c)), times: null, timed };
    let come!: () => void;
    const full = new Promise<RouteView>((done) => {
      come = () => done({ ...bare, times: timed ? times : null });
    });
    const asked = vi.fn<RouteServices["route"]>((o) => (o?.times ? full : Promise.resolve(bare)));
    const { history } = renderApp("/", { ...demo({ day: "normal" }), route: asked });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    act(() => history.push("/route"));
    await waitFor(() => expect(asked).toHaveBeenCalledWith({ times: true }));
    return () => act(async () => come());
  }
  const waits = (li: HTMLElement) => li.querySelectorAll(".k-textwait");

  it("shows the route at once, with quiet places for what depends on the times", async () => {
    const come = await fromToday();
    const li = await row(1);
    expect(within(li).getByText("Words for A2")).toBeVisible();
    // Three goals and the line under them.
    expect(waits(li)).toHaveLength(4);
    for (const w of waits(li)) expect(w).toHaveAttribute("aria-hidden", "true");
    await come();
    await waitFor(() => expect(within(li).getByText("about 2 to 4 months")).toBeVisible());
    expect(waits(li)).toHaveLength(0);
  });

  it("keeps no place before there is study enough for times", async () => {
    await fromToday({}, false);
    const li = await row(1);
    expect(within(li).queryByText("Words for A2")).toBeNull();
    expect(waits(li)).toHaveLength(0);
  });
});
