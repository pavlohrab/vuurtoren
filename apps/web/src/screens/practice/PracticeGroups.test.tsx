/** The Practice page: the day's row, and the slips and rows that start a lesson. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Exercise, UNGRADED } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import {
  type Kit,
  type TodayKit,
  answer,
  bare,
  closeAll,
  dueCards,
  starterList,
  saved as savedWords,
  storyText,
  todaySetup,
  usedApp,
  AT_9,
  HOUR,
} from "../../services/todayTestKit.js";
import { NEW_TEXTS } from "../../texts050.js";
import { OPTIONS_KEY } from "../practiceOptions.js";
import { clearLesson } from "../practiceReturn.js";
import type { AppServices } from "../../services/types.js";

afterEach(async () => {
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  await closeAll();
});

function open(more: Partial<AppServices> = {}) {
  const services = {
    ...createMockServices({ latencyMs: 0, native: true, day: "normal" }),
    lessonSources: async () => ({
      page: null,
      mistakes: ["fiets", "brug"],
      weak: null,
      tomorrow: [],
    }),
    ...more,
  } as AppServices;
  const history = createMemoryHistory({ initialEntries: ["/practice"] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

const MISTAKES = /mistakes/i;
const never = () => new Promise<never>(() => undefined);

describe("Practice, what stays", () => {
  it("Mistakes this week starts a lesson of its words", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start });
    await user.click(await screen.findByRole("button", { name: MISTAKES }));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ keys: expect.arrayContaining([expect.any(String)]) }),
      ),
    );
  });

  it("a failed start shows its line, and the page still works", async () => {
    const start = vi.fn(async () => {
      throw new Error("no");
    });
    const { user } = open({ startPractice: start });
    await user.click(await screen.findByRole("button", { name: MISTAKES }));
    expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(start.mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
  });

  it("Enter with the focus on a link follows the link", async () => {
    const { user, history } = open();
    await screen.findByRole("heading", { level: 1, name: "Practice" });
    const link = await waitFor(() => {
      const a = document.querySelector<HTMLElement>(".practice-progress-link");
      expect(a).not.toBeNull();
      return a!;
    });
    link.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/progress"));
  });

  it("the heading is there before the numbers are", async () => {
    open({ practiceOverview: never, today: never, slips: never });
    expect(await screen.findByRole("heading", { level: 1, name: "Practice" })).toBeVisible();
  });
});

const MET = /^Words you met while reading/;
const SLIP = { met: MET, mistakes: /^Your mistakes this week/, more: /^More new words/ };

/** A learner with tapped words, over the real services. */
async function practiceOn(
  o: { tapped?: string[]; saved?: string[]; bare?: string[]; due?: number; kit?: Kit } = {},
) {
  const tapped = o.tapped ?? [];
  const kit = await todaySetup({
    starter: [],
    events: [
      ...usedApp(),
      ...storyText("t1", tapped.map((w) => `Hier is ${w.split("~")[0]}.`).join(" ") || "Hier."),
      ...tapped.map((key) => ({
        type: "WordLookedUp" as const,
        lang: "nl",
        key,
        textId: "t1",
        at: AT_9 - HOUR,
      })),
      ...(o.saved ? [savedWords(o.saved)] : []),
      ...(o.due ? [dueCards(o.due)] : []),
    ],
    ...(o.bare ? { practice: bare(o.bare) } : {}),
    ...o.kit,
  });
  return over(kit);
}

/** The app over `kit`, on Practice, with every lesson that was started there. */
function over(kit: TodayKit) {
  const lessons: Exercise[][] = [];
  const kept = async (made: Promise<Exercise[]>) => {
    const lesson = await made;
    lessons.push(lesson);
    return lesson;
  };
  const real = {
    ...kit.services,
    startPractice: (o: Parameters<AppServices["startPractice"]>[0]) =>
      kept(kit.services.startPractice!(o)),
    startMoreWords: (o: Parameters<AppServices["startMoreWords"]>[0]) =>
      kept(kit.services.startMoreWords(o)),
  } as Partial<AppServices>;
  let app = open({ lessonSources: kit.services.lessonSources, ...real });
  const graded = (lesson: Exercise[]) => lesson.filter((e) => !UNGRADED.has(e.kind));
  return {
    kit,
    lessons,
    graded,
    user: () => app.user,
    again() {
      cleanup();
      clearLesson();
      app = open(real);
    },
    /** Presses a slip or a row, and gives the lesson it started. */
    async start(name: RegExp) {
      const had = lessons.length;
      await app.user.click(await screen.findByRole("button", { name }, { timeout: 5000 }));
      await waitFor(() => expect(lessons.length).toBe(had + 1), { timeout: 5000 });
      return lessons[had]!;
    },
    async finish(lesson: Exercise[], wrong: string[] = []) {
      for (const e of graded(lesson)) await answer(kit, e, !wrong.includes(e.key.split("~")[0]!));
    },
  };
}

const slip = (name: RegExp) => screen.findByRole("button", { name }, { timeout: 5000 });
const numberOn = (el: HTMLElement) => Number(el.querySelector(".k-slip-n")!.textContent);

describe("Practice, over the real services", () => {
  it("the tapped words, practiced once, are gone", async () => {
    const app = await practiceOn({ tapped: ["gracht", "brug", "fiets", "markt"] });
    expect(numberOn(await slip(MET))).toBe(4);
    const lesson = await app.start(MET);
    await app.finish(lesson, ["brug"]);
    app.again();
    expect((await slip(SLIP.mistakes)).textContent).toMatch(/1.*brug/);
    expect(screen.queryByText("Words you met while reading")).toBeNull();
    app.again();
    await slip(SLIP.mistakes);
    expect(screen.queryByText("Words you met while reading")).toBeNull();
  });

  it("the words you saved are in the day's lessons, not in the slip", async () => {
    await practiceOn({
      tapped: ["gracht", "brug", "fiets", "markt"],
      saved: ["gracht", "brug"],
    });
    expect(numberOn(await slip(MET))).toBe(2);
    expect(
      await screen.findByRole("link", { name: /to practice today.*Open Today/ }),
    ).toBeVisible();
  });

  it("a finished day is finished, with tapped words left", async () => {
    const app = await practiceOn({ tapped: ["gracht"], due: 3 });
    for (let lesson = 0; lesson < 4; lesson++) {
      const day = await app.kit.services.startToday();
      if (!day?.exercises.length) break;
      await app.finish(day.exercises);
    }
    app.again();
    expect(await screen.findByRole("link", { name: /3 of 3 done.*Open Today/ })).toBeVisible();
    await slip(MET);
    expect(document.querySelectorAll(".practice .k-btn--primary")).toHaveLength(0);
  });

  it("a word that this device cannot ask is in no slip", async () => {
    const app = await practiceOn({ tapped: ["gracht", "markt"], bare: ["markt"] });
    const met = await slip(MET);
    expect(met.textContent).toContain("gracht");
    expect(numberOn(met)).toBe(1);
    await app.finish(await app.start(MET));
    app.again();
    await screen.findByRole("link", { name: /Open Today/ });
    await slip(/^de or het\?/);
    await waitFor(() => expect(screen.queryByText("Words you met while reading")).toBeNull());
  });

  it("a tapped word whose meaning you saved is in no slip, and no ~ shows", async () => {
    await practiceOn({ tapped: ["bank", "brug"], saved: ["bank~bench"] });
    const met = await slip(MET);
    expect(numberOn(met)).toBe(1);
    expect(met.textContent).toContain("brug");
    expect(document.body.textContent).not.toContain("~");
  });

  it("announced is asked: each slip and the day's row", async () => {
    const app = await practiceOn({
      tapped: ["gracht", "brug", "fiets", "markt"],
      due: 3,
    });
    for (const name of [SLIP.met, SLIP.mistakes]) {
      const said = numberOn(await slip(name));
      const lesson = await app.start(name);
      expect([String(name), app.graded(lesson).length]).toEqual([String(name), said]);
      await app.finish(lesson, ["brug", "fiets"]);
      app.again();
    }
    const day = (await app.kit.services.today!())!;
    const row = await screen.findByRole("link", { name: /Open Today/ });
    expect(row.textContent).toContain(String(day.progress.total));
  });

  it("announced is asked: more new words", async () => {
    const app = await practiceOn({ kit: { starter: starterList(1, 60) } });
    const said = numberOn(await slip(SLIP.more));
    expect(app.graded(await app.start(SLIP.more))).toHaveLength(said);
  });

  it("a slip starts with no kind left on", async () => {
    localStorage.setItem(
      OPTIONS_KEY,
      JSON.stringify({ skills: ["listening"], size: 10, ai: false }),
    );
    const app = await practiceOn({ tapped: ["gracht", "brug"] });
    expect(app.graded(await app.start(MET))).toHaveLength(2);
  });
});

describe("Practice, slips and rows", () => {
  const day = () => createMockServices({ latencyMs: 0, native: true, day: "normal" });

  it("a slip whose lesson is empty says so and starts nothing", async () => {
    const slips = vi.fn(day().slips);
    const { user } = open({ slips, startPractice: async () => [] });
    await user.click(await slip(MET));
    expect(await screen.findByText(NEW_TEXTS.nothingHere)).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "Practice" })).toBeVisible();
    await waitFor(() => expect(slips.mock.calls.length).toBeGreaterThan(1));
  });

  it.each([
    [/^de or het\?/, "gender"],
    [/Put the words in order/, "scramble"],
    [/Fill in the missing word/, "cloze-typed"],
    [/Write what you hear/, "dictation"],
    [/Say this sentence/, "say"],
    [/Tap the pairs/, "pairs"],
  ])("%s starts one kind of exercise", async (name, kind) => {
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start });
    await user.click(await slip(name));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ kinds: [kind] })),
    );
    expect(await screen.findByText(NEW_TEXTS.nothingHere)).toBeVisible();
  });

  it("pressed twice starts one", async () => {
    const start = vi.fn(never);
    const { user } = open({ startPractice: start });
    const row = await slip(/^de or het\?/);
    await user.dblClick(row);
    await waitFor(() => expect(start).toHaveBeenCalled());
    await user.click(await slip(MET));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("Enter starts nothing here", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start });
    await slip(MET);
    await user.keyboard("{Enter}");
    await new Promise((done) => setTimeout(done, 50));
    expect(start).not.toHaveBeenCalled();
  });

  it("words in Anki: no row for the day and no new words", async () => {
    open(createMockServices({ latencyMs: 0 }));
    await screen.findByRole("heading", { level: 1, name: "Practice" });
    await slip(/^de or het\?/);
    expect(screen.queryByText("Open Today")).toBeNull();
    expect(screen.queryByText("More new words")).toBeNull();
    expect(document.body.textContent).not.toContain("Your lessons for today are on Today");
  });
});
