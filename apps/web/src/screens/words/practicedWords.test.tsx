/**
 * "The words I tapped don't go away": their flashcards answered by clicks on the page itself, over
 * the real services, without a new start of the app.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  const services = {
    ...createMockServices({ latencyMs: 0, native: true, day: "normal" }),
    ...real,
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
  return { kit, services, history, reads };
}

const metNow = () => screen.queryByRole("link", { name: MET });
const met = () => screen.findByRole("link", { name: MET }, { timeout: 5000 });
const numberOn = (el: Element | null) => Number(el?.querySelector(".k-slip-n")?.textContent);
const shownWord = () => document.querySelector(".review-card .review-word")?.textContent.trim();
const inRun = () => screen.findByRole("button", { name: "Close Review" }, { timeout: 5000 });
const front = () => screen.findByRole("button", { name: /Show answer/ }, { timeout: 5000 });

/** Turns the card on the screen and answers it, as a person does. Gives its word. */
async function answerOne(wrong: string[] = []): Promise<string> {
  await front();
  // A card takes no press while it comes in, and its answer not at once.
  await pause(330);
  const word = shownWord()!;
  fireEvent.keyDown(window, { key: " " });
  await pause(330);
  // 1 is Again, 3 is Good.
  fireEvent.keyDown(window, { key: wrong.includes(word) ? "1" : "3" });
  await pause(220);
  return word;
}

/** Answers `stop` cards and presses ×, or goes to the end. Gives the words answered. */
async function run(o: { stop?: number; wrong?: string[] } = {}) {
  await inRun();
  const done: string[] = [];
  while (done.length < (o.stop ?? WORDS.length)) done.push(await answerOne(o.wrong));
  if (o.stop) fireEvent.click(screen.getByRole("button", { name: "Close Review" }));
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
      await practice();
      expect(numberOn(await met())).toBe(5);
      fireEvent.click(await met());
      await inRun();
      const seen = watchMet();
      await run({ stop });
      await waitFor(() => expect(numberOn(metNow())).toBe(5 - stop), { timeout: 5000 });
      expect(seen()).toEqual([5 - stop]);
    },
    30_000,
  );

  it("the run of the slip that is left asks only its words", async () => {
    await practice();
    fireEvent.click(await met());
    const done = await run({ stop: 2 });
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 5000 });
    fireEvent.click(await met());
    await inRun();
    const asked = [await answerOne(), await answerOne(), await answerOne()];
    expect([...asked, ...done].sort()).toEqual([...WORDS].sort());
  }, 30_000);

  it("answered to the end, with one mistake", async () => {
    await practice();
    fireEvent.click(await met());
    await inRun();
    const seen = watchMet();
    await run({ wrong: ["brug"] });
    fireEvent.click(screen.getByRole("button", { name: "Close Review" }));
    await screen.findByRole("heading", { level: 1, name: "Words" });
    // The tiles are read.
    await screen.findByRole("link", { name: /^Learn new words \d/ }, { timeout: 5000 });
    await waitFor(() => expect(document.querySelector("[data-held]")).toBeNull());
    expect(metNow()).toBeNull();
    expect(seen()).toEqual([]);
  }, 40_000);

  it("after 31 seconds in the flashcards", async () => {
    await practice();
    fireEvent.click(await met());
    await inRun();
    letTimeRunOn(31_000);
    const seen = watchMet();
    await run({ stop: 2 });
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 5000 });
    expect(seen()).toEqual([3]);
  }, 30_000);

  it.each([0, 31_000])(
    "to another page and back, %i ms later",
    async (ms) => {
      const page = await practice();
      fireEvent.click(await met());
      await inRun();
      const seen = watchMet();
      await run({ stop: 2 });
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
    await practice((real) => ({
      keepReview: (...a) => {
        const store = real.keepReview!(...a);
        return async () => {
          await new Promise<void>((done) => (letGo = done));
          return store();
        };
      },
    }));
    fireEvent.click(await met());
    await inRun();
    const seen = watchMet();
    await answerOne();
    await pause(100);
    fireEvent.click(screen.getByRole("button", { name: "Close Review" }));
    await screen.findByRole("heading", { level: 1, name: "Words" });
    await pause(300);
    letGo();
    await waitFor(() => expect(numberOn(metNow())).toBe(4), { timeout: 5000 });
    expect(seen()).toEqual([4]);
  }, 30_000);

  it("a slip that is read slowly keeps its place and is no button meanwhile", async () => {
    let slow = false;
    await practice((real) => ({
      slips: async (...a) => {
        if (slow) await new Promise((r) => setTimeout(r, 1500));
        return real.slips(...a);
      },
    }));
    fireEvent.click(await met());
    slow = true;
    await run({ stop: 2 });
    await screen.findByRole("heading", { level: 1, name: "Words" });
    await pause(400);
    expect(metNow()).toBeNull();
    expect(document.querySelectorAll(".wt .k-slips .k-slip").length).toBeGreaterThan(0);
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 6000 });
  }, 30_000);
});

describe("the reads of a run", () => {
  it("one of the slips when it is left, and none by its answers", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await inRun();
    await pause(1000);
    const before = page.reads.slips;
    await run({ stop: 3 });
    await waitFor(() => expect(numberOn(metNow())).toBe(2), { timeout: 5000 });
    await pause(1500);
    expect(page.reads.slips - before).toBe(1);
    const still = { ...page.reads };
    await pause(1500);
    expect(page.reads).toEqual(still);
  }, 30_000);
});

describe("a run that was left", () => {
  it("with × is over: Practice shows its page", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await run({ stop: 2 });
    await waitFor(() => expect(document.querySelector(".review-card")).toBeNull());
    act(() => page.history.push("/practice"));
    await screen.findByRole("heading", { level: 2, name: "Exercises" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Close Review" })).toBeNull();
    act(() => page.history.push("/words"));
    await waitFor(() => expect(numberOn(metNow())).toBe(3), { timeout: 5000 });
  }, 30_000);

  it("by going to another page is over too, with its answers saved", async () => {
    const page = await practice();
    fireEvent.click(await met());
    await inRun();
    await answerOne();
    act(() => page.history.push("/words"));
    await waitFor(() => expect(document.querySelector(".review-card")).toBeNull());
    await waitFor(() => expect(numberOn(metNow())).toBe(4), { timeout: 5000 });
  }, 30_000);
});
