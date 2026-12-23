/** Review on the real services, in memory: the cards of more due words, and an undo. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import {
  AT_9,
  DAY0,
  closeAll,
  dueCards,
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
    events: [...usedApp(), dueCards(n)],
  });
  await kit.services.today();
  const real = kit.services as unknown as AppServices;
  const answered: number[] = [];
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, synced: true, native: true }),
    reviewOverview: real.reviewOverview,
    reviewQueue: real.reviewQueue,
    undoReview: real.undoReview,
    lastReview: real.lastReview,
    moreDueCards: real.moreDueCards,
    answerReview: async (cardId, rating, ms) => {
      answered.push(cardId);
      return real.answerReview(cardId, rating, ms);
    },
  };
  const open = (path = "/review") => {
    cleanup();
    render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  };
  open();
  return { kit, answered, open, user: userEvent.setup() };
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
    // A key is not taken while the answer is being saved: Undo is ready again after that.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Undo/ })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      ),
    );
  }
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
      e.event.type === "CardReviewed" ? [e.event] : [],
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
