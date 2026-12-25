/** The sheet when a level's three goals are done: once for each level, and never over something. */
import { type StopLevel } from "@app/core";
import type { AppEvent } from "@app/db";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goalTopics } from "../../services/liveRoute.js";
import { firstLevelOf } from "../../services/startStop.js";
import { readWords, startDayOn } from "../../services/todayEvents.js";
import {
  DAY,
  DAY0,
  HOUR,
  type Kit,
  MIN,
  type TodayKit,
  answered,
  closeAll,
  starterList,
  sync,
  todaySetup,
  topicAnswered,
} from "../../services/todayTestKit.js";
import type { AppServices, RouteView } from "../../services/types.js";
import { closeTopmost } from "../../shell/backStack.js";
import { startTour } from "../../shell/Tour.js";
import { layout } from "../../shell/testLayout.js";
import { postcardClosed } from "../today/usePostcard.js";
import { demo, renderApp } from "../today/testKit.js";

const A2_DONE = "The three goals are done, and B1 is open to you.";
const sheet = (name = A2_DONE) => screen.findByRole("dialog", { name });
const none = async () => {
  await new Promise((r) => setTimeout(r, 400));
  expect(screen.queryByRole("dialog", { name: A2_DONE })).toBeNull();
};

beforeEach(() => {
  layout("phone");
  localStorage.setItem("vuurtoren.note050", "seen");
  localStorage.setItem("vuurtoren.tour", "done");
});
afterEach(async () => {
  cleanup();
  postcardClosed();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await closeAll();
});

/** The demo with the goals of `place` done and its sheet still to show. */
async function reached(place: StopLevel = "A2", day: Parameters<typeof demo>[0] = {}) {
  vi.stubGlobal("location", { ...location, search: `?route=sheet${place === "B2" ? "-b2" : ""}` });
  const services = demo({ day: "normal", ...day });
  layout("phone");
  const seen = vi.fn(services.sheetSeen);
  return { ...services, sheetSeen: seen };
}

describe("the sheet", () => {
  it.each([
    ["/", "Today"],
    ["/route", "Your route"],
  ])("comes on %s, with the goals and the way on", async (url, page) => {
    const services = await reached();
    renderApp(url, services);
    await screen.findByRole("heading", { level: 1, name: page });
    const it = await sheet();
    const goals = within(it).getAllByRole("listitem");
    expect(goals.map((g) => g.textContent)).toEqual([
      "Words for A21,600 of 1,600",
      "Grammar17 of 17 topics",
      "Reading5,000 of 5,000 words",
    ]);
    expect(it.querySelectorAll("li svg")).toHaveLength(3);
    expect(within(it).getByRole("button", { name: "Go on to B1" })).toBeVisible();
    expect(it.contains(document.activeElement)).toBe(true);
    await waitFor(() => expect(services.sheetSeen).toHaveBeenCalledExactlyOnceWith("A2"));
  });

  it("B2 has no way on", async () => {
    renderApp("/", await reached("B2"));
    const it = await sheet("You reached B2.");
    expect(within(it).getAllByRole("listitem")).toHaveLength(3);
    expect(within(it).queryByRole("button", { name: /Go on/ })).toBeNull();
  });

  it.each<[string, () => Promise<unknown> | void]>([
    ["×", async () => userEvent.click((await sheet()).querySelector(".gd-x")!)],
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["Android's Back", () => act(() => void closeTopmost())],
    ["a tap outside", () => userEvent.click(document.querySelector(".k-sheet-scrim")!)],
  ])("closing it with %s does not move on, and the focus is on the page", async (_, close) => {
    const services = await reached();
    const moveOn = vi.fn(async () => {});
    renderApp("/route", { ...services, moveOn });
    await sheet();
    await close();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await none();
    expect(moveOn).not.toHaveBeenCalled();
    expect(document.querySelector("main")!.contains(document.activeElement)).toBe(true);
  });

  it("asks before it moves on, moves once, and is gone after it", async () => {
    const services = await reached();
    const moveOn = vi.fn(async () => {});
    renderApp("/", { ...services, moveOn });
    const user = userEvent.setup();
    await user.click(within(await sheet()).getByRole("button", { name: "Go on to B1" }));
    let ask = await screen.findByRole("alertdialog", { name: "Go on to B1?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(moveOn).not.toHaveBeenCalled();
    await user.click(within(await sheet()).getByRole("button", { name: "Go on to B1" }));
    ask = await screen.findByRole("alertdialog", { name: "Go on to B1?" });
    await user.dblClick(within(ask).getByRole("button", { name: "Go on to B1" }));
    expect(moveOn).toHaveBeenCalledExactlyOnceWith("A2");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("stays, with its question, when moving on can't be saved", async () => {
    const services = await reached();
    const moveOn = vi.fn(async () => {});
    moveOn.mockRejectedValueOnce(new Error("The disk is full"));
    renderApp("/route", { ...services, moveOn });
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Go on to B1" }));
    const ask = await screen.findByRole("alertdialog", { name: "Go on to B1?" });
    const yes = within(ask).getByRole("button", { name: "Go on to B1" });
    await userEvent.click(yes);
    expect(await within(ask).findByRole("alert")).toBeVisible();
    // Two presses before the button is drawn as busy are one move.
    act(() => {
      yes.click();
      yes.click();
    });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(moveOn).toHaveBeenCalledTimes(2);
  });

  it("goes when a sync brings the move, but a question that is open stays", async () => {
    const services = await reached();
    const before = await services.route();
    const moved: RouteView = {
      ...before,
      sheet: null,
      state: { ...before.state, place: "B1" },
      current: before.state.stops[2]!.goals,
    };
    let view = before;
    const app = renderApp("/", { ...services, route: async () => view });
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Go on to B1" }));
    const ask = await screen.findByRole("alertdialog", { name: "Go on to B1?" });
    view = moved;
    await app.hideAndShow();
    await new Promise((r) => setTimeout(r, 400));
    expect(ask).toBeVisible();
    await userEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("is a dialog on a computer", async () => {
    const services = await reached();
    layout("computer");
    renderApp("/route", services);
    expect((await sheet()).className).toContain("k-dialog");
  });
});

describe("it waits", () => {
  it("not over the tour, and comes after it", async () => {
    const services = await reached();
    const { history } = renderApp("/", services);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    await none();
    expect(services.sheetSeen).not.toHaveBeenCalled();
    act(() => void closeTopmost());
    // The tour opens the learner's story by itself, sooner or later.
    act(() => history.push("/"));
    expect(await sheet()).toBeVisible();
  });

  it("not over a dialog, also one that a sync finds open", async () => {
    const services = await reached();
    const before = await services.route();
    let view: RouteView = { ...before, sheet: null, listUsedUp: true };
    const app = renderApp("/", { ...services, route: async () => view });
    await userEvent.click(await screen.findByRole("button", { name: "Go on to B1" }));
    const ask = await screen.findByRole("alertdialog");
    view = before;
    await app.hideAndShow();
    await none();
    expect(services.sheetSeen).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(await sheet()).toBeVisible();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("not on a page that nobody sees", async () => {
    const services = await reached();
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const app = renderApp("/route", services);
    await screen.findByRole("list", { name: "Your route" });
    await none();
    expect(services.sheetSeen).not.toHaveBeenCalled();
    state.mockReturnValue("visible");
    await app.hideAndShow();
    expect(await sheet()).toBeVisible();
  });

  it("not while Today still loads", async () => {
    const services = await reached();
    let go = () => {};
    const held = new Promise<void>((r) => (go = r));
    renderApp("/", { ...services, today: async (o) => (await held, services.today(o)) });
    await screen.findByRole("heading", { level: 1, name: "Today" });
    await none();
    go();
    expect(await sheet()).toBeVisible();
  });

  it("not in a lesson or in Review", async () => {
    const services = await reached();
    for (const url of ["/lesson", "/review", "/practice"]) {
      renderApp(url, services);
      await none();
      cleanup();
    }
    expect(services.sheetSeen).not.toHaveBeenCalled();
  });

  it("Monday's postcard stays under it and is there after it", async () => {
    renderApp("/", await reached("A2", { day: "monday" }));
    await sheet();
    const card = () => screen.queryByRole("region", { name: "Your week in Dutch", hidden: true });
    expect(card()).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(card()).toBeVisible();
  });
});

describe("the lighthouse", () => {
  const lights = () => document.querySelectorAll("[data-lighting]").length;
  const lit = () => document.querySelectorAll('.cm-tower[data-look="lit"]').length;

  it("lights once, after the sheet is closed and not under it", async () => {
    const services = await reached();
    renderApp("/route", services);
    await sheet();
    await new Promise((r) => setTimeout(r, 400));
    expect(lit()).toBe(1);
    expect(lights()).toBe(0);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(lights()).toBe(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-lighting]")).toHaveAttribute("data-look", "lit");
    expect(lit()).toBe(2);
    cleanup();
    renderApp("/route", services);
    await screen.findByRole("list", { name: "Your route" });
    expect(lights()).toBe(0);
  });

  it("lights on Your route after the sheet was on Today", async () => {
    const services = await reached();
    const { history } = renderApp("/", services);
    await sheet();
    await userEvent.keyboard("{Escape}");
    act(() => history.push("/route"));
    await screen.findByRole("list", { name: "Your route" });
    await waitFor(() => expect(lights()).toBe(1));
    await none();
    act(() => history.push("/"));
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => history.push("/route"));
    await screen.findByRole("list", { name: "Your route" });
    expect(lights()).toBe(0);
  });

  it("with Movement off it is lit", async () => {
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: false }));
    renderApp("/route", await reached());
    await sheet();
    expect(document.querySelectorAll('.cm-tower[data-look="lit"]')).toHaveLength(2);
    expect(lights()).toBe(0);
  });

  it("reduced motion: it is lit", async () => {
    const services = await reached();
    const phone = matchMedia;
    vi.stubGlobal("matchMedia", (q: string) => ({
      ...phone(q),
      matches: q.includes("reduced-motion") || phone(q).matches,
    }));
    renderApp("/route", services);
    await sheet();
    expect(document.querySelectorAll('.cm-tower[data-look="lit"]')).toHaveLength(2);
    expect(lights()).toBe(0);
  });
});

describe("once, on the learner's own data", () => {
  const LEVELS = ["A1", "A2", "B1", "B2"] as const;
  const FIRST = { A1: 1, A2: 1001, B1: 2001, B2: 3501 };
  const NEED = { A1: 2000, A2: 5000, B1: 10000, B2: 20000 };
  /** Ten words of each level. */
  const SHORT = Object.values(FIRST).flatMap((from) => starterList(from, from + 9));
  const upTo = (stop: StopLevel) => LEVELS.slice(0, LEVELS.indexOf(stop) + 1);

  /** What the three goals of every level up to `stop` ask. */
  const done = (stop: StopLevel): AppEvent[] => [
    ...upTo(stop).flatMap((l) =>
      [3, 2].flatMap((ago) =>
        Array.from({ length: 8 }, (_, i) =>
          answered(`w${FIRST[l] + i}`, DAY0 - ago * DAY + i * 1000, {
            kind: "cloze-typed",
            due: DAY0 + 90 * DAY,
          }),
        ),
      ),
    ),
    ...upTo(stop)
      .flatMap(goalTopics)
      .flatMap((t, n) =>
        Array.from({ length: 10 }, (_, i) => topicAnswered(t, DAY0 - 2 * DAY + n * HOUR + i * MIN)),
      ),
    ...upTo(stop).flatMap((l) => read(l, NEED[l], `text-${l}`)),
  ];
  const read = (level: StopLevel, words: number, id: string): AppEvent[] => [
    ...readWords(id, words, words, DAY0 - DAY),
    { type: "TextMetaUpdated", textId: id, patch: { level } },
  ];
  const person = (from: StopLevel, goals: StopLevel, o: Kit = {}) =>
    todaySetup({
      starter: SHORT,
      topicCounts: Object.fromEntries(LEVELS.flatMap(goalTopics).map((t) => [t, 20])),
      ...o,
      profile: { starterFrom: firstLevelOf(from), ...o.profile },
      events: [...startDayOn(DAY0 - 30 * DAY), ...done(goals)],
      deps: { starterWords: async () => SHORT, ...o.deps },
      practice: { starter: { words: async () => SHORT, stop: async () => from } },
    });
  /** The app opened anew on a device with these data. */
  const start = async (kit: TodayKit, url = "/route") => {
    cleanup();
    const { route, sheetDue, sheetSeen, moveOn } = kit.services;
    const all: AppServices = { ...demo({ day: "normal" }), route, sheetDue, sheetSeen, moveOn };
    const app = renderApp(url, all);
    if (url === "/route") await screen.findByRole("list", { name: "Your route" });
    return app;
  };
  const told = async (kit: TodayKit) =>
    (await kit.repo.events())
      .map((e) => e.event)
      .filter((e) => e.type === "RouteStopSheetSeen")
      .map((e) => e.stop);

  it("also after a restart", async () => {
    const kit = await person("A2", "A2");
    await start(kit);
    await sheet();
    await waitFor(async () => expect(await told(kit)).toEqual(["A2"]));
    await start(kit);
    await none();
    await start(kit, "/");
    await none();
    expect(await told(kit)).toEqual(["A2"]);
  });

  it("not on the second device after a sync", async () => {
    const a = await person("A2", "A2", { deviceId: "a" });
    const b = await person("A2", "A2", { deviceId: "b" });
    await start(a);
    await sheet();
    await waitFor(async () => expect(await told(a)).toEqual(["A2"]));
    await sync(a, b);
    await start(b);
    await none();
    expect(await told(b)).toEqual(["A2"]);
  });

  it("not on the second device while the sync of its start still runs", async () => {
    const a = await person("A2", "A2", { deviceId: "a" });
    let ended = () => {};
    const synced = new Promise<void>((r) => (ended = r));
    const b = await person("A2", "A2", { deviceId: "b", deps: { synced: () => synced } });
    await a.services.sheetSeen("A2");
    await start(b);
    await none();
    await sync(a, b);
    ended();
    await none();
    expect(await told(b)).toEqual(["A2"]);
  });

  it("not again when a goal opens and is done a second time", async () => {
    const kit = await person("A2", "A2");
    await start(kit);
    await sheet();
    await waitFor(async () => expect(await told(kit)).toEqual(["A2"]));
    await kit.repo.append({ type: "ReadingReset", textId: "text-A2" });
    await start(kit);
    await none();
    await kit.repo.appendAll(read("A2", 5000, "again"));
    await start(kit);
    await none();
    expect(await told(kit)).toEqual(["A2"]);
  });

  it("not again after the start level is lowered to it", async () => {
    const kit = await person("A2", "A2");
    await start(kit);
    await sheet();
    await waitFor(async () => expect(await told(kit)).toEqual(["A2"]));
    await kit.saveProfile({ ...kit.profile(), starterFrom: firstLevelOf("B1") });
    await start(kit);
    await none();
    await kit.saveProfile({ ...kit.profile(), starterFrom: firstLevelOf("A2") });
    await start(kit);
    await none();
    expect(await told(kit)).toEqual(["A2"]);
  });

  it("for the level where a person is, not for those below", async () => {
    const kit = await person("A1", "A2");
    await kit.services.moveOn("A1");
    await start(kit, "/");
    await sheet();
    await userEvent.keyboard("{Escape}");
    await none();
    await start(kit);
    await none();
    expect(await told(kit)).toEqual(["A2"]);
  });

  it("one at a start: the next level's comes when the app is opened again", async () => {
    const kit = await person("A2", "B1");
    await start(kit);
    await userEvent.click(within(await sheet()).getByRole("button", { name: "Go on to B1" }));
    const ask = await screen.findByRole("alertdialog", { name: "Go on to B1?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Go on to B1" }));
    // The way on is there meanwhile, and the level's lighthouse is lit.
    expect(await screen.findByRole("button", { name: "Go on to B2" })).toBeVisible();
    await new Promise((r) => setTimeout(r, 600));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelectorAll('.cm-tower[data-look="lit"]')).toHaveLength(2);
    expect(await told(kit)).toEqual(["A2"]);
    await start(kit);
    await sheet("The three goals are done, and B2 is open to you.");
    await waitFor(async () => expect(await told(kit)).toEqual(["A2", "B1"]));
  });

  it("not for a level that the person left in Settings before it showed", async () => {
    const kit = await person("A2", "A2");
    await kit.services.route();
    await kit.saveProfile({ ...kit.profile(), starterFrom: firstLevelOf("B1") });
    await start(kit);
    await none();
    expect(await told(kit)).toEqual([]);
  });

  it("never with words in Anki", async () => {
    const kit = await person("A2", "A2", { profile: { mode: "connected" } });
    await start(kit);
    await none();
    expect(await told(kit)).toEqual([]);
  });

  it("comes the next time when the app was closed before it showed", async () => {
    const kit = await person("A2", "A2");
    await kit.services.route();
    await start(kit);
    expect(await sheet()).toBeVisible();
  });
});
