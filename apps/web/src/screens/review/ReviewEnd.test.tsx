/** Review's ends and its empty page. */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

const mock = () => createMockServices({ latencyMs: 0, synced: true, native: true });

function review(patch: Partial<AppServices> = {}, path = "/review") {
  const services: AppServices = { ...mock(), ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

/** `n` cards of the demo, answered one by one; `waiting` missed ones are left at the end. */
async function cardsThen(n: number, waiting = 0) {
  const full = await mock().reviewQueue();
  let left = full.cards.slice(0, n);
  return {
    reviewQueue: async () => ({
      ...full,
      cards: [...left],
      remaining: left.length,
      waiting: left.length ? 0 : waiting,
      nextDue: null,
    }),
    answerReview: async (cardId: number) => {
      left = left.filter((c) => c.cardId !== cardId);
      return { reviewId: String(cardId) };
    },
  } satisfies Partial<AppServices>;
}

async function answerAll(user: ReturnType<typeof userEvent.setup>, n: number) {
  for (let i = 0; i < n; i++) {
    await screen.findByRole("button", { name: /Show answer/ });
    await user.keyboard(" ");
    await user.keyboard("3");
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("Review's ends", () => {
  it("R37: cards that do not load are said, and Try again loads them", async () => {
    const full = await mock().reviewQueue();
    const reviewQueue = vi.fn().mockRejectedValueOnce(new Error("no")).mockResolvedValue(full);
    const { user } = review({ reviewQueue });
    expect(
      await screen.findByText("The cards could not be loaded.", {}, { timeout: 4000 }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("de fiets")).toBeVisible();
  });

  it("R38: the end says that it checks for more cards, and an answer that fails is not done", async () => {
    const queue = await cardsThen(1);
    let fail: (e: Error) => void = () => {};
    const answerReview = () => new Promise<never>((_, reject) => (fail = reject));
    const { user } = review({ ...queue, answerReview });
    await answerAll(user, 1);
    expect(await screen.findByText("Checking for more cards…")).toBeVisible();
    fail(new Error("disk full"));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("button", { name: /Show answer|Again/ })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Done for today" })).toBeNull();
  });

  it("R40: the end counts the answers", async () => {
    const { user } = review(await cardsThen(3));
    await answerAll(user, 3);
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeVisible();
    expect(screen.getByText(/3 answers this session\./)).toBeVisible();
  });

  it("R40: with a missed card it is almost done, and says how many come back", async () => {
    const { user } = review(await cardsThen(1, 1));
    await answerAll(user, 1);
    expect(await screen.findByRole("heading", { name: "Almost done" })).toBeVisible();
    expect(screen.getByText(/1 card you missed comes back in a few minutes\./)).toBeVisible();
  });

  it("R45: a review of two cards is done to its end with no network", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("offline"))),
    );
    const { user } = review(await cardsThen(2));
    await answerAll(user, 2);
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeVisible();
  });
});
