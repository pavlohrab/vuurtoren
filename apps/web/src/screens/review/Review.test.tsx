import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { ReviewCard } from "../../services/nativeTypes.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { cards, dayOf } from "../lesson/testDay.js";
import { sanitizeCardHtml } from "./sanitize.js";
import { reviewCounts } from "./reviewCounts.js";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";

// What was played, in order ("word-demo1", "sentence-demo1"). The play buttons also fetch clips
// ahead to know whether there is anything to play, so fetching is not playing.
const said = vi.hoisted(() => [] as string[]);
// A word clip this long (ms), when set: its end is logged too ("end word-demo1").
const wordMs = vi.hoisted(() => ({ value: 0 }));
// How often what was playing was stopped.
const stops = vi.hoisted(() => ({ value: 0 }));
vi.mock("../../audio/play.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../audio/play.js")>();
  return {
    ...real,
    say: async (...args: Parameters<typeof real.say>) => {
      const id = args[0].clip ?? args[0].text ?? "";
      said.push(id);
      if (wordMs.value && id.startsWith("word-")) {
        await new Promise((r) => setTimeout(r, wordMs.value));
        said.push(`end ${id}`);
        return "clip" as const;
      }
      return real.say(...args);
    },
    stopSaying: () => {
      stops.value++;
      real.stopSaying();
    },
  };
});
/** What `Element.animate` played, in order: jsdom has none, so a recorder stands in. */
let played: { el: Element; keyframes: Keyframe[]; timing: KeyframeAnimationOptions }[] = [];
beforeEach(() => {
  // jsdom has no layout, and no range knows its place.
  Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, height: 0 }) as DOMRect;
  said.length = 0;
  wordMs.value = 0;
  played = [];
  Element.prototype.animate = function (this: Element, keyframes, timing) {
    played.push({
      el: this,
      keyframes: keyframes as Keyframe[],
      timing: timing as KeyframeAnimationOptions,
    });
    return { cancel() {}, finish() {}, onfinish: null, oncancel: null } as unknown as Animation;
  };
});
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.useRealTimers();
});

/** Grade buttons take a press 300 ms after Show answer (the arming rule): wait past it. */
const pastArming = () => new Promise((r) => setTimeout(r, 320));
const copies = () => document.querySelectorAll(".k-swipe-copy");
/** The numbers in a transform: translate x and y, rotate, and scale when there is one. */
function parts(transform: string) {
  const n = (re: RegExp) => Number(re.exec(transform)?.[1] ?? NaN);
  const t = /translate\(([-\d.]+)px(?:,\s*([-\d.]+)px)?\)/.exec(transform);
  return {
    x: Number(t?.[1] ?? NaN),
    y: Number(t?.[2] ?? 0),
    rotate: n(/rotate\(([-\d.]+)deg\)/),
    scale: n(/scale\(([-\d.]+)\)/),
  };
}

function setup(path = "/review", patch: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0, synced: true, native: true });
  const services: AppServices = { ...base, ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

/** A new card as the scheduler gives it: each answer but Easy keeps it in its learning steps. */
const NEW = {
  intervals: { 1: "1m", 2: "6m", 3: "10m", 4: "8d" },
  returns: { 1: true, 2: true, 3: true, 4: false },
};

/** Today with its flashcards done, which is when more words are offered. */
const cardsBehind = async () => dayOf([cards(2, 2)]);

/** Waits until the count from the queue's last fetch is on screen. */
async function fetchedShown(reviewQueue: { mock: { results: { value: unknown }[] } }) {
  const last = reviewQueue.mock.results.at(-1)!.value as Promise<{
    remaining: number;
    waiting?: number;
  }>;
  const { remaining, waiting = 0 } = await last;
  await screen.findByText(new RegExp(`(^| )${remaining + waiting} cards to go`));
}

describe("Review", () => {
  it("the word is underlined in the card's own sentence, before the answer too", async () => {
    const base = createMockServices({ latencyMs: 0, native: true, synced: true });
    setup("/review", {
      reviewQueue: async (...args) => {
        const queue = await base.reviewQueue(...args);
        const [first, ...rest] = queue.cards;
        return { ...queue, cards: [{ ...first!, sentenceHighlight: [13, 18] }, ...rest] };
      },
    });
    const sentence = await waitFor(() => {
      const el = document.querySelector(".review-sentence");
      expect(el).toHaveTextContent("Ik ga met de fiets naar mijn werk.");
      return el!;
    });
    expect(sentence.querySelector("mark")).toHaveTextContent(/^fiets$/);
  });

  it("keeps the last answer in the review flow while learning retries are loaded", async () => {
    const full = await createMockServices({
      latencyMs: 0,
      native: true,
      synced: true,
    }).reviewQueue();
    const [last, retry] = full.cards;
    let finish: (result: typeof full) => void = () => {};
    const refresh = new Promise<typeof full>((resolve) => {
      finish = resolve;
    });
    const reviewQueue = vi
      .fn()
      .mockResolvedValueOnce({ ...full, cards: [last!], remaining: 1, waiting: 8, steps: 8 })
      .mockReturnValueOnce(refresh);
    const { user } = setup("/review", {
      reviewQueue,
      answerReview: async () => ({ reviewId: "review" }),
    });
    expect(await screen.findByText("8 to retry, 1 card to go")).toBeVisible();
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByText("Checking for more cards…")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Your review is done" })).toBeNull();
    finish({ ...full, cards: [retry!], remaining: 8, waiting: 0, steps: 8 });
    expect(await screen.findByText("1 answered, 8 to retry")).toBeVisible();
  });
  it("a new card answered Good leaves to go for to retry, and is not answered yet", async () => {
    const full = await createMockServices({
      latencyMs: 0,
      native: true,
      synced: true,
    }).reviewQueue();
    const [first, ...rest] = full.cards;
    const reviewQueue = vi
      .fn()
      .mockResolvedValueOnce({
        ...full,
        cards: [{ ...first!, ...NEW }, ...rest],
        remaining: 10,
        waiting: 0,
      })
      .mockResolvedValue({ ...full, cards: rest, remaining: 9, waiting: 1, steps: 1 });
    const { user } = setup("/review", {
      reviewQueue,
      answerReview: async () => ({ reviewId: "review" }),
    });
    expect(await screen.findByText("10 cards to go")).toBeVisible();
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByText("1 to retry, 9 cards to go")).toBeVisible();
  });
  it("says the word as the front shows, the sentence on request, and R replays", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    await base.saveSettings({ autoplaySentence: false });
    // Every clip exists, so the play buttons are live.
    const audioClip = async () => new Blob(["x"], { type: "audio/mpeg" });
    const history = createMemoryHistory({ initialEntries: ["/review"] });
    render(<App services={{ ...base, audioClip }} history={history} />);
    const user = userEvent.setup();
    await screen.findByText("de fiets");
    // The word plays as the front shows; with sentence autoplay off, the sentence waits for a click.
    await waitFor(() => expect(said).toContain("word-demo1"));
    await user.keyboard(" ");
    await screen.findByText("bicycle");
    expect(said).not.toContain("sentence-demo1");
    await user.click(screen.getByRole("button", { name: "Play the sentence" }));
    await waitFor(() => expect(said).toContain("sentence-demo1"));
    said.length = 0;
    await user.keyboard("r");
    await waitFor(() => expect(said).toContain("word-demo1"));
    expect(screen.getByRole("button", { name: "Play de fiets" })).toBeVisible();
  });

  it("comes again when a card becomes due while the screen is open, and on returning to the app", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const full = await base.reviewQueue();
    let calls = 0;
    const reviewQueue = vi.fn(async () => {
      calls++;
      // First nothing yet, with a learning step due in a moment; then the card is there.
      if (calls === 1) return { cards: [], due: 0, fresh: 0, nextDue: Date.now() + 100 };
      return full;
    });
    setup("/review", { reviewQueue });
    expect(await screen.findByText(/^No cards are due now\./)).toBeVisible();
    expect(await screen.findByText("de fiets", {}, { timeout: 4000 })).toBeVisible();
    // Back in the foreground: the queue is asked again, the card on screen stays.
    const before = reviewQueue.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(before));
    expect(screen.getByText("de fiets")).toBeVisible();
  });

  it("after the day's cards, goes on with new words or learning words on request", async () => {
    const reviewQueue = vi.fn(async () => ({ cards: [], due: 0, fresh: 0, nextDue: null }));
    const { user } = setup("/review", {
      reviewQueue,
      moreNewCards: async () => [7, 8, 9],
      today: cardsBehind,
    });
    expect(await screen.findByText(/^No cards are due now\./)).toBeVisible();
    await user.click(await screen.findByRole("link", { name: "Continue with new words" }));
    await waitFor(() =>
      expect(reviewQueue).toHaveBeenLastCalledWith({ kind: "new", count: 3, ids: [7, 8, 9] }),
    );
    // The words being learned stand only where no new words are offered.
    cleanup();
    const slips = async () => ({ met: null, mistakes: null, more: null, known: null, topics: [] });
    const again = setup("/review", { reviewQueue, slips, today: cardsBehind });
    await again.user.click(
      await screen.findByRole("link", { name: "Continue with words you are learning" }),
    );
    await waitFor(() =>
      expect(reviewQueue).toHaveBeenLastCalledWith({ kind: "learning", count: 20 }),
    );
  });

  it("an undo in a round of new words gives its place back, and the next answer takes it", async () => {
    const full = await createMockServices({
      latencyMs: 0,
      native: true,
      synced: true,
    }).reviewQueue();
    const fresh = full.cards.slice(0, 3).map((c) => ({ ...c, isNew: true }));
    const done: number[] = [];
    const reviewQueue = vi.fn(async (extra?: { count: number }) => {
      const cards = fresh.filter((c) => !done.includes(c.cardId));
      const remaining = (extra?.count ?? 0) - done.length;
      return { ...full, cards, remaining, waiting: 0, nextDue: null };
    });
    const { user } = setup("/review?more=new", {
      moreNewCards: async () => Array.from({ length: 10 }, (_, i) => i + 1),
      reviewQueue: reviewQueue as AppServices["reviewQueue"],
      answerReview: async (cardId) => {
        done.push(cardId);
        return { reviewId: `r${cardId}` };
      },
      undoReview: async () => {
        done.pop();
      },
    });
    const goodOn = async () => {
      await screen.findByRole("button", { name: /Show answer/ });
      await user.keyboard(" ");
      await user.keyboard("3");
    };
    expect(await screen.findByText("10 cards to go")).toBeVisible();
    await goodOn();
    expect(await screen.findByText("1 answered, 9 cards to go")).toBeVisible();
    await goodOn();
    expect(await screen.findByText("2 answered, 8 cards to go")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute("aria-disabled"),
    );
    await user.keyboard("z");
    expect(await screen.findByText("1 answered, 9 cards to go")).toBeVisible();
    await goodOn();
    expect(await screen.findByText("2 answered, 8 cards to go")).toBeVisible();
  });

  it("fast answers and undos in a round of new words each move its place", async () => {
    const full = await createMockServices({
      latencyMs: 0,
      native: true,
      synced: true,
    }).reviewQueue();
    const fresh = Array.from({ length: 12 }, (_, i) => ({
      ...full.cards[0]!,
      cardId: 500 + i,
      isNew: true,
    }));
    const done: number[] = [];
    const ids = fresh.slice(0, 10).map((c) => c.cardId);
    const reviewQueue = vi.fn(async (extra?: { ids?: number[] }) => {
      const cards = fresh.filter((c) => extra?.ids?.includes(c.cardId) && !done.includes(c.cardId));
      return { ...full, cards, remaining: cards.length, waiting: 0, nextDue: null };
    });
    const pause = () => new Promise((r) => setTimeout(r, 30));
    setup("/review?more=new", {
      moreNewCards: async () => ids,
      reviewQueue: reviewQueue as AppServices["reviewQueue"],
      answerReview: async (cardId) => {
        await pause();
        done.push(cardId);
        return { reviewId: `r${cardId}` };
      },
      undoReview: async (cardId) => {
        await pause();
        done.splice(done.indexOf(cardId), 1);
      },
    });
    const good = () => {
      fireEvent.keyDown(window, { key: " " });
      fireEvent.keyDown(window, { key: "3" });
    };
    expect(await screen.findByText("10 cards to go")).toBeVisible();
    for (let i = 0; i < 4; i++) good();
    fireEvent.keyDown(window, { key: "z" });
    fireEvent.keyDown(window, { key: "z" });
    expect(await screen.findByText("2 answered, 8 cards to go")).toBeVisible();
    expect(done).toEqual([500, 501]);
    // The words of the run stay the same ten; an answered one leaves by itself.
    expect(reviewQueue).toHaveBeenLastCalledWith(
      { kind: "new", count: 10, ids },
      expect.anything(),
    );
    for (let i = 0; i < 8; i++) good();
    expect(await screen.findByText(/^10 answers in this review\./)).toBeVisible();
    expect(done).toEqual([500, 501, 502, 503, 504, 505, 506, 507, 508, 509]);
  });

  it("the first card of Continue with new words is just there, as the first of a visit", async () => {
    const full = await createMockServices({
      latencyMs: 0,
      native: true,
      synced: true,
    }).reviewQueue();
    let calls = 0;
    const reviewQueue = vi.fn(async (extra?: unknown) => {
      calls++;
      if (extra) return full;
      if (calls === 1) return { ...full, cards: [full.cards[0]!], remaining: 1, waiting: 0 };
      return { cards: [], due: 0, fresh: 0, nextDue: null };
    });
    // Today still offers new words.
    const slips = async (...args: Parameters<AppServices["slips"]>) => ({
      ...(await createMockServices({ latencyMs: 0 }).slips(...args)),
      more: { keys: ["fiets"], words: ["de fiets"], usedToday: false },
    });
    const { user } = setup("/review", { reviewQueue, slips, today: cardsBehind });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByRole("heading", { name: "Your review is done" })).toBeVisible();
    await user.click(await screen.findByRole("link", { name: "Continue with new words" }));
    await waitFor(() => expect(document.querySelector(".review-card")).not.toBeNull());
    expect(document.querySelector(".review-card")).not.toHaveAttribute("data-enter");
  });

  it("says the word as a card shows, then its sentence after a short pause", async () => {
    setup("/review");
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toEqual(["word-demo1", "sentence-demo1"]), { timeout: 3000 });
  });

  it("says a card's word once when the queue comes again with a new count", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    await base.saveSettings({ autoplaySentence: false });
    const full = await base.reviewQueue();
    let calls = 0;
    // Each fetch builds the cards again: the same card, its intervals counted from a later now,
    // and a new count. Once answered, the first card leaves the queue.
    let answered = false;
    const reviewQueue = vi.fn(async () => {
      calls++;
      const cards = full.cards
        .filter((c) => !answered || c.cardId !== full.cards[0]!.cardId)
        .map((c) => ({ ...c, intervals: { ...c.intervals, 4: `${calls}d` } }));
      return { ...full, cards, remaining: cards.length + calls };
    });
    const answerReview = async (...args: Parameters<AppServices["answerReview"]>) => {
      answered = true;
      return base.answerReview(...args);
    };
    const { user } = setup("/review", { ...base, reviewQueue, answerReview });
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toEqual(["word-demo1"]));
    let before = reviewQueue.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(before));
    await fetchedShown(reviewQueue);
    expect(said).toEqual(["word-demo1"]);
    // The learner's own replay still plays it.
    await user.keyboard("r");
    await waitFor(() => expect(said).toEqual(["word-demo1", "word-demo1"]));
    // The next card says its own word, once.
    said.length = 0;
    before = reviewQueue.mock.calls.length;
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByText("gezellig")).toBeVisible();
    await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(before));
    await fetchedShown(reviewQueue);
    expect(said.filter((s) => s.startsWith("word-"))).toHaveLength(1);
  });

  it("says the word, then the sentence, once across a fetch of the queue", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const full = await base.reviewQueue();
    let calls = 0;
    const reviewQueue = vi.fn(async () => {
      calls++;
      const cards = full.cards.map((c) => ({ ...c }));
      return { ...full, cards, remaining: cards.length + calls };
    });
    setup("/review", { ...base, reviewQueue });
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toEqual(["word-demo1"]));
    // Fetched again between the word and the sentence, and once more after both.
    for (const after of [["word-demo1"], ["word-demo1", "sentence-demo1"]]) {
      await waitFor(() => expect(said).toEqual(after), { timeout: 3000 });
      const before = reviewQueue.mock.calls.length;
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(before));
      await fetchedShown(reviewQueue);
    }
    await new Promise((r) => setTimeout(r, 800));
    expect(said).toEqual(["word-demo1", "sentence-demo1"]);
  });

  it("says a card's word once when the queue comes again with its sentence changed", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const full = await base.reviewQueue();
    let calls = 0;
    const reviewQueue = vi.fn(async () => {
      calls++;
      const cards = full.cards.map((c, i) =>
        i === 0 && calls > 1 ? { ...c, sentence: "Mijn fiets is nieuw." } : { ...c },
      );
      return { ...full, cards, remaining: cards.length + calls };
    });
    setup("/review", { ...base, reviewQueue });
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toEqual(["word-demo1", "sentence-demo1"]), { timeout: 3000 });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByText("Mijn fiets is nieuw.")).toBeVisible();
    await new Promise((r) => setTimeout(r, 800));
    expect(said).toEqual(["word-demo1", "sentence-demo1"]);
  });

  it("lets a long word end before its sentence when the queue comes again during the word", async () => {
    wordMs.value = 1500;
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const full = await base.reviewQueue();
    let calls = 0;
    const reviewQueue = vi.fn(async () => {
      calls++;
      const cards = full.cards.map((c, i) =>
        i === 0 && calls > 1 ? { ...c, sentence: "Mijn fiets is nieuw." } : { ...c },
      );
      return { ...full, cards, remaining: cards.length + calls };
    });
    setup("/review", { ...base, reviewQueue });
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toEqual(["word-demo1"]));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByText("Mijn fiets is nieuw.")).toBeVisible();
    await waitFor(() => expect(said).toHaveLength(3), { timeout: 4000 });
    expect(said).toEqual(["word-demo1", "end word-demo1", "sentence-demo1"]);
  });

  it("does not hold the next card's sentence for the last card's word", async () => {
    wordMs.value = 1500;
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const full = await base.reviewQueue();
    const [a, b] = full.cards;
    let answered = false;
    // The next card has no word to say, only its sentence.
    const next: ReviewCard = { ...b! };
    delete next.spoken;
    delete next.wordAudio;
    const reviewQueue = vi.fn(async () => {
      const cards = answered ? [next] : [a!, next];
      return { ...full, cards, remaining: cards.length };
    });
    const answerReview = async (...args: Parameters<AppServices["answerReview"]>) => {
      answered = true;
      return base.answerReview(...args);
    };
    const { user } = setup("/review", { ...base, reviewQueue, answerReview });
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toEqual(["word-demo1"]));
    await user.keyboard(" ");
    await user.keyboard("3");
    await waitFor(() => expect(said.some((x) => x.startsWith("sentence-"))).toBe(true), {
      timeout: 4000,
    });
    expect(said).not.toContain("end word-demo1");
    // The mock's clip ends on its own; let it, so it is not heard in the next test.
    await waitFor(() => expect(said).toContain("end word-demo1"), { timeout: 3000 });
  });

  it("stops the last card's word when the next card shows", async () => {
    wordMs.value = 1500;
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    await base.saveSettings({ autoplaySentence: false });
    const full = await base.reviewQueue();
    const [a, b] = full.cards;
    let answered = false;
    const next: ReviewCard = { ...b! };
    delete next.spoken;
    delete next.wordAudio;
    const reviewQueue = vi.fn(async () => {
      const cards = answered ? [next] : [a!, next];
      return { ...full, cards, remaining: cards.length };
    });
    const answerReview = async (...args: Parameters<AppServices["answerReview"]>) => {
      answered = true;
      return base.answerReview(...args);
    };
    const { user } = setup("/review", { ...base, reviewQueue, answerReview });
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toEqual(["word-demo1"]));
    stops.value = 0;
    await user.keyboard(" ");
    await user.keyboard("3");
    await waitFor(() => expect(stops.value).toBeGreaterThan(0));
    expect(said).toEqual(["word-demo1"]);
    await waitFor(() => expect(said).toContain("end word-demo1"), { timeout: 3000 });
  });

  it("says a template card's word once with the answer, across a fetch of the queue", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const full = await base.reviewQueue();
    const template = full.cards.find((c) => c.layout === "template")!;
    let calls = 0;
    const reviewQueue = vi.fn(async () => {
      calls++;
      const cards = [{ ...template, spoken: "de afspraak", wordAudio: "word-demo4" }];
      return { ...full, cards, remaining: 10 + calls };
    });
    const { user } = setup("/review", { ...base, reviewQueue });
    await screen.findByText("de afspraak");
    expect(said).toEqual([]);
    await user.keyboard(" ");
    await screen.findByText("the appointment");
    await waitFor(() => expect(said).toEqual(["word-demo4"]));
    const before = reviewQueue.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(before));
    await fetchedShown(reviewQueue);
    expect(screen.getByText("the appointment")).toBeVisible();
    expect(said).toEqual(["word-demo4"]);
  });

  it("says a template card's word once with the answer when a fetch changes its clip", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const full = await base.reviewQueue();
    const template = full.cards.find((c) => c.layout === "template")!;
    let calls = 0;
    const reviewQueue = vi.fn(async () => {
      calls++;
      const clip = calls > 1 ? "word-demo5" : "word-demo4";
      const cards = [{ ...template, spoken: "de afspraak", wordAudio: clip }];
      return { ...full, cards, remaining: 10 + calls };
    });
    const { user } = setup("/review", { ...base, reviewQueue });
    await screen.findByText("de afspraak");
    await user.keyboard(" ");
    await screen.findByText("the appointment");
    await waitFor(() => expect(said).toEqual(["word-demo4"]));
    const before = reviewQueue.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(before));
    await fetchedShown(reviewQueue);
    await new Promise((r) => setTimeout(r, 100));
    expect(said).toEqual(["word-demo4"]);
  });

  it("the answer is saved at the throw, so closing during the flight saves it once", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const answerReview = vi.fn(base.answerReview);
    const { user } = setup("/review", { ...base, answerReview });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    // The button throws a copy of the card (200 ms); the review closes before it is gone.
    const good = screen.getByRole("button", { name: /Good/ });
    const close = screen.getByRole("button", { name: "Close Review" });
    fireEvent.click(good);
    expect(answerReview).toHaveBeenCalledOnce();
    expect(copies()).toHaveLength(1);
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByText("de fiets")).toBeNull());
    // Leaving takes the copy away with the screen.
    expect(copies()).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 400));
    expect(answerReview).toHaveBeenCalledOnce();
    expect(answerReview.mock.calls[0]![1]).toBe(3);
  });

  it("does not say the sentence by itself when the word is not said", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    await base.saveSettings({ autoplayWord: false, autoplaySentence: true });
    const audioClip = async () => new Blob(["x"], { type: "audio/mpeg" });
    const history = createMemoryHistory({ initialEntries: ["/review"] });
    render(<App services={{ ...base, audioClip }} history={history} />);
    await screen.findByText("de fiets");
    await new Promise((r) => setTimeout(r, 1200));
    expect(said).toEqual([]);
  });

  it("plays nothing by itself with autoplay off", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    await base.saveSettings({ autoplayWord: false });
    const history = createMemoryHistory({ initialEntries: ["/review"] });
    render(<App services={base} history={history} />);
    await screen.findByText("de fiets");
    await new Promise((r) => setTimeout(r, 50));
    expect(said).toEqual([]);
  });

  it("shows the front, then the answer and four buttons with intervals; keys answer", async () => {
    const { user } = setup("/review");
    expect(await screen.findByText("de fiets")).toBeVisible();
    expect(screen.getByText("Ik ga met de fiets naar mijn werk.")).toBeVisible();
    expect(screen.queryByText("bicycle")).toBeNull();
    await user.keyboard(" ");
    expect(await screen.findByText("bicycle")).toBeVisible();
    expect(screen.getByText(/From your texts/)).toBeVisible();
    expect(document.querySelector(".review-own mark")?.textContent).toBe("fiets");
    const group = screen.getByRole("group", { name: "How well did you know it?" });
    for (const label of ["Again", "Hard", "Good", "Easy"]) {
      expect(within(group).getByRole("button", { name: new RegExp(label) })).toBeVisible();
    }
    expect(within(group).getByRole("button", { name: /Again/ })).toHaveAccessibleName(
      "Again 10 minutes",
    );
    // The button is short, and a screen reader hears the whole word.
    expect(
      group.querySelector('[data-rate="again"] [aria-hidden].k-rate-interval'),
    ).toHaveTextContent(/^10 min$/);
    await user.keyboard("3");
    expect(await screen.findByText("gezellig")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("1 answered");
  });

  it("keys answer without a flight or a rise; after a swipe the next card rises", async () => {
    const { user } = setup("/review");
    expect(await screen.findByText("de fiets")).toBeVisible();
    // The first card of a visit is just there.
    expect(document.querySelector(".review-card")).not.toHaveAttribute("data-enter");
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByText("gezellig")).toBeVisible();
    // A key: nothing flies and the next card is simply there.
    let card = document.querySelector<HTMLElement>(".review-card")!;
    expect(card).not.toHaveAttribute("data-enter");
    expect(card.style.transform).toBe("");
    expect(card.style.opacity).toBe("");
    expect(copies()).toHaveLength(0);
    expect(played).toHaveLength(0);
    // A swipe right: a copy flies, without the colored edge, and the next card rises from 8 px
    // lower, scale 0.96 and opacity 0.6, in the transform the drag writes.
    const at = { pointerId: 3, clientY: 300 };
    fireEvent.pointerDown(card, { ...at, clientX: 100 });
    fireEvent.pointerMove(card, { ...at, clientX: 220, timeStamp: 1000 });
    expect(card).toHaveAttribute("data-swipe", "right");
    fireEvent.pointerUp(card, { ...at, clientX: 220, timeStamp: 1000 });
    expect(copies()).toHaveLength(1);
    expect(copies()[0]).not.toHaveAttribute("data-swipe");
    card = document.querySelector<HTMLElement>(".review-card")!;
    expect(card).toHaveAttribute("data-enter");
    expect(parts(card.style.transform)).toEqual({ x: 0, y: 8, rotate: 0, scale: 0.96 });
    expect(card.style.opacity).toBe("0.6");
    // At rest after its 200 ms.
    await waitFor(() => expect(card).not.toHaveAttribute("data-enter"));
    expect(card.style.transform).toBe("");
    expect(card.style.opacity).toBe("");
  });

  it("each answer carries the arrow of its swipe, hidden from screen readers; no help line", async () => {
    const { user } = setup("/review");
    expect(await screen.findByText("de fiets")).toBeVisible();
    expect(screen.queryByText(/Swipe:/)).toBeNull();
    await user.keyboard(" ");
    const group = await screen.findByRole("group", { name: "How well did you know it?" });
    expect(screen.queryByText(/Swipe:/)).toBeNull();
    const arrows = { Again: "left", Hard: "down", Good: "right", Easy: "up" };
    for (const [label, way] of Object.entries(arrows)) {
      const button = within(group).getByRole("button", {
        name: new RegExp(`^${label} [\\d.]+ (minutes?|days?|months?|years?)$`),
      });
      const arrow = button.querySelector(`svg.lucide-arrow-${way}`);
      expect(arrow, label).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("answers Hard by a swipe down, by its button and by the key 2", async () => {
    const { user, services } = setup("/review");
    const answerReview = vi.spyOn(services, "answerReview");
    expect(await screen.findByText("de fiets")).toBeVisible();
    const card = document.querySelector<HTMLElement>(".review-card")!;
    const at = { pointerId: 3, clientX: 200 };
    fireEvent.pointerDown(card, { ...at, clientY: 300 });
    fireEvent.pointerMove(card, { ...at, clientY: 450, timeStamp: 1000 });
    // The card shows Hard before it is let go.
    expect(card).toHaveAttribute("data-swipe", "down");
    fireEvent.pointerUp(card, { ...at, clientY: 450, timeStamp: 1000 });
    await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(1));
    expect(answerReview.mock.calls[0]).toContain(2);

    expect(await screen.findByText("gezellig")).toBeVisible();
    await user.keyboard(" ");
    const hard = await screen.findByRole("button", { name: /Hard/ });
    await pastArming();
    await user.click(hard);
    await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(2));
    expect(answerReview.mock.calls[1]).toContain(2);

    await waitFor(() => expect(screen.queryByText("gezellig")).toBeNull());
    await user.keyboard(" ");
    await user.keyboard("2");
    await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(3));
    expect(answerReview.mock.calls[2]).toContain(2);
  });

  it("undoes the last answer", async () => {
    const { user } = setup();
    await screen.findByText("de fiets");
    await user.click(screen.getByRole("button", { name: /Show answer/ }));
    await pastArming();
    await user.click(screen.getByRole("button", { name: /Easy/ }));
    expect(await screen.findByText("gezellig")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Undo/ }));
    expect(await screen.findByText("de fiets")).toBeVisible();
    const undo = screen.getByRole("button", { name: /Undo/ });
    await waitFor(() => expect(undo).toHaveAttribute("aria-disabled", "true"));
    // The card comes back with its answer hidden, as the first time.
    expect(screen.queryByText("bicycle")).toBeNull();
    expect(screen.getByRole("button", { name: /Show answer/ })).toBeVisible();
  });

  it("Z during a flight undoes the answer just given", async () => {
    const { user, services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    const undoReview = vi.spyOn(services, "undoReview");
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("1");
    expect(await screen.findByText("gezellig")).toBeVisible();
    await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(1));
    await user.keyboard(" ");
    // Easy answers at once and throws a copy of the card; Z comes once the answer is saved.
    fireEvent.click(await screen.findByRole("button", { name: /Easy/ }));
    expect(answerReview).toHaveBeenCalledTimes(2);
    const second = answerReview.mock.calls[1]![0];
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute("aria-disabled"),
    );
    // The copy is still in the air: it flies for 200 ms, and the save takes far less.
    expect(copies()).toHaveLength(1);
    fireEvent.keyDown(window, { key: "z" });
    await waitFor(() => expect(undoReview).toHaveBeenCalledOnce());
    expect(undoReview.mock.calls[0]![0]).toBe(second);
    // The card is back, its answer hidden, and nothing more was answered.
    expect(await screen.findByText("gezellig")).toBeVisible();
    expect(screen.getByRole("button", { name: /Show answer/ })).toBeVisible();
    await new Promise((r) => setTimeout(r, 400));
    expect(undoReview).toHaveBeenCalledOnce();
    expect(answerReview).toHaveBeenCalledTimes(2);
  });

  it("Undo of an answer that is still being saved is kept from the press", async () => {
    let save!: () => void;
    const saving = new Promise<void>((done) => (save = done));
    const { user, services } = setup();
    const answerReview = services.answerReview.bind(services);
    const at = vi.fn();
    services.keepReview = (...answer) => {
      at(answer[3]);
      return async () => {
        await saving;
        return answerReview(...answer);
      };
    };
    const undone = vi.fn(async () => undefined);
    const keepUndo = (services.keepUndo = vi.fn(() => undone));
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("1");
    expect(await screen.findByText("gezellig")).toBeVisible();
    fireEvent.keyDown(window, { key: "z" });
    expect(keepUndo).toHaveBeenCalledExactlyOnceWith(expect.any(Number), at.mock.calls[0]![0]);
    expect(undone).not.toHaveBeenCalled();
    save();
    expect(await screen.findByText("de fiets")).toBeVisible();
    expect(undone).toHaveBeenCalledOnce();
  });

  describe("a press the card loses answers nothing later", () => {
    const card = () => document.querySelector<HTMLElement>(".review-card:not(.k-swipe-copy)")!;
    const send = (
      kind: "pointerDown" | "pointerMove" | "pointerUp",
      clientX: number,
      init: PointerEventInit = {},
      el: Element = card(),
    ) =>
      fireEvent[kind](el, {
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        clientX,
        clientY: 300,
        button: 0,
        buttons: kind === "pointerUp" ? 0 : 1,
        ...init,
      });
    async function shown() {
      const { services, user } = setup();
      const answerReview = vi.spyOn(services, "answerReview");
      const undoReview = vi.spyOn(services, "undoReview");
      await screen.findByText("de fiets");
      return { answerReview, undoReview, user };
    }

    it("a mouse let go outside the review", async () => {
      const { answerReview } = await shown();
      send("pointerDown", 100);
      send("pointerUp", 95, {}, document.body);
      send("pointerMove", 230, { buttons: 0 });
      expect(card().style.transform).toBe("");
      send("pointerDown", 230);
      send("pointerUp", 230);
      expect(answerReview).not.toHaveBeenCalled();
    });

    it.each([
      ["the right button", "mouse", 2, 2],
      ["the middle button", "mouse", 1, 4],
      ["a pen's side button", "pen", 2, 2],
    ])("a drag with %s", async (_, pointerType, button, buttons) => {
      const { answerReview } = await shown();
      send("pointerDown", 100, { pointerType, button, buttons });
      send("pointerMove", 230, { pointerType, button: -1, buttons });
      expect(card().style.transform).toBe("");
      send("pointerUp", 230, { pointerType, button });
      expect(answerReview).not.toHaveBeenCalled();
    });

    it("a pen that hovers after a lost release; its next drag answers", async () => {
      const { answerReview } = await shown();
      const pen = { pointerType: "pen" };
      send("pointerDown", 100, pen);
      send("pointerMove", 230, { ...pen, buttons: 0 });
      expect(card().style.transform).toBe("");
      send("pointerDown", 100, pen);
      send("pointerMove", 230, pen);
      send("pointerUp", 230, pen);
      expect(answerReview).toHaveBeenCalledOnce();
    });

    it("a second finger, while the first one still answers", async () => {
      const { answerReview } = await shown();
      const one = { pointerType: "touch" };
      const two = { pointerType: "touch", pointerId: 2, isPrimary: false };
      send("pointerDown", 100, one);
      send("pointerMove", 160, one);
      send("pointerDown", 300, two);
      send("pointerMove", 100, two);
      send("pointerUp", 100, two);
      expect(parts(card().style.transform).x).toBe(60);
      expect(answerReview).not.toHaveBeenCalled();
      send("pointerMove", 220, one);
      send("pointerUp", 220, one);
      expect(answerReview).toHaveBeenCalledOnce();
    });

    it.each(["contextmenu", "blur"])("a mouse drag cut short by %s", async (kind) => {
      const { answerReview } = await shown();
      send("pointerDown", 100);
      send("pointerMove", 230);
      act(() => void window.dispatchEvent(new Event(kind)));
      send("pointerDown", 230);
      send("pointerUp", 230);
      expect(answerReview).not.toHaveBeenCalled();
      await waitFor(() => expect(card().style.transform).toBe(""));
    });

    it("Z in the middle of a drag: the card that comes back is not graded", async () => {
      const { answerReview, undoReview, user } = await shown();
      await user.keyboard(" ");
      await user.keyboard("3");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute("aria-disabled"),
      );
      expect(answerReview).toHaveBeenCalledOnce();
      send("pointerDown", 100);
      send("pointerMove", 230);
      fireEvent.keyDown(window, { key: "z" });
      await waitFor(() => expect(undoReview).toHaveBeenCalledOnce());
      expect(await screen.findByText("de fiets")).toBeVisible();
      await waitFor(() => expect(card().style.transform).toBe(""));
      send("pointerUp", 230);
      // A short drag right after starts from rest.
      send("pointerDown", 100);
      send("pointerMove", 112);
      expect(parts(card().style.transform).x).toBe(12);
      await new Promise((r) => setTimeout(r, 150));
      send("pointerUp", 112);
      expect(answerReview).toHaveBeenCalledOnce();
    });
  });

  describe("a swipe that starts while the last answer is being saved", () => {
    const card = () => document.querySelector<HTMLElement>(".review-card:not(.k-swipe-copy)")!;
    const send = (kind: "pointerDown" | "pointerMove" | "pointerUp", clientX: number, id: number) =>
      fireEvent[kind](card(), {
        pointerId: id,
        pointerType: "touch",
        isPrimary: true,
        clientX,
        clientY: 300,
        buttons: kind === "pointerUp" ? 0 : 1,
      });
    /** The first card is swiped away and its answer waits to be saved. */
    async function saving(patch: (base: AppServices) => Partial<AppServices> = () => ({})) {
      const base = createMockServices({ latencyMs: 0, synced: true, native: true });
      let save = () => {};
      const answerReview = vi.fn(async (...args: Parameters<typeof base.answerReview>) => {
        if (answerReview.mock.calls.length === 1) await new Promise<void>((r) => (save = r));
        return base.answerReview(...args);
      });
      setup("/review", { ...base, answerReview, ...patch(base) });
      await screen.findByText("de fiets");
      send("pointerDown", 100, 1);
      send("pointerMove", 230, 1);
      send("pointerUp", 230, 1);
      expect(answerReview).toHaveBeenCalledOnce();
      const saved = async () => {
        save();
        await waitFor(() =>
          expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute("aria-disabled"),
        );
      };
      return { answerReview, saved };
    }

    it("answers the next card, once, and the save leaves the drag alone", async () => {
      const { answerReview, saved } = await saving();
      send("pointerDown", 100, 2);
      send("pointerMove", 130, 2);
      expect(parts(card().style.transform).x).toBe(30);
      await saved();
      expect(card()).toHaveTextContent("gezellig");
      send("pointerMove", 230, 2);
      expect(parts(card().style.transform).x).toBe(130);
      send("pointerUp", 230, 2);
      expect(answerReview).toHaveBeenCalledTimes(2);
      expect(answerReview.mock.calls[1]![0]).not.toBe(answerReview.mock.calls[0]![0]);
      await new Promise((r) => setTimeout(r, 300));
      expect(answerReview).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["starts with another card", (rest: ReviewCard[]) => [...rest].reverse()],
      ["is without it", (rest: ReviewCard[]) => rest.slice(1)],
    ])("answers the card on screen when the fetched queue %s", async (_, change) => {
      let next = 0;
      const { answerReview, saved } = await saving((base) => {
        let fetched = 0;
        return {
          reviewQueue: async (...args) => {
            const queue = await base.reviewQueue(...args);
            if (!fetched++) {
              next = queue.cards[1]!.cardId;
              return queue;
            }
            return { ...queue, cards: change(queue.cards) };
          },
        };
      });
      expect(card()).toHaveTextContent("gezellig");
      send("pointerDown", 100, 2);
      await saved();
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 answered"));
      expect(card()).toHaveTextContent("gezellig");
      send("pointerMove", 230, 2);
      send("pointerUp", 230, 2);
      expect(answerReview).toHaveBeenCalledTimes(2);
      expect(answerReview.mock.calls[1]![0]).toBe(next);
    });

    it("three swipes answer three cards, saved one after another", async () => {
      const { answerReview, saved } = await saving();
      for (const id of [2, 3]) {
        send("pointerDown", 100, id);
        send("pointerMove", id === 2 ? -30 : 230, id);
        send("pointerUp", id === 2 ? -30 : 230, id);
      }
      expect(answerReview).toHaveBeenCalledOnce();
      await saved();
      await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(3));
      expect(new Set(answerReview.mock.calls.map(([id]) => id)).size).toBe(3);
      expect(answerReview.mock.calls.map(([, rating]) => rating)).toEqual([3, 1, 3]);
    });

    it("a swipe, a key and a button mix", async () => {
      const { answerReview, saved } = await saving();
      fireEvent.keyDown(window, { key: " " });
      fireEvent.keyDown(window, { key: "2" });
      fireEvent.keyDown(window, { key: " " });
      await pastArming();
      fireEvent.click(screen.getByRole("button", { name: /Easy/ }));
      await saved();
      await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(3));
      expect(new Set(answerReview.mock.calls.map(([id]) => id)).size).toBe(3);
      expect(answerReview.mock.calls.map(([, rating]) => rating)).toEqual([3, 2, 4]);
    });
  });

  it("Undo during a rise: the card that comes back does not finish it", async () => {
    setup();
    await screen.findByText("de fiets");
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
    const card = () => document.querySelector<HTMLElement>(".review-card:not(.k-swipe-copy)")!;
    const at = { pointerId: 3, clientY: 300 };
    fireEvent.pointerDown(card(), { ...at, clientX: 100 });
    fireEvent.pointerMove(card(), { ...at, clientX: 220, timeStamp: 1000 });
    fireEvent.pointerUp(card(), { ...at, clientX: 220, timeStamp: 1000 });
    const until = async (there: () => boolean) => {
      for (let ms = 0; ms < 180 && !there(); ms += 4)
        await act(() => vi.advanceTimersByTimeAsync(4));
      expect(there()).toBe(true);
    };
    await until(
      () => screen.queryByRole("button", { name: /Undo/ })?.getAttribute("aria-disabled") === null,
    );
    expect(card().style.transform).toMatch(/scale\(0\.9\d*\)/);
    fireEvent.keyDown(window, { key: "z" });
    await until(() => !!card().textContent?.includes("de fiets"));
    // Nor does a frame of it come later.
    for (const wait of [0, 40, 40]) {
      if (wait) await act(() => vi.advanceTimersByTimeAsync(wait));
      expect(card().style.transform).toBe("");
      expect(card().style.opacity).toBe("");
    }
  });

  it("a key answer during a rise ends it: the card after the key is simply there", async () => {
    setup();
    await screen.findByText("de fiets");
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
    const card = () => document.querySelector<HTMLElement>(".review-card:not(.k-swipe-copy)")!;
    const at = { pointerId: 3, clientY: 300 };
    fireEvent.pointerDown(card(), { ...at, clientX: 100 });
    fireEvent.pointerMove(card(), { ...at, clientX: 220, timeStamp: 1000 });
    fireEvent.pointerUp(card(), { ...at, clientX: 220, timeStamp: 1000 });
    // The answer is saved in a few ms of the 200 ms rise.
    const undo = () => screen.queryByRole("button", { name: /Undo/ });
    for (let ms = 0; ms < 100 && undo()?.getAttribute("aria-disabled") !== null; ms += 4)
      await act(() => vi.advanceTimersByTimeAsync(4));
    expect(undo()).not.toHaveAttribute("aria-disabled");
    expect(screen.getByText("gezellig")).toBeVisible();
    expect(card()).toHaveAttribute("data-enter");
    expect(card().style.transform).toMatch(/scale\(0\.9\d*\)/);
    // A key answers while it still rises.
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "1" });
    await act(() => vi.advanceTimersByTimeAsync(4));
    expect(screen.queryByText("gezellig")).toBeNull();
    for (const wait of [0, 50, 250]) {
      if (wait) await act(() => vi.advanceTimersByTimeAsync(wait));
      expect(card()).not.toHaveAttribute("data-enter");
      expect(card().style.transform).toBe("");
      expect(card().style.opacity).toBe("");
    }
  });

  it("a grade button press that starts in the first 300 ms after Show answer is not taken", async () => {
    const { services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    await screen.findByText("de fiets");
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: /Show answer/ }));
    const good = screen.getByRole("button", { name: /Good/ });
    act(() => void vi.advanceTimersByTime(250));
    fireEvent.pointerDown(good);
    fireEvent.click(good);
    expect(answerReview).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(70));
    fireEvent.pointerDown(good);
    fireEvent.click(good);
    expect(answerReview).toHaveBeenCalledOnce();
    expect(answerReview.mock.calls[0]![1]).toBe(3);
    vi.useRealTimers();
    expect(await screen.findByText("gezellig")).toBeVisible();
    expect(answerReview).toHaveBeenCalledOnce();
  });

  it("leaving during a card's flight saves its answer and fetches nothing more", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const answerReview = vi.fn(base.answerReview);
    const reviewQueue = vi.fn(base.reviewQueue);
    const services: AppServices = { ...base, answerReview, reviewQueue };
    const view = render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/review"] })} />,
    );
    const user = userEvent.setup();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    const good = await screen.findByRole("button", { name: /Good/ });
    await pastArming();
    await user.click(good);
    const fetched = reviewQueue.mock.calls.length;
    view.unmount();
    await waitFor(() => expect(answerReview).toHaveBeenCalledOnce());
    expect(answerReview.mock.calls[0]![1]).toBe(3);
    await new Promise((r) => setTimeout(r, 100));
    expect(reviewQueue).toHaveBeenCalledTimes(fetched);
  });

  it("undoes an answer from an earlier session, one after another", async () => {
    const services = createMockServices({ latencyMs: 0, synced: true, native: true });
    const first = render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/review"] })} />,
    );
    const user = userEvent.setup();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("4");
    expect(await screen.findByText("gezellig")).toBeVisible();
    await user.keyboard(" ");
    await user.keyboard("4");
    first.unmount();

    // A new session (a reload, another day): Undo takes back the stored answers.
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/review"] })} />,
    );
    const undo = await screen.findByRole("button", { name: /Undo/ });
    await user.click(undo);
    expect(await screen.findByText("gezellig")).toBeVisible();
    await user.keyboard("z");
    expect(await screen.findByText("de fiets")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Undo/ })).toHaveAttribute("aria-disabled", "true"),
    );
    expect(await services.lastReview()).toBeNull();
  });

  it("Z held down takes back one answer", async () => {
    const { user, services } = setup();
    const undone = vi.spyOn(services, "undoReview");
    for (let i = 0; i < 2; i++) {
      await screen.findByRole("button", { name: /Show answer/ });
      await user.keyboard(" ");
      await user.keyboard("3");
    }
    fireEvent.keyDown(window, { key: "z" });
    // The browser does nothing with the held key either.
    for (let i = 0; i < 5; i++)
      expect(fireEvent.keyDown(window, { key: "z", repeat: true })).toBe(false);
    await waitFor(() => expect(undone).toHaveBeenCalled());
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(undone).toHaveBeenCalledTimes(1);
  });

  it("renders clozes and other templates sanitised", async () => {
    const { user } = setup();
    for (let i = 0; i < 2; i++) {
      await screen.findByRole("button", { name: /Show answer/ });
      await user.keyboard(" ");
      await user.keyboard("4");
    }
    expect(await screen.findByText(/elke dag naar school/)).toBeVisible();
    expect(document.querySelector(".review-html .cloze")?.textContent).toBe("[…]");
    await user.keyboard(" ");
    expect(await screen.findByText(/We walk to school/)).toBeVisible();
  });

  it("counts its cards in the tile Review on Words, with no badge on Words", async () => {
    setup("/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const words = await within(nav).findByRole("link", { name: "Words" });
    await userEvent.click(words);
    expect(await screen.findByRole("link", { name: /^Review\s*4\b/ })).toBeVisible();
    expect(words.querySelector(".nav-badge")).toBeNull();
  });

  it("strips scripts, handlers and foreign images from card HTML", () => {
    const html =
      '<div onclick="x()">a<script>alert(1)</script><img src="a.png"><img src="http://x/y.png"><iframe></iframe><b style="c">b</b></div>';
    expect(sanitizeCardHtml(html, { "a.png": "blob:1" })).toBe(
      '<div>a<img src="blob:1"><b>b</b></div>',
    );
  });

  it("keeps no name of the deck's own but the cloze's and the answer's", () => {
    const names =
      '<div class="k-lesson k-overlay" id="root">a<span class="k-sr cloze big">b</span></div>';
    expect(sanitizeCardHtml(names)).toBe('<div>a<span class="cloze">b</span></div>');
    expect(sanitizeCardHtml('<p class="k-sr" title="t">a</p><hr id="answer" class="x">b')).toBe(
      '<p title="t">a</p><hr id="answer">b',
    );
  });

  describe("the meaning after the turn", () => {
    /** A room of 300 px. Each thing on the card stands where `at` says, less what is scrolled. */
    const room = (at: (el: Element | string) => [top: number, height: number] | undefined) => {
      const scrolled = () => document.querySelector(".k-lesson-scroll")?.scrollTop ?? 0;
      const rect = ([top, height]: [number, number], by = 0) =>
        ({
          top: top - by,
          bottom: top - by + height,
          height,
          left: 0,
          right: 0,
          width: 9,
        }) as DOMRect;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element,
      ) {
        if (this.matches(".k-lesson-scroll")) return rect([0, 300]);
        return rect(at(this) ?? [0, 0], scrolled());
      });
      Range.prototype.getBoundingClientRect = function () {
        return rect(at(this.toString().trim()) ?? [0, 0], scrolled());
      };
      return scrolled;
    };
    afterEach(() => void vi.restoreAllMocks());
    const template = async (back: string) => {
      const base = createMockServices({ latencyMs: 0, synced: true, native: true });
      const queue = await base.reviewQueue();
      const card = { ...queue.cards[0]!, layout: "template" as const, front: "vraag", back };
      return setup("/review", { reviewQueue: async () => ({ ...queue, cards: [card] }) });
    };

    it.each([
      ["in sight stays where it is", [200, 40], 0],
      ["under the answers comes into sight, no further", [320, 40], 72],
      ["higher than the room starts at its top", [320, 400], 308],
    ] as const)("%s", async (_, where, wanted) => {
      const scrolled = room((el) =>
        el instanceof Element && el.matches(".review-gloss") ? [...where] : undefined,
      );
      const { user } = setup();
      await screen.findByRole("button", { name: /Show answer/ });
      expect(scrolled()).toBe(0);
      await user.keyboard(" ");
      expect(scrolled()).toBe(wanted);
    });

    it.each([
      ["after the line", 'vraag<hr id="answer"> <div>het antwoord</div>en meer'],
      ["in the element", 'vraag<div id="answer"><b>het antwoord</b></div>'],
    ])("on a card with its own template is what stands %s", async (_, back) => {
      const scrolled = room((el) => (el === "het antwoord" ? [400, 30] : undefined));
      const { user } = await template(back);
      await screen.findByRole("button", { name: /Show answer/ });
      await user.keyboard(" ");
      expect(scrolled()).toBe(142);
    });

    it("comes into sight again when a picture over it has loaded, unless the learner scrolled", async () => {
      let top = 200;
      const scrolled = room((el) => (el === "het antwoord" ? [top, 30] : undefined));
      const { user } = await template('<b>vraag</b><hr id="answer">het antwoord');
      await screen.findByRole("button", { name: /Show answer/ });
      await user.keyboard(" ");
      expect(scrolled()).toBe(0);
      top = 400;
      fireEvent.load(document.querySelector(".review-html b")!);
      expect(scrolled()).toBe(142);
      document.querySelector(".k-lesson-scroll")!.scrollTop = 20;
      fireEvent.load(document.querySelector(".review-html b")!);
      expect(scrolled()).toBe(20);
    });
  });

  it("shows a picture whose name has a % in it, as it is or encoded", () => {
    const urls = { "korting 50%.jpg": "blob:1", "50%25.jpg": "blob:2", "een fiets.jpg": "blob:3" };
    const shown = (src: string) => sanitizeCardHtml(`<img src="${src}">`, urls);
    expect(shown("korting 50%.jpg")).toBe('<img src="blob:1">');
    expect(shown("korting%2050%25.jpg")).toBe('<img src="blob:1">');
    expect(shown("50%25.jpg")).toBe('<img src="blob:2">');
    expect(shown("een%20fiets.jpg")).toBe('<img src="blob:3">');
    // Not in the media: no picture, and the rest of the card stays.
    expect(sanitizeCardHtml('<img src="100%.jpg">de korting', urls)).toBe("de korting");
  });

  it("shows a card whose picture has a bare % in its name", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const queue = await base.reviewQueue();
    const card = {
      ...queue.cards[0]!,
      layout: "template" as const,
      front: '<img src="korting 50%.jpg">de korting',
    };
    setup("/review", { reviewQueue: async () => ({ ...queue, cards: [card] }) });
    expect(await screen.findByText("de korting")).toBeVisible();
  });
});

describe("Review card deck line", () => {
  async function withCard(patch: Partial<ReviewCard>) {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const queue = await base.reviewQueue();
    const card = { ...queue.cards[0]!, ...patch };
    setup("/review", { reviewQueue: async () => ({ ...queue, cards: [card] }) });
    await screen.findByText("de fiets");
    return card;
  }
  it("shows no deck path on a card the app made", async () => {
    await withCard({});
    expect(document.querySelector(".review-meta")?.textContent ?? "").not.toMatch(/::/);
  });
  it("shows the deck on a card that came from Anki", async () => {
    await withCard({ deck: "Dutch::Verbs", fromAnki: true });
    expect(document.querySelector(".review-meta")?.textContent).toContain("Dutch::Verbs");
  });
});

describe("Review, what it does before the frame", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["phone", "computer"] as const)("has no menus on a %s", async (kind) => {
    layout(kind);
    setup();
    await screen.findByText("de fiets");
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });

  it("saves no second answer before the first is saved, and answers nothing with Ctrl held", async () => {
    const answerReview = vi.fn(() => new Promise<{ reviewId: string }>(() => {}));
    const { user } = setup("/review", { answerReview });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("{Control>}3{/Control}");
    expect(answerReview).not.toHaveBeenCalled();
    await user.keyboard("3");
    expect(await screen.findByText("gezellig")).toBeVisible();
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(answerReview).toHaveBeenCalledOnce();
  });

  it("says when an answer cannot be taken back, and keeps the count", async () => {
    const undoReview = vi.fn(async () => Promise.reject(new Error("")));
    const { user } = setup("/review", { undoReview });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("3");
    await screen.findByText("gezellig");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 answered"));
    await user.click(screen.getByRole("button", { name: /Undo/ }));
    expect(await screen.findByText(/^The answer could not be taken back\./)).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("1 answered");
    expect(screen.getByText("gezellig")).toBeVisible();
  });

  it("says when an answer cannot be saved, and the card comes back", async () => {
    const answerReview = vi.fn(async () => Promise.reject(new Error("")));
    const { user } = setup("/review", { answerReview });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByText(/^The answer could not be saved\./)).toBeVisible();
    expect(screen.getByText("de fiets")).toBeVisible();
    expect(document.querySelector<HTMLElement>(".review-card")!.style.transform).toBe("");
  });

  it("keeps the card on screen when the queue cannot be read again", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    let reads = 0;
    const { user } = setup("/review", {
      ...base,
      reviewQueue: (...args) =>
        reads++ ? Promise.reject(new Error("")) : base.reviewQueue(...args),
    });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("3");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 answered"));
    expect(reads).toBeGreaterThan(1);
    expect(screen.getByText("gezellig")).toBeVisible();
  });

  it("the answer stands in one polite region", async () => {
    const { user } = setup();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    const meanings = await screen.findAllByText("bicycle");
    expect(meanings).toHaveLength(1);
    let polite = 0;
    for (let el = meanings[0]!.parentElement; el; el = el.parentElement)
      if (el.getAttribute("aria-live") === "polite") polite++;
    expect(polite).toBe(1);
  });
});

describe("Review in the frame", () => {
  afterEach(() => {
    writeFeel({ ...DEFAULT_FEEL });
    vi.unstubAllGlobals();
  });

  async function demoCards() {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    return base.reviewQueue();
  }
  const card = () => document.querySelector<HTMLElement>(".review-card:not(.k-swipe-copy)")!;
  const close = () => screen.getByRole("button", { name: "Close Review" });

  it("counts answered, to retry and to go, and fills the bar", async () => {
    const full = await demoCards();
    const [first, ...rest] = full.cards;
    const reviewQueue = vi
      .fn()
      .mockResolvedValueOnce({
        ...full,
        cards: [{ ...first!, ...NEW }, ...rest],
        remaining: 3,
        waiting: 0,
        done: 1,
      })
      .mockResolvedValue({ ...full, cards: rest, remaining: 2, waiting: 1, steps: 1, done: 1 });
    const { user } = setup("/review?from=today", {
      reviewQueue,
      answerReview: async () => ({ reviewId: "review" }),
    });
    await screen.findByText("de fiets");
    const bar = screen.getByRole("progressbar", { name: "Review" });
    expect(bar).toHaveAttribute("aria-valuenow", "25");
    await user.keyboard(" ");
    await user.keyboard("1");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 to retry"));
    expect(screen.getByRole("status")).toHaveTextContent("1 answered, 1 to retry, 2 cards to go");
    expect(bar).toHaveAttribute("aria-valuenow", "25");
    expect(bar).toHaveAttribute("aria-valuetext", "1 of 4");
  });

  it("works out the counts", () => {
    expect(reviewCounts({ done: 7, steps: 1, left: 24 })).toEqual({
      answered: 7,
      toRetry: 1,
      toGo: 24,
      share: 7 / 32,
    });
    expect(reviewCounts({ done: 0, steps: 0, left: 0 }).share).toBe(0);
  });

  it("opened again from Today the bar goes on from the cards of the day that are done", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const { user } = setup("/review?from=today", {
      reviewQueue: async (...args) => ({ ...(await base.reviewQueue(...args)), done: 4 }),
      answerReview: (...args) => base.answerReview(...args),
    });
    await screen.findByText("de fiets");
    const left = (await base.reviewQueue()).cards.length;
    const bar = screen.getByRole("progressbar", { name: "Review" });
    expect(bar).toHaveAttribute("aria-valuetext", `4 of ${4 + left}`);
    await user.keyboard(" ");
    await user.keyboard("3");
    await waitFor(() => expect(bar).toHaveAttribute("aria-valuetext", `5 of ${4 + left}`));
  });

  it("an answer of before the page opened, taken back, leaves the done cards", async () => {
    let done = 4;
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const { user } = setup("/review?from=today", {
      reviewQueue: async (...args) => ({ ...(await base.reviewQueue(...args)), done }),
      lastReview: async () => ({ cardId: 1, reviewId: "earlier", at: 0 }),
      undoReview: async () => void (done = 3),
    });
    await screen.findByText("de fiets");
    const bar = screen.getByRole("progressbar", { name: "Review" });
    const before = Number(bar.getAttribute("aria-valuetext")!.split(" of ")[1]) - 4;
    const undo = await screen.findByRole("button", { name: /Undo/ });
    await waitFor(() => expect(undo).toBeEnabled());
    await user.click(undo);
    await waitFor(() => expect(bar).toHaveAttribute("aria-valuetext", `3 of ${3 + before}`));
  });

  it("has Close Review and Escape, both back to where you came from", async () => {
    const { user, history } = setup("/review?from=today");
    await screen.findByText("de fiets");
    await user.click(close());
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    act(() => history.push("/review"));
    await screen.findByText("de fiets");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });

  it("with Keys for answers off the keys do nothing and the buttons still work", async () => {
    writeFeel({ ...DEFAULT_FEEL, keysForAnswers: false });
    const { user, services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    await screen.findByText("de fiets");
    await waitFor(() => expect(said).toContain("word-demo1"));
    await user.keyboard(" ");
    expect(screen.queryByText("bicycle")).toBeNull();
    const show = screen.getByRole("button", { name: "Show answer" });
    expect(show).not.toHaveAttribute("aria-keyshortcuts");
    await user.click(show);
    said.length = 0;
    await user.keyboard("3");
    await user.keyboard("r");
    expect(answerReview).not.toHaveBeenCalled();
    expect(said).toEqual([]);
    await pastArming();
    await user.click(screen.getByRole("button", { name: /^Good/ }));
    expect(answerReview).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 answered"));
    await user.keyboard("z");
    expect(screen.getByRole("status")).toHaveTextContent("1 answered");
    expect(document.querySelector("kbd")).toBeNull();
  });

  it("a tap as the answer arrives rates nothing", async () => {
    const { user, services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    await screen.findByText("de fiets");
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    await user.click(screen.getByRole("button", { name: /^Again/ }));
    expect(answerReview).not.toHaveBeenCalled();
  });

  it("a tap as the next card arrives does not open its answer", async () => {
    const { user } = setup();
    await screen.findByText("de fiets");
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    await pastArming();
    await user.click(screen.getByRole("button", { name: /^Good/ }));
    await screen.findByText("gezellig");
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.queryByText("cosy, pleasant")).toBeNull();
    await pastArming();
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("cosy, pleasant")).toBeVisible();
  });

  it("the focus goes to each card, and to the next one after an answer by a button", async () => {
    const { user } = setup();
    await screen.findByText("de fiets");
    await waitFor(() => expect(card()).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    await pastArming();
    await user.click(screen.getByRole("button", { name: /^Good/ }));
    await screen.findByText("gezellig");
    expect(card()).toHaveFocus();
  });

  it("leaves Enter on a button to the button", async () => {
    const { user, history } = setup();
    await screen.findByText("de fiets");
    close().focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });

  it("Undo is dim until there is an answer, and does nothing then", async () => {
    const { user, services } = setup();
    const undoReview = vi.spyOn(services, "undoReview");
    await screen.findByText("de fiets");
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).toHaveAttribute("aria-disabled", "true");
    await user.click(undo);
    expect(undoReview).not.toHaveBeenCalled();
  });

  it("puts New and the deck of a card from Anki on their own lines, with no dot", async () => {
    const full = await demoCards();
    const anki = { ...full.cards[0]!, isNew: true, fromAnki: true, deck: "Dutch A2" };
    setup("/review", { reviewQueue: async () => ({ ...full, cards: [anki] }) });
    await screen.findByText("de fiets");
    expect([...card().querySelectorAll(".review-meta > span")].map((e) => e.textContent)).toEqual([
      "New",
      "Dutch A2",
    ]);
    expect(card().textContent).not.toContain("·");
  });

  it("names your own text and plays its sentence", async () => {
    // Your own sentence has no clip: a Dutch voice reads it.
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => [{ lang: "nl-NL" }],
      speak() {},
      cancel() {},
    });
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        onend: (() => void) | null = null;
      },
    );
    const { user } = setup();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    expect(card().querySelector(".review-own figcaption")).toHaveTextContent(
      "From your texts: Een dag in Utrecht",
    );
    said.length = 0;
    await user.click(
      screen.getByRole("button", {
        name: "Play the sentence, From your texts: Een dag in Utrecht",
      }),
    );
    await waitFor(() => expect(said).toEqual(["Hij zet zijn fiets tegen de muur."]));
  });

  it("starts the next card at the top of the frame and keeps the card for the swipe", async () => {
    setup();
    await screen.findByText("de fiets");
    expect(card()).toHaveAttribute("data-swipe-card", "xy");
    expect(card().closest(".k-lesson")).toHaveAttribute("data-place", "center");
  });

  it("after a click on a speaker, Space still shows the answer and then gives it", async () => {
    const { user, services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    await screen.findByText("de fiets");
    await waitFor(() => expect(card()).toHaveFocus());
    const speaker = screen.getByRole("button", { name: "Play de fiets" });
    await user.click(speaker);
    expect(card()).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByText("bicycle")).toBeVisible();
    await user.click(speaker);
    // Space turned the card, so it says Good only after the rest.
    await pastArming();
    await user.keyboard(" ");
    await waitFor(() => expect(answerReview).toHaveBeenCalledOnce());
    expect(answerReview.mock.calls[0]![1]).toBe(3);
  });

  it("leaves Space on a speaker reached by Tab to the speaker", async () => {
    const { user } = setup();
    await screen.findByText("de fiets");
    await waitFor(() => expect(card()).toHaveFocus());
    await waitFor(() => expect(said).toContain("word-demo1"));
    await user.tab();
    expect(screen.getByRole("button", { name: "Play de fiets" })).toHaveFocus();
    said.length = 0;
    await user.keyboard(" ");
    await waitFor(() => expect(said).toContain("word-demo1"));
    expect(screen.queryByText("bicycle")).toBeNull();
  });

  it.each([
    ["de verzekeringsmarkt", true], // 17 letters
    ["de ziekenhuisopname", false], // 16 letters and the article
    ["het ziekenhuisopname", false],
    ["de zee-egel aan zee bij", false], // signs and spaces are no letters
  ])("sizes a long word by its letters, the article left out: %s", async (word, long) => {
    const full = await demoCards();
    const one = { ...full.cards[0]!, word };
    setup("/review", { reviewQueue: async () => ({ ...full, cards: [one] }) });
    await screen.findByText(word);
    expect(card().querySelector(".review-word")!.classList.contains("review-word--long")).toBe(
      long,
    );
  });

  it("with Keys for answers off no speaker names the key R", async () => {
    writeFeel({ ...DEFAULT_FEEL, keysForAnswers: false });
    const full = await demoCards();
    const template = { ...full.cards[0]!, layout: "template" as const };
    for (const one of [full.cards[0]!, template]) {
      setup("/review", { reviewQueue: async () => ({ ...full, cards: [one] }) });
      await userEvent.click(await screen.findByRole("button", { name: "Show answer" }));
      expect(screen.getByRole("button", { name: "Play de fiets" })).toHaveAttribute(
        "title",
        "Play de fiets",
      );
      cleanup();
    }
  });

  it("names the key R on the speaker with the keys on", async () => {
    setup();
    await screen.findByText("de fiets");
    expect(screen.getByRole("button", { name: "Play de fiets" })).toHaveAttribute(
      "title",
      "Play the word (R)",
    );
  });

  it("marks the answer that a drag leans to", async () => {
    const { user } = setup();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    const good = screen.getByRole("button", { name: /^\d?\s*Good/ });
    expect(good).not.toHaveAttribute("data-lean");
    const at = { pointerId: 3, clientY: 300 };
    fireEvent.pointerDown(card(), { ...at, clientX: 100 });
    fireEvent.pointerMove(card(), { ...at, clientX: 220 });
    expect(good).toHaveAttribute("data-lean");
    expect(document.querySelectorAll("[data-lean]")).toHaveLength(1);
  });

  it("does not say the new counts over the next card's word", async () => {
    wordMs.value = 300;
    try {
      const { user } = setup();
      await screen.findByText("de fiets");
      await waitFor(() => expect(said).toContain("end word-demo1"));
      const status = screen.getByRole("status");
      const before = status.textContent;
      await user.keyboard(" ");
      await user.keyboard("3");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute("aria-disabled"),
      );
      expect(said).toContain("word-demo2");
      expect(status.textContent).toBe(before);
      await waitFor(() => expect(status).toHaveTextContent("1 answered"));
    } finally {
      wordMs.value = 0;
    }
  });

  it("leaves the keys to a layer over the review", async () => {
    const { user, services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    await screen.findByText("de fiets");
    const layer = document.body.appendChild(document.createElement("div"));
    try {
      fireEvent.keyDown(layer, { key: " " });
      expect(screen.queryByText("bicycle")).toBeNull();
      await user.keyboard(" ");
      fireEvent.keyDown(layer, { key: "3" });
      expect(answerReview).not.toHaveBeenCalled();
    } finally {
      layer.remove();
    }
  });

  it("a card that came after a key takes a press on Show answer at once", async () => {
    const { user } = setup();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("3");
    await screen.findByText("gezellig");
    await user.click(screen.getByRole("button", { name: "Show answer" }));
    expect(screen.getByText("cosy, pleasant")).toBeVisible();
  });

  it.each([" ", "{Enter}"])(
    "a double press of %j only shows the answer, and a later one says Good",
    async (key) => {
      const { user, services } = setup();
      const answerReview = vi.spyOn(services, "answerReview");
      await screen.findByText("de fiets");
      await user.keyboard(key);
      await user.keyboard(key);
      expect(screen.getByText("bicycle")).toBeVisible();
      expect(answerReview).not.toHaveBeenCalled();
      await pastArming();
      await user.keyboard(key);
      await waitFor(() => expect(answerReview).toHaveBeenCalledOnce());
      expect(answerReview.mock.calls[0]![1]).toBe(3);
      expect(await screen.findByText("gezellig")).toBeVisible();
      expect(screen.queryByText("cosy, pleasant")).toBeNull();
    },
  );

  it("a key that is held down shows one answer and gives none", async () => {
    const { user, services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await pastArming();
    for (const key of [" ", "Enter", "3"]) fireEvent.keyDown(document.body, { key, repeat: true });
    expect(answerReview).not.toHaveBeenCalled();
    expect(screen.getByText("bicycle")).toBeVisible();
  });

  describe("on a computer and on a phone", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("a computer has the question on the sheet, the meaning under its line and the word lit", async () => {
      layout("computer");
      const { user } = setup();
      await screen.findByText("de fiets");
      const sheet = card().querySelector<HTMLElement>(".review-q")!;
      const under = card().querySelector<HTMLElement>(".review-a")!;
      expect(card().closest(".k-lesson")).toHaveAttribute("data-parts");
      expect(within(sheet).getByText("de fiets")).toBeVisible();
      expect(sheet.querySelector(".review-sentence .k-lit")).toBeNull();
      expect(under).toBeEmptyDOMElement();
      await user.keyboard(" ");
      expect(within(under).getByText("bicycle")).toBeVisible();
      expect(within(under).getByText(/From your texts/)).toBeVisible();
      expect(within(sheet).queryByText("bicycle")).toBeNull();
    });

    it("a computer lights the card's word in its sentence", async () => {
      layout("computer");
      const base = createMockServices({ latencyMs: 0, native: true, synced: true });
      setup("/review", {
        reviewQueue: async (...args) => {
          const queue = await base.reviewQueue(...args);
          const [first, ...rest] = queue.cards;
          return { ...queue, cards: [{ ...first!, sentenceHighlight: [13, 18] }, ...rest] };
        },
      });
      await screen.findByText("de fiets");
      expect(card().querySelector(".review-sentence .k-lit")).toHaveTextContent(/^fiets$/);
    });

    it("a card with its own template stands on the sheet with its answer", async () => {
      layout("computer");
      const base = createMockServices({ latencyMs: 0, native: true, synced: true });
      const { user } = setup("/review", {
        reviewQueue: async (...args) => {
          const queue = await base.reviewQueue(...args);
          return { ...queue, cards: queue.cards.filter((c) => c.layout !== "vocab") };
        },
      });
      expect(await screen.findByText(/elke dag naar school/)).toBeVisible();
      await user.keyboard(" ");
      const sheet = card().querySelector<HTMLElement>(".review-q")!;
      expect(within(sheet).getByText(/We walk to school/)).toBeVisible();
    });

    it("a phone has the card as one piece, with nothing of the sheet", async () => {
      layout("phone");
      const { user } = setup();
      await screen.findByText("de fiets");
      await user.keyboard(" ");
      expect(card().closest(".k-lesson")).not.toHaveAttribute("data-parts");
      expect([...card().children].map((c) => c.className.split(" ")[0])).toEqual([
        "review-said",
        "review-said",
        "review-back",
        "review-own",
      ]);
    });
  });
});
