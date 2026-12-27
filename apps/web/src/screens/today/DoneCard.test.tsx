/** A finished day: more words that are due, then new words, then what comes tomorrow. */
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";
import type { AppServices } from "../../services/types.js";
import { noVoiceNow } from "../../practice/speech.js";
import { OPTIONS_KEY } from "../practiceOptions.js";
import { clearLesson } from "../practiceReturn.js";
import { demo, renderApp } from "./testKit.js";

beforeEach(() => {
  clearLesson();
  writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
});
afterEach(() => {
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
});

const DUE_10 = "Practice 10 more words that are due";
const NEW_10 = "Learn 10 more new words";
const TOMORROW = "Tomorrow: 31 words come back.";
const link = (name: string) => screen.findByRole("link", { name });
const card = () => document.querySelector<HTMLElement>(".td-plate")!;
/** A promise that the test settles. */
function later<T>() {
  let give!: (value: T) => void;
  const promise = new Promise<T>((done) => (give = done));
  return { promise, give: (value: T) => act(async () => give(value)) };
}

const realNow = performance.now.bind(performance);
let rested = 0;

/** Answers `n` exercises of the demo's lesson right: the right choice moves by one each time. */
async function answer(n: number, from = 0) {
  for (let i = from; i < from + n; i++) {
    await screen.findByRole("region", { name: "Exercise" });
    const before = document.querySelector(".practice-card")!.textContent;
    await userEvent.keyboard(String((i % 4) + 1));
    await screen.findByRole("button", { name: /^(Continue|Finish)/ });
    // The result rests for 400 ms before Enter goes on.
    rested += 401;
    vi.spyOn(performance, "now").mockImplementation(() => realNow() + rested);
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(document.querySelector(".practice-card")?.textContent).not.toBe(before),
    );
  }
}
/** Turns `n` flashcards and says Good, or fewer when the run ends. */
async function review(n: number) {
  for (let i = 0; i < n; i++) {
    await userEvent.click(await screen.findByRole("button", { name: /^Show answer/ }));
    await userEvent.keyboard("3");
  }
}
/** The end of a lesson takes no tap in its first moment. */
const endRested = () => act(() => new Promise((done) => setTimeout(done, 450)));
const backToToday = async () => {
  const back = await link("Back to Today");
  await endRested();
  await userEvent.click(back);
};

describe("the card of a finished day", () => {
  it("asks for its button while the card itself still waits", async () => {
    const services = demo({ day: "done" });
    services.todayFirst = () => new Promise(() => undefined);
    const asked = vi.spyOn(services, "moreDue");
    renderApp("/", services);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    expect(screen.queryByText("Done for today")).toBeNull();
    expect(await screen.findByText("Done for today")).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  describe("while the voices of the device are looked for", () => {
    afterEach(() => void vi.unstubAllGlobals());

    /** A done day whose question about due words is open, on a device that has said no voice yet. */
    async function looking() {
      let voices: { lang: string }[] = [];
      const synth = Object.assign(new EventTarget(), { getVoices: () => voices, cancel: () => {} });
      vi.stubGlobal("speechSynthesis", synth);
      const services = demo({ day: "clear" });
      const due = later<null>();
      const today = vi.spyOn(services, "today");
      const moreDue = vi.spyOn(services, "moreDue").mockReturnValue(due.promise);
      renderApp("/", services);
      await waitFor(() => expect(moreDue).toHaveBeenCalled());
      /** The device names its voices, and the page has done what follows from it. */
      const say = async (langs: string[]) => {
        voices = langs.map((lang) => ({ lang }));
        act(() => void synth.dispatchEvent(new Event("voiceschanged")));
        await waitFor(() => expect(noVoiceNow()).toBe(langs.length === 0));
        await act(() => new Promise((done) => setTimeout(done, 50)));
      };
      return { due, today, moreDue, say };
    }

    it("no voice: the day and its button are not asked for again", async () => {
      const { due, today, moreDue, say } = await looking();
      await say([]);
      expect(today).toHaveBeenCalledTimes(1);
      await due.give(null);
      expect(await link(NEW_10)).toBeVisible();
      expect(moreDue).toHaveBeenCalledTimes(1);
    });

    it("a voice that comes later: the day is read again at once, also while the button asks", async () => {
      const { due, today, moreDue, say } = await looking();
      await say([]);
      await say(["nl-NL"]);
      // The button's question has no answer yet.
      await waitFor(() => expect(today).toHaveBeenCalledTimes(2));
      expect(today).toHaveBeenLastCalledWith({ noVoice: false });
      await due.give(null);
      await waitFor(() => expect(moreDue).toHaveBeenCalledTimes(2));
      expect(await link(NEW_10)).toBeVisible();
    });
  });

  it("a day with a lesson asks for none of it", async () => {
    const services = demo();
    const asked = vi.spyOn(services, "moreDue");
    renderApp("/", services);
    await screen.findByRole("link", { name: "Continue" });
    expect(asked).not.toHaveBeenCalled();
  });

  it("due words first, with the real number and what it is good for", async () => {
    renderApp("/", demo({ day: "done" }));
    const more = await link(DUE_10);
    expect(more).toHaveClass("k-btn--secondary");
    expect(screen.getByText("Done for today")).toBeVisible();
    expect(screen.getByText("59 flashcards, 1 lesson, 20 minutes")).toBeVisible();
    expect(screen.getByText("This leaves fewer words for the next days.")).toBeVisible();
    expect(screen.queryByRole("link", { name: NEW_10 })).toBeNull();
    expect(screen.queryByText(/Tomorrow:/)).toBeNull();
  });

  it("one word left is one word", async () => {
    const services = demo({ day: "done" });
    const { refs } = (await services.moreDue())!;
    const moreDue = async () => ({ refs: refs.slice(0, 1), left: 4 });
    renderApp("/", { ...services, moreDue });
    expect(await link("Practice 1 more word that is due")).toBeVisible();
  });

  it("with nothing due left: new words, with their real number", async () => {
    const services = demo({ day: "clear" });
    const slips = vi.fn(services.slips);
    renderApp("/", { ...services, slips });
    expect(await link(NEW_10)).toHaveAttribute("href", "/review?more=new&from=today");
    expect(screen.queryByText("They come back in the next days.")).toBeNull();
    // No speech in this browser.
    expect(slips).toHaveBeenCalledWith("today", { noVoice: true });
    cleanup();
    const few = async () => {
      const all = await services.slips("today");
      return { ...all, more: { ...all.more!, keys: ["wind"] } };
    };
    renderApp("/", { ...services, slips: few });
    expect(await link("Learn 1 more new word")).toBeVisible();
  });

  it("new words begun today, or none left: what comes back tomorrow", async () => {
    renderApp("/", demo({ day: "added" }));
    expect(await screen.findByText(TOMORROW)).toBeVisible();
    expect(screen.queryByRole("link", { name: NEW_10 })).toBeNull();
    cleanup();
    const services = demo({ day: "clear" });
    const slips = async () => ({ ...(await services.slips("today")), more: null });
    const tomorrowDue = async () => ({ items: 1 });
    renderApp("/", { ...services, slips, tomorrowDue });
    expect(await screen.findByText("Tomorrow: 1 word comes back.")).toBeVisible();
  });

  it("in the first week the line for tomorrow stands under the card, and promises no story", async () => {
    renderApp("/", demo({ day: "firstdone" }));
    const line = await screen.findByText("Tomorrow: 8 words come back.");
    expect(card()).not.toContainElement(line);
    expect(await link(NEW_10)).toBeVisible();
  });

  it("the last look says that it is the first week, until it is read again", async () => {
    renderApp("/", demo({ day: "firstdone" }));
    await screen.findByText(/^Tomorrow: 8 words/);
    cleanup();
    const firstWeek = () => new Promise<never>(() => {});
    renderApp("/", { ...demo({ day: "firstdone" }), firstWeek });
    expect(await screen.findByText("Tomorrow: 8 words come back.")).toBeVisible();
  });

  it("in the first week the line is there once, also after the new words", async () => {
    const services = demo({ day: "firstdone" });
    const slips = async () => ({ ...(await services.slips("today")), more: null });
    renderApp("/", { ...services, slips });
    expect(await screen.findAllByText(/^Tomorrow: 8 words come back/)).toHaveLength(1);
  });

  it.each(["normal", "half", "done", "clear", "added", "first", "firstdone", "back"] as const)(
    "has one filled button at most on the day %s",
    async (day) => {
      const services = demo({ day });
      // The note about the lighthouse covers the page until it is read.
      await services.weatherNoteSeen();
      renderApp("/", services);
      await screen.findByRole("button", { name: /to practice today|done$/ });
      await screen.findByRole("link", { name: /^(Continue|Start) reading/ });
      expect(document.querySelectorAll("#content .k-btn--primary")).toHaveLength(1);
    },
  );
});

describe("a slow or a failing service", () => {
  it("the card shows at once, keeps the room, and nothing else is offered meanwhile", async () => {
    const services = demo({ day: "done" });
    const due = later<Awaited<ReturnType<AppServices["moreDue"]>>>();
    renderApp("/", { ...services, moreDue: () => due.promise });
    expect(await screen.findByText("Done for today")).toBeVisible();
    expect(screen.getByRole("button", { name: "72 of 72 done" })).toBeVisible();
    const room = card().querySelector(".td-more")!;
    expect(room).toBeTruthy();
    expect(within(card()).queryByRole("link")).toBeNull();
    await due.give(await services.moreDue());
    expect(room).toContainElement(await link(DUE_10));
  });

  it("due words that can't be read: tomorrow, and no new words", async () => {
    renderApp("/", { ...demo({ day: "done" }), moreDue: () => Promise.reject(new Error("no")) });
    expect(await screen.findByText(TOMORROW)).toBeVisible();
    expect(screen.queryByRole("link", { name: NEW_10 })).toBeNull();
  });

  it.each([
    ["done", DUE_10],
    ["clear", NEW_10],
  ] as const)("open over 4:00 (%s): a press reads the new day first", async (day, name) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const services = demo({ day });
      const today = vi.fn(services.today);
      const { history } = renderApp("/", { ...services, today });
      const offer = await link(name);
      vi.setSystemTime(Date.now() + 86_400_000);
      const reads = today.mock.calls.length;
      await userEvent.click(offer);
      await waitFor(() => expect(today.mock.calls.length).toBeGreaterThan(reads));
      expect(history.location.pathname).toBe("/");
    } finally {
      vi.useRealTimers();
    }
  });

  it("no new words to read: tomorrow, and without tomorrow still the finished day", async () => {
    const no = () => Promise.reject(new Error("no"));
    renderApp("/", { ...demo({ day: "clear" }), slips: no });
    expect(await screen.findByText(TOMORROW)).toBeVisible();
    cleanup();
    renderApp("/", { ...demo({ day: "clear" }), slips: no, tomorrowDue: no });
    expect(await screen.findByText("Done for today")).toBeVisible();
    await waitFor(() => expect(card().querySelector(".k-skeleton")).toBeNull());
    expect(screen.queryByText(/Tomorrow:/)).toBeNull();
  });
});

describe("the way through a finished day", () => {
  it("23 due words: 10, 10 and 3, then new words, then tomorrow", async () => {
    renderApp("/", demo({ day: "due23" }));
    for (const [n, words] of [
      [10, "10 more words that are due"],
      [10, "10 more words that are due"],
      [3, "3 more words that are due"],
    ] as const) {
      await userEvent.click(await link(`Practice ${words}`));
      await review(n);
      await backToToday();
      expect(await screen.findByRole("button", { name: "72 of 72 done" })).toBeVisible();
      expect(screen.getByText("59 flashcards, 1 lesson, 20 minutes")).toBeVisible();
    }
    await userEvent.click(await link(NEW_10));
    await review(10);
    await backToToday();
    expect(await screen.findByText(TOMORROW)).toBeVisible();
    expect(screen.queryByRole("link", { name: NEW_10 })).toBeNull();
    expect(screen.getByRole("button", { name: "72 of 72 done" })).toBeVisible();
  }, 60_000);

  it("the end of a due lesson has the next ones, until none is left", async () => {
    renderApp("/lesson?due=1&from=today", demo({ day: "done" }));
    await answer(10);
    const more = await screen.findByRole("button", { name: "Practice 3 more words that are due" });
    await endRested();
    await userEvent.click(more);
    await answer(3);
    expect(await screen.findByRole("heading", { name: "Lesson done" })).toBeVisible();
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByRole("button", { name: /that (is|are) due/ })).toBeNull();
  }, 30_000);

  it("the end of a due lesson asks only after the last answer is saved", async () => {
    const services = demo({ day: "done" });
    let saved = 0;
    const answerExercise: typeof services.answerExercise = async (...args) => {
      await new Promise((done) => setTimeout(done, 500));
      const result = await services.answerExercise(...args);
      saved++;
      return result;
    };
    const askedWith: number[] = [];
    const moreDue = () => {
      askedWith.push(saved);
      return services.moreDue();
    };
    renderApp("/lesson?due=1&from=today", { ...services, answerExercise, moreDue });
    await answer(10);
    await waitFor(() => expect(askedWith).not.toHaveLength(0), { timeout: 10_000 });
    expect(askedWith[0]).toBe(10);
  }, 30_000);

  it("left halfway: the answers stay, and the button has the words that are left", async () => {
    const { history } = renderApp("/", demo({ day: "done" }));
    const more = await link(DUE_10);
    expect(more).toHaveAttribute("href", "/review?more=due&from=today");
    await userEvent.click(more);
    await review(4);
    await userEvent.click(await screen.findByRole("button", { name: /^Close|^Back to Today/ }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    // 13 were due and 4 are answered.
    expect(await link("Practice 9 more words that are due")).toBeVisible();
  }, 30_000);

  it("asks all three again when someone comes back to Today, and after a hide", async () => {
    const services = demo({ day: "added" });
    const asked = {
      moreDue: vi.fn(services.moreDue),
      slips: vi.fn(services.slips),
      tomorrowDue: vi.fn(services.tomorrowDue),
    };
    const { history, hideAndShow } = renderApp("/", { ...services, ...asked });
    await screen.findByText(TOMORROW);
    for (const comeBack of [
      async () => {
        act(() => history.push("/library"));
        await screen.findByRole("heading", { level: 1, name: "Library" });
        act(() => history.push("/"));
      },
      hideAndShow,
    ]) {
      const before = Object.values(asked).map((f) => f.mock.calls.length);
      await comeBack();
      await waitFor(() =>
        Object.values(asked).forEach((f, i) =>
          expect(f.mock.calls.length).toBeGreaterThan(before[i]!),
        ),
      );
      // What stood there stays while it is asked again.
      expect(screen.getByText(TOMORROW)).toBeVisible();
    }
  });
});

describe("the lessons by choice", () => {
  it.each([
    ["due", "startMoreDue"],
    ["more", "startMoreWords"],
  ] as const)("?%s=1 asks with the voice, without what is switched off", async (param, name) => {
    const skills = ["recognition", "recall", "listening"];
    localStorage.setItem(OPTIONS_KEY, JSON.stringify({ skills, size: 10, ai: false }));
    const services = demo({ day: "done" });
    const start = vi.fn(services[name]);
    const startToday = vi.fn(services.startToday);
    renderApp(`/lesson?${param}=1&from=today`, { ...services, [name]: start, startToday });
    await screen.findByRole("region", { name: "Exercise" });
    expect(start).toHaveBeenCalledExactlyOnceWith({ noVoice: true, off: ["form", "gender"] });
    expect(startToday).not.toHaveBeenCalled();
  });

  it("with nothing to ask it goes to Today", async () => {
    const { history } = renderApp("/lesson?due=1&from=today", demo({ day: "clear" }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("a lesson that could not be made says so, and can be tried again", async () => {
    const services = demo({ day: "done" });
    const startMoreDue = vi.fn(services.startMoreDue).mockRejectedValueOnce(new Error("no"));
    renderApp("/lesson?due=1&from=today", { ...services, startMoreDue });
    expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
  });
});
