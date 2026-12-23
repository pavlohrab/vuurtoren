import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { App } from "../App.js";
import { answered } from "../answered.test-util.js";
import { createLiveLibrary } from "../services/liveLibrary.js";
import { createMockServices } from "../services/mock.js";
import { loadStories } from "../services/stories.js";
import type { AppServices, TextListItem } from "../services/types.js";
import { cropFor } from "./library/coverImage.js";
import { dayMonth } from "../format.js";
import { localDate } from "../services/activity.js";
import { readPrefs, writePrefs } from "./reader/readerPrefs.js";
import { bySource, courseUnitOf, searchTexts, shelfRows, sortTexts } from "./library/shelving.js";

const text = (over: Partial<TextListItem>): TextListItem => ({
  id: "t",
  title: "T",
  lang: "nl",
  sourceKind: "paste",
  createdAt: 0,
  wordCount: 300,
  analyzed: true,
  lastSegment: 0,
  coverage: 0.5,
  newTypes: 3,
  pages: null,
  ...over,
});

describe("Your texts logic", () => {
  it("crops covers to 4:5 inside the photo, centred, zoomed and panned", () => {
    // Landscape 1000x500: the largest 4:5 frame is 400x500, centred.
    expect(cropFor(1000, 500, 1, 0.5, 0.5)).toEqual({ x: 300, y: 0, w: 400, h: 500 });
    // Zoom 2 halves the frame; pan 0/1 reach the edges.
    expect(cropFor(1000, 500, 2, 0, 1)).toEqual({ x: 0, y: 250, w: 200, h: 250 });
    // Portrait 800x2000: frame 800x1000, panned to the top.
    expect(cropFor(800, 2000, 1, 0.5, 0)).toEqual({ x: 0, y: 0, w: 800, h: 1000 });
  });

  const a = text({ id: "a", title: "Één brug", createdAt: 3, coverage: 0.7, sourceKind: "url" });
  const b = text({
    id: "b",
    title: "appel",
    createdAt: 1,
    coverage: null,
    lastSegment: 1,
    author: "NOS",
  });
  const c = text({
    id: "c",
    title: "Zon",
    createdAt: 2,
    coverage: 0.9,
    lastSegment: 2,
    // Read to the end: its seen ranges cover 90% of it.
    finishedAt: 1,
    sourceRef: "course:x:1",
    note: "De Opmaat p. 3",
  });

  it("sorts by recent, title (Dutch, accent-blind) and coverage", () => {
    expect(sortTexts([a, b, c], "recent").map((t) => t.id)).toEqual(["a", "c", "b"]);
    expect(sortTexts([a, b, c], "title").map((t) => t.id)).toEqual(["b", "a", "c"]);
    expect(sortTexts([a, b, c], "coverage").map((t) => t.id)).toEqual(["c", "a", "b"]);
  });

  it("searches titles, authors and notes, ignoring case and accents", () => {
    expect(searchTexts([a, b, c], "een").map((t) => t.id)).toEqual(["a"]);
    expect(searchTexts([a, b, c], "nos").map((t) => t.id)).toEqual(["b"]);
    expect(searchTexts([a, b, c], "opmaat 3").map((t) => t.id)).toEqual(["c"]);
    expect(searchTexts([a, b, c], "  ")).toHaveLength(3);
  });

  it("builds the bookshelf: status rows and own shelves (empty kept), no rows by source", () => {
    const rows = shelfRows(
      [a, b, c],
      [
        { id: "s1", name: "Stories", textIds: ["c", "gone"], createdAt: 0 },
        { id: "s2", name: "Empty", textIds: [], createdAt: 0 },
      ],
    );
    // The one text in progress is on the Continue card: no Also reading row for it.
    expect(rows.map((r) => [r.name, r.texts.map((t) => t.id)])).toEqual([
      ["Stories", ["c"]],
      ["Empty", []],
      ["To read", ["a"]],
      ["Finished", ["c"]],
    ]);
    expect(rows.filter((r) => r.own).map((r) => r.id)).toEqual(["s1", "s2"]);
  });

  it("reads the course unit of a course text", () => {
    expect(courseUnitOf("course:demo-course:3")).toEqual({ courseId: "demo-course", unit: "3" });
    expect(courseUnitOf("course:a:b:12")).toEqual({ courseId: "a:b", unit: "12" });
    expect(courseUnitOf("talk:x")).toBeNull();
    expect(courseUnitOf(undefined)).toBeNull();
  });

  it("filters texts by source", () => {
    expect(bySource([a, b, c], "course").map((t) => t.id)).toEqual(["c"]);
    expect(bySource([a, b, c], "web").map((t) => t.id)).toEqual(["a"]);
    expect(bySource([a, b, c], "all")).toHaveLength(3);
  });
});

function setup(path = "/library", services?: AppServices) {
  const s = services ?? createMockServices({ latencyMs: 0 });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={s} history={history} />);
  return { services: s, history, user: userEvent.setup() };
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>, title: string) => {
  await user.click((await screen.findAllByRole("button", { name: `Menu of ${title}` }))[0]!);
};

describe("Library screen", () => {
  // The first test would otherwise spend its findBy waits on one-time loads: the Library and reader
  // chunks, and the bundled stories (3.2 MB of JSON) behind the Stories shelf. Under a full
  // parallel run that took 2.5 s of the 5 s a findBy waits.
  beforeAll(
    () => Promise.all([import("./Library.js"), import("./ReaderPage.js"), loadStories()]),
    30_000,
  );
  it("shows the Stories shelf by level and opens a story once", async () => {
    const { user, history, services } = setup();
    const a1 = await screen.findByRole("region", { name: /A1 · Start here/ });
    expect(screen.getByRole("region", { name: /^B2/ })).toBeInTheDocument();
    const klaas = within(a1).getByRole("button", { name: /Klaas Vaak/ });
    // A book cover with its level and new words under it.
    expect(within(a1).getAllByText(/^about A1$/).length).toBeGreaterThan(0);
    await user.click(klaas);
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
    const first = history.location.pathname;
    // In book mode the credit (the retelling and its licence) waits for the end of the story.
    expect(await screen.findByRole("heading", { name: /Klaas Vaak/ })).toBeVisible();
    expect(screen.queryByText(/The Dutch folk figure Klaas Vaak/)).toBeNull();
    // Opening it again finds the same text in Your texts.
    const again = await services.openStory("klaas-vaak");
    expect(`/read/${again}`).toBe(first);
    expect(
      (await services.listTexts()).filter((t) => t.sourceRef === "story:klaas-vaak"),
    ).toHaveLength(1);
  });

  it("edits a text's details from the cover menu", async () => {
    const { user } = setup();
    await openMenu(user, "Het weer");
    await user.click(await screen.findByRole("menuitem", { name: "Edit details…" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    const title = within(dialog).getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "Regen in april");
    await user.type(within(dialog).getByLabelText("Author (optional)"), "KNMI");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await screen.findAllByRole("link", { name: "Regen in april" }))[0]).toBeVisible();
    expect(screen.queryByRole("link", { name: "Het weer" })).toBeNull();

    // Search finds it by the new title and by the author; the imported title is offered back.
    await user.click(screen.getByRole("button", { name: "Search, sort and select" }));
    await user.type(screen.getByLabelText("Search"), "knmi");
    expect(await screen.findByText("1 text matches")).toBeInTheDocument();
    await openMenu(user, "Regen in april");
    await user.click(await screen.findByRole("menuitem", { name: "Edit details…" }));
    const again = await screen.findByRole("dialog", { name: "Edit details" });
    expect(within(again).getByText('Imported as "Het weer"')).toBeInTheDocument();
  });

  it("prefers a saved cover and restores the automatic illustration when cleared", async () => {
    const services = createMockServices({ latencyMs: 0 });
    await services.setTextCover("t-weer", new Blob(["<svg/>"], { type: "image/svg+xml" }));
    const created = vi.fn(() => "blob:cover");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: created }));
    const { user } = setup("/library", services);
    const cover = (await screen.findAllByRole("link", { name: "Het weer" }))[0]!;
    await waitFor(() => expect(cover.querySelector("img")).toHaveAttribute("src", "blob:cover"));
    expect(cover.querySelector(".lib-cover-artwork")).toBeNull();

    await openMenu(user, "Het weer");
    await user.click(await screen.findByRole("menuitem", { name: "Change cover…" }));
    const dialog = await screen.findByRole("dialog", { name: "Cover" });
    expect(within(dialog).getByRole("button", { name: /Choose a photo/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Use default cover" }));
    await waitFor(async () =>
      expect((await services.listTexts()).find((t) => t.id === "t-weer")?.coverId).toBeUndefined(),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("link", { name: "Het weer" })[0]!.querySelector(".lib-cover-artwork"),
      ).toBeInTheDocument(),
    );
    vi.unstubAllGlobals();
  });

  it("creates a shelf, adds a text from the menu, renames and deletes the shelf", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: /New shelf/ }));
    let dialog = await screen.findByRole("dialog", { name: "New shelf" });
    await user.type(within(dialog).getByLabelText("Name"), "Nieuws");
    await user.click(within(dialog).getByRole("button", { name: "Create shelf" }));
    const shelf = await screen.findByRole("region", { name: "Nieuws" });
    expect(within(shelf).getByText(/Nothing here yet/)).toBeInTheDocument();

    await openMenu(user, "Op de markt");
    await user.click(await screen.findByRole("menuitem", { name: "Move to…" }));
    dialog = await screen.findByRole("dialog", { name: "Move “Op de markt” to" });
    // Picking a shelf moves the text there and closes.
    await user.click(within(dialog).getByRole("button", { name: "Nieuws" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Nieuws" })).getByRole("link", {
          name: "Op de markt",
        }),
      ).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Shelf Nieuws" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    dialog = await screen.findByRole("dialog", { name: "Rename shelf" });
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "News");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await screen.findByRole("region", { name: "News" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Shelf News" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete shelf…" }));
    await user.click(await screen.findByRole("button", { name: "Delete shelf" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "News" })).toBeNull());
    expect(screen.getAllByRole("link", { name: "Op de markt" }).length).toBeGreaterThan(0);
  });

  it("leads from a course text to its unit", async () => {
    const { user, history } = setup(
      "/library",
      createMockServices({ latencyMs: 0, demoLibrary: true }),
    );
    await openMenu(user, "Unit 3 · Wonen");
    await user.click(await screen.findByRole("menuitem", { name: "Open its course unit" }));
    await waitFor(() => expect(history.location.pathname).toBe("/courses/demo-course/3"));
  });

  it("moves a text from one shelf to another, and takes it off", async () => {
    const { user, services } = setup();
    await services.createShelf("Nieuws", ["t-markt"]);
    await services.createShelf("Later", []);
    await openMenu(user, "Op de markt");
    await user.click(await screen.findByRole("menuitem", { name: "Move to…" }));
    let dialog = await screen.findByRole("dialog", { name: "Move “Op de markt” to" });
    expect(within(dialog).getByRole("button", { name: /^Nieuws/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await user.click(within(dialog).getByRole("button", { name: "Later" }));
    await waitFor(async () => {
      const byName = Object.fromEntries((await services.shelves()).map((x) => [x.name, x]));
      expect(byName.Later?.textIds).toEqual(["t-markt"]);
      expect(byName.Nieuws?.textIds).toEqual([]);
    });
    await openMenu(user, "Op de markt");
    await user.click(await screen.findByRole("menuitem", { name: "Move to…" }));
    dialog = await screen.findByRole("dialog", { name: "Move “Op de markt” to" });
    await user.click(within(dialog).getByRole("button", { name: "Take it off “Later”" }));
    await waitFor(async () =>
      expect((await services.shelves()).every((x) => x.textIds.length === 0)).toBe(true),
    );
  });

  it("puts several selected texts on a new shelf at once", async () => {
    const { user, services } = setup();
    await user.click(await screen.findByRole("button", { name: "Search, sort and select" }));
    await user.click(await screen.findByRole("button", { name: /Select/ }));
    const toRead = screen.getByRole("region", { name: "To read" });
    await user.click(within(toRead).getByRole("button", { name: "Het weer" }));
    await user.click(within(toRead).getByRole("button", { name: "Op de markt" }));
    expect(screen.getByText("2 texts selected")).toBeInTheDocument();
    const bar = screen.getByRole("region", { name: "Selection" });
    await user.click(within(bar).getByRole("button", { name: /Move to/ }));
    const dialog = await screen.findByRole("dialog", { name: "Move “2 texts” to" });
    await user.type(within(dialog).getByLabelText("New shelf"), "Stories");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(async () =>
      expect((await services.shelves())[0]?.textIds.sort()).toEqual(["t-markt", "t-weer"]),
    );
  });

  it("switches to All texts, sorts by title, and moves through a shelf with arrow keys", async () => {
    const { user } = setup();
    const toRead = await screen.findByRole("region", { name: "To read" });
    const covers = within(toRead).getAllByRole("link", { name: /^(?!More)/ });
    // Covers are links, so middle-click and "Open in new tab" work.
    expect(covers[0]).toHaveAttribute("href", expect.stringMatching(/^\/read\/t-/));
    // One tab stop per shelf; arrows move along it.
    expect(covers.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    covers[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(covers[1]);
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(covers[covers.length - 1]);

    await user.click(screen.getByRole("button", { name: "Search, sort and select" }));
    await user.click(screen.getByRole("radio", { name: "All texts" }));
    const grid = await screen.findByRole("list", { name: "All texts" });
    // Where a text came from is a filter here, not more shelves.
    expect(screen.queryByText("By source")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Source" })).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Sort" }));
    await user.click(await screen.findByRole("option", { name: "Title" }));
    await waitFor(() =>
      expect(
        within(grid)
          .getAllByRole("link", { name: /^(?!More)/ })
          .map((b) => b.getAttribute("aria-label")),
      ).toEqual(["Een dag in Utrecht", "Een regenachtige dag", "Het weer", "Op de markt"]),
    );
  });
});

describe("A newer Vuurtoren synced to this device", () => {
  const NEWER = "A newer Vuurtoren synced to this device. Update to see the same numbers.";

  function show(patch: Partial<AppServices>) {
    const services: AppServices = { ...createMockServices({ latencyMs: 0 }), ...patch };
    render(<App services={services} history={createMemoryHistory({ initialEntries: ["/"] })} />);
  }

  it("is a note above the day's work, only then", async () => {
    show({ newerSynced: async () => true });
    const note = (await screen.findByText(NEWER)).closest('[role="note"]')!;
    expect(note).toHaveClass("banner");
    const strip = await waitFor(() => {
      const found = document.querySelector(".td-reading");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(strip.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("is not there otherwise", async () => {
    const newerSynced = vi.fn(async () => false);
    show({ newerSynced });
    await screen.findByRole("region", { name: "Continue reading" });
    await answered(newerSynced);
    expect(screen.queryByText(NEWER)).toBeNull();
  });

  it("appears after a sync by itself brought the changes, without a restart", async () => {
    let newer = false;
    const newerSynced = vi.fn(async () => newer);
    show({ newerSynced, autoSync: async (why) => why === "focus" && newer });
    await screen.findByRole("region", { name: "Continue reading" });
    await answered(newerSynced);
    expect(screen.queryByText(NEWER)).toBeNull();
    newer = true;
    act(() => {
      dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText(NEWER)).toBeVisible();
  });
});

describe("The day's story and news in Library", () => {
  /** The Daily section, named apart from the Today region of Continue. */
  const findDaily = () => screen.findByRole("region", { name: "Today's story and news" });
  const noDaily = () => screen.queryByRole("region", { name: "Today's story and news" });
  afterEach(() => localStorage.removeItem("vuurtoren-reader-prefs"));

  it("shows Today above Stories for you: the story at the learner's level and the news", async () => {
    const { user, history } = setup("/library");
    const daily = await findDaily();
    const stories = screen.getByRole("heading", { name: "Stories for you" });
    expect(daily.compareDocumentPosition(stories) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The demo learner knows about 2650 words: B1, so the B1 story.
    const story = await within(daily).findByRole("button", { name: "Een kat onder de auto" });
    expect(within(story).getByText(/^about B1 · \d+ words · \d+ new$/)).toBeInTheDocument();
    expect(within(daily).queryByText("De kat van Sem")).toBeNull();
    // No label over the story (No Kicker Rule); the list has its own heading.
    expect(within(daily).queryByText("Story of the day")).toBeNull();
    expect(
      within(daily).getByRole("heading", { level: 3, name: "News in easy Dutch" }),
    ).toBeVisible();
    const list = within(daily).getByRole("list", { name: "News in easy Dutch" });
    const bridge = within(list).getByRole("button", { name: /Nieuwe brug in Utrecht/ });
    expect(within(bridge).getByText(/^\d+ words · \d+ new$/)).toBeInTheDocument();
    expect(within(bridge).getByText("NU.nl")).toBeInTheDocument();
    await user.click(story);
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("gives an A2 learner the A2 story", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const summary = await services.learnerSummary();
    services.learnerSummary = async () => ({ ...summary, vocabEstimate: 900 });
    setup("/library", services);
    const daily = await findDaily();
    expect(await within(daily).findByRole("button", { name: "De kat van Sem" })).toBeVisible();
  });

  it("opens a news item from the list in the reader", async () => {
    const { user, history } = setup("/library");
    const daily = await findDaily();
    await user.click(await within(daily).findByRole("button", { name: /Koud weer dit weekend/ }));
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("shows the story alone on a day without news", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const shelf = services.newsShelf.bind(services);
    services.newsShelf = async () => (await shelf()).map((d) => ({ ...d, news: [] }));
    setup("/library", services);
    const daily = await findDaily();
    expect(
      await within(daily).findByRole("button", { name: "Een kat onder de auto" }),
    ).toBeVisible();
    expect(within(daily).queryByRole("list", { name: "News in easy Dutch" })).toBeNull();
  });

  it("shows nothing to a learner of Ukrainian", async () => {
    const services = createMockServices({ latencyMs: 0 });
    await services.saveLanguageProfile({ ...(await services.languageProfile())!, lang: "uk" });
    const shelf = vi.spyOn(services, "newsShelf");
    setup("/library", services);
    await screen.findByRole("heading", { name: "Stories for you" });
    await waitFor(() => expect(shelf).toHaveResolved());
    expect(noDaily()).toBeNull();
    expect(screen.queryByText("News in easy Dutch")).toBeNull();
  });

  it("goes when Daily is switched off and comes back when it is on, without a reload", async () => {
    setup("/library");
    await findDaily();
    act(() => writePrefs({ ...readPrefs(), daily: false }));
    await waitFor(() => expect(noDaily()).toBeNull());
    act(() => writePrefs({ ...readPrefs(), daily: true }));
    expect(await findDaily()).toBeVisible();
  });

  it("switched off on an earlier visit, it asks for the day and shows Today once on", async () => {
    writePrefs({ ...readPrefs(), daily: false });
    const services = createMockServices({ latencyMs: 0 });
    const shelf = vi.spyOn(services, "newsShelf");
    setup("/library", services);
    await screen.findByRole("heading", { name: "Stories for you" });
    expect(shelf).not.toHaveBeenCalled();
    expect(noDaily()).toBeNull();
    act(() => writePrefs({ ...readPrefs(), daily: true }));
    expect(await findDaily()).toBeVisible();
    expect(shelf).toHaveBeenCalled();
  });
  it("lists the earlier days in a closed disclosure, newest first, each with its story and news", async () => {
    const { user, history } = setup("/library");
    const daily = await findDaily();
    const earlier = within(daily).getByText("Earlier days").closest("details")!;
    expect(earlier).not.toHaveAttribute("open");
    await user.click(within(earlier).getByText("Earlier days"));
    const days = within(earlier).getAllByRole("heading", { level: 3 });
    expect(days.map((h) => h.textContent)).toEqual([dayMonth(localDate(Date.now() - 864e5))]);
    // The demo learner is at B1: yesterday's B1 story, and its news.
    expect(within(earlier).getByRole("button", { name: /Een pan vol soep/ })).toBeVisible();
    expect(within(earlier).queryByRole("button", { name: /Soep voor de buren/ })).toBeNull();
    const train = within(earlier).getByRole("button", { name: /Meer mensen met de trein/ });
    expect(within(train).getByText("RTL Nieuws")).toBeInTheDocument();
    // Today's items stay out of the disclosure.
    expect(within(earlier).queryByRole("button", { name: /Koud weer/ })).toBeNull();
    await user.click(train);
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("has no Earlier days with a single day", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const shelf = services.newsShelf.bind(services);
    services.newsShelf = async () => (await shelf()).slice(0, 1);
    setup("/library", services);
    const daily = await findDaily();
    await within(daily).findByRole("button", { name: "Een kat onder de auto" });
    expect(within(daily).queryByText("Earlier days")).toBeNull();
  });

  it("marks the items the learner has opened: In your texts", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const today = localDate(Date.now());
    const yesterday = localDate(Date.now() - 864e5);
    await services.openNews(today, "koud-weer-dit-weekend");
    await services.openNews(today, `verhaal-${today}-b1`);
    await services.openNews(yesterday, "meer-mensen-met-de-trein");
    setup("/library", services);
    const daily = await findDaily();
    const story = await within(daily).findByRole("button", { name: /Een kat onder de auto/ });
    expect(within(story).getByText("In your texts")).toBeInTheDocument();
    const cold = within(daily).getByRole("button", { name: /Koud weer dit weekend/ });
    expect(within(cold).getByText("In your texts")).toBeInTheDocument();
    const bridge = within(daily).getByRole("button", { name: /Nieuwe brug in Utrecht/ });
    expect(within(bridge).queryByText("In your texts")).toBeNull();
    const earlier = within(daily).getByText("Earlier days").closest("details")!;
    const train = within(earlier).getByRole("button", { name: /Meer mensen met de trein/ });
    expect(within(train).getByText("In your texts")).toBeInTheDocument();
    const soup = within(earlier).getByRole("button", { name: /Een pan vol soep/ });
    expect(within(soup).queryByText("In your texts")).toBeNull();
  });

  it("says why a daily text can't open, and the page stays (T29)", async () => {
    const services = createMockServices({ latencyMs: 0 });
    services.openNews = async () => {
      throw new Error("The news file is gone.");
    };
    const { user, history } = setup("/library", services);
    const daily = await findDaily();
    await user.click(await within(daily).findByRole("button", { name: /Koud weer dit weekend/ }));
    expect(await screen.findByText("Could not open it")).toBeVisible();
    expect(screen.getByText("The news file is gone.")).toBeVisible();
    expect(history.location.pathname).toBe("/library");
  });

  it("holds the story while the level loads, and does not change it after (T30)", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const summary = await services.learnerSummary();
    let give!: () => void;
    const held = new Promise<void>((done) => (give = done));
    services.learnerSummary = async () => {
      await held;
      return { ...summary, vocabEstimate: 900 };
    };
    const shelf = vi.spyOn(services, "newsShelf");
    setup("/library", services);
    await screen.findByRole("heading", { name: "Stories for you" });
    await waitFor(() => expect(shelf).toHaveResolved());
    expect(noDaily()).toBeNull();
    act(() => give());
    const daily = await findDaily();
    expect(await within(daily).findByRole("button", { name: "De kat van Sem" })).toBeVisible();
    expect(within(daily).queryByRole("button", { name: "Een kat onder de auto" })).toBeNull();
  });

  it("decides what Today is when it draws, not when the day was fetched", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 3, 23, 58));
      const services = createMockServices({ latencyMs: 0 });
      const shelf = services.newsShelf.bind(services);
      const fetched = await shelf();
      services.newsShelf = async () => fetched;
      setup("/library", services);
      await findDaily();
      // Past midnight the same fetched day is yesterday: its date becomes the heading.
      vi.setSystemTime(new Date(2026, 11, 4, 0, 2));
      act(() => writePrefs({ ...readPrefs(), clozeMeaning: !readPrefs().clozeMeaning }));
      expect(await screen.findByRole("heading", { level: 2, name: "3 December" })).toBeVisible();
      expect(noDaily()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("live services for Your texts", () => {
  it("edits details, stores a cover blob and keeps shelves through the repository", async () => {
    const repo = await createRepository(await createNodeDriver());
    await repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Old",
      lang: "nl",
      source: { kind: "pdf", ref: "a.pdf" },
      content: "Hallo.",
    });
    const forgotten: string[] = [];
    const lib = createLiveLibrary({ repo, forget: (id) => forgotten.push(id) });
    await lib.updateTextMeta("t1", { title: "Nieuw", level: "A2" });
    expect(forgotten).toEqual(["t1"]);
    await lib.setTextCover("t1", new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" }));
    const [t] = await repo.listTexts();
    expect(t).toMatchObject({ title: "Nieuw", level: "A2" });
    const img = await lib.coverImage(t!.coverId!);
    expect(img?.type).toBe("image/webp");
    expect(new Uint8Array(await img!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const id = await lib.createShelf("De Opmaat", ["t1"]);
    await lib.renameShelf(id, "Opmaat");
    expect(await lib.shelves()).toMatchObject([{ id, name: "Opmaat", textIds: ["t1"] }]);
    await lib.removeFromShelf(id, ["t1"]);
    expect((await lib.shelves())[0]?.textIds).toEqual([]);
    await expect(lib.createShelf("  ")).rejects.toThrow(/name/);

    // Automatic cover from the language server; a failure keeps the typographic one.
    const nlp = {
      thumbnail: async () => new Blob([new Uint8Array([7])], { type: "image/webp" }),
    } as never;
    await lib.autoCover("t1", new Blob(["%PDF"]), "a.pdf", nlp);
    expect((await repo.listTexts())[0]?.coverId).not.toBe(t!.coverId);
    const broken = { thumbnail: () => Promise.reject(new Error("404")) } as never;
    await expect(lib.autoCover("t1", new Blob(["x"]), "a.pdf", broken)).resolves.toBeUndefined();
    await repo.close();
  });
});
