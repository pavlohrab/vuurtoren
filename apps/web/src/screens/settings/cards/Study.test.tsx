import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import { closeAll, todaySetup } from "../../../services/todayTestKit.js";
import type { AppServices } from "../../../services/types.js";

/** Cards and new words over the demo services. */
function page({
  mode = "native",
  ...over
}: Partial<AppServices> & { mode?: "native" | "connected" } = {}) {
  const base = createMockServices({ latencyMs: 0, native: mode === "native" });
  const services = { ...base, ...over };
  const history = createMemoryHistory({ initialEntries: ["/settings?section=words"] });
  render(<App services={services} history={history} />);
  return { base, user: userEvent.setup() };
}

describe("Cards and new words, as it is", () => {
  it("C1 says how many cards each deck has and how many are due", async () => {
    page();
    const table = await screen.findByRole("table", { name: "Decks" });
    expect(table).toHaveTextContent(/\d+, with \d+ due/);
  });

  it("C7 the English → Dutch cards are off at first and save their own field", async () => {
    const save = vi.fn(async () => {});
    const { user } = page({ saveSettings: save });
    const box = await screen.findByRole("switch", { name: "English → Dutch cards" });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(save).toHaveBeenCalledWith({ reverseCards: true });
  });
});

const days = () => screen.findByRole("switch", { name: "Days in a row" });
const fails = async () => {
  throw new Error("The disk is full.");
};
/** `practiced` of the known words are known by their answers, with a card still in learning. */
const counts = async (
  known: number,
  learning: number,
  due: number,
  practiced = 0,
  over: Parameters<typeof page>[0] = {},
) => {
  const base = createMockServices({ latencyMs: 0 });
  const [entry] = await base.words({ limit: 1 });
  const rows = Array.from({ length: known + learning }, (_, i) => ({
    ...entry!,
    key: `w${i}`,
    lemma: `w${i}`,
    state: i < known - practiced ? ("known" as const) : ("learning" as const),
  }));
  const [deck] = await base.nativeDecks();
  const overview = await base.reviewOverview();
  return page({
    words: async (o) =>
      rows.filter(
        (r) => (!o?.keys || o.keys.includes(r.key)) && (!o?.state || r.state === o.state),
      ),
    wordRungs: async () =>
      rows
        .slice(0, known)
        .map((r) => ({ key: r.key, rank: null, credit: 1 as const, use: false, pKnown: r.pKnown })),
    // The decks can have more that is due than the day gets.
    nativeDecks: async () => [{ ...deck!, due: due + 80 }],
    reviewOverview: async () => ({ ...overview, native: true, due: due - 1, waiting: 1 }),
    ...over,
  });
};

describe("Cards and new words, in the new look", () => {
  it("C1 says where the cards are, and how many words and due cards", async () => {
    await counts(1953, 419, 22);
    expect(
      await screen.findByRole("heading", { name: "Your cards are in Vuurtoren" }),
    ).toBeVisible();
    expect(
      await screen.findByText("You know 1,953 words and are learning 419. 22 cards are due today."),
    ).toBeVisible();
  });

  it("C1 counts a word known by your answers as known, as Words and Progress do", async () => {
    await counts(30, 12, 5, 10);
    expect(
      await screen.findByText("You know 30 words and are learning 12. 5 cards are due today."),
    ).toBeVisible();
  });

  it("K1 with words in Anki a word known by your answers is known too", async () => {
    const synced = createMockServices({ latencyMs: 0, native: false, synced: true });
    const summary = { ...(await synced.learnerSummary()), known: 20, learning: 22 };
    const { user } = await counts(30, 12, 5, 10, {
      mode: "connected",
      learnerSummary: async () => summary,
      syncAnki: async () => summary,
    });
    expect(await screen.findByText(/^Last synced .*: 30 known, 12 learning\.$/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Sync from Anki" }));
    expect(await screen.findByText(/^Synced\. 30 words known, 12 in progress,/)).toBeVisible();
  });

  it("C1 does not count what the line does not say", async () => {
    const wordsToDecide = vi.fn(async () => []);
    const dueWords = vi.fn(async () => []);
    await counts(3, 2, 1, 0, { wordsToDecide, dueWords });
    await screen.findByText(/^You know 3 words and are learning 2\./);
    expect(wordsToDecide).not.toHaveBeenCalled();
    expect(dueWords).not.toHaveBeenCalled();
  });

  it("C1 counts one of each as one", async () => {
    await counts(1, 1, 1);
    expect(
      await screen.findByText("You know 1 word and are learning 1. 1 card is due today."),
    ).toBeVisible();
  });

  it("C2 the language is one line", async () => {
    page();
    expect(await screen.findByText("Language you are learning")).toBeVisible();
    expect(screen.getByText("Nederlands").closest(".k-setting")).toHaveTextContent(
      "Nederlands (Dutch)",
    );
    expect(screen.queryByRole("radio", { name: /Nederlands/ })).toBeNull();
    expect(screen.queryByText(/More languages coming soon/)).toBeNull();
  });

  it("is in the order of the mock, with the schedule folded away", async () => {
    page();
    await screen.findByRole("table", { name: "Decks", hidden: true });
    const order = [
      "Your cards are in Vuurtoren",
      "Language you are learning",
      "Minutes a day, at most",
      "Days in a row",
      "Lesson size",
      "How your cards are scheduled",
      "Where new words go",
    ].map((t) => screen.getByText(t));
    for (let i = 1; i < order.length; i++)
      expect(order[i - 1]!.compareDocumentPosition(order[i]!)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    const fold = screen.getByText("How your cards are scheduled").closest("details")!;
    expect(fold).not.toHaveAttribute("open");
    for (const t of ["Review days", "English → Dutch cards", "Tuned to you"])
      expect(fold).toContainElement(screen.getByText(t));
    expect(fold).toContainElement(screen.getByRole("table", { name: "Decks", hidden: true }));
  });

  it("Days in a row saves, and is on for a new person", async () => {
    const save = vi.fn(async () => {});
    const { user } = page({ saveSettings: save });
    const s = await days();
    expect(s).toBeChecked();
    await user.click(s);
    await waitFor(() => expect(save.mock.calls).toEqual([[{ daysInARow: false }]]));
  });

  it("two quick changes are both saved, and the last one shows", async () => {
    const saved: unknown[] = [];
    const base = createMockServices({ latencyMs: 0 });
    const { user } = page({
      getSettings: base.getSettings,
      saveSettings: async (p) => {
        saved.push(p);
        await base.saveSettings(p);
      },
    });
    const s = await days();
    await user.click(s);
    await user.click(s);
    await waitFor(() => expect(saved).toEqual([{ daysInARow: false }, { daysInARow: true }]));
    expect(s).toBeChecked();
  });

  it.each([
    ["Days in a row", () => days()],
    ["Lesson size", () => screen.findByRole("radio", { name: "15" })],
  ])("shows the true value when a save fails: %s", async (_, control) => {
    const { user } = page({ saveSettings: fails });
    const c = (await control()) as HTMLInputElement;
    const was = c.checked;
    await user.click(c);
    expect(await screen.findByText(/^Not saved:/)).toBeVisible();
    expect(c.checked).toBe(was);
  });

  it("Lesson size has four values and saves the one chosen", async () => {
    const save = vi.fn(async () => {});
    const { user } = page({ saveSettings: save });
    const group = await screen.findByRole("radiogroup", { name: "Lesson size" });
    expect([...group.querySelectorAll("label")].map((l) => l.textContent)).toEqual([
      "5",
      "10",
      "15",
      "20",
    ]);
    expect(screen.getByRole("radio", { name: "10" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "15" }));
    await waitFor(() => expect(save.mock.calls).toEqual([[{ lessonSize: 15 }]]));
  });

  it("K10 with words in Anki: no minutes, lesson size or schedule, but Days in a row", async () => {
    page({ mode: "connected" });
    expect(await days()).toBeVisible();
    expect(screen.getByText("Language you are learning")).toBeVisible();
    for (const t of [
      "Your cards are in Vuurtoren",
      "Minutes a day, at most",
      "Lesson size",
      "How your cards are scheduled",
    ])
      expect(screen.queryByText(t)).toBeNull();
  });

  it("K10 before the profile is known none of it shows", async () => {
    page({ languageProfile: () => new Promise<never>(() => {}) });
    await screen.findByRole("heading", { level: 1, name: "Cards and new words" });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    for (const t of ["Days in a row", "Lesson size", "Language you are learning"])
      expect(screen.queryByText(t)).toBeNull();
  });
});

describe("what the two settings do, through the services", () => {
  afterEach(() => closeAll());

  it("Days in a row off: Today and Progress get no run of days", async () => {
    const { services } = await todaySetup();
    expect(await services.todayHistory()).toHaveProperty("current");
    await services.saveSettings({ daysInARow: false });
    expect(await services.todayHistory()).not.toHaveProperty("current");
  });

  it("Lesson size: the day counts lessons of the size chosen", async () => {
    const { services } = await todaySetup();
    await services.saveSettings({ lessonSize: 15 });
    expect((await services.todayCounts()).size).toBe(15);
  });
});

describe("Mix flashcards and exercises", () => {
  const mix = () => screen.findByRole("switch", { name: "Mix flashcards and exercises" });

  it("is off at first, stands under the lesson size, and saves its own field", async () => {
    const { base, user } = page();
    const box = await mix();
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(
      "After about 20 flashcards you do a few exercises, and then the next flashcards.",
    );
    const size = document.querySelector('[data-setting="lessonSize"]')!;
    expect(size.nextElementSibling).toBe(box.closest("[data-setting]"));
    await user.click(box);
    await waitFor(async () => expect((await base.getSettings()).mixRounds).toBe(true));
    expect(box).toBeChecked();
    // The same day, now in rounds.
    expect((await base.today())!.parts[0]).toMatchObject({ round: 1 });
  });

  it("a save that fails says so and puts it back", async () => {
    const { user } = page({ saveSettings: fails });
    const box = await mix();
    await user.click(box);
    expect(await screen.findByText(/The disk is full/)).toBeVisible();
    await waitFor(() => expect(box).not.toBeChecked());
  });

  it("is not there with words in Anki, which have no list for the day", async () => {
    page({ mode: "connected" });
    await days();
    expect(screen.queryByRole("switch", { name: "Mix flashcards and exercises" })).toBeNull();
  });
});
