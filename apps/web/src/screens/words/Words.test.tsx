import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { forgetVisits } from "../../shell/firstVisit.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { groupMeanings, leavesView, loadRows, nextIn, parseSource, type WordRow } from "./Words.js";

function setup(url: string, patch: Partial<AppServices> = {}) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0 }), ...patch };
  const history = createMemoryHistory({ initialEntries: [url] });
  const { unmount } = render(<App services={services} history={history} />);
  return { services, history, unmount, user: userEvent.setup() };
}

describe("parseSource", () => {
  it("reads text, unit and practice-again sources", () => {
    expect(parseSource("text:t-1")).toEqual({ kind: "text", textId: "t-1" });
    expect(parseSource("unit:c-9/3")).toEqual({ kind: "unit", courseId: "c-9", unit: 3 });
    expect(parseSource("practice-again")).toEqual({ kind: "practice-again" });
    expect(parseSource("unit:x")).toBeNull();
    expect(parseSource(undefined)).toBeNull();
  });
});

describe("groupMeanings", () => {
  const row = (key: string): WordRow => ({
    key,
    lemma: key.split("~")[0]!,
    state: "learning",
    pKnown: 0,
    decks: [],
  });
  it("puts a word's meanings right under it, together", () => {
    const out = groupMeanings([row("bank~bench"), row("fiets"), row("bank"), row("bank~money")]);
    expect(out.map((r) => [r.key, !!r.meaning])).toEqual([
      ["fiets", false],
      ["bank", false],
      ["bank~bench", true],
      ["bank~money", true],
    ]);
  });
  it("keeps meanings together where the first was, without their word", () => {
    const out = groupMeanings([row("bank~bench"), row("fiets"), row("bank~money")]);
    expect(out.map((r) => r.key)).toEqual(["bank~bench", "bank~money", "fiets"]);
  });
});

describe("leavesView", () => {
  it("a word marked known leaves Learning but stays in All", () => {
    expect(leavesView("learning", "known")).toBe(true);
    expect(leavesView("all", "known")).toBe(false);
    expect(leavesView("new", "seen")).toBe(false);
  });
});

describe("nextIn", () => {
  it("says when a card comes back: today (also overdue), tomorrow, in N days", () => {
    const now = new Date(2026, 10, 26, 15).getTime();
    expect(nextIn(now - 86_400_000, now)).toBe("today");
    expect(nextIn(new Date(2026, 10, 26, 23).getTime(), now)).toBe("today");
    expect(nextIn(new Date(2026, 10, 27, 8).getTime(), now)).toBe("tomorrow");
    expect(nextIn(new Date(2026, 11, 20, 8).getTime(), now)).toBe("in 24 days");
  });

  it("counts calendar days across a change of the clock", () => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/Amsterdam";
    // Summer time starts on 28 March 2027.
    const now = new Date(2027, 2, 27, 12).getTime();
    expect(nextIn(new Date(2027, 2, 29, 0, 30).getTime(), now)).toBe("in 2 days");
    process.env.TZ = zone;
  });
});

describe("Words", () => {
  it("native mode: a Next column says when each started card comes back", async () => {
    const native = createMockServices({ latencyMs: 0, native: true });
    const history = createMemoryHistory({ initialEntries: ["/words/all?layout=search"] });
    render(<App services={native} history={history} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Next" })).toBeInTheDocument();
    expect(
      (await within(table).findAllByText(/^(today|tomorrow|in \d+ days)$/)).length,
    ).toBeGreaterThan(0);
  });

  it("has a Due view in native mode only: words due now, earliest first, with how overdue", async () => {
    const native = { ...createMockServices({ latencyMs: 0, native: true }) };
    const history = createMemoryHistory({ initialEntries: ["/words/all?state=due"] });
    render(<App services={native} history={history} />);
    const due = await native.dueWords();
    expect(due.length).toBeGreaterThan(0);
    expect(await screen.findByRole("radio", { name: "Due" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    const table = await screen.findByRole("table");
    const rows = await within(table).findAllByRole("button", { name: /^Open / });
    expect(rows[0]).toHaveAccessibleName(`Open ${due[0]!.key}`);
    expect(screen.getAllByText(/^due (today|yesterday|\d+ days ago)$/).length).toBe(due.length);
  });

  it("on the phone, Clear filters leaves the search list open", async () => {
    const { history, user } = setup("/words/all?layout=search&level=3&q=fiets");
    await user.click(await screen.findByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(history.location.search).not.toContain("level"));
    expect(history.location.search).toContain("layout=search");
  });

  it("the empty Due view says when words come back without the word review", async () => {
    const native = createMockServices({ latencyMs: 0, native: true });
    native.dueWords = async () => [];
    const history = createMemoryHistory({ initialEntries: ["/words/all?state=due"] });
    render(<App services={native} history={history} />);
    expect(await screen.findByText(/Words come back here when they are due\./)).toBeVisible();
  });

  it("has no Due view in connected mode", async () => {
    setup("/words/all?layout=search");
    await screen.findByRole("radio", { name: "Met while reading" });
    expect(screen.queryByRole("radio", { name: "Due" })).toBeNull();
  });

  it("shows Claude's suggestions behind a chip: add one to Anki, dismiss another", async () => {
    const { services, user } = setup("/words/all?layout=search");
    const chip = await screen.findByRole("button", { name: "2 words to add" });
    await user.click(chip);
    const list = screen.getByRole("list", { name: "Suggested words" });
    expect(within(list).getByText("de reis")).toBeInTheDocument();
    expect(within(list).getByText(/journey/)).toBeInTheDocument();
    await user.click(within(list).getByRole("button", { name: "Dismiss de wind" }));
    await waitFor(() => expect(within(list).queryByText("de wind")).toBeNull());
    await screen.findByRole("button", { name: "1 word to add" });
    await user.click(await within(list).findByRole("button", { name: "Add to Anki: de reis" }));
    await waitFor(async () => expect(await services.suggestedWords()).toEqual([]));
    expect((await services.inspectWord("reis")).inAnki).toBe(true);
    await waitFor(() => expect(screen.queryByRole("button", { name: /words? to add/ })).toBeNull());
  });

  it("rows cascade on the first load only, never after a search", async () => {
    forgetVisits();
    const { user } = setup("/words/all?state=all");
    const body = await screen.findByRole("rowgroup", { name: /words/i });
    expect(body).toHaveAttribute("data-first");
    await user.type(screen.getByRole("searchbox"), "h");
    expect(body).not.toHaveAttribute("data-first");
  });

  it("rows from Show more do not cascade on the first visit", async () => {
    forgetVisits();
    const { user } = setup("/words/all?state=all");
    const body = await screen.findByRole("rowgroup", { name: /words/i });
    expect(body).toHaveAttribute("data-first");
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    expect(body).not.toHaveAttribute("data-first");
  });

  it("rows do not cascade when the list is opened again", async () => {
    forgetVisits();
    const first = setup("/words/all?state=all");
    await screen.findByRole("rowgroup", { name: /words/i });
    first.unmount();
    setup("/words/all?state=all");
    expect(await screen.findByRole("rowgroup", { name: /words/i })).not.toHaveAttribute(
      "data-first",
    );
  });

  it("filters by state from the URL and shows a removable chip", async () => {
    const { history, user } = setup("/words/all?state=learning");
    const table = await screen.findByRole("table");
    await waitFor(() => expect(within(table).getAllByRole("row").length).toBeGreaterThan(1));
    for (const chip of within(table).getAllByText(/^Learning/)) expect(chip).toBeVisible();
    expect(within(table).queryByText("Known")).toBeNull();
    const chips = screen.getByRole("list", { name: "Active filters" });
    await user.click(
      within(chips).getByRole("button", { name: /Remove filter Showing: Learning/ }),
    );
    await waitFor(() => expect(history.location.search).not.toMatch(/state=/));
  });

  it("filters by starter level from the URL, by the word's rank", async () => {
    const { history, user } = setup("/words/all?state=all&level=2");
    const table = await screen.findByRole("table");
    // ranks 501–1000: hond is there, boek (rank 243) and gracht (not a starter word) are not
    expect(await within(table).findByRole("button", { name: "Open hond" })).toBeVisible();
    expect(within(table).queryByRole("button", { name: "Open boek" })).toBeNull();
    expect(within(table).queryByRole("button", { name: "Open gracht" })).toBeNull();
    const chips = screen.getByRole("list", { name: "Active filters" });
    await user.click(
      within(chips).getByRole("button", { name: "Remove filter Level: A1 · 501–1000" }),
    );
    await waitFor(() => expect(history.location.search).not.toMatch(/level=/));
    expect(await within(table).findByRole("button", { name: "Open boek" })).toBeVisible();
  });

  it("groups by level with each level's progress; other words last", async () => {
    const { history, user } = setup("/words/all?state=new");
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: /Group by level/ }));
    await waitFor(() => expect(history.location.search).toMatch(/group=level/));
    const table = screen.getByRole("table");
    const headers = await within(table).findAllByRole("columnheader", {
      name: /^(A1|A2|B1|B2) ·|^Other/,
    });
    expect(headers[0]).toHaveTextContent(/^A1 · 1–500/);
    expect(headers.at(-1)).toHaveTextContent("Other words");
    // within a level, rows follow the starter ranks; gracht is not a starter word
    const rows = within(table).getAllByRole("button", { name: /^Open / });
    expect(rows.at(-1)).toHaveAccessibleName(/Open (blaffen|gracht|weerman)/);
    // the counts cover the whole level, not only the words shown (duren, lucht, trein learn)
    const level2 = headers.find((h) => h.textContent?.startsWith("A1 · 501"))!;
    await waitFor(() => expect(level2).toHaveTextContent(/\d+ of 500 known · 3 learning/));
    expect(within(level2).getByRole("meter", { name: "A1 · 501–1000: known" })).toBeVisible();
    // no hint in connected mode: starter decks are Vuurtoren's own
    expect(screen.queryByRole("link", { name: /Add the common-word levels/ })).toBeNull();
  });

  it("Show more in the level view shows more without reading every word again", async () => {
    const mock = createMockServices({ latencyMs: 0 });
    const base = await mock.words();
    const many = Array.from({ length: 120 }, (_, n) => ({
      ...base[n % base.length]!,
      key: `woord${n}`,
    }));
    const words = vi.fn(async (o?: { limit?: number; offset?: number }) => {
      const from = o?.offset ?? 0;
      return many.slice(from, o?.limit === undefined ? undefined : from + o.limit);
    });
    const { user } = setup("/words/all?state=all&group=level", { words });
    const table = await screen.findByRole("table");
    const more = await screen.findByRole("button", { name: "Show more" });
    const shown = within(table).getAllByRole("button", { name: /^Open / }).length;
    const reads = words.mock.calls.length;
    await user.click(more);
    await waitFor(() =>
      expect(within(table).getAllByRole("button", { name: /^Open / }).length).toBeGreaterThan(
        shown,
      ),
    );
    expect(words.mock.calls.length).toBe(reads);
  });

  it("points native learners without starter decks to Settings from the level view", async () => {
    const native = createMockServices({ latencyMs: 0, native: true });
    const history = createMemoryHistory({ initialEntries: ["/words/all?state=all&group=level"] });
    render(<App services={native} history={history} />);
    expect(await screen.findByRole("link", { name: /Add the common-word levels/ })).toHaveAttribute(
      "href",
      "/settings?section=words",
    );
  });

  it("lists the words of a text and opens the shared inspector with its actions", async () => {
    const { history, user } = setup("/words/all?source=text:t-utrecht");
    expect(
      await screen.findByText(/From: Een dag in Utrecht/, undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Open gracht" }));
    await waitFor(() => expect(history.location.search).toMatch(/word=gracht/));
    const panel = screen.getByRole("complementary", { name: "Inspector" });
    expect(await within(panel).findByRole("button", { name: /I know it/ })).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Ignore" })).toBeNull();
    // No deck path on the word; Recall only for words being learned.
    expect(within(panel).queryByText(/Vuurtoren::/)).toBeNull();
    expect(within(panel).queryByText(/Recall/)).toBeNull();
  });

  it("opens on all your words, Word · Meaning · State · Level, no optional columns", async () => {
    setup("/words/all?layout=search");
    expect(await screen.findByRole("radio", { name: "All" })).toBeChecked();
    const table = await screen.findByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Word", "Meaning", "State", "Level"]);
    expect(await within(table).findByRole("button", { name: "Open boek" })).toBeVisible();
  });

  it("Met while reading holds only the words met while reading that have no card", async () => {
    setup("/words/all?layout=list&state=decide");
    expect(await screen.findByRole("radio", { name: "Met while reading" })).toBeChecked();
    const table = await screen.findByRole("table");
    expect(await within(table).findByRole("button", { name: "Open vertrekken" })).toBeVisible();
    expect(within(table).queryByRole("button", { name: "Open boek" })).toBeNull();
  });

  it("names the state of a word without a card as the word sheet does", async () => {
    setup("/words/all?layout=list&state=decide");
    const table = await screen.findByRole("table");
    const row = (await within(table).findByRole("button", { name: "Open vertrekken" })).closest(
      "tr",
    )!;
    expect(within(row).getByText("Met while reading")).toHaveAttribute("data-state", "unknown");
  });

  it("deciding a met meaning acts on its own key and sentence, not on the word", async () => {
    const services: AppServices = createMockServices({ latencyMs: 0, native: true });
    const info = (key: string, gloss: string, sentence?: string) => ({
      key,
      state: "unknown" as const,
      pKnown: 0,
      source: "app" as const,
      decks: [],
      lookups: 0,
      noteIds: [],
      gloss,
      ...(sentence ? { sentence } : {}),
    });
    const sentence = "Ze zit op de bank in het park.";
    services.wordsToDecide = async () => [
      info("bank", "money bank"),
      info("bank~bench", "bench, sofa", sentence),
    ];
    const base = await services.inspectWord("boek");
    services.inspectWord = async (key) => ({
      ...base,
      key,
      lemma: "bank",
      state: "unknown",
      anki: { ...base.anki, status: "absent", noteIds: [], cardIds: [] },
      glosses: ["money bank", "bench, sofa"],
      sentence: "",
      sentenceHighlight: [0, 0],
    });
    const add = vi.spyOn(services, "addToAnki");
    const known = vi.spyOn(services, "markKnown");
    const history = createMemoryHistory({
      initialEntries: ["/words/all?layout=list&state=decide"],
    });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    await screen.findByRole("table");
    // The word's row, then its meaning right under it.
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Open bank" })).toHaveLength(2),
    );
    await user.click(screen.getAllByRole("button", { name: "Open bank" })[1]!);
    await waitFor(() => expect(history.location.search).toMatch(/word=bank/));
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    await user.click(await within(panel).findByRole("button", { name: "Learn “bench”" }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]![0]).toMatchObject({ key: "bank~bench", sentence });
    await user.click(await within(panel).findByRole("button", { name: /I know it/ }));
    await waitFor(() => expect(known).toHaveBeenCalledTimes(1));
    expect(known.mock.calls[0]![0]).toMatchObject({ key: "bank~bench", sentence });
    // The word's own row is still listed, undecided.
    expect(screen.getAllByRole("button", { name: "Open bank" })).toHaveLength(2);
  });

  it("opens a word outside any text by key", async () => {
    setup("/words/all?word=boek");
    const panel = await screen.findByRole("complementary", { name: "Inspector" });
    expect(await within(panel).findByText(/book/)).toBeInTheDocument();
  });

  it("sends a selection to Practice and Talk", async () => {
    const { user } = setup("/words/all?source=text:t-utrecht");
    // Checkboxes appear only in Select mode.
    await screen.findByRole("button", { name: "Open gracht" });
    expect(screen.queryByRole("checkbox", { name: "Select gracht" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(await screen.findByRole("checkbox", { name: "Select gracht" }));
    const bar = screen.getByRole("region", { name: "Selected words" });
    expect(within(bar).getByText("1 selected")).toBeInTheDocument();
    expect(within(bar).getByRole("link", { name: /Practice these/ })).toHaveAttribute(
      "href",
      "/practice?words=gracht",
    );
    expect(within(bar).getByRole("link", { name: /Talk about these/ })).toHaveAttribute(
      "href",
      "/talk?words=gracht",
    );
  });
});

describe("the sentence of a met meaning", () => {
  const row = {
    key: "bank~bench",
    state: "unknown" as const,
    pKnown: 0,
    source: "app" as const,
    decks: [],
    lookups: 0,
    noteIds: [],
    gloss: "bench, sofa",
    sentence: "Hij zit op de bank.",
    sentenceHighlight: [13, 17] as [number, number],
  };
  const services = {
    ...createMockServices(),
    wordsToDecide: async () => [row],
    words: async () => [row],
  } as AppServices;

  it("is on the row in Met while reading only, with where the word stands", async () => {
    const met = await loadRows(services, null, { view: "decide", limit: 10 });
    expect(met[0]).toMatchObject({ sentence: row.sentence, sentenceHighlight: [13, 17] });
    const all = await loadRows(services, null, { view: "all", limit: 10 });
    expect(all[0]!.sentence).toBeUndefined();
  });
});

describe("rows leave after an action without a known new state (E15)", () => {
  it("Stop ignoring fades the row out of Ignored", async () => {
    const faded: Element[] = [];
    Element.prototype.animate = vi.fn(function (this: Element, frames: unknown) {
      if (JSON.stringify(frames).includes('"opacity":0')) faded.push(this);
      return { finished: Promise.resolve(), cancel: () => {} };
    }) as never;
    try {
      // Anki has utrecht as a word to learn: Stop ignoring takes it out of Ignored.
      const base = createMockServices({ latencyMs: 0 });
      const { user } = setup("/words/all?layout=list&state=ignored&word=utrecht", {
        ...base,
        resetWordState: async (key) => void (await base.learnNext(await base.inspectWord(key))),
      });
      await screen.findByRole("button", { name: "Open utrecht" });
      const panel = await screen.findByRole("complementary", { name: "Inspector" });
      await user.click(await within(panel).findByRole("button", { name: "Stop ignoring" }));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Open utrecht" })).toBeNull(),
      );
      expect(faded.map((el) => el.getAttribute("data-leave-key"))).toContain("utrecht");
    } finally {
      delete (Element.prototype as Partial<Element>).animate;
    }
  });
});
