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

function show(entry: InspectorEntry, rung: Rung = 2) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    creditRung: async () => rung,
    practiceLadder: async () => ({ stages: 4, at: [], newThisWeek: [], stage: 1 }),
    nextReviews: async () => ({ wonen: Date.now() + 3 * DAY }),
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

  it("the three one-sentence states", () => {
    const bare = { ...LEARNING, decks: [], inAnki: false };
    const fresh = { ...bare, state: "unknown", anki: { status: "absent", native: true } };
    const known = {
      ...bare,
      state: "known",
      anki: { status: "absent", native: true, markedKnown: true },
    };
    const ignored = { ...bare, state: "ignored", anki: LEARNING.anki };
    for (const [entry, text] of [
      [fresh, "Your recall and reviews show here once you learn wonen."],
      [known, "You marked wonen as known. Press Learn it again to practice it again."],
      [ignored, "Ignored words have no reviews."],
    ] as const) {
      const { container, unmount } = show(entry as InspectorEntry, 0);
      expect(container).toHaveTextContent(text);
      expect(container.querySelector(".wc-yours")!.textContent).toBe(text);
      unmount();
    }
  });

  it("a word with cards in Anki and no reviews shows its decks, and meanings studied are named", () => {
    const anki = { ...LEARNING, state: "known", anki: { status: "review" } } as InspectorEntry;
    const { unmount } = show(anki);
    expect(screen.getByText("In your decks: Core 2k")).toBeVisible();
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
