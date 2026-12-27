/**
 * "The words I tapped don't go away": lessons answered by clicks on the page itself, over the real
 * services, without a new start of the app.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Exercise, UNGRADED } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import {
  AT_9,
  HOUR,
  bare,
  closeAll,
  starterList,
  storyText,
  todaySetup,
  usedApp,
} from "../../services/todayTestKit.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { clearLesson } from "../practiceReturn.js";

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

const MET = /^Words you met while reading/;
const WORDS = ["gracht", "brug", "fiets", "markt", "kade"];
const pause = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
const tapped = (key: string) => ({
  type: "WordLookedUp" as const,
  lang: "nl",
  key,
  textId: "t1",
  at: AT_9 - HOUR,
});

interface Reads {
  slips: number;
  today: number;
  overview: number;
  review: number;
}

async function practice(more: (real: AppServices) => Partial<AppServices> = () => ({})) {
  const kit = await todaySetup({
    starter: starterList(1, 40),
    events: [
      ...usedApp(),
      ...storyText("t1", WORDS.map((w) => `Hier is ${w}.`).join(" ")),
      ...WORDS.map(tapped),
    ],
    practice: bare([]),
  });
  const real = kit.services as unknown as AppServices;
  const reads: Reads = { slips: 0, today: 0, overview: 0, review: 0 };
  const lesson: Exercise[] = [];
  const services = {
    ...createMockServices({ latencyMs: 0, native: true, day: "normal" }),
    ...real,
    startPractice: async (o) => {
      const made = await real.startPractice(o);
      lesson.splice(0, lesson.length, ...made);
      return made;
    },
    comeBack: async (e) => {
      const again = await real.comeBack!(e);
      if (again) lesson.push(again);
      return again;
    },
    ...more(real),
  } as AppServices;
  const count =
    <A extends unknown[], R>(name: keyof Reads, f: (...a: A) => R) =>
    (...a: A) => {
      reads[name]++;
      return f(...a);
    };
  services.slips = count("slips", services.slips.bind(services));
  services.today = count("today", services.today.bind(services));
  services.practiceOverview = count("overview", services.practiceOverview.bind(services));
  services.reviewOverview = count("review", services.reviewOverview.bind(services));
  const history = createMemoryHistory({ initialEntries: ["/words"] });
  render(<App services={services} history={history} />);
  return { kit, services, history, lesson, reads };
}

type Page = Awaited<ReturnType<typeof practice>>;

const metNow = () => screen.queryByRole("link", { name: MET });
const met = () => screen.findByRole("link", { name: MET }, { timeout: 5000 });
const numberOn = (el: Element | null) => Number(el?.querySelector(".k-slip-n")?.textContent);
const inLesson = (r: RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>(".k-lesson button")].find(
    (b) => r.test(b.textContent.trim()) && !b.disabled,
  );
const GO_ON = /^(Continue|Finish|Got it)/;

/** Gives the answer to the exercise on the screen, as a person does. */
async function give(e: Exercise, wrong: boolean) {
  // The card of a question takes no press while it comes in.
  await pause(330);
  const field = document.querySelector<HTMLInputElement>(".ex-typed input, .ex-typed textarea");
  const choices = [...document.querySelectorAll<HTMLButtonElement>(".ex-choice")];
  if (field) {
    fireEvent.change(field, { target: { value: wrong ? "fout" : e.answer } });
    fireEvent.submit(field.closest("form")!);
  } else if (choices.length > 0) {
    const right = (b: Element) => b.textContent!.includes(e.answer);
    fireEvent.click(choices.find((b) => right(b) !== wrong)!);
  } else if (e.pieces) {
    const words = wrong ? e.pieces : e.answer.replace(/[.?!]$/, "").split(" ");
    for (const w of words) {
      const piece = [
        ...document.querySelectorAll<HTMLButtonElement>(".ex-pieces button:not([disabled])"),
      ].find((b) => b.textContent.replace(/\d+$/, "").toLowerCase() === w.toLowerCase());
      fireEvent.click(piece!);
    }
    fireEvent.click(inLesson(/^Check/)!);
  } else throw new Error(`No way to answer ${e.kind}`);
}
async function answerOne(e: Exercise, wrong: boolean) {
  await give(e, wrong);
  await waitFor(() => expect(inLesson(GO_ON)).toBeDefined(), { timeout: 4000 });
}

/** A new word's card or a card of pairs, which count for no word. True when it was one. */
async function passed(e: Exercise): Promise<boolean> {
  if (e.kind !== "meet" && !e.pairs) return false;
  await pause(330);
  for (const text of (e.pairs ?? []).flatMap((p) => [p.nl, p.en])) {
    const tiles = [...document.querySelectorAll<HTMLButtonElement>(".ex-pairs button")];
    fireEvent.click(tiles.find((b) => b.textContent.trim() === text)!);
    await pause(20);
  }
  await waitFor(() => expect(inLesson(GO_ON)).toBeDefined(), { timeout: 4000 });
  fireEvent.click(inLesson(GO_ON)!);
  await pause(220);
  return true;
}

/** Answers `stop` exercises and presses ×, or goes to the end. Gives the words answered. */
async function run({ lesson }: Page, o: { stop?: number; wrong?: string[] } = {}) {
  await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
  const done: string[] = [];
  for (let i = 0; i < lesson.length; i++) {
    const e = lesson[i]!;
    if (await passed(e)) continue;
    await answerOne(e, !!o.wrong?.includes(e.key));
    done.push(e.key);
    if (o.stop === done.length) {
      fireEvent.click(screen.getByRole("button", { name: "Close the lesson" }));
      return done;
    }
    fireEvent.click(inLesson(GO_ON)!);
    await pause(220);
  }
  return done;
}

/** The numbers that the tile of tapped words had as a link, from now on. */
function watchMet() {
  const seen = new Set<number>();
  const look = () => {
    const el = metNow();
    if (el) seen.add(numberOn(el));
  };
  const watch = new MutationObserver(look);
  watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  return () => {
    look();
    watch.disconnect();
    return [...seen];
  };
}

/** Lets the time of the page run on, for how old an answer may be. */
let later = 0;
function letTimeRunOn(ms: number) {
  const now = Date.now;
  if (!vi.isMockFunction(Date.now)) {
    later = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now() + later);
  }
  later += ms;
}

describe("practiced words leave Words", () => {
  it.each([1, 3, 4])(
    "left with × after %i of 5, at once",
    async (stop) => {
      const page = await practice();
      expect(numberOn(await met())).toBe(5);
      fireEvent.click(await met());
      await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
      const seen = watchMet();
      await run(page, { stop });
      await waitFor(() => expect(numberOn(metNow())).toBe(5 - stop), { timeout: 5000 });
      expect(seen()).toEqual([5 - stop]);
    },
    30_000,
  );

  it("the lesson of the slip that is left asks only its words", async () => {
    const page = await practice();
    fireEvent.click(await met());
    const done = await run(page, { stop: 2 });
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 5000 });
    page.lesson.splice(0);
    fireEvent.click(await met());
    await waitFor(() => expect(page.lesson.length).toBeGreaterThan(0), { timeout: 5000 });
    const asked = page.lesson.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key);
    expect([...asked, ...done].sort()).toEqual([...WORDS].sort());
  }, 30_000);

  it("answered to the end, with one mistake", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
    const seen = watchMet();
    await run(page, { wrong: ["brug"] });
    fireEvent.click(await screen.findByRole("link", { name: "Back to Words" }));
    await screen.findByRole("heading", { level: 1, name: "Words" });
    // The tiles are read. Without a flashcard there is no Review (0.5.3).
    await screen.findByRole("link", { name: /^Learn new words \d/ }, { timeout: 5000 });
    await waitFor(() => expect(document.querySelector("[data-held]")).toBeNull());
    expect(metNow()).toBeNull();
    act(() => page.history.push("/practice"));
    const mistakes = await screen.findByRole(
      "button",
      { name: /^Your mistakes this week/ },
      { timeout: 5000 },
    );
    expect(mistakes).toHaveTextContent(/1.*brug/);
    expect(metNow()).toBeNull();
    expect(seen()).toEqual([]);
  }, 40_000);

  it("after 31 seconds in the lesson", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
    letTimeRunOn(31_000);
    const seen = watchMet();
    await run(page, { stop: 2 });
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 5000 });
    expect(seen()).toEqual([3]);
  }, 30_000);

  it.each([0, 31_000])(
    "to another page and back, %i ms later",
    async (ms) => {
      const page = await practice();
      fireEvent.click(await met());
      await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
      const seen = watchMet();
      await run(page, { stop: 2 });
      act(() => page.history.push("/grammar"));
      await waitFor(() => expect(document.querySelector(".wt")).toBeNull());
      if (ms) letTimeRunOn(ms);
      act(() => page.history.push("/words"));
      await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 5000 });
      expect(seen()).toEqual([3]);
    },
    30_000,
  );

  it("left for another page with an answer still on its way", async () => {
    let letGo = () => {};
    const page = await practice((real) => ({
      answerExercise: async (...a) => {
        await new Promise<void>((done) => (letGo = done));
        return real.answerExercise(...a);
      },
    }));
    fireEvent.click(await met());
    await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
    while (await passed(page.lesson[0]!)) page.lesson.shift();
    const e = page.lesson[0]!;
    const seen = watchMet();
    await give(e, false);
    await pause(100);
    fireEvent.click(screen.getByRole("button", { name: "Close the lesson" }));
    await screen.findByRole("heading", { level: 1, name: "Words" });
    await pause(300);
    letGo();
    await waitFor(() => expect(numberOn(metNow())).toBe(4), { timeout: 5000 });
    expect(seen()).toEqual([4]);
  }, 30_000);

  it("a slip that is read slowly keeps its place and is no button meanwhile", async () => {
    let slow = false;
    const page = await practice((real) => ({
      slips: async (...a) => {
        if (slow) await new Promise((r) => setTimeout(r, 1500));
        return real.slips(...a);
      },
    }));
    fireEvent.click(await met());
    slow = true;
    await run(page, { stop: 2 });
    await screen.findByRole("heading", { level: 1, name: "Words" });
    await pause(400);
    expect(metNow()).toBeNull();
    expect(document.querySelectorAll(".wt .k-slips .k-slip").length).toBeGreaterThan(0);
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 6000 });
  }, 30_000);
});

describe("the reads of a lesson", () => {
  it("one of the slips when it is left, and none by its answers", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
    await pause(1000);
    const before = page.reads.slips;
    await run(page, { stop: 3 });
    await waitFor(() => expect(numberOn(metNow())).toBe(2), { timeout: 5000 });
    await pause(1500);
    expect(page.reads.slips - before).toBe(1);
    const still = { ...page.reads };
    await pause(1500);
    expect(page.reads).toEqual(still);
  }, 30_000);
});

describe("a lesson that was left", () => {
  it("with × is over: Practice shows its page", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await run(page, { stop: 2 });
    await waitFor(() => expect(document.querySelector(".practice")).toBeNull());
    act(() => page.history.push("/practice"));
    await screen.findByRole("heading", { level: 2, name: "Exercises" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Close the lesson" })).toBeNull();
    act(() => page.history.push("/words"));
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 5000 });
  }, 30_000);

  it("by going to another page is over too, with its answers saved", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await screen.findByRole("button", { name: "Close the lesson" }, { timeout: 5000 });
    while (await passed(page.lesson[0]!)) page.lesson.shift();
    await answerOne(page.lesson[0]!, false);
    act(() => page.history.push("/words"));
    await waitFor(() => expect(document.querySelector(".practice")).toBeNull());
    await waitFor(() => expect(numberOn(metNow())).toBe(4), { timeout: 5000 });
  }, 30_000);
});
