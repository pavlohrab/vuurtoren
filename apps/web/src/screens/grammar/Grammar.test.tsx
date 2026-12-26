import { PHONE } from "../../shell/isComputer.js";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { curriculum, grammarTopic, grammarTopics } from "@app/content";
import type { Exercise, TopicScore } from "@app/core";
import { RESULT_RESTS } from "@app/ui";
import { App } from "../../App.js";
import { MOCK_EXERCISES } from "../../services/mockPractice.js";
import { createMockAI } from "../../services/mockAI.js";
import { createMockServices } from "../../services/mock.js";
import { AICheckError, ServerUnreachableError } from "../../services/errors.js";
import type { AppServices } from "../../services/types.js";
import { nextTopics } from "./GrammarNext.js";
import { layout } from "../../shell/testLayout.js";
import { resultRested } from "../lesson/testResult.js";
import { matchTopic, topicToPractise, topicsToPractise } from "./Grammar.js";
import { practiceOffer, topicLine } from "./GrammarCommon.js";
import { splitMistake } from "./GrammarTopic.js";

// The routes are code-split: load the screens once up front, so the first test of the file
// does not spend its findBy budget on a cold dynamic import (that made it flaky under load).
beforeAll(async () => {
  configure({ asyncUtilTimeout: 5000 });
  await Promise.all([import("./Grammar.js"), import("../Practice.js"), import("../ReaderPage.js")]);
}, 30_000);
vi.setConfig({ testTimeout: 20_000 });
afterEach(() => {
  try {
    localStorage.clear();
  } catch {
    // ignore
  }
});

/** The list rows (links) of one index section, found by its heading. */
async function shelf(name: RegExp | string): Promise<HTMLElement> {
  const h = await screen.findByRole("heading", { level: 2, name });
  return h.closest("section") as HTMLElement;
}
const rowTitles = (section: HTMLElement) =>
  [...section.querySelectorAll(".grammar-row-title")].map((e) => e.textContent);

/** Every topic's session would have its five exercises (the demo texts have few hits). */
const allReady = (s: AppServices): AppServices => ({ ...s, topicPracticeReady: async () => true });

function setup(path: string, wrap?: (s: AppServices) => AppServices) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const base = createMockServices({ latencyMs: 0 });
  const services = wrap ? wrap(base) : base;
  render(<App services={services} history={history} />);
  return { history, services };
}

describe("a grammar topic", () => {
  it("is the part used last when it opens", async () => {
    localStorage.removeItem("vuurtoren.lastPart");
    setup("/grammar/negation");
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("vuurtoren.lastPart") ?? "null")).toMatchObject({
        kind: "grammar",
        topic: "negation",
      }),
    );
  });
});

/** What Practice names, for the choice of the next topic. */
const named =
  (...ids: string[]): AppServices["slips"] =>
  async () => ({
    met: null,
    mistakes: null,
    more: null,
    topics: ids.map((id) => ({ id, title: id, percent: 70, state: "progress" as const })),
  });
/** The topics that may come next for a learner on the way to A2 who has practiced none. */
const inOrder = () => nextTopics([], curriculum(), {}, "A2");
const unpractised = (s: AppServices): AppServices => ({
  ...s,
  slips: named(),
  grammarScores: async () => ({}),
});

describe("a row's line", () => {
  // The list as a phone has it. GrammarSheet.test.tsx has a computer's.
  beforeEach(() => layout("phone"));
  afterEach(() => void vi.unstubAllGlobals());

  it("goes on with a small letter after a comma", () => {
    const line = (state: string) => render(topicLine({ level: "A2", state })).container.textContent;
    expect(line("Not practiced yet")).toBe("A2, not practiced yet");
    expect(line("Next for you, seen 4 times")).toBe("A2, next for you, seen 4 times");
  });

  it("says Next for you, seen so many times", async () => {
    setup("/grammar", (s) => ({ ...s, slips: named("separable-verbs") }));
    expect(await screen.findByText(/^Next for you, /)).toHaveTextContent(
      "Next for you, seen 4 times",
    );
  });
});

describe("Grammar index", () => {
  // The list as a phone has it. GrammarSheet.test.tsx has a computer's.
  beforeEach(() => layout("phone"));
  afterEach(() => void vi.unstubAllGlobals());

  const nextRows = () =>
    [...document.querySelectorAll(".k-rowlink")].filter((r) =>
      within(r as HTMLElement).queryByText(/^Next for you/),
    );
  const practisable = () => curriculum().filter((t) => practiceOffer(t, false) === "practise");

  it("marks the topic that a computer offers with Next, and no other", async () => {
    const [first] = inOrder();
    setup("/grammar", (s) => allReady(unpractised(s)));
    await waitFor(() => expect(nextRows()).toHaveLength(1));
    expect(nextRows()[0]!.querySelector(".grammar-row-title")?.textContent).toBe(first!.title);
  });

  it("moves Next past a topic once it is mastered", async () => {
    const [first, second] = inOrder();
    const mastered: TopicScore = {
      state: "mastered",
      answers: 20,
      window: 20,
      right: 18,
      percent: 90,
      lastAt: 1,
      refreshDue: false,
      refreshOn: null,
      inProgressSince: null,
    };
    setup("/grammar", (s) => ({
      ...allReady(unpractised(s)),
      grammarScores: async () => ({ [first!.id]: mastered }),
    }));
    await waitFor(() => expect(nextRows()).toHaveLength(1));
    expect(nextRows()[0]!.querySelector(".grammar-row-title")?.textContent).toBe(second!.title);
  });

  it("keeps Next at a topic after one answer: it is not mastered yet", async () => {
    const [first] = inOrder();
    const gender = MOCK_EXERCISES.find((e) => e.kind === "gender")!;
    const base = createMockServices({ latencyMs: 0 });
    const history = createMemoryHistory({ initialEntries: [`/grammar/${first!.id}/practice`] });
    render(
      <App
        services={{ ...allReady(base), slips: named(), startTopicPractice: async () => [gender] }}
        history={history}
      />,
    );
    await screen.findByText("schuur");
    await userEvent.keyboard("d");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("link", { name: /Back to/ });
    expect(await base.practisedTopics()).toEqual([first!.id]);
    history.push("/grammar");
    await waitFor(() => expect(nextRows()).toHaveLength(1));
    expect(nextRows()[0]!.querySelector(".grammar-row-title")?.textContent).toBe(first!.title);
  });

  it("groups topics by level with hit counts from Your texts", async () => {
    setup("/grammar");
    const a1 = await shelf(/^A1$/);
    // The learning path: curriculum order within the level, a line on what the level covers.
    expect(rowTitles(a1)[0]).toBe("Spelling rules (one vowel or two)");
    expect(rowTitles(a1)).toHaveLength(grammarTopics().filter((t) => t.level === "A1").length);
    expect(a1.querySelector(".grammar-level-line")?.textContent).toMatch(/present tense/);
    expect(await shelf(/^B1$/)).toBeInTheDocument();
    const row = screen.getByText("Separable verbs").closest("a") as HTMLElement;
    expect(row).toHaveAttribute("href", "/grammar/separable-verbs");
    // The level heading says A2; the row does not repeat it.
    expect(within(row).queryByText("A2")).toBeNull();
    // Three separable verbs in "Een dag in Utrecht", one in "Een regenachtige dag".
    expect(await within(row).findByText("Seen 4 times")).toBeInTheDocument();
  });

  it("switches to topic shelves, remembers the view and filters by search", async () => {
    setup("/grammar");
    await shelf(/^A1$/);
    await userEvent.click(screen.getByRole("tab", { name: "By topic" }));
    const order = await shelf("Word order");
    expect(rowTitles(order)).toContain("Inversion");
    // Topic shelves mix levels, so each row shows its own.
    const inversion = within(order).getByText("Inversion").closest("a") as HTMLElement;
    expect(within(inversion).getByText(grammarTopic("inversion")!.level)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^A1$/ })).toBeNull();
    expect(localStorage.getItem("vuurtoren.grammar.view")).toBe("topic");

    await userEvent.type(screen.getByRole("searchbox", { name: "Search topics" }), "passive");
    const titles = [...document.querySelectorAll(".grammar-row-title")].map((e) => e.textContent);
    expect(titles).toContain("The passive (worden and zijn)");
    expect(titles).not.toContain("Inversion");
    expect(screen.getByRole("status")).toHaveTextContent(`${titles.length} topics`);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search topics" }), "zzz");
    expect(screen.getByText(/No topic matches/)).toBeInTheDocument();
  });

  it("opens in the remembered view", async () => {
    localStorage.setItem("vuurtoren.grammar.view", "topic");
    setup("/grammar");
    expect(await shelf("Word order")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "By topic" })).toHaveAttribute("aria-selected", "true");
  });

  it("Practise grammar opens the practisable topic seen most in your texts", async () => {
    setup("/grammar");
    const link = await screen.findByRole("link", { name: "Practice grammar" });
    expect(link.getAttribute("href")).toMatch(/^\/grammar\/[^/]+\/practice$/);

    const path = grammarTopics();
    const practisable = path.filter((t) => practiceOffer(t, false) === "practise");
    const [first, second] = practisable;
    expect(topicToPractise(path, undefined)).toBe(first);
    const counts = Object.fromEntries(second!.detects.map((d) => [d, 4]));
    const overview = { counts, textCounts: counts, texts: 2, missing: 0 };
    expect(topicToPractise(path, overview)).toBe(second);
  });

  it("Practise grammar passes over topics found in nearly every sentence", () => {
    const path = grammarTopics();
    const deHet = grammarTopic("de-het")!;
    const counts = {
      ...Object.fromEntries(grammarTopic("present-tense")!.detects.map((d) => [d, 90])),
      ...Object.fromEntries(grammarTopic("personal-pronouns")!.detects.map((d) => [d, 80])),
      ...Object.fromEntries(deHet.detects.map((d) => [d, 3])),
    };
    const overview = { counts, textCounts: counts, texts: 2, missing: 0 };
    expect(topicToPractise(path, overview)).toBe(deHet);
  });

  it("matches title and summary, ignoring case, accents and Markdown", () => {
    const t = grammarTopic("present-tense")!;
    expect(matchTopic(t, "PRESENT")).toBe(true);
    expect(matchTopic(t, "stem plurals")).toBe(true);
    expect(matchTopic(t, "passive")).toBe(false);
  });
});

describe("Grammar topic page", () => {
  // The page as a phone has it. TopicSheet.test.tsx has a computer's.
  beforeEach(() => layout("phone"));
  afterEach(() => void vi.unstubAllGlobals());

  it("renders the page, your examples before Tatoeba, and a Practise link", async () => {
    setup("/grammar/separable-verbs", allReady);
    expect(
      (await screen.findAllByRole("heading", { level: 1, name: "Separable verbs" })).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Explanation" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Common mistakes" })).toBeInTheDocument();
    // Markdown: Dutch in italics is marked as Dutch.
    expect(document.querySelector('.grammar-prose em[lang="nl"]')).not.toBeNull();

    const own = await screen.findByText((_, el) => el?.textContent === "Ik bel mijn zus op.");
    expect(within(own).getByText("bel").tagName).toBe("MARK");
    expect(screen.getAllByRole("link", { name: "Een dag in Utrecht" })[0]).toHaveAttribute(
      "href",
      "/read/t-utrecht",
    );
    const tatoeba = screen.getByText(
      (_, el) => el?.textContent === "Hij belt zijn moeder elke dag op." && el.tagName === "P",
    );
    expect(own.compareDocumentPosition(tatoeba) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // In the page: the tab bar has a link Practice too.
    const page = within(document.querySelector("#content") as HTMLElement);
    expect(page.getByRole("link", { name: "Practice" })).toHaveAttribute(
      "href",
      "/grammar/separable-verbs/practice",
    );
  });

  it("leaves out your examples when there are none, and says when Tatoeba is unavailable", async () => {
    setup("/grammar/imperative", (s) => ({
      ...s,
      grammarExamples: async () => ({ library: [], tatoeba: [], tatoebaUnavailable: true }),
    }));
    expect(await screen.findByText(/Example sentences are unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Examples from your reading" })).toBeNull();
  });

  it("shows the pattern box, mistakes as pairs and the learning path", async () => {
    setup("/grammar/present-tense");
    expect(
      (await screen.findAllByRole("heading", { level: 1, name: "The present tense" })).length,
    ).toBeGreaterThan(0);
    const box = screen.getByRole("figure", { name: "Pattern" });
    expect(within(box).getByText(/ik woon/)).toBeInTheDocument();
    // The pattern is not repeated in the explanation prose.
    expect(screen.queryByRole("heading", { level: 3, name: "Pattern" })).toBeNull();
    const mistakes = screen.getByRole("heading", { name: "Common mistakes" }).closest("section")!;
    expect(within(mistakes).getAllByText("Mistake:").length).toBeGreaterThan(1);
    expect(within(mistakes).getAllByText("Instead:").length).toBeGreaterThan(1);
    const path = screen.getByRole("navigation", { name: "Learning path" });
    expect(within(path).getByRole("link", { name: /Previous/ })).toHaveAttribute(
      "href",
      "/grammar/personal-pronouns",
    );
    expect(within(path).getByRole("link", { name: /Next/ })).toHaveAttribute(
      "href",
      "/grammar/de-het",
    );
    expect(screen.getByRole("link", { name: /Spelling rules/ })).toHaveAttribute(
      "href",
      "/grammar/spelling-rules",
    );
  });

  it("offers no Practise on a page without a detector", async () => {
    setup("/grammar/verb-pairs");
    expect((await screen.findAllByRole("heading", { level: 1 })).length).toBeGreaterThan(0);
    const topicPractice = screen
      .queryAllByRole("link", { name: /^Practice/ })
      .filter((a) => a.getAttribute("href")?.startsWith("/grammar/"));
    expect(topicPractice).toEqual([]);
  });

  it("ends with the topic's sources, each opening in a new tab", async () => {
    setup("/grammar/relative-pronouns");
    const link = await screen.findByRole("link", { name: "e-ANS 5.8" });
    expect(link).toHaveAttribute("href", "https://e-ans.ivdnt.org/topics/pid/ans0508lingtopic");
    expect(link).toHaveAttribute("target", "_blank");
    const line = link.closest("p")!;
    expect(line).toHaveTextContent(/^Sources:/);
    expect(within(line).getAllByRole("link")).toHaveLength(
      grammarTopic("relative-pronouns")!.sources.length,
    );
    expect(within(line).getByRole("link", { name: "Taaladvies (dat / wat)" })).toHaveAttribute(
      "rel",
      "noreferrer",
    );
  });

  it("handles an unknown topic", async () => {
    setup("/grammar/nope");
    expect(await screen.findByText("This topic was not found")).toBeInTheDocument();
  });
});

describe("Topic page helpers", () => {
  it("splits a mistake into the wrong form and the fix", () => {
    expect(
      splitMistake("Adding -t after ik: _ik werkt_. With ik, use the bare stem: _ik werk_."),
    ).toEqual({
      wrong: "Adding -t after ik: _ik werkt_.",
      right: "With ik, use the bare stem: _ik werk_.",
    });
    expect(splitMistake("_Er wordt erover veel gepraat._ Let the preposition move.")).toEqual({
      wrong: "_Er wordt erover veel gepraat._",
      right: "Let the preposition move.",
    });
    expect(splitMistake("Writing 3.5 for three and a half. In Dutch it is _3,5_.").right).toBe(
      "In Dutch it is _3,5_.",
    );
    expect(splitMistake("Only one sentence here.")).toEqual({
      wrong: "Only one sentence here.",
      right: "",
    });
  });

  it("splits most mistakes on the pages into pairs without losing text", () => {
    let all = 0;
    let pairs = 0;
    for (const t of grammarTopics()) {
      const md = t.sections.find((s) => s.id === "common-mistakes")?.markdown ?? "";
      for (const line of md.split("\n").filter((l) => l.startsWith("- "))) {
        const { wrong, right } = splitMistake(line.slice(2));
        expect(`${wrong} ${right}`.trim()).toBe(line.slice(2).trim());
        all++;
        if (right) pairs++;
      }
    }
    expect(pairs / all).toBeGreaterThan(0.9);
  });

  it("offers Practise only with a detector, AI sentences only when they can be checked", () => {
    const sep = grammarTopic("separable-verbs")!;
    const pairs = grammarTopic("verb-pairs")!;
    expect(practiceOffer(sep, false)).toBe("practise");
    expect(practiceOffer(pairs, true)).toBeNull();
    expect(practiceOffer({ ...sep, practice: [] }, false)).toBeNull();
    expect(practiceOffer({ ...sep, practice: [] }, true)).toBeNull();
    expect(practiceOffer({ ...pairs, detects: ["x"], practice: [] }, true)).toBeNull();
  });

  it("offers Practice on the topic cloze pages, and modal particles keeps its cloze choice", () => {
    for (const id of [
      "numbers",
      "dates-and-time",
      "prepositions",
      "indefinite-pronouns",
      "adverbs",
    ]) {
      const t = grammarTopic(id)!;
      expect(t.practice, id).toEqual(["topic-cloze"]);
      expect(practiceOffer(t, false), id).toBe("practise");
    }
    expect(grammarTopic("modal-particles")!.practice).toEqual(["cloze-choice"]);
  });
});

describe("Topic exercises", () => {
  it("practises only sentences in which the topic was detected", async () => {
    let built: Exercise[] = [];
    let asked: unknown;
    setup("/grammar/inversion/practice", (s) => ({
      ...s,
      startTopicPractice: async (opts) => {
        asked = opts;
        built = await s.startTopicPractice(opts);
        return built;
      },
    }));
    expect(await screen.findByText("Put the words in order")).toBeInTheDocument();
    expect(asked).toMatchObject({ detects: ["inversion"], kinds: ["scramble"] });
    const hitSentences = new Set([
      "Vandaag staat zij vroeg op omdat de trein om acht uur vertrekt.",
      "Morgen wordt het misschien beter, zegt de weerman.",
      "Morgen ga ik naar school.",
      "Gisteren kocht hij een nieuwe fiets.",
      "Morgen bel ik mijn moeder op.",
      "Omdat het gisteren zo hard regende, bleven we binnen.",
    ]);
    expect(built.length).toBeGreaterThan(0);
    for (const e of built) expect(hitSentences).toContain(e.answer);
  });

  /** The mock's de/het exercises as a topic session builds them. */
  const topicGender = (key: string): Exercise => ({
    ...MOCK_EXERCISES.find((e) => e.kind === "gender" && e.key === key)!,
    topic: "de-het",
    fromTopic: true,
  });

  it("offers no grammar-page link after a miss: the session has Back to the topic", async () => {
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [topicGender("schuur"), topicGender("boek")],
    }));
    await screen.findByText("schuur");
    await userEvent.keyboard("h");
    expect(await screen.findByText(/Most nouns take de\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /More about/ })).toBeNull();
  });

  it("offers no Another example after a right answer: the sentence is the topic's", async () => {
    const brug = MOCK_EXERCISES.find((e) => e.kind === "cloze-typed" && e.key === "brug")!;
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [
        { ...brug, topic: "de-het", fromTopic: true },
        topicGender("boek"),
      ],
    }));
    await userEvent.type(await screen.findByRole("textbox"), "brug{Enter}");
    expect(await screen.findByRole("button", { name: "Continue" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Another example/ })).toBeNull();
  });

  /** A missed exercise comes back at the end of the session. */
  async function secondGo(word: string, key: string) {
    await screen.findByText(word);
    await userEvent.keyboard(key);
    await resultRested();
    await userEvent.keyboard("{Enter}");
  }

  it("ends without the missed line for the topic it practised", async () => {
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [topicGender("schuur"), topicGender("boek")],
    }));
    await screen.findByText("schuur");
    await userEvent.keyboard("h");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await screen.findByText("boek");
    await userEvent.keyboard("d");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await secondGo("schuur", "d");
    await secondGo("boek", "h");
    await screen.findByRole("link", { name: /Back to/ });
    expect(screen.queryByText(/missed\./)).toBeNull();
    expect(screen.queryByRole("link", { name: "Read about it" })).toBeNull();
  });

  it("puts the filled button first for the keys when the two stand under each other", async () => {
    // jsdom lays nothing out: each element stands under the one before it.
    const spy = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return [...(this.parentElement?.children ?? [])].indexOf(this) * 50;
    });
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [topicGender("schuur")],
    }));
    await screen.findByText("schuur");
    await userEvent.keyboard("d");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    const back = await screen.findByRole("link", { name: /^Back to/ });
    const again = screen.getByRole("button", { name: "Practice again" });
    expect(back.compareDocumentPosition(again)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    spy.mockRestore();
  });

  it("ends a topic session with Practice done, the topic under it and its two numbers", async () => {
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [topicGender("schuur"), topicGender("boek")],
    }));
    await screen.findByText("schuur");
    await userEvent.keyboard("h");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await screen.findByText("boek");
    // schuur takes de (missed), boek takes het (right).
    await userEvent.keyboard("h");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await secondGo("schuur", "d");
    const head = await screen.findByRole("heading", { level: 1, name: "Practice done" });
    expect(head).toHaveFocus();
    expect(screen.getByText(grammarTopic("de-het")!.title, { selector: "p" })).toBeVisible();
    // The one that came back after a miss is not a third exercise.
    expect(screen.getByText("exercises done").previousSibling).toHaveTextContent("2");
    expect(screen.getByText("right").previousSibling).toHaveTextContent("1");
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(head.parentElement).not.toHaveTextContent(/today/i);
    expect(screen.getByRole("button", { name: "Practice again" })).toHaveClass("k-btn--secondary");
    expect(screen.getByRole("link", { name: /^Back to/ })).toHaveClass("k-btn--primary");
  });

  it.each([
    [false, "The AI could not check 1 sentence."],
    [true, "You made no mistakes, but the AI could not check 1 sentence."],
  ])(
    "says that the AI could not check a sentence (another answer right: %s)",
    async (right, line) => {
      const base = createMockServices({ latencyMs: 0 });
      setup("/grammar/de-het/practice", (s) => ({
        ...s,
        startTopicPractice: async () => [
          ...(right ? [topicGender("boek")] : []),
          { ...topicGender("schuur"), id: "unchecked" },
        ],
        answerExercise: async (x, ...rest) => {
          if (x.id === "unchecked") throw new AICheckError("no");
          return base.answerExercise(x, ...rest);
        },
      }));
      if (right) {
        await screen.findByText("boek");
        await userEvent.keyboard("h");
        await resultRested();
        await userEvent.keyboard("{Enter}");
      }
      await screen.findByText("schuur");
      await userEvent.keyboard("d");
      await screen.findByTestId("not-checked");
      // The panel takes presses 400 ms after it came.
      await act(() => new Promise<void>((r) => setTimeout(r, 450)));
      await userEvent.click(await screen.findByRole("button", { name: /^(Continue|Finish)/ }));
      await screen.findByRole("heading", { level: 1, name: "Practice done" });
      expect(screen.getByText(line)).toBeVisible();
    },
  );

  /** A topic session of one right answer, to its end. */
  async function topicDone() {
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [topicGender("schuur")],
    }));
    await screen.findByText("schuur");
    await userEvent.keyboard("d");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("heading", { level: 1, name: "Practice done" });
  }

  it.each(["{Enter}", "{Escape}"])(
    "on a computer %s at the end goes back to the topic, after the rest",
    async (key) => {
      await topicDone();
      if (key === "{Enter}") {
        await userEvent.keyboard(key);
        expect(screen.getByRole("heading", { level: 1, name: "Practice done" })).toBeVisible();
        await new Promise((r) => setTimeout(r, RESULT_RESTS + 20));
      }
      await userEvent.keyboard(key);
      expect(
        await screen.findByRole("heading", { level: 1, name: grammarTopic("de-het")!.title }),
      ).toBeVisible();
    },
  );

  it("on a computer the end names Enter, and leads to all grammar topics too", async () => {
    await topicDone();
    expect(screen.getByRole("link", { name: /^Back to/ })).toHaveTextContent("Enter");
    expect(screen.getByRole("link", { name: "All grammar topics" })).toHaveClass("k-rowlink");
  });

  it("on a phone the end has its two buttons only, and Enter does nothing", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: media === PHONE,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    await topicDone();
    expect(screen.queryByRole("link", { name: "All grammar topics" })).toBeNull();
    expect(screen.getByRole("link", { name: /^Back to/ })).not.toHaveTextContent("Enter");
    await new Promise((r) => setTimeout(r, RESULT_RESTS + 20));
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("heading", { level: 1, name: "Practice done" })).toBeVisible();
    vi.unstubAllGlobals();
  });

  it("a topic session left early goes back to its topic, without a summary", async () => {
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [topicGender("schuur"), topicGender("boek")],
    }));
    await screen.findByText("schuur");
    // Right, so no second go is added.
    await userEvent.keyboard("d");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await screen.findByText("boek");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Exercise" })).toBeNull());
    expect(
      await screen.findByRole("heading", { level: 1, name: grammarTopic("de-het")!.title }),
    ).toBeVisible();
    expect(screen.queryByText(/You stopped with|Practice done/)).toBeNull();
  });

  it("ends a topic session without the word-practice lines and the lesson count", async () => {
    setup("/grammar/de-het/practice", (s) => ({
      ...s,
      startTopicPractice: async () => [topicGender("schuur"), topicGender("boek")],
    }));
    await screen.findByText("schuur");
    await userEvent.keyboard("h");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await screen.findByText("boek");
    await userEvent.keyboard("d");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    await secondGo("schuur", "d");
    await secondGo("boek", "h");
    await screen.findByRole("link", { name: /Back to/ });
    expect(screen.queryByText(/to practice again/)).toBeNull();
    expect(screen.queryByText(/lessons? today/)).toBeNull();
    // Two numbers and no word lists, as in the mock.
    expect(screen.queryByRole("button", { name: "schuur" })).toBeNull();
  });

  const NEEDS = "This topic needs more sentences before you can practice it.";
  const noAI = (s: AppServices): AppServices => ({
    ...s,
    aiStatus: async () => ({ ...(await s.aiStatus()), configured: false }),
  });
  /** The lede of an empty topic session. */
  const emptyLede = async () => {
    await screen.findByRole("link", { name: /^Back to / });
    return document.querySelector(".k-pagehead-line") as HTMLElement;
  };

  it("explains when there is nothing to practise", async () => {
    setup("/grammar/imperative/practice");
    expect(await emptyLede()).toHaveTextContent(NEEDS);
    expect(screen.getByRole("link", { name: "Back to The imperative" })).toBeInTheDocument();
  });

  it("an empty session sends to Settings → AI settings only where AI sentences could fill it", async () => {
    setup("/grammar/inversion/practice", (s) => ({
      ...noAI(s),
      startTopicPractice: async () => [],
      topicPracticeReady: async () => "needs-ai" as const,
    }));
    const lede = await emptyLede();
    expect(lede).toHaveTextContent(
      `${NEEDS} Read a text that uses it, or choose an AI provider in Settings → AI settings.`,
    );
    expect(
      within(lede).getByRole("link", { name: "choose an AI provider in Settings → AI settings" }),
    ).toHaveAttribute("href", "/settings?section=ai");
    cleanup();
    // The check says an AI provider would not fill it.
    setup("/grammar/numbers/practice", (s) => ({
      ...noAI(s),
      startTopicPractice: async () => [],
      topicPracticeReady: async () => false,
    }));
    expect(await emptyLede()).toHaveTextContent(
      `${NEEDS} Read a text that uses it, then come back here.`,
    );
    cleanup();
    // With a provider.
    setup("/grammar/inversion/practice", (s) => ({ ...s, startTopicPractice: async () => [] }));
    expect(await emptyLede()).toHaveTextContent(
      `${NEEDS} Read a text that uses it, then come back here.`,
    );
  });

  it("an empty session says when the server was not reached", async () => {
    setup("/grammar/inversion/practice", (s) => ({
      ...s,
      startTopicPractice: async () => {
        throw new ServerUnreachableError();
      },
    }));
    expect(await emptyLede()).toHaveTextContent(
      "Practice needs the server that prepares texts, and Vuurtoren can't reach it right now. Try again later.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an empty session says when the AI provider could not write sentences", async () => {
    const AI_FAILED = `${NEEDS} Your AI provider could not write them. Read a text that uses this topic, or try again later.`;
    for (const report of [
      { requested: 0, accepted: 0, rejected: 0, reused: 0, error: "HTTP 500" },
      { requested: 5, accepted: 0, rejected: 5, reused: 0 },
    ]) {
      setup("/grammar/inversion/practice", (s) => ({
        ...s,
        startTopicPractice: async (opts) => {
          opts.onAISentences?.(report);
          return [];
        },
      }));
      expect(await emptyLede()).toHaveTextContent(AI_FAILED);
      cleanup();
    }
  });
});

describe("Practice shows only with 5 items", () => {
  beforeEach(() => layout("phone"));
  afterEach(() => void vi.unstubAllGlobals());

  const practisable = () => curriculum().filter((t) => practiceOffer(t, false) === "practise");
  /** The topic page's Practice button (the side bar has a Practice link too). */
  const practiceLink = (id: string) =>
    screen
      .queryAllByRole("link", { name: "Practice" })
      .find((a) => a.getAttribute("href") === `/grammar/${id}/practice`) ?? null;
  const nextTitle = () =>
    [...document.querySelectorAll(".k-rowlink")]
      .find((r) => within(r as HTMLElement).queryByText(/^Next for you/))
      ?.querySelector(".grammar-row-title")?.textContent;

  it("no Practice button below 5 items", async () => {
    const ready = vi.fn(async () => false);
    setup("/grammar/inversion", (s) => ({ ...s, topicPracticeReady: ready }));
    await screen.findByRole("heading", { level: 1, name: "Inversion" });
    await waitFor(() => expect(ready).toHaveBeenCalled());
    await act(async () => {
      await ready.mock.results[0]!.value;
    });
    expect(practiceLink("inversion")).toBeNull();
    expect(ready).toHaveBeenCalledWith({
      detects: ["inversion"],
      kinds: ["scramble"],
      topicId: "inversion",
    });
  });

  it("Practice button with 5 items", async () => {
    setup("/grammar/inversion", allReady);
    await waitFor(() => expect(practiceLink("inversion")).not.toBeNull());
  });

  it("the button row keeps its height while checking", async () => {
    setup("/grammar/inversion", (s) => ({
      ...s,
      topicPracticeReady: () => new Promise<boolean>(() => undefined),
    }));
    await screen.findByRole("heading", { level: 1, name: "Inversion" });
    const wait = document.querySelector(".grammar-practice-wait") as HTMLElement;
    expect(wait).not.toBeNull();
    // Same size as the button: the same button classes, hidden from sight and screen readers.
    expect(wait).toHaveClass("k-btn", "k-btn--primary");
    expect(wait).toHaveAttribute("aria-hidden", "true");
    expect(wait.style.visibility).toBe("hidden");
    expect(practiceLink("inversion")).toBeNull();
  });

  const NEEDS = "This topic needs more sentences before you can practice it.";
  const note = () => document.querySelector(".topic-practice-note");
  /** The topic page after its check said no (or failed with `fail`). */
  const aiSet =
    (configured: boolean) =>
    (s: AppServices): AppServices => ({
      ...s,
      aiStatus: async () => ({ ...(await s.aiStatus()), configured }),
    });
  const withAI = aiSet(true);
  async function notReady(
    wrap: (s: AppServices) => AppServices = aiSet(false),
    fail?: Error,
    answer: false | "needs-ai" = "needs-ai",
  ) {
    const ready = vi.fn(async () => {
      if (fail) throw fail;
      return answer;
    });
    const out = setup("/grammar/inversion", (s) => ({ ...wrap(s), topicPracticeReady: ready }));
    await screen.findByRole("heading", { level: 1, name: "Inversion" });
    await waitFor(() => expect(note()).not.toBeNull());
    return out;
  }

  it("the button row says why there is no Practice: no AI provider", async () => {
    await notReady();
    expect(note()).toHaveTextContent(
      `${NEEDS} Read a text that uses it, or choose an AI provider in Settings → AI settings.`,
    );
    expect(practiceLink("inversion")).toBeNull();
    expect(document.querySelector(".grammar-practice-wait")).toBeNull();
  });

  it("a topic an AI provider would not fill sends no one to the AI settings", async () => {
    // The check says so (false, not "needs-ai"): a topic-cloze or word-kind topic, or one that
    // already holds AI sentences.
    for (const id of ["numbers", "de-het", "inversion"]) {
      const ready = vi.fn(async () => false as const);
      setup(`/grammar/${id}`, (s) => ({ ...aiSet(false)(s), topicPracticeReady: ready }));
      await screen.findByRole("heading", { level: 1, name: grammarTopic(id)!.title });
      await waitFor(() =>
        expect(note()).toHaveTextContent(`${NEEDS} Read a text that uses it, then come back here.`),
      );
      expect(within(note() as HTMLElement).queryByRole("link")).toBeNull();
      cleanup();
    }
  });

  it("the no-provider line's link opens Settings at AI", async () => {
    const { history } = await notReady();
    const link = within(note() as HTMLElement).getByRole("link", {
      name: "choose an AI provider in Settings → AI settings",
    });
    expect(link).toHaveAttribute("href", "/settings?section=ai");
    await userEvent.click(link);
    expect(await screen.findByLabelText("API key")).toBeInTheDocument();
    expect(history.location.search).toContain("section=ai");
  });

  it("the button row says why there is no Practice: an AI provider is set up", async () => {
    await notReady(withAI, undefined, false);
    await waitFor(() =>
      expect(note()).toHaveTextContent(`${NEEDS} Read a text that uses it, then come back here.`),
    );
    expect(within(note() as HTMLElement).queryByRole("link")).toBeNull();
  });

  it("the button row says why there is no Practice: the server can't be reached", async () => {
    await notReady(withAI, new ServerUnreachableError());
    expect(note()).toHaveTextContent(
      "Practice needs the server that prepares texts, and Vuurtoren can't reach it right now. Try again later.",
    );
    expect(within(note() as HTMLElement).queryByRole("link")).toBeNull();
  });

  it("checking shows no line", async () => {
    setup("/grammar/inversion", (s) => ({
      ...s,
      topicPracticeReady: () => new Promise<boolean>(() => undefined),
    }));
    await screen.findByRole("heading", { level: 1, name: "Inversion" });
    await act(async () => undefined);
    expect(note()).toBeNull();
    expect(document.querySelector(".grammar-practice-wait")).not.toBeNull();
  });

  it("modal particles offers no Practice for a learner without texts", async () => {
    let answer: Promise<boolean | "needs-ai"> | undefined;
    setup("/grammar/modal-particles", (s) => ({
      ...s,
      ...emptyLibrary(s),
      topicPracticeReady: (o) => (answer = s.topicPracticeReady(o)),
    }));
    await screen.findByRole("heading", { level: 1, name: grammarTopic("modal-particles")!.title });
    await waitFor(() => expect(answer).toBeDefined());
    await act(async () => {
      expect(await answer).toBe(false);
    });
    expect(practiceLink("modal-particles")).toBeNull();
  });

  it("an empty topic session does not offer Practice again", async () => {
    setup("/grammar/imperative/practice");
    expect(
      await screen.findByText(/This topic needs more sentences before you can practice it/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to The imperative" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Practice again" })).toBeNull();
  });

  it("a topic is checked again after a text's grammar is stored", async () => {
    const ready = vi.fn(async () => false);
    let stored = false;
    const { history } = setup("/grammar/inversion", (s) => ({
      ...s,
      topicPracticeReady: ready,
      textGrammar: async (id) => {
        const hits = await s.textGrammar(id);
        stored = true;
        return hits;
      },
    }));
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(1));
    history.push("/read/t-utrecht");
    await waitFor(() => expect(stored).toBe(true));
    await act(async () => undefined);
    history.push("/grammar/inversion");
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(2));
  });

  it("a topic is checked again after its session asked the AI for sentences", async () => {
    const ready = vi.fn(async () => true);
    const gender = MOCK_EXERCISES.find((e) => e.kind === "gender")!;
    const { history } = setup("/grammar/inversion", (s) => ({
      ...s,
      topicPracticeReady: ready,
      startTopicPractice: async (opts) => {
        opts.onAISentences?.({ requested: 5, accepted: 2, rejected: 3, reused: 0 });
        return [gender];
      },
    }));
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(1));
    history.push("/grammar/inversion/practice");
    await screen.findByText("schuur");
    history.push("/grammar/inversion");
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(2));
  });

  it("a topic is checked again after the AI settings are saved", async () => {
    const ready = vi.fn(async () => false);
    const { history } = setup("/grammar/inversion", (s) => ({ ...s, topicPracticeReady: ready }));
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(1));
    history.push("/settings?section=ai");
    await userEvent.type(await screen.findByLabelText("API key"), "sk-test");
    await userEvent.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save key" })).toBeNull());
    history.push("/grammar/inversion");
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(2));
  });

  it("Practise grammar skips a topic that is not ready", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const overview = await base.grammarOverview();
    const [usual, then] = topicsToPractise(curriculum(), overview);
    const history = createMemoryHistory({ initialEntries: ["/grammar"] });
    const services: AppServices = {
      ...base,
      topicPracticeReady: async (o) => o.topicId !== usual!.id,
    };
    render(<App services={services} history={history} />);
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Practice grammar" })).toHaveAttribute(
        "href",
        `/grammar/${then!.id}/practice`,
      ),
    );
  });

  it("Practise grammar is not shown when no topic is ready", async () => {
    setup("/grammar", (s) => ({ ...s, topicPracticeReady: async () => false }));
    await shelf(/^A1$/);
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Practice grammar" })).toBeNull(),
    );
    expect(screen.queryByText(/^Next for you/)).toBeNull();
  });

  it("Practise grammar keeps its place when no topic is ready", async () => {
    let answers = 0;
    setup("/grammar", (s) => ({
      ...s,
      topicPracticeReady: async () => {
        answers++;
        return false;
      },
    }));
    await shelf(/^A1$/);
    // Every topic answered no (each answer is shared by the two scans).
    await waitFor(() => expect(answers).toBe(practisable().length));
    await act(async () => undefined);
    const header = document.querySelector(".grammar-practise") as HTMLElement;
    expect(header.querySelector(".grammar-practice-wait")).not.toBeNull();
    expect(within(header).queryByRole("link", { name: "Practice grammar" })).toBeNull();
  });

  it("the index checks up to 4 topics at a time and still picks by position", async () => {
    let open = 0;
    let most = 0;
    const [, , , , fifth] = inOrder();
    setup("/grammar", (s) => ({
      ...unpractised(s),
      topicPracticeReady: async (o) => {
        open++;
        most = Math.max(most, open);
        await new Promise((r) => setTimeout(r, 5));
        open--;
        return o.topicId === fifth!.id;
      },
    }));
    await waitFor(() => expect(nextTitle()).toBe(fifth!.title));
    // Two scans run (Next and Practise grammar), each with at most 4 checks open.
    expect(most).toBeGreaterThan(2);
    expect(most).toBeLessThanOrEqual(8);
  });

  it("the path's Next skips a topic that is not ready", async () => {
    const [first, second] = inOrder();
    setup("/grammar", (s) => ({
      ...unpractised(s),
      topicPracticeReady: async (o) => o.topicId !== first!.id,
    }));
    await waitFor(() => expect(nextTitle()).toBe(second!.title));
  });

  it("the weak-topic card skips a topic that is not ready", async () => {
    const weak =
      (ready: boolean) =>
      (s: AppServices): AppServices => ({
        ...s,
        lessonSources: async () => ({
          weak: { topic: "de-het", misses: 3 },
          tomorrow: [],
        }),
        topicPracticeReady: async () => ready,
      });
    setup("/practice", weak(true));
    // The card itself, not the invisible copy that holds its place while the check runs.
    const card = { name: /3 misses this week/ };
    expect(await screen.findByRole("link", card, { timeout: 5000 })).toBeVisible();
    cleanup();
    const ready = vi.fn(async () => false);
    setup("/practice", (s) => ({ ...weak(false)(s), topicPracticeReady: ready }));
    // The row in the page: the tab bar has a link Progress too.
    await waitFor(() =>
      expect(
        within(document.querySelector("#content") as HTMLElement).getByRole("link", {
          name: /Progress/,
        }),
      ).toBeInTheDocument(),
    );
    await waitFor(() => expect(ready).toHaveBeenCalled());
    // The check has answered and the page has rendered that answer.
    await act(async () => {
      await ready.mock.results[0]!.value;
    });
    expect(screen.queryByRole("link", card)).toBeNull();
  });
});

describe("Practice: the weak-topic card", () => {
  it("keeps the card's place while its check runs", async () => {
    setup("/practice", (s) => ({
      ...s,
      lessonSources: async () => ({
        weak: { topic: "de-het", misses: 3 },
        tomorrow: [],
      }),
      topicPracticeReady: () => new Promise<boolean>(() => undefined),
    }));
    const group = await screen.findByRole("region", { name: "Grammar" });
    const wait = await waitFor(
      () => {
        const w = group.querySelector<HTMLElement>(".pg-wait");
        expect(w).not.toBeNull();
        return w!;
      },
      { timeout: 5000 },
    );
    // An invisible copy of the slip, out of reach for keyboard and screen reader.
    expect(wait).toHaveAttribute("aria-hidden", "true");
    expect(wait.style.visibility).toBe("hidden");
    expect(wait.querySelector(".k-slip")).not.toBeNull();
    expect(screen.queryByRole("link", { name: /3 misses this week/ })).toBeNull();
  });
});

/** A learner without texts: no library sentences, no hits. */
function emptyLibrary(s: AppServices): Partial<AppServices> {
  return {
    listTexts: async () => [],
    grammarOverview: async () => ({ counts: {}, textCounts: {}, texts: 0, missing: 0 }),
    grammarExamples: async (detects, opts) => ({
      ...(await s.grammarExamples(detects, opts)),
      library: [],
    }),
  };
}

/** The reader's token for a surface (the inspector may show the same text). */
const tok = (text: string) =>
  screen.getAllByText(text).find((el) => el.hasAttribute("data-tok")) as HTMLElement;

describe("Reader grammar", () => {
  it("explains a clicked word's grammar in the inspector", async () => {
    setup("/read/t-utrecht");
    await screen.findAllByText("bel");
    await userEvent.click(tok("bel"));
    const notes = await screen.findByRole("region", { name: "Grammar of this word" });
    expect(within(notes).getByText(/^bel → bellen: present with ik/)).toBeInTheDocument();
    expect(within(notes).getByText(/^bel … op = opbellen: separable verb/)).toBeInTheDocument();
    expect(within(notes).getByText(/^Main clause: subject \(Ik\) first/)).toBeInTheDocument();
    expect(
      within(notes).getByRole("link", { name: "Open the topic: Separable verbs" }),
    ).toHaveAttribute("href", "/grammar/separable-verbs");
    // Topics without a detector hit in the text offer no focus.
    expect(
      within(notes).queryByRole("button", { name: "Show in the text: The present tense" }),
    ).toBeNull();
    // Show in the text: the reader marks that topic all through the page.
    await userEvent.click(
      within(notes).getByRole("button", { name: "Show in the text: Separable verbs" }),
    );
    const focus = await screen.findByRole("group", { name: "Show grammar" });
    expect(within(focus).getByRole("status")).toHaveTextContent("on screen");
  });

  it("explains words without a margin mark or detector hit", async () => {
    setup("/read/t-utrecht");
    await screen.findAllByText("zus");
    await userEvent.click(tok("zus"));
    const notes = await screen.findByRole("region", { name: "Grammar of this word" });
    expect(within(notes).getByText(/^zus: a de-word \(de zus\)/)).toBeInTheDocument();
    expect(
      within(notes).getByRole("link", { name: "Open the topic: de, het and een" }),
    ).toHaveAttribute("href", "/grammar/de-het");
    expect(within(notes).getByText("More about this word")).toBeInTheDocument();
  });

  it("passes the sentence's grammar to Explain this sentence", async () => {
    // The scroll reader: the second page's sentence is in the flow from the start.
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    setup("/read/t-utrecht", (s) => ({ ...s, ...createMockAI(() => Promise.resolve()) }));
    await screen.findAllByText("staat");
    await userEvent.click(tok("staat"));
    // Explain sits in the word sheet's Sentence tab, which lists the grammar found as well.
    await userEvent.click(await screen.findByRole("tab", { name: "Sentence" }));
    const grammar = (await screen.findByRole("heading", { name: "Grammar in this sentence" }))
      .parentElement!;
    // The note's Dutch stands in italics, so the sentence is in pieces.
    await waitFor(() => expect(grammar).toHaveTextContent(/Vandaag comes first/));
    await userEvent.click(await screen.findByRole("button", { name: "Explain this sentence" }));
    expect(await screen.findByText(/a mock explanation/)).toBeInTheDocument();
    // The answer's grammar list arrives formatted: an item, not a "- " line.
    await waitFor(() =>
      expect(
        [...document.querySelectorAll(".sentence-answer li")].some((li) =>
          /Inversion: «Vandaag» comes first/.test(li.textContent ?? ""),
        ),
      ).toBe(true),
    );
  });
});

describe("Grammar in the new look", () => {
  // The page as a phone has it. TopicSheet.test.tsx has a computer's.
  beforeEach(() => layout("phone"));
  afterEach(() => void vi.unstubAllGlobals());

  const everyHit = (s: AppServices): AppServices => {
    const counts = Object.fromEntries(grammarTopics().flatMap((t) => t.detects.map((d) => [d, 3])));
    return {
      ...s,
      grammarOverview: async () => ({ counts, textCounts: counts, texts: 1, missing: 0 }),
    };
  };
  const rowOf = (id: string) =>
    document.querySelector<HTMLElement>(`#content a[href="/grammar/${id}"]`)!;

  it("the four frequent topics have no count, and a fifth has one", async () => {
    setup("/grammar", everyHit);
    await waitFor(() => expect(rowOf("de-het")).toHaveTextContent(/Seen \d+ times/));
    for (const id of ["personal-pronouns", "present-tense", "prepositions", "adverbs"])
      expect(rowOf(id), id).not.toHaveTextContent("Seen");
  });

  it("one Practice button with AI and without", async () => {
    for (const configured of [false, true]) {
      setup("/grammar/inversion", (s) => ({
        ...allReady(s),
        aiStatus: async () => ({ ...(await s.aiStatus()), configured }),
      }));
      await screen.findByRole("heading", { level: 1, name: "Inversion" });
      const page = within(document.querySelector("#content") as HTMLElement);
      await waitFor(() => expect(page.getAllByRole("link", { name: /^Practice/ })).toHaveLength(1));
      expect(page.getByRole("link", { name: /^Practice/ })).toHaveAccessibleName("Practice");
      cleanup();
    }
  });

  it("the level stands first and no dot stands between facts", async () => {
    setup("/grammar/separable-verbs");
    await screen.findByRole("heading", { level: 1, name: "Separable verbs" });
    await waitFor(() =>
      expect(document.querySelector(".k-pagehead-line")).toHaveTextContent(/^A2, Verbs, mastered$/),
    );
    expect(document.querySelector(".k-pagehead-line b")).toHaveTextContent("A2");
    await screen.findByRole("heading", { name: "Examples from your reading" });
    expect(document.querySelector("#content")!.textContent).not.toContain("·");
  });

  it("the button's place keeps its height from checking to not ready", async () => {
    let answer: (ready: false) => void = () => {};
    setup("/grammar/inversion", (s) => ({
      ...s,
      topicPracticeReady: () => new Promise<false>((done) => (answer = done)),
    }));
    await screen.findByRole("heading", { level: 1, name: "Inversion" });
    const slot = document.querySelector(".grammar-practice-slot")!;
    expect(slot.querySelector(".grammar-practice-wait")).not.toBeNull();
    await act(async () => answer(false));
    await waitFor(() => expect(slot.querySelector(".topic-practice-note")).not.toBeNull());
    expect(document.querySelector(".grammar-practice-slot")).toBe(slot);
  });

  it("Back from a topic stands at the same place in the list, with its search", async () => {
    const { history } = setup("/grammar");
    await shelf(/^A1$/);
    const main = document.querySelector("main")!;
    let top = 0;
    Object.defineProperty(main, "scrollTop", { get: () => top, set: (v: number) => (top = v) });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search topics" }), "pro");
    top = 640;
    await userEvent.click(document.querySelector<HTMLElement>(".k-rowlink")!);
    await screen.findByRole("navigation", { name: "Learning path" });
    top = 0;
    act(() => history.back());
    await waitFor(() => expect(top).toBe(640));
    expect(screen.getByRole("searchbox", { name: "Search topics" })).toHaveValue("pro");
  });
});
