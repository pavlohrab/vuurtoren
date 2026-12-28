/** Review's ends and its empty page. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RESULT_RESTS } from "@app/ui";
import { App } from "../../App.js";
import { play } from "../../practice/feel.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { cards, dayOf, lesson } from "../lesson/testDay.js";
import { holdClock } from "../lesson/testResult.js";
import { dueLine } from "./ReviewEnd.js";
import { PHONE } from "../../shell/isComputer.js";

vi.mock("../../practice/feel.js", async (load) => ({
  ...(await load<typeof import("../../practice/feel.js")>()),
  play: vi.fn(),
}));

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
    expect(screen.queryByRole("heading", { name: "Your review is done" })).toBeNull();
  });

  it("R40: the end counts the answers", async () => {
    vi.mocked(play).mockClear();
    const { user } = review(await cardsThen(3));
    await answerAll(user, 3);
    expect(await screen.findByRole("heading", { name: "Your review is done" })).toBeVisible();
    expect(screen.getByText(/3 answers in this review\./)).toBeVisible();
    expect(vi.mocked(play).mock.calls).toEqual([["done"]]);
  });

  it("R40: with a missed card it is almost done, and says how many come back", async () => {
    const { user } = review(await cardsThen(1, 1));
    await answerAll(user, 1);
    expect(await screen.findByRole("heading", { name: "Almost done" })).toBeVisible();
    expect(screen.getByText(/1 card you missed comes back in a few minutes\./)).toBeVisible();
  });

  it("on a computer Enter goes back, but not in the first moment of the end", async () => {
    const pass = holdClock();
    const { user, history } = review(await cardsThen(1), "/review?from=words");
    await answerAll(user, 1);
    const title = await screen.findByRole("heading", { name: "Your review is done" });
    expect(title).toHaveFocus();
    expect(document.querySelector(".review-end .k-btn kbd")).toHaveClass("k-key");
    await user.keyboard("{Enter}");
    expect(history.location.pathname).toBe("/review");
    pass(RESULT_RESTS + 20);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });

  it("on a phone the end is headed Your review is done", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: media === PHONE,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { user } = review(await cardsThen(1));
    await answerAll(user, 1);
    expect(await screen.findByRole("heading", { name: "Your review is done" })).toBeVisible();
  });

  it("a window that changes its frame leaves the focus where it is", async () => {
    let phone = false;
    const heard = new Set<() => void>();
    vi.stubGlobal("matchMedia", (media: string) => ({
      get matches() {
        return media === PHONE && phone;
      },
      media,
      addEventListener: (_: string, f: () => void) => heard.add(f),
      removeEventListener: (_: string, f: () => void) => heard.delete(f),
    }));
    const { user } = review(await cardsThen(1), "/review?from=words");
    await answerAll(user, 1);
    await screen.findByRole("heading", { name: "Your review is done" });
    const back = screen.getByRole("link", { name: /Back to Words/ });
    back.focus();
    for (phone of [true, false]) act(() => heard.forEach((f) => f()));
    await screen.findByRole("heading", { name: "Your review is done" });
    expect(screen.getByRole("link", { name: /Back to Words/ })).toHaveFocus();
  });

  it("R45: a review of two cards is done to its end with no network", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("offline"))),
    );
    const { user } = review(await cardsThen(2));
    await answerAll(user, 2);
    expect(await screen.findByRole("heading", { name: "Your review is done" })).toBeVisible();
  });
});

/** Today with its flashcards done, which is when more words are offered. */
const cardsBehind = async () => dayOf([cards(2, 2)]);

/** Today's offer of new words after the list, as `slips` says it. */
const newWords = (usedToday: boolean) =>
  ({
    today: cardsBehind,
    slips: async (...args: Parameters<AppServices["slips"]>) => ({
      ...(await mock().slips(...args)),
      more: { keys: ["fiets"], words: ["de fiets"], usedToday },
    }),
  }) satisfies Partial<AppServices>;

describe("what the end offers after the last card", () => {
  async function ways(patch: Partial<AppServices>, path = "/review?from=words") {
    const { user } = review({ ...(await cardsThen(1)), ...patch }, path);
    await answerAll(user, 1);
    await screen.findByRole("heading", { name: "Your review is done" });
    // Both questions are asked after the end has come.
    await act(() => new Promise((r) => setTimeout(r, 100)));
    const end = screen.getByRole("region", { name: "Your review is done" });
    return (
      within(end)
        .getAllByRole("link")
        // On a computer the way back shows its key.
        .map((a) => a.textContent.replace(/Enter$/, ""))
    );
  }

  it("due words that did not fit come before new ones", async () => {
    const offer = await ways({ ...newWords(false), moreDueCards: async () => [1, 2] });
    expect(offer).toEqual(["Back to Words", "Practice 2 more words that are due"]);
  });

  it("then new words, while Today offers them", async () => {
    const offer = await ways({ ...newWords(false), moreDueCards: async () => [] });
    expect(offer).toEqual(["Back to Words", "Continue with new words"]);
  });

  it("after the new words of the day only the way back is left", async () => {
    const patch = { ...newWords(true), moreDueCards: async () => [], moreNewCards: async () => [] };
    const offer = await ways(patch, "/review?more=new&from=words");
    expect(offer).toEqual(["Back to Words"]);
    expect(screen.queryByText(/More cards are optional/)).toBeNull();
  });

  it("with nothing else to offer, another review goes on with the words being learned", async () => {
    const offer = await ways({ ...newWords(true), moreDueCards: async () => [] });
    expect(offer).toEqual(["Back to Words", "Continue with words you are learning"]);
  });

  it("with no answer about due words no new ones are offered", async () => {
    const moreDueCards = async () => Promise.reject(new Error("no"));
    expect(await ways({ ...newWords(false), moreDueCards })).toEqual([
      "Back to Words",
      "Continue with words you are learning",
    ]);
  });
});

describe("what the page offers when no card is due", () => {
  async function ways(patch: Partial<AppServices>, path = "/review?from=words") {
    review({ reviewQueue: nothing(), ...patch }, path);
    await screen.findByRole("link", { name: "Back to Words" });
    // Both questions are asked after the page has come.
    await act(() => new Promise((r) => setTimeout(r, 100)));
    return screen
      .getAllByRole("link")
      .map((a) => a.textContent)
      .filter((t) => /^(Back to|Practice |Continue )/.test(t));
  }

  it("due words that did not fit, and the way back", async () => {
    const offer = await ways({ ...newWords(false), moreDueCards: async () => [1, 2] });
    // The order on the page follows the frame; the test below has it for a phone.
    expect(offer.sort()).toEqual(["Back to Words", "Practice 2 more words that are due"]);
  });

  it("then new words, while Today offers them", async () => {
    const offer = await ways({ ...newWords(false), moreDueCards: async () => [] });
    expect(offer).toEqual(["Back to Words", "Continue with new words"]);
  });

  it("after today's new words, only the words being learned", async () => {
    const offer = await ways({ ...newWords(true), moreDueCards: async () => [] });
    expect(offer).toEqual(["Back to Words", "Continue with words you are learning"]);
  });

  it("after extra new words only the way back", async () => {
    const patch = { ...newWords(true), moreDueCards: async () => [] };
    expect(await ways(patch, "/review?more=new&from=words")).toEqual(["Back to Words"]);
  });
});

describe("while today's flashcards are open", () => {
  const open = async () => dayOf([cards(5, 1), lesson(7, 6)]);
  const offers = () =>
    screen
      .getAllByRole("link")
      .map((a) => a.textContent.replace(/Enter$/, ""))
      .filter((t) => /^(Back to|Practice |Continue )/.test(t));

  it.each([
    ["due words", { moreDueCards: async () => [1, 2] }],
    ["new words", { moreDueCards: async () => [] }],
    ["the words being learned", { ...newWords(true), moreDueCards: async () => [] }],
  ])("the end after extra cards does not offer %s", async (_, patch) => {
    const { user } = review(
      { ...(await cardsThen(1)), ...newWords(false), ...patch, today: open },
      "/review?more=met&from=words",
    );
    // The met words are asked for by their ids.
    await answerAll(user, 1);
    await screen.findByRole("heading", { name: "Your review is done" });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(offers()).toEqual(["Back to Words"]);
  });

  it("the page with no card due offers none either", async () => {
    review(
      { reviewQueue: nothing(), moreDueCards: async () => [], ...newWords(true), today: open },
      "/review?from=words",
    );
    await screen.findByRole("link", { name: "Back to Words" });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(offers()).toEqual(["Back to Words"]);
  });
});

describe("the first day done through Words (191)", () => {
  async function end(more: Partial<AppServices>) {
    const { user } = review(
      { ...(await cardsThen(1)), moreDueCards: async () => [], ...more },
      "/review?from=words",
    );
    await answerAll(user, 1);
    await screen.findByRole("heading", { name: "Your review is done" });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    return screen.queryByRole("link", { name: "Change my level" });
  }

  it("has Change my level under the buttons in the first week", async () => {
    const row = await end({ today: cardsBehind, firstWeek: async () => true });
    const to = new URL(row!.getAttribute("href")!, "http://x");
    expect([to.pathname, to.search, to.hash]).toEqual([
      "/settings",
      "?section=words",
      "#starter-h",
    ]);
    const back = screen.getByRole("link", { name: /^Back to Words/ });
    expect(back.compareDocumentPosition(row!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row!.closest(".k-btn")).toBeNull();
  });

  it("has none after the first week", async () => {
    expect(await end({ today: cardsBehind, firstWeek: async () => false })).toBeNull();
  });

  it("has none while the day still has a lesson", async () => {
    const today = async () => dayOf([cards(2, 2), lesson(7, 6)]);
    expect(await end({ today, firstWeek: async () => true })).toBeNull();
  });
});

/** Local time on a day of December 2026 (21 is a Monday). */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime();

function nothing(nextDue: number | null = null) {
  return async () => ({ cards: [], due: 0, fresh: 0, remaining: 0, waiting: 0, nextDue });
}

describe("when the next card comes", () => {
  it("is a time on the same study day, also after midnight", () => {
    expect(dueLine(at(21, 15, 40), at(21, 9))).toBe("The next one is due at 15:40.");
    expect(dueLine(at(22, 0, 30), at(21, 23, 50))).toBe("The next one is due at 00:30.");
  });
  it("names the day once the study day is over", () => {
    expect(dueLine(at(22, 4), at(21, 9))).toBe("The next one is due on Tuesday.");
    expect(dueLine(at(22, 4, 30), at(22, 3, 30))).toBe("The next one is due on Tuesday.");
    expect(dueLine(at(27, 12), at(21, 9))).toBe("The next one is due on Sunday.");
  });
  it("names the date from seven days on", () => {
    expect(dueLine(at(28, 12), at(21, 9))).toBe("The next one is due on 28 December.");
  });
  it("says nothing without a next card", () => {
    expect(dueLine(at(21, 8), at(21, 9))).toBeNull();
  });
});

describe("Review's empty page", () => {
  it("says that nothing is due and when the next card comes", async () => {
    const next = Date.now() + 3 * 86_400_000;
    review({ reviewQueue: nothing(next) });
    expect(
      await screen.findByText(/^No cards are due now\. The next one is due on /),
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "Review" })).toBeVisible();
    expect(document.documentElement).not.toHaveAttribute("data-focus");
  });

  it("has the menus, with Words marked, and a card has none", async () => {
    review({ reviewQueue: nothing() });
    await screen.findByText(/^No cards are due now\./);
    const menus = screen.getByRole("navigation", { name: "Main" });
    // One head: the page's own.
    expect(document.querySelector(".topbar")).toBeNull();
    expect(within(menus).getByRole("link", { name: "Words" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    cleanup();
    review();
    await screen.findByRole("button", { name: /Show answer/ });
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });

  it("goes back where you came from", async () => {
    review({ reviewQueue: nothing() }, "/review?from=today");
    expect(await screen.findByRole("link", { name: "Back to Today" })).toBeVisible();
    cleanup();
    review({ reviewQueue: nothing() }, "/review?from=library");
    expect(await screen.findByRole("link", { name: "Back to Words" })).toBeVisible();
  });

  it("sends to Words with words in Anki", async () => {
    const { history } = review(createMockServices({ latencyMs: 0 }));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });
});

describe("Review goes on", () => {
  it.each(["new words", "words you are learning"])(
    "Continue with %s reads again the second time",
    async (kind) => {
      const reviewQueue = vi.fn(nothing());
      // The words being learned are offered once today's new words are used.
      const { user } = review({
        reviewQueue,
        moreDueCards: async () => [],
        ...newWords(kind === "words you are learning"),
      });
      const name = `Continue with ${kind}`;
      await user.click(await screen.findByRole("link", { name }));
      await waitFor(() => expect(reviewQueue).toHaveBeenCalledTimes(2));
      await user.click(await screen.findByRole("link", { name }));
      await waitFor(() => expect(reviewQueue).toHaveBeenCalledTimes(3));
    },
  );

  it("Try again after an undo that failed takes the answer back", async () => {
    let failed = false;
    const base = await cardsThen(1);
    const real = createMockServices({ latencyMs: 0, synced: true, native: true });
    const undoReview = vi.fn(async (cardId: number, reviewId: string) => {
      if (failed) return real.undoReview(cardId, reviewId);
      failed = true;
      throw new Error("no");
    });
    const { user } = review({ ...base, undoReview });
    await answerAll(user, 1);
    await screen.findByRole("heading", { name: "Your review is done" });
    await user.keyboard("z");
    await screen.findByText("no");
    expect(screen.getByRole("heading", { name: "Your review is done" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Show answer/ })).toBeVisible();
    expect(screen.queryByText("no")).toBeNull();
    expect(undoReview).toHaveBeenCalledTimes(2);
  });
});

describe("words that are due after the list", () => {
  const due = "Practice 2 more words that are due";

  it("are offered as cards before new words", async () => {
    const full = await mock().reviewQueue();
    const reviewQueue = vi.fn(async (extra?: { kind: string }) =>
      extra ? full : await nothing()(),
    );
    const { user } = review({ reviewQueue, moreDueCards: async () => [1, 2], today: cardsBehind });
    const link = await screen.findByRole("link", { name: due });
    expect(screen.getByText("This leaves fewer words for the next days.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Continue with new words" })).toBeNull();
    await user.click(link);
    await waitFor(() =>
      expect(reviewQueue).toHaveBeenLastCalledWith({ kind: "due", count: 2, ids: [1, 2] }),
    );
  });

  it("with some left the empty page does not say that no cards are due", async () => {
    review({
      reviewQueue: nothing(Date.now() + 86_400_000),
      moreDueCards: async () => [1, 2],
      today: cardsBehind,
    });
    const first = await screen.findByRole("link", { name: due });
    expect(screen.queryByText(/No cards are due now/)).toBeNull();
    expect(screen.queryByText(/The next one is due/)).toBeNull();
    const actions = [...first.parentElement!.children];
    expect(actions.map((a) => a.textContent)).toEqual([
      due,
      "This leaves fewer words for the next days.",
      "Back to Words",
    ]);
    expect(first).toHaveClass("k-btn--primary");
    expect(screen.getByRole("link", { name: "Back to Words" })).toHaveClass("k-btn--secondary");
  });

  it("are not waited for, and with none left come the new words", async () => {
    let answer: (ids: number[]) => void = () => {};
    const moreDueCards = () => new Promise<number[]>((resolve) => (answer = resolve));
    review({ reviewQueue: nothing(), moreDueCards, today: cardsBehind });
    expect(await screen.findByRole("link", { name: "Back to Words" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Continue with new words" })).toBeNull();
    answer([]);
    expect(await screen.findByRole("link", { name: "Continue with new words" })).toBeVisible();
  });
});
