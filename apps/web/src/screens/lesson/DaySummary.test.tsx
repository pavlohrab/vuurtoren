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
  step?: "words" | "grammar";
  before?: { done: number; right: number };
  /** The day had not counted when the lesson began. */
  counted?: boolean;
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
  step = "words",
  before = { done: 0, right: 0 },
  counted = false,
  firstWeek = false,
  late = 0,
  day,
  today = day,
  at = "/words",
  rest = resultRested,
}: Lesson = {}) {
  const mock = createMockServices({ latencyMs: 0, native: true });
  delete mock.comeBack;
  const exercises = questions(items, topic);
  let looks = 0;
  const last = lesson === of;
  const view = {
    plan: { away: null, steps: [], pace: 8, day: today },
    progress: {
      lessons: of,
      lessonsLeft: of - lesson,
      finished: last,
      total: 40,
      done: 10,
      steps: [],
    },
    counting: false,
    spentMinutes: 20,
    stepNames: [],
    lessonSteps: [],
    // Each lesson holds another number, so that a line says which one it is about.
    holds: Array.from({ length: of }, (_, i) => ({
      cards: 9 + i,
      newWords: 0,
      exercises: 0,
      checks: 0,
      grammar: 0,
      from: null,
    })),
    next: last ? null : { index: lesson + 1, of, left: 10, done: 0 },
  };
  const services: AppServices = {
    ...mock,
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
    todayCounts: async () => ({ counts: counted || looks++ > 0, answers: 10, size: 10 }),
    tomorrowDue: async () => ({ items: 8 }),
    firstWeek: async () => firstWeek,
    answerExercise: async (x, a) => ({
      grade: a.answer === x.answer ? "good" : "again",
      correct: a.answer === x.answer,
    }),
    ...more,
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
  await screen.findByRole("heading", { level: 1, name: /done$/ });
  return { user, history };
}
const done = () => screen.queryByRole("heading", { level: 1, name: /done$/ }) !== null;

const number = (label: string) => screen.getByText(label).previousSibling;
const link = (name: string | RegExp) => screen.queryByRole("link", { name });

describe("the end of a day's lesson", () => {
  it("the first lesson of four", async () => {
    await finish({ items: 10, wrong: 1 });
    expect(screen.getByRole("heading", { level: 1, name: "Lesson 1 of 4 is done" })).toHaveFocus();
    expect(number("words practiced")).toHaveTextContent("10");
    expect(number("right the first time")).toHaveTextContent("9");
    expect(screen.getByText("Today counts, even if you stop here.")).toBeVisible();
    expect(screen.getByText("Next is lesson 2, with 10 cards that are due.")).toBeVisible();
    expect(link("Stop here")).toBeVisible();
    expect(link("Next lesson")).toBeVisible();
    expect(link("See these words in Words")).toBeVisible();
    expect(link("Talk about these words")).toBeNull();
    expect(link("Change my level")).toBeNull();
  });

  it("a grammar lesson has no words to see in Words", async () => {
    await finish({ step: "grammar" });
    expect(screen.getByText("exercises done")).toBeVisible();
    expect(link("See these words in Words")).toBeNull();
  });

  it("a late day keeps the room of the lines it turns out not to say", async () => {
    await finish({
      late: 600,
      more: { todayCounts: async () => ({ counts: false, answers: 2, size: 10 }) },
    });
    const room = () => document.querySelector(".ld-count");
    expect(room()).toHaveClass("ld-room");
    // The room holds the same words as the line that comes: wait for the line itself.
    await waitFor(() =>
      expect(screen.getByText("Next is lesson 2, with 10 cards that are due.")).not.toHaveClass(
        "ld-room",
      ),
    );
    expect(room()).toHaveClass("ld-room");
  });

  it("and the room of tomorrow's line, when there is nothing to say of tomorrow", async () => {
    await finish({
      lesson: 4,
      firstWeek: true,
      late: 600,
      more: { tomorrowDue: async () => null },
    });
    const small = () => document.querySelector(".ld-small");
    expect(small()).toHaveClass("ld-room");
    await waitFor(() =>
      expect(screen.getByText("Done for today, 4 lessons, 20 minutes")).not.toHaveClass("ld-room"),
    );
    expect(small()).toHaveClass("ld-room");
  });

  it("the second lesson does not say again that today counts", async () => {
    await finish({ lesson: 2, counted: true });
    expect(screen.queryByText(/Today counts/)).toBeNull();
  });

  it("the last lesson", async () => {
    await finish({ lesson: 4 });
    expect(screen.getByText("Done for today, 4 lessons, 20 minutes")).toBeVisible();
    expect(link("Back to Today")).toBeVisible();
    expect(await screen.findByRole("link", { name: /^(Continue|Start) reading/ })).toBeVisible();
    expect(await screen.findByRole("link", { name: "Talk about these words" })).toBeVisible();
    expect(screen.queryByText(/Today counts/)).toBeNull();
    expect(screen.queryByText(/Tomorrow:/)).toBeNull();
  });

  it("in the first week: what comes tomorrow, and the level", async () => {
    await finish({ lesson: 4, firstWeek: true });
    expect(await screen.findByText("Tomorrow: 8 words come back.")).toBeVisible();
    expect(link("Change my level")).toHaveAttribute("href", "/settings?section=words#starter-h");
  });

  it("a lesson that you went on with after a restart counts all its words", async () => {
    await finish({ before: { done: 6, right: 5 }, items: 4 });
    expect(number("words practiced")).toHaveTextContent("10");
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
    expect(number("words practiced")).toHaveTextContent("2");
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
    expect(number("words practiced")).toHaveTextContent("2");
    expect(number("right the first time")).toHaveTextContent("2");
    await waitFor(() => expect(link("Back to Today")).toHaveClass("k-btn--primary"));
    expect(link("Next lesson")).toBeNull();
    expect(screen.queryByText(/Next is|Done for today|Today counts/)).toBeNull();
  });

  it("the next lesson's line has the level its new words are from", async () => {
    const mock = createMockServices({ latencyMs: 0, native: true });
    const hold = { cards: 0, newWords: 10, exercises: 0, checks: 0, grammar: 0, from: "A1" };
    await finish({
      more: {
        today: async () =>
          ({
            ...(await mock.today()),
            counting: false,
            progress: { lessons: 4, finished: false },
            holds: [hold, hold, hold, hold],
            next: { index: 2, of: 4, left: 10, done: 0 },
          }) as never,
      },
    });
    expect(screen.getByText("Next is lesson 2, with 10 new words from A1.")).toBeVisible();
  });

  it("the last lesson says that the day is done when only tomorrow is late", async () => {
    await finish({
      lesson: 4,
      firstWeek: true,
      more: { tomorrowDue: () => new Promise(() => {}) },
    });
    expect(
      await screen.findByText(
        "Done for today, 4 lessons, 20 minutes",
        { ignore: "[aria-hidden]" },
        { timeout: 3000 },
      ),
    ).toBeVisible();
  });

  it("the end waits for the answers that are still being saved", async () => {
    const asked: string[] = [];
    const mock = createMockServices({ latencyMs: 0, native: true });
    await finish({
      more: {
        today: async () => {
          asked.push("day");
          return mock.today();
        },
        startToday: async () => {
          asked.length = 0;
          return {
            lesson: { step: "words", refs: [], index: 1, of: 4 } as never,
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
      startToday: async () => ({
        lesson: { step: "words", refs: [], index: 1, of: 4 } as never,
        stepName: "Your words",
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
    await screen.findByRole("heading", { level: 1, name: /done$/ });
    expect(stored).toEqual([true]);
    expect(number("words practiced")).toHaveTextContent("1");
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
  const next = {
    plan: { away: null, steps: [], pace: 8 },
    progress: { lessons: 4, lessonsLeft: 3, finished: false, total: 40, done: 10, steps: [] },
    counting: false,
    spentMinutes: 5,
    stepNames: [],
    lessonSteps: [],
    holds: Array.from({ length: 4 }, () => ({
      cards: 10,
      newWords: 0,
      exercises: 0,
      checks: 0,
      grammar: 0,
      from: null,
    })),
    next: { index: 2, of: 4, left: 10, done: 0 },
  } as never;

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
            lesson: { step: "words", refs: [], index: 1, of: 4 } as never,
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
            lesson: { step: "words", refs: [], index: 1, of: 4 } as never,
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
    expect(screen.queryByText(/Next is lesson/, { ignore: "[aria-hidden]" })).toBeNull();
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
