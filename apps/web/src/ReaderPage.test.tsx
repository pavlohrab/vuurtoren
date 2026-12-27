import { createMemoryHistory } from "@tanstack/react-router";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App, type AppProps } from "./App.js";
import { recentErrors } from "./feedback/feedback.js";
import { readLastText } from "./lastText.js";
import { createMockServices } from "./services/mock.js";
import {
  cutAgain,
  LINE,
  fakeBookLayout,
  fakeFlowLayout,
  fakePhoneSheet,
  flowScroller,
  flowWord,
  scrollToWord,
} from "./screens/reader/fakeFlowLayout.js";
import { readPrefs, writePrefs } from "./screens/reader/readerPrefs.js";
import { currentDevice } from "./platform/index.js";
import type { AppServices } from "./services/types.js";
import { isFinished, minutesLeft } from "./textPages.js";

// The real device, until a test makes it a phone.
vi.mock("./platform/index.js", async (load) => {
  const real = await load<typeof import("./platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

/** The shell's word panel (inert, i.e. closed and out of reach, until a word is chosen). */
const inspector = () => screen.getByRole("complementary", { name: "Inspector", hidden: true });

function setup(
  path: string,
  wrap?: (s: AppServices) => AppServices,
  props: Partial<AppProps> = {},
) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const base = createMockServices({ latencyMs: 0 });
  const services = wrap ? wrap(base) : base;
  render(<App services={services} history={history} {...props} />);
  return { history, services };
}

// The reader route is code-split (router.tsx). Without loading it here, the first test would pay
// for the cold import of the reader's module graph inside its first findBy (Testing Library
// waits 1 s by default), which a parallel `pnpm test` can exceed. Load the screen up front, and
// give waits (and tests) a budget that holds on a loaded machine; a passing wait returns as soon
// as the element is there.
beforeAll(async () => {
  configure({ asyncUtilTimeout: 5000 });
  await import("./screens/ReaderPage.js");
}, 30_000);
vi.setConfig({ testTimeout: 20_000 });

// The app's timers run by themselves, and `passTime` moves them on at once. So a test that checks
// that nothing happens runs every timer that could make it happen, also on a loaded machine.
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  // Each test opens its texts with no word tapped before.
  localStorage.removeItem("vuurtoren-tapped-words");
});
/** Run the app's timers of the next `ms`. */
const passTime = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("ReaderPage: the Help while reading slider", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
  });

  it("asks for the English once the slider rests, not at every step", async () => {
    const asked: string[] = [];
    // A text whose words to translate change at several levels of the slider.
    setup("/read/t-weer", (s) => ({
      ...s,
      async glosses(textId: string, tokenIdx: number[]) {
        asked.push(tokenIdx.join(","));
        return s.glosses(textId, tokenIdx);
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Gloss" }));
    await userEvent.click(await screen.findByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    const slider = within(pop).getByRole("slider", { name: "Help while reading" });
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    const before = asked.length;
    slider.focus();
    for (let k = 0; k < 6; k++) await userEvent.keyboard("{PageUp}");
    await passTime(1000);
    // Only the words for where the slider stopped, not the levels on the way.
    expect(new Set(asked.slice(before)).size).toBe(1);
  });
});

describe("ReaderPage", () => {
  // The scroll reader: the whole text as one flow, Finish at its end. Book mode is tested in
  // e2e/book.e2e.ts.
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
  });
  it("starts a different text from its own beginning, with no selection", async () => {
    const { history } = setup("/read/t-utrecht");
    await userEvent.click(await screen.findByText("trein"));
    // Let the selected word's inspector finish loading first, so no request of the previous
    // text is still in flight when the route changes, and wait for (rather than read) the
    // state after the switch, so the test does not depend on timing.
    expect(await screen.findByRole("heading", { name: /trein/ })).toBeInTheDocument();
    await act(async () => history.push("/read/t-markt"));
    expect(await screen.findByText(/^0% read, \d+ min left$/)).toBeInTheDocument();
    expect(await screen.findByText("buurvrouw")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Add to Anki" })).toBeNull());
    // The word panel of the previous text does not stay open.
    expect(inspector()).toHaveAttribute("inert");
    expect(document.querySelector("[data-selected=true]")).toBeNull();
  });

  it("does not offer actions for the previous word while the next one loads", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    setup("/read/t-utrecht", (s) => ({
      ...s,
      inspect: async (textId, i) => {
        const entry = await s.inspect(textId, i);
        if (entry.surface === "stad") await gate;
        return entry;
      },
    }));
    await userEvent.click(await screen.findByText("zus"));
    expect(await screen.findByText(/, due in 41 days$/)).toBeInTheDocument();
    await userEvent.click(screen.getByText("stad"));
    expect(await screen.findByText("Loading the word")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
    await act(async () => release());
    expect(await screen.findByRole("heading", { name: /stad/ })).toBeInTheDocument();
  });

  it("shows the real error and a Try again button when the text fails to load", async () => {
    let fail = true;
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        if (fail) throw new Error("The database is locked");
        return s.getReading(id);
      },
    }));
    expect(await screen.findByText("The database is locked")).toBeInTheDocument();
    expect(screen.queryByText("This text was not found")).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^0% read, \d+ min left$/)).toBeInTheDocument();
  });

  it("shows the language server's own error under the message, and a report carries it", async () => {
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async () => {
        throw new Error("NLP /analyze/text: HTTP 404 Not Found");
      },
    }));
    expect(
      await screen.findByText(/The server that prepares texts could not process it\./),
    ).toBeVisible();
    expect(screen.getByText("NLP /analyze/text: HTTP 404 Not Found")).toBeVisible();
    expect(recentErrors()).toContain("NLP /analyze/text: HTTP 404 Not Found");
  });

  it("opens the text by itself when a sync brings what it needed", async () => {
    let ready = false;
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        if (!ready) throw new Error("NLP /analyze/text: HTTP 404 Not Found");
        return s.getReading(id);
      },
      // The first sync brings nothing; the next one brings the analysis.
      autoSync: async () => ready,
    }));
    expect(await screen.findByText("This text could not be opened")).toBeVisible();
    ready = true;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText(/^0% read, \d+ min left$/)).toBeInTheDocument();
  });

  it("shows the saved story while word help is unavailable and restores the reader on retry", async () => {
    let valid = false;
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const original = await s.getReading(id);
        if (!original) return original;
        const view = { ...original, text: { ...original.text, lastSegment: 1 } };
        return valid ? view : { ...view, tokens: [], plans: [], analysisPending: true };
      },
    }));
    expect(await screen.findByText("Word help is unavailable for now.")).toBeVisible();
    expect(screen.getByRole("article")).toHaveTextContent(/trein/);
    valid = true;
    await userEvent.click(screen.getByRole("button", { name: "Try word help again" }));
    // Back on the page it was on: the second, part of the way in.
    expect(await screen.findByText(/^[1-9]\d*% read, \d+ min left$/)).toBeVisible();
  });

  it("counts unanswered blanks as answered with no credit", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Show answers" }));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    expect(finish.mock.calls[0]?.[2]).toMatchObject({ clozeAccuracy: 0 });
  });

  it("tells the staircase when the English was on screen", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Gloss" }));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    expect(finish.mock.calls[0]?.[2]).toMatchObject({ englishShown: true });
  });

  it("sends the look-ups and expected unknown words of a Read page", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByText("zus"));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    const out = finish.mock.calls[0]?.[2];
    expect(out.signal.lookupsPer100).toBeGreaterThan(0);
    expect(out.signal.lookupsPer100).toBe(out.lookupsPer100);
    expect(out.signal.expectedPer100).toBeGreaterThan(0);
  });

  it("Side by side counts nothing for the look-up signal: every word has its English", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Side by side" }));
    await userEvent.click(await screen.findByText("zus"));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    const out = finish.mock.calls[0]?.[2];
    expect(out.lookupsPer100).toBeGreaterThan(0);
    expect(out.signal).toEqual({ lookupsPer100: 0, expectedPer100: 0 });
    expect(out.englishShown).toBe(true);
  });

  it("sends each answered or revealed blank's credit, revealed at 0", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Show answers" }));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    const credits = finish.mock.calls[0]?.[2].blankCredits as number[];
    expect(credits.length).toBeGreaterThan(0);
    expect(credits.every((c) => c === 0)).toBe(true);
  });

  it("a blank skipped without an answer tells the blank cut nothing", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    expect(finish.mock.calls[0]?.[2].blankCredits).toEqual([]);
  });

  it("counts a tapped word once for the look-up signal, and a blank not at all", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    // "mooie" is a blank on this page, shown as a plain word in Read mode.
    const word = (text: string) =>
      [...document.querySelectorAll<HTMLElement>(".k-tok")].find((e) => e.textContent === text)!;
    await screen.findByText("mooie");
    await userEvent.click(word("mooie"));
    await userEvent.click(word("zus"));
    await userEvent.click(word("zus"));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    const out = finish.mock.calls[0]?.[2];
    // Three taps in all; one new word without its English for the signal.
    expect(out.signal.lookupsPer100).toBeCloseTo(out.lookupsPer100 / 3, 10);
  });

  it("sends no blank credits when the blanks were not shown", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    expect(finish.mock.calls[0]?.[2].blankCredits).toEqual([]);
  });

  it("does not mark a Read page as English shown", async () => {
    const finish = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalled());
    expect(finish.mock.calls[0]?.[2]).toMatchObject({ englishShown: false });
  });

  it("toasts the reason when saving progress fails", async () => {
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async () => {
        throw new Error("Disk is full");
      },
    }));
    await userEvent.click(await screen.findByRole("button", { name: "Finish" }));
    expect(await screen.findByText("Disk is full")).toBeInTheDocument();
    // The text stays open.
    expect(screen.getByRole("button", { name: "Finish" })).toBeInTheDocument();
  });

  it("leaves arrow keys to focused buttons", async () => {
    setup("/read/t-utrecht");
    const next = await screen.findByRole("button", { name: "Finish" });
    next.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(next).toHaveFocus();
  });
});

describe("the reader bar and word panel", () => {
  it("has the look of 0.5.0 on the page, for all that is on it", async () => {
    setup("/read/t-utrecht");
    await screen.findByRole("heading", { level: 1, name: "Een dag in Utrecht" });
    expect(document.querySelector(".reader-page")).toHaveAttribute("data-look", "0.5");
  });

  it("shows one slim bar: known share, mode switch, Aa and …, and no inspector toggle", async () => {
    setup("/read/t-utrecht");
    expect(await screen.findByText(/^\d+% known$/)).toHaveAttribute(
      "title",
      expect.stringMatching(/^\d+% of this text known$/),
    );
    expect(screen.getByRole("tablist", { name: "Reading mode" })).toBeInTheDocument();
    // The bar's own title is the page's h1 while the text is open.
    expect(screen.getByRole("heading", { level: 1, name: "Een dag in Utrecht" })).toHaveClass(
      "rbar-title",
    );
    expect(screen.queryByRole("button", { name: /inspector/i })).toBeNull();
    expect(screen.queryByText("New words to learn per 150 words")).toBeNull();
  });

  it("Aa holds the mode's reading help as well as the reading comforts", async () => {
    const save = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      saveSettings: async (patch) => {
        save(patch);
        return s.saveSettings(patch);
      },
    }));
    const aa = await screen.findByRole("button", { name: "Reading settings" });
    await userEvent.click(aa);
    expect(aa).toHaveAttribute("aria-expanded", "true");
    let pop = await screen.findByRole("dialog", { name: "Reading settings" });
    expect(within(pop).getByRole("region", { name: "Read mode" })).toBeInTheDocument();
    expect(within(pop).getByText("New words to learn per 150 words")).toBeInTheDocument();
    expect(within(pop).queryByRole("slider", { name: "Help while reading" })).toBeNull();
    await userEvent.click(within(pop).getByRole("switch", { name: "Grammar marks" }));
    expect(save).toHaveBeenCalledWith({ grammarMarks: false });
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("tab", { name: "Gloss" }));
    await userEvent.click(aa);
    pop = await screen.findByRole("dialog", { name: "Reading settings" });
    expect(within(pop).getByRole("region", { name: "Gloss mode" })).toBeInTheDocument();
    expect(within(pop).getByRole("slider", { name: "Help while reading" })).toBeInTheDocument();
    await userEvent.click(within(pop).getByRole("switch", { name: "Blanks" }));
    expect(save).toHaveBeenCalledWith({ glossClozes: true });
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("tab", { name: "Cloze" }));
    await userEvent.click(aa);
    pop = await screen.findByRole("dialog", { name: "Reading settings" });
    const meaning = within(pop).getByRole("switch", { name: "English above a blank" });
    expect(meaning).toBeChecked();
    await userEvent.click(meaning);
    expect(meaning).not.toBeChecked();
  });

  it("… offers focus mode, Words from this text and the shortcuts as a keyboard menu", async () => {
    const { history } = setup("/read/t-utrecht");
    const more = await screen.findByRole("button", { name: "More reading options" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    const menu = await screen.findByRole("menu", { name: "More reading options" });
    // Arrow keys move between the items.
    within(menu).getAllByRole("menuitem")[0]!.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(within(menu).getByRole("menuitem", { name: /Focus mode/ })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(document.documentElement).toHaveAttribute("data-reading-focus");
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(document.documentElement).not.toHaveAttribute("data-reading-focus"));

    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Keyboard shortcuts" }));
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Words from this text" }));
    await screen.findByRole("heading", { name: "Words from this text" });
    expect(history.location.pathname).toBe("/read/t-utrecht/words");
  });

  it("edits the text's details from the … menu and shows the new title", async () => {
    const { services } = setup("/read/t-utrecht");
    const update = vi.spyOn(services, "updateTextMeta");
    await userEvent.click(await screen.findByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Edit details…" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    const title = within(dialog).getByLabelText("Title");
    await userEvent.clear(title);
    await userEvent.type(title, "Mijn Utrecht");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith("t-utrecht", { title: "Mijn Utrecht" }),
    );
    expect(await screen.findAllByText("Mijn Utrecht")).not.toHaveLength(0);
  });

  it("opens the word panel on a click and closes it with Esc, focus back on the word", async () => {
    setup("/read/t-utrecht");
    await screen.findAllByText("zus");
    expect(inspector()).toHaveAttribute("inert");
    expect(document.querySelector(".shell")).toHaveAttribute("data-inspector", "closed");
    const zus = screen.getAllByText("zus").find((el) => el.hasAttribute("data-tok"))!;
    await userEvent.click(zus);
    expect(document.querySelector(".shell")).toHaveAttribute("data-inspector", "open");
    expect(inspector()).not.toHaveAttribute("inert");
    expect(await screen.findByRole("heading", { name: /zus/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(inspector()).toHaveAttribute("inert"));
    expect(zus).toHaveFocus();
    expect(zus).not.toHaveAttribute("data-selected", "true");

    // The close button does the same.
    await userEvent.click(zus);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(inspector()).toHaveAttribute("inert"));
  });

  it("a word tapped right after the card closed keeps its card and its mark", async () => {
    setup("/read/t-utrecht");
    await screen.findAllByText("zus");
    const inText = (t: string) => screen.getAllByText(t).find((el) => el.hasAttribute("data-tok"))!;
    const [zus, next] = [inText("zus"), inText("neemt")];
    await userEvent.click(zus);
    await screen.findByRole("heading", { name: /zus/ });
    // As in the browser: the page drawn for the closed card is still to come at the second tap.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      screen.getByRole("button", { name: "Close" }).click();
      await vi.waitFor(() => expect(zus).toHaveFocus());
      expect(zus).toHaveAttribute("data-selected", "true");
      next.click();
      await vi.waitFor(() => expect(next).toHaveAttribute("data-selected", "true"));
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true;
    }
    expect(next).toHaveAttribute("data-selected", "true");
    expect(zus).not.toHaveAttribute("data-selected", "true");
    expect(inspector()).not.toHaveAttribute("inert");
  });
});

describe("Anki write actions in the inspector", () => {
  const ADD = "Add to Anki";
  const cardSays = (line: string) =>
    waitFor(() =>
      expect(document.querySelector(".k-card-foot [role=status]")).toHaveTextContent(line),
    );
  const inspectorButtons = (...names: string[]) =>
    names.forEach((n) => expect(screen.getByRole("button", { name: n })).toBeInTheDocument());

  // One flow: the second page's words are there from the start.
  async function openSecondSegment() {
    await screen.findByText("neemt");
  }

  it("absent word: Mark known adds it as known, then offers Follow your Anki card (Anki mode)", async () => {
    setup("/read/t-utrecht");
    await userEvent.click(await screen.findByText("grachten"));
    await screen.findByRole("button", { name: ADD });
    inspectorButtons("I know it");
    // No deck path on the word: the deck is named only in the Add menu.
    expect(screen.queryByText(/Vuurtoren::Nederlands/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "I know it" }));
    // The card says it, so there is no toast.
    await cardSays("Known, set by hand");
    expect(screen.queryByText(/^Marked as known/)).toBeNull();
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
    // Anki mode: the card's state is Anki's; "Learn it again" is for your own cards.
    expect(screen.queryByRole("button", { name: "Learn it again" })).toBeNull();
    // A second press right after the first counts as a double tap.
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
    await userEvent.click(screen.getByRole("button", { name: /Follow your Anki card/ }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Follow your Anki card/ })).toBeNull(),
    );
  });

  it("absent word: Add to Anki makes a new card, and the card says so", async () => {
    setup("/read/t-utrecht");
    await userEvent.click(await screen.findByText("grachten"));
    await userEvent.click(await screen.findByRole("button", { name: ADD }));
    await cardSays("New card");
    expect(await screen.findByRole("button", { name: /^Learn \S+$/ })).toBeInTheDocument();
  });

  it("absent word: the deck picker sends the word to another deck", async () => {
    const add = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      addToAnki: async (...args) => {
        add(...args);
        return s.addToAnki(...args);
      },
    }));
    await userEvent.click(await screen.findByText("grachten"));
    await userEvent.click(await screen.findByRole("button", { name: /^New cards go to / }));
    await userEvent.click(screen.getByRole("option", { name: /Dutch::Core 2k/ }));
    expect(screen.getByRole("button", { name: "New cards go to Core 2k" })).toBeVisible();
    await userEvent.click(await screen.findByRole("button", { name: ADD }));
    await cardSays("New card");
    expect(add.mock.calls[0]![1]).toEqual({ deck: expect.stringMatching(/Core 2k$/) });
  });

  it("new card: Learn <word> marks it to learn next", async () => {
    const learn = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      learnNext: async (e) => {
        learn(e.anki.status);
        return s.learnNext(e);
      },
    }));
    await openSecondSegment();
    await userEvent.click(await screen.findByText("neemt"));
    await screen.findByRole("button", { name: /^Learn \S+$/ });
    await userEvent.click(screen.getByRole("button", { name: /^Learn \S+$/ }));
    expect(await screen.findByText(/^Marked to learn next: \S+$/)).toBeInTheDocument();
    expect(learn).toHaveBeenCalledWith("new");
    await cardSays("New card");
  });

  it("suspended card: Turn the card on and learn next", async () => {
    setup("/read/t-utrecht");
    await openSecondSegment();
    await userEvent.click(await screen.findByText("reis"));
    await cardSays("Suspended");
    inspectorButtons("Turn the card on and learn next", "I know it");
  });

  it("in progress: status line, Mark known marks it", async () => {
    setup("/read/t-utrecht");
    await openSecondSegment();
    await userEvent.click(await screen.findByText("trein"));
    await cardSays("Learning, due in 6 days");
    await userEvent.click(screen.getByRole("button", { name: "I know it" }));
    await cardSays("Known, set by hand");
  });

  it("Anki unreachable: shows the reason and disables the actions", async () => {
    setup("/read/t-utrecht");
    await openSecondSegment();
    await userEvent.click(await screen.findByText("boek"));
    await cardSays("Anki not reachable. cannot reach http://127.0.0.1:8765");
    expect(screen.getByRole("button", { name: "I know it" })).toBeDisabled();
  });

  it("explains a failed Learn next in Anki in plain words", async () => {
    setup("/read/t-utrecht", (s) => ({
      ...s,
      learnNext: async () => {
        throw new Error("Learn next needs AnkiConnect with API v1 (Anki ≥ 26.08)");
      },
    }));
    await openSecondSegment();
    await userEvent.click(await screen.findByText("neemt"));
    await userEvent.click(await screen.findByRole("button", { name: /^Learn \S+$/ }));
    expect(
      await screen.findByText(/This needs a newer Anki and AnkiConnect\. Update Anki/),
    ).toBeInTheDocument();
  });

  it("has no Ignore button on the word", async () => {
    setup("/read/t-utrecht");
    await userEvent.click(await screen.findByText("grachten"));
    await screen.findByRole("button", { name: ADD });
    expect(screen.queryByRole("button", { name: "Ignore" })).toBeNull();
  });
});

describe("AppShell notices", () => {
  it("shows the storage notice and the demo chip with a way out", async () => {
    const onLeaveDemo = vi.fn();
    setup("/library", undefined, {
      notice: "Data will not be saved here.",
      demo: true,
      onLeaveDemo,
    });
    expect(await screen.findByText("Data will not be saved here.")).toBeInTheDocument();
    expect(screen.getByText("Demo data")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use my data" }));
    expect(onLeaveDemo).toHaveBeenCalled();
  });

  it("shows no banner by default", async () => {
    setup("/");
    await screen.findAllByText("Een dag in Utrecht");
    expect(screen.queryByText("Demo data")).toBeNull();
  });
});

describe("ReaderPage: Cloze in Book mode", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
  });

  it("does not say there are no blanks while the book shows one", async () => {
    // The first page has no blank, the second has one. The book shows both as one flow.
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const view = await s.getReading(id);
        if (!view) return view;
        const [first, ...rest] = view.plans;
        expect(rest.some((p) => p.clozes.length > 0)).toBe(true);
        return { ...view, plans: [{ ...first!, clozes: [] }, ...rest] };
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(document.querySelector("input.k-cloze")).not.toBeNull());
    expect(screen.queryByText(/Cloze hides only words you know well/)).not.toBeInTheDocument();
  });

  it("says so when no page of the text has a blank", async () => {
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const view = await s.getReading(id);
        return view && { ...view, plans: view.plans.map((p) => ({ ...p, clozes: [] })) };
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    expect(await screen.findByText(/Cloze hides only words you know well/)).toBeInTheDocument();
  });
});

describe("ReaderPage: Scroll is the book's flow, scrolling", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
  });
  afterEach(() => restoreLayout());

  const scroller = flowScroller;
  const indexOf = (text: string) => Number(flowWord(text).dataset["i"]);
  const finishes = (s: AppServices) => {
    const finish = vi.fn();
    return {
      finish,
      wrap: (): AppServices => ({
        ...s,
        finishSegment: async (...args) => {
          finish(...args);
          return s.finishSegment(...args);
        },
      }),
    };
  };

  it("shows the whole text as one flow, with no Next, ‹ › or page count", async () => {
    setup("/read/t-utrecht");
    expect(await screen.findByText("zus")).toBeInTheDocument();
    // The second page's words are there too.
    expect(screen.getByText("neemt")).toBeInTheDocument();
    expect(document.querySelector(".scroll-flow")).not.toBeNull();
    expect(document.querySelector(".book")).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Previous page" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
    expect(screen.queryByText(/1 \/ 2|Page 1 of 2/)).toBeNull();
    expect(screen.getByText(/^0% read, \d+ min left$/)).toBeInTheDocument();
  });

  it("records each page passed once, and going back only moves the place", async () => {
    let finish = vi.fn();
    setup("/read/t-utrecht", (s) => {
      const f = finishes(s);
      finish = f.finish;
      return f.wrap();
    });
    await screen.findByText("trein");
    scrollToWord("trein");
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(finish.mock.calls[0]?.[1]).toBe(0);
    expect(await screen.findByText(/^[1-9]\d*% read, \d+ min left$/)).toBeInTheDocument();
    scrollToWord("Ik");
    await waitFor(() => expect(screen.getByText(/^0% read, /)).toBeInTheDocument());
    scrollToWord("trein");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    await passTime(300);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("ends with the credits, Practise these words and Finish; only Finish ends the text", async () => {
    let finish = vi.fn();
    setup("/read/t-utrecht", (s) => {
      const f = finishes(s);
      finish = f.finish;
      return {
        ...f.wrap(),
        getReading: async (id) => {
          const v = await s.getReading(id);
          return v && { ...v, text: { ...v.text, sourceRef: "news:2026-12-01:een-dag" } };
        },
        newsItem: async () => ({ kind: "story", date: "2026-12-01" }) as never,
      };
    });
    // Taps on both pages: the end offers the whole text's words.
    await userEvent.click(await screen.findByText("zus"));
    scrollToWord("trein");
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByText("trein"));
    expect(await screen.findByText(/Written for Vuurtoren/)).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Practice these 2 words" })).toBeInTheDocument();
    // Scrolled to the very end, the text is not finished.
    scroller().scrollTop = 10_000;
    fireEvent.scroll(scroller());
    await passTime(300);
    expect(screen.queryByRole("button", { name: "Read it again" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByRole("button", { name: "Read it again" })).toBeInTheDocument();
    expect(finish.mock.calls.map((c) => c[1])).toEqual([0, 1]);
  });

  it("keeps the tapped words when the app closes in the text, until the text ends", async () => {
    const link = () => screen.queryByRole("link", { name: /^Practice these/ });
    setup("/read/t-utrecht");
    await userEvent.click(await screen.findByText("zus"));
    cleanup();
    restoreLayout();
    // Opened again: one more tap, and the end has both words.
    setup("/read/t-utrecht");
    await userEvent.click(await screen.findByText("trein"));
    await waitFor(() => expect(link()).toHaveTextContent("Practice these 2 words"));
    expect(link()!.getAttribute("href")).toContain("words=zus%2Ctrein&");
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await screen.findByRole("button", { name: "Read it again" });
    cleanup();
    restoreLayout();
    setup("/read/t-utrecht");
    await screen.findByText("zus");
    expect(link()).toBeNull();
  });

  it("another text has none of the words tapped in this one", async () => {
    setup("/read/t-utrecht");
    await userEvent.click(await screen.findByText("zus"));
    await userEvent.click(await screen.findByText("trein"));
    cleanup();
    restoreLayout();
    setup("/read/t-weer");
    await screen.findByRole("button", { name: "Finish" });
    expect(screen.queryByRole("link", { name: /^Practice these/ })).toBeNull();
  });

  it("the credits show once: at the end of the text in Scroll, on the finish screen in Book", async () => {
    const credit = () => screen.queryAllByText(/Written for Vuurtoren/);
    const news = (s: AppServices): AppServices => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        return v && { ...v, text: { ...v.text, sourceRef: "news:2026-12-01:een-dag" } };
      },
      newsItem: async () => ({ kind: "story", date: "2026-12-01" }) as never,
    });
    setup("/read/t-utrecht", news);
    await waitFor(() => expect(credit()).toHaveLength(1));
    cleanup();
    restoreLayout();
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    setup("/read/t-utrecht", news);
    await screen.findByText("zus");
    expect(credit()).toHaveLength(0);
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await screen.findByRole("button", { name: "Read it again" });
    await waitFor(() => expect(credit()).toHaveLength(1));
  });

  it("saves the place after the pause and reopens on that word", async () => {
    const save = vi.fn();
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      savePlace: async (...args) => {
        save(...args);
        return s.savePlace!(...args);
      },
    }));
    await screen.findByText("grachten");
    scrollToWord("grachten");
    await passTime(500);
    // Not yet: the place waits for the reader to stop.
    expect(save).not.toHaveBeenCalled();
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const at = indexOf("grachten");
    const { tokens } = (await services.getReading("t-utrecht"))!;
    expect(save.mock.calls[0]).toEqual(["t-utrecht", 0, tokens[at]!.start]);

    // Opened again later (a new start of the app: nothing cached).
    cleanup();
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/read/t-utrecht"] })}
      />,
    );
    await screen.findByText("grachten");
    await waitFor(() => expect(scroller().scrollTop).toBe(at * LINE));
  });

  it("saves one place for one word, also when it is reported again", async () => {
    const save = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      savePlace: async (...args) => {
        save(...args);
        return s.savePlace!(...args);
      },
    }));
    await screen.findByText("grachten");
    scrollToWord("grachten");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 4000 });
    // The same word again (a small scroll within its line).
    scroller().scrollTop += 5;
    fireEvent.scroll(scroller());
    await passTime(2000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("opens a text read before without a saved word at the start of its last page", async () => {
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        if (!v) return v;
        const text = { ...v.text, lastSegment: 1 };
        delete text.place;
        return { ...v, text };
      },
    }));
    await screen.findByText("Vandaag");
    await waitFor(() => expect(scroller().scrollTop).toBe(indexOf("Vandaag") * LINE));
    expect(screen.getByText(/^[1-9]\d*% read, \d+ min left$/)).toBeInTheDocument();
  });

  it("opens a new text in Scroll when Scroll is set", async () => {
    setup("/read/t-markt");
    expect(await screen.findByText("buurvrouw")).toBeInTheDocument();
    expect(document.querySelector(".scroll-flow")).not.toBeNull();
    expect(scroller().scrollTop).toBe(0);
  });

  it("keeps the word when the pages are switched to Book and back", async () => {
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    scrollToWord("grachten");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    const settings = () => screen.getByRole("button", { name: "Reading settings" });
    await userEvent.click(settings());
    await userEvent.click(await screen.findByRole("radio", { name: "Book" }));
    await waitFor(() => expect(document.querySelector(".book")).not.toBeNull());
    await userEvent.click(screen.getByRole("radio", { name: "Scroll" }));
    await waitFor(() => expect(document.querySelector(".scroll-flow")).not.toBeNull());
    await waitFor(() => expect(scroller().scrollTop).toBe(indexOf("grachten") * LINE));
  });
});

describe("ReaderPage: while the analysis runs", () => {
  for (const pages of ["turn", "scroll"]) {
    it(`shows the text plain in ${pages === "turn" ? "Book" : "Scroll"}`, async () => {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages }));
      setup("/read/t-utrecht", (s) => ({
        ...s,
        getReading: async (id) => {
          const v = await s.getReading(id);
          return v && { ...v, tokens: [], plans: [], analysisPending: true };
        },
      }));
      expect(await screen.findByRole("article")).toHaveTextContent(/trein/);
      expect(document.querySelector(".book, .scroll-flow, .k-tok")).toBeNull();
    });
  }
});

describe("ReaderPage: Show answers opens the blanks on screen", () => {
  let restoreLayout = () => {};
  afterEach(() => {
    restoreLayout();
    restoreLayout = () => {};
  });

  /**
   * The text in short pages that start at these words, each with the blanks given, opened at
   * the saved word `at` (or at the start).
   */
  const inPages =
    (pages: { first: string; blanks: string[] }[], at?: string) =>
    (s: AppServices): AppServices => ({
      ...s,
      getReading: async (id: string) => {
        const v = await s.getReading(id);
        if (!v) return v;
        const word = (w: string) =>
          v.tokens.find((t) => v.text.content.slice(t.start, t.end) === w)!;
        const starts = pages.map((p) => word(p.first).start);
        const all = v.plans.flatMap((p) => p.tokens);
        const place = at
          ? { segment: segmentOf(starts, word(at).start), char: word(at).start }
          : null;
        return {
          ...v,
          text: { ...v.text, ...(place ? { place, lastSegment: place.segment } : {}) },
          plans: starts.map((charStart, k) => {
            const charEnd = starts[k + 1] ?? v.text.content.length;
            const inPage = (i: number) =>
              v.tokens[i]!.start >= charStart && v.tokens[i]!.start < charEnd;
            const clozes = pages[k]!.blanks.map((b) => word(b).i);
            return {
              ...v.plans[0]!,
              segment: { ...v.plans[0]!.segment, index: k, charStart, charEnd },
              tokens: all
                .filter((t) => inPage(t.i))
                .map((t) =>
                  clozes.includes(t.i)
                    ? { ...t, label: "cloze" as const }
                    : t.label === "cloze"
                      ? { ...t, label: "known" as const }
                      : t,
                ),
              clozes,
            };
          }),
        };
      },
    });
  const segmentOf = (starts: number[], char: number) => starts.filter((s) => s <= char).length - 1;
  /**
   * The blanks still open, by the word they hide. An open blank is an input with no token index;
   * an opened one is the word, with its index.
   */
  const openBlanks = async (services: AppServices) => {
    const v = (await services.getReading("t-utrecht"))!;
    const text = new Map(v.tokens.map((t) => [t.i, v.text.content.slice(t.start, t.end)]));
    return v.plans
      .flatMap((p) => p.clozes)
      .filter((i) => !document.querySelector(`.k-tok[data-i="${i}"]`))
      .map((i) => text.get(i)!);
  };
  const showAnswers = async () => {
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Show answers" }));
  };

  it("Show answers opens every blank on screen (Scroll, two pages on screen)", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    // «zus» and «woont» are on screen, on two pages; «trein» is further down, on a third.
    const finish = vi.fn();
    const { services } = setup("/read/t-utrecht", (s) => {
      const paged = inPages([
        { first: "Ik", blanks: ["zus"] },
        { first: "Ze", blanks: ["woont"] },
        { first: "Vandaag", blanks: ["trein"] },
      ])(s);
      return {
        ...paged,
        finishSegment: async (...args) => {
          finish(...args);
          return paged.finishSegment(...args);
        },
      };
    });
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(document.querySelectorAll("input.k-cloze")).toHaveLength(3));
    await showAnswers();
    await waitFor(async () => expect(await openBlanks(services)).toEqual(["trein"]));
    // Each page's own blank counts as revealed, once, and only where it was opened.
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(3));
    expect(finish.mock.calls.map((c) => [c[1], c[2].blankCredits])).toEqual([
      [0, [0]],
      [1, [0]],
      [2, []],
    ]);
  });

  it("Show answers in Book opens the blanks on the screen, on every page it shows", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    // Four words a screen. The first screen holds «Ik bel» (page 0) and «mijn zus» (page 1); the
    // text opens at the saved «mijn», in the middle of that screen.
    restoreLayout = fakeBookLayout();
    const { services } = setup(
      "/read/t-utrecht",
      inPages(
        [
          { first: "Ik", blanks: ["bel"] },
          { first: "mijn", blanks: ["zus"] },
          { first: "Ze", blanks: ["woont"] },
        ],
        "mijn",
      ),
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(document.querySelectorAll("input.k-cloze")).toHaveLength(3));
    await showAnswers();
    await waitFor(async () => expect(await openBlanks(services)).toEqual(["woont"]));
  });

  it("the answers shown stay open when the reader goes from Scroll to Book", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const { services } = setup(
      "/read/t-utrecht",
      inPages([
        { first: "Ik", blanks: ["zus"] },
        { first: "Vandaag", blanks: ["trein"] },
      ]),
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(document.querySelectorAll("input.k-cloze")).toHaveLength(2));
    await showAnswers();
    await waitFor(async () => expect(await openBlanks(services)).toEqual(["trein"]));
    act(() => writePrefs({ ...readPrefs(), pages: "turn" }));
    await waitFor(() => expect(document.querySelector(".book")).not.toBeNull());
    expect(await openBlanks(services)).toEqual(["trein"]);
  });

  it("opens a blank at the edge of the screen, and none the reader has not reached", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    // The fourth screen holds «mooie stad met veel»: the end of page 0, hidden, and the start of
    // page 1. «grachten», the blank of page 1, is on the next screen.
    restoreLayout = fakeBookLayout();
    const { services } = setup(
      "/read/t-utrecht",
      inPages(
        [
          { first: "Ik", blanks: ["mooie"] },
          { first: "stad", blanks: ["grachten"] },
          { first: "Vandaag", blanks: ["trein"] },
        ],
        "met",
      ),
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(document.querySelectorAll("input.k-cloze")).toHaveLength(3));
    await showAnswers();
    await waitFor(async () => expect(await openBlanks(services)).toEqual(["grachten", "trein"]));
  });

  /**
   * The text whose later pages get other blanks once page 0 is recorded, as the moved blank cut
   * gives them: «Utrecht» for «woont» on page 1, «boek» for «trein» on page 2.
   */
  const withNewBlanks = () => {
    const finish = vi.fn();
    let recorded = false;
    const pages = (one: string, two: string) =>
      inPages([
        { first: "Ik", blanks: ["zus"] },
        { first: "Ze", blanks: [one] },
        { first: "Vandaag", blanks: [two] },
      ]);
    const wrap = (s: AppServices): AppServices => ({
      ...s,
      getReading: (id) =>
        (recorded ? pages("Utrecht", "boek") : pages("woont", "trein"))(s).getReading(id),
      finishSegment: async (...args) => {
        finish(...args);
        const stair = await s.finishSegment(...args);
        recorded = true;
        return stair;
      },
    });
    return { finish, wrap };
  };
  const tokenOf = async (services: AppServices, word: string) => {
    const v = (await services.getReading("t-utrecht"))!;
    return v.tokens.find((t) => v.text.content.slice(t.start, t.end) === word)!.i;
  };
  const isHidden = (i: number) => document.querySelector(`input[data-blank="${i}"]`) !== null;

  for (const [how, credit] of [
    ["opened with Show answers", 0],
    ["answered", 1],
  ] as const)
    it(`a page with a blank ${how} keeps its blanks when the page before it is recorded`, async () => {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
      restoreLayout = fakeFlowLayout();
      const { finish, wrap } = withNewBlanks();
      const { services } = setup("/read/t-utrecht", wrap);
      const [woont, utrecht, boek] = await Promise.all(
        ["woont", "Utrecht", "boek"].map((w) => tokenOf(services, w)),
      );
      await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
      await waitFor(() => expect(isHidden(woont!)).toBe(true));
      if (credit === 0) await showAnswers();
      else
        await userEvent.type(
          document.querySelector(`input[data-blank="${woont}"]`)!,
          "woont{Enter}",
        );
      await waitFor(() => expect(isHidden(woont!)).toBe(false));
      scrollToWord("Ze");
      // Page 2 is untouched, so it gets its new plan.
      await waitFor(() => expect(isHidden(boek!)).toBe(true));
      expect(isHidden(utrecht!)).toBe(false);
      await userEvent.click(screen.getByRole("button", { name: "Finish" }));
      await waitFor(() => expect(finish).toHaveBeenCalledTimes(3));
      expect(finish.mock.calls[1]!.slice(1)).toMatchObject([1, { blankCredits: [credit] }]);
    });

  it("a page with a tapped word keeps its blanks when the page before it is recorded", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const { wrap } = withNewBlanks();
    const { services } = setup("/read/t-utrecht", wrap);
    const [woont, utrecht, boek] = await Promise.all(
      ["woont", "Utrecht", "boek"].map((w) => tokenOf(services, w)),
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(isHidden(woont!)).toBe(true));
    await userEvent.click(flowWord("stad"));
    scrollToWord("Ze");
    await waitFor(() => expect(isHidden(boek!)).toBe(true));
    expect(isHidden(woont!)).toBe(true);
    expect(isHidden(utrecht!)).toBe(false);
  });

  /** The same text, whose plans change once a word is known. */
  const withNewBlanksOnceKnown = () => {
    const finish = vi.fn();
    let known = false;
    const pages = (one: string, two: string) =>
      inPages([
        { first: "Ik", blanks: ["zus"] },
        { first: "Ze", blanks: [one] },
        { first: "Vandaag", blanks: [two] },
      ]);
    const wrap = (s: AppServices): AppServices => ({
      ...s,
      getReading: (id) =>
        (known ? pages("Utrecht", "boek") : pages("woont", "trein"))(s).getReading(id),
      markKnown: async (...args) => {
        const done = await s.markKnown(...args);
        known = true;
        return done;
      },
      finishSegment: async (...args) => {
        finish(...args);
        return s.finishSegment(...args);
      },
    });
    return { finish, wrap };
  };
  const iKnow = async (word: string) => {
    await userEvent.click(flowWord(word));
    await userEvent.click(await screen.findByRole("button", { name: "I know it" }));
    expect(await screen.findByText(/^, set by hand$/)).toBeInTheDocument();
  };

  for (const [how, credit] of [
    ["opened with Show answers", 0],
    ["answered", 1],
  ] as const)
    it(`a page with a blank ${how} keeps its blanks when a word of another page is known`, async () => {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
      restoreLayout = fakeFlowLayout();
      const { finish, wrap } = withNewBlanksOnceKnown();
      const { services } = setup("/read/t-utrecht", wrap);
      const [woont, utrecht, boek] = await Promise.all(
        ["woont", "Utrecht", "boek"].map((w) => tokenOf(services, w)),
      );
      await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
      await waitFor(() => expect(isHidden(woont!)).toBe(true));
      if (credit === 0) await showAnswers();
      else
        await userEvent.type(
          document.querySelector(`input[data-blank="${woont}"]`)!,
          "woont{Enter}",
        );
      await waitFor(() => expect(isHidden(woont!)).toBe(false));
      await iKnow("bel");
      // Page 2 is untouched, so it gets its new plan.
      await waitFor(() => expect(isHidden(boek!)).toBe(true));
      expect(isHidden(utrecht!)).toBe(false);
      await userEvent.click(screen.getByRole("button", { name: "Finish" }));
      await waitFor(() => expect(finish).toHaveBeenCalledTimes(3));
      expect(finish.mock.calls[1]!.slice(1)).toMatchObject([1, { blankCredits: [credit] }]);
    });

  it("a page whose word is known keeps its blanks, and the word shows as known", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const { wrap } = withNewBlanksOnceKnown();
    const { services } = setup("/read/t-utrecht", wrap);
    const [woont, utrecht, boek] = await Promise.all(
      ["woont", "Utrecht", "boek"].map((w) => tokenOf(services, w)),
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(isHidden(woont!)).toBe(true));
    const label = () => flowWord("grachten").dataset["label"];
    expect(label()).toBe("gloss");
    await iKnow("grachten");
    await waitFor(() => expect(isHidden(boek!)).toBe(true));
    expect(isHidden(woont!)).toBe(true);
    expect(isHidden(utrecht!)).toBe(false);
    expect(label()).toBe("known");
  });

  it("a word to learn next shows as learning on a later page that keeps its blanks", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    setup("/read/t-utrecht", (s) => ({
      ...inPages([
        { first: "Ik", blanks: ["zus"] },
        { first: "Vandaag", blanks: ["trein"] },
      ])(s),
      // The demo's own learnNext leaves the word's label in the text as it was.
      learnNext: async (e) => {
        const at = await s.learnNext(e);
        await s.setWordState(e.key, "learning");
        return at;
      },
    }));
    await waitFor(() => expect(flowWord("neemt")).toBeDefined());
    expect(flowWord("neemt").dataset["label"]).not.toBe("learning");
    await userEvent.click(flowWord("neemt"));
    await userEvent.click(await screen.findByRole("button", { name: /^Learn \S+$/ }));
    await waitFor(() => expect(flowWord("neemt").dataset["label"]).toBe("learning"));
  });

  it("the current page keeps its answered blank after the reader goes on, also after a known word", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    let known = false;
    const pages = (zero: string) =>
      inPages([
        { first: "Ik", blanks: [zero] },
        { first: "Ze", blanks: ["woont"] },
        { first: "Vandaag", blanks: ["trein"] },
      ]);
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: (id) => pages(known ? "mijn" : "zus")(s).getReading(id),
      markKnown: async (...args) => {
        const done = await s.markKnown(...args);
        known = true;
        return done;
      },
    }));
    const [zus, mijn] = await Promise.all(["zus", "mijn"].map((w) => tokenOf(services, w)));
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(isHidden(zus!)).toBe(true));
    await userEvent.type(document.querySelector(`input[data-blank="${zus}"]`)!, "zus{Enter}");
    await iKnow("grachten");
    scrollToWord("Vandaag");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    await waitFor(async () =>
      expect((await services.getReading("t-utrecht"))!.text.lastSegment).toBeGreaterThan(0),
    );
    expect(isHidden(mijn!)).toBe(false);
  });

  it("Show answers later on leaves the blanks opened before open", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const { services } = setup(
      "/read/t-utrecht",
      inPages([
        { first: "Ik", blanks: ["zus"] },
        { first: "Vandaag", blanks: ["trein", "boek"] },
      ]),
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(document.querySelectorAll("input.k-cloze")).toHaveLength(3));
    await showAnswers();
    await waitFor(async () => expect(await openBlanks(services)).toEqual(["trein", "boek"]));
    scrollToWord("Vandaag");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    await showAnswers();
    // «boek» is on the same page as «trein», below the screen.
    await waitFor(async () => expect(await openBlanks(services)).toEqual(["boek"]));
  });
});

describe("ReaderPage: what counts as read", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
  });
  afterEach(() => restoreLayout());

  /** Open the story with its seen ranges watched; `seen` gets [start, end] of each. */
  const open = () => {
    const seen = vi.fn();
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      recordSeen: async (textId, start, end, at) => {
        seen(start, end);
        return s.recordSeen!(textId, start, end, at);
      },
    }));
    const item = async () => (await services.listTexts()).find((t) => t.id === "t-utrecht")!;
    return { seen, services, item };
  };
  const scrollTo = (top: number) => {
    flowScroller().scrollTop = top;
    fireEvent.scroll(flowScroller());
  };
  const finish = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await screen.findByRole("button", { name: "Read it again" });
  };

  it("a screen read for 2 s is recorded when the reader moves on; one passed in less is not", async () => {
    const { seen } = open();
    await screen.findByText("trein");
    await passTime(2100);
    expect(seen).not.toHaveBeenCalled();
    scrollToWord("trein");
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    expect(seen.mock.calls[0]![0]).toBe(0);
    // Gone on within 2 s: that screen is not recorded.
    await passTime(1500);
    scrollTo(10_000);
    await passTime(300);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("a fast scroll past the pages to the end and Finish record no page and finish nothing", async () => {
    const { seen, item } = open();
    await screen.findByText("trein");
    scrollTo(10_000);
    await passTime(300);
    await finish();
    expect(seen).not.toHaveBeenCalled();
    const t = await item();
    // The pages move the place to the end, as unseen pages; the text is not read.
    expect(t.lastSegment).toBe(t.pages);
    expect(isFinished(t)).toBe(false);
  });

  it("a fast scroll to the end and Finish leave the whole text's minutes to read", async () => {
    const { item } = open();
    await screen.findByText("trein");
    const fresh = minutesLeft(await item(), 100);
    expect(fresh).toBeGreaterThan(0);
    scrollTo(10_000);
    await passTime(300);
    await finish();
    expect(minutesLeft(await item(), 100)).toBe(fresh);
  });

  /** Scroll's line under the text, and its minutes left. */
  const throughLine = () => document.querySelector(".scroll-left")?.textContent ?? "";
  const minutesOn = () => Number(/(\d+) min left/.exec(throughLine())?.[1]);

  it("Scroll's line says how far through, and a fast scroll to the end leaves the minutes", async () => {
    // A slow reader, so the short story has minutes enough to tell the counts apart.
    localStorage.setItem("vuurtoren-reading-wpm", "10");
    const { item } = open();
    await screen.findByText("trein");
    await waitFor(() => expect(throughLine()).toMatch(/^0% read, \d+ min left$/));
    const minutes = minutesOn();
    expect(minutes).toBe(minutesLeft(await item(), 10));
    expect(minutes).toBeGreaterThan(2);
    // Fast, to the last line.
    const toks = document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]");
    const last = Number(toks[toks.length - 1]!.dataset["i"]);
    for (let top = 0; top < last * LINE; top += 200) {
      scrollTo(top);
      await passTime(100);
    }
    scrollTo(last * LINE);
    await passTime(300);
    await waitFor(() =>
      expect(throughLine()).toMatch(new RegExp(`^[1-9]\\d*% read, ${minutes} min left$`)),
    );
  });

  it("Book's minutes left count what is not seen yet: a scrub to the last screen leaves them", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    localStorage.setItem("vuurtoren-reading-wpm", "10");
    restoreLayout();
    restoreLayout = fakeBookLayout();
    const { item } = open();
    const scrub = await screen.findByRole("slider", { name: "Where in the text" });
    await waitFor(() => expect(Number(scrub.getAttribute("max"))).toBeGreaterThan(4));
    const bookMinutes = () =>
      Number(/(\d+) min left/.exec(document.querySelector(".book-left")?.textContent ?? "")?.[1]);
    const minutes = minutesLeft(await item(), 10);
    await waitFor(() => expect(bookMinutes()).toBe(minutes));
    expect(minutes).toBeGreaterThan(2);
    const pages = Number(scrub.getAttribute("max"));
    fireEvent.change(scrub, { target: { value: String(pages) } });
    fireEvent.keyUp(scrub);
    await waitFor(() => expect(scrub).toHaveValue(String(pages)));
    await passTime(300);
    expect(bookMinutes()).toBe(minutes);
  });

  /** Where token `i` of the story starts. */
  const charAt = (services: AppServices, i: number) =>
    services.getReading("t-utrecht").then((v) => v!.tokens[i]!.start);

  it("Book: a new cut counts no words before the place, and the page itself counts once", async () => {
    localStorage.setItem(
      "vuurtoren-reader-prefs",
      JSON.stringify({ pages: "turn", turn: "none", size: 2 }),
    );
    restoreLayout();
    restoreLayout = fakeBookLayout();
    const { seen, services } = open();
    await screen.findByText("trein");
    const line = () => document.querySelector(".book-left")!.textContent!;
    // On at once to page 3: token 8 is its first word.
    for (const n of [2, 3]) {
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await waitFor(() => expect(line()).toMatch(new RegExp(`^Page ${n} of`)));
    }
    await passTime(2100);
    // Cut again: the page now starts two words earlier.
    restoreLayout();
    restoreLayout = fakeBookLayout(2);
    cutAgain();
    await passTime(2500);
    // And cut as it was.
    restoreLayout();
    restoreLayout = fakeBookLayout();
    cutAgain();
    await passTime(2500);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(seen).toHaveBeenCalled());
    await passTime(300);
    const ranges = (seen.mock.calls as [number, number][]).toSorted((a, b) => a[0] - b[0]);
    expect(ranges[0]![0]).toBe(await charAt(services, 8));
    ranges.forEach(([start], k) => {
      if (k > 0) expect(start).toBeGreaterThanOrEqual(ranges[k - 1]![1]);
    });
    // Turned back by the learner, the page before counts as any page.
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    await waitFor(() => expect(line()).toMatch(/^Page 2 of/));
    await passTime(2100);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    const four = await charAt(services, 4);
    await waitFor(() => expect(seen.mock.calls.some(([start]) => start === four)).toBe(true));
  });

  it("Book: a text opened at its place counts from that word, not from the page's first", async () => {
    localStorage.setItem(
      "vuurtoren-reader-prefs",
      JSON.stringify({ pages: "turn", turn: "none", size: 2 }),
    );
    restoreLayout();
    restoreLayout = fakeBookLayout();
    const seen = vi.fn();
    let char = 0;
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const v = (await s.getReading(id))!;
        // The page starts at token 8.
        char = v.tokens[10]!.start;
        return { ...v, text: { ...v.text, place: { segment: 0, char } } };
      },
      recordSeen: async (_, start, end) => void seen(start, end),
    }));
    await screen.findByText("trein");
    await waitFor(() =>
      expect(document.querySelector(".book-left")!.textContent).toMatch(/^Page 3 of/),
    );
    await passTime(2100);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    expect(seen.mock.calls[0]![0]).toBe(char);
  });

  it("Scroll's minutes drop as screens are read for 2 s", async () => {
    localStorage.setItem("vuurtoren-reading-wpm", "10");
    open();
    await screen.findByText("trein");
    await waitFor(() => expect(throughLine()).toMatch(/^0% read/));
    const before = minutesOn();
    const words = document.querySelectorAll(".scroll-flow .k-tok[data-i]").length;
    for (let top = 0; top < (words * LINE) / 2; top += 100) {
      scrollTo(top);
      await passTime(2200);
    }
    await waitFor(() => expect(minutesOn()).toBeLessThan(before));
  });

  it("a fast scroll and Finish add no page to the stats and leave the staircase", async () => {
    const { services } = open();
    await screen.findByText("trein");
    const before = (await services.getReading("t-utrecht"))!.staircase;
    scrollTo(10_000);
    await passTime(300);
    await finish();
    expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 0 });
    expect((await services.getReading("t-utrecht"))!.staircase).toEqual(before);
  });

  it("Book: a scrub and Finish add no page to the stats and leave the staircase", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    restoreLayout();
    restoreLayout = fakeBookLayout();
    const { services } = open();
    const scrub = await screen.findByRole("slider", { name: "Where in the text" });
    await waitFor(() => expect(Number(scrub.getAttribute("max"))).toBeGreaterThan(4));
    const before = (await services.getReading("t-utrecht"))!.staircase;
    const pages = Number(scrub.getAttribute("max"));
    fireEvent.change(scrub, { target: { value: String(pages) } });
    fireEvent.keyUp(scrub);
    await waitFor(() => expect(scrub).toHaveValue(String(pages)));
    // Turning past the last screen finishes, as Finish does.
    scrub.blur();
    await userEvent.keyboard("{ArrowRight}");
    await screen.findByRole("button", { name: "Read it again" });
    expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 0 });
    expect((await services.getReading("t-utrecht"))!.staircase).toEqual(before);
  });

  it("reading page by page counts each page, as before", async () => {
    const { services } = open();
    await screen.findByText("trein");
    await passTime(2100);
    scrollToWord("trein");
    await waitFor(async () =>
      expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 1 }),
    );
  });

  it("reading every screen for 2 s finishes the text", async () => {
    const { seen, item } = open();
    await screen.findByText("trein");
    const words = document.querySelectorAll(".scroll-flow .k-tok[data-i]").length;
    for (let top = 0; top < words * LINE; top += 100) {
      scrollTo(top);
      await passTime(2200);
    }
    await finish();
    expect(seen).toHaveBeenCalled();
    expect(isFinished(await item())).toBe(true);
  });

  it("the app hidden writes the screen read for 2 s, and timing starts again on return", async () => {
    const { seen } = open();
    await screen.findByText("trein");
    await passTime(2100);
    let hidden = true;
    const prop = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(seen).toHaveBeenCalledTimes(1);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    // Back for under 2 s, then away again: nothing more.
    await passTime(1000);
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(seen).toHaveBeenCalledTimes(1);
    prop.mockRestore();
  });

  it("a range that could not be saved is tried once more", async () => {
    const tries = vi.fn();
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      recordSeen: async (...args) => {
        tries();
        if (tries.mock.calls.length === 1) throw new Error("Disk is full");
        return s.recordSeen!(...args);
      },
    }));
    await screen.findByText("trein");
    await passTime(2100);
    scrollToWord("trein");
    await waitFor(() => expect(tries).toHaveBeenCalledTimes(2));
    expect(await services.seenRanges!("t-utrecht")).toHaveLength(1);
  });

  it("a range whose two saves fail does not count its page as read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tries = vi.fn();
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      recordSeen: async () => {
        tries();
        throw new Error("Disk is full");
      },
    }));
    await screen.findByText("trein");
    await passTime(2100);
    scrollToWord("trein");
    await waitFor(() => expect(tries).toHaveBeenCalledTimes(2));
    // The page is still recorded, for the place, but not as read.
    await waitFor(async () =>
      expect((await services.getReading("t-utrecht"))!.text.lastSegment).toBeGreaterThan(0),
    );
    expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 0 });
    expect(warn).toHaveBeenCalledWith("Could not record what was read:", expect.any(Error));
    warn.mockRestore();
  });

  it("Mark as not read writes the screen read before the reset and nothing after it", async () => {
    const calls: string[] = [];
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        return v && { ...v, text: { ...v.text, lastSegment: 1 } };
      },
      recordSeen: async (...args) => {
        calls.push("seen");
        return s.recordSeen!(...args);
      },
      markNotRead: async (id) => {
        calls.push("reset");
        return s.markNotRead!(id);
      },
    }));
    await screen.findByText("trein");
    await passTime(2100);
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark as not read" }));
    await waitFor(() => expect(calls).toContain("reset"));
    await passTime(3000);
    expect(calls).toEqual(["seen", "reset"]);
    expect(await services.seenRanges!("t-utrecht")).toEqual([]);
  });

  it("Book: a scrub past a page and back, then reading it, counts the page once", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    restoreLayout();
    // Four words a screen.
    restoreLayout = fakeBookLayout();
    const pages: { seg: number; seen: boolean | undefined }[] = [];
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (textId, seg, outcome) => {
        pages.push({ seg, seen: outcome.seen });
        return s.finishSegment(textId, seg, outcome);
      },
    }));
    const scrub = await screen.findByRole("slider", { name: "Where in the text" });
    await waitFor(() => expect(Number(scrub.getAttribute("max"))).toBeGreaterThan(4));
    const before = (await services.getReading("t-utrecht"))!.staircase;
    const plans = (await services.getReading("t-utrecht"))!.plans;
    // The first screen that starts on the second page, then one screen further: the scrub
    // overshoots.
    const second = Math.ceil(plans[1]!.segment.tokenStart / 4) + 1;
    fireEvent.change(scrub, { target: { value: String(second + 1) } });
    fireEvent.keyUp(scrub);
    await waitFor(() => expect(pages).toEqual([{ seg: 0, seen: false }]));
    // Back to the start, and every screen of the first page read for 2 s.
    fireEvent.change(scrub, { target: { value: "1" } });
    fireEvent.keyUp(scrub);
    await waitFor(() => expect(scrub).toHaveValue("1"));
    scrub.blur();
    for (let n = 1; n < second; n++) {
      await passTime(2100);
      await userEvent.keyboard("{ArrowRight}");
      await waitFor(() => expect(scrub).toHaveValue(String(n + 1)));
    }
    await waitFor(() =>
      expect(pages).toEqual([
        { seg: 0, seen: false },
        { seg: 0, seen: true },
      ]),
    );
    await waitFor(async () =>
      expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 1 }),
    );
    expect((await services.getReading("t-utrecht"))!.staircase).not.toEqual(before);
  });

  it("a page read, then read again on a visit soon after, counts once", async () => {
    const pages: { seg: number; seen: boolean | undefined }[] = [];
    const { history } = setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (textId, seg, outcome) => {
        pages.push({ seg, seen: outcome.seen });
        return s.finishSegment(textId, seg, outcome);
      },
    }));
    await screen.findByText("trein");
    await passTime(2100);
    scrollToWord("trein");
    await waitFor(() => expect(pages).toEqual([{ seg: 0, seen: true }]));
    // Away and back within the app's 30 s: the reader opens on the cached reading view.
    act(() => history.push("/"));
    await waitFor(() => expect(screen.queryByText("trein")).toBeNull());
    await passTime(1000);
    act(() => history.push("/read/t-utrecht"));
    await screen.findByText("trein");
    await passTime(2100);
    scrollTo(0);
    await passTime(1000);
    await passTime(2100);
    scrollToWord("trein");
    await passTime(3000);
    expect(pages).toEqual([{ seg: 0, seen: true }]);
  });

  it("a page passed unseen in an earlier visit counts once it is read", async () => {
    const pages: { seg: number; seen: boolean | undefined }[] = [];
    const { services } = setup("/read/t-utrecht", (s) => ({
      ...s,
      // An earlier visit passed the first two pages without seeing them: the place is after them.
      getReading: async (id) => {
        const v = await s.getReading(id);
        return v && { ...v, text: { ...v.text, lastSegment: 2 }, readPages: [] };
      },
      finishSegment: async (textId, seg, outcome) => {
        pages.push({ seg, seen: outcome.seen });
        return s.finishSegment(textId, seg, outcome);
      },
    }));
    await screen.findByText("trein");
    // Opened at the place; back to the start once it settled, and read there for 2 s.
    await passTime(2100);
    scrollTo(0);
    await passTime(1000);
    await passTime(2100);
    scrollToWord("trein");
    await waitFor(() => expect(pages).toEqual([{ seg: 0, seen: true }]));
    await waitFor(async () =>
      expect((await services.activity(1)).at(-1)).toMatchObject({ pages: 1 }),
    );
  });

  it("Book: a scrub across the pages records none of them, only the page it rests on", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    restoreLayout();
    // Four words a screen.
    restoreLayout = fakeBookLayout();
    const { seen } = open();
    const scrub = await screen.findByRole("slider", { name: "Where in the text" });
    await waitFor(() => expect(Number(scrub.getAttribute("max"))).toBeGreaterThan(4));
    const pages = Number(scrub.getAttribute("max"));
    fireEvent.change(scrub, { target: { value: String(pages - 1) } });
    fireEvent.keyUp(scrub);
    await waitFor(() => expect(scrub).toHaveValue(String(pages - 1)));
    await passTime(2100);
    expect(seen).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    // The four words of the screen it rested on, well past the first screens.
    const [start, end] = seen.mock.calls[0]! as [number, number];
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
  });
});

describe("ReaderPage: the reading controls on a phone", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("go 4 s after the last touch on them, and a touch on the bar starts the 4 s again", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("max-width"),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    const html = document.documentElement;
    await waitFor(() => expect(html).toHaveAttribute("data-book-bare"));
    // From here the clock moves only when the test moves it.
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Reading controls" }));
    expect(html).not.toHaveAttribute("data-book-bare");
    await passTime(3900);
    expect(html).not.toHaveAttribute("data-book-bare");
    await passTime(100);
    expect(html).toHaveAttribute("data-book-bare");

    fireEvent.click(screen.getByRole("button", { name: "Reading controls" }));
    await passTime(3000);
    fireEvent.pointerDown(document.querySelector(".rbar")!);
    await passTime(3900);
    expect(html).not.toHaveAttribute("data-book-bare");
    await passTime(100);
    expect(html).toHaveAttribute("data-book-bare");
  });
});

describe("ReaderPage: every tap counts, wherever it is in the flow", () => {
  const lookups = (s: AppServices, seen: string[]): AppServices => ({
    ...s,
    recordLookup: async (textId, key) => {
      seen.push(key);
      return s.recordLookup(textId, key);
    },
  });

  it("Scroll: a word of the next page, tapped while the first is current, is a look-up", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    const seen: string[] = [];
    setup("/read/t-utrecht", (s) => lookups(s, seen));
    await userEvent.click(await screen.findByText("zus"));
    // "trein" is on the second page; the first is still the current one.
    await userEvent.click(screen.getByText("trein"));
    await waitFor(() => expect(seen).toHaveLength(2));
    expect(await screen.findByRole("link", { name: "Practice these 2 words" })).toBeInTheDocument();
  });

  it("Book: a word on the next page of the spread is a look-up", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    const seen: string[] = [];
    setup("/read/t-utrecht", (s) => lookups(s, seen));
    await screen.findByText("trein");
    await userEvent.click(screen.getByText("trein"));
    await waitFor(() => expect(seen).toHaveLength(1));
  });

  it("Scroll: a blank on the next page teaches the learner model", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    const answered = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      recordClozeAnswer: async (...args) => {
        answered(...args);
        return s.recordClozeAnswer(...args);
      },
    }));
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    // The last blank of the flow is on the second page; the first page is current.
    const input = await waitFor(() => {
      const all = document.querySelectorAll<HTMLInputElement>("input.k-cloze");
      expect(all.length).toBeGreaterThan(1);
      return all[all.length - 1]!;
    });
    await userEvent.type(input, "x{Enter}");
    await waitFor(() => expect(answered).toHaveBeenCalledTimes(1));
  });
});

describe("ReaderPage: Scroll's controls", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
  });
  afterEach(() => {
    delete (window as { VuurtorenKeys?: unknown }).VuurtorenKeys;
    delete (window as { __vuurtorenVolumeKey?: unknown }).__vuurtorenVolumeKey;
  });

  it("offers the volume keys switch, and off gives the keys back", async () => {
    (window as { VuurtorenKeys?: unknown }).VuurtorenKeys = { setVolumeKeys: vi.fn() };
    setup("/read/t-utrecht");
    await screen.findByText("zus");
    await waitFor(() => expect(window.__vuurtorenVolumeKey).toBeDefined());
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    const keys = within(pop).getByRole("switch", { name: "Volume keys scroll the text" });
    expect(keys).toBeChecked();
    await userEvent.click(keys);
    await waitFor(() => expect(window.__vuurtorenVolumeKey).toBeUndefined());
  });

  it("a volume key scrolls a screen, through the same step as the arrow keys", async () => {
    (window as { VuurtorenKeys?: unknown }).VuurtorenKeys = { setVolumeKeys: vi.fn() };
    const restoreLayout = fakeFlowLayout();
    try {
      setup("/read/t-utrecht");
      await screen.findByText("zus");
      await waitFor(() => expect(window.__vuurtorenVolumeKey).toBeDefined());
      const to = vi.fn();
      flowScroller().scrollTo = to as never;
      Object.defineProperty(flowScroller(), "scrollHeight", { value: 10_000 });
      Object.defineProperty(flowScroller(), "clientHeight", { value: 500 });
      act(() => window.__vuurtorenVolumeKey!(1));
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      expect(to).toHaveBeenCalledTimes(2);
      const [key, arrow] = to.mock.calls.map((c) => c[0].top as number);
      expect(key).toBeGreaterThan(400);
      expect(arrow).toBe(2 * key!);
    } finally {
      restoreLayout();
    }
  });

  it("a tap on the text away from a word hides or shows the controls; a word opens its sheet", async () => {
    setup("/read/t-utrecht");
    await screen.findByText("zus");
    const html = document.documentElement;
    const text = document.querySelector<HTMLElement>(".scroll-flow .k-reader")!;
    expect(html).not.toHaveAttribute("data-book-bare");
    await userEvent.click(text);
    expect(html).toHaveAttribute("data-book-bare", "");
    await userEvent.click(text);
    expect(html).not.toHaveAttribute("data-book-bare");
    await userEvent.click(screen.getByText("zus"));
    expect(await screen.findByRole("heading", { name: /zus/ })).toBeInTheDocument();
    expect(html).not.toHaveAttribute("data-book-bare");
  });
});

describe("ReaderPage: the lift above the word sheet", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    fakePhoneSheet();
  });
  afterEach(() => {
    restoreLayout();
    vi.unstubAllGlobals();
  });
  const liftOf = (selector: string) =>
    parseFloat(
      document.querySelector<HTMLElement>(selector)!.style.getPropertyValue("--book-lift"),
    );
  /** Tap a word some lines down and wait until the text is lifted above its sheet. */
  const tapLow = async () => {
    const top = flowScroller().scrollTop / LINE;
    await userEvent.click(document.querySelector(`.scroll-flow [data-i="${top + 5}"]`)!);
    await waitFor(() => expect(liftOf(".scroll-lift")).toBeGreaterThan(LINE));
    // The sheet is measured again for a while as it slides up.
    await passTime(500);
    return liftOf(".scroll-lift");
  };

  it("switching to Book with the sheet open leaves no lift", async () => {
    // The text ends right below where the reader is, so most of the lift has no room to land.
    restoreLayout = fakeFlowLayout(10 * LINE);
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    flowScroller().scrollTop = 10 * LINE;
    fireEvent.scroll(flowScroller());
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    const lift = await tapLow();
    flowScroller().scrollTop -= LINE;
    fireEvent.scroll(flowScroller());
    await waitFor(() => expect(liftOf(".scroll-lift")).toBe(lift - LINE));
    // A tap on Reading settings closes the sheet, so the change comes from another window.
    act(() => writePrefs({ ...readPrefs(), pages: "turn" }));
    await waitFor(() => expect(document.querySelector(".book")).not.toBeNull());
    expect(document.querySelector('.k-sheet[data-state="open"]')).not.toBeNull();
    expect(liftOf(".book")).toBe(0);
    // Pulled up, the text stays where it is.
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await passTime(100);
    expect(liftOf(".book")).toBe(0);
  });

  it("the controls stay when only the lift moved the place, and go on a scroll to another word", async () => {
    restoreLayout = fakeFlowLayout();
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    const html = document.documentElement;
    const hidden = () => html.hasAttribute("data-book-bare");
    scrollToWord("grachten");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    const line = screen.getByText(/% read, \d+ min left$/);
    const before = line.textContent;
    await userEvent.click(screen.getByRole("button", { name: "Reading controls" }));
    expect(hidden()).toBe(false);
    await tapLow();
    // A small scroll within the line: the lift lands, and the place moves with it.
    flowScroller().scrollTop += 5;
    fireEvent.scroll(flowScroller());
    await waitFor(() => expect(line).not.toHaveTextContent(before!));
    expect(liftOf(".scroll-lift")).toBe(0);
    expect(hidden()).toBe(false);
    flowScroller().scrollTop += 3 * LINE;
    fireEvent.scroll(flowScroller());
    await waitFor(() => expect(hidden()).toBe(true));
  });
});

describe("ReaderPage: the lift above the word card is not a move of the reader", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    fakePhoneSheet();
  });
  afterEach(() => {
    restoreLayout();
    vi.unstubAllGlobals();
  });

  it("the words over the saved place do not count after a word's card opened and closed", async () => {
    // The text ends here, so two lines before the place stand on the screen with it.
    restoreLayout = fakeFlowLayout(8 * LINE);
    const seen = vi.fn();
    let char = 0;
    let lifted = 0;
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const v = (await s.getReading(id))!;
        char = v.tokens[10]!.start;
        lifted = v.tokens[13]!.start;
        return { ...v, text: { ...v.text, place: { segment: 0, char } } };
      },
      recordSeen: async (_, start, end) => void seen(start, end),
    }));
    await screen.findByText("trein");
    await waitFor(() => expect(flowScroller().scrollTop).toBe(8 * LINE));
    const lift = () =>
      parseFloat(
        document
          .querySelector<HTMLElement>(".scroll-lift")!
          .style.getPropertyValue("--book-lift") || "0",
      );
    /** A touch that ends where it began: the place is read again. */
    const touch = async () => {
      for (const top of [8 * LINE - 1, 8 * LINE]) {
        flowScroller().scrollTop = top;
        fireEvent.scroll(flowScroller());
      }
      await passTime(300);
    };
    await touch();
    await userEvent.click(document.querySelector('.scroll-flow [data-i="13"]')!);
    await waitFor(() => expect(lift()).toBeGreaterThan(LINE));
    await passTime(500);
    // Read with the lift, which has no room to become scroll, and again as the text comes down.
    await touch();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(lift()).toBe(0));
    // The place is read once the text is down, and then its 2 s start.
    await passTime(300);
    await passTime(2500);
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    const from = () => Math.min(...seen.mock.calls.map(([start]) => start as number));
    // The words read with the card open are saved first.
    await waitFor(() => expect(from()).toBeLessThan(lifted));
    expect(from()).toBe(char);
  });
});

describe("ReaderPage: each page is recorded once, with its own taps", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
  });
  afterEach(() => restoreLayout());

  type Finish = AppServices["finishSegment"];
  /** Open the two-page text with `finishSegment` behind `gate`; returns its calls. */
  const open = (gate: (n: number) => Promise<void> = async () => {}) => {
    const calls: Parameters<Finish>[] = [];
    setup("/read/t-utrecht", (s) => ({
      ...s,
      finishSegment: async (...args) => {
        calls.push(args);
        await gate(calls.length);
        return s.finishSegment(...args);
      },
    }));
    return calls;
  };
  const gated = () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    return { gate, release: () => act(async () => release()) };
  };
  const finishButton = () => screen.getByRole("button", { name: "Finish" });
  const done = () => screen.findByRole("button", { name: "Read it again" });

  for (const pages of ["turn", "scroll"]) {
    it(`a tap on the second page counts for the second page (${pages})`, async () => {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages }));
      const calls = open();
      // "boek" is on the second page; the first is still the current one.
      await userEvent.click(await screen.findByText("boek"));
      if (pages === "scroll") await userEvent.click(finishButton());
      else {
        act(() => (document.activeElement as HTMLElement | null)?.blur());
        // Without a layout the book has one screen, so a turn ends the text.
        fireEvent.keyDown(document.body, { key: "ArrowRight" });
      }
      await done();
      expect(calls.map((c) => c[1])).toEqual([0, 1]);
      expect(calls[0]![2].lookupsPer100).toBe(0);
      expect(calls[0]![2].signal!.lookupsPer100).toBe(0);
      expect(calls[1]![2].lookupsPer100).toBeGreaterThan(0);
      expect(calls[1]![2].signal!.lookupsPer100).toBeGreaterThan(0);
    });
  }

  it("Finish during a pass waits for it and records the page once", async () => {
    const { gate, release } = gated();
    const calls = open((n) => (n === 1 ? gate : Promise.resolve()));
    await screen.findByText("trein");
    scrollToWord("trein");
    await waitFor(() => expect(calls).toHaveLength(1));
    await userEvent.click(finishButton());
    await passTime(50);
    expect(calls.map((c) => c[1])).toEqual([0]);
    expect(screen.queryByRole("button", { name: "Read it again" })).toBeNull();
    await release();
    await done();
    expect(calls.map((c) => c[1])).toEqual([0, 1]);
  });

  it("a pass during Finish does not record the page again", async () => {
    const { gate, release } = gated();
    const calls = open((n) => (n === 1 ? gate : Promise.resolve()));
    await screen.findByText("trein");
    await userEvent.click(finishButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    scrollToWord("trein");
    // The scroll has settled when the line at the foot moves.
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    await passTime(50);
    await release();
    await done();
    expect(calls.map((c) => c[1])).toEqual([0, 1]);
  });

  it("a save that failed is tried again by Finish, with the page's taps", async () => {
    const calls = open(async (n) => {
      if (n === 1) throw new Error("Disk is full");
    });
    await userEvent.click(await screen.findByText("zus"));
    scrollToWord("trein");
    expect(await screen.findByText("Disk is full")).toBeInTheDocument();
    await userEvent.click(finishButton());
    await done();
    expect(calls.map((c) => c[1])).toEqual([0, 0, 1]);
    expect(calls[1]![2].lookupsPer100).toBeGreaterThan(0);
    expect(calls[1]![2]).toEqual(calls[0]![2]);
  });

  it("Finish tries a page again when the pass it waited for fails", async () => {
    const { gate, release } = gated();
    const calls = open(async (n) => {
      if (n > 1) return;
      await gate;
      throw new Error("Disk is full");
    });
    await screen.findByText("trein");
    scrollToWord("trein");
    await waitFor(() => expect(calls).toHaveLength(1));
    await userEvent.click(finishButton());
    await release();
    await done();
    expect(calls.map((c) => c[1])).toEqual([0, 0, 1]);
  });

  /** Every save of a page fails. The first one waits for `gate` before it fails. */
  const failing = (gate: Promise<void>) =>
    open(async (n) => {
      if (n === 1) await gate;
      throw new Error("Disk is full");
    });
  const errors = () => screen.queryAllByText("Could not save your progress");

  it("a pass and Finish that share one failed save show one error (pass first)", async () => {
    const { gate, release } = gated();
    const calls = failing(gate);
    await screen.findByText("trein");
    scrollToWord("trein");
    await waitFor(() => expect(calls).toHaveLength(1));
    await userEvent.click(finishButton());
    await release();
    await waitFor(() => expect(calls).toHaveLength(2));
    // Finish is over when its button works again.
    await waitFor(() => expect(finishButton()).toBeEnabled());
    expect(errors()).toHaveLength(1);
  });

  it("a pass and Finish that share one failed save show one error (Finish first)", async () => {
    const { gate, release } = gated();
    const calls = failing(gate);
    await screen.findByText("trein");
    await userEvent.click(finishButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    scrollToWord("trein");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    await passTime(50);
    await release();
    await waitFor(() => expect(calls).toHaveLength(2));
    // Finish is over when its button works again.
    await waitFor(() => expect(finishButton()).toBeEnabled());
    expect(errors()).toHaveLength(1);
  });
});

describe("ReaderPage: the place in Scroll", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
  });
  afterEach(() => restoreLayout());
  const topOf = (text: string) => Number(flowWord(text).dataset["i"]) * LINE;

  /** The text with a saved place at `word`. */
  const resumedAt =
    (word: string) =>
    (s: AppServices): AppServices => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        if (!v) return v;
        const char = v.tokens.find((t) => t.text === word)!.start;
        const segment = v.plans.findIndex((p) => char < p.segment.charEnd);
        return { ...v, text: { ...v.text, place: { segment, char } } };
      },
    });

  for (const resumed of [false, true]) {
    it(`Read again opens at the first word${resumed ? ", also after a resume" : ""}`, async () => {
      setup("/read/t-utrecht", resumed ? resumedAt("grachten") : undefined);
      await screen.findByText("trein");
      if (resumed) await waitFor(() => expect(flowScroller().scrollTop).toBe(topOf("grachten")));
      scrollToWord("trein");
      await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
      await userEvent.click(screen.getByRole("button", { name: "Finish" }));
      await userEvent.click(await screen.findByRole("button", { name: "Read it again" }));
      expect(await screen.findByText(/^0% read, \d+ min left$/)).toBeInTheDocument();
      // It stays there: nothing passes back to the page the text ended on.
      await passTime(300);
      expect(flowScroller().scrollTop).toBe(0);
      expect(screen.getByText(/^0% read, \d+ min left$/)).toBeInTheDocument();
    });
  }

  it("Read it again and a second Finish do not say again that today counts", async () => {
    let finished = false;
    setup("/read/t-utrecht", (s) => ({
      ...s,
      todayCounts: async () => ({ counts: finished, answers: 0, size: 10 }),
      listTexts: async () =>
        (await s.listTexts()).map((t) =>
          t.id === "t-utrecht" ? { ...t, finishedAt: 1, seenShare: 0.95, rangesRecorded: true } : t,
        ),
    }));
    await screen.findByText("trein");
    finished = true;
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("You finished a text, so today counts.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Read it again" }));
    await userEvent.click(await screen.findByRole("button", { name: "Finish" }));
    await screen.findByText("You finished the text.");
    await passTime(300);
    expect(screen.queryByText(/today counts/)).toBeNull();
  });

  for (const pages of ["scroll", "turn"]) {
    it(`after Read it again the time left is from the place to the end (${pages})`, async () => {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages }));
      // Every character of the text was seen before, so a first reading has nothing left.
      setup("/read/t-utrecht", (s) => ({
        ...s,
        seenRanges: async (textId) => [{ textId, at: 0, start: 0, end: 1_000_000 }],
      }));
      await screen.findByText("trein");
      expect(await screen.findByText("0 min left", { exact: false })).toBeInTheDocument();
      if (pages === "scroll") await userEvent.click(screen.getByRole("button", { name: "Finish" }));
      else {
        act(() => (document.activeElement as HTMLElement | null)?.blur());
        fireEvent.keyDown(document.body, { key: "ArrowRight" });
      }
      await userEvent.click(await screen.findByRole("button", { name: "Read it again" }));
      await screen.findByText("trein");
      await waitFor(() =>
        expect(document.querySelector(".book-left")).toHaveTextContent(
          /(^|[^0-9])[1-9]\d* min left/,
        ),
      );
    });
  }

  for (const pages of ["scroll", "turn"]) {
    it(`after Read it again the focus is on the text (${pages})`, async () => {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages }));
      setup("/read/t-utrecht");
      await screen.findByText("trein");
      if (pages === "scroll") await userEvent.click(screen.getByRole("button", { name: "Finish" }));
      else {
        act(() => (document.activeElement as HTMLElement | null)?.blur());
        fireEvent.keyDown(document.body, { key: "ArrowRight" });
      }
      await userEvent.click(await screen.findByRole("button", { name: "Read it again" }));
      await screen.findByText("trein");
      const text = pages === "scroll" ? ".scroll-flow" : ".book";
      await waitFor(() => expect(document.activeElement).toBe(document.querySelector(text)));
    });
  }

  it("Read again without a scroll saves the start, not the place it opened at", async () => {
    const save = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...resumedAt("grachten")(s),
      savePlace: async (...args) => void save(...args),
    }));
    await screen.findByText("trein");
    await waitFor(() => expect(flowScroller().scrollTop).toBe(topOf("grachten")));
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(save).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Read it again" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("t-utrecht", 0, 0), { timeout: 4000 });
  });

  it("a new number of words to learn keeps the word on screen", async () => {
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    scrollToWord("grachten");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    const before = flowScroller();
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    await userEvent.click(
      within(pop).getByRole("combobox", { name: "New words to learn per 150 words" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "2" }));
    // The flow is drawn again from the new plan.
    await waitFor(() => expect(flowScroller()).not.toBe(before));
    expect(flowScroller().scrollTop).toBe(topOf("grachten"));
  });

  it("leaving and coming back at once opens the same word", async () => {
    const { history } = setup("/read/t-utrecht");
    await screen.findByText("trein");
    scrollToWord("grachten");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    await act(async () => history.push("/"));
    await waitFor(() => expect(flowScroller()).toBeNull());
    await act(async () => history.push("/read/t-utrecht"));
    await screen.findByText("trein");
    await waitFor(() => expect(flowScroller().scrollTop).toBe(topOf("grachten")));
  });

  it("saves the place with the page that holds the word", async () => {
    const save = vi.fn();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    setup("/read/t-utrecht", (s) => ({
      ...s,
      savePlace: async (...args) => void save(...args),
      // The pass is still being recorded when the place is saved.
      finishSegment: async (...args) => {
        await gate;
        return s.finishSegment(...args);
      },
    }));
    await screen.findByText("trein");
    scrollToWord("trein");
    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 4000 });
    expect(save.mock.calls[0]![1]).toBe(1);
    await act(async () => release());
  });

  /**
   * A text of three pages in a slow database: each page is recorded only when `next` is called
   * (`next(true)` fails it). `saved` lists the pages and the places in the order they are saved.
   */
  const slowPages = async () => {
    const saved: string[] = [];
    const held: ((fail: boolean) => void)[] = [];
    /** While set, a load of the text waits for it after reading the database. */
    let readGate: Promise<void> | null = null;
    const base = createMockServices({ latencyMs: 0 });
    const id = await base.importText({
      kind: "paste",
      title: "Drie",
      content: "Een kat slaapt.\n\nTwee honden blaffen.\n\nDrie vogels zingen buiten.",
    });
    const services: AppServices = {
      ...base,
      savePlace: async (...args) => {
        await base.savePlace!(...args);
        saved.push(`place ${args[1]}`);
      },
      getReading: async (...args) => {
        const view = await base.getReading(...args);
        if (readGate) await readGate;
        return view;
      },
      markNotRead: async (...args) => {
        await base.markNotRead!(...args);
        saved.push("reset");
      },
      finishSegment: async (...args) => {
        const fail = await new Promise<boolean>((r) => held.push(r));
        if (fail) throw new Error("Disk is full");
        const state = await base.finishSegment(...args);
        saved.push(`page ${args[1]}`);
        return state;
      },
    };
    const open = async () => {
      const history = createMemoryHistory({ initialEntries: [`/read/${id}`] });
      render(<App services={services} history={history} />);
      await screen.findByText("vogels");
      return history;
    };
    const next = async (fail = false) => {
      await waitFor(() => expect(held).not.toHaveLength(0));
      await act(async () => held.shift()!(fail));
    };
    const savedPlace = (place: string) =>
      waitFor(() => expect(saved).toContain(place), { timeout: 4000 });
    /** Opened again later (a new start of the app: nothing cached). */
    const reopensOn = async (word: string) => {
      cleanup();
      await open();
      await waitFor(() => expect(flowScroller().scrollTop).toBe(topOf(word)));
    };
    /** The next loads of the text wait until the returned function is called. */
    const holdReads = () => {
      let release = () => {};
      readGate = new Promise<void>((r) => (release = r));
      return () =>
        act(async () => {
          readGate = null;
          release();
        });
    };
    const history = await open();
    return { id, saved, held, history, open, next, savedPlace, reopensOn, holdReads, services };
  };

  it("a place saved during a slow pass is saved again after it", async () => {
    const { saved, next, savedPlace, reopensOn } = await slowPages();
    scrollToWord("blaffen");
    await savedPlace("place 1");
    await next();
    await waitFor(() => expect(saved).toEqual(["place 1", "page 0", "place 1"]));
    await reopensOn("blaffen");
  });

  it("going back during a slow pass keeps the word gone back to", async () => {
    const { next, savedPlace, reopensOn } = await slowPages();
    scrollToWord("zingen");
    await savedPlace("place 2");
    scrollToWord("blaffen");
    await savedPlace("place 1");
    await next();
    await next();
    await reopensOn("blaffen");
  });

  it("scrolling on during a slow pass keeps the newest word", async () => {
    const { saved, next, savedPlace, reopensOn } = await slowPages();
    scrollToWord("honden");
    await savedPlace("place 1");
    scrollToWord("zingen");
    await savedPlace("place 2");
    await next();
    await next();
    await waitFor(() => expect(saved).toContain("page 1"));
    await reopensOn("zingen");
  });

  it("scrolling away and back within the pause saves the word it came back to", async () => {
    const { next, savedPlace, reopensOn } = await slowPages();
    scrollToWord("blaffen");
    await savedPlace("place 1");
    scrollToWord("zingen");
    // The scroll settles, and the pause before a save is not over yet.
    await passTime(300);
    scrollToWord("blaffen");
    await passTime(2000);
    await next();
    await reopensOn("blaffen");
  });

  it("a load of the text that started before the newest place does not bring an older one back", async () => {
    const { saved, next, savedPlace, reopensOn, holdReads } = await slowPages();
    scrollToWord("honden");
    await savedPlace("place 1");
    // A word action loads the text again, and that load read the database before the next move.
    const release = holdReads();
    await userEvent.click(screen.getByText("blaffen"));
    await userEvent.click(await screen.findByRole("button", { name: "I know it" }));
    scrollToWord("zingen");
    await savedPlace("place 2");
    await release();
    await next();
    await next();
    await waitFor(() => expect(saved).toContain("page 1"));
    expect(saved.filter((x) => x.startsWith("place")).at(-1)).toBe("place 2");
    await reopensOn("zingen");
  });

  it("Mark as not read goes history back when the library is the entry before", async () => {
    const { history } = setup("/library", (s) => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        return v && { ...v, text: { ...v.text, lastSegment: 1 } };
      },
    }));
    await screen.findAllByRole("link");
    act(() => history.push("/read/t-utrecht"));
    await userEvent.click(await screen.findByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark as not read" }));
    await waitFor(() => expect(history.location.pathname).toBe("/library"));
    expect(history.location.state.__TSR_index).toBe(0);
  });

  it("Mark as not read goes up to the library in place of the reader", async () => {
    const { history } = setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        return v && { ...v, text: { ...v.text, lastSegment: 1 } };
      },
    }));
    await userEvent.click(await screen.findByRole("button", { name: "More reading options" }));
    const before = history.length;
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark as not read" }));
    await waitFor(() => expect(history.location.pathname).toBe("/library"));
    expect(history.length).toBe(before);
  });

  it("Mark as not read during a slow pass leaves no place", async () => {
    const { saved, next, savedPlace } = await slowPages();
    scrollToWord("zingen");
    await savedPlace("place 2");
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark as not read" }));
    // The page being recorded is in before the reset, and the pass stops there.
    await next();
    await waitFor(() => expect(saved).toContain("reset"));
    await passTime(300);
    expect(saved.slice(saved.indexOf("reset"))).not.toContain("place 2");
  });

  it("Mark as not read during a slow pass stops the pass, and the text reads as not read", async () => {
    const { id, saved, held, next, savedPlace, services } = await slowPages();
    scrollToWord("zingen");
    await savedPlace("place 2");
    // The pass is recording page 0 when the text is marked as not read.
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark as not read" }));
    await next();
    await waitFor(() => expect(saved).toContain("reset"));
    await passTime(300);
    expect(saved.slice(saved.indexOf("reset"))).toEqual(["reset"]);
    expect(held).toHaveLength(0);
    const view = await services.getReading(id);
    expect(view?.text.lastSegment).toBe(0);
    expect(view?.text.place).toBeFalsy();
  });

  it("the app closed during a slow pass reopens on the word", async () => {
    const { saved, open, next, savedPlace } = await slowPages();
    scrollToWord("zingen");
    await savedPlace("place 2");
    await next();
    await waitFor(() => expect(saved).toEqual(["place 2", "page 0"]));
    // Closed here: the page after it is never recorded, and the reader does not clean up.
    document.body.replaceChildren();
    await open();
    await waitFor(() => expect(flowScroller().scrollTop).toBe(topOf("zingen")));
    expect(saved).toEqual(["place 2", "page 0"]);
  });

  it("a pass that fails keeps the word", async () => {
    const { saved, next, savedPlace, reopensOn } = await slowPages();
    scrollToWord("zingen");
    await savedPlace("place 2");
    await next();
    await next(true);
    expect(await screen.findByText("Disk is full")).toBeInTheDocument();
    await waitFor(() => expect(saved).toEqual(["place 2", "page 0", "place 2"]));
    await reopensOn("zingen");
  });

  it("Finish during a slow pass keeps the word when a later page fails", async () => {
    const { saved, next, savedPlace, reopensOn } = await slowPages();
    scrollToWord("blaffen");
    await savedPlace("place 1");
    await userEvent.click(screen.getByRole("button", { name: "Finish" }));
    await next();
    await next(true);
    expect(await screen.findByText("Disk is full")).toBeInTheDocument();
    expect(saved).toEqual(["place 1", "page 0", "place 1"]);
    await reopensOn("blaffen");
  });

  it("leaving during a slow pass saves the place at once and again after the pass", async () => {
    const { id, saved, history, next } = await slowPages();
    scrollToWord("blaffen");
    // The scroll settles, and the pause before a save is not over yet.
    await passTime(300);
    await act(async () => history.push("/"));
    await waitFor(() => expect(saved).toEqual(["place 1"]));
    await act(async () => history.push(`/read/${id}`));
    await screen.findByText("vogels");
    await waitFor(() => expect(flowScroller().scrollTop).toBe(topOf("blaffen")));
    await next();
    await waitFor(() => expect(saved).toEqual(["place 1", "page 0", "place 1"]));
  });

  it("a pass from the visit before does not bring its older place back", async () => {
    const { id, saved, history, next, savedPlace, reopensOn } = await slowPages();
    scrollToWord("blaffen");
    await savedPlace("place 1");
    await act(async () => history.push("/"));
    await waitFor(() => expect(flowScroller()).toBeNull());
    await act(async () => history.push(`/read/${id}`));
    await screen.findByText("vogels");
    await waitFor(() => expect(flowScroller().scrollTop).toBe(topOf("blaffen")));
    scrollToWord("slaapt");
    await savedPlace("place 0");
    await next();
    await waitFor(() => expect(saved).toEqual(["place 1", "place 0", "page 0", "place 0"]));
    await reopensOn("slaapt");
  });

  it("does not announce the line at the foot after each scroll", async () => {
    setup("/read/t-utrecht");
    expect(await screen.findByText(/^0% read, \d+ min left$/)).not.toHaveAttribute("aria-live");
  });
});

describe("ReaderPage: nothing before the reader's place changes after a turn", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
  });
  afterEach(() => restoreLayout());

  it("the English stays for pages behind the reader", async () => {
    const asked: number[][] = [];
    const base = createMockServices({ latencyMs: 0 });
    // Five pages, one per paragraph.
    const para = "Ik bel mijn zus op. Ze woont in Utrecht, een mooie stad met veel grachten.";
    const id = await base.importText({ kind: "paste", content: Array(5).fill(para).join("\n\n") });
    const reading = (await base.getReading(id))!;
    const segOf = (i: number) => reading.plans.findIndex((p) => p.tokens.some((t) => t.i === i));
    const history = createMemoryHistory({ initialEntries: [`/read/${id}`] });
    render(
      <App
        services={{
          ...base,
          async glosses(textId: string, tokenIdx: number[]) {
            asked.push(tokenIdx);
            return base.glosses(textId, tokenIdx);
          },
        }}
        history={history}
      />,
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Gloss" }));
    const marked = (seg: number) =>
      reading.plans[seg]!.tokens.some(
        (t) => document.querySelector(`.k-tok[data-i="${t.i}"] .k-gloss-mark`) !== null,
      );
    await waitFor(() => expect(marked(0)).toBe(true));
    // Into page 4 (segment 3).
    const into = reading.plans[3]!.tokens.find((t) => t.label !== "nonword")!.i;
    flowScroller().scrollTop = into * LINE;
    fireEvent.scroll(flowScroller());
    await waitFor(() => {
      const segs = new Set(asked.flat().map(segOf));
      for (const s of [0, 1, 2, 3]) expect(segs).toContain(s);
    });
    await passTime(300);
    expect(marked(0)).toBe(true);
  });

  it("the help note is not in the text", async () => {
    setup("/read/t-utrecht", (s) => ({
      ...s,
      // Many new words on the first page: it needs help.
      getReading: async (id) => {
        const view = await s.getReading(id);
        if (!view) return view;
        const [first, ...rest] = view.plans;
        const many = Array.from({ length: 40 }, (_, k) => `nieuw${k}`);
        return { ...view, plans: [{ ...first!, newTypes: many }, ...rest] };
      },
    }));
    const note = await screen.findByRole("note");
    expect(note).toHaveClass("reader-hard");
    expect(note.closest(".scroll-flow, .book-flow")).toBeNull();
    // The note names the two modes it offers, as their tabs do.
    expect(note).toHaveTextContent(
      "This text has many new words. Side by side shows the English of each sentence, and Gloss shows the English under the words you may not know.",
    );
    expect(
      within(note)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Side by side", "Gloss", "Dismiss"]);
    await userEvent.click(within(note).getByRole("button", { name: "Side by side" }));
    expect(screen.getByRole("tab", { name: "Side by side" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("the note about a hard text does not come back after Dismiss", async () => {
    const hard = (s: AppServices): AppServices => ({
      ...s,
      getReading: async (id) => {
        const view = await s.getReading(id);
        if (!view) return view;
        const [first, ...rest] = view.plans;
        const many = Array.from({ length: 40 }, (_, k) => `nieuw${k}`);
        return { ...view, plans: [{ ...first!, newTypes: many }, ...rest] };
      },
    });
    localStorage.clear();
    setup("/read/t-utrecht", hard);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("note")).toBeNull();
    cleanup();
    setup("/read/t-utrecht", hard);
    await screen.findByText("zus");
    expect(screen.queryByRole("note")).toBeNull();
  });
});

describe("ReaderPage: grammar marks cover the same pages as the English", () => {
  let restoreLayout = () => {};
  afterEach(() => restoreLayout());

  /** Open a text of five pages, one per paragraph; returns the page of each sentence. */
  const openFive = async () => {
    const base = createMockServices({ latencyMs: 0 });
    const para = "Ik bel mijn zus op. Ze woont in Utrecht, een mooie stad met veel grachten.";
    const id = await base.importText({ kind: "paste", content: Array(5).fill(para).join("\n\n") });
    const reading = (await base.getReading(id))!;
    const pageOfSent = (sent: number) =>
      reading.plans.findIndex((p) => p.tokens.some((t) => reading.tokens[t.i]!.sent === sent));
    // One «bel … op» per page.
    const surface = (i: number) =>
      reading.text.content.slice(reading.tokens[i]!.start, reading.tokens[i]!.end);
    const hits = reading.tokens
      .filter((t) => surface(t.i) === "bel")
      .map((t) => {
        const op = reading.tokens.find((u) => u.i > t.i && surface(u.i) === "op")!;
        return {
          topic: "separable-verbs",
          tokens: [t.i, op.i],
          sent: t.sent,
          start: t.start,
          end: op.end,
          note: "«bel … op»",
        };
      });
    render(
      <App
        services={{ ...base, textGrammar: async () => hits }}
        history={createMemoryHistory({ initialEntries: [`/read/${id}`] })}
      />,
    );
    return { reading, pageOfSent };
  };
  const markPages = (pageOfSent: (sent: number) => number) =>
    new Set(
      [...document.querySelectorAll<HTMLElement>(".k-gmark")].map((m) =>
        pageOfSent(Number(m.dataset["sent"])),
      ),
    );
  /** Show in the text marks every hit the margin marks show, and counts the ones on screen. */
  const countMatches = async (onScreen: number) => {
    const marks = screen.getAllByRole("button", { name: "Grammar: Separable verbs" });
    await userEvent.click(marks[0]!);
    await userEvent.click(await screen.findByRole("button", { name: "Show in the text" }));
    const status = within(screen.getByRole("group", { name: "Show grammar" })).getByRole("status");
    const marked = [...document.querySelectorAll(".k-tok--spot")].filter(
      (w) => w.textContent === "bel",
    );
    expect(marked).toHaveLength(marks.length);
    expect(status.querySelector(".k-sr")!.textContent).toBe(`${onScreen} on screen`);
  };

  it("in Scroll a page behind the reader keeps its marks", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const { reading, pageOfSent } = await openFive();
    await waitFor(() => expect(markPages(pageOfSent)).toEqual(new Set([0, 1, 2, 3])), {
      timeout: 4000,
    });
    // Into page 5 (segment 4): pages 0 to 2 are more than one behind it.
    const into = reading.plans[4]!.tokens.find((t) => t.label !== "nonword")!.i;
    flowScroller().scrollTop = into * LINE;
    fireEvent.scroll(flowScroller());
    await waitFor(() => expect(markPages(pageOfSent)).toContain(4));
    expect(markPages(pageOfSent)).toEqual(new Set([0, 1, 2, 3, 4]));
    await countMatches(1);
  });

  it("in Book the pages after the current one have their marks", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    restoreLayout = fakeBookLayout();
    const { pageOfSent } = await openFive();
    await screen.findAllByRole("button", { name: /^Grammar: / }, { timeout: 4000 });
    await waitFor(() => expect(markPages(pageOfSent)).toEqual(new Set([0, 1, 2, 3])));
    await countMatches(1);
  });
});

describe("ReaderPage: the keys, the empty states and the last text", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
  });

  it("Ctrl with + and − moves the text size a step, and with 0 puts it back", async () => {
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    const size = () => readPrefs().size;
    const press = (key: string, extra: KeyboardEventInit = { ctrlKey: true }) =>
      fireEvent.keyDown(document.body, { key, ...extra });
    expect(size()).toBe(2);
    // Each step starts from the size of the one before.
    press("+");
    await waitFor(() => expect(size()).toBe(3));
    press("=", { metaKey: true });
    await waitFor(() => expect(size()).toBe(4));
    press("-");
    await waitFor(() => expect(size()).toBe(3));
    // The browser's own zoom does not run too.
    expect(press("0")).toBe(false);
    await waitFor(() => expect(size()).toBe(2));
    // Without Ctrl the keys do nothing here.
    press("+", {});
    expect(size()).toBe(2);
  });

  it("says that a text without words has nothing to read, with the way back", async () => {
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const r = await s.getReading(id);
        return r && { ...r, plans: [] };
      },
    }));
    expect(await screen.findByText("There is nothing to read here yet")).toBeVisible();
    expect(screen.getByText("The text has no readable words.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to Library" })).toHaveAttribute(
      "href",
      "/library",
    );
  });

  it("says that a deleted text was not found, with the way back", async () => {
    setup("/read/t-utrecht", (s) => ({ ...s, getReading: async () => null }));
    expect(await screen.findByText("This text was not found")).toBeVisible();
    expect(screen.getByText("It may have been deleted.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to Library" })).toHaveAttribute(
      "href",
      "/library",
    );
  });

  it("keeps the text opened last, for Continue reading", async () => {
    const { history } = setup("/read/t-utrecht");
    await screen.findByText("trein");
    expect(readLastText()).toBe("t-utrecht");
    await act(async () => history.push("/read/t-markt"));
    await screen.findByText("buurvrouw");
    expect(readLastText()).toBe("t-markt");
  });
});

describe("ReaderPage: a phone without a server", () => {
  afterEach(() => vi.mocked(currentDevice).mockReset());

  it("says nothing failed while the list of texts is on its way", async () => {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const asked = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      syncStatus: async () => ({ place: null }) as never,
      getReading: async () => {
        throw new Error("Failed to fetch");
      },
      listTexts: async () => {
        asked();
        await gate;
        return (await s.listTexts()).map((t) => ({ ...t, analyzed: false }));
      },
    }));
    await waitFor(() => expect(asked).toHaveBeenCalled(), { timeout: 10_000 });
    await passTime(100);
    expect(screen.queryByText("This text could not be opened")).toBeNull();
    await act(async () => release());
    expect(
      await screen.findByText("Waiting for your computer to prepare this text"),
    ).toBeInTheDocument();
  });
});

describe("ReaderPage: Simplify this part", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    // A computer: the panel stands beside the text, which stays live.
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("min-width: 1100px"),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
  afterEach(() => {
    restoreLayout();
    vi.unstubAllGlobals();
  });

  it("stays open over a page turn, asks once, and Esc closes it", async () => {
    const asked = vi.fn();
    setup("/read/t-utrecht", (s) => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        if (!v) return v;
        // Two parts, cut at «Vandaag».
        const cut = v.tokens.find((t) => v.text.content.slice(t.start, t.end) === "Vandaag")!;
        const all = v.plans.flatMap((p) => p.tokens);
        const [first] = v.plans;
        const part = (index: number, charStart: number, charEnd: number) => ({
          ...first!,
          segment: { ...first!.segment, index, charStart, charEnd },
          tokens: all.filter(
            (w) => v.tokens[w.i]!.start >= charStart && v.tokens[w.i]!.start < charEnd,
          ),
        });
        return {
          ...v,
          plans: [part(0, 0, cut.start), part(1, cut.start, v.text.content.length)],
        };
      },
      aiSimplify: async (text) => {
        asked(text);
        return s.aiSimplify(text);
      },
    }));
    await screen.findByText("trein");
    await userEvent.click(await screen.findByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByText("Simplify this part"));
    const panel = () => screen.queryByRole("dialog", { name: "Simplify this part" });
    await screen.findByRole("region", { name: "Simplified part" });
    const line = () => document.querySelector(".book-left")!.textContent;
    const before = line();
    scrollToWord("Vandaag");
    await waitFor(() => expect(line()).not.toBe(before));
    await passTime(1000);
    expect(panel()).not.toBeNull();
    scrollToWord("Ik");
    await passTime(1000);
    expect(panel()).not.toBeNull();
    expect(asked).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(panel()).toBeNull());
  });
});

describe("ReaderPage: Show grammar's bar", () => {
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    fakePhoneSheet();
  });
  afterEach(() => {
    restoreLayout();
    vi.unstubAllGlobals();
  });

  const show = async () => {
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    await userEvent.click(screen.getByRole("button", { name: "Reading controls" }));
    await userEvent.click(await screen.findByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Show grammar/ }));
    await userEvent.click((await screen.findAllByRole("option"))[0]!);
    return screen.findByRole("group", { name: "Show grammar" });
  };

  it("stands in the reader's page, at its foot", async () => {
    const bar = await show();
    expect(bar.closest(".reader-page > .reader-bottom")).not.toBeNull();
  });

  it("the phone's bars stay when its › moved the text, until a touch on the text", async () => {
    await show();
    const html = document.documentElement;
    await userEvent.click(screen.getByRole("button", { name: "Next one" }));
    scrollToWord("grachten");
    await waitFor(() => expect(screen.queryByText(/^0% read, /)).toBeNull());
    expect(html).not.toHaveAttribute("data-book-bare");
    fireEvent.pointerDown(document.querySelector(".scroll-flow")!);
    scrollToWord("Ik");
    await waitFor(() => expect(html).toHaveAttribute("data-book-bare"));
  });

  const name = () =>
    screen.queryByRole("button", { name: /^Show grammar: .+, (\d+|none) on screen$/ });

  it("the bars hidden, its topic stands at the foot; a press brings the bars and it back", async () => {
    await show();
    const html = document.documentElement;
    // With the bars the chip names it.
    expect(name()).toBeNull();
    await userEvent.click(document.querySelector(".scroll-lift")!);
    await waitFor(() => expect(html).toHaveAttribute("data-book-bare"));
    await userEvent.click(name()!);
    expect(html).not.toHaveAttribute("data-book-bare");
    expect(name()).toBeNull();
    const bar = screen.getByRole("group", { name: "Show grammar" });
    expect(within(bar).getByRole("button", { name: "Previous one" })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Next one" })).toBeInTheDocument();
  });

  it("pressed with the keyboard, the focus goes on to the chip", async () => {
    await show();
    await userEvent.click(document.querySelector(".scroll-lift")!);
    await waitFor(() => expect(name()).not.toBeNull());
    name()!.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Show grammar: .+ Change$/ })).toHaveFocus(),
    );
  });

  it("on a computer a press leaves focus mode, also with the bars hidden before it", async () => {
    vi.unstubAllGlobals();
    setup("/read/t-utrecht");
    await screen.findByText("trein");
    const html = document.documentElement;
    await userEvent.click(await screen.findByRole("button", { name: "More reading options" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Show grammar/ }));
    await userEvent.click((await screen.findAllByRole("option"))[0]!);
    await screen.findByRole("group", { name: "Show grammar" });
    await userEvent.click(document.querySelector(".scroll-lift")!);
    await waitFor(() => expect(html).toHaveAttribute("data-book-bare"));
    fireEvent.keyDown(document.body, { key: "f" });
    await waitFor(() => expect(html).toHaveAttribute("data-reading-focus"));
    await userEvent.click(name()!);
    expect(html).not.toHaveAttribute("data-reading-focus");
    expect(html).not.toHaveAttribute("data-book-bare");
    expect(name()).toBeNull();
  });
});
