// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RouteView } from "../../services/types.js";
import { goesOnFrom } from "../../shell/routeGoals.js";
import { demo, renderApp } from "./testKit.js";

afterEach(() => localStorage.clear());

const usedUp = async (): Promise<RouteView> => ({
  ...(await demo({ day: "normal" }).route()),
  listUsedUp: true,
});
/** The goals of A2 are done, and words of its list are left. */
const done = async (): Promise<RouteView> => {
  const view = await demo({ day: "normal" }).route();
  const stops = view.state.stops.map((s) =>
    s.stop === "A2" ? { ...s, reachedAt: 1, goals: { ...s.goals, done: true } } : s,
  );
  return { ...view, state: { ...view.state, stops }, current: stops[1]!.goals };
};
const link = () => screen.findByRole("button", { name: "Go on to B1" });
const ask = () => screen.findByRole("alertdialog", { name: "Go on to B1?" });
const yes = async () => within(await ask()).getByRole("button", { name: "Go on to B1" });

describe("the way to the next level", () => {
  it("is the place when its list is used up, else nothing", async () => {
    const view = await usedUp();
    expect(goesOnFrom(view)).toBe("A2");
    expect(goesOnFrom({ ...view, listUsedUp: false })).toBeNull();
  });

  it.each(["normal", "done", "none"] as const)(
    "moves on only after the dialog's button, on a day like %s",
    async (day) => {
      const view = await usedUp();
      const moveOn = vi.fn(async () => {});
      const services = demo({ day });
      const today = vi.fn(services.today);
      renderApp("/", { ...services, today, route: async () => view, moveOn });
      expect(await screen.findByText(/You have started every A2 word/)).toBeVisible();
      await userEvent.click(await link());
      expect(await ask()).toHaveAccessibleDescription(
        "Your level is then B1, and you can't undo this. Your A2 goals stay on Your route, so you can still finish them.",
      );
      expect(moveOn).not.toHaveBeenCalled();
      const asked = today.mock.calls.length;
      await userEvent.click(await yes());
      expect(moveOn).toHaveBeenCalledExactlyOnceWith("A2");
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      await waitFor(() => expect(today.mock.calls.length).toBeGreaterThan(asked));
    },
  );

  it("does nothing on Cancel", async () => {
    const view = await usedUp();
    const moveOn = vi.fn(async () => {});
    renderApp("/", { ...demo({ day: "normal" }), route: async () => view, moveOn });
    await userEvent.click(await link());
    await userEvent.click(within(await ask()).getByRole("button", { name: "Cancel" }));
    expect(moveOn).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("moves on once when the button is pressed twice", async () => {
    const view = await usedUp();
    const moveOn = vi.fn(() => new Promise<void>(() => {}));
    renderApp("/", { ...demo({ day: "normal" }), route: async () => view, moveOn });
    await userEvent.click(await link());
    await userEvent.dblClick(await yes());
    expect(moveOn).toHaveBeenCalledTimes(1);
  });

  it("says in the dialog that it failed, and stays", async () => {
    const view = await usedUp();
    renderApp("/", {
      ...demo({ day: "normal" }),
      route: async () => view,
      moveOn: async () => {
        throw new Error("No room left on this phone");
      },
    });
    await userEvent.click(await link());
    await userEvent.click(await yes());
    expect(await within(await ask()).findByRole("alert")).toHaveTextContent(
      "No room left on this phone",
    );
  });

  it("is offered when the goals are done with new words left, without the line about them", async () => {
    const view = await done();
    const moveOn = vi.fn(async () => {});
    renderApp("/", { ...demo({ day: "normal" }), route: async () => view, moveOn });
    await userEvent.click(await link());
    expect(screen.queryByText(/You have started every/)).toBeNull();
    await userEvent.click(await yes());
    expect(moveOn).toHaveBeenCalledExactlyOnceWith("A2");
  });

  it("stays when a goal of a reached level opens again", async () => {
    const view = await done();
    const stops = view.state.stops.map((s) => ({ ...s, goals: { ...s.goals, done: false } }));
    expect(goesOnFrom({ ...view, state: { ...view.state, stops } })).toBe("A2");
  });

  it("has nowhere to go from B2", async () => {
    const view = await done();
    expect(goesOnFrom(view)).toBe("A2");
    const stops = view.state.stops.map((s) => ({ ...s, reachedAt: 1 }));
    expect(goesOnFrom({ ...view, state: { ...view.state, place: "B2", stops } })).toBeNull();
  });

  it("stands after the Anki line without the line about words", async () => {
    const view = await usedUp();
    renderApp("/", {
      ...demo({ mode: "connected" }),
      route: async () => ({ ...view, current: { ...view.current, words: null } }),
    });
    expect(await link()).toBeVisible();
    expect(screen.queryByText(/You have started every/)).toBeNull();
  });
});

describe("what a sync or the move changes", () => {
  const moved = (a2: RouteView): RouteView => ({
    ...a2,
    listUsedUp: false,
    state: { ...a2.state, place: "B1" },
    current: { ...a2.current, stop: "B1" },
  });

  it("keeps the dialog's question when a sync moves on", async () => {
    const a2 = await usedUp();
    let now = a2;
    const services = demo({ day: "normal" });
    const app = renderApp("/", { ...services, route: async () => now });
    await userEvent.click(await link());
    await ask();
    now = { ...moved(a2), listUsedUp: true };
    await app.hideAndShow();
    await waitFor(() => expect(screen.getByText("On your way to B1")).toBeInTheDocument());
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Go on to B1?");
  });

  it("says the new level in the head on the day of the move", async () => {
    const a2 = await usedUp();
    let now = a2;
    renderApp("/", {
      ...demo({ day: "normal" }),
      route: async () => now,
      moveOn: async () => void (now = moved(a2)),
    });
    await userEvent.click(await link());
    await userEvent.click(await yes());
    expect(await screen.findByText("On your way to B1")).toBeVisible();
  });
});
