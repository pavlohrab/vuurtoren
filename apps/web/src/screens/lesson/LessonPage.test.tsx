/**
 * /lesson, the day's lesson: it asks what Today's card said, over the real services with a
 * database in memory. Stubs only where a service has to fail, wait or be without a voice.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Exercise, UNGRADED } from "@app/core";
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
  dueItems,
  todaySetup,
  usedApp,
} from "../../services/todayTestKit.js";
import type { AppServices } from "../../services/types.js";
import { OPTIONS_KEY } from "../practiceOptions.js";
import { clearLesson } from "../practiceReturn.js";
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

const day = (o: Partial<Kit> = {}) =>
  todaySetup({
    starter: [],
    settings: { lessonSize: 5, minutesPerDay: 20 },
    events: [...usedApp(), ...dueItems(12, DAY0 - DAY)],
    ...o,
  });

/** How many exercises Today's card says the next lesson has, and how many of it are done. */
async function card() {
  const start = await screen.findByRole("link", { name: /^(Start lesson|Go on)$/ });
  const plate = start.closest("section, article, .td-plate") as HTMLElement;
  const stopped = /You stopped after (\d+) of (\d+)/;
  await waitFor(() => expect(plate).toHaveTextContent(/Lesson \d+ of \d+/));
  const text = plate.textContent!;
  const halfway = stopped.exec(text);
  const lesson = /Lesson (\d+) of (\d+)/.exec(text)!.slice(1).map(Number);
  if (halfway) return { start, lesson, done: Number(halfway[1]), total: Number(halfway[2]) };
  // "6 words to practice and 4 new words": the line under "Lesson 1 of 4, about 5 minutes".
  const line = within(plate).getByText(/^Lesson \d+ of/).nextElementSibling!.textContent!;
  const total = [...line.matchAll(/\d+/g)].reduce((n, m) => n + Number(m[0]), 0);
  return { start, lesson, done: 0, total };
}

const counts = () => document.querySelector(".k-lesson-counts [role=status]")?.textContent ?? "";
const bar = () =>
  screen.getByRole("progressbar", { name: "This lesson" }).getAttribute("aria-valuetext");
const inLesson = () => screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
/** The panel after an answer, in the place of the bottom bar. */
const panel = () => document.querySelector<HTMLElement>(".k-result");
const shownId = () =>
  `${document.querySelector(".practice-card")?.textContent} ${panel()?.textContent}`;

/** Answers what is on the screen with the keys, right or wrong, until `enough` or the end. */
async function answerUntil(app: Opened, enough: () => boolean) {
  for (let step = 0; step < 200; step++) {
    if (enough() || screen.queryByRole("heading", { name: /^Lesson (done|\d+ of \d+ is done)$/ }))
      return;
    const before = shownId();
    const card = document.querySelector<HTMLElement>(".practice-card");
    // After the last answer the day is read before its page comes.
    if (!card) {
      await screen.findByRole("heading", { level: 1, name: /is done$/ });
      return;
    }
    const go = panel() && within(panel()!).queryByRole("button", { name: /^(Continue|Finish)/ });
    const field = card.querySelector<HTMLInputElement>("input, textarea");
    const tiles = within(card).queryByRole("group", { name: "Words" });
    if (go) {
      await resultRested();
      await app.user.keyboard("{Enter}");
    } else if (field) await app.user.type(field, "fout{Enter}");
    else if (tiles) {
      const n = within(tiles).getAllByRole("button").length;
      for (let i = 1; i <= n; i++) await app.user.keyboard(String(i));
      await app.user.keyboard("{Enter}");
    } else await app.user.keyboard("1");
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
  it("two lessons of words on one day, and then none", async () => {
    const app = open(await day());
    expect(await wholeLesson(app)).toMatchObject({ lesson: [1, 2], done: 0, total: 5 });
    expect(await wholeLesson(app)).toMatchObject({ lesson: [2, 2], done: 0, total: 7 });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull());
    const keys = app.answers().map((e) => e.key);
    expect([keys.length, new Set(keys).size]).toEqual([12, 12]);
  }, 60_000);

  it("a lesson of grammar", async () => {
    const kit = await day({ topicCounts: TOPICS, topicSentences: TOPICS });
    const app = open(kit);
    await wholeLesson(app);
    const words = app.answers().length;
    const { total } = await wholeLesson(app);
    const grammar = app.answers().slice(words);
    expect(grammar).toHaveLength(total);
    expect(grammar.every((e) => e.planRefs?.length === 1)).toBe(true);
  }, 60_000);

  it.each(["×", "a restart"])(
    "a lesson left halfway goes on after %s",
    async (how) => {
      const kit = await day();
      let app = open(kit);
      await app.user.click((await card()).start);
      await inLesson();
      await answerUntil(app, () => app.answers().length === 2);
      const first = app.answers().map((e) => e.key);
      if (how === "×") {
        await app.user.click(screen.getByRole("button", { name: "Close the lesson" }));
        await waitFor(() => expect(app.at()).toBe("/"));
        await screen.findByRole("link", { name: "Go on" });
      } else {
        app.close();
        app = open(kit);
      }
      const had = app.answers().length;
      expect(await wholeLesson(app)).toMatchObject({ lesson: [1, 2], done: 2, total: 5 });
      const rest = app
        .answers()
        .slice(had)
        .map((e) => e.key);
      expect(new Set([...first, ...rest]).size).toBe(5);
      expect(await card()).toMatchObject({ lesson: [2, 2], done: 0, total: 7 });
    },
    60_000,
  );

  it("× after a miss: its second go still comes after Go on", async () => {
    const app = open(await day());
    await app.user.click((await card()).start);
    await inLesson();
    // A miss, seen by its second go under "to retry".
    await answerUntil(app, () => / to retry/.test(counts()));
    const done = app.answers().length;
    const retry = /\d+ to retry/.exec(counts())![0];
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    await app.user.click(await screen.findByRole("link", { name: "Go on" }));
    await inLesson();
    expect(counts()).toBe(`${done} answered, ${retry}, ${5 - done} exercises to go`);
  }, 60_000);

  it("a reload in the lesson goes on at the first item without an answer", async () => {
    const kit = await day();
    const app = open(kit, { at: "/lesson" });
    await inLesson();
    await answerUntil(app, () => app.answers().length === 3);
    app.close();
    const again = open(kit, { at: "/lesson" });
    await inLesson();
    expect(counts()).toBe("3 answered, 2 exercises to go");
    expect(bar()).toBe("4 of 5");
    await answerUntil(again, () => false);
    expect(again.answers()).toHaveLength(2);
  }, 60_000);

  it("a word that was answered on Review since is not asked again", async () => {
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
    await screen.findByText("You stopped after 3 of 5");
    expect(await wholeLesson(app)).toMatchObject({ done: 3, total: 5 });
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
    await answerUntil(app, () => app.answers().length === 5);
    let free!: () => void;
    read = new Promise((done) => (free = done));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    // The card of before the lesson is old: it does not show, so nobody can start from it.
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("link", { name: /^(Start lesson|Go on)$/ })).toBeNull();
    free();
    const now = await card();
    expect(now).toMatchObject({ lesson: [2, 2], total: 7 });
    await app.user.click(now.start);
    await inLesson();
    expect(counts()).toBe("7 exercises to go");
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
    const field = document.querySelector<HTMLInputElement>(".practice-card :is(input, textarea)");
    if (field) await app.user.type(field, "fout{Enter}");
    else await app.user.keyboard("1");
    await waitFor(() => expect(sent).toBe(1));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    const { start } = await card();
    await app.user.click(start);
    expect(start).toHaveAttribute("aria-busy", "true");
    expect(app.at()).toBe("/");
    await act(async () => save());
    await inLesson();
    expect(counts()).toMatch(/^1 answered, .*4 exercises to go$/);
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
    const field = document.querySelector<HTMLInputElement>(".practice-card :is(input, textarea)");
    if (field) await app.user.type(field, "fout{Enter}");
    else await app.user.keyboard("1");
    await waitFor(() => expect(hung).toBe(true));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    await app.user.click((await card()).start);
    await screen.findByRole("region", { name: "Exercise" }, { timeout: 8000 });
    expect(counts()).toBe("5 exercises to go");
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
    const card = document.querySelector(".practice-card")!;
    const field = card.querySelector<HTMLElement>("input, textarea");
    if (field) await app.user.type(field, "fout{Enter}");
    else await app.user.keyboard("1");
    await waitFor(() => expect(sent).toHaveLength(1));
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(app.at()).toBe("/"));
    await app.user.click(await screen.findByRole("link", { name: /^(Start lesson|Go on)$/ }));
    await act(async () => save());
    await inLesson();
    expect(counts()).toMatch(/^1 answered, .*4 exercises to go$/);
  }, 60_000);
});

it("goes on over 4:00, and its answers count for the new day", async () => {
  const kit = await day({ now: DAY0 + DAY - 2 * MIN });
  const app = open(kit, { at: "/lesson" });
  await inLesson();
  await answerUntil(app, () => app.answers().length === 1);
  kit.clock.set(DAY0 + DAY + 2 * MIN);
  await answerUntil(app, () => false);
  expect(app.answers()).toHaveLength(5);
  const of = (from: number) => kit.repo.answersBetween("nl", from, from + DAY);
  expect(new Set((await of(DAY0)).map((a) => a.key)).size).toBe(1);
  expect(new Set((await of(DAY0 + DAY)).map((a) => a.key)).size).toBeGreaterThanOrEqual(4);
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
    const app = open(await day({ events: usedApp() }), { at: "/lesson" });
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
    expect(counts()).toBe("5 exercises to go");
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

  it("says once, at the start, that there is no Dutch voice", async () => {
    const app = open(await day(), { at: "/lesson" });
    await inLesson();
    expect(screen.getAllByText(NO_VOICE)).toHaveLength(1);
    const first = shownId();
    await answerUntil(app, () => shownId() !== first && app.answers().length === 1);
    await answerUntil(app, () => app.answers().length === 2);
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
  const lesson = { step: "words", refs: [], index: 1, of: 1 } as never;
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
  const lesson = { step: "words", refs: [], index: 1, of: 2 } as never;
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
