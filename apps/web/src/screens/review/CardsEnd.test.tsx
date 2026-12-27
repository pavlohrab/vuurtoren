/** The end of the flashcards that Today opened: what comes next, or the end of the day. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESULT_RESTS } from "@app/ui";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, TodayView } from "../../services/types.js";
import { cards, dayOf, lesson } from "../lesson/testDay.js";
import { holdClock } from "../lesson/testResult.js";
import { forgetFinished, lastFinished } from "../lessonToday.js";
import { clearLesson } from "../practiceReturn.js";
import { forgetRetries } from "./reviewRetries.js";

const mock = () => createMockServices({ latencyMs: 0, synced: true, native: true });

beforeEach(() => {
  forgetRetries();
  forgetFinished();
  clearLesson();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

interface Run {
  n?: number;
  /** The day after so many answers. */
  day?: (answered: number) => TodayView;
  waiting?: number;
  /** Words whose English only the server can give. */
  waits?: number;
  more?: Partial<AppServices>;
  at?: string;
}

/** Review from Today with `n` cards, over a day that counts them. */
async function run({
  n = 2,
  day,
  waiting = 0,
  waits = 0,
  more = {},
  at = "/review?from=today",
}: Run = {}) {
  const full = await mock().reviewQueue();
  let left = full.cards.slice(0, n);
  const answers = () => n - left.length;
  const view = day ?? ((done: number) => dayOf([cards(n, done), lesson(7, 6)]));
  const services: AppServices = {
    ...mock(),
    reviewQueue: vi.fn(async () => ({
      ...full,
      cards: [...left],
      remaining: left.length,
      waiting: left.length ? 0 : waiting,
      nextDue: null,
      waits,
    })),
    answerReview: async (cardId) => {
      left = left.filter((c) => c.cardId !== cardId);
      return { reviewId: String(cardId) };
    },
    undoReview: async (cardId) => {
      left = full.cards.filter((c) => c.cardId === cardId || left.includes(c));
    },
    lastReview: async () => null,
    today: vi.fn(async () => view(answers())),
    ...more,
  };
  const history = createMemoryHistory({ initialEntries: ["/grammar"] });
  render(<App services={services} history={history} />);
  await waitFor(() => expect(document.querySelector("#content")).not.toBeNull());
  // As the learner does: from Today, which is the entry behind the cards.
  act(() => history.push("/"));
  await screen.findByRole("heading", { level: 1, name: "Today" });
  act(() => history.push(at));
  return { services, history, user: userEvent.setup() };
}
type User = ReturnType<typeof userEvent.setup>;

async function answerAll(user: User, n: number) {
  for (let i = 0; i < n; i++) {
    await screen.findByRole("button", { name: /Show answer/ });
    await user.keyboard(" ");
    await user.keyboard("3");
  }
}
const rests = () => act(() => new Promise<void>((r) => setTimeout(r, RESULT_RESTS + 20)));
const title = (name: string) => screen.findByRole("heading", { level: 1, name });
const link = (name: string | RegExp) => screen.queryByRole("link", { name });
const number = (label: string) => screen.getByText(label).previousSibling;
const DONE = "Your flashcards are done";

describe("the flashcards of today are done", () => {
  it("says what the lesson holds, with Stop here and Continue as its buttons", async () => {
    const { user } = await run();
    await answerAll(user, 2);
    expect(await title(DONE)).toHaveFocus();
    const row = link(/^Lesson/)!;
    expect(row).toHaveTextContent("13");
    expect(row).toHaveTextContent("7 sentences and 6 grammar exercises, about 9 minutes");
    expect(link("Stop here")).toHaveAttribute("href", "/");
    expect(link("Stop here")).toHaveClass("k-btn--secondary");
    expect(link(/^Continue/)).toHaveClass("k-btn--primary");
    expect(document.querySelectorAll(".k-btn--primary")).toHaveLength(1);
    // 301f, and nothing that belongs after the day's list.
    expect(screen.queryByText(/Today counts/)).toBeNull();
    expect(screen.queryByText(/optional|new words/i)).toBeNull();
    expect(document.querySelectorAll(".td-beam-seg")).toHaveLength(2);
  });

  it.each([
    ["once", async () => null],
    [
      "once, and a failure changes nothing on the page",
      async () => {
        throw new Error("x");
      },
    ],
  ])("asks for the weather %s, so that the repair is written down", async (_name, answer) => {
    const weather = vi.fn(answer);
    const { user, services } = await run();
    await screen.findByRole("button", { name: /Show answer/ });
    services.weather = weather;
    await answerAll(user, 2);
    await title(DONE);
    expect(weather).toHaveBeenCalledTimes(1);
    expect(link(/^Continue/)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Continue opens the lesson in the place of the flashcards, so Back leads to Today", async () => {
    const { user, history } = await run();
    await answerAll(user, 2);
    await title(DONE);
    await rests();
    await user.click(link(/^Continue/)!);
    expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
    expect(history.location.pathname).toBe("/lesson");
    act(() => history.back());
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("Enter continues, but not in the first moment", async () => {
    const pass = holdClock();
    const { user, history } = await run();
    await answerAll(user, 2);
    await title(DONE);
    // The same key cap as Space and Z on a card.
    expect(document.querySelector(".cs-end .k-btn kbd")).toHaveClass("k-key");
    await user.keyboard("{Enter}");
    expect(history.location.pathname).toBe("/review");
    pass(RESULT_RESTS + 20);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/lesson"));
  });

  it("Stop here goes to Today, without a card behind it", async () => {
    const { user, history } = await run();
    await answerAll(user, 2);
    await title(DONE);
    await rests();
    await user.click(link("Stop here")!);
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    expect(history.location.state.__TSR_index).toBe(1);
  });

  it("× in the middle goes to Today, without a card behind it", async () => {
    const { user, history } = await run();
    await answerAll(user, 1);
    await user.click(await screen.findByRole("button", { name: "Close Review" }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    expect(history.location.state.__TSR_index).toBe(1);
    expect(lastFinished()).toBeNull();
  });

  it("waits for the last answer and for the day after it", async () => {
    let save = () => {};
    let give = () => {};
    let asked = 0;
    const base = await run();
    const { answerReview, today } = base.services;
    base.services.answerReview = async (...a) => {
      if (++asked === 2) await new Promise<void>((r) => (save = r));
      return answerReview(...a);
    };
    await answerAll(base.user, 1);
    await screen.findByRole("button", { name: /Show answer/ });
    base.services.today = async () => {
      await new Promise<void>((r) => (give = r));
      return today();
    };
    await answerAll(base.user, 1);
    expect(await screen.findByText("Checking for more cards…")).toBeVisible();
    expect(link(/^Continue/)).toBeNull();
    await act(async () => save());
    await act(() => new Promise<void>((r) => setTimeout(r, 50)));
    expect(link(/^Continue/)).toBeNull();
    await act(async () => give());
    await title(DONE);
    expect(link(/^Continue/)).toBeVisible();
  });

  it("an answer that could not be saved brings its card back, with the notice", async () => {
    const { user } = await run({
      n: 1,
      more: {
        answerReview: async () => {
          throw new Error("disk full");
        },
      },
    });
    await answerAll(user, 1);
    // What failed, and then why.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The answer could not be saved. disk full",
    );
    expect(screen.queryByRole("heading", { name: DONE })).toBeNull();
  });

  it("a missed card that still waits is said, and the lesson can begin", async () => {
    const { user } = await run({ waiting: 1 });
    await answerAll(user, 2);
    expect(await title(DONE)).toBeVisible();
    expect(
      screen.getByText("1 card you missed comes back with your next flashcards."),
    ).toBeVisible();
    expect(link(/^Continue/)).toBeVisible();
  });

  it("the end leaves the counts of this visit out, and keeps the bar and Undo", async () => {
    const { user } = await run();
    await answerAll(user, 1);
    await screen.findByRole("button", { name: /Show answer/ });
    expect(document.querySelector(".k-lesson-nums")).toHaveTextContent("1 answered");
    await answerAll(user, 1);
    await title(DONE);
    expect(document.querySelector(".k-lesson-counts")).toBeNull();
    expect(screen.getByRole("progressbar", { name: "Review" })).toBeVisible();
    expect(screen.getByRole("button", { name: /Undo/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Undo/ }));
    await screen.findByRole("button", { name: /Show answer/ });
    expect(document.querySelector(".k-lesson-nums")).toHaveTextContent("1 answered");
  });

  it("a reload at the end shows the same end", async () => {
    await run({ n: 0, day: () => dayOf([cards(2, 2), lesson(7, 6)]) });
    expect(await title(DONE)).toBeVisible();
    expect(link(/^Continue/)).toBeVisible();
    // Nothing was done in this visit, so nothing plays on Today.
    expect(lastFinished()).toBeNull();
  });

  it("Undo brings the last card back", async () => {
    const { user } = await run();
    await answerAll(user, 2);
    await title(DONE);
    await user.click(screen.getByRole("button", { name: /Undo/ }));
    expect(await screen.findByRole("button", { name: /Show answer/ })).toBeVisible();
  });

  it("the light plays on Today for the flashcards", async () => {
    const { user } = await run();
    await answerAll(user, 2);
    await title(DONE);
    expect(lastFinished()?.index).toBe(1);
  });

  it("a day that can't be read leaves Back to Today", async () => {
    const today = async () => {
      throw new Error("no");
    };
    const { user } = await run({ more: { today } });
    await answerAll(user, 2);
    await title(DONE);
    expect(link(/^Back to Today/)).toHaveClass("k-btn--primary");
    expect(link(/^Continue/)).toBeNull();
  });
});

describe("I know it on the first flashcard of a word (193)", () => {
  /** Two cards; the first is a new word that can be marked. */
  async function first({
    alone = false,
    day,
  }: { alone?: boolean; day?: (known: boolean) => TodayView } = {}) {
    const full = await mock().reviewQueue();
    const [a, b] = full.cards as [(typeof full.cards)[0], (typeof full.cards)[0]];
    let known = false;
    const undo = { noteId: 1 } as never;
    const markKnown = vi.fn(async () => {
      known = true;
      return { undo };
    });
    const undoKnown = vi.fn(async () => {
      known = false;
    });
    const answerReview = vi.fn<AppServices["answerReview"]>(async () => ({ reviewId: "1" }));
    const keepKnown = vi.fn(() => markKnown);
    const made = await run({
      ...(day ? { day: () => day(known) } : {}),
      more: {
        reviewQueue: async () => {
          const all = [{ ...a, isNew: true, newWord: "fiets" }, ...(alone ? [] : [b])];
          const cards = all.slice(known ? 1 : 0);
          return { ...full, cards, remaining: cards.length, waiting: 0, nextDue: null };
        },
        keepKnown,
        undoKnown,
        answerReview,
      },
    });
    return { ...made, keepKnown, undoKnown, answerReview, undo };
  }

  it("marks the word without an answer, and Undo brings its card back", async () => {
    const { user, keepKnown, undoKnown, answerReview, undo } = await first();
    expect(await screen.findByText("de fiets")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "I know it" }));
    await waitFor(() => expect(screen.queryByText("de fiets")).toBeNull());
    expect(keepKnown).toHaveBeenCalledWith("fiets");
    // The next card is no new word.
    expect(await screen.findByRole("button", { name: /Show answer/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
    await user.keyboard("z");
    expect(await screen.findByText("de fiets")).toBeVisible();
    expect(undoKnown).toHaveBeenCalledWith(undo);
    expect(answerReview).not.toHaveBeenCalled();
  });

  it("a visit with only known words gives its light on Today, and Undo takes it back", async () => {
    const { user } = await first({
      alone: true,
      day: (known) => dayOf([cards(1, known ? 1 : 0), lesson(7, 6)]),
    });
    await user.click(await screen.findByRole("button", { name: "I know it" }));
    await title(DONE);
    expect(lastFinished()?.index).toBe(1);
    await user.keyboard("z");
    expect(await screen.findByText("de fiets")).toBeVisible();
  });

  it("a mark that was not saved says so, and the card is there again", async () => {
    const { user, services } = await first();
    services.keepKnown = () => async () => {
      throw new Error("");
    };
    await user.click(await screen.findByRole("button", { name: "I know it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The word could not be marked as known. Try again.",
    );
    expect(screen.getByText("de fiets")).toBeVisible();
  });

  it("does not turn the card, and is there on its answer too", async () => {
    const { user } = await first();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "I know it" })).toBeVisible();
    expect(document.querySelectorAll("[data-rate]")).toHaveLength(4);
  });
});

describe("Review with more words", () => {
  it.each([
    ["new", "today", "moreNewCards", undefined, "new"],
    ["due", "today", "moreDueCards", undefined, "due"],
    ["met", "today", "metCards", "today", "new"],
    ["met", "words", "metCards", "practice", "new"],
  ] as const)("?more=%s from %s asks the words of %s", async (more, from, ask, place, kind) => {
    const words = vi.fn<(place?: string) => Promise<number[]>>(async () => [3, 4]);
    const { services } = await run({
      at: `/review?more=${more}&from=${from}`,
      more: { [ask]: words },
    });
    await waitFor(() =>
      expect(services.reviewQueue).toHaveBeenCalledWith({ kind, count: 2, ids: [3, 4] }),
    );
    expect(words).toHaveBeenCalledOnce();
    if (place) expect(words).toHaveBeenCalledWith(place);
  });
});

describe("the flashcards were all there was today", () => {
  const day = (done: number) => dayOf([cards(2, done)], { spentMinutes: 4 });

  it("is the end of the day, with its flashcards and minutes", async () => {
    const { user } = await run({ day });
    await answerAll(user, 2);
    expect(await title("Done for today")).toHaveFocus();
    expect(number("flashcards")).toHaveTextContent("2");
    expect(number("minutes")).toHaveTextContent("4");
    // No lesson, no number of it.
    expect(screen.queryByText("exercises")).toBeNull();
    expect(link("Back to Today")).toBeVisible();
    expect(await screen.findByRole("link", { name: /^(Continue|Start) reading/ })).toHaveClass(
      "k-btn--primary",
    );
    expect(screen.queryByText(/Tomorrow:/)).toBeNull();
  });

  it("in the first week says what comes back tomorrow", async () => {
    const { user } = await run({
      day,
      more: { firstWeek: async () => true, tomorrowDue: async () => ({ items: 10 }) },
    });
    await answerAll(user, 2);
    expect(await screen.findByText("Tomorrow: 10 words come back.")).toBeVisible();
  });

  it("in the first week has Change my level under the buttons (191)", async () => {
    const { user } = await run({ day, more: { firstWeek: async () => true } });
    await answerAll(user, 2);
    await title("Done for today");
    const row = await screen.findByRole("link", { name: "Change my level" });
    const to = new URL(row.getAttribute("href")!, "http://x");
    expect([to.pathname, to.search, to.hash]).toEqual([
      "/settings",
      "?section=words",
      "#starter-h",
    ]);
    const back = link("Back to Today")!;
    expect(back.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.closest(".k-btn")).toBeNull();
  });

  it("after the first week has no Change my level", async () => {
    const { user } = await run({ day });
    await answerAll(user, 2);
    await title("Done for today");
    expect(link("Change my level")).toBeNull();
  });

  it("the line for tomorrow has its room before it is read", async () => {
    let give = () => {};
    const tomorrowDue = async () => {
      await new Promise<void>((r) => (give = r));
      return { items: 10 };
    };
    const { user } = await run({ day, more: { firstWeek: async () => true, tomorrowDue } });
    await answerAll(user, 2);
    await title("Done for today");
    await waitFor(() => expect(document.querySelector(".ld-room")).not.toBeNull());
    expect(screen.queryByText(/Tomorrow:/, { ignore: "[aria-hidden]" })).toBeNull();
    await act(async () => give());
    expect(await screen.findByText(/Tomorrow:/, { ignore: "[aria-hidden]" })).toBeVisible();
    expect(document.querySelector(".ld-room")).toBeNull();
  });

  it("without a text to read Back to Today is the filled one", async () => {
    const { user } = await run({ day, more: { listTexts: async () => [] } });
    await answerAll(user, 2);
    await title("Done for today");
    await waitFor(() => expect(link(/^Back to Today/)).toHaveClass("k-btn--primary"));
  });
});

describe("the first day (its words, as in the mock)", () => {
  const WORDS = [
    { key: "stad", word: "de stad", gloss: "city" },
    { key: "helpen", word: "helpen", gloss: "to help" },
    { key: "park", word: "het park", gloss: "park" },
  ];
  const day = (done: number) => dayOf([cards(2, done)], { spentMinutes: 4 });
  const first = (n: number): Partial<AppServices> => ({
    firstDayWords: async () => WORDS.slice(0, n),
    firstWeek: async () => true,
    tomorrowDue: async () => ({ items: n }),
  });
  const words = () => [...document.querySelectorAll(".ld-first li")].map((li) => li.textContent);

  it("ends with its words, the line of the day and what comes back tomorrow", async () => {
    const { user } = await run({ day, more: first(3) });
    await answerAll(user, 2);
    expect(await title("Your first 3 words")).toHaveFocus();
    expect(words()).toEqual(["de stad city", "helpen to help", "het park park"]);
    expect(screen.getByText("de stad")).toHaveAttribute("lang", "nl");
    expect(screen.getByText("Done for today, 4 minutes")).toBeVisible();
    expect(await screen.findByText("Tomorrow: 3 words come back.")).toBeVisible();
    // The words stand in the place of the numbers.
    expect(document.querySelector(".ld-nums")).toBeNull();
    expect(await screen.findByRole("link", { name: /^(Continue|Start) reading/ })).toHaveClass(
      "k-btn--primary",
    );
    expect(document.querySelectorAll(".k-btn--primary")).toHaveLength(1);
  });

  it("a reload shows the same words", async () => {
    await run({ n: 0, day: () => day(2), more: first(3) });
    await title("Your first 3 words");
    expect(words()).toHaveLength(3);
  });

  it("one word is one word", async () => {
    const { user } = await run({
      ...{ n: 1, more: first(1) },
      day: (done) => dayOf([cards(1, done)], { spentMinutes: 1 }),
    });
    await answerAll(user, 1);
    await title("Your first word");
    expect(screen.getByText("Done for today, 1 minute")).toBeVisible();
  });

  it.each([
    ["every word was known", async () => []],
    ["it is the second day", async () => null],
    [
      "the words can't be read",
      async () => {
        throw new Error("no");
      },
    ],
  ])("when %s it ends as other days do", async (_, firstDayWords) => {
    const { user } = await run({ day, more: { firstDayWords } });
    await answerAll(user, 2);
    await title("Done for today");
    expect(number("flashcards")).toHaveTextContent("2");
    expect(words()).toEqual([]);
  });

  it("the end does not come before its words are read", async () => {
    let give = () => {};
    const firstDayWords = async () => {
      await new Promise<void>((r) => (give = r));
      return WORDS;
    };
    const { user } = await run({ day, more: { ...first(3), firstDayWords } });
    await answerAll(user, 2);
    await act(() => new Promise<void>((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("heading", { name: /Done for today|Your first/ })).toBeNull();
    await act(async () => give());
    await title("Your first 3 words");
  });

  it("ends with Change my level too", async () => {
    const { user } = await run({ day, more: first(3) });
    await answerAll(user, 2);
    await title("Your first 3 words");
    expect(await screen.findByRole("link", { name: "Change my level" })).toBeVisible();
  });

  it("a part of the day that is not the last asks for no words", async () => {
    const firstDayWords = vi.fn(async () => WORDS);
    const { user } = await run({ more: { firstDayWords, firstWeek: async () => true } });
    await answerAll(user, 2);
    await title(DONE);
    expect(firstDayWords).not.toHaveBeenCalled();
    expect(link("Change my level")).toBeNull();
  });
});

describe("with rounds", () => {
  it("asks Review for the cards of the open round", async () => {
    const { services } = await run();
    await screen.findByRole("button", { name: /Show answer/ });
    expect(services.reviewQueue).toHaveBeenLastCalledWith(undefined, undefined, { today: true });
  });

  it("after a round's cards says what its lesson holds", async () => {
    const day = (done: number) =>
      dayOf([cards(2, done, 1), lesson(4, 0, 0, 1), cards(20, 0, 2), lesson(3, 6, 0, 2)]);
    const { user } = await run({ day });
    await answerAll(user, 2);
    expect(await title("2 flashcards are done")).toBeVisible();
    expect(link(/^Lesson/)).toHaveTextContent("4 sentences, about 3 minutes");
    expect(lastFinished()?.index).toBe(1);
    expect(document.querySelectorAll(".td-beam-seg")).toHaveLength(2);
  });

  it("a missed card that waits keeps the title of the round", async () => {
    const day = (done: number) =>
      dayOf([cards(2, done, 1), lesson(4, 0, 0, 1), cards(20, 0, 2), lesson(3, 6, 0, 2)]);
    const { user } = await run({ day, waiting: 3 });
    await answerAll(user, 2);
    expect(await title("2 flashcards are done")).toBeVisible();
    expect(
      screen.getByText("3 cards you missed come back with your next flashcards."),
    ).toBeVisible();
    expect(screen.queryByText("Almost done")).toBeNull();
  });

  it("the row of the next part has its numbers in its line only", async () => {
    const day = (done: number) => dayOf([cards(2, done, 1), cards(20, 0, 2), lesson(3, 6, 0, 2)]);
    const { user } = await run({ day });
    await answerAll(user, 2);
    await title("2 flashcards are done");
    expect(link(/^Flashcards/)).toHaveTextContent(
      /^Flashcards 20 flashcards, 3 sentences and 6 grammar exercises/,
    );
    expect(document.querySelector(".ld-next .k-slip-n")).toBeNull();
  });

  it("cards that came meanwhile are next, and Continue asks them", async () => {
    let came = false;
    const day = (done: number) => dayOf([cards(2, done, 1), cards(1, 0, 2)]);
    const base = await run({ day });
    const { reviewQueue } = base.services;
    const full = await mock().reviewQueue();
    base.services.reviewQueue = async (...a) =>
      came ? { ...full, cards: full.cards.slice(2, 3), remaining: 1 } : reviewQueue(...a);
    await answerAll(base.user, 2);
    expect(await title("2 flashcards are done")).toBeVisible();
    expect(link(/^Flashcards/)).toHaveTextContent("1 flashcard, about 1 minute");
    came = true;
    await rests();
    await base.user.click(link(/^Continue/)!);
    expect(await screen.findByRole("button", { name: /Show answer/ })).toBeVisible();
  });
});

it("Review opened from Words ends on its own end", async () => {
  const { user, services } = await run({ at: "/review?from=words" });
  await answerAll(user, 2);
  expect(await title("Your review is done")).toBeVisible();
  expect(link(/^Back to Words/)).toHaveClass("k-btn--primary");
  // Today offers new words here, so they are the one other way.
  expect(await screen.findByRole("link", { name: "Continue with new words" })).toBeVisible();
  expect(link("Continue with words you are learning")).toBeNull();
  expect(vi.mocked(services.reviewQueue).mock.calls.every((c) => c[2] === undefined)).toBe(true);
});

describe("words that only the server can explain, without internet", () => {
  /** The notice about `n` words, with its button. */
  const notice = async (n: string) => {
    expect(await screen.findByText(`We could not get the English of ${n}.`)).toBeVisible();
    expect(screen.getByText("Check your connection, then try again.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  };

  it("only such words: Review says it, and reads again when the learner asks", async () => {
    const { user, services } = await run({
      ...{ n: 0, waits: 2 },
      day: () => dayOf([cards(2), lesson(7, 6)]),
    });
    await notice("2 words");
    expect(screen.queryByText(/No cards are due/)).toBeNull();
    expect(link(/^Continue$/)).toBeNull();
    const before = vi.mocked(services.reviewQueue).mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(vi.mocked(services.reviewQueue).mock.calls.length).toBeGreaterThan(before),
    );
  });

  it("one is left after two answers: no Continue to flashcards that are not there", async () => {
    const { user, history } = await run({
      waits: 1,
      day: (done) => dayOf([cards(3, done), lesson(7, 6)]),
    });
    await answerAll(user, 2);
    // The day still counts the word, and the title does not.
    expect(await title("2 flashcards are done")).toBeVisible();
    await notice("1 word");
    expect(link(/^Continue/)).toBeNull();
    expect(link(/^Flashcards/)).toBeNull();
    await rests();
    await user.click(screen.getByRole("link", { name: /Back to Today/ }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("and the lesson stays open once the day goes past such a word", async () => {
    const { user, history } = await run({ waits: 1 });
    await answerAll(user, 2);
    await title("2 flashcards are done");
    await notice("1 word");
    expect(link(/^Lesson/)).toHaveTextContent("7 sentences and 6 grammar exercises");
    await rests();
    await user.click(link(/^Continue/)!);
    expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
    expect(history.location.pathname).toBe("/lesson");
  });

  it("one flashcard is done, and three words wait", async () => {
    const { user } = await run({ n: 1, waits: 3 });
    await answerAll(user, 1);
    expect(await title("1 flashcard is done")).toBeVisible();
    await notice("3 words");
  });

  it("with rounds the title has the number of the last round with an answer", async () => {
    const day = (done: number) =>
      dayOf([cards(5, 5, 1), lesson(3, 0, 3, 1), cards(3, done, 2), lesson(3, 0, 0, 2)]);
    const { user } = await run({ waits: 1, day });
    await answerAll(user, 2);
    expect(await title("2 flashcards are done")).toBeVisible();
  });

  it("at the end of the whole day the title stays, with the same notice", async () => {
    const { user } = await run({ waits: 1, day: (done) => dayOf([cards(2, done)]) });
    await answerAll(user, 2);
    expect(await title("Done for today")).toBeVisible();
    await notice("1 word");
  });
});
