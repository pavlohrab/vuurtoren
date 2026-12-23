/** The lesson card in each of its states. */
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TodayView } from "../../services/types.js";
import { Beam } from "./Beam.js";
import { demo, renderApp, viewOf } from "./testKit.js";

afterEach(() => localStorage.clear());

/** The page with this answer of today(). */
function show(view: TodayView, more: Partial<ReturnType<typeof demo>> = {}) {
  return renderApp("/", { ...demo({ day: "normal" }), today: async () => view, ...more });
}
const card = (name: string) => screen.findByRole("region", { name });

describe("the lesson card", () => {
  it("the day's lesson, how long it takes and what it holds", async () => {
    renderApp("/", demo({ day: "normal" }));
    const plate = await card((await viewOf("normal")).stepNames[0]!);
    expect(plate).toHaveTextContent("Lesson 1 of 4, about 5 minutes");
    expect(plate).toHaveTextContent("10 cards that are due");
    expect(plate).toHaveTextContent("40 to practice today");
    expect(within(plate).getByRole("link", { name: "Start lesson" })).toHaveAttribute(
      "href",
      "/lesson?from=today",
    );
  });

  it("halfway: where you stopped, and Go on", async () => {
    const half = await viewOf("half");
    show({ ...half, next: { index: 1, of: 4, left: 4, done: 6 } });
    expect(await screen.findByText("You stopped after 6 of 10")).toBeVisible();
    expect(screen.getByText("Lesson 1 of 4, about 2 minutes left")).toBeVisible();
    expect(screen.getByRole("link", { name: "Go on" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
  });

  it("a grammar lesson has the topic's name, and its line a capital", async () => {
    const view = await viewOf("normal");
    show({ ...view, next: { index: 2, of: 4, left: 8, done: 0 } });
    const plate = await card(view.stepNames[1]!);
    expect(within(plate).getByText("8 grammar exercises")).toBeVisible();
  });

  it("on the first day the line of ten new words", async () => {
    renderApp("/", demo({ day: "first" }));
    expect(await screen.findByText("10 new words from A1")).toBeVisible();
    expect(screen.getByText("On your way to A1")).toBeVisible();
  });

  it("only cards for Review are left: the button opens Review", async () => {
    const view = await viewOf("half");
    show({ ...view, next: { review: 3 } });
    const plate = await card("Review");
    expect(within(plate).getByText("3 cards that are due")).toBeVisible();
    expect(within(plate).getByRole("link", { name: "Start" })).toHaveAttribute(
      "href",
      "/review?from=today",
    );
    expect(within(plate).queryByText(/Lesson \d/)).toBeNull();
  });
});

describe("while the numbers are counted", () => {
  it("shows what is known, no number, and reads again when they are there", async () => {
    const known = await viewOf("normal");
    const counting: TodayView = {
      ...known,
      counting: true,
      holds: [known.holds[0]!, null, known.holds[2]!, known.holds[3]!],
    };
    let ready = () => {};
    const counted = new Promise<void>((done) => (ready = done));
    let view = counting;
    const today = vi.fn(async () => view);
    renderApp("/", { ...demo({ day: "normal" }), today, todayCounted: () => counted });
    const plate = await card("Your words");
    expect(within(plate).getByText("10 cards that are due")).toBeVisible();
    expect(within(plate).getByRole("link", { name: "Start lesson" })).toBeVisible();
    expect(plate).not.toHaveTextContent(/about|to practice today|done/);
    view = known;
    ready();
    expect(await screen.findByText("Lesson 1 of 4, about 5 minutes")).toBeVisible();
    expect(screen.getByRole("button", { name: "40 to practice today" })).toBeVisible();
  });

  it("an empty list that is still counted is not a day with nothing to do", async () => {
    const none = await viewOf("none");
    const known = await viewOf("normal");
    let ready = () => {};
    const counted = new Promise<void>((done) => (ready = done));
    let view: TodayView = { ...none, counting: true, next: null };
    renderApp("/", {
      ...demo({ day: "normal" }),
      today: async () => view,
      todayCounted: () => counted,
    });
    await waitFor(() => expect(document.querySelector('.td-plate[aria-busy="true"]')).toBeTruthy());
    expect(screen.queryByText(/No exercises|Done for today/)).toBeNull();
    view = known;
    ready();
    expect(await screen.findByRole("link", { name: "Start lesson" })).toBeVisible();
  });
});

describe("the beam", () => {
  const fills = () =>
    [...document.querySelectorAll<HTMLElement>(".td-beam-fill")].map((f) =>
      f.style.getPropertyValue("--f"),
    );
  it("has a segment for each lesson, lit as far as the day is done", () => {
    render(<Beam lessons={4} done={2.5} lit />);
    expect(fills()).toEqual(["1", "1", "0.5", "0"]);
    expect(document.querySelector(".td-beam")).toHaveAttribute("aria-hidden", "true");
    expect(document.querySelector(".td-beam-cone")).not.toBeNull();
  });
  it("has no light before the first answer", () => {
    render(<Beam lessons={4} done={0} lit={false} />);
    expect(document.querySelector(".td-beam-cone")).toBeNull();
    expect(document.querySelector(".td-lh-fire")).toBeNull();
  });
});
