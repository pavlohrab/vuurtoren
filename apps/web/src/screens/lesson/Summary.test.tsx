/** The end of a lesson that was chosen: its ring, its lists and its ways on. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { RESULT_RESTS } from "@app/ui";
import { App } from "../../App.js";
import { DEFAULT_FEEL, play, writeFeel } from "../../practice/feel.js";
import { AICheckError } from "../../services/errors.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { PHONE } from "../../shell/isComputer.js";
import { clearLesson } from "../practiceReturn.js";
import { resultRested } from "./testResult.js";

vi.mock("../../practice/feel.js", async (load) => ({
  ...(await load<typeof import("../../practice/feel.js")>()),
  play: vi.fn(),
}));

beforeEach(() => {
  clearLesson();
  writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
});
afterEach(() => {
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const question = (i: number): Exercise =>
  ({
    id: `q-${i}`,
    kind: "meaning-choice",
    skill: "recognition",
    key: `woord${i}`,
    instruction: "Choose the meaning",
    prompt: { text: `woord${i}` },
    choices: [`goed${i}`, "fout"],
    answer: `goed${i}`,
  }) as Exercise;

/** An end takes no Enter in its first moment. */
const endRested = () => new Promise((r) => setTimeout(r, RESULT_RESTS + 20));

/** A lesson of named words, two of them, all answered right. */
async function finishChoice({
  from,
  native = true,
  more = {},
}: { from?: string; native?: boolean; more?: Partial<AppServices> } = {}) {
  const mock = createMockServices({ latencyMs: 0, native });
  delete mock.comeBack;
  const services: AppServices = {
    ...mock,
    startPractice: async () => [question(0), question(1)],
    answerExercise: async () => ({ grade: "good", correct: true }),
    ...more,
  };
  const path = `/practice?words=woord0,woord1&start=1${from ? `&from=${from}` : ""}`;
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
  const user = userEvent.setup();
  for (let i = 0; i < 8 && !screen.queryByRole("heading", { name: "Lesson done" }); i++) {
    if (screen.queryByTestId("not-checked")) {
      // Enter would check again: the way on is its button, once the panel has arrived.
      await new Promise((r) => setTimeout(r, 450));
      await user.click(screen.getByRole("button", { name: /^(Continue|Finish)/ }));
    } else {
      await user.keyboard("1");
      const panel = await screen.findByTestId(/^(result|not-checked)$/);
      if (panel.dataset["testid"] === "not-checked") continue;
      // A result takes no Enter in its first moment.
      await resultRested();
      await user.keyboard("{Enter}");
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  await screen.findByRole("heading", { level: 1, name: "Lesson done" });
  return history;
}

describe("the end of a lesson by choice", () => {
  it.each([
    ["today", "Back to Today"],
    ["words", "Back to Words"],
    [undefined, "Back to Practice"],
  ])("from %s", async (from, name) => {
    await finishChoice(from ? { from } : {});
    expect(screen.getByRole(from ? "link" : "button", { name })).toBeVisible();
    expect(screen.getByText("2 of 2 correct.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Continue/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open Today" }) === null).toBe(from === "today");
    expect(screen.getByRole("link", { name: "See these words in Words" })).toBeVisible();
  });

  /** The phone's frame, for the rest of the test. */
  const onPhone = () =>
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: media === PHONE,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it("on a computer Enter presses the filled button, after the rest", async () => {
    writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, keysForAnswers: true });
    const history = await finishChoice({ from: "today" });
    const back = screen.getByRole("link", { name: "Back to Today" });
    expect(back).toHaveTextContent("Enter");
    await userEvent.keyboard("{Enter}");
    expect(history.location.pathname).toBe("/practice");
    await endRested();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("on a computer Enter on another way belongs to that way", async () => {
    const history = await finishChoice({ from: "today" });
    screen.getByRole("link", { name: "See these words in Words" }).focus();
    await endRested();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });

  it("Esc goes back", async () => {
    const history = await finishChoice({ from: "today" });
    await endRested();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("on a phone Enter does not go back, and the button names no Enter", async () => {
    onPhone();
    writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, keysForAnswers: true });
    const history = await finishChoice({ from: "words", more: { listTexts: async () => [] } });
    expect(screen.getByRole("link", { name: "Back to Words" })).not.toHaveTextContent("Enter");
    await endRested();
    await userEvent.keyboard("{Enter}");
    expect(history.location.pathname).toBe("/practice");
  });

  it("with only unchecked sentences it does not say that nothing was answered", async () => {
    await finishChoice({
      more: {
        answerExercise: async () => {
          throw new AICheckError("no");
        },
      },
    });
    expect(
      screen.getByText("You made no mistakes, but the AI could not check 2 sentences."),
    ).toBeVisible();
    expect(screen.queryByText("No exercises were answered.")).toBeNull();
  });

  it("with only new words it says nothing about answers", async () => {
    const meet = {
      id: "meet-gracht",
      kind: "meet",
      skill: "recognition",
      key: "gracht",
      instruction: "A new word",
      prompt: { text: "de gracht", hint: "canal" },
      answer: "de gracht",
    } as Exercise;
    const services: AppServices = {
      ...createMockServices({ latencyMs: 0, native: true }),
      startPractice: async () => [meet],
    };
    const history = createMemoryHistory({ initialEntries: ["/practice?words=gracht&start=1"] });
    render(<App services={services} history={history} />);
    await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 450));
    await userEvent.click(screen.getByRole("button", { name: /^(Continue|Finish)/ }));
    expect(await screen.findByRole("heading", { name: "Lesson done" })).toBeVisible();
    expect(screen.queryByText("No exercises were answered.")).toBeNull();
    expect(document.querySelector(".done-sub")).toBeNull();
  });

  it("no words to see in Words when no exercise had a word of its own", async () => {
    await finishChoice({
      more: { startPractice: async () => [0, 1].map((i) => ({ ...question(i), fromTopic: true })) },
    });
    expect(screen.queryByRole("link", { name: "See these words in Words" })).toBeNull();
  });

  it("Talk about these words only where Talk can work", async () => {
    await finishChoice();
    expect(await screen.findByRole("link", { name: "Talk about these words" })).toBeVisible();
    cleanup();
    clearLesson();
    await finishChoice({
      more: { aiStatus: async () => ({ configured: false }) as never },
    });
    expect(screen.queryByRole("link", { name: "Talk about these words" })).toBeNull();
  });

  it.each([
    ["text:story:nl:de-kat", "Back to the text", "/read/story:nl:de-kat"],
    ["words:story:nl:de-kat", "Back to the words", "/read/story:nl:de-kat/words"],
  ])("from %s, with the whole id of the text", async (from, name, path) => {
    await finishChoice({ from });
    const href = screen.getByRole("link", { name }).getAttribute("href")!;
    expect(decodeURIComponent(href)).toBe(path);
  });

  it("shows words, never the inner name of a meaning", async () => {
    const inspectWord = createMockServices({ latencyMs: 0, native: true }).inspectWord;
    const asked = [
      { ...question(0), key: "best~best-superlative-of-goed" },
      { ...question(1), key: "redden~manage" },
      { ...question(2), key: "redden~save" },
    ];
    await finishChoice({
      more: {
        startPractice: async () => asked,
        inspectWord: async (key) => {
          const [word, sense] = key.split("~");
          return {
            ...(await inspectWord("huis")),
            key,
            lemma: word!,
            ...(sense ? { meaning: { gloss: `to ${sense}`, wordKey: word! } } : {}),
          };
        },
      },
    });
    const list = screen.getByRole("region", { name: "Words you got right" });
    const rows = () =>
      within(list)
        .getAllByRole("button")
        .map((b) => b.textContent);
    // The English stands only beside the word that is there twice.
    await waitFor(() => expect(rows()).toEqual(["best", "redden to manage", "redden to save"]));
    expect(document.body.textContent).not.toContain("~");
    // The press opens the meaning, not the word: only its own row is marked.
    const row = (name: string) => within(list).getByRole("button", { name });
    // The page takes a press once it has arrived.
    await new Promise((r) => setTimeout(r, 450));
    await userEvent.click(row("redden to save"));
    await waitFor(() => expect(row("redden to save")).toHaveAttribute("aria-pressed", "true"));
    expect(row("redden to manage")).toHaveAttribute("aria-pressed", "false");
  });

  it("with words in Anki there is no way to the day", async () => {
    await finishChoice({ native: false });
    expect(screen.queryByRole("link", { name: "Open Today" })).toBeNull();
  });

  it("says that the AI could not check a sentence", async () => {
    await finishChoice({
      more: {
        answerExercise: async (x) => {
          if (x.id === "q-1") throw new AICheckError("no");
          return { grade: "good", correct: true };
        },
      },
    });
    expect(
      screen.getByText("You made no mistakes, but the AI could not check 1 sentence."),
    ).toBeVisible();
  });

  const pairs = {
    id: "pairs-1",
    kind: "pairs",
    skill: "recognition",
    key: "brug",
    instruction: "Match the pairs",
    prompt: { text: "" },
    pairs: [
      { nl: "de brug", en: "bridge" },
      { nl: "de sleutel", en: "key" },
    ],
    answer: "",
  } as Exercise;

  it("after a game of pairs it says that they were matched, with the closing sound once", async () => {
    vi.mocked(play).mockClear();
    const services: AppServices = {
      ...createMockServices({ latencyMs: 0, native: true }),
      startPractice: async () => [pairs],
    };
    const history = createMemoryHistory({ initialEntries: ["/practice?words=brug&start=1"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    const dutch = await screen.findByRole("group", { name: "Dutch" }, { timeout: 5000 });
    const meanings = screen.getByRole("group", { name: "Meanings" });
    await new Promise((r) => setTimeout(r, 450));
    for (const { nl, en } of pairs.pairs!) {
      await user.click(within(dutch).getByRole("button", { name: nl }));
      await user.click(within(meanings).getByRole("button", { name: en }));
    }
    await user.click(await screen.findByRole("button", { name: /^(Continue|Finish)/ }));
    expect(await screen.findByRole("heading", { name: "Lesson done" })).toBeVisible();
    expect(screen.getByText("You matched all the pairs.")).toBeVisible();
    expect(screen.queryByText("No exercises were answered.")).toBeNull();
    expect(vi.mocked(play).mock.calls.filter(([sound]) => sound === "done")).toHaveLength(1);
  });

  /** A lesson of more due words, up to its end. */
  async function finishDue() {
    const mock = createMockServices({ latencyMs: 0, native: true });
    delete mock.comeBack;
    const services: AppServices = {
      ...mock,
      startMoreDue: async () => [question(0)],
      moreDue: async () => ({ refs: ["a", "b"] }) as never,
      answerExercise: async () => ({ grade: "good", correct: true }),
    };
    const history = createMemoryHistory({ initialEntries: ["/lesson?due=1"] });
    render(<App services={services} history={history} />);
    await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
    await userEvent.keyboard("1");
    await resultRested();
    await userEvent.keyboard("{Enter}");
    return screen.findByRole("button", { name: "Practice 2 more words that are due" });
  }

  it("on a computer more due words come first among the ways on", async () => {
    const more = await finishDue();
    const ways = screen.getByRole("navigation", { name: "Next steps" });
    expect(more.compareDocumentPosition(ways)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getAllByRole("button", { name: /more words that are due/ })).toHaveLength(1);
  });

  it("on a phone they come after them", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: media === PHONE,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const more = await finishDue();
    const ways = screen.getByRole("navigation", { name: "Next steps" });
    expect(more.compareDocumentPosition(ways)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });
});
