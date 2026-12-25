import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { InspectorEntry, Rung } from "@app/core";
import { describe, expect, it } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { YourCardTab } from "./YourCardTab.js";

const DAY = 86_400_000;
const LEARNING = {
  lemma: "wonen",
  key: "wonen",
  state: "learning",
  pKnown: 0.72,
  decks: ["Dutch::Core 2k"],
  inAnki: true,
  anki: {
    status: "review",
    native: true,
    since: Date.now() - 20 * DAY,
    reviews: Array.from({ length: 10 }, (_, i) => ({
      at: Date.now() - (i + 1) * DAY,
      rating: 3,
      interval: "6d",
    })),
  },
} as unknown as InspectorEntry;

function show(
  entry: InspectorEntry,
  rung: Rung = 2,
  { stage = 1, stages = 4, next = "wonen" } = {},
) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    creditRung: async () => rung,
    practiceLadder: async () => ({ stages, at: [], newThisWeek: [], stage }),
    nextReviews: async () => ({ [next]: Date.now() + 3 * DAY }),
  };
  return render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <YourCardTab entry={entry} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
}

describe("the Your card tab", () => {
  it("says the recall, the decks, ten reviews, the next review and the days", async () => {
    const { container } = show(LEARNING);
    expect(screen.getByText("Remembered 72% of the time, in your decks: Core 2k")).toBeVisible();
    expect(screen.getAllByRole("listitem").filter((li) => li.closest(".wc-reviews"))).toHaveLength(
      10,
    );
    expect(screen.getAllByText("6 days")).toHaveLength(10);
    expect(await screen.findByText("Next review in 3 days. Learning for 20 days.")).toBeVisible();
    expect(container.textContent).not.toContain("·");
  });

  it("shows what the learner's card said beside our words, as text", () => {
    const further = { before: [], after: [], texts: ["my place", "<i>van oma</i>"] };
    show({ ...LEARNING, anki: { ...LEARNING.anki, further } });
    expect(screen.getByText("my place")).toBeVisible();
    expect(screen.getByText("<i>van oma</i>")).toBeVisible();
  });

  it("shows it on a card without reviews too", () => {
    const further = { before: [], after: [], texts: ["van oma"] };
    const known = { status: "review", native: true, markedKnown: true, further };
    show({ ...LEARNING, state: "known", anki: known } as unknown as InspectorEntry);
    expect(screen.getByText(/as known/)).toBeVisible();
    expect(screen.getByText("van oma")).toBeVisible();
  });

  it("the step is the one that Progress shows", async () => {
    show(LEARNING, 2);
    expect(await screen.findByText("Next you write it yourself.")).toBeVisible();
    for (const [name, done] of [
      ["Understand", true],
      ["Build", true],
      ["Write", false],
      ["Use", false],
    ] as const)
      expect(screen.getByText(name).closest("li")!.hasAttribute("data-on")).toBe(done);
  });

  it("marks Use once the word was used right, and does not ask for it again", async () => {
    show(LEARNING, 3, { stage: 4 });
    const use = (await screen.findByText("Use")).closest("li")!;
    expect(use).toHaveAttribute("data-on");
    expect(use).toHaveTextContent("Use, done");
    expect(screen.queryByText(/Next you/)).toBeNull();
  });

  it("after Use the next step is the first one not done", async () => {
    show(LEARNING, 2, { stage: 4 });
    expect(await screen.findByText("Next you write it yourself.")).toBeVisible();
  });

  it("the next review is the one of the meaning's key", async () => {
    const meaning = { ...LEARNING, key: "wonen~to live" };
    show(meaning, 2, { next: "wonen~to live" });
    expect(await screen.findByText(/Next review in 3 days\./)).toBeVisible();
  });

  it("of twelve reviews shows the ten newest, newest first", () => {
    const reviews = Array.from({ length: 12 }, (_, i) => ({
      at: Date.now() - (i + 1) * DAY,
      rating: 3 as const,
      interval: `${i + 2}d`,
    }));
    const { container } = show({ ...LEARNING, anki: { ...LEARNING.anki, reviews } });
    expect(
      [...container.querySelectorAll(".wc-reviews li span:last-child")].map((s) => s.textContent),
    ).toEqual(Array.from({ length: 10 }, (_, i) => `${i + 2} days`));
  });

  it("a new card says that it has no reviews yet", () => {
    const added = {
      ...LEARNING,
      state: "unknown",
      anki: { status: "new", native: true },
    } as unknown as InspectorEntry;
    show(added, 0);
    expect(screen.getByText("This word has no reviews yet.")).toBeVisible();
    expect(screen.queryByText(/In your decks/)).toBeNull();
    expect(screen.queryByText(/once you learn/)).toBeNull();
  });

  it("with no deck and no Anki says why, as the foot does", () => {
    const away = {
      ...LEARNING,
      state: "unknown",
      decks: [],
      inAnki: false,
      anki: { status: "unavailable", detail: "Anki is not reachable." },
    } as unknown as InspectorEntry;
    const { container } = show(away, 0);
    expect(container.querySelector(".wc-yours")!.textContent).toBe("Anki is not reachable.");
  });

  it("the three one-sentence states", () => {
    const bare = { ...LEARNING, decks: [], inAnki: false };
    const fresh = { ...bare, state: "unknown", anki: { status: "absent", native: true } };
    const known = {
      ...bare,
      state: "known",
      anki: { status: "absent", native: true, markedKnown: true },
    };
    const withCard = {
      ...bare,
      state: "known",
      anki: { status: "review", native: true, knownByYou: true },
    };
    const ignored = { ...bare, state: "ignored", anki: LEARNING.anki };
    const otherMeaning = {
      ...fresh,
      key: "wonen~couch",
      meaning: { gloss: "couch", wordKey: "wonen" },
      senseCards: [{ gloss: "bench", key: "wonen", state: "learning", anki: { noteIds: [1] } }],
    };
    for (const [entry, text] of [
      [
        otherMeaning,
        "You have a card for wonen with another meaning. This meaning has no reviews yet.",
      ],
      [fresh, "Your recall and reviews show here once you learn wonen."],
      [known, "You marked wonen as known. Press Learn it again to practice it again."],
      [withCard, "You marked wonen as known. Press Learn it again to practice it again."],
      [ignored, "Ignored words have no reviews."],
    ] as const) {
      const { container, unmount } = show(entry as InspectorEntry, 0);
      expect(container).toHaveTextContent(text);
      expect(container.querySelector(".wc-yours")!.textContent).toBe(text);
      unmount();
    }
  });

  it("a word with cards in Anki and no reviews says so, and meanings studied are named", () => {
    const anki = { ...LEARNING, state: "known", anki: { status: "review" } } as InspectorEntry;
    const { unmount } = show(anki);
    expect(screen.getByText("This word has no reviews yet.")).toBeVisible();
    expect(screen.queryByText(/once you learn/)).toBeNull();
    unmount();
    show({
      ...LEARNING,
      state: "unknown",
      decks: [],
      inAnki: false,
      anki: { status: "absent", native: true },
      studiedMeanings: [{ key: "wonen~to live", gloss: "to live", state: "learning" }],
    } as unknown as InspectorEntry);
    expect(screen.getByText("to live")).toBeVisible();
    expect(screen.queryByText(/once you learn/)).toBeNull();
  });
});
