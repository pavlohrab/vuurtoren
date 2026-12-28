/** Review with cards in their learning steps (307): a missed card comes again until they are done. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  LEARN_AHEAD_MS,
  answerCard,
  formatWait,
  nextStudyDayStart,
  previewCard,
} from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { CardRating, ReviewCard } from "../../services/nativeTypes.js";
import type { AppServices } from "../../services/types.js";
import { cards as cardsPart, dayOf, lesson } from "../lesson/testDay.js";
import { forgetRetries } from "./reviewRetries.js";

const AT = new Date(2026, 11, 28, 10, 0).getTime();
const MIN = 60_000;
const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AT);
  forgetRetries();
  Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 }) as DOMRect;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

interface Held {
  id: number;
  word: string;
  schedule?: CardSchedule;
  answered?: boolean;
}

/**
 * New cards (or the given ones) under the scheduler of the app and the rules of its queue: steps
 * that are due, then the list, then the waiting cards when nothing else is left.
 */
function steps(words: string[], o: { from?: "today"; done?: number; known?: string[] } = {}) {
  const held: Held[] = words.map((word, i) => ({
    id: i + 1,
    word,
    ...(o.known?.includes(word) && {
      schedule: {
        ...answerCard(undefined, 4, AT - 20 * 86_400_000, ctx),
        due: AT - 3_600_000,
      },
    }),
  }));
  const before = new Map<string, Held>();
  let seq = 0;
  let last: number | undefined;
  const inStep = (c: Held) =>
    !!c.answered && c.schedule!.state !== 2 && c.schedule!.due < nextStudyDayStart(Date.now());
  /** Runs while a queue is read, once. */
  const during: { job?: (() => Promise<void>) | undefined } = {};
  const view = (c: Held): ReviewCard => {
    const at = Date.now();
    const preview = previewCard(c.schedule, at, ctx);
    const of = <T,>(f: (r: CardRating) => T) =>
      ({ 1: f(1), 2: f(2), 3: f(3), 4: f(4) }) as Record<CardRating, T>;
    return {
      cardId: c.id,
      ...(c.schedule && { lastReview: c.schedule.lastReview }),
      deck: "d",
      isNew: !c.schedule,
      layout: "vocab",
      word: c.word,
      gloss: `${c.word} in English`,
      front: "",
      back: "",
      audioFront: [],
      audioBack: [],
      media: {},
      intervals: of((r) => formatWait(preview[r].due, at)),
      returns: of((r) => preview[r].state !== 2 && preview[r].due < nextStudyDayStart(at)),
    };
  };
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, synced: true, native: true }),
    reviewQueue: vi.fn(async () => {
      const { job } = during;
      during.job = undefined;
      if (job) await job();
      const now = Date.now();
      const mine = held.filter(inStep).sort((a, b) => a.schedule!.due - b.schedule!.due);
      const list = held.filter((c) => !c.answered);
      const ready = mine.filter((c) => c.schedule!.due <= now);
      const soon = mine.filter(
        (c) => c.schedule!.due > now && c.schedule!.due <= now + LEARN_AHEAD_MS,
      );
      const early = list.length ? [] : [...soon];
      if (!ready.length && early.length > 1 && early[0]!.id === last)
        early.splice(0, 2, early[1]!, early[0]!);
      const all = [...ready, ...early, ...list];
      return {
        cards: all.map(view),
        remaining: all.length,
        waiting: soon.length - early.length,
        steps: ready.length + soon.length,
        done: (o.done ?? 0) + held.filter((c) => c.answered && !inStep(c)).length,
        due: 0,
        fresh: list.length,
        nextDue: soon[0]?.schedule!.due ?? null,
      };
    }),
    answerReview: vi.fn(async (cardId: number, rating: CardRating, _ms: number, at?: number) => {
      const c = held.find((h) => h.id === cardId)!;
      const reviewId = `r${++seq}`;
      before.set(reviewId, { ...c });
      c.schedule = answerCard(c.schedule, rating, at ?? Date.now(), ctx);
      c.answered = true;
      last = cardId;
      return { reviewId };
    }),
    undoReview: vi.fn(async (cardId: number, reviewId: string) => {
      const i = held.findIndex((h) => h.id === cardId);
      held[i] = before.get(reviewId)!;
      before.delete(reviewId);
    }),
    lastReview: async () => {
      const id = [...before.keys()].at(-1);
      return id ? { cardId: before.get(id)!.id, reviewId: id, at: AT } : null;
    },
    moreDueCards: async () => [],
    today: async () => {
      const done = held.filter((c) => c.answered && !inStep(c)).length;
      return dayOf([cardsPart(held.length, done), lesson(7, 6)]);
    },
  };
  const open = () => {
    cleanup();
    const at = o.from ? `/review?from=${o.from}` : "/review";
    render(<App services={services} history={createMemoryHistory({ initialEntries: [at] })} />);
  };
  open();
  return { services, held, during, open };
}

const front = () => screen.findByRole("button", { name: /Show answer/ });
const word = () => document.querySelector(".review-word")?.textContent?.trim();
const meaning = () => document.querySelector(".review-gloss");
const bar = () =>
  screen.getByRole("progressbar", { name: "Review" }).getAttribute("aria-valuetext");
const nums = () => document.querySelector(".k-lesson-nums")?.textContent;
const status = () => document.querySelector(".k-lesson-counts [role=status]")?.textContent;
/** Turns the card on screen and answers it. */
async function give(rating: CardRating) {
  await front();
  fireEvent.keyDown(window, { key: " " });
  fireEvent.keyDown(window, { key: String(rating) });
}
/** Until everything is saved and read again. */
const settled = () =>
  waitFor(() =>
    expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute("aria-disabled"),
  );
const counts = (text: string, of: string) =>
  waitFor(() => {
    expect(status()).toBe(text);
    expect(bar()).toBe(of);
  });

describe("a card in its learning steps", () => {
  it("is to retry until its steps are done, and the bar counts it once", async () => {
    steps(["een", "twee", "drie", "vier"]);
    await front();
    expect(bar()).toBe("0 of 4");
    await give(1);
    // At once, before the answer is saved.
    expect(bar()).toBe("0 of 4");
    expect(nums()).toBe("0 answered1 to retry3 cards to go");
    await counts("1 to retry, 3 cards to go", "0 of 4");
    expect(word()).toBe("twee");
    vi.setSystemTime(AT + 2 * MIN);
    document.dispatchEvent(new Event("visibilitychange"));
    await settled();
    // It does not take the place of the card on screen, and it comes after it.
    expect(word()).toBe("twee");
    await counts("1 to retry, 3 cards to go", "0 of 4");
    await give(4);
    await waitFor(() => expect(word()).toBe("een"));
    await counts("1 answered, 1 to retry, 2 cards to go", "1 of 4");
    await give(3);
    await counts("1 answered, 1 to retry, 2 cards to go", "1 of 4");
    await give(4);
    await counts("2 answered, 1 to retry, 1 card to go", "2 of 4");
    await give(4);
    // Nothing else is left, so it comes before its 10 minutes are over.
    await waitFor(() => expect(word()).toBe("een"));
    await counts("3 answered, 1 to retry", "3 of 4");
    await give(3);
    expect(await screen.findByRole("heading", { name: "Your review is done" })).toBeVisible();
    expect(bar()).toBe("4 of 4");
  });

  it("the only card, missed five times, is there each time with its front", async () => {
    steps(["huis"]);
    const ends: string[] = [];
    const watch = new MutationObserver(() => {
      const h = document.querySelector("#review-end-title")?.textContent;
      if (h) ends.push(h);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    for (let i = 0; i < 5; i++) {
      await give(1);
      await waitFor(() => expect(word()).toBe("huis"));
      expect(meaning()).toBeNull();
      expect(await front()).toBeVisible();
      await counts("1 to retry", "0 of 1");
    }
    expect(ends).toEqual([]);
    watch.disconnect();
  });

  it("Undo puts the card back at its step, and the bar goes back by one card", async () => {
    steps(["een", "twee", "drie", "vier"]);
    await give(4);
    await give(4);
    await give(4);
    await counts("3 answered, 1 card to go", "3 of 4");
    for (const [rating, says] of [
      [1, "3 answered, 1 to retry"],
      [3, "3 answered, 1 to retry"],
    ] as const) {
      await give(rating);
      await counts(says, "3 of 4");
    }
    await give(3);
    await screen.findByRole("heading", { name: "Your review is done" });
    await settled();
    fireEvent.keyDown(window, { key: "z" });
    await waitFor(() => expect(word()).toBe("vier"));
    await counts("3 answered, 1 to retry", "3 of 4");
    fireEvent.keyDown(window, { key: "z" });
    await counts("3 answered, 1 to retry", "3 of 4");
    fireEvent.keyDown(window, { key: "z" });
    // Its first answer: it is a card that was not asked yet.
    await counts("3 answered, 1 card to go", "3 of 4");
    fireEvent.keyDown(window, { key: "z" });
    await counts("2 answered, 2 cards to go", "2 of 4");
  });

  it("a reload keeps the row and the bar", async () => {
    const { open } = steps(["een", "twee", "drie", "vier"], { from: "today" });
    await give(4);
    await give(4);
    await give(1);
    await counts("2 answered, 1 to retry, 1 card to go", "2 of 4");
    forgetRetries();
    open();
    await front();
    await counts("2 answered, 1 to retry, 1 card to go", "2 of 4");
  });

  it("after a reload Undo of the last step takes back one card of the bar", async () => {
    const { open } = steps(["een", "twee"], { from: "today" });
    await give(3);
    await give(4);
    await give(3);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Show answer/ })).toBeNull());
    await settled();
    forgetRetries();
    open();
    await settled();
    fireEvent.keyDown(window, { key: "z" });
    await waitFor(() => expect(word()).toBe("een"));
    await counts("1 answered, 1 to retry", "1 of 2");
  });

  it("an answer that the reading had already is not counted twice", async () => {
    const { during, services } = steps(["een", "twee", "drie", "vier"]);
    await front();
    // The answer is saved while a queue is read that has it already.
    const seen: (string | null)[] = [];
    const watch = new MutationObserver(() => {
      if (document.querySelector("[role=progressbar]")) seen.push(bar());
    });
    watch.observe(document.body, { childList: true, subtree: true, attributes: true });
    const reads = vi.mocked(services.reviewQueue).mock.calls.length;
    during.job = () => new Promise((r) => setTimeout(r, 60));
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() =>
      expect(vi.mocked(services.reviewQueue).mock.calls.length).toBeGreaterThan(reads),
    );
    await give(4);
    await counts("1 answered, 3 cards to go", "1 of 4");
    await settled();
    await new Promise((r) => setTimeout(r, 100));
    watch.disconnect();
    expect(seen).toContain("1 of 4");
    expect(seen.filter((of) => !["0 of 4", "1 of 4"].includes(of!))).toEqual([]);
  });

  it("an answer that is not saved leaves the counts as they were", async () => {
    const { services } = steps(["een", "twee"]);
    await front();
    vi.mocked(services.answerReview).mockRejectedValueOnce(new Error("disk full"));
    await give(1);
    expect(await screen.findByRole("alert")).toBeVisible();
    await counts("2 cards to go", "0 of 2");
  });

  it("the buttons say in how many minutes or days the card comes back", async () => {
    steps(["huis"]);
    await give(3);
    await waitFor(() => expect(word()).toBe("huis"));
    await front();
    fireEvent.keyDown(window, { key: " " });
    const says = [...document.querySelectorAll(".k-rate .k-rate-interval")].map(
      (e) => e.textContent,
    );
    expect(says.slice(0, 2)).toEqual(["1 min", "10 min"]);
    expect(says[2]).toMatch(/^\d+ days?$/);
    expect(says[3]).toMatch(/^\d+ days$/);
    expect(screen.getByRole("button", { name: /Again/ })).toHaveAccessibleName("Again 1 minute");
  });

  describe("the days that the answer gives, with the load of the days", () => {
    const says = () =>
      [...document.querySelectorAll(".k-rate .k-rate-interval")].map((e) => e.textContent!.trim());
    const turn = () => fireEvent.keyDown(window, { key: " " });
    const days = { 1: "10m", 2: "41d", 3: "42d", 4: "43d" };

    it("are asked once for a card, when its answer shows, and after the answers before it", async () => {
      const { services } = steps(["een", "twee"], { known: ["een", "twee"] });
      const reviewIntervals = vi.fn<(id: number) => Promise<typeof days>>(async () => days);
      Object.assign(services, { reviewIntervals });
      await front();
      expect(reviewIntervals).not.toHaveBeenCalled();
      turn();
      await waitFor(() => expect(says()[2]).toBe("42 days"));
      expect(says()[0]).toBe("10 min");
      let store = () => {};
      vi.mocked(services.answerReview).mockReturnValueOnce(
        new Promise((r) => (store = () => r({ reviewId: "x" }))),
      );
      fireEvent.keyDown(window, { key: "3" });
      await waitFor(() => expect(word()).toBe("twee"));
      turn();
      // No days that can still move, but the minutes stand.
      await waitFor(() => expect(says()).toEqual(["10 min", "", "", ""]));
      expect(reviewIntervals.mock.calls).toEqual([[1]]);
      store();
      await waitFor(() => expect(says()[2]).toBe("42 days"));
      expect(reviewIntervals.mock.calls).toEqual([[1], [2]]);
    });

    it("are those of FSRS when they can't be read", async () => {
      const { services } = steps(["een"], { known: ["een"] });
      Object.assign(services, { reviewIntervals: () => Promise.reject(new Error("no")) });
      await front();
      turn();
      await waitFor(() => expect(says()[3]).toMatch(/^\d+(\.\d)? (days|months)$/));
    });
  });

  it("a known card that is missed waits 10 minutes and one Good is enough", async () => {
    steps(["een", "twee"], { known: ["een"] });
    await front();
    expect(word()).toBe("een");
    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByRole("button", { name: /Again/ })).toHaveAccessibleName("Again 10 minutes");
    fireEvent.keyDown(window, { key: "1" });
    await counts("1 to retry, 1 card to go", "0 of 2");
    await give(4);
    await waitFor(() => expect(word()).toBe("een"));
    await give(3);
    expect(await screen.findByRole("heading", { name: "Your review is done" })).toBeVisible();
    expect(bar()).toBe("2 of 2");
  });
});
