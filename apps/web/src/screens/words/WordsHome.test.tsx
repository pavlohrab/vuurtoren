import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

// jsdom has no Element.animate, which the thrown sort card plays: a stand-in that does nothing.
beforeEach(() => {
  Element.prototype.animate = () =>
    ({ cancel() {}, finish() {}, onfinish: null, oncancel: null }) as unknown as Animation;
});
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate;
});

// jsdom has no wide window: these are the phone's Words.
function setup(url: string, patch: Partial<AppServices> = {}) {
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, native: true }),
    ...patch,
  };
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

const ring = () => screen.findByRole("link", { name: /^Your level/ });

describe("Words on a phone", () => {
  it("is the day's cards and the level ring only", async () => {
    setup("/words");
    expect(await screen.findByRole("link", { name: "Start" })).toBeVisible();
    expect(await ring()).toBeVisible();
    expect(screen.queryByRole("radio", { name: /^Learning/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /^Known/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "All words →" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Your words" })).toBeNull();
  });

  it("counts cards, with what is to repeat and what is new, and never says review", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    setup("/words", {
      reviewOverview: async () => ({
        ...(await base.reviewOverview()),
        due: 0,
        fresh: 10,
        waiting: 0,
        tomorrow: 3,
      }),
    });
    expect(await screen.findByText("10 cards")).toBeVisible();
    expect(screen.getByText("0 to repeat · 10 new")).toBeVisible();
    expect(screen.getByText("3 cards tomorrow")).toBeVisible();
    expect(document.body).not.toHaveTextContent(/review/i);
  });

  it("the ring says how many words were met while reading, when there are some", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    const some = (await base.wordsToDecide({ limit: 3 })).slice(0, 3);
    expect(some).toHaveLength(3);
    setup("/words", { wordsToDecide: async () => some });
    await waitFor(async () => expect(await ring()).toHaveTextContent("3 met while reading"));
  });

  it("the ring has no met-while-reading line without such words", async () => {
    setup("/words", { wordsToDecide: async () => [] });
    const link = await ring();
    await waitFor(() => expect(link).toHaveTextContent(/of [\d,]+ words/));
    expect(link).not.toHaveTextContent(/met while reading/);
  });

  it("the ring opens Check your level on its level, even with words met while reading", async () => {
    const { history, user } = setup("/words");
    await user.click(await ring());
    await waitFor(() => expect(history.location.search).toMatch(/pile=level/));
    const level = await screen.findByRole("radio", {
      name: /^(A1|A2|B1|B2) [\d,]+ to [\d,]+$/,
      checked: true,
    });
    // The other sets stay.
    const chips = screen.getByRole("radiogroup", { name: "Which words" });
    for (const name of ["Met while reading", "Learning", "New"])
      expect(within(chips).getByRole("radio", { name })).not.toBeChecked();
    expect(within(chips).getAllByRole("radio").length).toBeGreaterThan(4);
    expect(level).toBeVisible();
    expect(await screen.findByText(/^[\d,]+ words? to go$/)).toBeInTheDocument();
  });

  it("words left counts the whole level slice, not only the words the app has (Anki)", async () => {
    // Connected to Anki, the learner model holds a few of the slice's words, not all 500.
    const base = createMockServices({ latencyMs: 0, native: true });
    let cards = 0;
    const words: AppServices["words"] = async (opts = {}) => {
      const all = await base.words(opts);
      if (!opts.keys) return all;
      const live = all.filter((w) => w.state !== "known" && w.state !== "ignored").slice(0, 7);
      cards = live.filter((w) => ["unknown", "seen", "learning"].includes(w.state)).length;
      return [...all.filter((w) => w.state === "known"), ...live];
    };
    setup("/words/sort?pile=level:1", { words });
    // The number is the cards that come.
    await screen.findByRole("group", { name: /Swipe right/ });
    expect(cards).toBeLessThanOrEqual(7);
    expect(document.querySelector(".word-stack-count")).toHaveTextContent(`${cards} words to go`);
  });

  it("has no Cards/List switch, and the list layout shows the cards", async () => {
    setup("/words/all?layout=list");
    expect(await screen.findByRole("group", { name: /Swipe right/ })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Show your words as" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("Words while the mode is still loading", () => {
  it("says nothing about Anki or cards until the profile has loaded", async () => {
    setup("/words", { reviewOverview: () => new Promise(() => {}) });
    expect(await ring()).toBeVisible();
    expect(screen.queryByText(/You study your cards in Anki/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Start" })).toBeNull();
  });
});

describe("words left while answers are saved", () => {
  it("stays down after I know it until the saved count comes back, never back up", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    let hold: Promise<void> | null = null;
    let release = () => {};
    const words: AppServices["words"] = async (opts = {}) => {
      if (opts.keys && hold) await hold;
      return base.words(opts);
    };
    const { user } = setup("/words/sort?pile=level:1", { ...base, words });
    const count = () => document.querySelector(".word-stack-count")!.textContent!;
    await screen.findByRole("group", { name: /Swipe right/ });
    const start = Number.parseInt(count(), 10);
    const left = (n: number) => `${n} ${n === 1 ? "word" : "words"} to go`;
    await screen.findByRole("group", { name: /Swipe right/ });
    // The sort buttons take a press 100 ms after the card shows (the arming rule).
    await new Promise((r) => setTimeout(r, 120));
    await user.click(screen.getByRole("button", { name: /I know it/ }));
    expect(await screen.findByText(left(start - 1))).toBeInTheDocument();
    // The next answer saves the first; its count is not back from the store yet. The next card
    // takes a press 300 ms after the answer.
    hold = new Promise((done) => (release = done));
    await new Promise((r) => setTimeout(r, 320));
    await user.click(await screen.findByRole("button", { name: /Keep learning/ }));
    await screen.findByText(/Kept for learning/);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText(left(start - 2))).toBeInTheDocument();
    hold = null;
    release();
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByText(left(start - 2))).toBeInTheDocument();
  });
});
