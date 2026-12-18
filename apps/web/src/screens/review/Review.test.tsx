import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { ReviewCard } from "../../services/nativeTypes.js";
import type { AppServices } from "../../services/types.js";
import { sanitizeCardHtml } from "./sanitize.js";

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
beforeEach(() => {
  said.length = 0;
  wordMs.value = 0;
});

function setup(path = "/review", patch: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0, synced: true, native: true });
  const services: AppServices = { ...base, ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

/** Waits until the count from the queue's last fetch is on screen. */
async function fetchedShown(reviewQueue: { mock: { results: { value: unknown }[] } }) {
  const last = reviewQueue.mock.results.at(-1)!.value as Promise<{
    remaining: number;
    waiting?: number;
  }>;
  const { remaining, waiting = 0 } = await last;
  await screen.findByText(new RegExp(` ${remaining + waiting} cards to go`));
}

describe("Review", () => {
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
      .mockResolvedValueOnce({ ...full, cards: [last!], remaining: 1, waiting: 8 })
      .mockReturnValueOnce(refresh);
    const { user } = setup("/review", {
      reviewQueue,
      answerReview: async () => ({ reviewId: "review" }),
    });
    expect(await screen.findByText(/1 card to go · 8 to retry/)).toBeVisible();
    await user.keyboard(" ");
    await user.keyboard("1");
    expect(await screen.findByText("Checking for more cards…")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Done for today" })).toBeNull();
    finish({ ...full, cards: [retry!], remaining: 8, waiting: 0 });
    expect(await screen.findByText(/1 answered · 8 cards to go/)).toBeVisible();
  });
  it("counts down as new cards are answered once, the ones coming back said apart", async () => {
    const full = await createMockServices({
      latencyMs: 0,
      native: true,
      synced: true,
    }).reviewQueue();
    const [first, ...rest] = full.cards;
    // A new card answered Good comes back in a few minutes: it leaves "to go" for "to retry".
    const reviewQueue = vi
      .fn()
      .mockResolvedValueOnce({ ...full, cards: [first!, ...rest], remaining: 10, waiting: 0 })
      .mockResolvedValue({ ...full, cards: rest, remaining: 9, waiting: 1 });
    const { user } = setup("/review", {
      reviewQueue,
      answerReview: async () => ({ reviewId: "review" }),
    });
    expect(await screen.findByText(/^\s*0 answered · 10 cards to go\s*$/)).toBeVisible();
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByText(/1 answered · 9 cards to go · 1 to retry/)).toBeVisible();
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
    expect(screen.getByRole("button", { name: "Play the word (R)" })).toBeVisible();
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
    expect(await screen.findByRole("heading", { name: "Nothing due" })).toBeVisible();
    expect(await screen.findByText("de fiets", {}, { timeout: 4000 })).toBeVisible();
    // Back in the foreground: the queue is asked again, the card on screen stays.
    const before = reviewQueue.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(reviewQueue.mock.calls.length).toBeGreaterThan(before));
    expect(screen.getByText("de fiets")).toBeVisible();
  });

  it("after the day's cards, goes on with new words or learning words on request", async () => {
    const reviewQueue = vi.fn(async () => ({ cards: [], due: 0, fresh: 0, nextDue: null }));
    const { user } = setup("/review", { reviewQueue });
    expect(await screen.findByRole("heading", { name: "Nothing due" })).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Continue with new words" }));
    await waitFor(() => expect(reviewQueue).toHaveBeenLastCalledWith({ kind: "new", count: 10 }));
    await user.click(screen.getByRole("link", { name: "Continue with learning words" }));
    await waitFor(() =>
      expect(reviewQueue).toHaveBeenLastCalledWith({ kind: "learning", count: 20 }),
    );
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
    const { user } = setup("/review", { reviewQueue });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Continue with new words" }));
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

  it("saves the answer of a card still flying off when the review is closed", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const answerReview = vi.fn(base.answerReview);
    const { user } = setup("/review", { ...base, answerReview });
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    // The button throws the card (200 ms); the review closes before it is gone.
    const good = screen.getByRole("button", { name: /Good/ });
    const close = screen.getByRole("link", { name: "Close the review" });
    fireEvent.click(good);
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByText("de fiets")).toBeNull());
    await new Promise((r) => setTimeout(r, 400));
    expect(answerReview).toHaveBeenCalledOnce();
    expect(answerReview.mock.calls[0]![1]).toBe(3);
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
    expect(within(group).getByRole("button", { name: /Again/ })).toHaveTextContent(/\dm/);
    await user.keyboard("3");
    expect(await screen.findByText("gezellig")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("1 answered");
  });

  it("keys answer without a flight; the next card comes in after an answer", async () => {
    const { user } = setup("/review");
    expect(await screen.findByText("de fiets")).toBeVisible();
    // The first card of a visit is just there.
    expect(document.querySelector(".review-card")).not.toHaveAttribute("data-enter");
    await user.keyboard(" ");
    await user.keyboard("3");
    expect(await screen.findByText("gezellig")).toBeVisible();
    const card = document.querySelector<HTMLElement>(".review-card")!;
    expect(card).toHaveAttribute("data-enter");
    expect(card.style.transform).toBe("");
    expect(card.style.transition).toBe("");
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
      const button = within(group).getByRole("button", { name: new RegExp(`^${label}\\s*\\S+$`) });
      const arrow = button.querySelector("svg.swipe-arrow");
      expect(arrow?.getAttribute("class"), label).toMatch(new RegExp(`lucide-arrow-${way}\\b`));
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
    await user.click(await screen.findByRole("button", { name: /Hard/ }));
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
    await user.click(screen.getByRole("button", { name: /Easy/ }));
    expect(await screen.findByText("gezellig")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Undo/ }));
    expect(await screen.findByText("de fiets")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull());
    // The card comes back with its answer hidden, as the first time.
    expect(screen.queryByText("bicycle")).toBeNull();
    expect(screen.getByRole("button", { name: /Show answer/ })).toBeVisible();
  });

  it("Z while a card flies off takes nothing back, so the landing answers the card it was for", async () => {
    const { user, services } = setup();
    const answerReview = vi.spyOn(services, "answerReview");
    const undoReview = vi.spyOn(services, "undoReview");
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("1");
    expect(await screen.findByText("gezellig")).toBeVisible();
    await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(1));
    await user.keyboard(" ");
    // Easy flies the card off; Z comes during the flight.
    fireEvent.click(await screen.findByRole("button", { name: /Easy/ }));
    fireEvent.keyDown(window, { key: "z" });
    await waitFor(() => expect(answerReview).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 400));
    expect(undoReview).not.toHaveBeenCalled();
    const [first, second] = answerReview.mock.calls.map((c) => c[0]);
    expect(second).not.toBe(first);
    expect(answerReview).toHaveBeenCalledTimes(2);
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
    await user.click(await screen.findByRole("button", { name: /Good/ }));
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
    await waitFor(() => expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull());
    expect(await services.lastReview()).toBeNull();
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

  it("counts its cards on Words in the sidebar, on Read, and in the Today line on Words", async () => {
    setup("/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const words = await within(nav).findByRole("link", { name: /^Words/ });
    expect(await within(words).findByLabelText("4 cards due")).toBeVisible();
    // From Today on Read, so the review goes back to Read.
    expect(await screen.findByRole("link", { name: "4 cards today" })).toHaveAttribute(
      "href",
      "/review?from=read",
    );
    await userEvent.click(words);
    const today = await screen.findByRole("region", { name: /^Today · 4 cards/ });
    expect(await within(today).findByText("4 cards")).toBeVisible();
  });

  it("strips scripts, handlers and foreign images from card HTML", () => {
    const html =
      '<div onclick="x()">a<script>alert(1)</script><img src="a.png"><img src="http://x/y.png"><iframe></iframe><b style="c">b</b></div>';
    expect(sanitizeCardHtml(html, { "a.png": "blob:1" })).toBe(
      '<div>a<img src="blob:1"><b>b</b></div>',
    );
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
