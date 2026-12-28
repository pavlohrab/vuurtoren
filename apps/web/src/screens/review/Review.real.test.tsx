/** Review on the real services, in memory: the cards of more due words, and an undo. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { type DayPlan, ref } from "@app/core";
import { createMockServices } from "../../services/mock.js";
import {
  AT_9,
  DAY,
  DAY0,
  closeAll,
  dueCards,
  slowCards,
  todaySetup,
  usedApp,
} from "../../services/todayTestKit.js";
import type { AppServices } from "../../services/types.js";
import { forgetRetries } from "./reviewRetries.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AT_9);
  forgetRetries();
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await closeAll();
});

/** A list of 10 cards today and `n` due ones; `open` shows Review as a new visit does. */
async function review(n: number) {
  const kit = await todaySetup({
    starter: [],
    settings: { minutesPerDay: 5 },
    events: [...usedApp(), ...slowCards(), dueCards(n)],
  });
  await kit.services.today();
  const real = kit.services as unknown as AppServices;
  const answered: number[] = [];
  /** With `on`, each save waits for `next`, the oldest first; `next(true)` makes it fail. */
  const slow = {
    on: false,
    undoFails: false,
    waiting: [] as ((fail: boolean) => void)[],
    async next(fail = false) {
      await waitFor(() => expect(slow.waiting.length).toBeGreaterThan(0));
      await act(async () => slow.waiting.shift()!(fail));
    },
  };
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, synced: true, native: true }),
    reviewOverview: real.reviewOverview,
    reviewQueue: real.reviewQueue,
    undoReview: async (...args) => {
      if (slow.undoFails) throw new Error("");
      return real.undoReview(...args);
    },
    lastReview: real.lastReview,
    moreDueCards: real.moreDueCards,
    today: real.today,
    answerReview: async (cardId, rating, ms, at, seen) => {
      answered.push(cardId);
      if (slow.on && (await new Promise<boolean>((go) => slow.waiting.push(go))))
        throw new Error("");
      return real.answerReview(cardId, rating, ms, at, seen);
    },
  };
  const open = (path = "/review") => {
    cleanup();
    render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  };
  open();
  return { kit, services, answered, slow, open, user: userEvent.setup() };
}
type Run = Awaited<ReturnType<typeof review>>;

/** The word on the card. */
const shownWord = () => document.querySelector(".review-word")?.textContent?.trim();

async function answerCards({ user, answered }: Run, n: number) {
  for (let i = 0; i < n; i++) {
    const before = answered.length;
    await screen.findByRole("button", { name: /Show answer/ });
    const word = shownWord();
    await user.keyboard(" ");
    await user.keyboard("3");
    await waitFor(() => expect(answered.length).toBe(before + 1));
    await waitFor(() => expect(shownWord()).not.toBe(word));
    // The end has its links once the last answer is saved.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      ),
    );
  }
}

/** Turns the card on screen and answers it with a key, `ms` after it came; says which it was. */
function key(rating: 1 | 2 | 3 | 4, ms = 0): string {
  const word = shownWord()!;
  if (ms) vi.setSystemTime(Date.now() + ms);
  fireEvent.keyDown(window, { key: " " });
  fireEvent.keyDown(window, { key: String(rating) });
  return word;
}
const undoKey = () => fireEvent.keyDown(window, { key: "z" });
const front = () => screen.findByRole("button", { name: /Show answer/ });
const counts = () => screen.getAllByRole("status")[0]!.textContent;
/** The answers in the database that were not taken back, in their order. */
async function stored({ kit }: Run) {
  const events = (await kit.repo.events()).map((e) => ({ id: e.id, ...e.event }));
  const undone = new Set(events.flatMap((e) => (e.type === "CardReviewUndone" ? e.reviewId : [])));
  return events.flatMap((e) =>
    e.type === "CardReviewed" && e.at >= DAY0 && !undone.has(e.id)
      ? [{ word: word(e.cardId), rating: e.rating, ms: e.durationMs, at: e.at }]
      : [],
  );
}

const moreDue = () => screen.findByRole("link", { name: "Practice 10 more words that are due" });
const word = (cardId: number) => `card${cardId - 100}`;

describe("Review on the real services", () => {
  it("a second round of due words asks other cards, each answered once", async () => {
    const run = await review(35);
    await answerCards(run, 10);
    await run.user.click(await moreDue());
    await answerCards(run, 10);
    await run.user.click(await moreDue());
    await answerCards(run, 10);
    expect(run.answered).toHaveLength(30);
    expect(new Set(run.answered).size).toBe(30);
    const stored = (await run.kit.repo.events()).flatMap((e) =>
      e.event.type === "CardReviewed" && e.event.at >= DAY0 ? [e.event] : [],
    );
    expect(stored.map((e) => e.cardId)).toEqual(run.answered);
    for (const e of stored) {
      expect(e.schedule.reps).toBe(e.previous!.reps + 1);
      expect(e.schedule.due).toBeGreaterThan(DAY0 + 86_400_000);
    }
  }, 60_000);

  it("an undo after Review is opened again shows the card of the more due words", async () => {
    const run = await review(35);
    await answerCards(run, 10);
    await run.user.click(await moreDue());
    await answerCards(run, 1);
    const last = run.answered.at(-1)!;
    forgetRetries();
    run.open();
    // The page that opens: its own Undo, not the one of the frame that shows while it loads.
    await moreDue();
    await run.user.click(await screen.findByRole("button", { name: /Undo/ }));
    await waitFor(() => expect(shownWord()).toBe(word(last)));
  }, 60_000);

  it("an undo after the next ten are started shows the card again", async () => {
    const run = await review(35);
    await answerCards(run, 10);
    await run.user.click(await moreDue());
    await answerCards(run, 10);
    await run.user.click(await moreDue());
    await screen.findByRole("button", { name: /Show answer/ });
    const last = run.answered.at(-1)!;
    await run.user.click(screen.getByRole("button", { name: /Undo/ }));
    await waitFor(() => expect(shownWord()).toBe(word(last)));
  }, 60_000);
});

describe("Fast answers, while the last ones are still being saved", () => {
  it("three keys are three stored answers, in order, each for its card with its time", async () => {
    const run = await review(5);
    await front();
    run.slow.on = true;
    const words = [key(3, 2000), key(1, 3000), key(4, 4000)];
    expect(new Set(words).size).toBe(3);
    expect(words).not.toContain(shownWord());
    // One after another: the second is not sent before the first is saved.
    await waitFor(() => expect(run.answered).toHaveLength(1));
    const next = shownWord();
    for (let i = 0; i < 3; i++) await run.slow.next();
    await waitFor(() => expect(counts()).toMatch(/^2 answered, 1 to retry, 2 cards to go/));
    expect(shownWord()).toBe(next);
    expect((await stored(run)).map(({ word, rating, ms }) => [word, rating, ms])).toEqual([
      [words[0], 3, 2000],
      [words[1], 1, 3000],
      [words[2], 4, 4000],
    ]);
  }, 60_000);

  it("each answer is kept at its press, not when the one before it is saved", async () => {
    const run = await review(5);
    await front();
    const kept: number[] = [];
    run.services.keepReview = (cardId) => {
      kept.push(cardId);
      return () => new Promise(() => undefined);
    };
    key(3);
    key(3);
    key(1);
    expect(kept).toHaveLength(3);
    expect(new Set(kept).size).toBe(3);
  }, 60_000);

  it("an answer that waits past 4:00 keeps the study day it was given on", async () => {
    const run = await review(3);
    await front();
    run.slow.on = true;
    const given = DAY0 + 86_400_000 - 1000;
    vi.setSystemTime(given);
    key(3);
    vi.setSystemTime(given + 5000);
    run.kit.clock.set(given + 5000);
    await run.slow.next();
    await waitFor(async () => expect(await stored(run)).toHaveLength(1));
    expect((await stored(run))[0]!.at).toBe(given);
  }, 60_000);

  it("a missed card comes back until its step is done, and not over the card on screen", async () => {
    const run = await review(3);
    const queue = vi.spyOn(run.services, "reviewQueue");
    await front();
    run.slow.on = true;
    const missed = key(1);
    key(3);
    const last = shownWord();
    await run.slow.next();
    await run.slow.next();
    await waitFor(() => expect(counts()).toMatch(/^1 answered, 1 to retry, 1 card to go/));
    fireEvent.keyDown(window, { key: " " });
    const later = Date.now() + 11 * 60_000;
    vi.setSystemTime(later);
    run.kit.clock.set(later);
    const reads = queue.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(queue.mock.calls.length).toBeGreaterThan(reads));
    await act(() => new Promise<void>((done) => setTimeout(done, 100)));
    expect(counts()).toMatch(/^1 answered, 1 to retry, 1 card to go/);
    // Still turned.
    expect(shownWord()).toBe(last);
    expect(screen.getByRole("button", { name: /Good/ })).toBeVisible();
    fireEvent.keyDown(window, { key: "3" });
    expect(shownWord()).toBe(missed);
    key(1);
    await run.slow.next();
    await run.slow.next();
    // Nothing else is left, so it comes again before its 10 minutes are over.
    await waitFor(() => expect(counts()).toMatch(/^2 answered, 1 to retry/));
    await front();
    expect(shownWord()).toBe(missed);
    key(3);
    await run.slow.next();
    expect(await screen.findByRole("heading", { name: "Your review is done" })).toBeVisible();
    expect((await stored(run)).filter((a) => a.word === missed)).toHaveLength(3);
  }, 60_000);

  it("Undo waits for the save and takes the last answer back; twice, the last two", async () => {
    const run = await review(5);
    await front();
    run.slow.on = true;
    const words = [key(3), key(3), key(3)];
    undoKey();
    undoKey();
    // A press now belongs to neither card.
    key(4);
    for (let i = 0; i < 3; i++) await run.slow.next();
    await waitFor(() => expect(shownWord()).toBe(words[1]));
    await waitFor(() => expect(counts()).toMatch(/^1 answered, 4 cards to go/));
    expect((await stored(run)).map((a) => a.word)).toEqual([words[0]]);
    // The one taken back first comes right after it, and both can be answered again.
    await front();
    expect([key(2), key(2)]).toEqual([words[1], words[2]]);
    await run.slow.next();
    await run.slow.next();
    await waitFor(() => expect(counts()).toMatch(/^3 answered, 2 cards to go/));
    expect((await stored(run)).map((a) => [a.word, a.rating])).toEqual([
      [words[0], 3],
      [words[1], 2],
      [words[2], 2],
    ]);
  }, 60_000);

  it("a save that fails brings its card back; the answers after it are kept", async () => {
    const run = await review(5);
    await front();
    run.slow.on = true;
    const words = [key(3), key(3), key(3)];
    await run.slow.next();
    await run.slow.next(true);
    expect(await screen.findByText(/^The answer could not be saved\./)).toBeVisible();
    expect(shownWord()).toBe(words[1]);
    await run.slow.next();
    await waitFor(() => expect(counts()).toMatch(/^2 answered, 3 cards to go/));
    expect(shownWord()).toBe(words[1]);
    expect((await stored(run)).map((a) => a.word)).toEqual([words[0], words[2]]);
    key(1);
    await run.slow.next();
    await waitFor(async () => expect(await stored(run)).toHaveLength(3));
    expect((await stored(run)).at(-1)).toMatchObject({ word: words[1], rating: 1 });
  }, 60_000);

  it("a failed card comes after a card that is turned already", async () => {
    const run = await review(5);
    await front();
    run.slow.on = true;
    const failed = key(3);
    const turned = shownWord();
    fireEvent.keyDown(window, { key: " " });
    await run.slow.next(true);
    expect(await screen.findByText(/^The answer could not be saved\./)).toBeVisible();
    expect(shownWord()).toBe(turned);
    fireEvent.keyDown(window, { key: "4" });
    expect(shownWord()).toBe(failed);
    await run.slow.next();
    await waitFor(async () =>
      expect((await stored(run)).map((a) => [a.word, a.rating])).toEqual([[turned, 4]]),
    );
  }, 60_000);

  it("Undo after a save that failed takes back no other answer", async () => {
    const run = await review(5);
    await front();
    run.slow.on = true;
    const words = [key(3), key(3)];
    undoKey();
    await run.slow.next();
    await run.slow.next(true);
    await waitFor(() => expect(counts()).toMatch(/^1 answered, 4 cards to go/));
    expect(shownWord()).toBe(words[1]);
    expect((await stored(run)).map((a) => a.word)).toEqual([words[0]]);
  }, 60_000);

  it("the end comes when all answers are saved", async () => {
    const run = await review(3);
    await front();
    run.slow.on = true;
    for (let i = 0; i < 3; i++) key(3);
    for (let i = 0; i < 3; i++) {
      expect(screen.getByText("Checking for more cards…")).toBeVisible();
      await run.slow.next();
    }
    expect(await screen.findByText(/^3 answers in this review\./)).toBeVisible();
  }, 60_000);

  it("leaving loses no answer, and a new visit waits for them", async () => {
    const run = await review(5);
    await front();
    run.slow.on = true;
    const words = [key(3), key(3), key(3)];
    run.open();
    for (let i = 0; i < 3; i++) await run.slow.next();
    await front();
    expect(words).not.toContain(shownWord());
    expect((await stored(run)).map((a) => a.word)).toEqual(words);
    expect(counts()).toMatch(/^2 cards to go/);
  }, 60_000);

  it("more due words take fast answers too", async () => {
    const run = await review(35);
    await answerCards(run, 10);
    await run.user.click(await moreDue());
    await front();
    run.slow.on = true;
    const words = Array.from({ length: 10 }, () => key(3));
    expect(new Set(words).size).toBe(10);
    for (let i = 0; i < 10; i++) await run.slow.next();
    expect(await screen.findByText(/^20 answers in this review\./)).toBeVisible();
    expect((await stored(run)).slice(10).map((a) => a.word)).toEqual(words);
  }, 60_000);
});

/** The card on screen is answered on another device, and its events are here. */
async function elsewhere({ kit }: Run): Promise<string> {
  const shown = shownWord()!;
  vi.setSystemTime(Date.now() + 5_000);
  const real = kit.services as unknown as AppServices;
  await real.answerReview(100 + Number(shown.slice(4)), 3, 1000);
  return shown;
}
/** The app comes to the foreground: the queue is read again. */
const reading = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));
const finger = (kind: "pointerDown" | "pointerUp") =>
  fireEvent[kind](document.querySelector<HTMLElement>(".review-card")!, {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: 100,
    clientY: 300,
    buttons: kind === "pointerUp" ? 0 : 1,
  });
const rates = () => screen.getAllByRole("button", { name: /Again|Hard|Good|Easy/ });

describe("A card that another device has answered", () => {
  it("goes with the next reading when it is not turned", async () => {
    const run = await review(5);
    await front();
    const word = await elsewhere(run);
    await reading();
    await waitFor(() => expect(shownWord()).not.toBe(word));
    await waitFor(() => expect(counts()).toMatch(/^4 cards to go/));
  }, 60_000);

  it("stays under a finger, and goes when the finger lets go", async () => {
    const run = await review(5);
    await front();
    finger("pointerDown");
    const word = await elsewhere(run);
    await reading();
    await new Promise((r) => setTimeout(r, 300));
    expect(shownWord()).toBe(word);
    finger("pointerUp");
    await waitFor(() => expect(shownWord()).not.toBe(word));
  }, 60_000);

  it.each(["before", "after"])(
    "stores no second answer when turned, read %s the press",
    async (when) => {
      const run = await review(5);
      await front();
      fireEvent.keyDown(window, { key: " " });
      const word = await elsewhere(run);
      if (when === "before") {
        await reading();
        await new Promise((r) => setTimeout(r, 300));
        expect(shownWord()).toBe(word);
      }
      fireEvent.keyDown(window, { key: "1" });
      await waitFor(() => expect(shownWord()).not.toBe(word));
      await waitFor(() => expect(counts()).toMatch(/^4 cards to go/));
      expect((await stored(run)).map((a) => [a.word, a.rating])).toEqual([[word, 3]]);
      const next = key(3);
      await waitFor(async () =>
        expect((await stored(run)).map((a) => a.word)).toEqual([word, next]),
      );
    },
    60_000,
  );
});

describe("What is said when a save fails or takes long", () => {
  it.each([
    ["answer", "The answer could not be saved."],
    ["undo", "The answer could not be taken back."],
  ])(
    "an %s that fails after Review was left is said in a toast",
    async (what, sentence) => {
      const run = await review(5);
      await front();
      run.slow.on = true;
      run.slow.undoFails = true;
      key(3);
      if (what === "undo") undoKey();
      fireEvent.click(screen.getByRole("button", { name: "Close Review" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: /Show answer/ })).toBeNull());
      await run.slow.next(what === "answer");
      expect(await screen.findByText(new RegExp(`^${sentence}`))).toBeVisible();
    },
    60_000,
  );

  it("the answer buttons are off while an undo takes long, and back with the card", async () => {
    const run = await review(5);
    await front();
    run.slow.on = true;
    const word = key(3);
    fireEvent.keyDown(window, { key: " " });
    undoKey();
    for (const b of rates()) expect(b).not.toHaveAttribute("aria-disabled");
    await waitFor(() => {
      for (const b of rates()) expect(b).toHaveAttribute("aria-disabled", "true");
    });
    await run.slow.next();
    await waitFor(() => expect(shownWord()).toBe(word));
    fireEvent.keyDown(window, { key: " " });
    for (const b of rates()) expect(b).not.toHaveAttribute("aria-disabled");
  }, 60_000);

  it("a failed undo leaves the end page, and Try again takes the answer back", async () => {
    const run = await review(1);
    const n = Number(/^\d+/.exec((await front(), counts()!))![0]);
    for (let i = 0; i < n; i++) {
      await front();
      key(3);
    }
    await screen.findByRole("heading", { name: "Your review is done" });
    run.slow.undoFails = true;
    const last = word(run.answered.at(-1)!);
    fireEvent.click(await screen.findByRole("button", { name: /Undo/ }));
    expect(await screen.findByText(/^The answer could not be taken back\./)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Your review is done" })).toBeVisible();
    expect(screen.queryByText("The review could not be saved.")).toBeNull();
    run.slow.undoFails = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(shownWord()).toBe(last));
    expect(screen.queryByText(/^The answer could not be taken back/)).toBeNull();
  }, 60_000);
});

describe("Review from Today with words whose English only the server can give", () => {
  const AWAY = "We could not get the English of 2 words.";

  /** A list of such words alone, seen on Today a moment ago. */
  async function waiting(words: string[]) {
    const server = { away: true, asked: [] as string[][] };
    const kit = await todaySetup({
      ...{ starter: [], topicSentences: { negation: 20 } },
      events: usedApp(),
      wordCards: {
        dictionaryHere: async () => ({ found: {}, pack: false }),
        searchDictionary: async (lemmas) => {
          server.asked.push(lemmas);
          if (server.away) throw new Error("no internet");
          const entry = { pos: "adj", glosses: ["strange"], article: null };
          return Object.fromEntries(lemmas.map((l) => [l, [entry]]));
        },
      },
    });
    const items = Array.from({ length: 6 }, (_, i) => ref.grammar("negation", i));
    const plan: DayPlan = {
      ...{ day: DAY0, dayEnd: DAY0 + DAY, stop: "A1", minutes: 20, pace: 30, cardPace: 9 },
      ...{ lessonSize: 10, spread: 0, grammarSaved: 0 },
      steps: [
        { kind: "words", items: words.map(ref.newWord) },
        { kind: "grammar", topic: "negation", items },
      ],
    };
    const { day, dayEnd } = plan;
    await kit.repo.append({ type: "TodayPlanned", lang: "nl", day, dayEnd, plan });
    await kit.services.today();
    await kit.services.todayCounted();
    const reviewQueue = vi.fn(kit.services.reviewQueue);
    const services = {
      ...createMockServices({ latencyMs: 0, synced: true, native: true }),
      ...kit.services,
      reviewQueue,
    } as AppServices;
    const history = createMemoryHistory({ initialEntries: ["/review?from=today"] });
    render(<App services={services} history={history} />);
    return { kit, server, reviewQueue, user: userEvent.setup() };
  }

  it("says so, never that no cards are due, also right after Try again", async () => {
    const { reviewQueue, user } = await waiting(["raar", "gek"]);
    expect(await screen.findByText(AWAY)).toBeVisible();
    for (let i = 0; i < 2; i++) {
      const read = reviewQueue.mock.calls.length;
      await user.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(read));
      await act(() => new Promise<void>((r) => setTimeout(r, 200)));
      expect(screen.getByText(AWAY)).toBeVisible();
      expect(screen.queryByText(/No cards are due/)).toBeNull();
    }
  }, 60_000);

  it("Try again asks the server at once, and a reading by itself does not", async () => {
    const { kit, server, reviewQueue, user } = await waiting(["raar", "gek"]);
    const second = () => kit.clock.set(kit.clock.now() + 1000);
    second();
    expect(await screen.findByText(AWAY)).toBeVisible();
    const asked = server.asked.length;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(server.asked).toHaveLength(asked + 1));
    expect(await screen.findByText(AWAY)).toBeVisible();
    // The app comes back to the front: a reading, and no question.
    second();
    const read = reviewQueue.mock.calls.length;
    await reading();
    await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(read));
    await act(() => new Promise<void>((r) => setTimeout(r, 200)));
    expect(server.asked).toHaveLength(asked + 1);
    server.away = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await front();
    expect(["raar", "gek"]).toContain(shownWord());
    expect(server.asked).toHaveLength(asked + 2);
  }, 60_000);
});
