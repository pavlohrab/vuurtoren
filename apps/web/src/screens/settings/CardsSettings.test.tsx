import { starterDeck } from "@app/anki";
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";

const MOVES = "After this import, you review your words in Vuurtoren. Nothing changes in Anki.";

function setup(native: boolean) {
  const services = createMockServices({ latencyMs: 0, synced: true, native });
  const history = createMemoryHistory({ initialEntries: ["/settings?section=language"] });
  render(<App services={services} history={history} />);
  return { services, user: userEvent.setup() };
}

/** A row of "Where your cards live" opens with a press on its name. */
const open = async (user: ReturnType<typeof setup>["user"], name: string) =>
  user.click(await screen.findByRole("heading", { name }));

describe("Settings → Cards and new words: cards", { timeout: 20_000 }, () => {
  it("moves a connected learner from Anki to Vuurtoren", async () => {
    const { services, user } = setup(false);
    await user.click(await screen.findByRole("button", { name: "Move my words" }));
    expect(screen.getByText(/Keep Anki open while it runs/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Move to Vuurtoren" }));
    expect(await screen.findByText(/Your reviews now happen in Vuurtoren/)).toBeVisible();
    expect((await services.languageProfile())?.mode).toBe("native");
    // The native settings replace the Anki deck detection.
    expect(
      await screen.findByRole("heading", { name: "Your cards are in Vuurtoren" }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Decks Vuurtoren reads" })).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Main" });
    // Words opens on its home, with Due today from Vuurtoren's own cards.
    await waitFor(() =>
      expect(within(nav).getByRole("link", { name: /^Words/ })).toHaveAttribute("href", "/words"),
    );
  });

  it("with words in Anki the line stands above the button, and the words live here then", async () => {
    const { services, user } = setup(false);
    expect(await screen.findByRole("heading", { name: "Import a deck file" })).toBeVisible();
    await user.upload(screen.getByLabelText("Choose a file"), new File(["x"], "words.apkg"));
    const button = await screen.findByRole("button", { name: /^Import \d+ decks?$/ });
    // Said before it happens.
    const line = screen.getByText(MOVES);
    expect(line).toBeVisible();
    expect(line.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await user.click(button);
    expect(await screen.findByText("Your reviews now happen in Vuurtoren")).toBeVisible();
    expect((await services.languageProfile())?.mode).toBe("native");
    expect(
      await screen.findByRole("heading", { name: "Your cards are in Vuurtoren" }),
    ).toBeVisible();
  });

  it("says 'nothing changed' only when nothing did", async () => {
    const all = {
      notes: 3,
      cards: 3,
      reviews: 4,
      vocabNotes: 3,
      media: 0,
      skippedMedia: 0,
      alreadyHad: 3,
      words: 3,
      other: 0,
      dueADay: 0,
    };
    const { services, user } = setup(true);
    const run = vi.spyOn(services, "importPackage");
    const again = async (summary: Awaited<ReturnType<typeof services.importPackage>>) => {
      run.mockResolvedValue(summary);
      await user.upload(await screen.findByLabelText("Choose a file"), new File(["x"], "a.apkg"));
      const button = await screen.findByRole("button", { name: /^Import \d+ decks?$/ });
      expect(screen.queryByText(MOVES)).toBeNull();
      await user.click(button);
      return (await screen.findByText(/^You already have all 3 cards/)).textContent;
    };
    expect(await again({ ...all, merged: 0, changed: false })).toBe(
      "You already have all 3 cards of this file.",
    );
    expect(await again({ ...all, merged: 1, changed: true })).toBe(
      "You already have all 3 cards of this file. 1 of your words had two cards. Vuurtoren merged them, so the word has one card now.",
    );
  });

  const some = {
    notes: 3,
    cards: 3,
    reviews: 12,
    vocabNotes: 3,
    media: 0,
    skippedMedia: 0,
    merged: 0,
    words: 3,
    other: 0,
    dueADay: 0,
  };
  const before = "Vuurtoren-before-merge-2026-12-22.apkg";
  it.each([
    [
      "nothing new",
      { alreadyHad: 3, changed: false },
      "You already have all 3 cards of this file.",
    ],
    [
      "only reviews",
      { alreadyHad: 3, changed: true },
      "You already have all 3 cards of this file.",
    ],
    ["some were there", { alreadyHad: 2 }, "Imported 1 card. You already had 2 of these cards."],
    [
      "what is due",
      { dueADay: 40 },
      "Imported 3 cards from 3 notes, 12 past reviews. 3 notes were added to your word list. In the next two weeks, about 40 cards are due each day. Each day you get as many as fit in the minutes you chose.",
    ],
    [
      "merged",
      { merged: 3, backup: before },
      `Imported 3 cards from 3 notes, 12 past reviews. 3 notes were added to your word list. 3 of your words had two cards each. Vuurtoren merged them, so each word has one card now. Your cards from before are saved in your Downloads folder as ${before}.`,
    ],
  ])("says of an import: %s", async (_, more, says) => {
    const { services, user } = setup(true);
    vi.spyOn(services, "importPackage").mockResolvedValue({ ...some, ...more });
    await user.upload(await screen.findByLabelText("Choose a file"), new File(["x"], "a.apkg"));
    await user.click(await screen.findByRole("button", { name: /^Import \d+ decks?$/ }));
    expect((await screen.findByText(/^(Imported|You already)/)).textContent).toBe(says);
  });

  it("names the saved file after the words that were joined", async () => {
    const { services, user } = setup(true);
    vi.spyOn(services, "importPackage").mockResolvedValue({
      notes: 3,
      cards: 3,
      reviews: 4,
      vocabNotes: 3,
      media: 0,
      skippedMedia: 0,
      merged: 1,
      backup: "Vuurtoren-before-merge-2026-12-22.apkg",
      words: 3,
      other: 0,
      dueADay: 0,
    });
    await user.upload(await screen.findByLabelText("Choose a file"), new File(["x"], "a.apkg"));
    await user.click(await screen.findByRole("button", { name: /^Import \d+ decks?$/ }));
    expect(await screen.findByText(/^Imported 3 cards/)).toHaveTextContent(
      "1 of your words had two cards. Vuurtoren merged them, so the word has one card now. Your cards from before are saved in your Downloads folder as Vuurtoren-before-merge-2026-12-22.apkg.",
    );
  });

  it("Find words you have twice names the saved file", async () => {
    const { services, user } = setup(true);
    vi.spyOn(services, "mergeWords").mockResolvedValue({
      merged: 2,
      pairs: [],
      backup: "Vuurtoren-before-merge-2026-12-22.apkg",
    });
    await open(user, "Merge your words");
    await user.click(await screen.findByRole("button", { name: "Find words you have twice" }));
    expect(await screen.findByText(/of your words had two cards/)).toHaveTextContent(
      "2 of your words had two cards each. Vuurtoren merged them, so each word has one card now. Your cards from before are saved in your Downloads folder as Vuurtoren-before-merge-2026-12-22.apkg.",
    );
  });

  it("counts the reviews of both cards of a pair as kept", async () => {
    const { services, user } = setup(true);
    const { pairs } = await services.mergeWords();
    const pair = { ...pairs[0]!, drop: { ...pairs[0]!.drop, reviews: 4 } };
    vi.spyOn(services, "mergeWords").mockResolvedValue({ merged: 0, pairs: [pair] });
    await open(user, "Merge your words");
    await user.click(await screen.findByRole("button", { name: "Find words you have twice" }));
    expect(await screen.findByText(/27 reviews kept/)).toBeVisible();
  });

  it("has Minutes a day in place of New words a day, also with no deck yet", async () => {
    const { services } = setup(true);
    vi.spyOn(services, "nativeDecks").mockResolvedValue([]);
    expect(await screen.findByRole("slider", { name: "Minutes a day, at most" })).toBeVisible();
    expect(screen.queryByText("New words a day")).toBeNull();
  });

  /** Target recall and what goes with it are behind this line. */
  const openSchedule = async (user: ReturnType<typeof setup>["user"]) =>
    user.click(await screen.findByText("How your cards are scheduled"));

  it("has no New per day and no Reviews a day, and Target recall stays", async () => {
    const { user } = setup(true);
    await openSchedule(user);
    expect(
      await screen.findByRole("combobox", { name: "Target recall for Vuurtoren::Nederlands" }),
    ).toBeVisible();
    expect(screen.queryByLabelText(/New cards a day for/)).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "New per day" })).toBeNull();
    expect(screen.queryByLabelText("Reviews a day")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Reviews a day" })).toBeNull();
  });

  it("puts the decks with no card answered yet behind one line", async () => {
    const { services, user } = setup(true);
    const [deck] = await services.nativeDecks();
    const waiting = { ...deck!, total: 500, fresh: 500, due: 0 };
    vi.spyOn(services, "nativeDecks").mockResolvedValue([
      { ...deck!, name: "Begun", total: 500, fresh: 499, due: 0 },
      { ...waiting, name: "Level 2" },
      { ...waiting, name: "Level 3" },
    ]);
    await openSchedule(user);
    const line = await screen.findByRole("button", { name: "2 more decks not started yet" });
    expect(screen.getByRole("rowheader", { name: "Begun" })).toBeVisible();
    expect(screen.queryByRole("rowheader", { name: "Level 2" })).toBeNull();
    await user.click(line);
    expect(screen.getByRole("rowheader", { name: "Level 2" })).toBeVisible();
  });

  /** Settings with these decks, none or some of their cards answered. */
  async function withDecks(decks: [name: string, answered: number][], from = 1) {
    const { services, user } = setup(true);
    const [deck] = await services.nativeDecks();
    vi.spyOn(services, "nativeDecks").mockResolvedValue(
      decks.map(([name, answered]) => ({
        ...deck!,
        name,
        total: 500,
        fresh: 500 - answered,
        due: 0,
      })),
    );
    vi.spyOn(services, "starterLevels").mockResolvedValue({ held: [], all: 10, from });
    await openSchedule(user);
    await screen.findByRole("table", { name: "Decks" });
    const rows = () => screen.getAllByRole("rowheader").map((r) => r.textContent);
    return { user, rows };
  }
  const levels = [1, 2, 3, 4].map((l): [string, number] => [starterDeck(l), 0]);

  it("shows the first starter level when no deck was started yet", async () => {
    const { user, rows } = await withDecks([...levels, ["Opmaat", 0]]);
    const line = await screen.findByRole("button", { name: "4 more decks not started yet" });
    expect(rows()).toEqual([starterDeck(1)]);
    await user.click(line);
    expect(rows()).toEqual([...levels.map(([name]) => name), "Opmaat"]);
  });

  it("shows the starter deck of the start level when no deck was started yet", async () => {
    const { rows } = await withDecks(levels, 3);
    await screen.findByRole("button", { name: "3 more decks not started yet" });
    await waitFor(() => expect(rows()).toEqual([starterDeck(3)]));
  });

  it("shows the first deck when there is no starter deck and none was started", async () => {
    const { rows } = await withDecks([
      ["Opmaat 1", 0],
      ["Opmaat 2", 0],
    ]);
    await screen.findByRole("button", { name: "1 more deck not started yet" });
    expect(rows()).toEqual(["Opmaat 1"]);
  });

  it("shows an imported deck on its own, with no line behind it", async () => {
    const { rows } = await withDecks([["Opmaat", 0]]);
    expect(rows()).toEqual(["Opmaat"]);
    expect(screen.queryByRole("button", { name: /not started yet/ })).toBeNull();
  });

  it("merges words held twice: a near match shows what the merged card keeps", async () => {
    const { user } = setup(true);
    await open(user, "Merge your words");
    await user.click(await screen.findByRole("button", { name: "Find words you have twice" }));
    expect(await screen.findByText(/No word was there twice\. Check this one:/)).toBeVisible();
    expect(screen.getByText("Same word, another form, 1 left")).toBeVisible();
    expect(screen.getByText(/23 reviews kept/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(screen.queryByText(/23 reviews kept/)).toBeNull());
  });

  it("adds the most common words, and sets the level new words start from", async () => {
    const { services, user } = setup(true);
    expect(await screen.findByRole("heading", { name: "Common words" })).toBeVisible();
    expect(screen.queryByText(/extended/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add the most common words" }));
    await waitFor(async () =>
      expect((await services.starterLevels()).held).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    );
    await user.click(await screen.findByRole("combobox", { name: "Start new words from level" }));
    await user.click(await screen.findByRole("option", { name: /^A2 \(words 1001/ }));
    await waitFor(async () => expect((await services.starterLevels()).from).toBe(3));
    // The closed field reads the level alone, as the mock.
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Start new words from level" }),
      ).toHaveTextContent(/^A2$/),
    );
    const section = screen.getByRole("region", { name: "Common words" });
    expect(within(section).queryByText(/Anki/)).toBeNull();
  });

  it("imports chosen decks of a file, sets target recall and optimises", async () => {
    const { user } = setup(true);
    expect(
      await screen.findByRole("heading", { name: "Your cards are in Vuurtoren" }),
    ).toBeVisible();
    await openSchedule(user);
    expect(
      await screen.findByRole("combobox", { name: "Target recall for Vuurtoren::Nederlands" }),
    ).toHaveTextContent(/^90%/);
    const file = new File([new Uint8Array([1])], "deck.apkg");
    await open(user, "Import a deck file");
    await user.upload(screen.getByLabelText("Choose a file"), file);
    const second = await screen.findByRole("checkbox", { name: /De Opmaat::Thema 02/ });
    await user.click(second);
    await user.click(screen.getByRole("button", { name: "Import 1 deck" }));
    expect(await screen.findByText(/Imported 50 cards from 50 notes/)).toBeVisible();

    expect(screen.getByText(/Using the standard settings/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Optimize now" }));
    expect(await screen.findByText(/Tuned on 31,?877 reviews/)).toBeVisible();
    // The numbers are folded under Technical details.
    expect(
      screen.getByRole("table", { name: "Fit before and after tuning", hidden: true }),
    ).not.toBeVisible();
    await user.click(screen.getByText("Technical details"));
    const table = screen.getByRole("table", { name: "Fit before and after tuning" });
    expect(within(table).getByText("0.3378")).toBeVisible();
    expect(within(table).getByText("0.3121")).toBeVisible();
  });

  it("a target recall that could not be saved says so", async () => {
    const { services, user } = setup(true);
    vi.spyOn(services, "setDeckOptions").mockRejectedValue(new Error("The disk is full."));
    await user.click(await screen.findByText("How your cards are scheduled"));
    await user.click((await screen.findAllByRole("combobox", { name: /^Target recall/ }))[0]!);
    await user.click(await screen.findByRole("option", { name: /^95%/ }));
    expect(await screen.findByText(/^Not saved/)).toBeVisible();
  });

  it("the same file can be chosen again after its import", async () => {
    const { user } = setup(true);
    await open(user, "Import a deck file");
    const input = screen.getByLabelText<HTMLInputElement>("Choose a file");
    await user.upload(input, new File(["x"], "words.apkg"));
    await user.click(await screen.findByRole("button", { name: /^Import \d+ decks?$/ }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Decks to import" })).toBeNull(),
    );
    // A browser says nothing about a file that the field still holds.
    expect(input.files).toHaveLength(0);
  });

  it("after a move the focus is on the page's title, not nowhere", async () => {
    const { user } = setup(false);
    await user.click(await screen.findByRole("button", { name: "Move my words" }));
    await user.click(screen.getByRole("button", { name: "Move to Vuurtoren" }));
    await screen.findByRole("heading", { name: "Your cards are in Vuurtoren" });
    expect(screen.getByRole("heading", { level: 1, name: "Cards and new words" })).toHaveFocus();
  });

  it("Move my words puts the focus on its question, and Cancel on the button again", async () => {
    const { user } = setup(false);
    await user.click(await screen.findByRole("button", { name: "Move my words" }));
    expect(screen.getByRole("group", { name: "Move my words" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Move my words" })).toHaveFocus();
  });

  it("I don't use Anki names no place that is not there", async () => {
    const { user } = setup(false);
    await user.click(await screen.findByRole("button", { name: /^I don.t use Anki/ }));
    await user.click(await screen.findByRole("button", { name: "Keep my cards in Vuurtoren" }));
    expect(await screen.findByText("Vuurtoren keeps your cards now")).toBeVisible();
    // Review has no place in the sidebar, and a phone has no sidebar.
    expect(screen.queryByText(/sidebar/)).toBeNull();
  });

  it("exports the decks to an .apkg file", async () => {
    const created = vi.fn(() => "blob:apkg");
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: () => {} }),
    );
    const { user } = setup(true);
    await open(user, "Export to a deck file");
    await user.click(await screen.findByRole("button", { name: "Export to .apkg" }));
    expect(
      await screen.findByText(
        /^Exported \d+ notes?, \d+ cards? and \d+ reviews? to Vuurtoren\.apkg\.$/,
      ),
    ).toBeVisible();
    expect(created).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("moves a native learner to Anki, with the history as an option", async () => {
    const { user, services } = setup(true);
    await user.click(await screen.findByRole("heading", { name: "Move to Anki" }));
    await user.click(screen.getByRole("checkbox", { name: /review history/ }));
    await user.click(screen.getByRole("button", { name: "Move to Anki" }));
    expect(await screen.findByText("Your reviews now happen in Anki")).toBeVisible();
    expect((await services.languageProfile())?.mode).toBe("connected");
  });

  it.each([
    [undefined, /^350 words added\.$/],
    [1, /^350 words added, 1 picture or sound could not be sent to Anki\.$/],
    [3, /^350 words added, 3 pictures or sounds could not be sent to Anki\.$/],
  ])("a move to Anki says how many pictures and sounds stayed behind: %s", async (left, said) => {
    const { user, services } = setup(true);
    const r = { added: 350, existing: 0, skipped: 0, scheduled: 0, reviews: 0 };
    services.moveToAnki = () => Promise.resolve(left ? { ...r, mediaLeft: left } : r);
    await user.click(await screen.findByRole("heading", { name: "Move to Anki" }));
    await user.click(screen.getByRole("button", { name: "Move to Anki" }));
    expect(await screen.findByText(said)).toBeVisible();
  });

  it.each([false, true])("the history goes to Anki only when it is ticked: %s", async (history) => {
    const { user, services } = setup(true);
    const move = vi.spyOn(services, "moveToAnki");
    await user.click(await screen.findByRole("heading", { name: "Move to Anki" }));
    if (history) await user.click(screen.getByRole("checkbox", { name: /review history/ }));
    await user.click(screen.getByRole("button", { name: "Move to Anki" }));
    expect(move.mock.calls.map((c) => c[0])).toEqual([history]);
  });

  it("a move to Anki that failed shows Anki's address and key", async () => {
    const { user, services } = setup(true);
    services.moveToAnki = () => Promise.reject(new Error("AnkiConnect: origin not allowed"));
    await user.click(await screen.findByRole("heading", { name: "Move to Anki" }));
    expect(screen.queryByLabelText("AnkiConnect key")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Move to Anki" }));
    expect(await screen.findByLabelText("AnkiConnect key")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("The move did not finish.");
  });

  it("a save sends only what was changed since the last one", async () => {
    const { user, services } = setup(false);
    const save = vi.spyOn(services, "saveSettings");
    await user.click(await screen.findByText("Advanced", { selector: "summary *, summary" }));
    await user.type(await screen.findByLabelText("AnkiConnect key"), "k");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await user.type(screen.getByLabelText("AnkiConnect address"), "1");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(save.mock.calls[1]![0]).not.toHaveProperty("ankiKey");
  });

  it("without Anki the cards are kept here, and the decks and the course decks stay", async () => {
    const { user, services } = setup(false);
    const before = await services.languageProfile();
    expect(before!.sources.length).toBeGreaterThan(0);
    await user.click(await screen.findByRole("button", { name: /^I don't use Anki/ }));
    await user.click(await screen.findByRole("button", { name: "Keep my cards in Vuurtoren" }));
    expect(await screen.findByText("Vuurtoren keeps your cards now")).toBeVisible();
    expect(await services.languageProfile()).toEqual({ ...before, mode: "native" });
  });

  it("a change in the deck form leaves the words where they are", async () => {
    const { user, services } = setup(true);
    const save = vi.spyOn(services, "saveLanguageProfile");
    await user.type(await screen.findByRole("textbox", { name: "Default deck" }), "x");
    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 3000 });
    expect((await services.languageProfile())?.mode).toBe("native");
  });

  it("an empty default deck is not saved", async () => {
    const { user, services } = setup(true);
    const save = vi.spyOn(services, "saveLanguageProfile");
    await user.clear(await screen.findByRole("textbox", { name: "Default deck" }));
    expect(await screen.findByText("Name a default deck to save.")).toBeVisible();
    await new Promise((r) => setTimeout(r, 800));
    expect(save).not.toHaveBeenCalled();
  });

  it("an import that runs can't be started a second time", async () => {
    const { user, services } = setup(true);
    const run = vi.spyOn(services, "importPackage").mockReturnValue(new Promise(() => {}));
    await open(user, "Import a deck file");
    await user.upload(screen.getByLabelText("Choose a file"), new File(["x"], "words.apkg"));
    const button = await screen.findByRole("button", { name: /^Import \d+ decks?$/ });
    await user.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "true"));
    await user.click(button);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("shows the load of each target recall and saves lighter review days", async () => {
    const { user, services } = setup(true);
    await openSchedule(user);
    const recall = await screen.findAllByRole("combobox", { name: /^Target recall for/ });
    await user.click(recall[0]!);
    expect(
      await screen.findByRole("option", { name: /^90%, about \d+ a day$/ }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("combobox", { name: "Saturday" }));
    await user.click(await screen.findByRole("option", { name: "Minimum" }));
    await waitFor(async () =>
      expect((await services.getSettings()).reviewWeek).toEqual([1, 1, 1, 1, 1, 0, 1]),
    );
  });

  it("shows Mon to Sun and names each review day in full", async () => {
    const { user } = setup(true);
    await openSchedule(user);
    for (const [short, full] of [
      ["Mon", "Monday"],
      ["Sun", "Sunday"],
    ] as const) {
      expect(screen.getByText(short)).toBeVisible();
      expect(screen.getByRole("combobox", { name: full })).toBeInTheDocument();
    }
  });

  it("keeps every review day changed quickly, before the first one is saved", async () => {
    const { user, services } = setup(true);
    const save = services.saveSettings.bind(services);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(services, "saveSettings").mockImplementation(async (patch) => {
      await gate;
      return save(patch);
    });
    await openSchedule(user);
    await user.click(await screen.findByRole("combobox", { name: "Saturday" }));
    await user.click(await screen.findByRole("option", { name: "Minimum" }));
    await user.click(screen.getByRole("combobox", { name: "Sunday" }));
    await user.click(await screen.findByRole("option", { name: "Reduced" }));
    release();
    await waitFor(async () =>
      expect((await services.getSettings()).reviewWeek).toEqual([1, 1, 1, 1, 1, 0, 0.5]),
    );
  });
});

describe("a result while its row is closed", { timeout: 20_000 }, () => {
  /** What the live regions outside every row say. */
  const told = () =>
    screen
      .queryAllByRole("status")
      .filter((el) => !el.closest("details") && /Exported|export did not/.test(el.textContent!))
      .map((el) => el.textContent);
  const start = async () => {
    const { services, user } = setup(true);
    const real = await services.exportPackage([]);
    let done!: () => void;
    let fail!: (e: Error) => void;
    vi.spyOn(services, "exportPackage").mockReturnValue(
      new Promise((resolve, reject) => {
        done = () => resolve(real);
        fail = reject;
      }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    await open(user, "Export to a deck file");
    await user.click(await screen.findByRole("button", { name: "Export to .apkg" }));
    const row = screen.getByRole("heading", { name: "Export to a deck file" }).closest("details")!;
    return { user, services, row, done: () => done(), fail: (e: Error) => fail(e) };
  };

  it("is said once from outside the row, which stays closed", async () => {
    const { user, row, done } = await start();
    await open(user, "Export to a deck file");
    expect(row.open).toBe(false);
    done();
    await waitFor(() => expect(told()).toEqual([expect.stringMatching(/^Exported /)]));
    expect(row.open).toBe(false);
    // Opened, it stands in the row alone.
    await open(user, "Export to a deck file");
    await waitFor(() => expect(told()).toEqual([]));
  });

  it("goes on while the row is closed, and stops when the page is left", async () => {
    const { user, services } = await start();
    const signal = vi.mocked(services.exportPackage).mock.calls.at(-1)![2]!;
    await open(user, "Export to a deck file");
    expect(signal.aborted).toBe(false);
    cleanup();
    expect(signal.aborted).toBe(true);
  });

  it("a failure is said too", async () => {
    const { user, row, fail } = await start();
    await open(user, "Export to a deck file");
    fail(new Error("No room."));
    await waitFor(() => expect(told()).toEqual(["The export did not finish. No room."]));
    expect(row.open).toBe(false);
  });

  it("is not said a second time when the row is open", async () => {
    const { done } = await start();
    done();
    expect(await screen.findByText(/^Exported /)).toBeVisible();
    expect(told()).toEqual([]);
  });
});
