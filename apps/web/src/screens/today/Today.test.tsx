/** Today's page: the order of its parts, and when it reads the day again. */
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TodayView } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { NEW_TEXTS } from "../../texts050.js";
import { sectionsOf } from "./Today.js";
import { demo, renderApp, viewOf } from "./testKit.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const start = () => screen.findByRole("link", { name: "Start lesson" });

describe("the order of the page", () => {
  let view: TodayView;
  beforeEach(async () => void (view = await viewOf("normal")));

  it("the lesson, then reading, the coast and Optional", () => {
    expect(sectionsOf("lesson", view, false)).toEqual([
      "TodayNotes",
      "LessonPlate",
      "ContinueReading",
      "Coast",
      "DailyPart",
      "Optional",
    ]);
  });
  it("reading stands first after two weeks of only reading", () => {
    const names = sectionsOf("reading", view, false);
    expect(names.indexOf("ContinueReading")).toBeLessThan(names.indexOf("LessonPlate"));
  });
  it("words in Anki: no lesson", () => {
    expect(sectionsOf("lesson", null, true)).toEqual([
      "TodayNotes",
      "ContinueReading",
      "MoveWords",
      "Coast",
      "DailyPart",
      "Optional",
    ]);
  });
  it("one card for each kind of day", async () => {
    const cardOf = (v: TodayView | null) => sectionsOf("lesson", v, false)[1];
    expect(cardOf(await viewOf("done"))).toBe("DoneCard");
    expect(cardOf(await viewOf("none"))).toBe("NothingToday");
    expect(cardOf(null)).toBe("SetupCard");
    expect(cardOf({ ...view, next: { review: 2 } })).toBe("LessonPlate");
  });
  it("still counting with nothing next is a card that waits", async () => {
    const none = { ...(await viewOf("none")), counting: true };
    expect(sectionsOf("lesson", none, false)[1]).toBe("LessonPlate");
  });
});

describe("the page", () => {
  it("has its name and the way you are on, and one filled button", async () => {
    renderApp("/", demo({ day: "normal" }));
    expect(await start()).toHaveClass("k-btn--primary");
    expect(screen.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    expect(screen.getByText("On your way to A2")).toBeVisible();
    const reading = await screen.findByRole("region", { name: "Next to read" });
    await within(reading).findByRole("link", { name: /^(Continue|Start reading)/ });
    expect(document.querySelectorAll("#content .k-btn--primary")).toHaveLength(1);
  });

  it("reading first: the book has the filled button, the lesson an outlined one", async () => {
    renderApp("/", { ...demo({ day: "normal" }), todayFirst: async () => "reading" });
    const lesson = await start();
    await waitFor(() => expect(lesson).toHaveClass("k-btn--secondary"));
    const go = await screen.findByRole("link", { name: /^(Continue|Start reading)/ });
    expect(go).toHaveClass("k-btn--primary");
    expect(go.compareDocumentPosition(lesson) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** The page's two cards, from the top. */
  const cards = () =>
    [...document.querySelectorAll(".td-plate, .td-reading")].map((c) =>
      c.matches(".td-plate") ? "lesson" : "reading",
    );
  /** todayFirst() that answers when the test says so. */
  function firstLater() {
    const say: ((first: "reading") => void)[] = [];
    return {
      todayFirst: () => new Promise<"reading">((done) => void say.push(done)),
      answer: () => act(async () => say.forEach((done) => done("reading"))),
    };
  }

  it("the cards never swap: an answer after the lesson showed is for the next visit", async () => {
    const { todayFirst, answer } = firstLater();
    const { history } = renderApp("/", { ...demo({ day: "normal" }), todayFirst });
    await start();
    expect(cards()).toEqual(["lesson", "reading"]);
    await answer();
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(cards()).toEqual(["lesson", "reading"]);
    expect(await start()).toHaveClass("k-btn--primary");
    act(() => history.push("/library"));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    act(() => history.push("/"));
    await start();
    expect(cards()).toEqual(["reading", "lesson"]);
  });

  it("no card has its words before the order is known", async () => {
    const { todayFirst, answer } = firstLater();
    const today = () => new Promise<never>(() => {});
    renderApp("/", { ...demo({ day: "normal" }), today, todayFirst });
    await waitFor(() => expect(document.querySelector(".td-reading [data-waiting]")).toBeTruthy());
    await act(() => new Promise((done) => setTimeout(done, 200)));
    expect(document.querySelector(".td-reading [data-waiting]")).toBeTruthy();
    await answer();
    await waitFor(() => expect(cards()).toEqual(["reading", "lesson"]));
    expect(await screen.findByRole("link", { name: /^(Continue|Start reading)/ })).toBeVisible();
  });

  it("Optional is a column of its own, last for a screen reader", async () => {
    layout("phone");
    renderApp("/", demo({ day: "normal" }));
    await start();
    const [main, side, ...more] = document.querySelector(".td-cols")!.children;
    expect(more).toEqual([]);
    // The lesson is over them, on the sheet with the title.
    const sheet = document.querySelector<HTMLElement>(".k-psheet-phone")!;
    expect(sheet).toContainElement(document.querySelector<HTMLElement>(".td-plate"));
    expect(sheet.compareDocumentPosition(main!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(main).toContainElement(document.querySelector<HTMLElement>(".td-reading"));
    const optional = await screen.findByRole("region", { name: "Optional" });
    expect([...side!.children]).toEqual([optional]);
  });

  it("does not wait for what is asked apart", async () => {
    const never = () => new Promise<never>(() => {});
    renderApp("/", {
      ...demo({ day: "normal" }),
      todayFirst: never,
      slips: never,
      todayShelf: never,
      weather: never,
      weekPostcard: never,
    });
    expect(await start()).toBeVisible();
  });

  it("words in Anki: reading, and no lesson", async () => {
    renderApp("/", demo({ mode: "connected" }));
    const go = await screen.findByRole("link", { name: /^(Continue|Start reading)/ });
    await waitFor(() => expect(go).toHaveClass("k-btn--primary"));
    expect(screen.queryByText(/to practice today|Start lesson/)).toBeNull();
    expect(document.querySelector(".td-plate")).toBeNull();
  });

  it("the review count fails: the lesson card stays", async () => {
    const reviewOverview = vi.fn(async () => Promise.reject(new Error("offline")));
    renderApp("/", { ...demo({ day: "normal" }), reviewOverview });
    await start();
    await waitFor(() => expect(reviewOverview).toHaveBeenCalled());
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(await start()).toBeVisible();
    expect(document.querySelector(".td-page [data-waiting]")).toBeNull();
  });

  const NONE_KEY = "vuurtoren.today.none";

  it("words in Anki at the last start: no lesson card while the day is read", async () => {
    const first = renderApp("/", demo({ mode: "connected" }));
    await waitFor(() => expect(localStorage.getItem(NONE_KEY)).toBe("1"));
    cleanup();
    const never = () => new Promise<never>(() => {});
    renderApp("/", { ...demo({ mode: "connected" }), today: never, reviewOverview: never });
    await screen.findByRole("region", { name: "Continue reading" });
    expect(document.querySelector(".td-plate")).toBeNull();
    expect(first.history).toBeDefined();
  });

  it("words in Anki at the last start: no lesson card while their mode is asked", async () => {
    localStorage.setItem(NONE_KEY, "1");
    const never = () => new Promise<never>(() => {});
    const services = { ...demo({ mode: "connected" }), reviewOverview: never, todayFirst: never };
    renderApp("/", services);
    await screen.findByRole("region", { name: "Continue reading" });
    // today() has answered that there is no list.
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(document.querySelector(".td-plate")).toBeNull();
    expect(screen.queryByText("Loading Today")).toBeNull();
  });

  it("asked before the profile is there, the next look says nothing about Anki", async () => {
    // The first opening: no profile yet, so no list, and the words count as Vuurtoren's own.
    const early = vi.fn(async () => null);
    renderApp("/", { ...demo({ day: "normal" }), today: early });
    await waitFor(() => expect(early).toHaveBeenCalled());
    await act(() => new Promise((done) => setTimeout(done, 50)));
    cleanup();
    // The profile has come; today() and the mode are still being read.
    const never = () => new Promise<never>(() => {});
    renderApp("/", { ...demo({ day: "normal" }), today: never, reviewOverview: never });
    await screen.findByRole("region", { name: "Continue reading" });
    expect(screen.queryByText(/Your words are in Anki/)).toBeNull();
  });

  it("a day with a list forgets that the last one had none", async () => {
    localStorage.setItem(NONE_KEY, "1");
    renderApp("/", demo({ day: "normal" }));
    await start();
    await waitFor(() => expect(localStorage.getItem(NONE_KEY)).toBeNull());
  });

  it("a slower order is waited for 400 ms, with both cards loading", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { todayFirst, answer } = firstLater();
    renderApp("/", { ...demo({ day: "normal" }), todayFirst });
    await screen.findByText("On your way to A2");
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
    expect(document.querySelector(".td-reading [data-waiting]")).toBeTruthy();
    await answer();
    await start();
    expect(cards()).toEqual(["reading", "lesson"]);
  });

  it("an order slower than 400 ms: the lesson first, and no swap", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { todayFirst, answer } = firstLater();
    renderApp("/", { ...demo({ day: "normal" }), todayFirst });
    await screen.findByText("On your way to A2");
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(cards()).toEqual(["lesson", "reading"]);
    await answer();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(cards()).toEqual(["lesson", "reading"]);
  });

  it("a finished lesson ends reading first: the old order does not come back", async () => {
    let order: "lesson" | "reading" = "reading";
    const todayFirst = vi.fn(async () => order);
    const app = renderApp("/", { ...demo({ day: "normal" }), todayFirst });
    await start();
    expect(cards()).toEqual(["reading", "lesson"]);
    act(() => app.history.push("/library"));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    order = "lesson";
    await app.hideAndShow();
    act(() => app.history.push("/"));
    await start();
    await waitFor(() => expect(cards()).toEqual(["lesson", "reading"]));
  });

  it("today() and the review count both fail: still the line and Try again", async () => {
    const fail = async () => Promise.reject(new Error("x"));
    renderApp("/", { ...demo({ day: "normal" }), today: fail, reviewOverview: fail });
    expect(await screen.findByText(NEW_TEXTS.todayFailed, {}, { timeout: 4000 })).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("today() fails: the line under the title comes from the route, and no bar stays", async () => {
    const fail = async () => Promise.reject(new Error("x"));
    renderApp("/", { ...demo({ day: "normal" }), today: fail });
    expect(await screen.findByText(NEW_TEXTS.todayFailed, {}, { timeout: 4000 })).toBeVisible();
    expect(await screen.findByText("On your way to A2")).toBeVisible();
    expect(document.querySelector(".k-pagehead .k-skeleton")).toBeNull();
  });

  it("today() and the route fail: no line under the title, and no bar", async () => {
    const fail = async () => Promise.reject(new Error("x"));
    renderApp("/", { ...demo({ day: "normal" }), today: fail, route: fail });
    expect(await screen.findByText(NEW_TEXTS.todayFailed, {}, { timeout: 4000 })).toBeVisible();
    await waitFor(() => expect(document.querySelector(".k-pagehead-line")).toBeNull(), {
      timeout: 4000,
    });
  });

  it("today() fails: the page says so and offers another try", async () => {
    let broken = true;
    const services = demo({ day: "normal" });
    renderApp("/", {
      ...services,
      today: async () => {
        if (broken) throw new Error("x");
        return services.today();
      },
    });
    expect(await screen.findByText(NEW_TEXTS.todayFailed)).toBeVisible();
    broken = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await start()).toBeVisible();
    expect(screen.queryByText(NEW_TEXTS.todayFailed)).toBeNull();
  });
});

describe("the day is read again", () => {
  const NOW = new Date(2026, 11, 23, 22);

  /** A done day whose next study day has a lesson. */
  async function overnight() {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    const done = await viewOf("done");
    const next = await viewOf("normal");
    const today = vi.fn(async () => (Date.now() < done.plan.dayEnd ? done : next));
    const app = renderApp("/", { ...demo({ day: "done" }), today });
    await screen.findByText("Done for today");
    await act(() => vi.advanceTimersByTimeAsync(100));
    return { ...app, today };
  }
  const NEXT_DAY = new Date(2026, 11, 24, 4, 1);

  it("a new day while the page is open: the numbers change at the next show", async () => {
    const app = await overnight();
    vi.setSystemTime(NEXT_DAY);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText("Done for today")).toBeVisible();
    await app.hideAndShow();
    expect(await start()).toBeVisible();
  });

  it("a window that stayed in view reads the new day when it gets the focus", async () => {
    const { today } = await overnight();
    const reads = today.mock.calls.length;
    act(() => void dispatchEvent(new Event("focus")));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(today).toHaveBeenCalledTimes(reads);
    vi.setSystemTime(NEXT_DAY);
    act(() => void dispatchEvent(new Event("focus")));
    expect(await start()).toBeVisible();
  });

  it("when the page is opened, and after a sync", async () => {
    let view = await viewOf("normal");
    const later = await viewOf("done");
    const { history } = renderApp("/", {
      ...demo({ day: "normal" }),
      today: async () => view,
      autoSync: async (why) => why === "focus",
    });
    await start();
    view = later;
    act(() => void dispatchEvent(new Event("focus")));
    expect(await screen.findByText("Done for today")).toBeVisible();
    act(() => history.push("/library"));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    view = await viewOf("normal");
    act(() => history.push("/"));
    expect(await start()).toBeVisible();
  });
});

describe("a day that stays unsure", () => {
  const unsureOf = async (): Promise<TodayView> => ({ ...(await viewOf("normal")), next: null });
  it("after the last look: the line with Try again, which shows the card loading", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = await unsureOf();
    renderApp("/", { ...demo({ day: "normal" }), today: async () => view });
    await screen.findByRole("heading", { level: 1, name: "Today" });
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(screen.queryByText(NEW_TEXTS.todayFailed)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(screen.getByText(NEW_TEXTS.todayFailed)).toBeVisible();
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.queryByText(NEW_TEXTS.todayFailed)).toBeNull();
    expect(screen.getByText("Loading Today")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(18000));
    expect(screen.getByText(NEW_TEXTS.todayFailed)).toBeVisible();
  });

  it("an open new day does not keep yesterday's card", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const old = await viewOf("normal");
    let view = old;
    const app = renderApp("/", { ...demo({ day: "normal" }), today: async () => view });
    await start();
    view = { ...old, next: null, plan: { ...old.plan, dayEnd: old.plan.dayEnd + 86_400_000 } };
    await app.hideAndShow();
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
  });
});

describe("a day marked old while the page was away", () => {
  it("shows the card loading, not the old lesson, until it is read", async () => {
    const view = await viewOf("normal");
    const later = await viewOf("done");
    let next: Promise<TodayView> = Promise.resolve(view);
    const app = renderApp("/", { ...demo({ day: "normal" }), today: () => next });
    await start();
    act(() => app.history.push("/library"));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    let say!: (v: TodayView) => void;
    next = new Promise((done) => (say = done));
    await app.hideAndShow();
    act(() => app.history.push("/"));
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
    await act(async () => say(later));
    expect(await screen.findByText("Done for today")).toBeVisible();
  });
  it("after a failed read, coming back shows the card loading, not the failed line", async () => {
    const view = await viewOf("normal");
    let next: () => Promise<TodayView> = async () => view;
    const app = renderApp("/", { ...demo({ day: "normal" }), today: () => next() });
    await start();
    next = async () => Promise.reject(new Error("x"));
    await app.hideAndShow();
    await act(() => new Promise((done) => setTimeout(done, 50)));
    act(() => app.history.push("/library"));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    next = () => new Promise<never>(() => {});
    act(() => app.history.push("/"));
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(screen.queryByText(NEW_TEXTS.todayFailed)).toBeNull();
    expect(screen.getByText("Loading Today")).toBeInTheDocument();
  });
});

describe("without a Dutch voice", () => {
  it("today() hears it, on every page that asks", async () => {
    const services = demo({ day: "normal" });
    const today = vi.spyOn(services, "today");
    renderApp("/", services);
    await start();
    for (const [opts] of today.mock.calls) expect(opts).toEqual({ noVoice: true });
  });

  it("a voice that comes later is told too", async () => {
    let voices: { lang: string }[] = [];
    const synth = Object.assign(new EventTarget(), { getVoices: () => voices, cancel: () => {} });
    vi.stubGlobal("speechSynthesis", synth);
    const services = demo({ day: "normal" });
    const today = vi.spyOn(services, "today");
    renderApp("/", services);
    await waitFor(() => expect(today).toHaveBeenLastCalledWith({ noVoice: true }), {
      timeout: 3000,
    });
    voices = [{ lang: "nl-NL" }];
    act(() => void synth.dispatchEvent(new Event("voiceschanged")));
    await waitFor(() => expect(today).toHaveBeenLastCalledWith({ noVoice: false }));
  });
});
