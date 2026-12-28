/**
 * /lesson, the day's lesson: it asks what Today's card said, over the real services with a
 * database in memory. Stubs only where a service has to fail, wait or be without a voice.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEvent } from "@app/db";
import { type DayPlan, type Exercise, UNGRADED, ref } from "@app/core";
import { App } from "../../App.js";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";
import { practicableTopics } from "../../services/grammarLevels.js";
import { createMockServices } from "../../services/mock.js";
import {
  DAY,
  DAY0,
  MIN,
  type Kit,
  type TodayKit,
  closeAll,
  todaySetup,
  usedApp,
  AT_9,
  scheduleDue,
  cards as cardsOf,
} from "../../services/todayTestKit.js";
import type { AppServices, TodayLesson } from "../../services/types.js";
import { OPTIONS_KEY } from "../practiceOptions.js";
import { clearLesson } from "../practiceReturn.js";
import { NEW_TEXTS } from "../../texts050.js";
import { cards, dayOf, lesson as lessonOf } from "./testDay.js";
import { resultRested } from "./testResult.js";

const TOPICS = Object.fromEntries(
  [...practicableTopics("A1"), ...practicableTopics("A2")].map((t) => [t, 40]),
);
const NO_VOICE = /This device has no Dutch voice/;

beforeEach(() => {
  clearLesson();
  writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
});
afterEach(async () => {
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  await closeAll();
});

/** The app over the services of `kit`, and every exercise that was answered. */
function open(kit: TodayKit, { at = "/", more = {} as Partial<AppServices> } = {}) {
  const asked: Exercise[] = [];
  const startToday = vi.fn(kit.services.startToday);
  const services = {
    ...createMockServices({ latencyMs: 0, native: true }),
    ...kit.services,
    startToday,
    answerExercise: async (...a: Parameters<AppServices["answerExercise"]>) => {
      const result = await kit.services.answerExercise(...a);
      asked.push(a[0]);
      return result;
    },
    ...more,
  } as AppServices;
  const history = createMemoryHistory({ initialEntries: [at] });
  const { unmount } = render(<App services={services} history={history} />);
  return {
    history,
    startToday,
    user: userEvent.setup(),
    at: () => history.location.pathname,
    /** The answers of the lesson itself, without second goes. */
    answers: () => asked.filter((e) => !UNGRADED.has(e.kind) && !/-(again|more)$/.test(e.id)),
    /** The app closes: only what was saved is left. */
    close: () => {
      unmount();
      clearLesson();
    },
  };
}
type Opened = ReturnType<typeof open>;

/** A day of three grammar lessons: 8, 8 and 7 exercises, and no flashcards before them. */
const day = async (o: Partial<Kit> = {}) => {
  const kit = await todaySetup({
    starter: [],
    settings: { lessonSize: 5, minutesPerDay: 45 },
    topicCounts: TOPICS,
    topicSentences: TOPICS,
    events: usedApp(),
    ...o,
  });
  await kit.services.today();
  await kit.services.todayCounted();
  return kit;
};
/** The same services over a day with nothing to do. */
const emptyDay = () =>
  todaySetup({ starter: [], settings: { lessonSize: 5, minutesPerDay: 45 }, events: usedApp() });

/** How many exercises Today's card says the next lesson has, and how many of it are done. */
async function card() {
  const plate = (await screen.findByRole("heading", { name: "Lesson" })).closest(
    ".td-plate",
  ) as HTMLElement;
  const start = within(plate).getByRole("link", { name: "Continue" });
  await waitFor(() => expect(plate).toHaveTextContent(/About \d+ minutes?/));
  const halfway = /You stopped after (\d+) of (\d+)/.exec(plate.textContent!);
  if (halfway) return { start, done: Number(halfway[1]), total: Number(halfway[2]) };
  const total = Number(/(\d+) grammar exercises/.exec(plate.textContent!)![1]);
  return { start, done: 0, total };
}

const counts = () => document.querySelector(".k-lesson-counts [role=status]")?.textContent ?? "";
const bar = () =>
  screen.getByRole("progressbar", { name: "This lesson" }).getAttribute("aria-valuetext");
const inLesson = () => screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
/** The panel after an answer, in the place of the bottom bar. */
const panel = () => document.querySelector<HTMLElement>(".k-result");
const shownId = () =>
  `${document.querySelector(".practice-card")?.textContent} ${panel()?.textContent}`;

/** Answers the question on the screen with the keys, right or wrong. */
async function answerOne(app: Opened) {
  const card = document.querySelector<HTMLElement>(".practice-card")!;
  const field = card.querySelector<HTMLInputElement>("input, textarea");
  const tiles = within(card).queryByRole("group", { name: "Words" });
  if (field) await app.user.type(field, "fout{Enter}");
  else if (tiles) {
    const n = within(tiles).getAllByRole("button").length;
    for (let i = 1; i <= n; i++) await app.user.keyboard(String(i));
    await app.user.keyboard("{Enter}");
  } else await app.user.keyboard("1");
}

/** Answers what is on the screen with the keys, right or wrong, until `enough` or the end. */
async function answerUntil(app: Opened, enough: () => boolean) {
  for (let step = 0; step < 200; step++) {
    if (
      enough() ||
      screen.queryByRole("heading", {
        name: /^(Your lesson is done|Lesson \d+ of \d+ is done|Done for today)$/,
      })
    )
      return;
    const before = shownId();
    const card = document.querySelector<HTMLElement>(".practice-card");
    // After the last answer the day is read before its page comes.
    if (!card) {
      await screen.findByRole("heading", { level: 1, name: /done$|^Done for today$/ });
      return;
    }
    const go = panel() && within(panel()!).queryByRole("button", { name: /^(Continue|Finish)/ });
    if (go) {
      await resultRested();
      await app.user.keyboard("{Enter}");
    } else await answerOne(app);
    await waitFor(() => expect(shownId()).not.toBe(before));
  }
  throw new Error("the lesson does not end");
}

/** Start on Today's card, all of the lesson, and back on Today: what was said is what was asked. */
async function wholeLesson(app: Opened) {
  const said = await card();
  const before = app.answers().length;
  await app.user.click(said.start);
  await inLesson();
  const left = said.total - said.done;
  // Missed before in this run of the app: their second goes still come, and count for nothing.
  expect(counts().replace(/\d+ to retry, /, "")).toBe(
    `${said.done ? `${said.done} answered, ` : ""}${left} exercise${left === 1 ? "" : "s"} to go`,
  );
  expect(bar()).toBe(`${said.done + 1} of ${said.total}`);
  await answerUntil(app, () => false);
  expect(app.answers().length - before).toBe(left);
  // The end of a day's lesson takes a press from 300 ms on.
  const away = await screen.findByRole("link", { name: /^(Stop here|Back to Today)$/ });
  await act(() => new Promise<void>((r) => setTimeout(r, 310)));
  await app.user.click(away);
  return said;
}

describe("what Today's card says is what the lesson asks", () => {
  it("three lessons on one day, and then none", async () => {
    const app = open(await day());
    for (const total of [8, 8, 7]) expect(await wholeLesson(app)).toMatchObject({ done: 0, total });
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeVisible();
    const asked = app.answers().flatMap((e) => e.planRefs ?? []);
    expect([asked.length, new Set(asked).size]).toEqual([23, 23]);
  }, 60_000);

  it.each(["×", "a restart"])(
    "a lesson left halfway goes on after %s",
    async (how) => {
      const kit = await day();
      let app = open(kit);
      await app.user.click((await card()).start);
      await inLesson();
      await answerUntil(app, () => app.answers().length === 2);
      const first = app.answers().flatMap((e) => e.planRefs ?? []);
      if (how === "×") {
        await app.user.click(screen.getByRole("button", { name: "Close the lesson" }));
        await waitFor(() => expect(app.at()).toBe("/"));
        await screen.findByText("You stopped after 2 of 8");
      } else {
        app.close();
        app = open(kit);
      }
      const had = app.answers().length;
      expect(await wholeLesson(app)).toMatchObject({ done: 2, total: 8 });
      const rest = app
        .answers()
        .slice(had)
        .flatMap((e) => e.planRefs ?? []);
      expect(new Set([...first, ...rest]).size).toBe(8);
      expect(await card()).toMatchObject({ done: 0, total: 8 });
    },
    60_000,
  );

  it("× after a miss: its second go still comes after Continue", async () => {
    const app = open(await day());
    await app.user.click((await card()).start);
    await inLesson();
    // A miss, seen by its second go under "to retry".
    await answerUntil(app, () => / to retry/.test(counts()));
    const done = app.answers().length;
    const retry = /\d+ to retry/.exec(counts())![0];
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    await screen.findByText(/^You stopped after/);
    await app.user.click((await card()).start);
    await inLesson();
    expect(counts()).toBe(`${done} answered, ${retry}, ${8 - done} exercises to go`);
  }, 60_000);

  it("a reload in the lesson goes on at the first item without an answer", async () => {
    const kit = await day();
    const app = open(kit, { at: "/lesson" });
    await inLesson();
    await answerUntil(app, () => app.answers().length === 3);
    app.close();
    const again = open(kit, { at: "/lesson" });
    await inLesson();
    expect(counts().replace(/\d+ to retry, /, "")).toBe("3 answered, 5 exercises to go");
    expect(bar()).toBe("4 of 8");
    await answerUntil(again, () => false);
    expect(again.answers()).toHaveLength(5);
  }, 60_000);

  it("an exercise that was answered elsewhere since is not asked again", async () => {
    const kit = await day();
    const app = open(kit);
    await app.user.click((await card()).start);
    await inLesson();
    await answerUntil(app, () => app.answers().length === 1);
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    // Two more of the lesson are answered elsewhere, as on another device.
    const rest = (await kit.services.startToday())!.exercises.filter((e) => !UNGRADED.has(e.kind));
    for (const e of rest.slice(0, 2))
      await kit.services.answerExercise(e, {
        exerciseId: e.id,
        answer: e.answer,
        hintsUsed: 0,
        ms: 900,
      });
    act(() => app.history.push("/practice"));
    await waitFor(() => expect(app.at()).toBe("/practice"));
    act(() => app.history.push("/"));
    await screen.findByText("You stopped after 3 of 8");
    expect(await wholeLesson(app)).toMatchObject({ done: 3, total: 8 });
  }, 60_000);

  it("Start right after × opens the lesson that the new card says", async () => {
    const kit = await day();
    let read: Promise<void> | null = null;
    const app = open(kit, {
      more: {
        today: async (o) => {
          await read;
          return kit.services.today(o);
        },
      },
    });
    await app.user.click((await card()).start);
    await inLesson();
    await answerUntil(app, () => app.answers().length === 8);
    let free!: () => void;
    read = new Promise((done) => (free = done));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    // The card of before the lesson is old: it does not show, so nobody can start from it.
    await screen.findByRole("heading", { level: 1 });
    expect(document.querySelector(".td-plate .k-btn--primary")).toBeNull();
    free();
    const now = await card();
    expect(now).toMatchObject({ done: 0, total: 8 });
    await app.user.click(now.start);
    await inLesson();
    expect(counts()).toBe("8 exercises to go");
  }, 60_000);

  it("an answer that is still being saved makes the card old", async () => {
    const kit = await day();
    let save!: () => void;
    const gate = new Promise<void>((done) => (save = done));
    let sent = 0;
    const app = open(kit, {
      more: {
        answerExercise: async (...a) => {
          if (!UNGRADED.has(a[0].kind)) sent++;
          await gate;
          return kit.services.answerExercise(...a);
        },
      },
    });
    await app.user.click((await card()).start);
    await inLesson();
    await answerOne(app);
    await waitFor(() => expect(sent).toBe(1));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    const { start } = await card();
    await app.user.click(start);
    expect(start).toHaveAttribute("aria-busy", "true");
    expect(app.at()).toBe("/");
    await act(async () => save());
    await inLesson();
    expect(counts()).toMatch(/^1 answered, .*7 exercises to go$/);
  }, 60_000);

  it("a save that never ends keeps no later lesson closed", async () => {
    const kit = await day();
    let hung = false;
    const app = open(kit, {
      at: "/lesson?from=today",
      more: {
        answerExercise: async (...a) => {
          if (UNGRADED.has(a[0].kind)) return kit.services.answerExercise(...a);
          hung = true;
          return new Promise(() => {});
        },
      },
    });
    await inLesson();
    await answerOne(app);
    await waitFor(() => expect(hung).toBe(true));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    await app.user.click((await card()).start);
    await screen.findByRole("region", { name: "Exercise" }, { timeout: 8000 });
    expect(counts()).toBe("8 exercises to go");
  }, 60_000);

  it("an answer still being saved is waited for, and not asked again", async () => {
    const kit = await day();
    let save!: () => void;
    const gate = new Promise<void>((done) => (save = done));
    const sent: string[] = [];
    const app = open(kit, {
      at: "/lesson?from=today",
      more: {
        answerExercise: async (...a) => {
          sent.push(a[0].key);
          if (sent.length === 1) await gate;
          return kit.services.answerExercise(...a);
        },
      },
    });
    await inLesson();
    await answerUntil(app, () => {
      const card = document.querySelector(".practice-card")!;
      return !within(card as HTMLElement).queryByRole("button", { name: /^Got it/ });
    });
    await answerOne(app);
    await waitFor(() => expect(sent).toHaveLength(1));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    await app.user.click((await card()).start);
    await act(async () => save());
    await inLesson();
    expect(counts()).toMatch(/^1 answered, .*7 exercises to go$/);
  }, 60_000);
});

it("goes on over 4:00, and its answers count for the new day", async () => {
  const kit = await day({ now: DAY0 + DAY - 2 * MIN });
  const app = open(kit, { at: "/lesson" });
  await inLesson();
  await answerUntil(app, () => app.answers().length === 1);
  kit.clock.set(DAY0 + DAY + 2 * MIN);
  await answerUntil(app, () => false);
  expect(app.answers()).toHaveLength(8);
  const of = (from: number) => kit.repo.answersBetween("nl", from, from + DAY);
  expect(await of(DAY0)).toHaveLength(1);
  // Second goes of the ones that were missed are answers too.
  expect((await of(DAY0 + DAY)).length).toBeGreaterThanOrEqual(7);
}, 60_000);

describe("the start", () => {
  it("asks with the voice of Today, and without the skills that are off", async () => {
    localStorage.setItem(
      OPTIONS_KEY,
      JSON.stringify({ skills: ["recognition", "recall", "listening"], size: 10, ai: false }),
    );
    const app = open(await day(), { at: "/lesson" });
    await inLesson();
    // No speech in this browser.
    expect(app.startToday).toHaveBeenCalledWith({ noVoice: true, off: ["form", "gender"] });
  });

  it("without a lesson it goes to Today", async () => {
    const app = open(await emptyDay(), { at: "/lesson" });
    await waitFor(() => expect(app.at()).toBe("/"));
  });

  it("a lesson that could not be made says so, and can be tried again", async () => {
    const kit = await day();
    const startToday = vi
      .fn<AppServices["startToday"]>()
      .mockRejectedValueOnce(new Error("no"))
      .mockImplementation(kit.services.startToday);
    const app = open(kit, { at: "/lesson", more: { startToday } });
    expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to Today" })).toBeVisible();
    await app.user.click(screen.getByRole("button", { name: "Try again" }));
    await inLesson();
    expect(counts()).toBe("8 exercises to go");
  });

  it("Esc on a lesson that could not be made does what Back does", async () => {
    const kit = await day();
    const startToday = vi.fn<AppServices["startToday"]>().mockRejectedValue(new Error("no"));
    const app = open(kit, { at: "/lesson", more: { startToday } });
    expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
  });

  it("waits in the lesson's own frame, and says Preparing only when it takes long", async () => {
    const app = open(await day(), {
      at: "/lesson",
      more: { startToday: () => new Promise(() => {}) },
    });
    const close = await screen.findByRole("button", { name: "Close the lesson" });
    expect(screen.getByRole("heading", { level: 1, name: "Lesson" })).toBeInTheDocument();
    expect(screen.queryByText("Preparing…")).toBeNull();
    expect(document.querySelector(".k-skeleton")).toBeNull();
    expect(await screen.findByText("Preparing…")).toBeVisible();
    await app.user.click(close);
    await waitFor(() => expect(app.at()).toBe("/"));
  });

  it("is named Lesson for a screen reader", async () => {
    open(await day(), { at: "/lesson" });
    await inLesson();
    expect(screen.getByRole("heading", { level: 1, name: "Lesson" })).toBeInTheDocument();
  });

  it("says once, at the start of a lesson with sentences, that there is no Dutch voice", async () => {
    const kit = await day();
    const made = (await kit.services.startToday())!;
    // Its first three places as sentences: those would have had listening.
    const refs = ["s:0", "s:1", "s:2"] as typeof made.lesson.refs;
    const startToday = async () => ({ ...made, lesson: { ...made.lesson, refs } });
    const app = open(kit, { at: "/lesson", more: { startToday } });
    await inLesson();
    expect(screen.getAllByText(NO_VOICE)).toHaveLength(1);
    const first = shownId();
    await answerUntil(app, () => shownId() !== first && app.answers().length === 1);
    await answerUntil(app, () => app.answers().length === 2);
    expect(screen.queryByText(NO_VOICE)).toBeNull();
  });

  it("a lesson of grammar only does not say it", async () => {
    open(await day(), { at: "/lesson" });
    await inLesson();
    expect(screen.queryByText(NO_VOICE)).toBeNull();
  });

  it("does not say it with a Dutch voice", async () => {
    const voices = [{ lang: "nl-NL", name: "Fleur" }];
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => voices,
      cancel: () => {},
      speak: () => {},
    });
    const app = open(await day(), { at: "/lesson" });
    await inLesson();
    expect(screen.queryByText(NO_VOICE)).toBeNull();
    expect(app.startToday).toHaveBeenCalledWith(expect.objectContaining({ noVoice: false }));
  });
});

it("a kept lesson with other answers than the day has does not go on", async () => {
  const word = (key: string) =>
    ({
      id: key,
      key,
      kind: "meaning-choice",
      skill: "recognition",
      instruction: "Choose the meaning",
      prompt: { text: key },
      choices: [`${key}-en`, "wrong"],
      answer: `${key}-en`,
    }) as Exercise;
  const lesson = { step: "lesson", refs: [], index: 1, of: 1 } as never;
  const [a, b, c] = ["een", "twee", "drie"].map(word) as [Exercise, Exercise, Exercise];
  const of = (exercises: Exercise[], done: number) => ({
    lesson,
    stepName: "Your words",
    exercises,
    before: { done, right: done },
  });
  // One more of the lesson was answered elsewhere; what is open is the same.
  const startToday = vi
    .fn<AppServices["startToday"]>()
    .mockResolvedValueOnce(of([a, b, c], 0))
    .mockResolvedValue(of([b, c], 2));
  const app = open(await day(), {
    at: "/lesson?from=today",
    more: { startToday, answerExercise: async () => ({ grade: "good", correct: true }) },
  });
  await inLesson();
  await app.user.keyboard("1");
  await screen.findByRole("button", { name: /^Continue/ });
  await app.user.keyboard("{Escape}");
  await waitFor(() => expect(app.at()).toBe("/"));
  act(() => app.history.push("/lesson?from=today"));
  await inLesson();
  expect(counts()).toBe("2 answered, 2 exercises to go");
});

it("back from a grammar page, a second go that is all that is left still comes", async () => {
  const base = { skill: "recognition", instruction: "Choose the meaning", key: "huis" } as const;
  const huis = {
    ...base,
    id: "huis",
    kind: "meaning-choice",
    prompt: { text: "huis" },
    choices: ["wrong", "house"],
    answer: "house",
    topic: "de-het",
    explanation: "It is het huis.",
  } as Exercise;
  const lesson = { step: "lesson", refs: [], index: 1, of: 2 } as never;
  const startToday = vi.fn<AppServices["startToday"]>(async () => ({
    lesson,
    stepName: "Your words",
    exercises: [huis],
    before: { done: 0, right: 0 },
  }));
  const app = open(await day(), {
    at: "/lesson?from=today",
    more: {
      startToday,
      answerExercise: async () => ({ grade: "again", correct: false }),
      comeBack: async () => ({ ...huis, id: "huis-again" }),
    },
  });
  await inLesson();
  await app.user.keyboard("1");
  const more = await screen.findByRole("button", { name: /^More about/ });
  // The panel takes no tap in the first 400 ms after it came.
  await act(() => new Promise((r) => setTimeout(r, 410)));
  await app.user.click(more);
  await waitFor(() => expect(app.at()).toBe("/grammar/de-het"));
  await app.user.click(await screen.findByRole("link", { name: /^Back/ }));
  await inLesson();
  expect(counts()).toBe("1 answered, 1 to retry");
  expect(startToday).toHaveBeenCalledOnce();
});

describe("a word looked up in a lesson (301d)", () => {
  const SENTENCE = "Een boot vaart door de grachten.";
  const asks = (id: string) =>
    ({
      id,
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
    }) as Exercise;
  /** The lesson with its first answer given, wrong, so that the sentence stands in the panel. */
  async function answered(more: Partial<AppServices> = {}) {
    const base = createMockServices({ latencyMs: 0, native: true, synced: true });
    const recordLookup = vi.fn<AppServices["recordLookup"]>(async () => {});
    const services = {
      ...base,
      recordLookup,
      today: async () => dayOf([lessonOf(2)]),
      startToday: async () => ({
        lesson: { step: "lesson", refs: ["s:0", "s:1"], index: 1, of: 1 },
        stepName: "Lesson",
        exercises: [asks("a"), asks("b")],
        before: { done: 0, right: 0 },
      }),
      ...more,
      inspectForm: async (form: string) => ({
        ...(await base.inspectForm("onbekendwoord", SENTENCE)),
        key: form === "grachten" ? "gracht" : form,
        lemma: form,
        surface: form,
        glosses: ["x"],
      }),
    } as unknown as AppServices;
    const history = createMemoryHistory({ initialEntries: ["/lesson?from=today"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    const press = async (word: string) => {
      // The card that is open has the word too.
      const lesson = document.querySelector<HTMLElement>(".k-lesson")!;
      const [el] = await within(lesson).findAllByRole("button", { name: word }, { timeout: 5000 });
      await user.click(el!);
      await screen.findByRole("region", { name: word });
    };
    await inLesson();
    await act(() => new Promise<void>((r) => setTimeout(r, 350)));
    await user.type(screen.getByRole("textbox"), "xx{Enter}");
    await waitFor(() => expect(panel()).not.toBeNull());
    await resultRested();
    return { user, press, recordLookup };
  }

  it("is written down once, the exercise's own word too", async () => {
    const { user, press, recordLookup } = await answered();
    await press("boot");
    await waitFor(() => expect(recordLookup.mock.calls).toEqual([["lesson", "boot"]]));
    await press("grachten");
    await waitFor(() => expect(recordLookup).toHaveBeenLastCalledWith("lesson", "gracht"));
    await press("boot");
    // The same word in the next exercise of this lesson.
    await user.click(within(panel()!).getByRole("button", { name: /^Continue/ }));
    await screen.findByRole("textbox");
    await act(() => new Promise<void>((r) => setTimeout(r, 350)));
    await user.type(screen.getByRole("textbox"), "xx{Enter}");
    await waitFor(() => expect(panel()).not.toBeNull());
    await resultRested();
    await press("boot");
    expect(recordLookup).toHaveBeenCalledTimes(2);
  });

  it("is not written down again after a reload in the same lesson", async () => {
    // Lesson 3 is not in memory, as after a reload. Its first exercise was answered before that.
    const lookedUpInLesson = vi.fn(async () => ["boot"]);
    const { press, recordLookup } = await answered({
      lookedUpInLesson,
      startToday: async () =>
        ({
          lesson: { step: "lesson", refs: ["s:0", "s:1", "s:2"], index: 3, of: 3 },
          stepName: "Lesson",
          exercises: [asks("a"), asks("b")],
          before: { done: 1, right: 0 },
        }) as unknown as TodayLesson,
    });
    expect(lookedUpInLesson).toHaveBeenCalledWith(["s:0", "s:1", "s:2"]);
    await press("boot");
    await press("grachten");
    await waitFor(() => expect(recordLookup.mock.calls).toEqual([["lesson", "gracht"]]));
  });
});

describe("what is a flashcard is not asked in a lesson", () => {
  const demo = (more: Partial<AppServices> = {}, at = "/lesson") => {
    const startToday = vi.fn<AppServices["startToday"]>();
    const services = {
      ...createMockServices({ latencyMs: 0, native: true, synced: true }),
      startToday,
      ...more,
    } as AppServices;
    const history = createMemoryHistory({ initialEntries: ["/grammar", at], initialIndex: 1 });
    render(<App services={services} history={history} />);
    return { history, startToday };
  };

  it("while a flashcard of today is open, /lesson leads to the flashcards", async () => {
    const { history, startToday } = demo({
      today: async () => dayOf([cards(59, 20), lessonOf(7, 6)]),
    });
    await waitFor(() => expect(history.location.href).toBe("/review?from=today"));
    expect(startToday).not.toHaveBeenCalled();
    // In its place: Back does not come through the lesson.
    expect(history.length).toBe(2);
  });

  it.each([
    ["/lesson?due=1&from=today", "/review?more=due&from=today"],
    ["/lesson?more=1&from=words", "/review?more=new&from=words"],
  ])("the old link %s leads to %s", async (at, to) => {
    const { history } = demo({ moreDueCards: async () => [1], moreNewCards: async () => [2] }, at);
    await waitFor(() => expect(history.location.pathname).toBe("/review"));
    const asked = (href: string) => Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(asked(history.location.href)).toEqual(asked(to));
    expect(history.length).toBe(2);
  });

  it.each([
    ["/lesson?due=1&from=today", "/"],
    ["/lesson?due=1&from=today&next=1", "/practice"],
    ["/lesson?more=1&from=words", "/words"],
  ])("without such words %s leads to %s, as it did", async (at, to) => {
    const { history } = demo({ moreDueCards: async () => [], moreNewCards: async () => [] }, at);
    await waitFor(() => expect(history.location.pathname).toBe(to));
    if (to === "/words") expect(await screen.findByText(NEW_TEXTS.nothingHere)).toBeVisible();
  });
});

describe("only sentences are left, and there is no internet", () => {
  const NEEDS = /^Practice needs the server/;
  /** A day of three sentences, over the real services with a server that is away. */
  const sentencesOnly = async (at: { away: boolean }) => {
    const words = ["boot", "gracht", "brug"];
    const sentence = (w: string) => ({
      ...{ text: `Hier is ${w} nu.`, translation: `Here is ${w} now.`, source: "tatoeba" },
      target: [8, 8 + w.length],
    });
    /** Remembered on two days, and not due. */
    const remembered = (cardId: number) =>
      [9, 5].map((ago) => {
        const at = AT_9 - ago * DAY;
        const schedule = scheduleDue(DAY0 + 5 * DAY, at);
        const answer = { type: "CardReviewed", lang: "nl", cardId, rating: 3, at } as const;
        return { ...answer, durationMs: 5000, schedule } as AppEvent;
      });
    const kit = await todaySetup({
      ...{ starter: [], topicCounts: {}, topicSentences: {} },
      events: [
        ...usedApp(),
        cardsOf(words.map((key, i) => ({ key, id: 500 + i }))),
        ...words.flatMap((_, i) => remembered(500 + i)),
      ],
      practice: {
        data: {
          ...{ degraded: () => at.away, forms: async () => ({}), similar: async () => ({}) },
          sentences: async (_: string, lemmas: string[]) =>
            at.away ? {} : Object.fromEntries(lemmas.map((l) => [l, [sentence(l)]])),
        } as never,
      },
    });
    const items = [0, 1, 2].map(ref.sentence);
    const plan = {
      ...{ day: DAY0, dayEnd: DAY0 + DAY, stop: "A1", minutes: 20, pace: 30, lessonSize: 10 },
      ...{ cardPace: 9, steps: [{ kind: "sentences", items }], spread: 0, grammarSaved: 0 },
    } as DayPlan;
    const { day: from, dayEnd } = plan;
    await kit.repo.append({ type: "TodayPlanned", lang: "nl", day: from, dayEnd, plan });
    return kit;
  };

  it("the lesson says so, with a way back, and opens once it is there", async () => {
    const at = { away: true };
    const kit = await sentencesOnly(at);
    const app = open(kit, { at: "/lesson" });
    expect(await screen.findByText(NEEDS)).toBeVisible();
    expect(app.at()).toBe("/lesson");
    expect(screen.getByRole("link", { name: /Today/ })).toBeVisible();
    at.away = false;
    kit.practice.invalidate();
    await app.user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
  });

  it("a day that turned out to have flashcards leads to them", async () => {
    // The day took too long, so the lesson was asked without it.
    const today = vi
      .fn<AppServices["today"]>()
      .mockRejectedValueOnce(new Error("slow"))
      .mockResolvedValue(dayOf([cards(5), lessonOf(3)]));
    const kit = await emptyDay();
    const app = open(kit, { at: "/lesson", more: { today, startToday: async () => null } });
    await waitFor(() => expect(app.history.location.href).toBe("/review?from=today"));
  });
});
