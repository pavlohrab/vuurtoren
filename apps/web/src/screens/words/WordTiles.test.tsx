/** The tiles at the top of Words: Review, Learn new words and Words you met while reading. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { Slips } from "../../services/todayTypes.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { clearLesson } from "../practiceReturn.js";

beforeEach(() => layout("phone"));
afterEach(() => {
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const never = () => new Promise<never>(() => undefined);
const slipOf = (...words: string[]) => ({ keys: words, words: words.slice(0, 3) });
const some = (o: Partial<Slips>) => async (): Promise<Slips> => ({
  mistakes: null,
  met: null,
  more: null,
  topics: [],
  ...o,
});
const MET = { ...slipOf("vers", "halen"), textId: "t1", title: "In de winkel" };
const MORE = { ...slipOf("buurman", "meenemen"), usedToday: false };

function open(patch: Partial<AppServices> = {}, native = true) {
  const services = { ...createMockServices({ latencyMs: 0, native }), ...patch } as AppServices;
  const history = createMemoryHistory({ initialEntries: ["/words"] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}
const slow = { timeout: 5000 };
const tile = (name: RegExp) => screen.findByRole("link", { name }, slow);
const LEARN = /^Learn new words/;
const READ = /^Words you met while reading/;

describe.each(["phone", "computer"] as const)("the tiles of Words on a %s", (kind) => {
  beforeEach(() => layout(kind));

  it("are Review, Learn new words and Words you met, each with its number and three words", async () => {
    open({
      reviewOverview: async () => ({ native: true, due: 20, fresh: 0, waiting: 2 }),
    });
    expect(await tile(/^Review 22 \S+/)).toHaveAttribute("href", "/review?from=words");
    expect(await tile(/^Learn new words 10 de buurvrouw, blaffen, langskomen$/)).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/lesson\?/),
    );
    expect(
      await tile(/^Words you met while reading 7 de zus, de gracht, de trein Een dag in Utrecht$/),
    ).toBeVisible();
    const tiles = [...document.querySelectorAll(".wt .k-slip-t")].map((t) => t.textContent);
    expect(tiles).toEqual(["Review", "Learn new words", "Words you met while reading"]);
  });

  it("Review is not there while a person has no flashcard, and comes with the first one", async () => {
    const deck = { name: "Vuurtoren · Woorden 1–500", total: 500, due: 0, suspended: 0 };
    const none = {
      reviewOverview: async () => ({ native: true, due: 0, fresh: 10 }),
      nativeDecks: async () => [{ ...deck, fresh: 500 }] as never,
    };
    open(none);
    await tile(LEARN);
    await waitFor(() => expect(screen.queryByRole("link", { name: /^Review/ })).toBeNull(), slow);
    cleanup();
    open({ ...none, lastReview: async () => ({ cardId: 1, reviewId: "1", at: 1 }) });
    expect(await tile(/^Review 10/)).toBeVisible();
  });

  it("Review is there for someone with a deck of their own that was never answered", async () => {
    open({
      reviewOverview: async () => ({ native: true, due: 0, fresh: 5 }),
      nativeDecks: async () =>
        [{ name: "De Opmaat", total: 90, fresh: 90, due: 0, suspended: 0 }] as never,
    });
    expect(await tile(/^Review 5/)).toBeVisible();
    await tile(LEARN);
    expect(screen.getByRole("link", { name: /^Review 5/ })).toBeVisible();
  });

  it("Learn new words is not there without new words, nor the words you met without any", async () => {
    open({ slips: some({}) });
    await tile(/^Review/);
    await waitFor(() => expect(document.querySelectorAll(".wt .k-slip")).toHaveLength(1), slow);
  });

  it("the page works while they are read, and Review can be pressed", async () => {
    const { history, user } = open({
      slips: never,
      dueWords: never,
      reviewOverview: async () => ({ native: true, due: 22, fresh: 0 }),
    });
    const review = await tile(/^Review 22$/);
    // Their places are there, and they are no links yet. Nothing says that a word was met.
    expect(document.querySelectorAll(".wt .k-slip")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: LEARN })).toBeNull();
    await user.click(review);
    await waitFor(() => expect(history.location.pathname).toBe("/review"));
  });

  it("keeps the room of the tiles that were there on the last visit", async () => {
    open({ slips: some({ met: MET }) });
    await tile(READ);
    await waitFor(() => expect(document.querySelectorAll(".wt .k-slip")).toHaveLength(2), slow);
    cleanup();
    open({ slips: never });
    await tile(/^Review/);
    const waits = [...document.querySelectorAll(".wt .k-slip-t")].map((t) => t.textContent);
    expect(waits).toEqual(["Review", "Words you met while reading"]);
  });

  it.each([
    ["no words were met", null, ["Review", "Learn new words"], { computer: 108, phone: 108 }],
    [
      "words were met",
      MET,
      ["Review", "Learn new words", "Words you met while reading"],
      { computer: 128, phone: 226 },
    ],
  ])(
    "on the first visit keeps the room that Today's answer asks for: %s",
    async (_, met, titles, height) => {
      const slips = vi.fn<AppServices["slips"]>((place) =>
        place === "today" ? some({ met, more: MORE })() : never(),
      );
      const services = createMockServices({ latencyMs: 0, native: true });
      const history = createMemoryHistory({ initialEntries: ["/"] });
      render(<App services={{ ...services, slips }} history={history} />);
      const user = userEvent.setup();
      // Today has its slips.
      await waitFor(() => expect(slips).toHaveResolved(), slow);
      await user.click(screen.getAllByRole("link", { name: "Words" })[0]!);
      await tile(/^Review/);
      const waits = [...document.querySelectorAll(".wt .k-slip-t")].map((t) => t.textContent);
      expect(waits).toEqual(titles);
      expect(document.querySelector<HTMLElement>(".wt > .k-slips")!.style.minHeight).toBe(
        `${height[kind]}px`,
      );
    },
  );

  it("on the first visit in a low window keeps the room of the lower tiles of a computer", async () => {
    const usual = window.matchMedia;
    vi.stubGlobal("matchMedia", (q: string) =>
      q === "(max-height: 800px)" ? { ...usual(q), matches: true } : usual(q),
    );
    open({ slips: never });
    await tile(/^Review/);
    expect(document.querySelector<HTMLElement>(".wt > .k-slips")!.style.minHeight).toBe(
      `${{ computer: 49, phone: 108 }[kind]}px`,
    );
  });

  it("says that they can't be read, with Try again, and keeps Review", async () => {
    let away = true;
    const { user } = open({
      slips: async () => {
        if (away) throw new Error("no");
        return some({ more: MORE })();
      },
    });
    expect(await screen.findByText("The words could not be loaded.", {}, slow)).toBeVisible();
    expect(await tile(/^Review/)).toBeVisible();
    away = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await tile(/^Learn new words 2 buurman, meenemen$/)).toBeVisible();
  });

  it("with words in Anki has only the words you met", async () => {
    open({}, false);
    await tile(READ);
    expect(document.querySelectorAll(".wt .k-slip")).toHaveLength(1);
  });
});

describe("the tiles of Words, pressed", () => {
  it("Review with nothing due has 0 and no words", async () => {
    open({
      reviewOverview: async () => ({ native: true, due: 0, fresh: 0 }),
      dueWords: async () => [],
    });
    expect(await tile(/^Review 0$/)).toHaveAttribute("href", "/review?from=words");
  });

  it("by keyboard: the first Tab stops go Review, Learn new words, Words you met", async () => {
    const { user, history } = open();
    const [review, learn, met] = [await tile(/^Review/), await tile(LEARN), await tile(READ)];
    review.focus();
    await user.tab();
    expect(learn).toHaveFocus();
    await user.tab();
    expect(met).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/lesson"));
    expect(history.location.search).toContain("from=words");
    await screen.findByRole("button", { name: "Close the lesson" }, slow);
  });

  it("the words you met are all asked, also more than a lesson has", async () => {
    const words = Array.from({ length: 23 }, (_, i) => `woord${i}`);
    const start = vi.fn(async () => []);
    const { user } = open(
      { slips: some({ met: { ...MET, ...slipOf(...words) } }), startPractice: start },
      false,
    );
    await user.click(await tile(/^Words you met while reading 23/));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ keys: words, size: 23 })),
    );
  });

  it("the words you met open as flashcards, which lead back to Words", async () => {
    // A demo day has the cards of its words.
    const day = createMockServices({ latencyMs: 0, native: true, day: "normal" });
    const { user, history } = open(day);
    const met = await tile(READ);
    expect(met).toHaveAttribute("href", "/review?more=met&from=words");
    await user.click(met);
    const close = await screen.findByRole("button", { name: "Close Review" }, slow);
    await user.click(close);
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });

  it("with words in Anki the words you met stay a lesson", async () => {
    const { user, history } = open({}, false);
    const met = await tile(READ);
    expect(met).toHaveAttribute("href", expect.stringMatching(/^\/practice\?words=/));
    await user.click(met);
    await user.click(await screen.findByRole("button", { name: "Close the lesson" }, slow));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });

  it("Words asks for its two slips only", async () => {
    const slips = vi.fn(some({ met: MET }));
    open({ slips });
    await tile(READ);
    expect(slips).toHaveBeenCalledWith("practice", expect.objectContaining({ only: "words" }));
    expect(slips).not.toHaveBeenCalledWith(
      "practice",
      expect.not.objectContaining({ only: "words" }),
    );
  });

  it("Learn new words that finds nothing goes back to Words and says so", async () => {
    const { user, history } = open({ moreNewCards: async () => [] });
    await user.click(await tile(LEARN));
    expect(
      await screen.findByText(
        "There is nothing to practice here right now. Choose another exercise.",
        {},
        slow,
      ),
    ).toBeVisible();
    expect(history.location.pathname).toBe("/words");
    // The lesson's entry is gone: Back does not open it again.
    expect(history.location.state.__TSR_index).toBe(0);
  });

  it("no line explains a tile", async () => {
    open();
    await tile(READ);
    const lines = [...document.querySelectorAll(".wt .k-slip-line")].map((l) => l.textContent);
    expect(lines).toEqual(["Een dag in Utrecht"]);
    expect(within(document.body).queryByText(/ cards?( and|$)/)).toBeNull();
  });
});
