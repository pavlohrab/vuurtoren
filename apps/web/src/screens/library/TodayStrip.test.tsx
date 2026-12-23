import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { retryDegraded } from "../../services/degraded.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, TextListItem } from "../../services/types.js";
import { libraryCoverage } from "../Progress.js";
import { shelfRows } from "./shelving.js";
import { countLessonToday } from "../lessonToday.js";
import { reviewMinutes } from "./TodayStrip.js";
import { pagesOf, pickContinue, readingNow, readingState } from "../../textPages.js";

function setup(patch: Partial<AppServices> = {}, opts: { native?: boolean } = {}) {
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, synced: true, ...opts }),
    ...patch,
  };
  const history = createMemoryHistory({ initialEntries: ["/"] });
  render(<App services={services} history={history} />);
  return { services, history };
}

afterEach(() => localStorage.clear());

const text = (over: Partial<TextListItem>): TextListItem => ({
  id: "t",
  title: "T",
  lang: "nl",
  sourceKind: "paste",
  createdAt: 0,
  wordCount: 300,
  analyzed: true,
  lastSegment: 0,
  coverage: 0.9,
  newTypes: 3,
  pages: null,
  ...over,
});

describe("Today helpers", () => {
  it("times the reviews: four cards a minute, at least a minute", () => {
    expect(reviewMinutes(24)).toBe(6);
    expect(reviewMinutes(1)).toBe(1);
  });

  it("continues the text opened last while unfinished, never a finished one; else the next", () => {
    const a = text({ id: "a", coverage: 0.8 });
    const b = text({ id: "b", coverage: 0.95 });
    const c = text({ id: "c", lastSegment: 1, pages: 3 });
    const done = text({ id: "done", lastSegment: 3, pages: 3, finishedAt: 1 });
    // Two books in turn, stopped on the first page of the second: that one.
    const onPage1 = text({ id: "p", place: { segment: 0, char: 420 } });
    expect(readingState(onPage1).kind).toBe("reading");
    expect(pickContinue([c, onPage1], "p")).toEqual({ text: onPage1, started: true });
    expect(pickContinue([a, b, c], "a")).toEqual({ text: a, started: false });
    expect(pickContinue([a, b, c], "done")).toEqual({ text: c, started: true });
    expect(pickContinue([a, b, done], "done")).toEqual({ text: b, started: false });
    expect(pickContinue([a, b], "a")).toEqual({ text: a, started: false });
    expect(pickContinue([done], "done")).toBeNull();
  });

  it("the book read last on another device comes next, unless this one opened a text since", () => {
    const here = text({ id: "here", lastSegment: 1, pages: 4, readAt: 1_000 });
    const there = text({ id: "there", lastSegment: 1, pages: 4, readAt: 5_000 });
    expect(pickContinue([here, there], "here", 2_000)).toEqual({ text: there, started: true });
    expect(pickContinue([here, there], "here", 6_000)).toEqual({ text: here, started: true });
  });

  it("Also reading holds the unfinished books but the one on the Continue card", () => {
    const x = text({ id: "x", lastSegment: 1, pages: 4 });
    const y = text({ id: "y", lastSegment: 2, pages: 4 });
    const texts = [x, y, text({ id: "done", lastSegment: 4, pages: 4, finishedAt: 1 })];
    const shelf = shelfRows(texts, [], "y").find((r) => r.id === "auto:reading")!;
    expect(pickContinue(texts, "y")?.text.id).toBe("y");
    expect(shelf.texts.map((t) => t.id)).toEqual(["x"]);
    expect(readingNow(texts, null).map((t) => t.id)).toEqual(["x", "y"]);
  });

  it("a text part read stays on Also reading after a new text is opened without reading", () => {
    // Read (or scrubbed) at 1,000, then a new text opened at 2,000 and left on its first page.
    const part = text({ id: "part", lastSegment: 3, pages: 4, readAt: 1_000 });
    const fresh = text({ id: "fresh" });
    const texts = [part, fresh];
    expect(pickContinue(texts, "fresh", 2_000)?.text.id).toBe("fresh");
    const shelf = shelfRows(texts, [], "fresh", 2_000).find((r) => r.id === "auto:reading");
    expect(shelf?.texts.map((t) => t.id)).toEqual(["part"]);
  });

  it("counts pages from the reading plan and weights library coverage by length", () => {
    expect(pagesOf({ wordCount: 320, lastSegment: 1, pages: 5 })).toEqual({
      pages: 5,
      page: 2,
      done: 1 / 5,
    });
    expect(pagesOf({ wordCount: 320, lastSegment: 1 })).toEqual({ pages: 3, page: 2, done: 1 / 3 });
    // Read to the last page before seen ranges were recorded.
    expect(readingState({ wordCount: 320, lastSegment: 5, pages: 5, legacySegment: 5 }).kind).toBe(
      "done",
    );
    expect(
      libraryCoverage([
        text({ wordCount: 100, coverage: 1 }),
        text({ wordCount: 300, coverage: 0.8 }),
        text({ coverage: null }),
      ]),
    ).toBeCloseTo(0.85);
    expect(libraryCoverage([text({ coverage: null })])).toBeNull();
  });
});

describe("Today: the Today strip", () => {
  it("opens on Today with the text to continue, what is due, and one primary action", async () => {
    setup();
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    const today = await screen.findByRole("region", { name: "Today" });
    const go = await within(today).findByRole("link", { name: /^(Continue|Start reading)/ });
    expect(go).toHaveAttribute("href", expect.stringMatching(/^\/read\//));
    // The day's learning, a row of its own under the book. Connected to Anki: only exercises.
    const row = await within(today).findByRole("group", { name: "Today" });
    expect(
      await within(row).findByRole("link", { name: /^\d+ exercises? today$/ }),
    ).toHaveAttribute("href", "/practice?from=today");
    expect(within(row).queryByText(/Review/)).toBeNull();
    expect(document.querySelectorAll("#content .k-btn--primary")).toHaveLength(1);
    // The stories at the learner's level, then the learner's own texts, are in Library.
    await userEvent.click(screen.getByRole("link", { name: "Library" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Stories for you" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Your texts" })).toBeVisible();
  });

  it("shows the book to continue before the reading plans are made", async () => {
    // The plans (coverage, levels) never come: the card needs only titles and page counts.
    const book = text({ id: "b", title: "Het boek", lastSegment: 2, pages: 5 });
    localStorage.setItem("vuurtoren-last-text", "b");
    setup({
      listTexts: (opts) =>
        opts?.quick ? Promise.resolve([{ ...book, coverage: null }]) : new Promise(() => {}),
    });
    const today = await screen.findByRole("region", { name: "Today" });
    expect(await within(today).findByText("Continue reading")).toBeVisible();
    expect(within(today).getByText("2 min left")).toBeVisible();
  });

  it("shows the text opened last, not started yet, before the reading plans are made", async () => {
    const opened = text({ id: "o", title: "Net geopend", pages: 2 });
    localStorage.setItem("vuurtoren-last-text", "o");
    setup({
      listTexts: (opts) =>
        opts?.quick ? Promise.resolve([{ ...opened, coverage: null }]) : new Promise(() => {}),
    });
    const today = await screen.findByRole("region", { name: "Today" });
    expect(await within(today).findByText("Next to read")).toBeVisible();
    expect(within(today).getByText("3 min")).toBeVisible();
  });

  it("waits for the plans when the text to start is the one the learner knows best", async () => {
    let answer: (texts: TextListItem[]) => void = () => {};
    const full = new Promise<TextListItem[]>((r) => (answer = r));
    const a = text({ id: "a", title: "Tekst A", coverage: 0.7 });
    const b = text({ id: "b", title: "Tekst B", coverage: 0.95 });
    const listTexts = vi.fn((opts?: { quick?: boolean }) =>
      opts?.quick ? Promise.resolve([a, b].map((t) => ({ ...t, coverage: null }))) : full,
    );
    setup({ listTexts });
    const today = await screen.findByRole("region", { name: "Today" });
    // The quick list is in, and so are the counts under the card.
    await waitFor(() => expect(listTexts).toHaveBeenCalledWith({ quick: true }));
    await within(today).findByRole("link", { name: /exercises? today$/ });
    expect(within(today).queryByText("Next to read")).toBeNull();
    answer([a, b]);
    expect(await within(today).findByText("Next to read")).toBeVisible();
    expect(within(today).getByRole("link", { name: "Tekst B" })).toBeVisible();
  });

  it("on an iPhone in Safari: add it to the Home Screen, once", async () => {
    const ua = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
      );
    setup();
    expect(await screen.findByText("Add Vuurtoren to your Home Screen")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText("Add Vuurtoren to your Home Screen")).toBeNull();
    expect(localStorage.getItem("vuurtoren.iosHint")).toBeTruthy();
    ua.mockRestore();
  });

  it("shows the cards due today as Review N cards (native)", async () => {
    setup({}, { native: true });
    const today = await screen.findByRole("region", { name: "Today" });
    const review = await within(today).findByRole("link", { name: /^\d+ cards? today$/ });
    expect(review).toHaveAttribute("href", "/review?from=today");
  });

  it("says No cards today and No exercises today, and practice done only after a lesson", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const none = {
      reviewOverview: async () => ({
        ...(await base.reviewOverview()),
        due: 0,
        fresh: 0,
        waiting: 0,
      }),
      practiceOverview: async () => ({
        ...(await base.practiceOverview()),
        due: 0,
        dueBySkill: {},
      }),
    };
    setup(none, { native: true });
    const today = await screen.findByRole("region", { name: "Today" });
    expect(await within(today).findByRole("link", { name: "No cards today" })).toBeVisible();
    expect(within(today).getByRole("link", { name: "Exercises done for today" })).toBeVisible();
    expect(within(today).queryByText(/practice done|review/i)).toBeNull();
  });

  it("says practice done once a lesson was finished today", async () => {
    countLessonToday();
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    setup(
      {
        practiceOverview: async () => ({
          ...(await base.practiceOverview()),
          due: 0,
          dueBySkill: {},
        }),
      },
      { native: true },
    );
    const today = await screen.findByRole("region", { name: "Today" });
    expect(await within(today).findByRole("link", { name: "Practice done" })).toBeVisible();
  });

  it("offers a story at the learner's level when there is nothing to continue", async () => {
    const { history } = setup({ listTexts: async () => [] });
    const today = await screen.findByRole("region", { name: "Today" });
    expect(
      await within(today).findByText(/A story at your level · about [ABC][12]/),
    ).toBeInTheDocument();
    await userEvent.click(within(today).getByRole("button", { name: /Start reading/ }));
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("asks to finish setting up while there is no language profile", async () => {
    localStorage.setItem("vuurtoren.onboarding.skipped", "1");
    setup({ languageProfile: async () => null });
    expect(await screen.findByRole("link", { name: /Finish setting up/ })).toHaveAttribute(
      "href",
      "/welcome",
    );
  });
});

describe("Today row while counts load", () => {
  it("shows the cards at once; the number of exercises follows", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    const { learned, bySkill, newAvailable, lastSession } = await base.practiceOverview();
    const rest = { learned, bySkill, newAvailable, lastSession };
    let made = () => {};
    const lesson = new Promise<void>((resolve) => (made = resolve));
    setup(
      {
        practiceOverview: async (_ask, watch) => {
          watch?.onPart?.({ ...rest, waitingBySkill: { recognition: 12 }, counting: true });
          await lesson;
          return { ...rest, due: 7 };
        },
      },
      { native: true },
    );
    const today = await screen.findByRole("group", { name: "Today" });
    expect(within(today).getByRole("link", { name: /^\d+ cards? today$/ })).toBeVisible();
    // The tile is there and works; only its number is not said yet.
    expect(within(today).getByRole("link", { name: "exercises today" })).toBeVisible();
    expect(within(today).queryByText("12")).toBeNull();
    made();
    expect(await within(today).findByRole("link", { name: "7 exercises today" })).toBeVisible();
  });

  it("shows the cards when the exercises can't be counted", async () => {
    setup({ practiceOverview: () => new Promise(() => {}) }, { native: true });
    const today = await screen.findByRole("group", { name: "Today" });
    expect(within(today).getByRole("link", { name: /^\d+ cards? today$/ })).toBeVisible();
  });

  it("shows no 'No cards today' or 'No exercises today' before the counts are in", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    let asked = false;
    setup(
      {
        reviewOverview: () => new Promise(() => {}),
        practiceOverview: async () => {
          asked = true;
          return { ...(await base.practiceOverview()), due: 0, dueBySkill: {} };
        },
      },
      { native: true },
    );
    await waitFor(() => expect(asked).toBe(true));
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByText("No cards today")).toBeNull();
    expect(screen.queryByText("Exercises done for today")).toBeNull();
  });
  it("a failed first overview does not leave Today a skeleton (the app does not retry)", async () => {
    setup({ reviewOverview: async () => Promise.reject(new Error("offline")) }, { native: true });
    const today = await screen.findByRole("region", { name: "Today" });
    expect(await within(today).findByRole("link", { name: /exercises?/i })).toBeVisible();
  });

  it("a failed refetch after a loaded overview keeps the Today row", async () => {
    const base = createMockServices({ latencyMs: 0, synced: true, native: true });
    let calls = 0;
    const reviewOverview = vi.fn(async () => {
      if (++calls > 1) throw new Error("offline");
      return base.reviewOverview();
    });
    setup({ reviewOverview }, { native: true });
    const cards = /^\d+ cards? today$/;
    await within(await screen.findByRole("region", { name: "Today" })).findByRole("link", {
      name: cards,
    });
    // Try again in the degraded indicator refetches every query.
    retryDegraded();
    await waitFor(() => expect(reviewOverview.mock.calls.length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(
      within(screen.getByRole("region", { name: "Today" })).getByRole("link", { name: cards }),
    ).toBeVisible();
  });
});
