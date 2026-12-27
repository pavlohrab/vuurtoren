/** The end of a day's lesson, over the app with its services stubbed where a number comes from. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESULT_RESTS } from "@app/ui";
import type { Exercise } from "@app/core";
import { App } from "../../App.js";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";
import { AICheckError } from "../../services/errors.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { saving } from "../answerSaves.js";
import { clearLesson } from "../practiceReturn.js";
import { cards, dayOf, lesson as lessonOf } from "./testDay.js";

beforeEach(() => {
  clearLesson();
  writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
});
afterEach(() => {
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const questions = (n: number, topic?: string): Exercise[] =>
  Array.from(
    { length: n },
    (_, i) =>
      ({
        id: `q-${i}`,
        kind: "meaning-choice",
        skill: "recognition",
        key: `woord${i}`,
        instruction: "Choose the meaning",
        prompt: { text: `woord${i}` },
        choices: [`goed${i}`, "fout"],
        answer: `goed${i}`,
        ...(topic ? { topic } : {}),
      }) as Exercise,
  );

interface Lesson {
  /** Lets the result rest before Enter. */
  rest?: () => void;
  items?: number;
  /** How many of the first ones are answered wrong. */
  wrong?: number;
  topic?: string;
  more?: Partial<AppServices>;
  lesson?: number;
  of?: number;
  step?: "lesson" | "grammar";
  before?: { done: number; right: number };
  /** The parts of the day after the lesson, in place of `of` lessons. `lesson` is the place of it. */
  parts?: ReturnType<typeof dayOf>["parts"];
  firstWeek?: boolean;
  /** The day takes this long to be read (ms). */
  late?: number;
  /** The study day the lesson is of, and the one that is read. */
  day?: number;
  today?: number;
  /** Where the app starts. */
  at?: string;
}

const realNow = performance.now.bind(performance);
let later = 0;
/** The result on the screen has rested for 400 ms, so Enter goes on. */
function resultRested() {
  later += 401;
  vi.spyOn(performance, "now").mockImplementation(() => realNow() + later);
}

/** Start the day's lesson and answer all of it. */
async function finish({
  items = 2,
  wrong = 0,
  topic,
  more = {},
  lesson = 1,
  of = 4,
  step = "lesson",
  before = { done: 0, right: 0 },
  firstWeek = false,
  late = 0,
  day,
  today = day,
  parts,
  at = "/words",
  rest = resultRested,
}: Lesson = {}) {
  const mock = createMockServices({ latencyMs: 0, native: true });
  delete mock.comeBack;
  const exercises = questions(items, topic);
  // Each lesson holds another number, so that a line says which one it is about.
  const view = dayOf(
    parts ?? Array.from({ length: of }, (_, i) => lessonOf(9 + i, 0, i < lesson ? 9 + i : 0)),
    { plan: { steps: [], pace: 8, day: today } as never, spentMinutes: 20 },
  );
  // Before it began: the same day with this lesson open.
  const beforeIt = dayOf(
    view.parts.map((p, i) => (i === lesson - 1 ? { ...p, done: 0 } : p)),
    { plan: view.plan },
  );
  let began = false;
  const given: Partial<AppServices> = {
    startToday: async () => ({
      lesson: { step, refs: [], index: lesson, of } as never,
      ...(day === undefined ? {} : { day }),
      stepName: "Your words",
      exercises,
      before,
    }),
    today: async () => {
      if (late) await new Promise((r) => setTimeout(r, late));
      return view as never;
    },
    tomorrowDue: async () => ({ items: 8 }),
    firstWeek: async () => firstWeek,
    answerExercise: async (x, a) => ({
      grade: a.answer === x.answer ? "good" : "again",
      correct: a.answer === x.answer,
    }),
    ...more,
  };
  const services: AppServices = {
    ...mock,
    ...given,
    startToday: async (o) => {
      began = true;
      return given.startToday!(o);
    },
    today: async (o) => {
      const now = given.today!(o);
      // Before the lesson nobody waits for it, so a failure is no error there.
      now.catch(() => undefined);
      return began ? now : beforeIt;
    },
  };
  const history = createMemoryHistory({ initialEntries: [at] });
  render(<App services={services} history={history} />);
  await waitFor(() => expect(document.querySelector("#content")).not.toBeNull());
  if (at !== "/lesson") act(() => history.push("/lesson"));
  await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
  const user = userEvent.setup();
  let answered = 0;
  for (let step = 0; step < 40 && !done(); step++) {
    const shown = () => document.querySelector(".k-lesson")?.textContent;
    const before = shown();
    const go = screen.queryByRole("button", { name: /^(Continue|Finish)/ });
    if (go && screen.queryByTestId("not-checked")) {
      // Enter would check again: the way on is its button, once the panel has arrived.
      await act(() => new Promise<void>((r) => setTimeout(r, 450)));
      await user.click(go);
    } else if (go) {
      rest();
      await user.keyboard("{Enter}");
    } else await user.keyboard(answered++ < wrong ? "2" : "1");
    // A wrong choice comes back at the end with the same words.
    // A press that moved nothing (the answer is still out) is not an error here.
    await waitFor(() => expect(done() || shown() !== before).toBe(true), { timeout: 500 }).catch(
      () => {},
    );
  }
  await screen.findByRole("heading", { level: 1, name: ENDED });
  return { user, history };
}
const ENDED = /done$|^Done for today$/;
const done = () => screen.queryByRole("heading", { level: 1, name: ENDED }) !== null;

const number = (label: string) => screen.getByText(label).previousSibling;
const link = (name: string | RegExp) => screen.queryByRole("link", { name });

describe("the end of a day's lesson", () => {
  it("the first lesson of four", async () => {
    await finish({ items: 10, wrong: 1 });
    expect(screen.getByRole("heading", { level: 1, name: "Lesson 1 of 4 is done" })).toHaveFocus();
    expect(number("exercises done")).toHaveTextContent("10");
    expect(number("right the first time")).toHaveTextContent("9");
    // 301f: the page no longer says that today counts.
    expect(screen.queryByText(/Today counts/)).toBeNull();
    expect(screen.getByText("Next is lesson 2, with 10 sentences.")).toBeVisible();
    expect(link("Stop here")).toBeVisible();
    expect(link("Next lesson")).toBeVisible();
    expect(link("See these words in Words")).toBeVisible();
    expect(link("Talk about these words")).toBeNull();
    expect(link("Change my level")).toBeNull();
  });

  it("asks for the weather once, so that its repair is written down without Today", async () => {
    const weather = vi.fn(async () => null);
    await finish({ more: { weather } });
    expect(weather).toHaveBeenCalledTimes(1);
  });

  it("a weather that fails leaves the end as it is", async () => {
    const weather = vi.fn(async () => {
      throw new Error("x");
    });
    await finish({ more: { weather } });
    expect(weather).toHaveBeenCalledTimes(1);
    expect(link("Next lesson")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a grammar lesson has no words to see in Words", async () => {
    const exercises = questions(2).map((e, i) => ({ ...e, planRefs: [`g:de-het:${i}`] }));
    await finish({
      more: {
        startToday: async () =>
          ({
            lesson: { step: "grammar", refs: [], index: 1, of: 4 },
            stepName: "De and het",
            exercises,
            before: { done: 0, right: 0 },
          }) as never,
      },
    });
    expect(screen.getByText("exercises done")).toBeVisible();
    expect(link("See these words in Words")).toBeNull();
  });

  it("a late day keeps the room of the line it is going to say", async () => {
    await finish({ late: 600 });
    const line = () => screen.getByText("Next is lesson 2, with 10 sentences.");
    expect(line().parentElement).toHaveClass("ld-room");
    await waitFor(() => expect(line().parentElement).not.toHaveClass("ld-room"));
  });

  it("and the room of tomorrow's line, when there is nothing to say of tomorrow", async () => {
    await finish({
      lesson: 4,
      firstWeek: true,
      late: 600,
      more: { tomorrowDue: async () => null },
    });
    const tomorrow = () => screen.getByText("Tomorrow: 8 words come back.");
    expect(tomorrow()).toHaveClass("ld-room");
    // The title is right from the start, and the numbers come into their own room.
    expect(screen.getByRole("heading", { level: 1, name: "Done for today" })).toBeVisible();
    const minutes = () => screen.getByText("minutes").closest(".ld-nums")!.parentElement;
    expect(minutes()).toHaveClass("ld-room");
    await waitFor(() => expect(minutes()).not.toHaveClass("ld-room"));
    expect(tomorrow()).toHaveClass("ld-room");
  });

  it("the last lesson is the end of the day: its flashcards, exercises and minutes", async () => {
    await finish({ lesson: 2, wrong: 1, parts: [cards(59, 59), lessonOf(7, 6, 13)] });
    expect(screen.getByRole("heading", { level: 1, name: "Done for today" })).toHaveFocus();
    expect(number("flashcards")).toHaveTextContent("59");
    expect(number("exercises")).toHaveTextContent("13");
    expect(number("minutes")).toHaveTextContent("20");
    // What the lesson said of itself stays, under the numbers of the day.
    expect(screen.getByText("You got 1 of 2 right the first time.")).toBeVisible();
    expect(document.querySelectorAll(".td-beam-seg")).toHaveLength(2);
    expect(link("Back to Today")).toBeVisible();
    expect(await screen.findByRole("link", { name: /^(Continue|Start) reading/ })).toBeVisible();
    expect(await screen.findByRole("link", { name: "Talk about these words" })).toBeVisible();
    expect(screen.queryByText(/Today counts/)).toBeNull();
    expect(screen.queryByText(/Tomorrow:/)).toBeNull();
  });

  it("the only lesson, with flashcards after it", async () => {
    await finish({ lesson: 1, parts: [lessonOf(2, 0, 2), cards(5)] });
    expect(screen.getByRole("heading", { level: 1, name: "Your lesson is done" })).toBeVisible();
    expect(link(/^Flashcards/)).toBeVisible();
  });

  it("the flashcards are no lesson in the number of the lessons", async () => {
    await finish({ lesson: 2, parts: [cards(59, 59), lessonOf(10, 0, 10), lessonOf(4, 6)] });
    expect(screen.getByRole("heading", { level: 1, name: "Lesson 1 of 2 is done" })).toBeVisible();
    expect(
      screen.getByText("Next is lesson 2, with 4 sentences and 6 grammar exercises."),
    ).toBeVisible();
  });

  it("with rounds the next flashcards stand as a row, and Continue opens them", async () => {
    const { user, history } = await finish({
      lesson: 2,
      parts: [cards(20, 20, 1), lessonOf(4, 0, 4, 1), cards(20, 0, 2), lessonOf(3, 6, 0, 2)],
    });
    expect(screen.getByRole("heading", { level: 1, name: "Lesson 1 of 2 is done" })).toBeVisible();
    expect(link(/^Flashcards/)).toHaveTextContent(
      "20 flashcards, 3 sentences and 6 grammar exercises, about 10 minutes",
    );
    expect(link("Next lesson")).toBeNull();
    expect(document.querySelectorAll(".k-btn--primary")).toHaveLength(1);
    await act(() => new Promise<void>((r) => setTimeout(r, RESULT_RESTS + 20)));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.href).toBe("/review?from=today"));
  });

  it("the last of several lessons says that its line is about that lesson", async () => {
    await finish({
      lesson: 4,
      wrong: 1,
      parts: [cards(20, 20), lessonOf(4, 0, 4), cards(20, 20, 2), lessonOf(0, 2, 2, 2)],
    });
    expect(number("exercises")).toHaveTextContent("6");
    expect(screen.getByText("You got 1 of 2 right the first time in this lesson.")).toBeVisible();
  });

  it("in the first week: what comes tomorrow, and the level", async () => {
    await finish({ lesson: 4, firstWeek: true });
    expect(await screen.findByText("Tomorrow: 8 words come back.")).toBeVisible();
    expect(link("Change my level")).toHaveAttribute("href", "/settings?section=words#starter-h");
  });

  it("a lesson that you went on with after a restart counts all its words", async () => {
    await finish({ before: { done: 6, right: 5 }, items: 4 });
    expect(number("exercises done")).toHaveTextContent("10");
    expect(number("right the first time")).toHaveTextContent("9");
  });

  it("a lesson of grammar counts exercises", async () => {
    await finish({ step: "grammar" });
    expect(number("exercises done")).toHaveTextContent("2");
  });

  it("two misses of one grammar point show Read about it with its topic", async () => {
    await finish({ items: 2, wrong: 2, topic: "de-het" });
    expect(screen.getByRole("link", { name: /Read about it/ })).toHaveTextContent(/: 2 missed/);
  });

  it("a button takes no press that came with the last Continue, and Enter does the filled one", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { user, history } = await finish({
      lesson: 4,
      rest: () => (now += 401),
      more: { listTexts: async () => [] },
    });
    await user.click(screen.getByRole("link", { name: "Back to Today" }));
    await user.keyboard("{Enter}");
    expect(history.location.pathname).toBe("/lesson");
    now += RESULT_RESTS + 20;
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("with an open text Enter goes on reading", async () => {
    const { user, history } = await finish({ lesson: 4 });
    await screen.findByRole("link", { name: /^(Continue|Start) reading/ });
    await act(() => new Promise<void>((r) => setTimeout(r, RESULT_RESTS + 20)));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("Esc leads to Today", async () => {
    const { user, history } = await finish();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("a sentence that the AI could not check is said, and is in neither number", async () => {
    await finish({
      items: 3,
      more: {
        answerExercise: async (x) => {
          if (x.id === "q-2") throw new AICheckError("The AI could not check your sentence.");
          return { grade: "good", correct: true };
        },
      },
    });
    expect(
      screen.getByText("You made no mistakes, but the AI could not check 1 sentence."),
    ).toBeVisible();
    expect(number("exercises done")).toHaveTextContent("2");
    expect(number("right the first time")).toHaveTextContent("2");
  });

  it("without a checked answer it does not say that there were no mistakes", async () => {
    await finish({
      more: {
        answerExercise: async () => {
          throw new AICheckError("The AI could not check your sentence.");
        },
      },
    });
    expect(screen.getByText("The AI could not check 2 sentences.")).toBeVisible();
    expect(screen.queryByText(/You made no mistakes/)).toBeNull();
  });

  it("a study day that turned keeps the lesson's own end, and leads only back to Today", async () => {
    await finish({ lesson: 1, of: 6, day: 1, today: 2 });
    expect(screen.getByRole("heading", { level: 1, name: "Lesson 1 of 6 is done" })).toBeVisible();
    expect(number("exercises done")).toHaveTextContent("2");
    expect(number("right the first time")).toHaveTextContent("2");
    await waitFor(() => expect(link("Back to Today")).toHaveClass("k-btn--primary"));
    expect(link("Next lesson")).toBeNull();
    expect(screen.queryByText(/Next is|Done for today|Today counts/)).toBeNull();
  });

  it("the last lesson says that the day is done when only tomorrow is late", async () => {
    await finish({
      lesson: 4,
      firstWeek: true,
      more: { tomorrowDue: () => new Promise(() => {}) },
    });
    await waitFor(() => expect(screen.getByText("minutes").closest(".ld-room")).toBeNull(), {
      timeout: 3000,
    });
    expect(screen.getByRole("heading", { level: 1, name: "Done for today" })).toBeVisible();
  });

  it("the end waits for the answers that are still being saved", async () => {
    const asked: string[] = [];
    const day = dayOf([lessonOf(4, 0, 4), lessonOf(4)]);
    await finish({
      more: {
        today: async () => {
          asked.push("day");
          return day;
        },
        startToday: async () => {
          asked.length = 0;
          return {
            lesson: { step: "lesson", refs: [], index: 1, of: 4 } as never,
            stepName: "Your words",
            exercises: questions(1),
            before: { done: 0, right: 0 },
          };
        },
        answerExercise: async () => {
          void saving(
            new Promise<void>((r) =>
              setTimeout(() => {
                asked.push("saved");
                r();
              }, 800),
            ),
          );
          return { grade: "good", correct: true };
        },
      },
    });
    await waitFor(() => expect(asked).toContain("day"));
    expect(asked[0]).toBe("saved");
  });

  it("Next lesson starts the next one", async () => {
    const { user } = await finish();
    await act(() => new Promise<void>((r) => setTimeout(r, RESULT_RESTS + 20)));
    await user.click(screen.getByRole("link", { name: "Next lesson" }));
    expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
  });
});

describe('"I said it right" and then Continue at once', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
    delete window.VuurtorenListen;
  });

  it("on the last exercise counts as right, in the numbers and in what is stored", async () => {
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      value: { home: true, os: "android" },
      configurable: true,
    });
    window.VuurtorenListen = {
      available: () => true,
      start: (id) => window.__vuurtorenListenDone?.(id, "iets heel anders", ""),
      stop: () => undefined,
    };
    const say = {
      id: "say-1",
      kind: "say",
      skill: "recall",
      key: "deur",
      instruction: "Say this sentence",
      prompt: { text: "De deur is open.", sentence: "De deur is open." },
      answer: "De deur is open.",
    } as Exercise;
    const stored: boolean[] = [];
    const mock = createMockServices({ latencyMs: 0, native: true });
    delete mock.comeBack;
    const services: AppServices = {
      ...mock,
      today: async () => dayOf([lessonOf(4), lessonOf(4)]),
      startToday: async () => ({
        lesson: { step: "lesson", refs: [], index: 1, of: 2 } as never,
        stepName: "Lesson",
        exercises: [say],
        before: { done: 0, right: 0 },
      }),
      answerExercise: async (x, a) => {
        if (!a.saidRight) return { grade: "again", correct: false };
        await new Promise((r) => setTimeout(r, 600));
        stored.push(true);
        return { grade: "good", correct: true };
      },
    };
    const history = createMemoryHistory({ initialEntries: ["/lesson"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    const press = async (name: string) => {
      const button = await screen.findByRole("button", { name }, { timeout: 5000 });
      // The panel takes no press while it comes in.
      await act(() => new Promise<void>((r) => setTimeout(r, 450)));
      await user.click(button);
    };
    await press("Hold to speak");
    await press("I said it right");
    await user.click(screen.getByRole("button", { name: "Finish" }));
    await screen.findByRole("heading", { level: 1, name: ENDED });
    expect(stored).toEqual([true]);
    expect(number("exercise done")).toHaveTextContent("1");
    expect(number("right the first time")).toHaveTextContent("1");
  });
});

describe("the buttons of the end don't change under the finger", () => {
  const later = <T,>() => {
    let give!: (v: T) => void;
    let fail!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => {
      give = a;
      fail = b;
    });
    return { promise, give, fail };
  };
  const primary = () => document.querySelector(".ld-acts .k-btn--primary");
  const next = dayOf([9, 10, 11, 12].map((n, i) => lessonOf(n, 0, i === 0 ? n : 0))) as never;

  it("the next story is read while the lesson runs, and the day is not read again", async () => {
    const today = vi.fn(async () => next);
    const listTexts = vi.fn(async () => []);
    const seen: number[][] = [];
    await finish({
      // Words reads the texts itself, and what it read is still new enough.
      at: "/grammar",
      more: {
        startToday: async () => {
          today.mockClear();
          listTexts.mockClear();
          return {
            lesson: { step: "lesson", refs: [], index: 1, of: 4 } as never,
            stepName: "Your words",
            exercises: questions(2),
            before: { done: 0, right: 0 },
          };
        },
        today,
        listTexts,
        answerExercise: async () => {
          seen.push([today.mock.calls.length, listTexts.mock.calls.length]);
          return { grade: "good", correct: true };
        },
      },
    });
    // A look at the day here could make its list again, under the lesson.
    expect(seen[0]![0]).toBe(0);
    expect(seen[0]![1]).toBeGreaterThan(0);
  });

  it("without Today, the day is read once, before the lesson is made", async () => {
    const asked: string[] = [];
    await finish({
      at: "/lesson",
      more: {
        today: async () => {
          asked.push("day");
          return next;
        },
        startToday: async () => {
          asked.push("start");
          return {
            lesson: { step: "lesson", refs: [], index: 1, of: 4 } as never,
            stepName: "Your words",
            exercises: questions(2),
            before: { done: 0, right: 0 },
          };
        },
        answerExercise: async () => {
          asked.push("answer");
          return { grade: "good", correct: true };
        },
      },
    });
    const start = asked.indexOf("start");
    expect(asked.slice(0, start)).toContain("day");
    expect(asked.slice(start + 1, asked.indexOf("answer"))).toEqual([]);
  });

  it("while the day is read, both places stand and only the outlined button is there", async () => {
    const day = later<never>();
    const { user, history } = await finish({ more: { today: () => day.promise } });
    const back = link("Back to Today")!;
    expect(primary()).toBeNull();
    expect(document.querySelector(".ld-acts .ld-place")).not.toBeNull();
    await act(() => new Promise<void>((r) => setTimeout(r, RESULT_RESTS + 20)));
    await user.keyboard("{Enter}");
    expect(history.location.pathname).toBe("/lesson");
    await act(async () => day.give(next));
    expect(await screen.findByRole("link", { name: "Next lesson" })).toBe(primary());
    // The same element, still outlined.
    expect(link("Stop here")).toBe(back);
    expect(back).toHaveClass("k-btn--secondary");
    expect(document.querySelector(".ld-acts .ld-place")).toBeNull();
  });

  it("after 2 seconds Back to Today is the filled one, and stays that", async () => {
    const day = later<never>();
    await finish({ more: { today: () => day.promise } });
    await waitFor(() => expect(link("Back to Today")).toHaveClass("k-btn--primary"), {
      timeout: 3000,
    });
    await act(async () => day.give(next));
    await act(() => new Promise<void>((r) => setTimeout(r, 50)));
    expect(link("Back to Today")).toHaveClass("k-btn--primary");
    expect(link("Next lesson")).toBeNull();
    // Its room stays, and says nothing.
    expect(screen.getByText(/Next is lesson/).closest("[aria-hidden]")).toHaveClass("ld-room");
  });

  it("a day that can't be read leaves Back to Today as the filled one", async () => {
    await finish({
      more: {
        today: async () => {
          throw new Error("no");
        },
      },
    });
    await waitFor(() => expect(link("Back to Today")).toHaveClass("k-btn--primary"));
    expect(link("Next lesson")).toBeNull();
  });

  it("after the last lesson the story comes into its own place", async () => {
    const texts = later<never[]>();
    await finish({ lesson: 4, more: { listTexts: () => texts.promise } });
    const back = link("Back to Today")!;
    expect(back).toHaveClass("k-btn--secondary");
    const mock = createMockServices({ latencyMs: 0, native: true });
    await act(async () => texts.give((await mock.listTexts()) as never[]));
    expect(await screen.findByRole("link", { name: /reading/ })).toBe(primary());
    expect(back).toHaveClass("k-btn--secondary");
  });
});
