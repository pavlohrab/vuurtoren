/** The lesson card in each of its states. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TodayView } from "../../services/types.js";
import { NEW_TEXTS } from "../../texts050.js";
import { Beam } from "./Beam.js";
import { demo, renderApp, viewOf } from "./testKit.js";

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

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

  it("the second grammar lesson of a day has the name of its own topic", async () => {
    const view = await viewOf("normal");
    const steps = [...view.plan.steps, { ...view.plan.steps[1]!, topic: "inversion" }];
    show({
      ...view,
      plan: { ...view.plan, steps },
      stepNames: [...view.stepNames, "Inversion"],
      holds: [view.holds[0]!, view.holds[1]!, view.holds[2]!, { ...view.holds[1]!, grammar: 6 }],
      lessonSteps: [0, 1, 0, 2],
      next: { index: 4, of: 4, left: 6, done: 0 },
    });
    expect(within(await card("Inversion")).getByText("6 grammar exercises")).toBeVisible();
  });

  it("on the first day the line of ten new words", async () => {
    renderApp("/", demo({ day: "first" }));
    expect(await screen.findByText("10 new words from A1")).toBeVisible();
    expect(screen.getByText("On your way to A1")).toBeVisible();
  });

  it("on a day back it says how long you were away, above the button", async () => {
    const view = await viewOf("normal");
    show({ ...view, plan: { ...view.plan, away: { days: 16 } } });
    const plate = await card(view.stepNames[0]!);
    const line = within(plate).getByText(/^You were away for 16 days\./);
    const start = within(plate).getByRole("link", { name: "Start lesson" });
    expect(line.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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

  it("one wait can be too few: it asks until nothing is counted, also after the same answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const known = await viewOf("normal");
    const todayCounted = vi.fn(async () => {});
    const today = async () => ({ ...known, counting: todayCounted.mock.calls.length < 3 });
    renderApp("/", { ...demo({ day: "normal" }), today, todayCounted });
    await card("Your words");
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(screen.getByText("Lesson 1 of 4, about 5 minutes")).toBeVisible();
    expect(todayCounted).toHaveBeenCalledTimes(3);
  });

  it("numbers that never come are not asked for without an end, and again at the next show", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const known = await viewOf("normal");
    let look = 0;
    // Each look differs, as on a day whose minutes go on.
    const today = async () => ({ ...known, counting: true, spentMinutes: look++ });
    const todayCounted = vi.fn(async () => {});
    const app = renderApp("/", { ...demo({ day: "normal" }), today, todayCounted });
    await card("Your words");
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    const asked = todayCounted.mock.calls.length;
    expect(asked).toBeGreaterThan(2);
    expect(asked).toBeLessThan(10);
    await act(() => vi.advanceTimersByTimeAsync(600_000));
    expect(todayCounted).toHaveBeenCalledTimes(asked);
    await app.hideAndShow();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(todayCounted.mock.calls.length).toBeGreaterThan(asked);
  });

  it("nothing to open while the server still says what the last words mean: not done, not empty", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const known = await viewOf("half");
    const asks: TodayView = { ...known, next: null };
    expect([asks.progress.finished, asks.counting]).toEqual([false, false]);
    let view = asks;
    const today = vi.fn(async () => view);
    const app = renderApp("/", { ...demo({ day: "half" }), today });
    const quiet = () => expect(screen.queryByText(/No exercises|Done for today/)).toBeNull();
    // A first look: the card loads. It is read again a few times, and then the page says so.
    await waitFor(() => expect(today).toHaveBeenCalled());
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(screen.getByText(NEW_TEXTS.todayFailed)).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    quiet();
    const looks = today.mock.calls.length;
    expect(looks).toBeGreaterThan(2);
    expect(looks).toBeLessThan(12);
    await act(() => vi.advanceTimersByTimeAsync(600_000));
    expect(today).toHaveBeenCalledTimes(looks);
    // The next show has a lesson, and that stays when the answer is open again.
    view = known;
    await app.hideAndShow();
    expect(await screen.findByRole("link", { name: "Go on" })).toBeVisible();
    view = asks;
    await app.hideAndShow();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("link", { name: "Go on" })).toBeVisible();
    quiet();
    // The server has answered: the day is done.
    view = await viewOf("done");
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.getByText("Done for today")).toBeVisible();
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

describe("Start on a card that is being read again", () => {
  /** Today with a card that is old: from now on the day is read with `read`. */
  async function oldCard(read: () => Promise<TodayView | null>) {
    const known = await viewOf("normal");
    let now: () => Promise<TodayView | null> = async () => known;
    const app = renderApp("/", { ...demo({ day: "normal" }), today: () => now() });
    const start = await screen.findByRole("link", { name: "Start lesson" });
    now = read;
    await app.hideAndShow();
    return { ...app, known, start, at: () => app.history.location.pathname };
  }
  /** A read that takes until `done`. */
  function held() {
    let done!: (view: TodayView | null) => void;
    const view = new Promise<TodayView | null>((r) => (done = r));
    return { read: () => view, done };
  }
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("waits for the new card, says so on the button, and opens one lesson", async () => {
    const day = held();
    const { history, known, start, at } = await oldCard(day.read);
    const push = vi.spyOn(history, "push");
    fireEvent.click(start);
    expect(start).toHaveAttribute("aria-busy", "true");
    expect(start.querySelector(".k-spinner")).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(start);
    await pause(100);
    expect(at()).toBe("/");
    day.done({ ...known, next: { index: 2, of: 4, left: 8, done: 0 } });
    await waitFor(() => expect(at()).toBe("/lesson"));
    expect(push).toHaveBeenCalledOnce();
  });

  it("a sync during the read: the lesson of the new day, not of the old one", async () => {
    const known = await viewOf("normal");
    const [first, second] = [held(), held()];
    let now: () => Promise<TodayView | null> = async () => known;
    // Writes the day down as old and cancels the read, as a sync does.
    let sync = () => {};
    const autoSync = vi.fn(() => new Promise<boolean>((r) => (sync = () => r(true))));
    const { history, hideAndShow } = renderApp("/", {
      ...demo({ day: "normal" }),
      today: () => now(),
      autoSync,
    });
    const start = await screen.findByRole("link", { name: "Start lesson" });
    now = first.read;
    await hideAndShow();
    fireEvent.click(start);
    now = second.read;
    await act(async () => sync());
    await pause(50);
    expect(history.location.pathname).toBe("/");
    expect(start).toHaveAttribute("aria-busy", "true");
    second.done(await viewOf("done"));
    expect(await screen.findByText("Done for today")).toBeVisible();
    await pause(50);
    expect(history.location.pathname).toBe("/");
  });

  it("goes on when the read fails", async () => {
    const { start, at } = await oldCard(async () => {
      throw new Error("no");
    });
    fireEvent.click(start);
    await waitFor(() => expect(at()).toBe("/lesson"));
  });

  it("goes on after 2 s when the read hangs", async () => {
    const { start, at } = await oldCard(held().read);
    fireEvent.click(start);
    await pause(1700);
    expect(at()).toBe("/");
    await waitFor(() => expect(at()).toBe("/lesson"), { timeout: 1500 });
  });

  it("stays on Today when the day turns out to be done", async () => {
    const day = held();
    const { start, at } = await oldCard(day.read);
    fireEvent.click(start);
    day.done(await viewOf("done"));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull());
    await pause(50);
    expect(at()).toBe("/");
  });

  it("stays on Today, ready again, when only Review is left", async () => {
    const day = held();
    const { known, start, at } = await oldCard(day.read);
    fireEvent.click(start);
    day.done({ ...known, next: { review: 3 } });
    expect(await screen.findByRole("link", { name: "Start" })).not.toHaveAttribute("aria-busy");
    expect(at()).toBe("/");
  });

  it("opens nothing once the learner went to another page", async () => {
    const day = held();
    const { history, known, start, at } = await oldCard(day.read);
    fireEvent.click(start);
    act(() => history.push("/words"));
    await waitFor(() => expect(start).not.toBeInTheDocument());
    day.done(known);
    await pause(50);
    expect(at()).toBe("/words");
  });

  it("a card that is not old opens its lesson at once", async () => {
    const today = vi.fn(async () => await viewOf("normal"));
    const { history } = renderApp("/", { ...demo({ day: "normal" }), today });
    const start = await screen.findByRole("link", { name: "Start lesson" });
    const reads = today.mock.calls.length;
    // The lesson reads the day for its own end, so the reads are counted as it opens.
    let atOpen: number | null = null;
    history.subscribe(() => (atOpen ??= today.mock.calls.length));
    fireEvent.click(start);
    expect(start).not.toHaveAttribute("aria-busy");
    await waitFor(() => expect(history.location.pathname).toBe("/lesson"));
    expect(atOpen).toBe(reads);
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
  const held = (n: number, grammar = false) => ({
    cards: grammar ? 0 : n,
    newWords: 0,
    exercises: 0,
    checks: 0,
    grammar: grammar ? n : 0,
    from: null,
  });
  const pieces = () =>
    [...document.querySelectorAll<HTMLElement>(".td-beam-seg")].map((s) => [
      s.style.flexGrow,
      s.style.marginLeft,
    ]);
  it("a piece is as long as its lesson, with more room before another step", () => {
    render(<Beam lessons={3} done={1.5} lit holds={[held(10), held(2), held(8, true)]} />);
    // As in the mock: a lesson is never shorter than three items.
    expect(pieces()).toEqual([
      ["10", "0px"],
      ["3", "3px"],
      ["8", "7px"],
    ]);
    // The cone ends where the light of the pieces ends: one gap, and 11.5 of 21. That is
    // calc(29px + (100% - 60px) * 0.5476).
    expect(document.querySelector<HTMLElement>(".td-beam-cone")!.style.width).toBe(
      "calc(54.76% - 3.856px)",
    );
  });
  it("two topics after each other are two steps", () => {
    const holds = [held(10), held(5, true), held(6, true)];
    render(<Beam lessons={3} done={0} lit holds={holds} steps={[0, 1, 2]} />);
    expect(pieces().map(([, gap]) => gap)).toEqual(["0px", "7px", "7px"]);
  });
  it("while a size is not known the pieces are equal, and they are the same pieces after", () => {
    const beam = (last: ReturnType<typeof held> | null) => (
      <Beam lessons={2} done={0} lit={false} holds={[held(10), last]} />
    );
    const { rerender } = render(beam(null));
    expect(pieces().map(([grow]) => grow)).toEqual(["1", "1"]);
    const before = [...document.querySelectorAll(".td-beam-seg")];
    rerender(beam(held(5)));
    expect(pieces().map(([grow]) => grow)).toEqual(["10", "5"]);
    expect([...document.querySelectorAll(".td-beam-seg")]).toEqual(before);
  });
  it("the card gives the beam the sizes of today()", async () => {
    const view = await viewOf("normal");
    show({ ...view, holds: [held(10), held(9), held(5), held(8, true)] });
    await card("Your words");
    expect(pieces().map(([grow]) => grow)).toEqual(["10", "9", "5", "8"]);
  });
  it("has no light before the first answer", () => {
    render(<Beam lessons={4} done={0} lit={false} />);
    expect(document.querySelector(".td-beam-cone")).toBeNull();
    expect(document.querySelector(".td-lh-fire")).toBeNull();
  });
});
