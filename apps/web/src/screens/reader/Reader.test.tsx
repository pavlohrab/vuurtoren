import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { grammarTopic } from "@app/content";
import type { GrammarHit } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { levelFromVocabulary, marginMarks, topicPriority } from "./grammarMarks.js";
import { DEFAULT_PREFS, readPrefs, writePrefs } from "./readerPrefs.js";
import { fakeBookLayout, fakeFlowLayout, scrollToWord } from "./fakeFlowLayout.js";

function setup(wrap: (s: AppServices) => AppServices = (s) => s, path = "/read/t-utrecht") {
  const history = createMemoryHistory({ initialEntries: [path] });
  const services = wrap(createMockServices({ latencyMs: 0 }));
  render(<App services={services} history={history} />);
  return { history, services };
}

/** The first mark needs the text, its grammar and the learner summary: allow for a busy run. */
const SLOW = { timeout: 4000 };

/** The reader's token for a surface (the inspector may show the same text). */
const tok = (text: string) =>
  screen.getAllByText(text).find((el) => el.hasAttribute("data-tok")) as HTMLElement;
const page = () => document.querySelector<HTMLElement>(".reader-page")!;

let restoreLayout = () => {};
// The reader is a code-split route: load it before the first test, so a cold import on a busy
// machine does not count against the first mark's wait.
beforeAll(() => import("../ReaderPage.js"), 30_000);
beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset["readingFocus"];
});
afterEach(() => {
  restoreLayout();
  restoreLayout = () => {};
});

describe("grammar margin marks", () => {
  it("marks a sentence quietly; the mark underlines its hits and opens a popover", async () => {
    const { services } = setup();
    // The mark of the first sentence, «bel … op».
    const mark = (
      await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW)
    ).find((m) => m.dataset["sent"] === "0")!;
    // One mark per marked sentence, each on a sentence with a hit.
    const hitSents = new Set((await services.textGrammar("t-utrecht")).map((h) => String(h.sent)));
    const marked = screen
      .getAllByRole("button", { name: /^Grammar: / })
      .map((m) => m.dataset["sent"]!);
    expect(new Set(marked).size).toBe(marked.length);
    for (const sent of marked) expect(hitSents).toContain(sent);
    // Clean text by default: nothing is underlined until the mark is opened.
    expect(tok("bel")).not.toHaveClass("k-tok--spot");

    await userEvent.click(mark);
    expect(mark).toHaveAttribute("aria-expanded", "true");
    const pop = await screen.findByRole("dialog", { name: "Grammar: Separable verbs" });
    expect(within(pop).getByText(/«bel … op» is «opbellen»/)).toBeInTheDocument();
    expect(within(pop).getByRole("link", { name: "Open the topic" })).toHaveAttribute(
      "href",
      "/grammar/separable-verbs",
    );
    expect(tok("bel")).toHaveClass("k-tok--spot");
    expect(tok("op")).toHaveClass("k-tok--spot");
    expect(tok("zus")).not.toHaveClass("k-tok--spot");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(tok("bel")).not.toHaveClass("k-tok--spot");
    expect(mark).toHaveFocus();
  });

  it("shows the stored older hits while the newer ones are being made", async () => {
    setup((s) => ({
      ...s,
      storedGrammar: (id: string) => s.textGrammar(id),
      textGrammar: () => new Promise<GrammarHit[]>(() => undefined),
    }));
    expect(
      (await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW)).length,
    ).toBeGreaterThan(0);
  });

  it("'Show in the text' marks the topic all through the text, with a count and ‹ ›", async () => {
    // The scroll reader: the marks cover the pages near the reader, here the whole text. The
    // count is for the screen, which holds the first hit only.
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    setup();
    await userEvent.click(
      (await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW))[0]!,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Show in the text" }));
    expect(
      screen.getByRole("button", { name: "Show grammar: Separable verbs. Change" }),
    ).toBeInTheDocument();
    const status = () =>
      within(screen.getByRole("group", { name: "Show grammar" })).getByRole("status");
    expect(status()).toHaveTextContent("1 on screen");
    // In focus, margin marks step aside.
    expect(screen.queryByRole("button", { name: /^Grammar: / })).toBeNull();

    // The second page's are marked while the first is the current one.
    expect(tok("staat")).toHaveClass("k-tok--spot");
    expect(tok("neemt")).toHaveClass("k-tok--spot");
    expect(tok("trein")).not.toHaveClass("k-tok--spot");

    await userEvent.click(screen.getByRole("button", { name: "Next one" }));
    expect(status()).toHaveTextContent("1 of 1 on screen");
    expect(tok("bel")).toHaveClass("k-tok--spot-current");
    await userEvent.click(screen.getByRole("button", { name: "Next one" }));
    // Off the screen (jsdom does not scroll to it), so the count stays the screen's.
    expect(status().querySelector(".k-sr")).toHaveTextContent(/^1 on screen$/);
    expect(tok("staat")).toHaveClass("k-tok--spot-current");
    await userEvent.click(screen.getByRole("button", { name: "Next one" }));
    // Off the screen (jsdom does not scroll to it), so the count stays the screen's.
    expect(status().querySelector(".k-sr")).toHaveTextContent(/^1 on screen$/);
    expect(tok("neemt")).toHaveClass("k-tok--spot-current");
    expect(tok("staat")).not.toHaveClass("k-tok--spot-current");

    // Esc (with nothing selected) clears the focus.
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(tok("neemt")).not.toHaveClass("k-tok--spot"));
    expect(screen.queryByRole("group", { name: "Show grammar" })).toBeNull();
  });

  it("the next page has its marks too, in Scroll and in Book", async () => {
    const markedSentences = () =>
      screen
        .getAllByRole("button", { name: /^Grammar: / })
        .map((m) => m.dataset["sent"])
        .sort();
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    setup();
    await screen.findAllByRole("button", { name: /^Grammar: / }, SLOW);
    const scroll = markedSentences();
    expect(scroll.length).toBeGreaterThan(1);
    cleanup();
    restoreLayout();
    restoreLayout = () => {};
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    setup();
    await screen.findAllByRole("button", { name: /^Grammar: / }, SLOW);
    await waitFor(() => expect(markedSentences()).toEqual(scroll));
  });

  /**
   * The text in short pages that start at these words, opened at the saved place `at` (a page
   * number).
   */
  const inPages = (firsts: string[], at: number) => (s: AppServices) => ({
    ...s,
    getReading: async (id: string) => {
      const v = await s.getReading(id);
      if (!v) return v;
      const starts = firsts.map((w) => v.text.content.indexOf(w));
      const all = v.plans.flatMap((p) => p.tokens);
      return {
        ...v,
        text: { ...v.text, place: { segment: at, char: starts[at]! } },
        plans: starts.map((charStart, k) => {
          const charEnd = starts[k + 1] ?? v.text.content.length;
          const inPage = (i: number) =>
            v.tokens[i]!.start >= charStart && v.tokens[i]!.start < charEnd;
          return {
            ...v.plans[0]!,
            segment: { ...v.plans[0]!.segment, charStart, charEnd },
            tokens: all.filter((t) => inPage(t.i)),
            clozes: [],
          };
        }),
      };
    },
  });
  const highlightStatus = () =>
    within(screen.getByRole("group", { name: "Show grammar" })).getByRole("status");

  it("in Scroll the hit jumped to stays the same one as the pages near the reader change", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    // Six short pages, opened at «omdat» (page 4): «bel» on page 0 is out of reach, and comes
    // near when the reader goes back to «woont» (page 1).
    setup(inPages(["Ik bel", "Ze woont", "een mooie", "Vandaag", "omdat", "Ze neemt"], 4));
    await userEvent.click(
      (await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW))[0]!,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Show in the text" }));
    // «neemt» is on screen. «staat», before the screen, is marked too.
    expect(highlightStatus()).toHaveTextContent("1 on screen");
    expect(tok("staat")).toHaveClass("k-tok--spot");
    expect(tok("bel")).not.toHaveClass("k-tok--spot");
    await userEvent.click(screen.getByRole("button", { name: "Next one" }));
    expect(tok("neemt")).toHaveClass("k-tok--spot-current");
    scrollToWord("woont");
    await waitFor(() => expect(tok("bel")).toHaveClass("k-tok--spot"));
    expect(highlightStatus()).toHaveTextContent("None on screen");
    expect(tok("neemt")).toHaveClass("k-tok--spot-current");
    scrollToWord("omdat");
    await waitFor(() => expect(highlightStatus()).toHaveTextContent("1 of 1 on screen"));
  });

  it("in Book the hit jumped to stays the same one after a turn back", async () => {
    // No turn animation: jsdom's frames come late on a busy machine, and the paper turn would
    // outlast the wait. BookPages.test.tsx tests the paper turn on its own clock.
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    // A screen starts at «Vandaag», so the reader stays in page 2 until the turn back.
    const v = (await createMockServices({ latencyMs: 0 }).getReading("t-utrecht"))!;
    const vandaag = v.tokens.find((t) => v.text.content.slice(t.start, t.end) === "Vandaag")!.i;
    restoreLayout = fakeBookLayout(vandaag);
    // Four short pages, opened at «Vandaag» (page 2): «bel» on page 0 is out of reach, and
    // comes near when a turn back brings the reader into page 1.
    setup(inPages(["Ik bel", "Ze woont", "Vandaag", "Ze neemt"], 2));
    await userEvent.click(
      (await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW))[0]!,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Show in the text" }));
    // «staat» is on the screen, «neemt» is further on.
    expect(highlightStatus()).toHaveTextContent("1 on screen");
    expect(tok("neemt")).toHaveClass("k-tok--spot");
    expect(tok("bel")).not.toHaveClass("k-tok--spot");
    await userEvent.click(screen.getByRole("button", { name: "Next one" }));
    expect(tok("staat")).toHaveClass("k-tok--spot-current");
    expect(highlightStatus()).toHaveTextContent("1 of 1 on screen");
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    await waitFor(() => expect(tok("bel")).toHaveClass("k-tok--spot"));
    expect(highlightStatus()).toHaveTextContent("None on screen");
    expect(tok("staat")).toHaveClass("k-tok--spot-current");
  });

  it("the count is the hits on screen, and ‹ › goes on to the next one in the text", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    setup();
    await userEvent.click(
      (await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW))[0]!,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Show in the text" }));
    // «bel … op» is on screen; «staat … op» and «neemt … mee» are further down.
    expect(highlightStatus()).toHaveTextContent("1 on screen");
    expect(tok("neemt")).toHaveClass("k-tok--spot");
    const next = () => userEvent.click(screen.getByRole("button", { name: "Next one" }));
    await next();
    expect(highlightStatus()).toHaveTextContent("1 of 1 on screen");
    await next();
    expect(tok("staat")).toHaveClass("k-tok--spot-current");
    // jsdom does not scroll to it: not on screen yet, so it is not counted.
    expect(highlightStatus()).toHaveTextContent("1 on screen");
    scrollToWord("Vandaag");
    await waitFor(() => expect(highlightStatus()).toHaveTextContent("1 of 1 on screen"));
  });

  it("the picker (in the … menu) suggests topics and searches the ones in the text", async () => {
    // The scroll reader: the next page's are marked too.
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    setup();
    await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW);
    await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Show grammar: off. Choose" }),
    );
    const pop = await screen.findByRole("dialog", { name: "Choose a grammar topic" });
    expect(within(pop).getByText("Suggested")).toBeInTheDocument();
    expect(within(pop).getByText("In this text")).toBeInTheDocument();
    await userEvent.type(within(pop).getByRole("searchbox"), "subord");
    const option = within(pop).getByRole("option", { name: /Subordinate clauses/ });
    await userEvent.click(option);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const focus = screen.getByRole("group", { name: "Show grammar" });
    expect(tok("omdat")).toHaveClass("k-tok--spot");
    expect(within(focus).getByRole("status")).toHaveTextContent("None on screen");
    scrollToWord("omdat");
    await waitFor(() => expect(within(focus).getByRole("status")).toHaveTextContent("1 on screen"));
  });

  it("Esc closes the picker the chip opened, and the focus goes back to the chip", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    setup();
    await userEvent.click(
      (await screen.findAllByRole("button", { name: "Grammar: Separable verbs" }, SLOW))[0]!,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Show in the text" }));
    const change = screen.getByRole("button", { name: "Show grammar: Separable verbs. Change" });
    await userEvent.click(change);
    await screen.findByRole("dialog", { name: "Choose a grammar topic" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(change).toHaveFocus());
    expect(screen.getByRole("group", { name: "Show grammar" })).toBeInTheDocument();
  });

  it("the topics chosen last come first in Suggested, also when the text opens again", async () => {
    const openPicker = async () => {
      await screen.findAllByRole("button", { name: "More reading options" }, SLOW);
      await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: /^Show grammar/ }));
      return screen.findByRole("dialog", { name: "Choose a grammar topic" });
    };
    /** The titles under Suggested, in their order. */
    const suggested = (pop: HTMLElement) => {
      const out: string[] = [];
      let el = within(pop).getByText("Suggested").nextElementSibling;
      while (el?.getAttribute("role") === "option") {
        out.push(el.querySelector(".gpick-item-title")!.textContent!);
        el = el.nextElementSibling;
      }
      return out;
    };
    setup();
    await screen.findAllByRole("button", { name: /^Grammar: / }, SLOW);
    const pop = await openPicker();
    const before = suggested(pop);
    expect(before.length).toBeGreaterThan(1);
    const last = before.at(-1)!;
    await userEvent.click(within(pop).getAllByRole("option", { name: new RegExp(last) })[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(suggested(await openPicker())[0]).toBe(last);
    cleanup();
    setup();
    await screen.findAllByRole("button", { name: /^Grammar: / }, SLOW);
    expect(suggested(await openPicker())[0]).toBe(last);
  });
});

describe("reading comforts", () => {
  it("changes and remembers size, theme and font per device", async () => {
    setup();
    await screen.findAllByText("bel");
    expect(page().style.getPropertyValue("--reader-size")).toBe("19.5px");
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    await userEvent.click(within(pop).getByRole("button", { name: "Larger text" }));
    expect(page().style.getPropertyValue("--reader-size")).toBe("22px");
    await userEvent.click(within(pop).getByRole("radio", { name: "Sepia" }));
    expect(page()).toHaveAttribute("data-reading-theme", "sepia");
    await userEvent.click(within(pop).getByRole("radio", { name: "Atkinson" }));
    await userEvent.click(within(pop).getByRole("radio", { name: "Wide" }));
    expect(readPrefs()).toEqual({
      ...DEFAULT_PREFS,
      size: 3,
      theme: "sepia",
      font: "atkinson",
      margins: "wide",
    });
    expect(page().style.getPropertyValue("--font-reading")).toMatch(/Atkinson/);
  });

  it("Ctrl/Cmd + and − step the size within its five steps", async () => {
    setup();
    await screen.findAllByText("bel");
    act(() => document.body.focus());
    for (let k = 0; k < 4; k++) fireEvent.keyDown(document.body, { key: "=", ctrlKey: true });
    expect(page().style.getPropertyValue("--reader-size")).toBe("25px");
    fireEvent.keyDown(document.body, { key: "-", metaKey: true });
    expect(readPrefs().size).toBe(3);
    fireEvent.keyDown(document.body, { key: "0", ctrlKey: true });
    expect(readPrefs().size).toBe(2);
  });

  it("falls back to the defaults when storage is broken or blocked", () => {
    localStorage.setItem("vuurtoren-reader-prefs", "{not json");
    expect(readPrefs()).toEqual(DEFAULT_PREFS);
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ size: 99, theme: "neon" }));
    expect(readPrefs()).toEqual({ ...DEFAULT_PREFS, size: 4 });
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(() => writePrefs(DEFAULT_PREFS)).not.toThrow();
    } finally {
      Storage.prototype.setItem = orig;
    }
  });

  it("focus mode goes full screen and dims nothing, in Scroll as in Book", async () => {
    for (const pages of ["scroll", "turn"]) {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages }));
      setup();
      await screen.findAllByText("bel");
      act(() => document.body.focus());
      fireEvent.keyDown(document.body, { key: "f" });
      expect(document.documentElement).toHaveAttribute("data-reading-focus");
      expect(document.querySelector(".k-reader--focus")).toBeNull();
      expect(screen.getByRole("button", { name: /Leave focus mode/ })).toBeInTheDocument();
      fireEvent.keyDown(document.body, { key: "Escape" });
      await waitFor(() =>
        expect(document.documentElement).not.toHaveAttribute("data-reading-focus"),
      );
      cleanup();
    }
  });

  it("Justify is offered in Scroll too, and the text follows it", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    setup();
    await screen.findAllByText("bel");
    const flow = document.querySelector(".scroll-flow")!;
    const before = flow.hasAttribute("data-justify");
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    await userEvent.click(within(pop).getByRole("switch", { name: "Justify" }));
    expect(flow.hasAttribute("data-justify")).toBe(!before);
  });

  it("Fade the other paragraphs is off by default and the Aa menu turns it on and off (Scroll)", async () => {
    expect(DEFAULT_PREFS.highlightParagraph).toBe(false);
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    setup();
    await screen.findAllByText("bel");
    expect(document.querySelector(".k-reader--focus")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    const toggle = within(pop).getByRole("switch", { name: "Fade the other paragraphs" });
    await userEvent.click(toggle);
    expect(readPrefs().highlightParagraph).toBe(true);
    const reader = document.querySelector(".k-reader")!;
    expect(reader).toHaveClass("k-reader--focus");
    expect(reader.querySelectorAll("p[data-current]")).toHaveLength(1);
    await userEvent.click(toggle);
    expect(readPrefs().highlightParagraph).toBe(false);
    expect(reader).not.toHaveClass("k-reader--focus");
  });

  it("the paragraph setting is offered in Scroll only, and Book never dims", async () => {
    localStorage.setItem(
      "vuurtoren-reader-prefs",
      JSON.stringify({ pages: "turn", highlightParagraph: true }),
    );
    setup();
    await screen.findAllByText("bel");
    expect(document.querySelector(".k-reader--focus")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    expect(within(pop).queryByRole("switch", { name: "Fade the other paragraphs" })).toBeNull();
  });
});

describe("marginMarks", () => {
  const hit = (topic: string, sent: number, i = sent * 10): GrammarHit => ({
    topic,
    tokens: [i],
    sent,
    start: 0,
    end: 1,
    note: "",
  });

  it("prefers topics at or just above the learner's level and never marks V2 or de/het", () => {
    const sep = grammarTopic("separable-verbs")!; // A2
    expect(topicPriority(sep, { level: "A2" })).toBeGreaterThan(
      topicPriority(sep, { level: "B1" }),
    );
    expect(topicPriority(sep, { level: "C1" })).toBe(0);
    expect(topicPriority(sep, { level: "C1", recentTopics: new Set([sep.id]) })).toBe(2);
    const marks = marginMarks(
      [hit("inversion", 0), hit("diminutives", 2), hit("separable-verbs", 4)],
      { level: "A2" },
    );
    expect([...marks.keys()]).toEqual([4]);
  });

  it("keeps at most one mark per two sentences, strongest first", () => {
    const hits = [
      hit("separable-verbs", 0), // A2
      hit("laten", 1), // B1, recent
      hit("separable-verbs", 2),
      hit("separable-verbs", 3),
      hit("position-verbs", 4),
    ];
    const marks = marginMarks(hits, { level: "A2", recentTopics: new Set(["laten"]) });
    expect([...marks.keys()]).toEqual([1, 3]);
    expect(marks.get(1)?.topic.id).toBe("laten");
    for (const s of marks.keys()) expect(marks.has(s + 1)).toBe(false);
    // Limited to the page's sentences.
    expect([...marginMarks(hits, { level: "A2" }, new Set([3, 4])).keys()]).toEqual([3]);
  });

  it("reads a rough level from the vocabulary estimate", () => {
    expect(levelFromVocabulary(0)).toBe("A2");
    expect(levelFromVocabulary(400)).toBe("A1");
    expect(levelFromVocabulary(2000)).toBe("B1");
    expect(levelFromVocabulary(9000)).toBe("C1");
  });
});

describe("headings", () => {
  /** The demo library has the two texts with headings. */
  const open = (path: string, wrap: (s: AppServices) => AppServices = (s) => s) => {
    const services = wrap(createMockServices({ latencyMs: 0, demoLibrary: true }));
    render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
    return { services };
  };

  it("a text with an outline shows its headings", async () => {
    open("/read/t-trein");
    expect(await screen.findByRole("heading", { name: /^De reis/, level: 3 }, SLOW)).toHaveClass(
      "k-head",
    );
    expect(screen.getByRole("heading", { name: /^Het station$/, level: 3 })).toBeInTheDocument();
  });

  it("an old pasted text shows the guessed heading, and nothing is written", async () => {
    const calls: string[] = [];
    const { services } = open(
      "/read/t-strand",
      (s) =>
        new Proxy(s, {
          get(target, key, receiver) {
            const v = Reflect.get(target, key, receiver) as unknown;
            if (typeof v !== "function") return v;
            return (...args: unknown[]) => {
              calls.push(String(key));
              return (v as (...a: unknown[]) => unknown).apply(target, args);
            };
          },
        }),
    );
    const h = await screen.findByRole("heading", { name: /^Op het strand/, level: 3 }, SLOW);
    expect(h.querySelector("[data-i]")).not.toBeNull();
    // The guess is shown, never stored: no import, and the text still has no outline.
    expect(calls).not.toContain("importText");
    expect((await services.getReading("t-strand"))?.text.outline).toBeUndefined();
  });

  it("an old story shows no guessed heading", async () => {
    open("/read/t-strand", (s) => ({
      ...s,
      getReading: async (id: string) => {
        const v = await s.getReading(id);
        return v && { ...v, text: { ...v.text, sourceKind: "paste", sourceRef: "story:x" } };
      },
    }));
    await screen.findAllByText("Zandvoort", { selector: "[data-tok]" }, SLOW);
    expect(document.querySelector(".k-head")).toBeNull();
  });
});

describe("bookmark ribbon", () => {
  const CONTENT_P1 = "Vandaag staat zij vroeg op";
  /** The text's bookmarks, as the services hold them. */
  const bookmarks = async (s: AppServices) =>
    (await s.annotations!("t-utrecht")).filter((a) => a.kind === "bookmark");
  /** Services that count recordLookup calls. */
  const counting = (calls: string[]) => (s: AppServices) => ({
    ...s,
    recordLookup: async (textId: string, key: string) => {
      calls.push(key);
      return s.recordLookup(textId, key);
    },
  });

  it("Scroll: a tap bookmarks the paragraph of the top word, a second tap removes it with Undo", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const lookups: string[] = [];
    const { services } = setup(counting(lookups));
    const content = (await services.getReading("t-utrecht"))!.text.content;
    const p1 = content.indexOf(CONTENT_P1);
    const ribbon = await screen.findByRole("button", { name: "Bookmark this paragraph" }, SLOW);
    expect(ribbon).toHaveAttribute("aria-pressed", "false");

    // At the top: the first paragraph.
    await userEvent.click(ribbon);
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "true"));
    // Adding shows no toast: the filled ribbon is the answer.
    expect(screen.queryByText("You removed the bookmark.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

    // Further down, in the second paragraph: not bookmarked yet.
    scrollToWord("trein");
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "false"));
    await userEvent.click(ribbon);
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "true"));
    const both = await bookmarks(services);
    expect(both.map((a) => [a.start, a.end])).toEqual([
      [0, 0],
      [p1, p1],
    ]);
    expect(both[0]!.quote).toBe(
      "Ik bel mijn zus op. Ze woont in Utrecht, een mooie stad met veel grachten.",
    );
    expect(both[1]!.quote).toBe(content.slice(p1, p1 + 80));
    const added = both[1]!;

    // The second tap removes it; Undo brings the same bookmark back.
    await userEvent.click(ribbon);
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "false"));
    expect(await screen.findByText("You removed the bookmark.")).toBeInTheDocument();
    expect((await bookmarks(services)).map((a) => a.start)).toEqual([0]);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "true"));
    expect((await bookmarks(services)).find((a) => a.start === p1)?.annId).toBe(added.annId);

    // Bookmarking is not looking a word up.
    expect(lookups).toEqual([]);
  });

  it("Book: a tap bookmarks the paragraph of the page's first word, and the page before shows it too", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    const v = (await createMockServices({ latencyMs: 0 }).getReading("t-utrecht"))!;
    const word = (w: string) => v.tokens.find((t) => v.text.content.slice(t.start, t.end) === w)!;
    // A screen starts at «omdat», in the middle of the second paragraph.
    restoreLayout = fakeBookLayout(word("omdat").i);
    const { services } = setup((s) => ({
      ...s,
      getReading: async (id: string) => {
        const r = await s.getReading(id);
        return r && { ...r, text: { ...r.text, place: { segment: 0, char: word("omdat").start } } };
      },
    }));
    const p1 = v.text.content.indexOf(CONTENT_P1);
    const ribbon = await screen.findByRole("button", { name: "Bookmark this page" }, SLOW);
    expect(ribbon).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(ribbon);
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "true"));
    expect((await bookmarks(services)).map((a) => [a.start, a.end])).toEqual([[p1, p1]]);

    // Four words a screen: «staat zij vroeg op», then «veel grachten. Vandaag», then «een
    // mooie stad met». The first two hold the paragraph, the third does not.
    const pageLine = () => document.querySelector(".book-left")!.textContent;
    const back = async () => {
      const before = pageLine();
      act(() => document.body.focus());
      fireEvent.keyDown(document.body, { key: "ArrowLeft" });
      await waitFor(() => expect(pageLine()).not.toBe(before));
      return screen.getByRole("button", { name: "Bookmark this page" });
    };
    expect(await back()).toHaveAttribute("aria-pressed", "true");
    expect(await back()).toHaveAttribute("aria-pressed", "true");
    expect(await back()).toHaveAttribute("aria-pressed", "false");
  });

  it("Book: one tap on a screen with two bookmarks removes both, and Undo brings both back", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    const v = (await createMockServices({ latencyMs: 0 }).getReading("t-utrecht"))!;
    const word = (w: string) => v.tokens.find((t) => v.text.content.slice(t.start, t.end) === w)!;
    const p1 = v.text.content.indexOf(CONTENT_P1);
    // Four words a screen; the one opened holds «veel grachten. Vandaag»: the end of the first
    // paragraph and the start of the second, each bookmarked.
    restoreLayout = fakeBookLayout(word("omdat").i);
    const { services } = setup((s) => {
      for (const start of [0, p1])
        void s.addAnnotation!({
          textId: "t-utrecht",
          kind: "bookmark",
          start,
          end: start,
          segment: 0,
          quote: v.text.content.slice(start, start + 20),
        });
      return {
        ...s,
        getReading: async (id: string) => {
          const r = await s.getReading(id);
          return (
            r && { ...r, text: { ...r.text, place: { segment: 0, char: word("veel").start } } }
          );
        },
      };
    });
    const ribbon = await screen.findByRole("button", { name: "Bookmark this page" }, SLOW);
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "true"));
    const before = (await bookmarks(services)).map((a) => a.annId).sort();
    expect(before).toHaveLength(2);

    await userEvent.click(ribbon);
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "false"));
    expect(await bookmarks(services)).toEqual([]);
    // One toast for both.
    expect(await screen.findAllByText("You removed the bookmark.")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "true"));
    expect((await bookmarks(services)).map((a) => a.annId).sort()).toEqual(before);
  });

  it("key B bookmarks and removes on a computer", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const { services } = setup();
    const ribbon = await screen.findByRole("button", { name: "Bookmark this paragraph" }, SLOW);
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "b" });
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "true"));
    expect((await bookmarks(services)).map((a) => a.start)).toEqual([0]);
    fireEvent.keyDown(document.body, { key: "B" });
    await waitFor(() => expect(ribbon).toHaveAttribute("aria-pressed", "false"));
    expect(await bookmarks(services)).toEqual([]);
    expect(await screen.findByText("You removed the bookmark.")).toBeInTheDocument();
    // The shortcuts list names it.
    fireEvent.keyDown(document.body, { key: "?" });
    const keys = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(keys).getByText("B")).toBeInTheDocument();
    expect(within(keys).getByText("Bookmark this page or paragraph")).toBeInTheDocument();
  });
});

describe("bookmark marks", () => {
  const CONTENT_P1 = "Vandaag staat zij vroeg op";
  const bookmarks = async (s: AppServices) =>
    (await s.annotations!("t-utrecht")).filter((a) => a.kind === "bookmark");
  /** Services with a bookmark on the second paragraph, which starts at `start`. */
  const marked = (start: number) => (s: AppServices) => {
    void s.addAnnotation!({
      textId: "t-utrecht",
      kind: "bookmark",
      start,
      end: start,
      segment: 0,
      quote: CONTENT_P1,
    });
    return s;
  };
  const p1 = async () =>
    (await createMockServices({ latencyMs: 0 }).getReading("t-utrecht"))!.text.content.indexOf(
      CONTENT_P1,
    );

  it("Scroll on a computer: a bookmark below the top has a margin mark; a click removes it with Undo", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const { services } = setup(marked(await p1()));
    const mark = await screen.findByRole("button", { name: /^Remove the bookmark at / }, SLOW);
    const before = await bookmarks(services);
    expect(before).toHaveLength(1);
    await userEvent.click(mark);
    expect(await screen.findByText("You removed the bookmark.")).toBeInTheDocument();
    expect(await bookmarks(services)).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Remove the bookmark at / })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(
      await screen.findByRole("button", { name: /^Remove the bookmark at / }),
    ).toBeInTheDocument();
    expect((await bookmarks(services)).map((a) => a.annId)).toEqual(before.map((a) => a.annId));
  });

  it("Book: a tick on the scrub bar at the bookmark's screen, and no margin marks", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    const v = (await createMockServices({ latencyMs: 0 }).getReading("t-utrecht"))!;
    const first = v.tokens.find((t) => t.start === v.text.content.indexOf(CONTENT_P1))!;
    restoreLayout = fakeBookLayout();
    setup(marked(await p1()));
    // Four words a screen. «Vandaag» is not the first word of its screen, and its paragraph runs on:
    // the tick is on the next screen, the first that opens in the paragraph.
    expect(first.i % 4).not.toBe(0);
    const screen4 = Math.floor(first.i / 4) + 1;
    await waitFor(
      () => expect(document.querySelectorAll(".book-scrub-tick")).toHaveLength(1),
      SLOW,
    );
    const screens = Number(/of (\d+)/.exec(document.querySelector(".book-left")!.textContent!)![1]);
    const share = screen4 / (screens - 1);
    // Where the thumb's center is (the 14 px thumb), as the style reads it back.
    const expected = document.createElement("span");
    expected.style.left = `calc(${share * 100}% + ${(0.5 - share) * 14}px)`;
    expect(document.querySelector<HTMLElement>(".book-scrub-tick")!.style.left).toBe(
      expected.style.left,
    );
    expect(document.querySelector(".margin-mark")).toBeNull();
  });

  it("Book: a tick on the page that was marked, also one that opens mid-paragraph and the last; a paragraph over two pages fills both and ticks the first; a text size change keeps the rule", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    // Six paragraphs of 2, 8, 8, 2, 2 and 6 words, no punctuation: four words a screen, so pages
    // 1-7 open on words 0, 4, 8, …, 24. Page 2 opens in the second paragraph (it started on page
    // 1), page 3 too; page 4 opens in the middle of the third; page 6 in the fifth; page 7 (the
    // last) in the sixth, which started on page 6.
    const words = ["boom", "huis", "kat", "fiets", "brood", "water"];
    const sizes = [2, 8, 8, 2, 2, 6];
    const content = sizes.map((n, p) => Array<string>(n).fill(words[p]!).join(" ")).join("\n\n");
    const services = createMockServices({ latencyMs: 0 });
    const id = await services.importText({
      kind: "paste",
      title: "Zes alinea's",
      content,
      ref: "story:ticks",
    });
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: [`/read/${id}`] })}
      />,
    );
    const ribbon = () => screen.getByRole("button", { name: "Bookmark this page" });
    await screen.findByRole("button", { name: "Bookmark this page" }, SLOW);
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    const screensNow = () => Number(/of (\d+)/.exec(pageLine())![1]);
    const pageNow = () => Number(/Page (\d+)/.exec(pageLine())![1]);
    await waitFor(() => expect(screensNow()).toBe(7));
    const goTo = async (n: number) => {
      while (pageNow() !== n) {
        const before = pageLine();
        act(() => document.body.focus());
        fireEvent.keyDown(document.body, { key: pageNow() < n ? "ArrowRight" : "ArrowLeft" });
        await waitFor(() => expect(pageLine()).not.toBe(before));
      }
    };
    const marked = [2, 4, 6, 7];
    for (const p of marked) {
      await goTo(p);
      // Not marked yet: outlined.
      expect([p, ribbon().getAttribute("aria-pressed")]).toEqual([p, "false"]);
      await userEvent.click(ribbon());
      await waitFor(() => expect(ribbon()).toHaveAttribute("aria-pressed", "true"));
    }
    // Each is stored at its paragraph's start.
    const starts = content
      .split("\n\n")
      .map((_, p, all) => all.slice(0, p).reduce((n, x) => n + x.length + 2, 0));
    expect((await services.annotations!(id)).map((a) => a.start).sort((a, b) => a - b)).toEqual([
      starts[1],
      starts[2],
      starts[4],
      starts[5],
    ]);

    /** Where the thumb's center is at page `n` (from 1), as the style reads it back. */
    const leftAt = (n: number, of: number) => {
      const share = (n - 1) / (of - 1);
      const s = document.createElement("span");
      s.style.left = `calc(${share * 100}% + ${(0.5 - share) * 14}px)`;
      return s.style.left;
    };
    const ticks = () =>
      [...document.querySelectorAll<HTMLElement>(".book-scrub-tick")].map((t) => t.style.left);
    await waitFor(() => expect(ticks()).toEqual(marked.map((p) => leftAt(p, 7))));
    // Page 3 opens in the second paragraph too: filled, but no tick of its own.
    await goTo(3);
    expect(ribbon()).toHaveAttribute("aria-pressed", "true");

    // Larger text: the screens now open on words 0, 1, 5, 9, …, eight of them. The paragraphs
    // open pages 3, 5, 7 and 8.
    restoreLayout();
    restoreLayout = fakeBookLayout(1);
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    await userEvent.click(within(pop).getByRole("button", { name: "Larger text" }));
    await waitFor(() => expect(screensNow()).toBe(8));
    await waitFor(() => expect(ticks()).toEqual([3, 5, 7, 8].map((p) => leftAt(p, 8))));
  });
});
