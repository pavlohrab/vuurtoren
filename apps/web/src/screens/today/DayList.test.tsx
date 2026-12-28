/** What the day's count opens: the parts of the day, or its rounds. */
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { TodayView } from "../../services/types.js";
import { demo, renderApp, viewOf } from "./testKit.js";

afterEach(() => localStorage.clear());

async function openList(view: TodayView, name: RegExp) {
  renderApp("/", { ...demo({ day: "normal" }), today: async () => view });
  const count = await screen.findByRole("button", { name });
  await userEvent.click(count);
  return { count, list: document.getElementById(count.getAttribute("aria-controls")!)! };
}

describe("the day's list", () => {
  it("opens under the count, which keeps the focus and says so, and closes again", async () => {
    const { count, list } = await openList(await viewOf("normal"), /72 to practice today/);
    expect(count).toHaveFocus();
    expect(count).toHaveAttribute("aria-expanded", "true");
    expect(list).not.toHaveAttribute("inert");
    await userEvent.click(count);
    expect(count).toHaveFocus();
    expect(count).toHaveAttribute("aria-expanded", "false");
    // Closed, nothing in it takes a Tab or is read out.
    expect(list).toHaveAttribute("inert");
  });

  it("a day not begun: the minutes, the flashcards and the lesson", async () => {
    const { list } = await openList(await viewOf("normal"), /72 to practice today/);
    expect(within(list).getByText("About 20 minutes")).toBeVisible();
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "1Flashcards49 cards and 10 new words",
      "2Lesson7 sentences and 6 grammar exercises",
    ]);
    // The flashcards are the first part of the day, so no link of their own opens them.
    expect(within(list).queryByRole("link")).toBeNull();
  });

  it("halfway: what is left, and a tick on the part that is done", async () => {
    const half = await openList(await viewOf("half"), /24 of 72 done/);
    expect(within(half.list).getByText("About 16 minutes left")).toBeVisible();
    expect(within(half.list).getByText("24 of 59 done")).toBeVisible();
    expect(half.list.querySelector("svg")).toBeNull();
    cleanup();
    const view = await viewOf("done");
    const parts = [view.parts[0]!, { ...view.parts[1]!, done: 5 }];
    const { list } = await openList({ ...view, parts }, /72 of 72 done/);
    const [cards, lesson] = within(list).getAllByRole("listitem");
    expect(within(cards!).getByText("All 59 done")).toBeVisible();
    expect(cards!.querySelector("svg")).toBeTruthy();
    expect(within(lesson!).getByText("5 of 13 done")).toBeVisible();
    expect(lesson!.querySelector("svg")).toBeNull();
  });

  it("a done day: every part done", async () => {
    const { list } = await openList(await viewOf("done"), /72 of 72 done/);
    expect(within(list).getByText("59 flashcards, 1 lesson, 20 minutes")).toBeVisible();
    expect(within(list).getByText("All 59 done")).toBeVisible();
    expect(within(list).getByText("All 13 done")).toBeVisible();
  });

  it("the first day has flashcards only", async () => {
    const { list } = await openList(await viewOf("first"), /10 to practice today/);
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("10 new words")).toBeVisible();
  });

  it("a day in rounds has a row for each", async () => {
    const services = demo({ day: "normal" });
    await services.saveSettings({ mixRounds: true });
    const { list } = await openList((await services.today())!, /72 to practice today/);
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((r) => r.textContent),
    ).toEqual([
      "120 flashcards and 4 sentencesAbout 7 minutes",
      "220 flashcards and 3 sentencesAbout 6 minutes",
      "319 flashcards and 6 grammar exercisesAbout 8 minutes",
    ]);
  });
});
