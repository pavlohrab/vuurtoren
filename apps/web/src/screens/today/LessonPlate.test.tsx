/** The lesson card in each of its states. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TodayView } from "../../services/types.js";
import { NEW_TEXTS } from "../../texts050.js";
import { Beam } from "./Beam.js";
import { demo, partOf, renderApp, viewOf } from "./testKit.js";

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

/** The page with this answer of today(). */
function show(view: TodayView, more: Partial<ReturnType<typeof demo>> = {}) {
  return renderApp("/", { ...demo({ day: "normal" }), today: async () => view, ...more });
}
const card = (name: string) => screen.findByRole("region", { name });

/** The view of a demo day after its first `n` flashcards. */
async function after(n: number, day: "normal" | "first" = "normal", mixRounds = false) {
  const services = demo({ day });
  await services.saveSettings({ mixRounds });
  const { cards } = await services.reviewQueue();
  for (const c of cards.slice(0, n)) {
    await services.answerReview(c.cardId, 3, 1000);
    // The second Good of a new word ends its learning steps.
    if (c.returns?.[3]) await services.answerReview(c.cardId, 3, 1000);
  }
  return services;
}

describe("the card of the day", () => {
  const goesTo = (plate: HTMLElement) => {
    // One way on, with the same name on every kind of day.
    const links = within(plate).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Continue"]);
    return links[0]!.getAttribute("href");
  };

  it("before: the flashcards, how long they take and what they are", async () => {
    renderApp("/", demo({ day: "normal" }));
    const plate = await card("Flashcards");
    expect(within(plate).getByText("About 12 minutes")).toBeVisible();
    expect(within(plate).getByText("49 cards that are due and 10 new words")).toBeVisible();
    expect(plate).toHaveTextContent("72 to practice today");
    expect(goesTo(plate)).toBe("/review?from=today");
  });

  it("in the middle: what is left of them", async () => {
    renderApp("/", await after(24));
    const plate = await card("Flashcards");
    expect(within(plate).getByText("About 7 minutes left")).toBeVisible();
    expect(within(plate).getByText("25 cards that are due and 10 new words")).toBeVisible();
    expect(within(plate).getByRole("button", { name: "24 of 72 done" })).toBeVisible();
    expect(goesTo(plate)).toBe("/review?from=today");
  });

  it("after: the lesson", async () => {
    renderApp("/", await after(59));
    const plate = await card("Lesson");
    expect(within(plate).getByText("About 9 minutes")).toBeVisible();
    expect(within(plate).getByText("7 sentences and 6 grammar exercises")).toBeVisible();
    expect(goesTo(plate)).toBe("/lesson?from=today");
  });

  it("a lesson that was left: where you stopped", async () => {
    const view = (await (await after(59)).today())!;
    const lesson = { ...view.parts[1]!, done: 5, secondsLeft: 320 };
    show({
      ...view,
      parts: [view.parts[0]!, lesson],
      next: { index: 2, of: 2, left: 8, done: 5 },
    });
    const plate = await card("Lesson");
    expect(within(plate).getByText("About 5 minutes left")).toBeVisible();
    expect(within(plate).getByText("You stopped after 5 of 13")).toBeVisible();
    expect(goesTo(plate)).toBe("/lesson?from=today");
  });

  it("how many words wait stands nowhere on the page", async () => {
    const view = await viewOf("normal");
    show({ ...view, plan: { ...view.plan, spread: 187 } });
    await card("Flashcards");
    await userEvent.click(screen.getByRole("button", { name: "72 to practice today" }));
    expect(document.body).not.toHaveTextContent("187");
  });

  it("on the first day ten new words, by their level", async () => {
    renderApp("/", demo({ day: "first" }));
    expect(await screen.findByText("10 new words from A1")).toBeVisible();
    expect(screen.getByText("On your way to A1")).toBeVisible();
  });

  it("on a day back it says how long you were away, above the button", async () => {
    const view = await viewOf("normal");
    show({ ...view, plan: { ...view.plan, away: { days: 16 } } });
    const plate = await card("Flashcards");
    const line = within(plate).getByText(/^You were away for 16 days\./);
    const start = within(plate).getByRole("link", { name: "Continue" });
    expect(line.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("with rounds: what the round holds, then its exercises, then the next round", async () => {
    const services = await after(0, "normal", true);
    const { cards } = await services.reviewQueue();
    const { hideAndShow } = renderApp("/", services);
    let plate = await card("Flashcards");
    expect(within(plate).getByText("20 flashcards and 4 sentences")).toBeVisible();
    expect(within(plate).getByText("About 7 minutes")).toBeVisible();
    expect(goesTo(plate)).toBe("/review?from=today");
    for (const c of cards.slice(0, 20)) await services.answerReview(c.cardId, 3, 1000);
    await hideAndShow();
    plate = await card("Lesson");
    expect(within(plate).getByText("4 sentences")).toBeVisible();
    expect(goesTo(plate)).toBe("/lesson?from=today");
    services.finishDayLesson!(2);
    await hideAndShow();
    plate = await card("Flashcards");
    expect(within(plate).getByText("20 flashcards and 3 sentences")).toBeVisible();
  });
});

describe("while the numbers are counted", () => {
  it("shows what is known, no number, and reads again when they are there", async () => {
    const known = await viewOf("normal");
    const counting: TodayView = {
      ...known,
      counting: true,
      holds: [known.holds[0]!, null],
    };
    let ready = () => {};
    const counted = new Promise<void>((done) => (ready = done));
    let view = counting;
    const today = vi.fn(async () => view);
    renderApp("/", { ...demo({ day: "normal" }), today, todayCounted: () => counted });
    const plate = await card("Flashcards");
    expect(within(plate).getByText("49 cards that are due and 10 new words")).toBeVisible();
    expect(within(plate).getByRole("link", { name: "Continue" })).toBeVisible();
    expect(plate).not.toHaveTextContent(/About|to practice today|done/);
    view = known;
    ready();
    expect(await screen.findByText("About 12 minutes")).toBeVisible();
    expect(screen.getByRole("button", { name: "72 to practice today" })).toBeVisible();
  });

  it("one wait can be too few: it asks until nothing is counted, also after the same answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const known = await viewOf("normal");
    const todayCounted = vi.fn(async () => {});
    const today = async () => ({ ...known, counting: todayCounted.mock.calls.length < 3 });
    renderApp("/", { ...demo({ day: "normal" }), today, todayCounted });
    await card("Flashcards");
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(screen.getByText("About 12 minutes")).toBeVisible();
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
    await card("Flashcards");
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
    expect(await screen.findByRole("link", { name: "Continue" })).toBeVisible();
    view = asks;
    await app.hideAndShow();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("link", { name: "Continue" })).toBeVisible();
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
    expect(await screen.findByRole("link", { name: "Continue" })).toBeVisible();
  });
});

describe("Continue on a card that is being read again", () => {
  /** Today with a card that is old: from now on the day is read with `read`. */
  const afterCards = async () => (await (await after(59)).today())!;
  async function oldCard(read: () => Promise<TodayView | null>) {
    const known = await viewOf("normal");
    let now: () => Promise<TodayView | null> = async () => known;
    const app = renderApp("/", { ...demo({ day: "normal" }), today: () => now() });
    const start = await screen.findByRole("link", { name: "Continue" });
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

  it("waits for the new card, says so on the button, and opens what that one says, once", async () => {
    const day = held();
    const { history, start, at } = await oldCard(day.read);
    const push = vi.spyOn(history, "push");
    fireEvent.click(start);
    expect(start).toHaveAttribute("aria-busy", "true");
    expect(start.querySelector(".k-spinner")).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(start);
    await pause(100);
    expect(at()).toBe("/");
    day.done(await afterCards());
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
    const start = await screen.findByRole("link", { name: "Continue" });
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
    await waitFor(() => expect(at()).toBe("/review"));
  });

  it("goes on after 2 s when the read hangs", async () => {
    const { start, at } = await oldCard(held().read);
    fireEvent.click(start);
    await pause(1700);
    expect(at()).toBe("/");
    await waitFor(() => expect(at()).toBe("/review"), { timeout: 1500 });
  });

  it("stays on Today when the day turns out to be done", async () => {
    const day = held();
    const { start, at } = await oldCard(day.read);
    fireEvent.click(start);
    day.done(await viewOf("done"));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Continue" })).toBeNull());
    await pause(50);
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

  it("a card that is not old opens its flashcards at once", async () => {
    const today = vi.fn(async () => await viewOf("normal"));
    const { history } = renderApp("/", { ...demo({ day: "normal" }), today });
    const start = await screen.findByRole("link", { name: "Continue" });
    const reads = today.mock.calls.length;
    // What opens can read the day for its own end, so the reads are counted as it opens.
    let atOpen: number | null = null;
    history.subscribe(() => (atOpen ??= today.mock.calls.length));
    fireEvent.click(start);
    expect(start).not.toHaveAttribute("aria-busy");
    await waitFor(() => expect(history.location.pathname).toBe("/review"));
    expect(atOpen).toBe(reads);
  });
});

describe("the beam", () => {
  const fills = () =>
    [...document.querySelectorAll<HTMLElement>(".td-beam-fill")].map((f) =>
      f.style.getPropertyValue("--f"),
    );
  const pieces = () =>
    [...document.querySelectorAll<HTMLElement>(".td-beam-seg")].map((s) => [
      Number(s.style.flexGrow),
      s.style.marginLeft,
    ]);
  const day = (cards = 0, lesson = 0) => [partOf("cards", 59, cards), partOf("lesson", 13, lesson)];

  it("has a segment for each part, as wide as its seconds", () => {
    render(<Beam parts={day()} />);
    expect(pieces()).toEqual([
      [59 * 12, "0px"],
      [13 * 40, "7px"],
    ]);
    expect(document.querySelector(".td-beam")).toHaveAttribute("aria-hidden", "true");
  });
  it("20 of 59 flashcards fill a third of the first", () => {
    render(<Beam parts={day(20)} />);
    expect(fills().map((f) => Number(f).toFixed(2))).toEqual(["0.34", "0.00"]);
    expect(document.querySelector(".td-beam-cone")).not.toBeNull();
  });
  it("the light ends where the lesson was left", () => {
    render(<Beam parts={day(59, 6)} />);
    expect(fills().map((f) => Number(f).toFixed(2))).toEqual(["1.00", "0.46"]);
    // One gap of 7, and 708 and 6 of 13 times 520 of 1228 seconds: calc(33px + (100% - 57px) * s).
    const share = (708 + 240) / 1228;
    const width = document.querySelector<HTMLElement>(".td-beam-cone")!.style.width;
    expect(Number(/([\d.]+)%/.exec(width)![1])).toBeCloseTo(100 * share, 1);
  });
  it("lessons after each other stand closer than the flashcards and a lesson", () => {
    render(<Beam parts={[...day(), partOf("lesson", 8)]} />);
    expect(pieces().map(([, gap]) => gap)).toEqual(["0px", "7px", "3px"]);
  });
  it("one flashcard on a long day still has a segment to see", () => {
    render(<Beam parts={[partOf("cards", 1), partOf("lesson", 47)]} />);
    const [[card], [lesson]] = pieces() as [[number], [number]];
    expect(card / (card + lesson)).toBeCloseTo(0.04, 2);
  });
  it("has one segment for a round, and its flashcards and sentences fill it together", () => {
    const parts = [
      partOf("cards", 20, 20, { round: 1 }),
      partOf("lesson", 4, 1, { round: 1 }),
      partOf("cards", 20, 0, { round: 2 }),
      partOf("lesson", 3, 0, { round: 2 }),
    ];
    render(<Beam parts={parts} />);
    expect(pieces()).toEqual([
      [400, "0px"],
      [360, "3px"],
    ]);
    expect(fills()).toEqual(["0.875", "0"]);
  });
  it("is one segment while the day is read, and that one stays", () => {
    const { rerender } = render(<Beam parts={[]} />);
    const [first] = document.querySelectorAll(".td-beam-seg");
    expect(fills()).toEqual(["0"]);
    rerender(<Beam parts={day()} />);
    expect(document.querySelectorAll(".td-beam-seg")).toHaveLength(2);
    expect(document.querySelector(".td-beam-seg")).toBe(first);
  });
  it("the card gives the beam the parts of today()", async () => {
    show({ ...(await viewOf("normal")), parts: [partOf("cards", 10), partOf("lesson", 9)] });
    await card("Flashcards");
    expect(pieces().map(([grow]) => grow)).toEqual([120, 360]);
  });
  it("has no light before the first answer", () => {
    render(<Beam parts={day()} />);
    expect(document.querySelector(".td-beam-cone")).toBeNull();
    expect(document.querySelector(".td-lh-fire")).toBeNull();
  });
});
