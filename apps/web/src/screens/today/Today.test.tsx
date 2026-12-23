/** Today's page: the order of its parts, and when it reads the day again. */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TodayView } from "../../services/types.js";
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
      "Coast",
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
    const reading = await screen.findByRole("region", { name: "Continue reading" });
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
