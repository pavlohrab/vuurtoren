import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AIError } from "@app/ai";
import type { Exercise } from "@app/core";
import { App } from "../App.js";
import { MOCK_EXERCISES } from "../services/mockPractice.js";
import { play as playSound } from "../practice/feel.js";
import { countLessonToday, readStartOptions } from "./Practice.js";
import { createMockServices } from "../services/mock.js";
import { AICheckError, AILockedError } from "../services/errors.js";
import { storyToStart } from "../services/stories.js";
import type {
  AppServices,
  AttemptInput,
  CountWatch,
  InspectorEntry,
  LessonAsk,
  PracticeOverview,
} from "../services/types.js";

vi.mock("../practice/feel.js", async (load) => {
  const real = await load<typeof import("../practice/feel.js")>();
  return { ...real, play: vi.fn(real.play) };
});

function setup(
  exercises: Exercise[] = MOCK_EXERCISES,
  path = "/practice",
  {
    comesBack = false,
    another,
    due,
  }: {
    comesBack?: boolean;
    another?: (shown: Exercise) => Promise<Exercise | null>;
    due?: number;
  } = {},
) {
  // A fixed lesson: no missed word coming back and no extra example, unless the test asks.
  const { comeBack, ...mock } = createMockServices({ latencyMs: 0 });
  const base: AppServices = { ...mock };
  delete base.anotherExample;
  const answers: { id: string; answer: string }[] = [];
  const services: AppServices = {
    ...base,
    ...(comesBack && comeBack ? { comeBack } : {}),
    ...(another ? { anotherExample: another } : {}),
    startPractice: vi.fn(async () => exercises),
    ...(due === undefined
      ? {}
      : {
          practiceOverview: async () => ({
            ...(await base.practiceOverview()),
            due,
            dueBySkill: { recognition: due },
          }),
        }),
    answerExercise: async (exercise, attempt) => {
      answers.push({ id: exercise.id, answer: attempt.answer });
      return base.answerExercise(exercise, attempt);
    },
  };
  const history = createMemoryHistory({ initialEntries: [path] });
  const { unmount } = render(<App services={services} history={history} />);
  return { services, answers, history, user: userEvent.setup(), unmount };
}

const START = /^Start/;

async function begin(user: ReturnType<typeof userEvent.setup>) {
  const start = await screen.findByRole("button", { name: START });
  await waitFor(() => expect(start).toBeEnabled());
  await user.click(start);
}
const fed = (re: RegExp) => screen.findByText(re);

function stubSpeech(voices: { lang: string }[]) {
  const speak = vi.fn();
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(public text: string) {}
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: { getVoices: () => voices, speak, cancel: vi.fn() },
  });
  return speak;
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "speechSynthesis");
});

describe("Practice start view", () => {
  // Grammar is a chunk of its own. Its first load can take longer than one findBy waits.
  beforeAll(() => import("./grammar/Grammar.js"));
  it("shows the overview, keeps one skill selected and starts with the chosen options", async () => {
    stubSpeech([{ lang: "nl-NL" }]);
    const { services, user } = setup();
    await waitFor(() => expect(screen.getByRole("button", { name: "Listening" })).toBeEnabled());
    expect(await screen.findByText(/^\d+ exercises?$/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Start" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Today’s exercises" })).toBeVisible();
    expect(document.body).not.toHaveTextContent(/review/i);
    await user.click(screen.getByText("Practice options"));
    const chips = [
      "Recognize a word",
      "Recall a word",
      "Verb and word forms",
      "de or het",
      "Listening",
    ];
    for (const c of chips)
      expect(screen.getByRole("button", { name: c })).toHaveAttribute("aria-pressed", "true");
    for (const c of chips.slice(1)) await user.click(screen.getByRole("button", { name: c }));
    // the last selected skill cannot be switched off
    await user.click(screen.getByRole("button", { name: "Recognize a word" }));
    expect(screen.getByRole("button", { name: "Recognize a word" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "de or het" }));
    await user.click(screen.getByRole("button", { name: "5 words" }));
    await begin(user);
    await waitFor(() =>
      expect(services.startPractice).toHaveBeenCalledWith({
        size: 5,
        skills: ["recognition", "gender"],
        aiSentences: true,
        dueOnly: true,
      }),
    );
  });

  it("promises no more exercises than a lesson holds", async () => {
    stubSpeech([{ lang: "nl-NL" }]);
    setup(MOCK_EXERCISES, "/practice", { due: 25 });
    // The lesson is 10 words long (the default), so the main card says 10, not 25.
    expect(await screen.findByText("10 exercises")).toBeInTheDocument();
  });

  const without = (o: PracticeOverview): Omit<PracticeOverview, "due"> => {
    const rest: Partial<PracticeOverview> & Omit<PracticeOverview, "due"> = { ...o };
    delete rest.due;
    delete rest.dueBySkill;
    return rest;
  };
  /** Services whose lesson takes as long to make as the test wants. */
  async function slowCount(first: Partial<Awaited<ReturnType<AppServices["practiceOverview"]>>>) {
    stubSpeech([{ lang: "nl-NL" }]);
    const base = createMockServices({ latencyMs: 0 });
    const known = { ...(await base.practiceOverview()), newAvailable: 3 };
    let result = first;
    let made = () => {};
    const startPractice = vi.fn(async () => MOCK_EXERCISES.slice(0, 1));
    const practiceOverview = vi.fn(async (_ask?: LessonAsk, watch?: CountWatch) => {
      const rest = without(known);
      const lesson = new Promise<void>((resolve) => (made = resolve));
      watch?.onPart?.({ ...rest, waitingBySkill: { recognition: 25 }, counting: true });
      await lesson;
      const due = result.due ?? 0;
      return { ...known, dueBySkill: { recognition: due }, ...result, due };
    });
    const services: AppServices = { ...base, startPractice, practiceOverview };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    return {
      startPractice,
      user: userEvent.setup(),
      finishCount: (next = result) => {
        result = next;
        act(() => made());
      },
    };
  }

  it("shows the page and Start at once, and the number when the lesson is made", async () => {
    const { finishCount } = await slowCount({ due: 10, tomorrow: 4 });
    expect(await screen.findByRole("heading", { name: "Today’s exercises" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
    // No number is said that may turn out wrong.
    expect(screen.queryByText(/^\d+ exercises?$/)).not.toBeInTheDocument();
    for (const x of screen.queryAllByText(/exercises? tomorrow/)) expect(x).not.toBeVisible();
    const lines = document.querySelectorAll(".practice-note, .lesson-hero-sub").length;
    finishCount();
    expect(await screen.findByText("10 exercises")).toBeVisible();
    expect(await screen.findByText("4 exercises tomorrow")).toBeVisible();
    // The lines had their place already: nothing moves.
    expect(document.querySelectorAll(".practice-note, .lesson-hero-sub")).toHaveLength(lines);
  });

  it("does not wait for the Dutch voice check, which takes a second without a voice", async () => {
    stubSpeech([{ lang: "en-US" }]);
    const asked: { at: number; skills: string[] }[] = [];
    const base = createMockServices({ latencyMs: 0 });
    const from = Date.now();
    const practiceOverview: AppServices["practiceOverview"] = async (ask, watch) => {
      const rest = without(await base.practiceOverview());
      asked.push({ at: Date.now() - from, skills: ask?.skills ?? [] });
      watch?.onPart?.({ ...rest, waitingBySkill: { recall: 4 }, counting: true });
      await watch?.when?.();
      watch?.signal?.throwIfAborted();
      return { ...rest, due: ask?.skills?.includes("listening") ? 9 : 4 };
    };
    render(
      <App
        services={{ ...base, practiceOverview }}
        history={createMemoryHistory({ initialEntries: ["/practice"] })}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Today’s exercises" })).toBeVisible();
    expect(asked[0]!.at).toBeLessThan(1000);
    expect(screen.queryByText(/^\d+ exercises$/)).not.toBeInTheDocument();
    expect(await screen.findByText("4 exercises", undefined, { timeout: 5000 })).toBeVisible();
    expect(asked.at(-1)!.skills).not.toContain("listening");
  });

  it("starts today's exercises before the number is there", async () => {
    const { user, startPractice } = await slowCount({ due: 10 });
    await user.click(await screen.findByRole("button", { name: "Start" }));
    await waitFor(() => expect(startPractice).toHaveBeenCalledTimes(1));
    expect(startPractice.mock.lastCall).toEqual([expect.objectContaining({ dueOnly: true })]);
  });

  it("takes the number away when the length changes", async () => {
    const { user, finishCount } = await slowCount({ due: 10 });
    await screen.findByRole("button", { name: "Start" });
    finishCount();
    expect(await screen.findByText("10 exercises")).toBeVisible();
    await user.click(screen.getByText("Practice options"));
    await user.click(screen.getByRole("button", { name: "5 words" }));
    expect(screen.queryByText("10 exercises")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
    finishCount({ due: 5 });
    expect(await screen.findByText("5 exercises")).toBeVisible();
  });

  it("ends with Continue at once; it says left today only when that is all", async () => {
    const { user, finishCount, startPractice } = await slowCount({ due: 10, more: true });
    const e = MOCK_EXERCISES[0]!;
    await user.click(await screen.findByRole("button", { name: "Start" }));
    await screen.findByText(e.instruction);
    await user.keyboard(String(e.choices!.indexOf(e.answer) + 1));
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    expect(await screen.findByRole("button", { name: "Continue" })).toBeEnabled();
    finishCount();
    const go = await screen.findByRole("button", { name: "Continue · 10 exercises" });
    await user.click(go);
    await waitFor(() => expect(startPractice).toHaveBeenCalledTimes(2));
  });

  it("asks for the number with the length and skills the lesson will have", async () => {
    stubSpeech([{ lang: "en-US" }]);
    const base = createMockServices({ latencyMs: 0 });
    const practiceOverview = vi.fn(async (ask?: { size?: number }) => ({
      ...(await base.practiceOverview()),
      due: ask?.size === 5 ? 5 : 6,
      dueBySkill: { recognition: ask?.size === 5 ? 5 : 6 },
      dueSkillOff: 2,
    }));
    const services: AppServices = { ...base, practiceOverview };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(await screen.findByText("6 exercises")).toBeInTheDocument();
    // Without a Dutch voice there is no listening in the lesson, so none in the number.
    await waitFor(() =>
      expect(practiceOverview.mock.lastCall![0]).toEqual({
        size: 10,
        skills: ["recognition", "recall", "form", "gender"],
        noVoice: true,
      }),
    );
    expect(
      await screen.findByText(/^2 more exercises need a skill that’s off/),
    ).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByText("Practice options"));
    await user.click(screen.getByRole("button", { name: "5 words" }));
    expect(await screen.findByText("5 exercises")).toBeInTheDocument();
  });

  it("?start=1 starts at once with the remembered options, then drops the flag", async () => {
    const { services, history } = setup(MOCK_EXERCISES, "/practice?start=1");
    await waitFor(() => expect(services.startPractice).toHaveBeenCalledTimes(1));
    expect(vi.mocked(services.startPractice).mock.calls[0]![0]).toMatchObject({
      size: readStartOptions().size,
    });
    await waitFor(() => expect(history.location.search).not.toContain("start"));
  });

  it("the lesson count does not roll with Movement off", async () => {
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: false }));
    const { user } = setup();
    await begin(user);
    expect(await screen.findByText(`1 of ${MOCK_EXERCISES.length}`)).toBeInTheDocument();
    expect(document.querySelector(".practice-count .k-count")).toHaveAttribute(
      "data-motion",
      "off",
    );
    localStorage.removeItem("vuurtoren.practice.feel");
  });

  it("a lesson left for a grammar page goes on where it was", async () => {
    const { user, history, services } = setup();
    await begin(user);
    expect(await screen.findByText(`1 of ${MOCK_EXERCISES.length}`)).toBeInTheDocument();
    await history.push("/grammar");
    await screen.findByRole("heading", { name: "Grammar", level: 1 }, { timeout: 4000 });
    await history.push("/practice");
    expect(await screen.findByText(`1 of ${MOCK_EXERCISES.length}`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: START })).toBeNull();
    expect(services.startPractice).toHaveBeenCalledTimes(1);
  });

  it("remembers the options for the next visit", async () => {
    stubSpeech([{ lang: "nl-NL" }]);
    const { user } = setup();
    await user.click(await screen.findByText("Practice options"));
    await user.click(screen.getByRole("button", { name: "15 words" }));
    await user.click(screen.getByRole("button", { name: "Listening" }));
    expect(readStartOptions()).toMatchObject({ size: 15 });
    expect(readStartOptions().skills).not.toContain("listening");
  });

  it("fills gaps with AI sentences when a provider is set, without a line about it in the session", async () => {
    stubSpeech([{ lang: "nl-NL" }]);
    const { services, user } = setup();
    const box = await screen.findByRole("checkbox", {
      name: /Use AI for extra practice sentences/,
    });
    expect(box).toBeChecked();
    await begin(user);
    await waitFor(() =>
      expect(services.startPractice).toHaveBeenCalledWith(
        expect.objectContaining({ aiSentences: true }),
      ),
    );
    expect(await screen.findByText(`1 of ${MOCK_EXERCISES.length}`)).toBeInTheDocument();
    expect(screen.queryByText(/AI sentences? for/)).not.toBeInTheDocument();
  });

  it("starts without AI sentences when the option is off", async () => {
    stubSpeech([{ lang: "nl-NL" }]);
    const { services, user } = setup();
    await user.click(
      await screen.findByRole("checkbox", { name: /Use AI for extra practice sentences/ }),
    );
    await begin(user);
    await waitFor(() => expect(services.startPractice).toHaveBeenCalled());
    expect(vi.mocked(services.startPractice).mock.calls[0]![0]).not.toHaveProperty("aiSentences");
  });

  it("disables Listening without a Dutch voice and never asks for it", async () => {
    stubSpeech([{ lang: "en-US" }]);
    const { services, user } = setup();
    const chip = await screen.findByRole("button", { name: "Listening" });
    await waitFor(() => expect(chip).toHaveAttribute("aria-disabled", "true"));
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("note")).toHaveTextContent(/Listening needs a Dutch voice/);
    await begin(user);
    await waitFor(() => expect(services.startPractice).toHaveBeenCalled());
    const call = vi.mocked(services.startPractice).mock.calls[0]![0]!;
    expect(call.skills).not.toContain("listening");
    expect(call.skills).toContain("recognition");
    expect(call.noVoice).toBe(true);
  });

  it("starts with Listening when the Dutch voice came after the app had looked", async () => {
    const voices = [{ lang: "en-US" }];
    const speak = stubSpeech(voices);
    const list = MOCK_EXERCISES.filter((e) => e.kind === "dictation");
    const { services, history, user } = setup(list);
    const chip = await screen.findByRole("button", { name: "Listening" });
    await waitFor(() => expect(chip).toHaveAttribute("aria-disabled", "true"));
    act(() => history.push("/library"));
    await waitFor(() => expect(chip).not.toBeInTheDocument());
    voices.push({ lang: "nl-NL" });
    act(() => history.push("/practice?start=1"));
    await user.click(await screen.findByRole("button", { name: "Play audio" }));
    expect(speak).toHaveBeenCalled();
    const call = vi.mocked(services.startPractice).mock.calls[0]![0]!;
    expect(call.skills).toContain("listening");
    expect(call).not.toHaveProperty("noVoice");
  });

  it("says so when the language server is unreachable", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const services: AppServices = {
      ...base,
      practiceOverview: async () => ({ ...(await base.practiceOverview()), degraded: true }),
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(
      await screen.findByText(
        "Vuurtoren can’t reach the server that prepares texts, so there are fewer kinds of exercise today.",
      ),
    ).toBeInTheDocument();
  });

  it("says so when there is nothing to practise", async () => {
    const { user } = setup([]);
    await begin(user);
    expect(
      await screen.findByText(/The other due words have no exercise right now/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: START })).toBeInTheDocument();
  });
});

describe("Practice session", () => {
  it("after today's lesson, with nothing due: Done for today, new words optional under Also", async () => {
    const base = createMockServices({ latencyMs: 0 });
    countLessonToday();
    const services: AppServices = {
      ...base,
      practiceOverview: async () => ({
        ...(await base.practiceOverview()),
        due: 0,
        dueBySkill: {},
        newAvailable: 19,
        tomorrow: 21,
      }),
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeVisible();
    // Said once, on the card: the note above does not repeat it.
    expect(screen.getAllByText(/21 exercises tomorrow/)).toHaveLength(1);
    expect(screen.getByText("21 exercises tomorrow.")).toBeVisible();
    expect(screen.getByText(/19 words you haven’t practiced yet · optional/)).toBeVisible();
  });

  it("refreshes Today after a review and continues with the remaining review", async () => {
    const base = createMockServices({ latencyMs: 0 });
    let due = 2;
    const e = MOCK_EXERCISES.find((ex) => ex.kind === "meaning-choice")!;
    const startPractice = vi.fn(async () => [e]);
    const services: AppServices = {
      ...base,
      startPractice,
      practiceOverview: async () => ({
        ...(await base.practiceOverview()),
        due,
        dueBySkill: { recognition: due },
        laterToday: 0,
        tomorrow: 3,
      }),
      answerExercise: async (exercise, attempt) => {
        due--;
        return base.answerExercise(exercise, attempt);
      },
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    const user = userEvent.setup();
    await begin(user);
    await user.keyboard(String(e.choices!.indexOf(e.answer) + 1));
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    expect(await screen.findByText(/3 exercises tomorrow/)).toBeVisible();
    expect(screen.queryByText(/exercises? ready/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Continue/ })).toHaveClass("k-btn--primary");
    expect(screen.getByRole("button", { name: /^Back to Practice/ })).not.toHaveClass(
      "k-btn--primary",
    );
    await user.click(
      await screen.findByRole("button", { name: "Continue · 1 exercise left today" }),
    );
    expect(startPractice).toHaveBeenCalledTimes(2);
    expect(startPractice.mock.lastCall).toEqual([
      expect.objectContaining({ dueOnly: true, noVoice: true }),
    ]);
  });
  it("a lesson left for a grammar page goes on without a Dutch voice, as it was counted", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const e = MOCK_EXERCISES.find((ex) => ex.kind === "meaning-choice")!;
    const startPractice = vi.fn<AppServices["startPractice"]>(async () => [e]);
    const practiceOverview = vi.fn<AppServices["practiceOverview"]>(async () => ({
      ...(await base.practiceOverview()),
      due: 1,
      dueBySkill: { recognition: 1 },
    }));
    const history = createMemoryHistory({ initialEntries: ["/practice"] });
    render(<App services={{ ...base, startPractice, practiceOverview }} history={history} />);
    const user = userEvent.setup();
    await begin(user);
    await screen.findByText("1 of 1");
    await history.push("/grammar");
    await screen.findByRole("heading", { name: "Grammar", level: 1 }, { timeout: 4000 });
    await history.push("/practice");
    await screen.findByText("1 of 1");
    await user.keyboard(String(e.choices!.indexOf(e.answer) + 1));
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    await user.click(
      await screen.findByRole("button", { name: "Continue · 1 exercise left today" }),
    );
    expect(startPractice).toHaveBeenCalledTimes(2);
    const { size, skills, noVoice } = practiceOverview.mock.lastCall![0]!;
    expect(noVoice).toBe(true);
    expect(startPractice.mock.lastCall![0]).toMatchObject({ size, skills, noVoice, dueOnly: true });
  });
  it("goes through every kind of exercise to the summary", async () => {
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: true }));
    stubSpeech([{ lang: "nl-NL" }]);
    const { answers, user } = setup();
    await begin(user);

    for (const [i, e] of MOCK_EXERCISES.entries()) {
      expect(await screen.findByText(`${i + 1} of ${MOCK_EXERCISES.length}`)).toBeInTheDocument();
      expect(screen.getByText(e.instruction)).toBeInTheDocument();
      if (e.pieces) {
        // the pieces carry no final full stop in the mock ("rood"), the answer does
        for (const w of e.answer.replace(/\.$/, "").split(" ")) {
          const group = screen.getByRole("group", { name: "Words" });
          await user.click(within(group).getByRole("button", { name: w, hidden: false }));
        }
        await user.keyboard("{Enter}");
      } else if (e.choices) {
        await user.click(
          within(screen.getByRole("group", { name: "Answers" })).getByRole("button", {
            // The number key, then the word: its speaker is named "Play {word}".
            name: new RegExp(`^\\d\\s*${e.answer.replace(".", "\\.")}$`),
          }),
        );
      } else {
        await user.type(screen.getByLabelText("Your answer"), `${e.answer}{Enter}`);
      }
      expect(await fed(/^(Nice|Good|Well done|Yes|Right|\d+ right in a row)$/)).toBeInTheDocument();
      await user.keyboard("{Enter}");
    }

    expect(
      await screen.findByText(`${MOCK_EXERCISES.length} of ${MOCK_EXERCISES.length} correct.`),
    ).toBeInTheDocument();
    expect(answers).toHaveLength(MOCK_EXERCISES.length);
    // The ring fills and counts, with no sparks round it (15.8, G17).
    expect(document.querySelector(".done-ring")).toBeInTheDocument();
    expect(document.querySelectorAll(".done-ring i")).toHaveLength(0);
    expect(screen.queryByText(/Practice again/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to Practice" }));
    // Everything was just practised: nothing is due or new, so there is no Start button.
    expect(await screen.findByRole("heading", { name: "All caught up" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: START })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find something to read" })).toBeInTheDocument();
  });

  const emptyServices = (stories: boolean) => {
    const base = createMockServices({ latencyMs: 0 });
    const services: AppServices = {
      ...base,
      storyShelf: async () => (stories ? base.storyShelf() : []),
      practiceOverview: async () => ({
        due: 0,
        newAvailable: 0,
        learned: 0,
        bySkill: { recognition: 0, recall: 0, form: 0, gender: 0, listening: 0 },
        lastSession: null,
      }),
    };
    return { base, services };
  };

  it("counts again by itself when a sync brings due words while the page is open", async () => {
    const base = createMockServices({ latencyMs: 0 });
    let synced = false;
    const services: AppServices = {
      ...base,
      practiceOverview: async () => {
        const due = synced ? 9 : 5;
        return { ...(await base.practiceOverview()), due, dueBySkill: { recognition: due } };
      },
      autoSync: async (why) => why === "focus" && (synced = true),
    };
    delete services.lessonSources;
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    const lesson = () => screen.getByRole("heading", { name: "Today’s exercises" }).parentElement!;
    await screen.findByRole("heading", { name: "Today’s exercises" });
    await waitFor(() => expect(lesson()).toHaveTextContent("5 exercises"));
    act(() => {
      dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(lesson()).toHaveTextContent("9 exercises"));
  });

  it("a lesson that can't be made gives the error and another try, and no empty lesson", async () => {
    const base = createMockServices({ latencyMs: 0 });
    let fails = true;
    const services: AppServices = {
      ...base,
      // Without the day's list the number is not known: the count ends with an error.
      practiceOverview: async (_ask, watch) => {
        const o = await base.practiceOverview();
        if (!fails) return o;
        const part = { ...o, counting: true, waitingBySkill: { recognition: 5 } };
        for (const k of ["due", "dueBySkill", "tomorrow"] as const)
          delete (part as Partial<PracticeOverview>)[k];
        watch?.onPart?.(part);
        throw new Error("The day's list could not be made.");
      },
      startPractice: vi.fn(async () => {
        if (fails) throw new Error("The day's list could not be made.");
        return MOCK_EXERCISES;
      }),
    };
    delete services.lessonSources;
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    const user = userEvent.setup();
    await begin(user);
    expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
    fails = false;
    await user.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() =>
      expect(screen.queryByText("The lesson could not be prepared.")).not.toBeInTheDocument(),
    );
    expect(services.startPractice).toHaveBeenLastCalledWith(
      expect.objectContaining({ dueOnly: true }),
    );
    expect(services.startPractice).toHaveBeenCalledTimes(2);
  });

  it("an empty Practice points to the next story to read", async () => {
    const { base, services } = emptyServices(true);
    const story = storyToStart(await base.storyShelf())!;
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(
      await screen.findByRole("heading", { name: "Nothing to practice yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Exercises start with the words you study while you read."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: START })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: `Read ${story.title}` })).toBeInTheDocument();
  });

  it.each([
    [3, "All caught up", "You’re done with today’s exercises."],
    [0, "Nothing to practice yet", "Exercises start with the words you study while you read."],
  ])("with %i words on cards and no practice yet says %s", async (cardWords, title, text) => {
    const { services } = emptyServices(false);
    const overview = services.practiceOverview;
    services.practiceOverview = async () => ({ ...(await overview()), cardWords });
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("an empty Practice starts at the level the check found", async () => {
    const { base, services } = emptyServices(true);
    const shelf = await base.storyShelf();
    const a2 = storyToStart(shelf, "A2")!;
    expect(a2.level).toBe("A2");
    expect(storyToStart(shelf)!.slug).not.toBe(a2.slug);
    localStorage.setItem("vuurtoren.startLevel", "A2");
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(await screen.findByRole("button", { name: `Read ${a2.title}` })).toBeInTheDocument();
  });

  it("an empty Practice shows no button until the shelf has loaded", async () => {
    const { base, services } = emptyServices(true);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    services.storyShelf = async () => {
      await gate;
      return base.storyShelf();
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    await screen.findByRole("heading", { name: "Nothing to practice yet" });
    expect(screen.queryByRole("link", { name: "Find something to read" })).toBeNull();
    release();
    expect(await screen.findByRole("button", { name: /^Read / })).toBeInTheDocument();
  });

  it("an empty Practice without a story to read offers Find something to read", async () => {
    const { services } = emptyServices(false);
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(
      await screen.findByRole("heading", { name: "Nothing to practice yet" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Find something to read" })).toBeInTheDocument();
  });

  it("the lesson from the last text has no Optional practice label", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const services: AppServices = {
      ...base,
      practiceOverview: async () => ({
        ...(await base.practiceOverview()),
        due: 0,
        dueBySkill: {},
      }),
      lessonSources: async () => ({
        page: { textId: "t-utrecht", title: "De koe op de toren", keys: ["toren"] },
        mistakes: [],
        weak: null,
        tomorrow: [],
      }),
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    expect(await screen.findByText("1 word you tapped")).toBeInTheDocument();
    expect(screen.queryByText("Optional practice")).not.toBeInTheDocument();
  });

  it("a lesson from a text ends with its book, what to practise again and Back to the text", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "meaning-choice").slice(0, 1);
    const ex = list[0]!;
    const { user } = setup(list, `/practice?words=${ex.key}&start=1&from=text:t-utrecht`);
    const wrong = ex.choices!.findIndex((c) => c !== ex.answer) + 1;
    await screen.findByText(ex.prompt.text, undefined, { timeout: 4000 });
    await user.keyboard(String(wrong));
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Lesson done" })).toHaveFocus();
    expect(screen.getByText("1 word to practice again")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the text" })).toHaveAttribute(
      "href",
      "/read/t-utrecht",
    );
    expect(await screen.findByText("Een dag in Utrecht")).toBeInTheDocument();
    // One way back: the general next steps stay out.
    expect(screen.queryByRole("navigation", { name: "Next steps" })).not.toBeInTheDocument();
  });

  it("offers another example after a sentence exercise, and marks a missed word's second go", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "cloze-choice").slice(0, 1);
    const ex = list[0]!;
    const { user } = setup(list, "/practice", { comesBack: true });
    await begin(user);
    await user.keyboard(String(ex.choices!.findIndex((c) => c !== ex.answer) + 1));
    expect(await screen.findByText(/It comes back at the end/)).toBeInTheDocument();
    // Continue: the missed word's second go comes next, marked.
    await user.keyboard("{Enter}");
    expect(await screen.findByText(/Missed earlier/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Another example" })).toBeNull();
  });

  it("Another example puts one more next, even on the last question, or says there is none", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "cloze-choice").slice(0, 1);
    const ex = list[0]!;
    const more = {
      ...ex,
      id: `${ex.id}-more`,
      prompt: { ...ex.prompt, text: "Een andere zin met ____." },
    };
    const { user } = setup(list, "/practice", { another: async () => more });
    await begin(user);
    await user.keyboard(String(ex.choices!.indexOf(ex.answer) + 1));
    await user.click(await screen.findByRole("button", { name: "Another example" }));
    // The last question: the extra one comes, the lesson doesn't end.
    expect(await screen.findByText(/Een andere zin met/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Lesson done" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Another example" })).toBeNull();
  });

  it("Another example stays on the answer when the word has no other sentence", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "cloze-choice").slice(0, 1);
    const ex = list[0]!;
    const { user } = setup(list, "/practice", { another: async () => null });
    await begin(user);
    await user.keyboard(String(ex.choices!.indexOf(ex.answer) + 1));
    await user.click(await screen.findByRole("button", { name: "Another example" }));
    expect(await screen.findByText("No other example for this word yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Another example" })).toBeNull();
  });

  it("a lesson from a text's words or from its end goes back there", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "meaning-choice").slice(0, 1);
    const ex = list[0]!;
    for (const [from, href] of [
      ["words:t-utrecht", "/read/t-utrecht/words"],
      ["done:t-utrecht", "/read/t-utrecht?done="],
    ] as const) {
      const { user, unmount } = setup(list, `/practice?words=${ex.key}&start=1&from=${from}`);
      await screen.findByText(ex.prompt.text, undefined, { timeout: 4000 });
      await user.keyboard("1");
      await user.keyboard("{Enter}");
      const back = await screen.findByRole("link", { name: /^Back to the (words|text)$/ });
      expect(back.getAttribute("href")).toMatch(new RegExp(`^${href.replace("?", "\\?")}`));
      unmount();
    }
  });

  it("a lesson ended early says what was left, not Every word right", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "meaning-choice").slice(0, 2);
    const { user } = setup(list);
    await begin(user);
    await user.keyboard(String(list[0]!.choices!.indexOf(list[0]!.answer) + 1));
    await user.keyboard("{Enter}");
    await screen.findByText(list[1]!.prompt.text);
    await user.keyboard("{Escape}");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("1 exercise left in this lesson")).toBeInTheDocument();
    expect(screen.getByText("No mistakes")).toBeInTheDocument();
    expect(screen.queryByText("Every word right")).toBeNull();
  });

  it("uses 1-4 for choices, shows the right answer after a miss and lists words to look at again", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "meaning-choice").slice(0, 1);
    const { answers, user } = setup(list);
    await begin(user);
    const wrong = list[0]!.choices!.findIndex((c) => c !== list[0]!.answer) + 1;
    await user.keyboard(String(wrong));
    expect(await fed(/^Not quite$/)).toBeInTheDocument();
    expect(screen.getByText(/Answer:/)).toHaveTextContent("canal");
    expect(answers[0]!.answer).toBe(list[0]!.choices![wrong - 1]);
    // choices are locked now
    await user.keyboard("1");
    expect(answers).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(await screen.findByText("0 of 1 correct.")).toBeInTheDocument();
    expect(screen.getByText("Practice again")).toBeInTheDocument();
    // A word to look at again opens the inspector here, not another page.
    await user.click(screen.getByRole("button", { name: "gracht" }));
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    await waitFor(() => expect(panel).toHaveTextContent(/gracht/));
    // Every next step leads somewhere: Words filtered to the misses, Talk seeded, a next text.
    const next = screen.getByRole("navigation", { name: "Next steps" });
    expect(within(next).getByRole("link", { name: /See these words in Words/ })).toHaveAttribute(
      "href",
      "/words/all?source=practice-again",
    );
    expect(within(next).getByRole("link", { name: /See these words in Words/ })).toHaveTextContent(
      /^See these words in Words\d+ to look at again$/,
    );
    expect(within(next).getByRole("link", { name: /Talk about these words/ })).toHaveAttribute(
      "href",
      "/talk?words=gracht",
    );
    expect(
      await within(next).findByRole("link", { name: /Next text|Continue reading/ }),
    ).toHaveAttribute("href", expect.stringMatching(/^\/read\//));
    expect(JSON.parse(localStorage.getItem("vuurtoren-practice-again") ?? "[]")).toEqual([
      "gracht",
    ]);
  });

  it("practises only the words given in the URL", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const calls: unknown[] = [];
    const services: AppServices = {
      ...base,
      startPractice: async (opts) => {
        calls.push(opts);
        return base.startPractice(opts);
      },
    };
    const user = userEvent.setup();
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/practice?words=gracht,brug"] })}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Practice these words" })).toBeVisible();
    expect(screen.getByText("gracht, brug")).toBeInTheDocument();
    await begin(user);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ keys: ["gracht", "brug"] });
  });

  it("answers de or het with the keyboard", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "gender");
    const { user } = setup(list);
    await begin(user);
    await user.keyboard("d"); // schuur: de
    expect(await fed(/^(Nice|Good|Well done|Yes|Right|\d+ right in a row)$/)).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await user.keyboard("2"); // boek: het
    expect(await fed(/^(Nice|Good|Well done|Yes|Right|\d+ right in a row)$/)).toBeInTheDocument();
  });

  it("reveals letters of a typed answer with ? and undoes scramble pieces with Backspace", async () => {
    const typed = MOCK_EXERCISES.find((e) => e.kind === "cloze-typed")!;
    const scramble = MOCK_EXERCISES.find((e) => e.kind === "scramble")!;
    const { user } = setup([typed, scramble]);
    await begin(user);
    const input = await screen.findByLabelText("Your answer");
    await user.type(input, "?");
    expect(input).toHaveValue("");
    expect(screen.getByText("b…")).toBeInTheDocument();
    await user.type(input, "brug{Enter}");
    expect(await fed(/^(Nice|Good|Well done|Yes|Right|\d+ right in a row)$/)).toBeInTheDocument();
    await user.keyboard("{Enter}");

    const words = await screen.findByRole("group", { name: "Words" });
    await user.click(within(words).getByRole("button", { name: "rood" }));
    await user.click(within(words).getByRole("button", { name: "is" }));
    await user.keyboard("{Backspace}");
    expect(within(words).getByRole("button", { name: "is" })).toBeEnabled();
    expect(within(words).getByRole("button", { name: "rood" })).toBeDisabled();
    // Hint: a wrong start is cleared, then each ? places the next right word.
    await user.keyboard("?");
    expect(within(words).getByRole("button", { name: "rood" })).toBeEnabled();
    await user.keyboard("?");
    expect(within(words).getByRole("button", { name: "De" })).toBeDisabled();
  });

  it("shows a new word, then a pairs warm-up, without grading either", async () => {
    const gender = MOCK_EXERCISES.find((e) => e.kind === "gender")!;
    const meet = {
      id: "meet-gracht",
      kind: "meet",
      skill: "recognition",
      key: "gracht",
      instruction: "New word",
      prompt: { text: "de gracht", hint: "canal", sentence: "Ze fietst langs de gracht." },
      answer: "de gracht",
    } as Exercise;
    const pairs = {
      id: "pairs-1",
      kind: "pairs",
      skill: "recognition",
      key: "brug",
      instruction: "Tap the pairs",
      prompt: { text: "" },
      pairs: [
        { nl: "de brug", en: "bridge" },
        { nl: "de sleutel", en: "key" },
        { nl: "de markt", en: "market" },
      ],
      answer: "",
    } as Exercise;
    const { answers, user } = setup([meet, pairs, gender]);
    await begin(user);
    expect(await screen.findByText("canal")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Got it/ }));
    const dutch = await screen.findByRole("group", { name: "Dutch" });
    const meanings = screen.getByRole("group", { name: "Meanings" });
    for (const [nl, en] of [
      ["de brug", "bridge"],
      ["de sleutel", "key"],
      ["de markt", "market"],
    ] as const) {
      await user.click(within(dutch).getByRole("button", { name: nl }));
      await user.click(within(meanings).getByRole("button", { name: en }));
    }
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("group", { name: "Answers" })).toBeVisible();
    expect(answers).toHaveLength(0);
  });

  it('says when nothing can listen for "Say this sentence"', async () => {
    const say = {
      id: "say-1",
      kind: "say",
      skill: "recall",
      key: "deur",
      instruction: "Say this sentence",
      prompt: {
        text: "De deur is open.",
        sentence: "De deur is open.",
        translation: "The door is open.",
      },
      answer: "De deur is open.",
    } as Exercise;
    const gender = MOCK_EXERCISES.find((e) => e.kind === "gender")!;
    const { answers, user } = setup([say, gender]);
    await begin(user);
    // No recogniser and no language server in the test: the mic is off, with one plain line.
    expect(
      await screen.findByText(
        "Speaking needs the server that prepares texts. You can skip this one.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Start talking" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(answers).toHaveLength(0);
  });

  it("a refused microphone on the phone says where to allow it, and speaking can be skipped", async () => {
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      value: { home: true, os: "android" },
      configurable: true,
    });
    window.VuurtorenListen = {
      available: () => true,
      start: (id) => window.__vuurtorenListenDone?.(id, "", "permission"),
      stop: () => undefined,
    };
    try {
      const say = {
        id: "say-1",
        kind: "say",
        skill: "recall",
        key: "deur",
        instruction: "Say this sentence",
        prompt: { text: "De deur is open.", sentence: "De deur is open." },
        answer: "De deur is open.",
      } as Exercise;
      const gender = MOCK_EXERCISES.find((e) => e.kind === "gender")!;
      const { answers, user } = setup([say, gender]);
      await begin(user);
      await user.click(await screen.findByRole("button", { name: "Start talking" }));
      expect(
        await screen.findByText(/Settings → Apps → Vuurtoren → Permissions → Microphone/),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: /talk now/ }));
      expect(await screen.findByRole("group", { name: "Answers" })).toBeVisible();
      expect(answers).toHaveLength(0);
    } finally {
      Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
      delete window.VuurtorenListen;
      delete window.__vuurtorenListenDone;
    }
  });

  it('"I said it right" marks its answer as a correction, and the exercise counts as right', async () => {
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      value: { home: true, os: "android" },
      configurable: true,
    });
    window.VuurtorenListen = {
      available: () => true,
      start: (id) => window.__vuurtorenListenDone?.(id, "iets heel anders", ""),
      stop: () => undefined,
    };
    try {
      const say = {
        id: "say-1",
        kind: "say",
        skill: "recall",
        key: "deur",
        instruction: "Say this sentence",
        prompt: { text: "De deur is open.", sentence: "De deur is open." },
        answer: "De deur is open.",
      } as Exercise;
      const base = createMockServices({ latencyMs: 0 });
      const answerExercise = vi.fn(base.answerExercise);
      const services: AppServices = { ...base, startPractice: async () => [say], answerExercise };
      render(
        <App
          services={services}
          history={createMemoryHistory({ initialEntries: ["/practice"] })}
        />,
      );
      const user = userEvent.setup();
      await begin(user);
      await user.click(await screen.findByRole("button", { name: "Start talking" }));
      await user.click(await screen.findByRole("button", { name: "I said it right" }));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "I said it right" })).not.toBeInTheDocument(),
      );
      expect(answerExercise.mock.calls.map(([ex, a]) => [ex.id, a.answer, a.saidRight])).toEqual([
        ["say-1", "iets heel anders", undefined],
        ["say-1", "De deur is open.", true],
      ]);
      await user.click(screen.getByRole("button", { name: "Finish" }));
      expect(await screen.findByText("1 of 1 correct.")).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
      delete window.VuurtorenListen;
      delete window.__vuurtorenListenDone;
    }
  });

  it("asks before ending with Escape once something was answered", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "gender");
    const { user } = setup(list);
    await begin(user);
    await user.keyboard("{Escape}"); // nothing answered yet: ends straight away
    expect(await screen.findByText("No exercises were answered.")).toBeInTheDocument();
  });

  it("confirms Escape after an answer, then ends with the answer in the summary", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "gender");
    const { user } = setup(list);
    await begin(user);
    await user.keyboard("d");
    expect(await fed(/^(Nice|Good|Well done|Yes|Right|\d+ right in a row)$/)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("group", { name: "End the session?" })).toBeInTheDocument();
    expect(screen.queryByText("Lesson done")).not.toBeInTheDocument();
    await user.keyboard("{Escape}"); // dismisses the question
    expect(screen.queryByRole("group", { name: "End the session?" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(
      within(screen.getByRole("group", { name: "End the session?" })).getByRole("button", {
        name: "End session",
      }),
    );
    expect(await screen.findByText("1 of 1 correct.")).toBeInTheDocument();
  });

  it("keeps asking while the answer saves after End session is clicked", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "gender");
    const base = createMockServices({ latencyMs: 0 });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const services: AppServices = {
      ...base,
      startPractice: async () => list,
      answerExercise: async (e, a) => {
        await gate;
        return base.answerExercise(e, a);
      },
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    const user = userEvent.setup();
    await begin(user);
    await user.keyboard("d");
    await user.keyboard("{Escape}");
    await user.click(
      within(screen.getByRole("group", { name: "End the session?" })).getByRole("button", {
        name: "End session",
      }),
    );
    // A slow (AI-checked) answer: the question stays until the summary.
    expect(screen.getByRole("group", { name: "End the session?" })).toBeInTheDocument();
    release();
    expect(await screen.findByText("1 of 1 correct.")).toBeInTheDocument();
  });

  it("waits for an answer that is still being saved before ending", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "gender");
    const base = createMockServices({ latencyMs: 0 });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const services: AppServices = {
      ...base,
      startPractice: async () => list,
      answerExercise: async (e, a) => {
        await gate;
        return base.answerExercise(e, a);
      },
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
    );
    const user = userEvent.setup();
    await begin(user);
    await user.keyboard("d");
    await user.keyboard("{Escape}");
    await user.click(
      within(screen.getByRole("group", { name: "End the session?" })).getByRole("button", {
        name: "End session",
      }),
    );
    expect(screen.queryByText("Lesson done")).not.toBeInTheDocument();
    release();
    expect(await screen.findByText("1 of 1 correct.")).toBeInTheDocument();
    // The answer that was saving counts as done, not as left.
    const left = list.length - 1;
    if (left > 0)
      expect(
        screen.getByText(`${left} exercise${left === 1 ? "" : "s"} left in this lesson`),
      ).toBeInTheDocument();
    else expect(screen.queryByText(/left in this lesson/)).toBeNull();
  });

  it("Another example says it's looking, and a late one after Continue is dropped", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "cloze-choice").slice(0, 1);
    const twice = [list[0]!, { ...list[0]!, id: `${list[0]!.id}-b` }];
    const ex = twice[0]!;
    let found!: (e: Exercise | null) => void;
    const { user } = setup(twice, "/practice", {
      another: () => new Promise((r) => (found = r)),
    });
    await begin(user);
    await user.keyboard(String(ex.choices!.indexOf(ex.answer) + 1));
    await user.click(await screen.findByRole("button", { name: "Another example" }));
    expect(await screen.findByText("Finding another example…")).toBeInTheDocument();
    // The slide on fake timers: no real timer races a timeout.
    vi.useFakeTimers();
    try {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter" });
      act(() => void vi.advanceTimersByTime(119));
      expect(screen.getByText("1 of 2")).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(2));
      expect(screen.getByText("2 of 2")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
    // The late one arrives; a macrotask inside act lets every promise after it settle and
    // React render, so the check below is not passed by being early.
    await act(async () => {
      found({ ...ex, id: `${ex.id}-more`, prompt: { ...ex.prompt, text: "Te laat ____." } });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByText(/Te laat/)).toBeNull();
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
  });

  it("Continue moves on after 120 ms, once, however fast it's tapped", async () => {
    const one = MOCK_EXERCISES.find((e) => e.kind === "meaning-choice")!;
    const list = [one, { ...one, id: `${one.id}-b` }];
    const { user } = setup(list);
    await begin(user);
    await screen.findByText("1 of 2");
    await user.keyboard(String(one.choices!.indexOf(one.answer) + 1));
    const next = await screen.findByRole("button", { name: "Continue" });
    vi.useFakeTimers();
    try {
      fireEvent.click(next);
      act(() => void vi.advanceTimersByTime(50));
      fireEvent.click(next);
      act(() => void vi.advanceTimersByTime(69));
      expect(screen.getByText("1 of 2")).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(2));
      expect(screen.getByText("2 of 2")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves once when Continue is pressed twice before the screen updates (Movement off)", async () => {
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: false }));
    const one = MOCK_EXERCISES.find((e) => e.kind === "meaning-choice")!;
    const list = [one, { ...one, id: `${one.id}-b` }, { ...one, id: `${one.id}-c` }];
    const { user } = setup(list);
    await begin(user);
    await screen.findByText("1 of 3");
    await user.keyboard(String(one.choices!.indexOf(one.answer) + 1));
    const next = await screen.findByRole("button", { name: "Continue" });
    // Both clicks in one act: the second runs before React renders the first move.
    act(() => {
      next.click();
      next.click();
    });
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
  });

  it("ignores shortcuts while a dialog is open or another input has focus", async () => {
    const list = MOCK_EXERCISES.filter((e) => e.kind === "meaning-choice").slice(0, 1);
    const { answers, user } = setup(list);
    await begin(user);
    await screen.findByText("1 of 1");
    // a palette-like dialog with its own search input
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const input = document.createElement("input");
    dialog.append(input);
    document.body.append(dialog);
    input.focus();
    await user.keyboard("1{Escape}");
    expect(answers).toHaveLength(0);
    expect(screen.queryByText("Lesson done")).not.toBeInTheDocument();
    dialog.remove();
    // an editable element outside the card, no dialog role
    const search = document.createElement("input");
    document.body.append(search);
    search.focus();
    await user.keyboard("1");
    expect(answers).toHaveLength(0);
    search.remove();
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard("1");
    await waitFor(() => expect(answers).toHaveLength(1));
  });

  it("hints stop before the whole word; the last step gives up and counts as wrong", async () => {
    const typed = MOCK_EXERCISES.find((e) => e.kind === "cloze-typed")!; // answer "brug"
    const { user } = setup([typed]);
    await begin(user);
    const input = await screen.findByLabelText("Your answer");
    await user.type(input, "???");
    expect(screen.getByText("bru…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the answer" })).toBeInTheDocument();
    await user.type(input, "?");
    expect(await fed(/^Not quite$/)).toBeInTheDocument();
  });

  it("plays dictation with a Dutch voice", async () => {
    const speak = stubSpeech([{ lang: "en-US" }, { lang: "nl-BE" }]);
    const list = MOCK_EXERCISES.filter((e) => e.kind === "dictation");
    const { user } = setup(list);
    await begin(user);
    await user.click(await screen.findByRole("button", { name: "Play audio" }));
    expect(speak).toHaveBeenCalled();
    expect(speak.mock.calls[0]![0]).toMatchObject({ text: "het huis" });
  });

  describe("Enter", () => {
    const RIGHT = /^(Nice|Good|Well done|Yes|Right|\d+ right in a row)$/;
    const choices = MOCK_EXERCISES.filter((e) => e.kind === "meaning-choice");

    it("goes on after an answer picked with the mouse (focus is left on that answer)", async () => {
      const { user } = setup(choices);
      await begin(user);
      await screen.findByText("1 of 2");
      const answers = screen.getByRole("group", { name: "Answers" });
      const picked = within(answers).getByRole("button", { name: /canal$/ });
      await user.click(picked);
      expect(await fed(RIGHT)).toBeInTheDocument();
      // Firefox and WebKit keep focus on the answer after it is disabled: the key goes there.
      expect(picked).toBeDisabled();
      fireEvent.keyDown(picked, { key: "Enter" });
      expect(await screen.findByText("2 of 2")).toBeInTheDocument();
    });

    it("the bar says the same number as the count beside it, before and after the answer", async () => {
      const { user } = setup(choices);
      await begin(user);
      await screen.findByText("1 of 2");
      const bar = screen.getByRole("progressbar", { name: "Session progress" });
      expect(bar).toHaveAttribute("aria-valuetext", "1 of 2");
      await user.keyboard("1");
      expect(await fed(RIGHT)).toBeInTheDocument();
      expect(bar).toHaveAttribute("aria-valuetext", "1 of 2");
      await user.keyboard("{Enter}");
      await screen.findByText("2 of 2");
      expect(bar).toHaveAttribute("aria-valuetext", "2 of 2");
    });

    // "Goes on after the speaker in the band was clicked" is in ExerciseCard.test.tsx, where the
    // Enter routing lives, with spies instead of counting the voice's calls.

    it("is left to a button reached with Tab", async () => {
      const speak = stubSpeech([{ lang: "nl-NL" }]);
      const { user } = setup(choices);
      await begin(user);
      await user.keyboard("1");
      expect(await fed(RIGHT)).toBeInTheDocument();
      await user.keyboard("{Tab}");
      // The speaker in the band; the prompt's speaker has the same name.
      const band = within(document.querySelector<HTMLElement>(".ex-strip")!);
      band.getByRole("button", { name: "Play de gracht" }).focus();
      speak.mockClear();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(speak).toHaveBeenCalled());
      expect(screen.getByText("1 of 2")).toBeInTheDocument();
    });

    it("checks a typed answer after Hint was clicked", async () => {
      const typed = MOCK_EXERCISES.find((e) => e.kind === "cloze-typed")!; // answer "brug"
      const { answers, user } = setup([typed]);
      await begin(user);
      await screen.findByLabelText("Your answer");
      await user.click(screen.getByRole("button", { name: "Reveal a letter" }));
      expect(screen.getByLabelText("Your answer")).toHaveFocus();
      await user.keyboard("brug{Enter}");
      await waitFor(() => expect(answers).toEqual([{ id: typed.id, answer: "brug" }]));
    });

    it("goes on from a new word after its speaker was clicked, and from matched pairs", async () => {
      const meet = {
        id: "meet-gracht",
        kind: "meet",
        skill: "recognition",
        key: "gracht",
        instruction: "New word",
        prompt: { text: "de gracht", hint: "canal" },
        answer: "de gracht",
      } as Exercise;
      const pairs = {
        id: "pairs-1",
        kind: "pairs",
        skill: "recognition",
        key: "brug",
        instruction: "Tap the pairs",
        prompt: { text: "" },
        pairs: [
          { nl: "de brug", en: "bridge" },
          { nl: "de sleutel", en: "key" },
        ],
        answer: "",
      } as Exercise;
      const { user } = setup([meet, pairs, choices[0]!]);
      await begin(user);
      await user.click(await screen.findByRole("button", { name: "Play de gracht" }));
      await user.keyboard("{Enter}");
      const dutch = await screen.findByRole("group", { name: "Dutch" });
      const meanings = screen.getByRole("group", { name: "Meanings" });
      // Not before every pair is matched.
      await user.keyboard("{Enter}");
      expect(screen.getByText("2 of 3")).toBeInTheDocument();
      await user.click(within(dutch).getByRole("button", { name: "de brug" }));
      await user.click(within(meanings).getByRole("button", { name: "bridge" }));
      await user.click(within(dutch).getByRole("button", { name: "de sleutel" }));
      await user.click(within(meanings).getByRole("button", { name: "key" }));
      await user.keyboard("{Enter}");
      expect(await screen.findByText("3 of 3")).toBeInTheDocument();
    });

    // "Moves on once when pressed twice" is a practiceSession test; on screen, "Continue moves
    // on after 120 ms, once" presses twice in the slide with fake timers.

    it("ends the lesson when it asks whether to end, and does nothing to the exercise", async () => {
      const { answers, user } = setup(choices);
      await begin(user);
      await user.keyboard("1");
      expect(await fed(RIGHT)).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(screen.getByRole("group", { name: "End the session?" })).toBeInTheDocument();
      await user.keyboard("{Enter}");
      expect(await screen.findByText("1 of 1 correct.")).toBeInTheDocument();
      expect(answers).toHaveLength(1);
    });
  });

  it("skips dictation without a Dutch voice and says so", async () => {
    const list = [
      ...MOCK_EXERCISES.filter((e) => e.kind === "dictation"),
      ...MOCK_EXERCISES.filter((e) => e.kind === "gender").slice(0, 1),
    ];
    const { answers, user } = setup(list);
    await begin(user);
    // the dictation is skipped asynchronously: wait for the gender exercise before typing
    await screen.findByText("de or het?");
    await user.keyboard("d");
    expect(await fed(/^(Nice|Good|Well done|Yes|Right|\d+ right in a row)$/)).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(await screen.findByText(/1 listening exercise was skipped/)).toBeInTheDocument();
    expect(answers).toHaveLength(1);
  });
});

describe("I know it on a new word", () => {
  const word = (kind: "meet" | "word-choice", key: string) =>
    ({
      id: `${kind}-${key}`,
      kind,
      skill: "recognition",
      key,
      instruction: kind === "meet" ? "New word" : "Choose the word",
      prompt: { text: key, hint: `${key}-en` },
      ...(kind === "meet" ? {} : { choices: [key, "boom"] }),
      answer: key,
    }) as Exercise;
  const meet = (key: string) => word("meet", key);
  const choice = (key: string) => word("word-choice", key);
  const UNDO = { cards: [] };
  // The clock stands still: a test says when the time after a mark has passed.
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => void vi.setSystemTime(Date.now() + ms);

  /** A lesson begun with words in Vuurtoren, or in Anki. */
  async function lessonOf(
    exercises: Exercise[],
    { native = true, ...over }: { native?: boolean } & Partial<AppServices> = {},
  ) {
    const base = createMockServices({ latencyMs: 0, native });
    const services: AppServices = {
      ...base,
      startPractice: async () => exercises,
      inspectWord: async (key) => ({ key }) as InspectorEntry,
      markKnown: vi.fn(async () => ({ undo: UNDO })),
      undoKnown: vi.fn(async () => {}),
      ...over,
    };
    const history = createMemoryHistory({ initialEntries: ["/practice?words=kat"] });
    const view = render(<App services={services} history={history} />);
    await begin(userEvent.setup());
    await screen.findByRole("button", { name: /Got it/ });
    return { services, history, ...view };
  }
  const known = () => screen.findByRole("button", { name: "I know it" });

  const LINE = ", marked just now";
  const line = () => screen.getAllByRole("status").find((el) => el.textContent === `Known${LINE}`);
  const button = (name: RegExp | string) => screen.getByRole("button", { name });
  const absent = (name: RegExp | string) => screen.queryByRole("button", { name });
  /** A save that settles when the test says so. */
  function held<T>(value: T) {
    let done = () => {};
    let fail = () => {};
    const run = vi.fn(
      () =>
        new Promise<T>((ok, no) => {
          done = () => ok(value);
          fail = () => no(new Error("full"));
        }),
    );
    return { run, done: () => act(async () => done()), fail: () => act(async () => fail()) };
  }

  it("I know it: the card stays with the line, Undo and Continue, and no toast", async () => {
    const { services } = await lessonOf([meet("kat"), choice("huis"), choice("kat")]);
    await userEvent.click(await known());
    expect(line()).toBeInTheDocument();
    expect(screen.getByText("kat-en")).toBeVisible();
    expect(absent("I know it")).toBeNull();
    expect(absent(/Got it/)).toBeNull();
    expect(button("Undo")).toBeEnabled();
    expect(button(/Continue/)).toHaveFocus();
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    expect(screen.queryByText("Marked as known")).toBeNull();
    expect(services.markKnown).toHaveBeenCalledTimes(1);
  });

  it("Undo gives the two buttons back, and I know it works again", async () => {
    const { services } = await lessonOf([meet("kat"), choice("huis"), choice("kat")]);
    await userEvent.click(await known());
    await userEvent.click(button("Undo"));
    expect(await known()).toHaveFocus();
    expect(button(/Got it/)).toBeEnabled();
    expect(line()).toBeUndefined();
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    expect(screen.queryByText("Not marked as known anymore")).toBeNull();
    expect(services.undoKnown).toHaveBeenCalledWith(UNDO);
    await userEvent.click(await known());
    expect(line()).toBeInTheDocument();
    expect(services.markKnown).toHaveBeenCalledTimes(2);
  });

  it("Continue goes to the next card, and the word leaves the count then", async () => {
    await lessonOf([meet("kat"), meet("huis"), choice("kat"), choice("huis")]);
    await userEvent.click(await known());
    expect(screen.getByText("1 of 4")).toBeInTheDocument();
    pass(300);
    await userEvent.click(button(/Continue/));
    expect(await screen.findByText("huis-en")).toBeVisible();
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(await known()).toBeEnabled();
    expect(button(/Got it/)).toBeEnabled();
    expect(line()).toBeUndefined();
  });

  it("Enter is Continue after the mark", async () => {
    await lessonOf([meet("kat"), meet("huis"), choice("huis")]);
    await userEvent.click(await known());
    pass(300);
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("huis-en")).toBeVisible();
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
  });

  it("by keyboard: Tab to I know it, Enter marks, Enter continues", async () => {
    const user = userEvent.setup();
    const { services } = await lessonOf([meet("kat"), meet("huis"), choice("huis")]);
    const mark = await known();
    await user.tab();
    while (document.activeElement !== mark) await user.tab();
    await user.keyboard("{Enter}");
    expect(line()).toBeInTheDocument();
    pass(300);
    await user.keyboard("{Enter}");
    expect(await screen.findByText("huis-en")).toBeVisible();
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(services.markKnown).toHaveBeenCalledTimes(1);
  });

  it.each(["click", "Enter"])(
    "a %s in the first 300 ms after the mark does nothing",
    async (by) => {
      await lessonOf([meet("kat"), meet("huis"), choice("huis")]);
      await userEvent.click(await known());
      const press = () =>
        by === "click" ? userEvent.click(button(/Continue/)) : userEvent.keyboard("{Enter}");
      await press();
      pass(299);
      await press();
      // Past the slide, had it begun.
      await act(() => new Promise((done) => setTimeout(done, 200)));
      expect(line()).toBeInTheDocument();
      expect(screen.getByText("kat-en")).toBeVisible();
      pass(1);
      await press();
      expect(await screen.findByText("huis-en")).toBeVisible();
    },
  );

  it("Undo works in the first 300 ms after the mark", async () => {
    const { services } = await lessonOf([meet("kat"), choice("kat")]);
    await userEvent.click(await known());
    await userEvent.click(button("Undo"));
    expect(services.undoKnown).toHaveBeenCalledTimes(1);
  });

  it("two quick presses mark once, and nothing else can be pressed meanwhile", async () => {
    const mark = held({ undo: UNDO });
    await lessonOf([meet("kat"), meet("huis"), choice("kat")], { markKnown: mark.run });
    const first = await known();
    act(() => {
      first.click();
      first.click();
      button(/Got it/).click();
    });
    await waitFor(() => expect(mark.run).toHaveBeenCalledTimes(1));
    expect(button("I know it")).toBeDisabled();
    expect(button(/Got it/)).toBeDisabled();
    await mark.done();
    expect(line()).toBeInTheDocument();
    expect(screen.getByText("kat-en")).toBeVisible();
    expect(mark.run).toHaveBeenCalledTimes(1);
  });

  it("while Undo is saved, neither Undo nor Continue does a second thing", async () => {
    const undo = held<void>(undefined);
    await lessonOf([meet("kat"), meet("huis"), choice("kat")], { undoKnown: undo.run });
    await userEvent.click(await known());
    const back = button("Undo");
    act(() => {
      back.click();
      back.click();
      button(/Continue/).click();
    });
    expect(button("Undo")).toBeDisabled();
    expect(button(/Continue/)).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByText("kat-en")).toBeVisible();
    await undo.done();
    expect(undo.run).toHaveBeenCalledTimes(1);
    expect(button(/Got it/)).toBeEnabled();
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
  });

  it("a mark that fails keeps the card", async () => {
    await lessonOf([meet("kat"), choice("kat")], {
      markKnown: () => Promise.reject(new Error("full")),
    });
    await userEvent.click(await known());
    expect(await screen.findByText("Could not mark the word as known")).toBeVisible();
    expect(screen.getByText("full")).toBeVisible();
    expect(button(/Got it/)).toBeEnabled();
    expect(button("I know it")).toBeEnabled();
    expect(button("I know it")).toHaveFocus();
    expect(line()).toBeUndefined();
  });

  it("an Undo that fails says so, and the word stays marked", async () => {
    await lessonOf([meet("kat"), choice("huis")], {
      undoKnown: () => Promise.reject(new Error("full")),
    });
    await userEvent.click(await known());
    await userEvent.click(button("Undo"));
    expect(await screen.findByText("Could not undo")).toBeVisible();
    expect(line()).toBeInTheDocument();
    expect(button("Undo")).toBeEnabled();
    expect(button("Undo")).toHaveFocus();
    expect(button(/Continue/)).toBeEnabled();
  });

  /** Leaves for Words and comes back: the kept lesson. */
  async function leaveAndReturn(history: ReturnType<typeof createMemoryHistory>) {
    act(() => history.push("/words"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull());
    act(() => history.push("/practice?words=kat"));
    await screen.findByRole("region", { name: "Exercise" });
  }

  it("left after the mark, the lesson goes on without the word", async () => {
    const { services, history } = await lessonOf([meet("kat"), meet("huis"), choice("kat")]);
    await userEvent.click(await known());
    await leaveAndReturn(history);
    expect(screen.getByText("huis-en")).toBeVisible();
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
    expect(services.undoKnown).not.toHaveBeenCalled();
  });

  it("left when the marked word was all that remained: the start page, no lesson to go on with", async () => {
    const { services, history } = await lessonOf([meet("kat"), choice("kat")]);
    await userEvent.click(await known());
    act(() => history.push("/words"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull());
    act(() => history.push("/practice?words=kat"));
    expect(await screen.findByRole("button", { name: /^Start/ })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull();
    expect(services.undoKnown).not.toHaveBeenCalled();
  });

  it("left while the mark is saved, the lesson goes on without the word", async () => {
    const mark = held({ undo: UNDO });
    const { history } = await lessonOf([meet("kat"), meet("huis"), choice("kat")], {
      markKnown: mark.run,
    });
    await userEvent.click(await known());
    await waitFor(() => expect(mark.run).toHaveBeenCalled());
    act(() => history.push("/words"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull());
    await mark.done();
    act(() => history.push("/practice?words=kat"));
    await screen.findByRole("region", { name: "Exercise" });
    expect(screen.getByText("huis-en")).toBeVisible();
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
  });

  it.each([
    ["saved", "kat-en", "1 of 3"],
    ["failed", "huis-en", "1 of 1"],
  ])("left while Undo is saved, and it %s: the lesson agrees", async (how, meaning, count) => {
    const undo = held<void>(undefined);
    const { history } = await lessonOf([meet("kat"), meet("huis"), choice("kat")], {
      undoKnown: undo.run,
    });
    await userEvent.click(await known());
    await userEvent.click(button("Undo"));
    act(() => history.push("/words"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull());
    await (how === "saved" ? undo.done() : undo.fail());
    act(() => history.push("/practice?words=kat"));
    await screen.findByRole("region", { name: "Exercise" });
    expect(screen.getByText(meaning)).toBeVisible();
    expect(screen.getByText(count)).toBeInTheDocument();
  });

  it("no I know it with words in Anki", async () => {
    await lessonOf([meet("kat"), choice("kat")], { native: false });
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
  });
});

describe("Practice keys list", () => {
  it("lists D and H for de and het, as the lesson takes them", async () => {
    // A computer window, where the keys list shows.
    vi.stubGlobal(
      "matchMedia",
      vi.fn((q: string) => ({
        matches: q.includes("min-width"),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        onchange: null,
        dispatchEvent: () => false,
      })),
    );
    setup();
    const keys = (await screen.findByRole("heading", { name: "Keys in a lesson" })).parentElement!;
    expect(within(keys).getByText("D")).toBeInTheDocument();
    expect(within(keys).getByText("H")).toBeInTheDocument();
    expect(within(keys).getByText(/de or het/)).toBeInTheDocument();
  });
});

describe("a sentence the AI can't check", () => {
  const sentence = (id: string): Exercise => ({
    id,
    kind: "use",
    skill: "form",
    key: id,
    instruction: "Write a sentence with this word",
    prompt: { text: id },
    answer: "",
  });
  beforeEach(() => vi.mocked(playSound).mockClear());
  const LEAD =
    "The AI could not check your sentence. If you go on, it will not count as right or wrong.";

  /** The lesson's AI check fails with `cause`; the other exercises are graded as usual. */
  async function failing(
    exercises: Exercise[],
    cause: Error = new AIError("x", "rate-limit", 429),
  ) {
    const app = setup(exercises);
    const graded = app.services.answerExercise;
    const check = vi.fn(async (exercise: Exercise, attempt: AttemptInput) => {
      if (exercise.kind === "use") throw new AICheckError(cause);
      return graded(exercise, attempt);
    });
    app.services.answerExercise = check;
    await begin(app.user);
    return { ...app, check };
  }
  const field = () => screen.getByRole("textbox", { name: "Your answer" });
  async function write(user: ReturnType<typeof userEvent.setup>) {
    await user.type(
      await screen.findByRole("textbox", { name: "Your answer" }),
      "Ik fiets.{Enter}",
    );
    return screen.findByRole("alert");
  }

  it("says so once, keeps the sentence, and Check sends it again", async () => {
    const { user, check } = await failing([sentence("fiets"), sentence("huis")]);
    const alert = await write(user);
    expect(alert).toHaveTextContent(
      `${LEAD} Your AI provider is asking you to wait. Try again in a few minutes.`,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(field()).toHaveValue("Ik fiets.");
    expect(field()).toHaveFocus();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    // Nothing to fix in Settings for this cause.
    expect(screen.queryByRole("link", { name: "AI settings →" })).not.toBeInTheDocument();
    // While it checks again, the error and Continue are gone.
    check.mockImplementationOnce(() => new Promise(() => undefined));
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(check).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
  });

  it("Continue goes on, and the end page does not count that sentence", async () => {
    const choice = MOCK_EXERCISES.find((e) => e.kind === "meaning-choice")!;
    const { user } = await failing([choice, sentence("fiets")]);
    await user.keyboard(String(choice.choices!.indexOf(choice.answer) + 1));
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    await write(user);
    // The last one: the button says Finish, as the lesson's own does.
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByRole("heading", { name: "Lesson done" })).toBeInTheDocument();
    expect(screen.getByText("1 of 1 correct.")).toBeInTheDocument();
    expect(playSound).toHaveBeenCalledWith("done", expect.anything());
    expect(screen.queryByRole("button", { name: "fiets" })).not.toBeInTheDocument();
  });

  it("a lesson with only that sentence ends without a score, a chime or a lesson today", async () => {
    const { user } = await failing([sentence("fiets")]);
    await write(user);
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("No exercises were answered.")).toBeInTheDocument();
    expect(document.querySelector(".done-ring")).toBeNull();
    expect(playSound).not.toHaveBeenCalledWith("done", expect.anything());
    expect(screen.queryByText(/0\/0/)).not.toBeInTheDocument();
    expect(screen.queryByText(/lessons? today/)).not.toBeInTheDocument();
    expect(localStorage.getItem("vuurtoren.practice.today")).toBeNull();
  });

  it("offers the AI settings for a refused key, and coming back finds the same exercise", async () => {
    const { user, history } = await failing(
      [sentence("fiets"), sentence("huis")],
      new AIError("401: bad key", "auth", 401),
    );
    await write(user);
    await user.click(screen.getByRole("link", { name: "AI settings →" }));
    await waitFor(() => expect(history.location.pathname).toBe("/settings"));
    expect(history.location.search).toContain("section=ai");
    // The lesson is off the screen before we go back.
    expect(await screen.findByRole("button", { name: "Test connection" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Your answer" })).not.toBeInTheDocument();
    history.back();
    expect(await screen.findByText("1 of 2")).toBeInTheDocument();
    expect(field()).toHaveValue("");
  });

  it("says a locked key is locked, with Continue and the AI settings", async () => {
    const { user } = await failing([sentence("fiets")], new AILockedError());
    expect(await write(user)).toHaveTextContent(
      `${LEAD} Your API key is locked. Open Settings → AI settings, enter your passphrase under Unlock saved key and press Unlock.`,
    );
    expect(screen.getByRole("button", { name: "Finish" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "AI settings →" })).toBeInTheDocument();
  });

  it("stops the check when the learner leaves, and keeps the exercise unanswered", async () => {
    const app = setup([sentence("fiets"), sentence("huis")]);
    let signal: AbortSignal | undefined;
    app.services.answerExercise = vi.fn((_x, _a, s?: AbortSignal) => {
      signal = s;
      return new Promise<never>(() => undefined);
    });
    await begin(app.user);
    await app.user.type(
      await screen.findByRole("textbox", { name: "Your answer" }),
      "Ik fiets.{Enter}",
    );
    expect(signal?.aborted).toBe(false);
    void app.history.push("/settings?section=ai");
    await screen.findByRole("button", { name: "Test connection" });
    expect(signal?.aborted).toBe(true);
    app.history.back();
    expect(await screen.findByText("1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your answer" })).toBeInTheDocument();
  });

  it("offers no Continue when saving an answer fails", async () => {
    const app = setup([sentence("fiets")]);
    app.services.answerExercise = async () => {
      throw new Error("Disk is full");
    };
    await begin(app.user);
    expect(await write(app.user)).toHaveTextContent(/^Disk is full$/);
    expect(screen.queryByRole("button", { name: "Finish" })).not.toBeInTheDocument();
  });
});
