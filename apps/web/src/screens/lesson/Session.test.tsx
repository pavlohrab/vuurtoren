/** The frame of a running lesson: leaving, saving, keys, focus and taps. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { App } from "../../App.js";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import * as androidListen from "../../platform/androidListen.js";
import { closeTopmost } from "../../shell/backStack.js";
import { layout } from "../../shell/testLayout.js";
import { resultRested } from "./testResult.js";
import { clearLesson, rememberLessonEntry } from "../practiceReturn.js";

const NUMBERS = ["een", "twee", "drie", "vier", "vijf"];
/** Questions with the right answer first. */
const lesson = (n: number): Exercise[] =>
  NUMBERS.slice(0, n).map(
    (word) =>
      ({
        id: `q-${word}`,
        kind: "meaning-choice",
        skill: "recognition",
        key: word,
        instruction: "Choose the meaning",
        prompt: { text: word },
        choices: [`${word}-en`, "wrong"],
        answer: `${word}-en`,
      }) as Exercise,
  );

/** The app, on `before` first, with a lesson of these questions at `path`. */
async function run(
  path: string,
  { items = 3, before = "/words", native = false, more = {} as Partial<AppServices> } = {},
) {
  const mock = createMockServices({ latencyMs: 0, native });
  delete mock.comeBack;
  const exercises = lesson(items);
  const answerExercise = vi.fn<AppServices["answerExercise"]>(async (x, a) => ({
    grade: a.answer === x.answer ? "good" : "again",
    correct: a.answer === x.answer,
  }));
  const services: AppServices = {
    ...mock,
    startPractice: vi.fn(async () => exercises),
    startToday: async () => ({
      lesson: { step: "words", refs: [], index: 1, of: 1 } as never,
      stepName: "Your words",
      exercises,
      before: { done: 0, right: 0 },
    }),
    startTopicPractice: vi.fn(async () => exercises),
    answerExercise,
    ...more,
  };
  const history = createMemoryHistory({ initialEntries: [before] });
  render(<App services={services} history={history} />);
  await waitFor(() => expect(document.querySelector("#content")).not.toBeNull());
  act(() => history.push(path));
  await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
  return {
    services,
    history,
    user: userEvent.setup(),
    at: () => history.location.pathname,
  };
}

const frame = () => document.querySelector<HTMLElement>(".k-lesson");
const place = () =>
  screen.getByRole("progressbar", { name: "This lesson" }).getAttribute("aria-valuetext");
const next = () => screen.findByRole("button", { name: /^(Continue|Finish|Got it)/ });
const asked = (word: string) =>
  waitFor(() => expect(document.querySelector(".ex-prompt")).toHaveTextContent(word));

/** A save that takes until `done`. */
function slow() {
  let done!: () => void;
  const gate = new Promise<void>((r) => (done = r));
  const saved: string[] = [];
  const answerExercise: AppServices["answerExercise"] = async (x) => {
    await gate;
    saved.push(x.id);
    return { grade: "good", correct: true };
  };
  return { saved, answerExercise, done: () => act(async () => done()) };
}

/** The question on the screen takes taps, 300 ms after it came. */
const rested = () => act(() => new Promise<void>((r) => setTimeout(r, 310)));

/** Leaves as the lesson's own link does: for a page that Back comes back from. */
const byLink = async (app: Awaited<ReturnType<typeof run>>) => {
  rememberLessonEntry(app.history.location.state);
  act(() => app.history.push("/settings?section=ai"));
  await waitFor(() => expect(frame()).toBeNull());
};

const LEAVE = {
  "×": (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole("button", { name: "Close the lesson" })),
  Esc: (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}"),
  Back: async () => act(() => void closeTopmost()),
};
const ways = Object.entries(LEAVE);

const WORDS = "/practice?words=een&start=1&from=library";
const TOPIC = "/grammar/de-het/practice";

beforeEach(() => {
  clearLesson();
  writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
});
afterEach(() => {
  clearLesson();
  localStorage.clear();
  vi.useRealTimers();
});

describe.each([
  ["the day's lesson", "/lesson", "/"],
  ["a lesson by choice", WORDS, "/library"],
  ["a grammar topic", TOPIC, "/grammar/de-het"],
])("%s", (_name, path, home) => {
  it("runs in the frame, without menus", async () => {
    await run(path);
    expect(frame()).toContainElement(screen.getByRole("region", { name: "Exercise" }));
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(document.querySelector(".topbar")).toBeNull();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it.each(ways)("%s leaves at once after an answer, without a question", async (_way, leave) => {
    const app = await run(path);
    await app.user.keyboard("1");
    await next();
    await leave(app.user);
    await waitFor(() => expect(app.at()).toBe(home));
    await waitFor(() => expect(frame()).toBeNull());
    expect(screen.queryByText(/End the session|Lesson done|left in this lesson/)).toBeNull();
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });

  it.each(ways)(
    "%s while an answer is saved: it is saved once, after the page",
    async (_w, leave) => {
      const save = slow();
      const app = await run(path, { more: { answerExercise: save.answerExercise } });
      await app.user.keyboard("1");
      await leave(app.user);
      await waitFor(() => expect(app.at()).toBe(home));
      expect(save.saved).toEqual([]);
      await save.done();
      expect(save.saved).toEqual(["q-een"]);
    },
  );
});

describe("where leaving goes", () => {
  it("a lesson without `from` goes back to the page before it", async () => {
    const app = await run("/practice?words=een&start=1", { before: "/exam" });
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/exam"));
  });

  it("a lesson opened by its address goes back to the page before it", async () => {
    const app = await run("/practice?start=1", { before: "/exam" });
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/exam"));
  });

  it("a lesson started on Practice goes back to its start page", async () => {
    const app = await run("/practice?start=1", { before: "/practice" });
    await app.user.keyboard("{Escape}");
    await app.user.click(await screen.findByRole("button", { name: /^Match the pairs/ }));
    await screen.findByRole("region", { name: "Exercise" });
    await app.user.keyboard("{Escape}");
    expect(await screen.findByRole("button", { name: /^Match the pairs/ })).toBeVisible();
    expect(app.at()).toBe("/practice");
  });

  it.each([
    ["Esc", LEAVE.Esc],
    ["Back", LEAVE.Back],
  ])("%s closes the word card first, then the lesson", async (_way, leave) => {
    const app = await run(WORDS);
    // On a computer the word on the sheet opens its card after the answer.
    await app.user.keyboard("2");
    await next();
    await resultRested();
    await app.user.click(document.querySelector(".ex-q [data-word]")!);
    const shell = document.querySelector(".shell")!;
    await waitFor(() => expect(shell).toHaveAttribute("data-inspector", "open"));
    await leave(app.user);
    expect(shell).toHaveAttribute("data-inspector", "closed");
    expect(frame()).not.toBeNull();
    await leave(app.user);
    await waitFor(() => expect(app.at()).toBe("/library"));
  });
});

describe("the word card of a lesson's word that has no English", () => {
  const SENTENCE = "Een boot vaart door de grachten.";
  const asks = (over: object) => ({
    startPractice: async () => [
      {
        id: "q",
        kind: "cloze-typed",
        skill: "recall",
        key: "gracht",
        instruction: "Fill in the missing word",
        prompt: {
          text: "Een boot vaart door de ____.",
          sentence: SENTENCE,
          blank: [23, 31],
          hint: "canal",
        },
        answer: "grachten",
        ...over,
      } as Exercise,
    ],
  });
  /** The entry of a word that no dictionary here knows. */
  const inspectForm = vi.fn<AppServices["inspectForm"]>(async (form, sentence) => ({
    ...(await createMockServices({ latencyMs: 0 }).inspectForm("onbekendwoord", sentence)),
    key: form,
    lemma: form,
    surface: form,
    glosses: [],
  }));
  const tap = async (name: string, over = {}) => {
    const own = createMockServices({ latencyMs: 0, native: true });
    delete own.comeBack;
    const { user } = await run(WORDS, { more: { ...own, ...asks(over), inspectForm } });
    await rested();
    // The sentence stands in the panel after a miss; after a right answer it does not (L34).
    await user.type(screen.getByRole("textbox"), "xx{Enter}");
    await next();
    await resultRested();
    const word = document.querySelector<HTMLElement>(`.ex-strip-dutch [data-word="${name}"]`);
    await user.click(word ?? screen.getAllByRole("button", { name })[0]!);
    return screen.findByRole("region", { name });
  };

  it("says the exercise's meaning, on the button too", async () => {
    const card = await tap("grachten");
    expect(card.querySelector(".card-meaning")).toHaveTextContent("canal");
    expect(within(card).getByRole("button", { name: "Learn “canal”" })).toBeInTheDocument();
    expect(inspectForm).toHaveBeenLastCalledWith("grachten", SENTENCE, "gracht");
  });

  it("another word of the sentence does not get it", async () => {
    const card = await tap("boot");
    expect(card).toHaveTextContent("No meaning yet");
    expect(card).not.toHaveTextContent("canal");
    expect(inspectForm).toHaveBeenLastCalledWith("boot", SENTENCE, undefined);
  });

  it("another word spelled like the exercise's word does not get it", async () => {
    const sentence = "Hij is bij zijn broer.";
    const card = await tap("zijn", {
      key: "zijn",
      prompt: { text: "Hij ____ bij zijn broer.", sentence, blank: [4, 6], hint: "to be" },
      answer: "is",
    });
    expect(card).toHaveTextContent("No meaning yet");
    expect(card).not.toHaveTextContent("to be");
  });

  it("a form that the sentence has twice gets none: the place is not known", async () => {
    const sentence = "Wij zijn bij zijn broer.";
    const card = await tap("zijn", {
      key: "zijn",
      prompt: { text: "Wij ____ bij zijn broer.", sentence, blank: [4, 8], hint: "to be" },
      answer: "zijn",
    });
    expect(card).toHaveTextContent("No meaning yet");
  });

  it("a grammar topic's word does not get it", async () => {
    expect(await tap("grachten", { fromTopic: true })).toHaveTextContent("No meaning yet");
  });
});

describe("the word card over the lesson on a phone", () => {
  beforeEach(() => layout("phone"));
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["Esc", LEAVE.Esc],
    ["Back", LEAVE.Back],
  ])("%s closes the card first, then the lesson", async (_way, leave) => {
    const app = await run(WORDS);
    await app.user.keyboard("2");
    await next();
    await resultRested();
    await app.user.click(document.querySelector(".ex-strip-dutch [data-word]")!);
    await waitFor(() => expect(document.querySelector(".k-sheet .k-wc")).not.toBeNull());
    await leave(app.user);
    await waitFor(() => expect(document.querySelector(".k-sheet")).toBeNull());
    expect(frame()).not.toBeNull();
    await leave(app.user);
    await waitFor(() => expect(app.at()).toBe("/library"));
  });
});

describe("the word card when the lesson goes on", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["phone", 3],
    ["computer", 3],
    ["phone", 1],
  ] as const)("closes on a %s, in a lesson of %i", async (kind, items) => {
    layout(kind);
    const app = await run(WORDS, { items });
    await app.user.keyboard("2");
    const on = await next();
    await resultRested();
    await app.user.click(
      document.querySelector(
        kind === "phone" ? ".ex-strip-dutch [data-word]" : ".ex-q [data-word]",
      )!,
    );
    const card = () => document.querySelector(".k-sheet .k-wc, [data-inspector='open']");
    await waitFor(() => expect(card()).not.toBeNull());
    fireEvent.click(on);
    await waitFor(() => expect(card()).toBeNull());
  });
});

describe("a lesson by choice that was left through its own link", () => {
  const back = async (app: Awaited<ReturnType<typeof run>>) => {
    act(() => app.history.back());
    await screen.findByRole("region", { name: "Exercise" });
  };

  it("goes on after the answer that was saved when the page was gone", async () => {
    const save = slow();
    const app = await run(WORDS, { more: { answerExercise: save.answerExercise } });
    await app.user.keyboard("1");
    await byLink(app);
    await save.done();
    await back(app);
    await asked("twee");
    expect(place()).toBe("2 of 3");
  });

  it("does not ask again while the answer is still being saved", async () => {
    const save = slow();
    const app = await run(WORDS, { more: { answerExercise: save.answerExercise } });
    await app.user.keyboard("1");
    await byLink(app);
    await back(app);
    await asked("twee");
    await save.done();
    expect(save.saved).toEqual(["q-een"]);
  });

  it("asks again when saving failed, and says so", async () => {
    let fail!: (e: Error) => void;
    const answerExercise = () => new Promise<never>((_, no) => (fail = no));
    const app = await run(WORDS, { more: { answerExercise } });
    await app.user.keyboard("1");
    await byLink(app);
    await act(async () => fail(new Error("disk full")));
    expect(await screen.findByText("The answer could not be saved.")).toBeInTheDocument();
    await back(app);
    await asked("een");
  });

  it("does not come back when its last question was answered", async () => {
    const app = await run(WORDS, { items: 1 });
    await app.user.keyboard("1");
    await next();
    await byLink(app);
    act(() => app.history.back());
    expect(await screen.findByRole("button", { name: /^Start/ })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull();
  });

  it("left with Esc it is over", async () => {
    const app = await run(WORDS);
    await app.user.keyboard("1");
    await next();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/library"));
    act(() => app.history.push("/practice?words=een"));
    expect(await screen.findByRole("button", { name: /^Start/ })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull();
  });
});

describe("the counts", () => {
  it("one row under × and the bar: answered and exercises to go", async () => {
    const app = await run(WORDS);
    const said = () => document.querySelector(".k-lesson-counts [role=status]")!.textContent;
    expect(said()).toBe("3 exercises to go");
    expect(place()).toBe("1 of 3");
    await app.user.keyboard("1");
    await next();
    expect(said()).toBe("1 answered, 2 exercises to go");
    expect(place()).toBe("1 of 3");
  });
});

describe("focus", () => {
  it("goes to the task first, and to Continue after an answer", async () => {
    const app = await run(WORDS);
    expect(document.querySelector(".ex-ask")).toHaveFocus();
    await app.user.keyboard("1");
    expect(await next()).toHaveFocus();
    await resultRested();
    await app.user.keyboard("{Enter}");
    await asked("twee");
    expect(document.querySelector(".ex-ask")).toHaveFocus();
  });
});

describe("keys", () => {
  it("off: 1 does nothing, Tab and Enter still answer", async () => {
    writeFeel({ ...DEFAULT_FEEL, movement: false, keysForAnswers: false });
    const app = await run(WORDS);
    await app.user.keyboard("1");
    expect(app.services.answerExercise).not.toHaveBeenCalled();
    expect(document.querySelector(".practice-card")).toHaveAttribute("data-keys", "off");
    screen.getByRole("button", { name: /een-en/ }).focus();
    await app.user.keyboard("{Enter}");
    expect(await next()).toHaveFocus();
    await resultRested();
    await app.user.keyboard("{Enter}");
    await asked("twee");
  });

  it("do nothing with the focus outside the frame, or with a modifier", async () => {
    const app = await run(WORDS);
    const outside = document.body.appendChild(document.createElement("button"));
    outside.focus();
    await app.user.keyboard("1");
    outside.remove();
    fireEvent.keyDown(document.body, { key: "1", ctrlKey: true });
    expect(app.services.answerExercise).not.toHaveBeenCalled();
    await app.user.keyboard("1");
    expect(app.services.answerExercise).toHaveBeenCalledTimes(1);
  });

  it("Enter on × reached with Tab leaves", async () => {
    const app = await run(WORDS);
    await app.user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Close the lesson" })).toHaveFocus();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(app.at()).toBe("/library"));
  });
});

it("a tap within 200 ms of the next question does nothing", async () => {
  const app = await run(WORDS);
  await rested();
  await app.user.click(screen.getByRole("button", { name: /een-en/ }));
  await next();
  await resultRested();
  await app.user.click(await next());
  await asked("twee");
  const now = performance.now();
  const clock = vi.spyOn(performance, "now");
  clock.mockReturnValue(now + 150);
  await app.user.click(screen.getByRole("button", { name: /twee-en/ }));
  expect(app.services.answerExercise).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(now + 301);
  await app.user.click(screen.getByRole("button", { name: /twee-en/ }));
  clock.mockRestore();
  expect(app.services.answerExercise).toHaveBeenCalledTimes(2);
});

it("a tap as the panel arrives does not go on", async () => {
  const app = await run(WORDS);
  await app.user.keyboard("1");
  const go = await next();
  expect(go).toHaveFocus();
  const now = performance.now();
  const clock = vi.spyOn(performance, "now").mockReturnValue(now + 80);
  await app.user.click(go);
  expect(document.querySelector(".ex-prompt")).toHaveTextContent("een");
  clock.mockReturnValue(now + 501);
  await app.user.click(go);
  clock.mockRestore();
  await asked("twee");
});

describe("a question nobody could have read", () => {
  const choice = (word: string) => screen.getByRole("button", { name: new RegExp(`${word}-en`) });
  /** The lesson with the clock held; `after` ms from now it stands still again. */
  async function held(exercises?: Exercise[]) {
    const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
    const more = exercises ? { startPractice: async () => exercises } : {};
    const app = await run(WORDS, { more });
    return { ...app, after: (ms: number) => clock.mockReturnValue(1000 + ms) };
  }
  afterEach(() => vi.restoreAllMocks());

  it("the first one takes no tap in its first 300 ms", async () => {
    const app = await held();
    app.after(290);
    await app.user.click(choice("een"));
    expect(app.services.answerExercise).not.toHaveBeenCalled();
    app.after(301);
    await app.user.click(choice("een"));
    expect(app.services.answerExercise).toHaveBeenCalledOnce();
  });

  it("a press that began before it came is no answer, however long it lasts", async () => {
    const app = await held();
    // Its pointerdown was on what stood there before.
    for (const ms of [50, 299, 700]) {
      app.after(ms);
      fireEvent.click(choice("een"), { detail: 1 });
    }
    expect(app.services.answerExercise).not.toHaveBeenCalled();
    app.after(1100);
    await app.user.click(choice("een"));
    expect(app.services.answerExercise).toHaveBeenCalledOnce();
  });

  it("a double tap on Continue does not answer the next one", async () => {
    const app = await held();
    await app.user.keyboard("1");
    app.after(1000);
    await app.user.click(await next());
    await asked("twee");
    app.after(1120);
    await app.user.click(choice("twee"));
    fireEvent.click(choice("twee"), { detail: 2 });
    expect(app.services.answerExercise).toHaveBeenCalledOnce();
  });

  it("a key and a screen reader's press answer at once", async () => {
    const app = await held();
    await app.user.keyboard("1");
    expect(app.services.answerExercise).toHaveBeenCalledTimes(1);
    await next();
    app.after(401);
    await app.user.keyboard("{Enter}");
    await asked("twee");
    fireEvent.click(choice("twee"));
    expect(app.services.answerExercise).toHaveBeenCalledTimes(2);
  });

  it("a second quick Enter does not pass a new word's card, a later one does", async () => {
    const card = {
      id: "meet-vier",
      kind: "meet",
      skill: "recognition",
      key: "vier",
      instruction: "A new word",
      prompt: { text: "vier" },
      answer: "vier",
    } as Exercise;
    const [first, last] = lesson(2) as [Exercise, Exercise];
    const app = await held([first, card, last]);
    await app.user.keyboard("1");
    await next();
    app.after(401);
    await app.user.keyboard("{Enter}");
    const word = () => document.querySelector(".ex-meet-word");
    await waitFor(() => expect(word()).toHaveTextContent("vier"));
    app.after(601);
    await app.user.keyboard("{Enter}");
    expect(word()).toHaveTextContent("vier");
    app.after(702);
    await app.user.keyboard("{Enter}");
    await asked("twee");
  });
});

it("× pressed twice at once goes back once", async () => {
  const app = await run("/practice?words=een&start=1", { before: "/exam" });
  const back = vi.spyOn(app.history, "back");
  const close = screen.getByRole("button", { name: "Close the lesson" });
  act(() => {
    close.click();
    close.click();
  });
  await waitFor(() => expect(app.at()).toBe("/exam"));
  expect(back).toHaveBeenCalledOnce();
});

it("a new question opens at its top", async () => {
  const app = await run(WORDS);
  const scroll = document.querySelector(".k-lesson-scroll")!;
  await app.user.keyboard("1");
  await next();
  await resultRested();
  scroll.scrollTop = 200;
  await app.user.keyboard("{Enter}");
  await asked("twee");
  expect(scroll.scrollTop).toBe(0);
});

it("says how high its band is, for the toasts above it", async () => {
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);
  const app = await run(WORDS);
  const band = () => document.documentElement.style.getPropertyValue("--lesson-band");
  expect(band()).toBe("");
  await app.user.keyboard("1");
  await next();
  expect(band()).toBe("120px");
  await app.user.keyboard("{Escape}");
  await waitFor(() => expect(frame()).toBeNull());
  expect(band()).toBe("");
  height.mockRestore();
});

it("a lesson that could not be prepared says so, with a way to try again", async () => {
  const mock = createMockServices({ latencyMs: 0 });
  delete mock.comeBack;
  const startPractice = vi
    .fn<AppServices["startPractice"]>()
    .mockRejectedValueOnce(new Error("no"))
    .mockResolvedValue(lesson(1));
  const history = createMemoryHistory({ initialEntries: ["/practice?words=een&start=1"] });
  render(<App services={{ ...mock, startPractice }} history={history} />);
  expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
});

describe("the bottom bar", () => {
  const word = {
    id: "meet-vier",
    kind: "meet",
    skill: "recognition",
    key: "vier",
    instruction: "A new word",
    prompt: { text: "vier" },
    answer: "vier",
  } as Exercise;
  const pairs = {
    id: "pairs-1",
    kind: "pairs",
    skill: "recognition",
    key: "een",
    instruction: "Match the pairs",
    prompt: { text: "" },
    pairs: [{ nl: "een", en: "one" }],
    answer: "",
  } as Exercise;
  const of = (...exercises: Exercise[]) =>
    run(WORDS, {
      native: true,
      more: {
        startPractice: vi.fn(async () => exercises),
        undoKnown: vi.fn(async () => {}),
      } as Partial<AppServices>,
    });
  const bar = () => within(screen.getByTestId("lesson-foot"));

  it("a new word: both buttons are in it, and a choice has none", async () => {
    const app = await of(word, lesson(1)[0]!);
    expect(bar().getByRole("button", { name: /Got it/ })).toBeVisible();
    expect(bar().getByRole("button", { name: "I know it" })).toBeVisible();
    await rested();
    await app.user.click(bar().getByRole("button", { name: /Got it/ }));
    await asked("een");
    expect(screen.queryByTestId("lesson-foot")).toBeNull();
  });

  it("takes no tap in its first 300 ms", async () => {
    const app = await of(word, lesson(1)[0]!);
    await app.user.click(bar().getByRole("button", { name: /Got it/ }));
    expect(document.querySelector(".ex-meet-word")).toBeInTheDocument();
  });

  it("the pairs: Continue is in it, off until the last pair", async () => {
    const app = await of(pairs, lesson(1)[0]!);
    const go = () => bar().getByRole("button", { name: /^Continue/ });
    expect(go()).toBeDisabled();
    await rested();
    await app.user.click(screen.getByRole("button", { name: "een" }));
    await app.user.click(screen.getByRole("button", { name: "one" }));
    expect(go()).toBeEnabled();
    await app.user.click(go());
    await asked("een");
  });

  it("a held Enter presses no button of a new word in it", async () => {
    await of(word, lesson(1)[0]!);
    // False: the browser does not press the button.
    const held = { key: "Enter", repeat: true };
    expect(fireEvent.keyDown(bar().getByRole("button", { name: /Got it/ }), held)).toBe(false);
  });
});

describe("the result of an answer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("the answers are scrolled back when the panel grows, but not for an opened sentence", async () => {
    const grown: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private cb: () => void) {}
        observe(el: Element) {
          if (el.matches(".k-result")) grown.push(this.cb);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    let high = 100;
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => high);
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.matches("[data-result]")) scrolled();
    };
    const metIn = { text: "Ze heeft een fiets." };
    const app = await run(WORDS, {
      more: { startPractice: vi.fn(async () => [{ ...lesson(1)[0]!, metIn }]) },
    });
    const grow = () => {
      high += 40;
      act(() => grown.forEach((cb) => cb()));
    };
    await app.user.keyboard("2");
    await resultRested();
    scrolled.mockClear();
    grow();
    expect(scrolled).toHaveBeenCalled();
    scrolled.mockClear();
    await app.user.click(screen.getByRole("button", { name: "See it in a sentence" }));
    grow();
    expect(scrolled).not.toHaveBeenCalled();
    // The next change is another one, such as an error of the save.
    grow();
    expect(scrolled).toHaveBeenCalled();
  });

  it("a miss in a topic session comes back once at the end, and not a second time", async () => {
    const comeBack = createMockServices({ latencyMs: 0 }).comeBack!;
    const topical = { ...lesson(1)[0]!, topic: "de-het", fromTopic: true as const };
    const app = await run(TOPIC, {
      more: { startTopicPractice: vi.fn(async () => [topical]), comeBack },
    });
    await app.user.keyboard("2");
    await next();
    await resultRested();
    await app.user.keyboard("{Enter}");
    expect(await screen.findByText(/Missed earlier/)).toBeVisible();
    await app.user.keyboard("2");
    await next();
    await resultRested();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull());
  });

  it.each([
    ["right", "phone", "1"],
    ["wrong", "phone", "2"],
    ["right", "computer", "1"],
    ["wrong", "computer", "2"],
  ] as const)(
    "a %s answer has the sentence of Where you met it on a %s",
    async (_name, kind, key) => {
      layout(kind);
      const met = "Ze woont in een mooie stad met veel grachten.";
      const app = await run(WORDS, {
        more: {
          startPractice: vi.fn(async () => [{ ...lesson(1)[0]!, metIn: { text: met } }]),
        },
      });
      await app.user.keyboard(key);
      await next();
      if (kind === "computer") {
        expect(panel()).not.toHaveTextContent(met);
        await resultRested();
        await app.user.click(screen.getByRole("button", { name: "See it in a sentence" }));
        expect(panel()).toHaveTextContent(met);
      } else {
        const line = screen.getByText(/Where you met it:/).closest("p");
        expect(line).toHaveTextContent(met);
      }
    },
  );
});

const said = () => document.querySelector(".k-lesson-counts [role=status]")!.textContent;
const panel = () => document.querySelector<HTMLElement>(".k-lesson > .k-result")!;

describe("the counts in a lesson that changes", () => {
  it("what this device can't play is not to go", async () => {
    const heard = { ...lesson(1)[0]!, id: "d-vier", kind: "dictation", choices: undefined };
    const [first, last] = lesson(2) as [Exercise, Exercise];
    await run(WORDS, {
      more: { startPractice: async () => [first, heard as unknown as Exercise, last] },
    });
    await waitFor(() => expect(said()).toBe("2 exercises to go"));
  });

  const say = {
    id: "s-een",
    kind: "say",
    skill: "recall",
    key: "een",
    instruction: "Say this sentence",
    prompt: { text: "Dat is een.", sentence: "Dat is een." },
    answer: "Dat is een.",
  } as Exercise;

  /** A lesson that starts with a sentence to say; the phone hears `heard`, one at each try. */
  async function saying(heard: string[]) {
    vi.spyOn(androidListen, "androidListenAvailable").mockResolvedValue(true);
    vi.spyOn(androidListen, "androidListen").mockImplementation(async () => heard.shift()!);
    const app = await run(WORDS, {
      more: {
        startPractice: async () => [say, lesson(1)[0]!],
        comeBack: async (x) => ({ ...x, id: `${x.id}-again`, repeat: true }),
      },
    });
    const speak = async () => {
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Hold to speak/ })).toBeEnabled(),
      );
      await app.user.keyboard("m");
      await next();
    };
    return { ...app, speak };
  }
  afterEach(() => vi.restoreAllMocks());

  it("a miss stands under to retry, and a right Try again takes it away", async () => {
    const app = await saying(["Dat was", "Dat is een."]);
    await app.speak();
    expect(said()).toBe("1 answered, 1 to retry, 1 exercise to go");
    expect(panel()).toHaveTextContent("This word comes back at the end of the lesson.");
    await resultRested();
    await app.user.click(screen.getByRole("button", { name: "Try again" }));
    expect(place()).toBe("1 of 2");
    await app.speak();
    expect(said()).toBe("1 answered, 1 exercise to go");
  });

  it("a missed Try again still says that it comes back", async () => {
    const app = await saying(["Dat was", "Dat was"]);
    await app.speak();
    await resultRested();
    await app.user.click(screen.getByRole("button", { name: "Try again" }));
    await app.speak();
    expect(said()).toBe("1 answered, 1 to retry, 1 exercise to go");
    expect(panel()).toHaveTextContent("This word comes back at the end of the lesson.");
  });

  it("left at Try again, the lesson goes on with it as a second go", async () => {
    const app = await saying(["Dat was", "Dat is een."]);
    await app.speak();
    await resultRested();
    await app.user.click(screen.getByRole("button", { name: "Try again" }));
    await byLink(app);
    act(() => app.history.back());
    await screen.findByRole("region", { name: "Exercise" });
    await app.speak();
    const sent = vi.mocked(app.services.answerExercise).mock.calls.map(([x]) => x.repeat);
    expect(sent).toEqual([undefined, true]);
    expect(said()).toBe("1 answered, 1 exercise to go");
  });
});

describe("an answer that could not be saved", () => {
  /** The first `times` saves fail. */
  async function failing(times: number, exercises = lesson(2)) {
    let left = times;
    const stored: { id: string; answer: string }[] = [];
    const answerExercise = vi.fn<AppServices["answerExercise"]>(async (x, a) => {
      if (left-- > 0) throw new Error("Disk is full");
      stored.push({ id: x.id, answer: a.answer });
      const correct = a.answer === x.answer;
      return { grade: correct ? "good" : "again", correct };
    });
    const app = await run(WORDS, {
      more: { answerExercise, startPractice: async () => exercises },
    });
    return { ...app, answerExercise, stored };
  }

  it("the panel says so with the reason, without Continue, and the counts stay", async () => {
    const app = await failing(1);
    await app.user.keyboard("1");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Disk is full$/);
    expect(panel()).toHaveTextContent("The answer could not be saved.");
    expect(within(panel()).queryByRole("button", { name: /Continue|Finish/ })).toBeNull();
    expect(panel()).toHaveAttribute("data-tone", "none");
    expect(document.querySelector("[data-result]")).toBeNull();
    expect(said()).toBe("2 exercises to go");
  });

  it("Try again sends the same answer, which is stored and counted once", async () => {
    const app = await failing(2);
    await app.user.keyboard("1");
    for (let i = 0; i < 2; i++) {
      await waitFor(() => expect(app.answerExercise).toHaveBeenCalledTimes(i + 1));
      const again = await screen.findByRole("button", { name: "Try again" });
      expect(again).toHaveFocus();
      await app.user.keyboard("{Enter}");
    }
    await next();
    expect(app.stored).toEqual([{ id: "q-een", answer: "een-en" }]);
    // The time to answer is that of the first press.
    expect(new Set(app.answerExercise.mock.calls.map(([, a]) => a.ms)).size).toBe(1);
    expect(said()).toBe("1 answered, 1 exercise to go");
    await resultRested();
    await app.user.keyboard("{Enter}");
    await asked("twee");
  });

  it("a changed answer brings Check back, so the old one is not sent", async () => {
    const typed = {
      ...lesson(1)[0]!,
      kind: "cloze-typed",
      prompt: { text: "Ik heb ____ fiets.", sentence: "Ik heb een fiets." },
      choices: undefined,
      answer: "een",
    } as unknown as Exercise;
    const app = await failing(1, [typed]);
    const field = screen.getByRole("textbox");
    await app.user.type(field, "ee{Enter}");
    await screen.findByRole("button", { name: "Try again" });
    expect(field).toHaveFocus();
    await app.user.type(field, "n");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Check/ })).toBeEnabled();
    await app.user.keyboard("{Enter}");
    await next();
    expect(app.stored).toEqual([{ id: "q-een", answer: "een" }]);
  });

  it("another choice can be made in its place", async () => {
    const app = await failing(1);
    await app.user.keyboard("1");
    await screen.findByRole("button", { name: "Try again" });
    await app.user.keyboard("2");
    await next();
    expect(app.stored).toEqual([{ id: "q-een", answer: "wrong" }]);
  });
});

describe("another word with the same English in a blank", () => {
  const spring = {
    id: "q-lente",
    kind: "cloze-typed",
    skill: "recall",
    key: "lente",
    instruction: "Fill in the missing word",
    prompt: { text: "De ____ komt eraan!", sentence: "De lente komt eraan!", hint: "spring" },
    answer: "lente",
    accept: ["veer"],
  } as Exercise;
  const lines = [spring];

  it.each(["/lesson", "/practice?words=lente&start=1", TOPIC])(
    "at %s it is no answer: only the next one is saved",
    async (path) => {
      const app = await run(path, {
        more: {
          startPractice: async () => lines,
          startToday: async () => ({
            lesson: { step: "words", refs: [], index: 1, of: 1 } as never,
            stepName: "Your words",
            exercises: lines,
            before: { done: 0, right: 0 },
          }),
          startTopicPractice: async () => lines,
        },
      });
      await rested();
      const field = screen.getByRole("textbox", { name: "The missing word" });
      await app.user.type(field, "veer{Enter}");
      expect(document.querySelector(".ex-card .k-sr")).toHaveTextContent(
        "That word can mean the same. Try another one.",
      );
      expect(app.services.answerExercise).not.toHaveBeenCalled();
      expect(screen.queryByTestId("result")).toBeNull();
      // The word is selected, so typing replaces it.
      await app.user.keyboard("lente{Enter}");
      expect(await screen.findByTestId("result")).toHaveAttribute("data-tone", "right");
      expect(app.services.answerExercise).toHaveBeenCalledTimes(1);
      expect(vi.mocked(app.services.answerExercise).mock.calls[0]![1]).toMatchObject({
        answer: "lente",
        hintsUsed: 0,
      });
    },
  );
});
