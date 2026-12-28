/** The Practice page: the day's row, and the slips and rows that start a lesson. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Exercise, UNGRADED } from "@app/core";
import { App } from "../../App.js";
import { demo, renderApp } from "../today/testKit.js";
import { createMockServices } from "../../services/mock.js";
import {
  type Kit,
  type TodayKit,
  answer,
  answerRef,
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
import * as androidListen from "../../platform/androidListen.js";
import { ServerUnreachableError } from "../../services/errors.js";
import { NEW_TEXTS } from "../../texts050.js";
import { OPTIONS_KEY } from "../practiceOptions.js";
import { clearLesson } from "../practiceReturn.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";

// The slips as a phone has them. PracticeSheet.test.tsx has the sheet of a computer.
beforeEach(() => layout("phone"));
afterEach(async () => {
  vi.unstubAllGlobals();
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  await closeAll();
});

function open(more: Partial<AppServices> = {}, path = "/practice") {
  const services = {
    ...createMockServices({ latencyMs: 0, native: true, day: "normal" }),
    lessonSources: async () => ({ weak: null, tomorrow: [] }),
    ...more,
  } as AppServices;
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

const MISTAKES = /mistakes/i;
const never = () => new Promise<never>(() => undefined);

describe("Practice, what stays", () => {
  it("All your words opens Words as a link of a page, so Android's Back returns", async () => {
    const { user, history } = open();
    await user.click(await screen.findByRole("link", { name: /^All your words/ }));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    expect(history.location.state).toMatchObject({ opened: true });
  });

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

  it("Write what you hear says before the click that there is no Dutch voice", async () => {
    open();
    const row = await screen.findByRole("button", { name: /^Write what you hear/ });
    // Its place is there from the start, not seen, so that nothing under it moves.
    expect(screen.getByText(/no Dutch voice/)).not.toBeVisible();
    // The voices of the browser are waited for a second.
    await waitFor(
      () =>
        expect(row).toHaveAccessibleName(
          "Write what you hear This browser has no Dutch voice. Try Chrome or Edge, or the Vuurtoren desktop app.",
        ),
      { timeout: 3000 },
    );
    expect(screen.getByText(/no Dutch voice/)).toBeVisible();
    expect(screen.getAllByText(/no Dutch voice/)).toHaveLength(1);
  });

  it("the heading is there before the numbers are", async () => {
    open({ practiceOverview: never, today: never, slips: never });
    expect(await screen.findByRole("heading", { level: 1, name: "Practice" })).toBeVisible();
  });
});

const MET = /^Words you met while reading/;
const SLIP = {
  met: MET,
  mistakes: /^Your mistakes this week/,
  more: /^Learn new words/,
  known: /^Words you know/,
};
/** The words you met and the new words are tiles of Words, the others of Practice. */
const PLACE = new Map([
  [SLIP.met, "/words"],
  [SLIP.more, "/words"],
]);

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

/** The app over `kit`, on Words, with every lesson that was started there or on Practice. */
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
  let app = open({ lessonSources: kit.services.lessonSources, ...real }, "/words");
  const graded = (lesson: Exercise[]) => lesson.filter((e) => !UNGRADED.has(e.kind));
  return {
    kit,
    lessons,
    graded,
    user: () => app.user,
    again(path = "/practice") {
      cleanup();
      clearLesson();
      app = open(real, path);
    },
    /** Presses a slip or a row, and gives the lesson it started. */
    async start(name: RegExp) {
      const had = lessons.length;
      await app.user.click(await slip(name));
      await waitFor(() => expect(lessons.length).toBe(had + 1), { timeout: 5000 });
      return lessons[had]!;
    },
    /** Presses the tile of tapped words: a run of as many flashcards as it said, all answered. */
    async flashcards(wrong: string[] = []) {
      const tile = await slip(MET);
      const said = numberOn(tile);
      const { met } = await kit.services.slips("practice", { asCards: true });
      const ids = await kit.services.metCards("practice");
      await app.user.click(tile);
      await waitFor(
        () =>
          expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", `0 of ${said}`),
        { timeout: 5000 },
      );
      expect(ids).toHaveLength(said);
      for (const [i, id] of ids.entries())
        await kit.services.answerReview(id, wrong.includes(met!.keys[i]!) ? 1 : 3, 2000);
    },
    /** Exercises of these words, answered. */
    async exercises(keys: string[], wrong: string[] = []) {
      const lesson = await kit.services.startPractice!({ keys, size: keys.length });
      for (const e of graded(lesson)) await answer(kit, e, !wrong.includes(e.key));
    },
    async finish(lesson: Exercise[], wrong: string[] = []) {
      for (const e of graded(lesson)) await answer(kit, e, !wrong.includes(e.key.split("~")[0]!));
    },
  };
}

/** Words has read its tiles, and the one of tapped words is not there; Review is, with cards. */
const noMet = () =>
  waitFor(
    () => {
      expect(screen.getByRole("link", { name: /^Review/ })).toBeVisible();
      expect(document.querySelector("[data-held]")).toBeNull();
      expect(screen.queryByRole("link", { name: MET })).toBeNull();
    },
    { timeout: 5000 },
  );
/** A tile of Words is a link, and one of Practice a button. */
const slip = (name: RegExp) =>
  screen.findByRole(PLACE.has(name) ? "link" : "button", { name }, { timeout: 5000 });
const numberOn = (el: HTMLElement) => Number(el.querySelector(".k-slip-n")!.textContent);

describe("Practice, over the real services", () => {
  it("the tapped words, practiced once, are gone", async () => {
    const app = await practiceOn({ tapped: ["gracht", "brug", "fiets", "markt"] });
    expect(numberOn(await slip(MET))).toBe(4);
    await app.flashcards(["brug"]);
    for (let visit = 0; visit < 2; visit++) {
      app.again("/words");
      await noMet();
    }
  });

  it("the words you saved are in the day's lessons, not in the slip", async () => {
    const app = await practiceOn({
      tapped: ["gracht", "brug", "fiets", "markt"],
      saved: ["gracht", "brug"],
    });
    expect(numberOn(await slip(MET))).toBe(2);
    app.again();
    expect(
      await screen.findByRole("link", { name: /to practice today.*Open Today/ }),
    ).toBeVisible();
  });

  it("a finished day is finished, with tapped words left", async () => {
    const app = await practiceOn({ tapped: ["gracht"], due: 3 });
    // The words of the day are flashcards (300).
    for (const r of (await app.kit.today.reviewPlan({ part: true }))!.open)
      await answerRef(app.kit, r);
    expect(await app.kit.services.startToday()).toBeNull();
    app.again();
    expect(await screen.findByRole("link", { name: /3 of 3 done.*Open Today/ })).toBeVisible();
    expect(document.querySelectorAll(".practice .k-btn--primary")).toHaveLength(0);
    app.again("/words");
    await slip(MET);
  });

  it("a word that this device cannot ask is in no slip", async () => {
    const app = await practiceOn({ tapped: ["gracht", "markt"], bare: ["markt"] });
    const met = await slip(MET);
    expect(met.textContent).toContain("gracht");
    expect(numberOn(met)).toBe(1);
    await app.flashcards();
    app.again("/words");
    await noMet();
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
    await app.flashcards();
    // The exercises come later than the flashcards, so their misses stay.
    app.kit.clock.set(AT_9 + HOUR);
    await app.exercises(["brug", "fiets"], ["brug", "fiets"]);
    app.again();
    const said = numberOn(await slip(SLIP.mistakes));
    const lesson = await app.start(SLIP.mistakes);
    expect(app.graded(lesson).length).toBe(said);
    await app.finish(lesson);
    app.again();
    const day = (await app.kit.services.today!())!;
    const row = await screen.findByRole("link", { name: /Open Today/ });
    expect(row.textContent).toContain(String(day.progress.total));
  });

  it("announced is asked: Learn new words", async () => {
    const app = await practiceOn({ kit: { starter: starterList(1, 60) } });
    const tile = await slip(SLIP.more);
    const said = numberOn(tile);
    expect(said).toBeGreaterThan(0);
    // As flashcards (244 with 300).
    await app.user().click(tile);
    await waitFor(() =>
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", `0 of ${said}`),
    );
  });

  it("a slip starts with no kind left on", async () => {
    localStorage.setItem(
      OPTIONS_KEY,
      JSON.stringify({ skills: ["listening"], size: 10, ai: false }),
    );
    // With words in Anki the tapped words stay a lesson.
    const app = await practiceOn({
      tapped: ["gracht", "brug"],
      kit: { profile: { mode: "connected" } },
    });
    expect(app.graded(await app.start(MET))).toHaveLength(2);
  });
});

describe("Practice, slips and rows", () => {
  const day = () => createMockServices({ latencyMs: 0, native: true, day: "normal" });

  it("a slip whose lesson is empty says so and starts nothing", async () => {
    const slips = vi.fn(day().slips);
    const { user } = open({ slips, startPractice: async () => [] });
    await user.click(await slip(SLIP.mistakes));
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
    [/Match the pairs/, "pairs"],
  ])("%s starts one kind of exercise", async (name, kind) => {
    vi.spyOn(androidListen, "androidListenAvailable").mockResolvedValue(true);
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start });
    await user.click(await slip(name));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ kinds: [kind] })),
    );
    expect(await screen.findByText(NEW_TEXTS.nothingHere)).toBeVisible();
  });

  it("Say this sentence is not in the list where the app can't listen", async () => {
    vi.spyOn(androidListen, "androidListenAvailable").mockResolvedValue(false);
    open();
    await slip(/Write what you hear/);
    await waitFor(() => expect(androidListen.androidListenAvailable).toHaveBeenCalled());
    expect(screen.queryByText("Say this sentence")).toBeNull();
  });

  it("pressed twice starts one", async () => {
    const start = vi.fn(never);
    const { user } = open({ startPractice: start });
    const row = await slip(/^de or het\?/);
    await user.dblClick(row);
    await waitFor(() => expect(start).toHaveBeenCalled());
    await user.click(await slip(SLIP.mistakes));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("Enter starts nothing here", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start });
    await slip(SLIP.mistakes);
    await user.keyboard("{Enter}");
    await new Promise((done) => setTimeout(done, 50));
    expect(start).not.toHaveBeenCalled();
  });

  it("words in Anki: no row for the day and no new words", async () => {
    open(createMockServices({ latencyMs: 0 }));
    await screen.findByRole("heading", { level: 1, name: "Practice" });
    await slip(/^de or het\?/);
    expect(screen.queryByText("Open Today")).toBeNull();
    expect(screen.queryByText(/^(More|Learn) new words/)).toBeNull();
    expect(document.body.textContent).not.toContain("Your lessons for today are on Today");
  });
});

const topic = (id: string, percent: number | null) => ({
  id,
  title: id,
  percent,
  state: percent === null ? ("new" as const) : ("progress" as const),
});

const weakDeHet = (ready: () => Promise<boolean>): Partial<AppServices> => {
  const day = createMockServices({ latencyMs: 0, native: true, day: "normal" });
  return {
    lessonSources: async () => ({ weak: { topic: "de-het", misses: 3 }, tomorrow: [] }),
    slips: async (place) => ({
      ...(await day.slips(place)),
      topics: [topic("separable-verbs", 69), topic("perfect", 64), topic("subordinate", null)],
    }),
    grammarScores: async () => ({
      "de-het": {
        state: "in-progress",
        answers: 20,
        window: 20,
        right: 11,
        percent: 55,
        lastAt: 1,
        refreshDue: false,
        refreshOn: null,
        inProgressSince: null,
      },
    }),
    topicPracticeReady: ready,
  };
};

const grammar = () => screen.findByRole("region", { name: "Grammar" });

describe("Practice, Grammar", () => {
  it("has three topics with their numbers and the weak one with its misses", async () => {
    const start = vi.fn(async () => []);
    const { user, history } = open({ ...weakDeHet(async () => true), startPractice: start });
    const group = await grammar();
    expect(within(group).getByRole("link", { name: /All grammar topics/ })).toBeVisible();
    await within(group).findByRole("link", { name: /3 misses this week, 55% right/ });
    const links = within(group).getAllByRole("link");
    // All grammar topics, three topics, the weak one.
    expect(links).toHaveLength(5);
    expect(links[1]).toHaveTextContent("69% right");
    expect(links[3]).toHaveTextContent("Not practiced yet");
    await user.click(links[4]!);
    await waitFor(() => expect(history.location.pathname).toBe("/grammar/de-het"));
    expect(start).not.toHaveBeenCalled();
  });

  it("with no topic it has no heading, and one row to all topics", async () => {
    const day = createMockServices({ latencyMs: 0, native: true, day: "normal" });
    open({ slips: async (place) => ({ ...(await day.slips(place)), topics: [] }) });
    await screen.findByRole("region", { name: "Games" }, { timeout: 5000 });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /All grammar topics/ })).toHaveClass("k-rowlink"),
    );
    expect(screen.queryByRole("region", { name: "Grammar" })).toBeNull();
    const row = screen.getByRole("link", { name: /All grammar topics/ });
    expect(row).toHaveAttribute("href", "/grammar");
    const games = screen.getByRole("region", { name: "Games" });
    expect(games.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the weak topic's place while it is checked", async () => {
    open(weakDeHet(never));
    const group = await grammar();
    await waitFor(() => expect(group.querySelector(".pg-wait")).not.toBeNull());
    const wait = group.querySelector<HTMLElement>(".pg-wait")!;
    expect(wait).toHaveAttribute("aria-hidden", "true");
    expect(wait.style.visibility).toBe("hidden");
    expect(within(group).queryByRole("link", { name: /3 misses/ })).toBeNull();
  });
});

describe("Practice, the rest of the page", () => {
  it("Back tomorrow on a computer has 8 words and how many more", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("min-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
    const tomorrow = "een twee drie vier vijf zes zeven acht negen tien elf".split(" ");
    open({ lessonSources: async () => ({ weak: null, tomorrow }) });
    expect(await screen.findByText("een, twee, drie, vier, vijf, zes, zeven, acht")).toBeVisible();
    expect(screen.getByText("and 3 more")).toBeVisible();
    vi.unstubAllGlobals();
  });

  it("words in Anki: nothing of the day shows, not even before the mode is known", async () => {
    const seen: string[] = [];
    const look = () => {
      for (const el of document.querySelectorAll<HTMLElement>(".pg-day, .practice-lessons")) {
        if (!el.closest('[style*="hidden"]')) seen.push(el.textContent ?? "");
      }
      if (document.body.textContent?.match(/(More|Learn) new words/)) seen.push("new words");
    };
    const watch = new MutationObserver(look);
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    renderApp("/practice", demo({ mode: "connected" }));
    look();
    await screen.findByRole("button", { name: SLIP.mistakes });
    watch.disconnect();
    expect(seen).toEqual([]);
  });

  it("a day with nothing to do says what Today says, not 0 to practice", async () => {
    const day = demo({ day: "normal" });
    const view = (await day.today())!;
    renderApp("/practice", {
      ...day,
      today: async () => ({
        ...view,
        next: null,
        counting: false,
        progress: { ...view.progress, total: 0, done: 0, finished: true, lessons: 0 },
      }),
    });
    expect(
      await screen.findByRole("link", { name: /No exercises today.*Open Today/ }),
    ).toBeVisible();
    expect(document.body.textContent).not.toContain("0 to practice");
  });
});

describe("Practice, when something is not there", () => {
  const nothing = async () => ({
    due: 0,
    dueBySkill: {},
    newAvailable: 0,
    learned: 0,
    bySkill: { recognition: 0, recall: 0, form: 0, gender: 0, listening: 0 },
    lastSession: null,
  });

  it("Start lesson with nothing to start says so once, and the address asks no more", async () => {
    const start = vi.fn(async () => []);
    const services = {
      ...demo({ day: "normal" }),
      practiceOverview: nothing,
      startPractice: start,
    };
    const history = createMemoryHistory({ initialEntries: ["/practice?start=1"] });
    render(<App services={services as AppServices} history={history} />);
    expect(await screen.findByText(NEW_TEXTS.nothingHere)).toBeVisible();
    await waitFor(() => expect(history.location.search).toBe(""));
    expect(screen.getAllByText(NEW_TEXTS.nothingHere)).toHaveLength(1);
    act(() => history.push("/words"));
    await waitFor(() => expect(document.querySelector(".practice")).toBeNull());
    act(() => history.back());
    await slip(/^de or het\?/);
    expect(screen.queryByText(NEW_TEXTS.nothingHere)).toBeNull();
    expect(start).not.toHaveBeenCalled();
    // Asked for again on the page itself, it says so again.
    act(() => history.push("/practice?start=1"));
    expect(await screen.findByText(NEW_TEXTS.nothingHere)).toBeVisible();
  });

  it("slips that can't be read have a line and Try again, and the rest works", async () => {
    const day = createMockServices({ latencyMs: 0, native: true, day: "normal" });
    let away = true;
    const { user } = open({
      slips: async (...a) => {
        if (away) throw new Error("no");
        return day.slips(...a);
      },
    });
    const words = await screen.findByRole("region", { name: "Words" });
    expect(await within(words).findByRole("alert")).toHaveTextContent(
      "The words could not be loaded.",
    );
    expect(document.querySelector(".pg-group .k-skeleton")).toBeNull();
    expect(screen.getByRole("button", { name: /Put the words in order/ })).toBeVisible();
    away = false;
    await user.click(within(words).getByRole("button", { name: "Try again" }));
    expect(await slip(SLIP.mistakes)).toBeVisible();
    expect(within(words).queryByRole("alert")).toBeNull();
  });

  it("an exercise that the server kept from starting does not say that there is nothing", async () => {
    const { user } = open({
      startPractice: async () => {
        throw new ServerUnreachableError();
      },
    });
    await user.click(await slip(/Put the words in order/));
    expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
    expect(screen.queryByText(NEW_TEXTS.nothingHere)).toBeNull();
  });
});
