import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, TextListItem } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { NEW_TEXTS } from "../../texts050.js";
import { demo, renderApp } from "./testKit.js";
import { shelfRows } from "../library/shelving.js";
import { nextStory, storyToStart } from "../../services/stories.js";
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

// On a computer it stands on the sheet with words in Anki (TodayComputer.test.tsx).
beforeEach(() => {
  layout("phone");
  // The last visit found the words in Anki, so the book stands on the sheet from the first moment.
  localStorage.setItem("vuurtoren.today.none", "1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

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
  it("continues the text opened last while unfinished, never a finished one; else the next", () => {
    const a = text({ id: "a", coverage: 0.8 });
    const b = text({ id: "b", coverage: 0.95 });
    const c = text({ id: "c", lastSegment: 1, pages: 3 });
    const done = text({ id: "done", lastSegment: 3, pages: 3, finishedAt: 1 });
    // Two books in turn, stopped on the first page of the second: that one.
    const onPage1 = text({ id: "p", place: { segment: 0, char: 420 } });
    expect(readingState(onPage1).kind).toBe("reading");
    expect(pickContinue([c, onPage1], "p")).toEqual({ text: onPage1, started: true });
    // Left on its first page with some of it read, and nothing else kept.
    const partRead = text({ id: "s", seenShare: 0.6, rangesRecorded: true });
    expect(pickContinue([a, partRead], "s")).toEqual({ text: partRead, started: true });
    expect(readingState(text({ seenShare: 0, rangesRecorded: true })).kind).toBe("new");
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

  it("counts pages from the reading plan", () => {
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
  });
});

describe("Today: Continue reading", () => {
  it("opens on Today with the text to continue and one primary action", async () => {
    setup();
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    const today = await screen.findByRole("region", { name: "Continue reading" });
    const go = await within(today).findByRole("link", { name: /^(Continue|Start reading)/ });
    expect(go).toHaveAttribute("href", expect.stringMatching(/^\/read\//));
    // Connected to Anki the lesson card has no follower for the exercises (197).
    // Optional's slips of words lead to Practice, also then.
    expect(document.querySelector('#content a[href^="/practice"]:not(.opt a)')).toBeNull();
    await waitFor(() =>
      expect(document.querySelectorAll("#content .k-btn--primary")).toHaveLength(1),
    );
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
    const today = await screen.findByRole("region", { name: "Continue reading" });
    expect(await within(today).findByText("Continue reading")).toBeVisible();
    expect(within(today).getByText(/2 minutes left/)).toBeVisible();
  });

  it("shows the text opened last, not started yet, before the reading plans are made", async () => {
    const opened = text({ id: "o", title: "Net geopend", pages: 2 });
    localStorage.setItem("vuurtoren-last-text", "o");
    setup({
      listTexts: (opts) =>
        opts?.quick ? Promise.resolve([{ ...opened, coverage: null }]) : new Promise(() => {}),
    });
    const today = await screen.findByRole("region", { name: "Next to read" });
    expect(await within(today).findByRole("link", { name: "Start reading" })).toBeVisible();
    expect(within(today).getByText("3 minutes")).toBeVisible();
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
    const today = await screen.findByRole("region", { name: "Continue reading" });
    // The quick list is in.
    await waitFor(() => expect(listTexts).toHaveBeenCalledWith({ quick: true }));
    await act(async () => {});
    expect(within(today).queryByText("Next to read")).toBeNull();
    answer([a, b]);
    expect(await within(today).findByText("Next to read")).toBeVisible();
    expect(within(today).getByRole("heading", { level: 3, name: "Tekst B" })).toBeVisible();
  });

  it("the cover of a text read to 55% has the line at 55%", async () => {
    const book = text({ id: "b", title: "Het boek", lastSegment: 11, pages: 20 });
    setup({ listTexts: async () => [book] });
    const today = await screen.findByRole("region", { name: "Continue reading" });
    await within(today).findByText("Continue reading");
    const line = today.querySelector<HTMLElement>(".cr-line")!;
    expect(line.style.getPropertyValue("--done")).toBe("55%");
  });

  it("the cover is a link that a screen reader does not hear", async () => {
    const book = text({ id: "b", title: "Het boek", lastSegment: 2, pages: 5 });
    setup({ listTexts: async () => [book] });
    const today = await screen.findByRole("region", { name: "Continue reading" });
    await within(today).findByText("Continue reading");
    const cover = today.querySelector('a[aria-hidden="true"]')!;
    expect(cover).toHaveAttribute("href", "/read/b");
    expect(cover).toHaveAttribute("tabindex", "-1");
  });

  it("with no story left: the line and the way to Library", async () => {
    setup({ listTexts: async () => [], storyShelf: async () => [] });
    const today = await screen.findByRole("region", { name: "Continue reading" });
    expect(await within(today).findByText(NEW_TEXTS.noStory)).toBeVisible();
    expect(within(today).getByRole("link", { name: "Library" })).toHaveAttribute(
      "href",
      "/library",
    );
  });

  it("every story of the level opened: a story of the next one, not Nothing open", async () => {
    const covers = await createMockServices({ latencyMs: 0 }).storyShelf();
    for (let c = storyToStart(covers); c; c = storyToStart(covers)) c.textId = "opened";
    const next = nextStory(covers)!;
    setup({ listTexts: async () => [], storyShelf: async () => covers });
    const today = await screen.findByRole("region", { name: "Your first story" });
    expect(await within(today).findByRole("heading", { level: 3, name: next.title })).toBeVisible();
    expect(within(today).queryByText(NEW_TEXTS.noStory)).toBeNull();
  });

  it("the next story's first line comes with the shelf, not with all the stories", async () => {
    const covers = await createMockServices({ latencyMs: 0 }).storyShelf();
    const shelf = covers.map((c) => ({ ...c, line: "Zin van de plank." }));
    setup({ listTexts: async () => [], storyShelf: async () => shelf });
    expect(await screen.findByText("Zin van de plank.")).toBeVisible();
  });

  it("the loading card keeps room for the title shown last", async () => {
    const book = text({ id: "b", title: "Het boek", lastSegment: 2, pages: 5 });
    setup({ listTexts: async () => [book] });
    await screen.findByRole("heading", { level: 3, name: "Het boek" });
    cleanup();
    const never = () => new Promise<never>(() => {});
    setup({ listTexts: never });
    await screen.findByRole("region", { name: "Continue reading" });
    expect(document.querySelector(".td-reading [data-waiting] .cr-t")).toHaveTextContent(
      "Het boek",
    );
  });

  it("a list of stories that fails is not Nothing open, and can be tried again", async () => {
    const mock = createMockServices({ latencyMs: 0 });
    let broken = true;
    setup({
      listTexts: async () => [],
      storyShelf: async () => {
        if (broken) throw new Error("x");
        return mock.storyShelf();
      },
    });
    const today = await screen.findByRole("region", { name: "Continue reading" });
    const again = await within(today).findByRole(
      "button",
      { name: "Try again" },
      { timeout: 4000 },
    );
    expect(within(today).getByText(NEW_TEXTS.storiesFailed)).toBeVisible();
    expect(within(today).queryByText(NEW_TEXTS.noStory)).toBeNull();
    broken = false;
    await userEvent.click(again);
    expect(await within(today).findByRole("button", { name: "Start reading" })).toBeVisible();
  });

  it("without a saved place the line is the first of the page you are on", async () => {
    const book = text({ id: "b", title: "Het boek", lastSegment: 1, pages: 2 });
    const content = "Eerste zin. Tweede zin.";
    const getReading = async () =>
      ({
        text: { content },
        plans: [{ segment: { charStart: 0 } }, { segment: { charStart: 12 } }],
      }) as unknown as NonNullable<Awaited<ReturnType<AppServices["getReading"]>>>;
    setup({ listTexts: async () => [book], getReading });
    expect(await screen.findByText("Tweede zin.")).toBeVisible();
  });

  it("on an iPhone in Safari: add it to the Home Screen, once", async () => {
    const ua = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
      );
    localStorage.setItem("vuurtoren.note050", "seen"); // the line after an update goes first
    setup();
    expect(await screen.findByText("Add Vuurtoren to your Home Screen")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText("Add Vuurtoren to your Home Screen")).toBeNull();
    expect(localStorage.getItem("vuurtoren.iosHint")).toBeTruthy();
    ua.mockRestore();
  });

  it("offers a story at the learner's level when there is nothing to continue", async () => {
    const done = text({ id: "done", lastSegment: 3, pages: 3, finishedAt: 1 });
    const { history } = setup({ listTexts: async () => [done] });
    const today = await screen.findByRole("region", { name: "A story at your level" });
    expect(today).toHaveTextContent(/[ABC][12] \d+ minutes?/);
    await userEvent.click(within(today).getByRole("button", { name: /Start reading/ }));
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("a story of another level does not stand under your level", async () => {
    const covers = await createMockServices({ latencyMs: 0 }).storyShelf();
    for (let c = storyToStart(covers); c; c = storyToStart(covers)) c.textId = "opened";
    const next = nextStory(covers)!;
    const done = text({ id: "done", lastSegment: 3, pages: 3, finishedAt: 1 });
    setup({ listTexts: async () => [done], storyShelf: async () => covers });
    const today = await screen.findByRole("region", { name: "Next to read" });
    expect(within(today).getByRole("heading", { level: 3, name: next.title })).toBeVisible();
    expect(screen.queryByText("A story at your level")).toBeNull();
  });

  it("on the first day the story is the first one, with its first line", async () => {
    setup({ listTexts: async () => [] });
    const today = await screen.findByRole("region", { name: "Your first story" });
    await waitFor(() => expect(today.querySelector(".cr-q")?.textContent).toMatch(/\S.*[.!?…]/));
  });

  it("the open text, with where you are", async () => {
    const book = text({ id: "b", level: "A2", wordCount: 800, lastSegment: 1, pages: 2 });
    setup({ listTexts: async () => [book] });
    const s = await screen.findByRole("region", { name: "Continue reading" });
    await waitFor(() => expect(s).toHaveTextContent(/A2 \d+ minutes left/));
    expect(s.textContent).not.toContain("·");
    expect(within(s).getByRole("link", { name: /Continue/ })).toBeVisible();
  });

  it("the first unread line is the one at the reader's place, and the screen reader has one link", async () => {
    const book = text({
      id: "b",
      title: "Het boek",
      lastSegment: 1,
      pages: 2,
      place: { segment: 1, char: 5 },
    });
    const services = createMockServices({ latencyMs: 0 });
    const view = (await services.getReading("t-utrecht"))!;
    setup({
      listTexts: async () => [book],
      getReading: async () => ({
        ...view,
        text: { ...view.text, content: "Een. Twee. Drie staat hier. Vier.", place: book.place! },
      }),
    });
    const today = await screen.findByRole("region", { name: "Continue reading" });
    expect(await within(today).findByText("Twee.")).toHaveAttribute("lang", "nl");
    expect(within(today).getAllByRole("link")).toHaveLength(1);
  });

  it("is filled when reading stands first and on a done day, and quiet under a lesson", async () => {
    const link = async () =>
      within(
        await screen.findByRole("region", { name: /^(Continue reading|Next to read)$/ }),
      ).findByRole("link", { name: /^(Continue|Start reading)/ });
    renderApp("/", demo({ day: "normal" }));
    await screen.findByRole("link", { name: "Start lesson" });
    expect(await link()).toHaveClass("k-link");
    cleanup();
    renderApp("/", { ...demo({ day: "normal" }), todayFirst: async () => "reading" });
    await screen.findByRole("link", { name: "Start lesson" });
    expect(await link()).toHaveClass("k-btn--primary");
    expect(document.querySelectorAll("#content .k-btn--primary")).toHaveLength(1);
    cleanup();
    renderApp("/", demo({ day: "done" }));
    await screen.findByRole("heading", { name: "Done for today" });
    expect(await link()).toHaveClass("k-btn--primary");
  });

  it("asks to finish setting up while there is no language profile", async () => {
    // The app itself goes to its setup then. The demo stays on Today.
    const services = { ...createMockServices({ latencyMs: 0 }), languageProfile: async () => null };
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={services} history={history} demo />);
    expect(await screen.findByRole("link", { name: /Finish setting up/ })).toHaveAttribute(
      "href",
      "/welcome",
    );
  });
});

describe("Today, the next story's cover", () => {
  it("is its drawing", async () => {
    setup({ listTexts: async () => [] });
    const today = await screen.findByRole("region", { name: "Your first story" });
    expect(today.querySelector(".lib-cover-artwork")).not.toBeNull();
    expect(today.querySelector("img")).toBeNull();
  });
});
