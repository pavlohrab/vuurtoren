/** What the day's count opens: the steps of the day, and its cards as flashcards. */
import { screen, within } from "@testing-library/react";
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
const flashcards = { name: "Review the cards as flashcards" };

describe("the day's list", () => {
  it("opens under the count, which keeps the focus and says so, and closes again", async () => {
    const { count, list } = await openList(await viewOf("normal"), /40 to practice today/);
    expect(count).toHaveFocus();
    expect(count).toHaveAttribute("aria-expanded", "true");
    expect(list).not.toHaveAttribute("inert");
    await userEvent.click(count);
    expect(count).toHaveFocus();
    expect(count).toHaveAttribute("aria-expanded", "false");
    // Closed, nothing in it takes a Tab or is read out.
    expect(list).toHaveAttribute("inert");
  });

  it("a day not begun: the lessons, the steps, and the cards as flashcards", async () => {
    const { list } = await openList(await viewOf("normal"), /40 to practice today/);
    expect(within(list).getByText("4 lessons, about 20 minutes")).toBeVisible();
    const [words, grammar] = within(list).getAllByRole("listitem");
    expect(words).toHaveTextContent("Your words");
    expect(within(words!).getByText("22 cards and 10 new words, 3 lessons")).toBeVisible();
    expect(grammar).toHaveTextContent("Separable verbs");
    expect(within(grammar!).getByText("Grammar, 8 exercises, 1 lesson")).toBeVisible();
    const href = within(list).getByRole("link", flashcards).getAttribute("href");
    expect(href).toBe("/review?from=today");
  });

  it("halfway: what is left, and a tick on the step that is done", async () => {
    const { list } = await openList(await viewOf("half"), /22 of 40 done/);
    expect(within(list).getByText("2 lessons left")).toBeVisible();
    const [words, grammar] = within(list).getAllByRole("listitem");
    expect(within(words!).getByText("14 of 32 done, 2 lessons")).toBeVisible();
    expect(within(grammar!).getByText("8 of 8 exercises done")).toBeVisible();
    expect(grammar!.querySelector("svg")).toBeTruthy();
    expect(words!.querySelector("svg")).toBeNull();
  });

  it("a done day: every step done, and no cards to review", async () => {
    const { list } = await openList(await viewOf("done"), /40 of 40 done/);
    expect(within(list).getByText("4 lessons, 20 minutes")).toBeVisible();
    expect(within(list).getByText("All 32 done")).toBeVisible();
    expect(within(list).queryByRole("link", flashcards)).toBeNull();
  });

  it("a day of only new words has no cards to review", async () => {
    const { list } = await openList(await viewOf("first"), /10 to practice today/);
    expect(within(list).getByText("10 new words, 1 lesson")).toBeVisible();
    expect(within(list).queryByRole("link", flashcards)).toBeNull();
  });

  it("cards that no lesson can ask are left for Review", async () => {
    const view = { ...(await viewOf("half")), next: { review: 2 } };
    const { list } = await openList(view, /22 of 40 done/);
    expect(within(list).getByRole("link", flashcards)).toBeVisible();
  });
});
