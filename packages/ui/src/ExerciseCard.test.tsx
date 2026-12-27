import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, ExerciseKind } from "@app/core";
import { ExerciseCard } from "./ExerciseCard.js";

const cloze: Exercise = {
  id: "e1",
  kind: "cloze-typed",
  skill: "recall",
  key: "brug",
  instruction: "Type the missing word",
  prompt: {
    text: "Wij lopen over de ____ naar het station.",
    sentence: "Wij lopen over de brug naar het station.",
  },
  answer: "brug",
} as Exercise;

/** The panel after an answer has come up, so it takes a press. */
const arrived = () => {
  const now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now + 401);
};
afterEach(() => void vi.restoreAllMocks());

describe("ExerciseCard feedback", () => {
  it("keeps the writing answer visible during a check and blocks duplicate submissions", () => {
    const exercise: Exercise = { ...cloze, kind: "use", prompt: { text: "brug" } };
    const onSubmit = vi.fn();
    const props = { exercise, onSubmit, onContinue: vi.fn(), feedback: null };
    const { rerender } = render(<ExerciseCard {...props} />);
    const answer = screen.getByRole("textbox", { name: "Your answer" });
    fireEvent.change(answer, { target: { value: "Ik loop over de brug." } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    rerender(<ExerciseCard {...props} checking />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your sentence");
    expect(answer).toHaveValue("Ik loop over de brug.");
    expect(screen.getByRole("button", { name: /Checking your sentence/ })).toBeDisabled();
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("after a check that gave nothing back, the field has its words and the focus again", () => {
    const exercise: Exercise = { ...cloze, kind: "use", prompt: { text: "brug" } };
    const props = { exercise, onSubmit: vi.fn(), onContinue: vi.fn(), feedback: null };
    const { rerender } = render(<ExerciseCard {...props} />);
    const answer = screen.getByRole("textbox", { name: "Your answer" });
    fireEvent.change(answer, { target: { value: "Ik loop over de brug." } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    rerender(<ExerciseCard {...props} checking />);
    expect(answer).not.toHaveFocus();
    rerender(<ExerciseCard {...props} />);
    expect(answer).toHaveFocus();
    expect(answer).toHaveValue("Ik loop over de brug.");
  });

  it("Give me some words shows words to build with first, then Help me start", () => {
    const exercise: Exercise = {
      ...cloze,
      kind: "use",
      prompt: { text: "de brug", starter: "Wij lopen over de brug", blocks: ["lopen", "huis"] },
    };
    const onSubmit = vi.fn();
    render(
      <ExerciseCard exercise={exercise} onSubmit={onSubmit} onContinue={vi.fn()} feedback={null} />,
    );
    expect(screen.queryByRole("button", { name: "Help me start" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Give me some words" }));
    expect(screen.getByText("Words you could use:")).toBeInTheDocument();
    expect(screen.getByText("lopen")).toBeInTheDocument();
    // Only words were given, and no letters of the asked word.
    expect(document.querySelector(".ex-letters")).toBeNull();
    // The stronger help is still there after the words.
    fireEvent.click(screen.getByRole("button", { name: "Help me start" }));
    const answer = screen.getByRole("textbox", { name: "Your answer" });
    fireEvent.change(answer, { target: { value: "Wij lopen over de brug naar huis." } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ hintsUsed: 2 }));
  });

  it("Help me start puts the start of a sentence in the field, and counts as help", () => {
    const exercise: Exercise = {
      ...cloze,
      kind: "use",
      prompt: { text: "de brug", starter: "Wij lopen over de brug" },
    };
    const onSubmit = vi.fn();
    render(
      <ExerciseCard exercise={exercise} onSubmit={onSubmit} onContinue={vi.fn()} feedback={null} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Help me start" }));
    const answer = screen.getByRole("textbox", { name: "Your answer" });
    expect(answer).toHaveValue("Wij lopen over de brug ");
    expect(document.querySelector(".ex-letters")).toBeNull();
    expect(screen.queryByRole("button", { name: "Help me start" })).not.toBeInTheDocument();
    fireEvent.change(answer, { target: { value: "Wij lopen over de brug naar huis." } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ answer: "Wij lopen over de brug naar huis.", hintsUsed: 1 }),
    );
  });

  it('the speaker of "Say this sentence" is Play the sentence, not the sentence itself', () => {
    const onSpeak = vi.fn();
    const text = "Ik woon in Utrecht.";
    render(
      <ExerciseCard
        exercise={{ ...cloze, kind: "say", prompt: { text }, answer: text }}
        feedback={null}
        onSubmit={() => {}}
        onContinue={() => {}}
        onSpeak={onSpeak}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play the sentence" }));
    expect(onSpeak).toHaveBeenCalledWith(text);
  });
  it("plays a Dutch choice without selecting it", () => {
    const onSpeak = vi.fn();
    const onSubmit = vi.fn();
    const exercise: Exercise = {
      ...cloze,
      kind: "word-choice",
      prompt: { text: "bridge" },
      choices: ["brug", "weg"],
    };
    render(
      <ExerciseCard
        exercise={exercise}
        feedback={null}
        onSubmit={onSubmit}
        onContinue={() => {}}
        onSpeak={onSpeak}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play brug" }));
    expect(onSpeak).toHaveBeenCalledWith("brug", undefined);
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("opens a word of the answer or the sentence, and Enter on a word does not move on", () => {
    const onWord = vi.fn();
    const onContinue = vi.fn();
    render(
      <ExerciseCard
        exercise={cloze}
        feedback={{ correct: false }}
        submitted="brog"
        onSubmit={() => {}}
        onContinue={onContinue}
        onWord={onWord}
      />,
    );
    // The question has the sentence too: this is the one in the result.
    const result = within(screen.getByTestId("result"));
    fireEvent.click(result.getByRole("button", { name: "station" }));
    expect(onWord).toHaveBeenCalledWith("station", cloze.prompt.sentence, expect.any(HTMLElement));

    // A word reached with the keyboard opens on Enter, and the lesson stays.
    const lopen = result.getByRole("button", { name: "lopen" });
    fireEvent.keyDown(document.body, { key: "Tab" });
    lopen.focus();
    arrived();
    fireEvent.keyDown(lopen, { key: "Enter" });
    expect(onWord).toHaveBeenLastCalledWith("lopen", cloze.prompt.sentence, lopen);
    expect(onContinue).not.toHaveBeenCalled();

    // Enter elsewhere continues, as before.
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("goes on with Enter after a word was clicked, without opening it again", () => {
    const onWord = vi.fn();
    const onContinue = vi.fn();
    render(
      <ExerciseCard
        exercise={cloze}
        feedback={{ correct: false }}
        submitted="brog"
        onSubmit={() => {}}
        onContinue={onContinue}
        onWord={onWord}
      />,
    );
    const result = within(screen.getByTestId("result"));
    const station = result.getByRole("button", { name: "station" });
    arrived();
    fireEvent.pointerDown(station);
    fireEvent.click(station);
    station.focus();
    fireEvent.keyDown(station, { key: "Enter" });
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onWord).toHaveBeenCalledTimes(1);
  });

  it("keeps plain text without onWord", () => {
    render(
      <ExerciseCard
        exercise={cloze}
        feedback={{ correct: false }}
        onSubmit={() => {}}
        onContinue={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "station" })).toBeNull();
  });
});

describe("ExerciseCard topic cloze", () => {
  const topicCloze = {
    id: "tc1",
    kind: "topic-cloze",
    skill: "recognition",
    key: "op",
    instruction: "Choose the missing word",
    prompt: {
      text: "De sleutels liggen ____ tafel.",
      sentence: "De sleutels liggen op tafel.",
      blank: [19, 21],
      translation: "The keys are on the table.",
    },
    choices: ["naast", "op", "onder"],
    answer: "op",
    topic: "prepositions",
    fromTopic: true,
  } as Exercise;

  it("ExerciseCard shows a topic cloze as a choice with the English line", () => {
    const onSubmit = vi.fn();
    const props = { exercise: topicCloze, onSubmit, onContinue: vi.fn() };
    const { rerender } = render(<ExerciseCard {...props} feedback={null} />);
    expect(screen.getByText("Choose the missing word")).toBeInTheDocument();
    expect(screen.getByText("The keys are on the table.")).toBeInTheDocument();
    // A label is allowed only on an element with a role (axe aria-prohibited-attr).
    expect(screen.getByRole("img", { name: "blank" })).toHaveClass("ex-blank");
    const answers = screen.getByRole("group", { name: "Answers" });
    expect(
      within(answers)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["1naast", "2op", "3onder"]);
    fireEvent.click(within(answers).getByRole("button", { name: /naast/ }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ answer: "naast" }));

    rerender(<ExerciseCard {...props} feedback={{ correct: false }} submitted="naast" />);
    expect(within(answers).getByRole("button", { name: /naast/ })).toHaveClass("ex-choice--wrong");
    expect(within(answers).getByRole("button", { name: /op/ })).toHaveClass("ex-choice--right");
    // The whole Dutch sentence is shown after answering.
    expect(screen.getAllByText(/liggen/).length).toBeGreaterThan(0);
  });
});

describe("ExerciseCard Enter after the speaker", () => {
  it("goes on after the speaker in the band was clicked, instead of playing again", async () => {
    const exercise = {
      id: "m1",
      kind: "meaning-choice",
      skill: "recognition",
      key: "gracht",
      instruction: "Choose the meaning",
      prompt: { text: "de gracht" },
      choices: ["canal", "garden", "bridge", "shed"],
      answer: "canal",
    } as Exercise;
    const onSpeak = vi.fn();
    const onContinue = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <ExerciseCard
        exercise={exercise}
        onSubmit={vi.fn()}
        onContinue={onContinue}
        onSpeak={onSpeak}
        feedback={{ correct: false }}
        submitted="garden"
      />,
    );
    // The speaker in the band; the prompt's speaker has the same name.
    arrived();
    const band = within(container.querySelector<HTMLElement>(".ex-strip")!);
    await user.click(band.getByRole("button", { name: "Play de gracht" }));
    expect(onSpeak).toHaveBeenCalledTimes(1);
    // Focus stays on the speaker; Enter is Continue, not a second click on it.
    await user.keyboard("{Enter}");
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onSpeak).toHaveBeenCalledTimes(1);
  });
});

describe("ExerciseCard de or het", () => {
  const exercise = {
    id: "g1",
    kind: "gender",
    skill: "gender",
    key: "jaar",
    instruction: "de or het?",
    prompt: { text: "jaar" },
    choices: ["de", "het"],
    answer: "het",
  } as Exercise;

  it("says the article with the noun after a wrong answer", async () => {
    const onSpeak = vi.fn();
    const user = userEvent.setup();
    render(
      <ExerciseCard
        exercise={exercise}
        onSubmit={vi.fn()}
        onContinue={vi.fn()}
        onSpeak={onSpeak}
        feedback={{ correct: false }}
        submitted="de"
      />,
    );
    const strip = screen.getByRole("status");
    expect(strip.querySelector(".ex-strip-dutch")).toHaveTextContent("het jaar");
    expect(strip).not.toHaveTextContent("Answer:");
    arrived();
    await user.click(screen.getByRole("button", { name: "Play het jaar" }));
    expect(onSpeak).toHaveBeenLastCalledWith("het jaar", undefined);
  });
});

describe("ExerciseCard tiles (G3, G4)", () => {
  const scramble = {
    id: "s1",
    kind: "scramble",
    skill: "form",
    key: "bellen",
    instruction: "Put the words in order",
    prompt: { text: "" },
    pieces: ["Ik", "bel", "hem", "morgen", "op."],
    answer: "Ik bel hem morgen op.",
  } as Exercise;
  const props = { exercise: scramble, onSubmit: vi.fn(), onContinue: vi.fn(), feedback: null };
  // The pool sits 100px below the sentence; each tile is 60px wide in its row.
  const box = (el: Element) => {
    const row = el.closest(".ex-built") ? 0 : 100;
    const at = [...(el.parentElement?.children ?? [])].indexOf(el);
    return new DOMRect(at * 60, row, 50, 30);
  };
  let animate: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    animate = vi.fn(() => ({ cancel: vi.fn(), finished: Promise.resolve() }));
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return box(this);
    });
    Element.prototype.animate = animate as never;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (Element.prototype as { animate?: unknown }).animate;
  });
  const flight = (dx: number, dy: number) => [
    [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
    expect.objectContaining({ duration: 200, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }),
  ];
  const words = () => screen.getByRole("group", { name: "Words" });
  const sentence = () => screen.getByLabelText("Your sentence");

  it("the answer row is a labelled group, like the pool (aria-label on a plain div is not allowed)", () => {
    render(<ExerciseCard {...props} />);
    expect(screen.getByRole("group", { name: "Your sentence" })).toBeInTheDocument();
  });

  it("a placed tile flies from its place in the pool", async () => {
    render(<ExerciseCard {...props} />);
    await userEvent.click(within(words()).getByRole("button", { name: "bel" }));
    // "bel" was second in the pool (60, 100) and is first in the sentence (0, 0).
    expect(animate).toHaveBeenCalledWith(...flight(60, 100));
    expect(within(sentence()).getByRole("button", { name: "bel" })).not.toHaveClass(
      "ex-piece--fly",
    );
  });

  it("a tile taken back flies to its place, and the rest close the gap", async () => {
    render(<ExerciseCard {...props} />);
    await userEvent.click(within(words()).getByRole("button", { name: "Ik" }));
    await userEvent.click(within(words()).getByRole("button", { name: "bel" }));
    animate.mockClear();
    await userEvent.click(within(sentence()).getByRole("button", { name: "Ik" }));
    // "Ik" leaves the sentence at (0, 0) for its place in the pool (0, 100).
    expect(animate).toHaveBeenCalledWith(...flight(0, -100));
    // "bel" moves up from 60 to 0.
    expect(animate).toHaveBeenCalledWith(...flight(60, 0));
    expect(within(words()).getByRole("button", { name: "Ik" })).not.toHaveClass("ex-piece--back");
  });

  it("no flight with motion off", async () => {
    render(<ExerciseCard {...props} motion={false} />);
    await userEvent.click(within(words()).getByRole("button", { name: "bel" }));
    await userEvent.click(within(sentence()).getByRole("button", { name: "bel" }));
    expect(animate).not.toHaveBeenCalled();
  });
});

describe("ExerciseCard for a screen reader", () => {
  const noop = () => {};

  it("the result sheet is announced", () => {
    const view = (feedback: { correct: boolean } | null) => (
      <ExerciseCard
        exercise={cloze}
        feedback={feedback}
        submitted="brug"
        onSubmit={noop}
        onContinue={noop}
      />
    );
    const { rerender, container } = render(view(null));
    rerender(view({ correct: true }));
    expect(container.querySelector(".ex-strip")).toHaveAttribute("aria-live", "polite");
  });

  it("after de or het? the band's speaker is named by the article and noun it says", () => {
    const gender = {
      ...cloze,
      kind: "gender",
      prompt: { text: "gracht" },
      choices: ["de", "het"],
      answer: "de",
    } as Exercise;
    const onSpeak = vi.fn();
    const { container } = render(
      <ExerciseCard
        exercise={gender}
        feedback={{ correct: false }}
        submitted="het"
        onSubmit={noop}
        onContinue={noop}
        onSpeak={onSpeak}
      />,
    );
    arrived();
    const band = within(container.querySelector<HTMLElement>(".ex-strip")!);
    fireEvent.click(band.getByRole("button", { name: "Play de gracht" }));
    expect(onSpeak).toHaveBeenCalledWith("de gracht", undefined);
    expect(band.queryByRole("button", { name: "Play the sentence" })).toBeNull();
  });

  it("a new word's speaker names the word", () => {
    const meet = {
      ...cloze,
      kind: "meet",
      prompt: { text: "de gracht", hint: "canal" },
      answer: "de gracht",
    } as Exercise;
    render(
      <ExerciseCard
        exercise={meet}
        feedback={null}
        onSubmit={noop}
        onContinue={noop}
        onSpeak={noop}
      />,
    );
    expect(screen.getByRole("button", { name: "Play de gracht" })).toBeInTheDocument();
  });

  it("a new word has I know it before Got it, and Enter stays Got it", () => {
    const meet = {
      ...cloze,
      kind: "meet",
      prompt: { text: "de gracht", hint: "canal" },
    } as Exercise;
    const onKnown = vi.fn();
    const onContinue = vi.fn();
    const props = { feedback: null, onSubmit: noop, onContinue };
    const card = (exercise: Exercise, more: object = { onKnown }) => (
      <ExerciseCard exercise={exercise} {...props} {...more} />
    );
    const { rerender } = render(card(meet));
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names).toEqual(["I know it", expect.stringContaining("Got it")]);
    fireEvent.click(screen.getByRole("button", { name: "I know it" }));
    fireEvent.keyDown(window, { key: "Enter" });
    expect([onKnown.mock.calls.length, onContinue.mock.calls.length]).toEqual([1, 1]);
    // While the mark is saved neither button answers, nor does Enter.
    rerender(card(meet, { onKnown, checking: true }));
    for (const b of screen.getAllByRole("button")) expect(b).toBeDisabled();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onContinue).toHaveBeenCalledTimes(1);
    rerender(card(meet, {}));
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
    rerender(card(cloze));
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
  });

  it("a new word marked known shows the line, Undo and Continue in place of its buttons", () => {
    const meet = {
      ...cloze,
      kind: "meet",
      prompt: { text: "de gracht", hint: "canal" },
    } as Exercise;
    const onUndo = vi.fn();
    const onContinue = vi.fn();
    const onKnown = vi.fn();
    const card = (more: object = {}) => (
      <ExerciseCard
        exercise={meet}
        feedback={null}
        onSubmit={noop}
        onContinue={onContinue}
        onKnown={onKnown}
        {...more}
      />
    );
    const { rerender } = render(card());
    // The line's place is on the page before the mark, so a screen reader hears it filled.
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("");
    rerender(card({ known: { onUndo } }));
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("Known, marked just now");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Undo",
      expect.stringContaining("Continue"),
    ]);
    expect(screen.getByRole("button", { name: /Continue/ })).toHaveFocus();
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect([onContinue.mock.calls.length, onUndo.mock.calls.length]).toEqual([1, 1]);
    // While Undo is saved nothing answers.
    rerender(card({ known: { onUndo }, checking: true }));
    for (const b of screen.getAllByRole("button")) expect(b).toBeDisabled();
    rerender(card());
    expect(screen.getByRole("button", { name: "I know it" })).toHaveFocus();
    expect(status).toHaveTextContent("");
    // A mark with nothing to undo has no Undo.
    rerender(card({ known: {} }));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a held Enter presses no button of a new word again", () => {
    const meet = { ...cloze, kind: "meet", prompt: { text: "de gracht" } } as Exercise;
    const onContinue = vi.fn();
    const props = { exercise: meet, feedback: null, onSubmit: noop, onContinue, onKnown: noop };
    const { rerender } = render(<ExerciseCard {...props} />);
    // False when the browser is told not to click the button that has the focus.
    const held = () =>
      fireEvent.keyDown(document.activeElement!, { key: "Enter", repeat: true, cancelable: true });
    screen.getByRole("button", { name: "I know it" }).focus();
    expect(held()).toBe(false);
    rerender(<ExerciseCard {...props} known={{ onUndo: noop }} />);
    expect(screen.getByRole("button", { name: /Continue/ })).toHaveFocus();
    expect(held()).toBe(false);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("a mark or Undo that was not saved gives the focus back to its button", () => {
    const meet = { ...cloze, kind: "meet", prompt: { text: "de gracht" } } as Exercise;
    const card = (more: object = {}) => (
      <>
        <button type="button">Elsewhere</button>
        <ExerciseCard
          exercise={meet}
          feedback={null}
          onSubmit={noop}
          onContinue={noop}
          onKnown={noop}
          {...more}
        />
      </>
    );
    const { rerender } = render(card());
    const known = { onUndo: noop };
    for (const [name, more] of [
      ["I know it", {}],
      ["Undo", { known }],
    ] as const) {
      rerender(card(more));
      const pressed = screen.getByRole("button", { name });
      pressed.focus();
      fireEvent.click(pressed);
      rerender(card({ ...more, checking: true }));
      // A browser takes the focus from a button that goes off; jsdom does not.
      act(() => pressed.blur());
      rerender(card(more));
      expect(pressed).toHaveFocus();
    }
    // Someone who went elsewhere meanwhile stays there.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    rerender(card({ known, checking: true }));
    const other = screen.getByRole("button", { name: "Elsewhere" });
    act(() => other.focus());
    rerender(card({ known }));
    expect(other).toHaveFocus();
  });

  it("the speaker before the answer names the word", () => {
    const gender = {
      ...cloze,
      kind: "gender",
      prompt: { text: "gracht" },
      choices: ["de", "het"],
      answer: "de",
    } as Exercise;
    render(
      <ExerciseCard
        exercise={gender}
        feedback={null}
        onSubmit={noop}
        onContinue={noop}
        onSpeak={noop}
      />,
    );
    expect(screen.getByRole("button", { name: "Play gracht" })).toBeInTheDocument();
  });
});

describe("the speaker in the result band is named by what it says", () => {
  interface Case {
    prompt: Exercise["prompt"];
    answer: string;
    pieces?: string[];
    submitted?: string;
    says: string;
    sentence?: true;
  }
  const SENTENCE = "Wij lopen over de brug.";
  const blank = { text: "Wij lopen over de ____.", sentence: SENTENCE };
  const tiles = ["over", "Wij", "de", "brug", "lopen"];
  // Every kind that has a result band (a new word and the pairs have none).
  const CASES: Record<Exclude<ExerciseKind, "meet" | "pairs">, Case> = {
    "meaning-choice": {
      prompt: { text: "de gracht" },
      answer: "canal",
      says: "de gracht",
    },
    "word-choice": {
      prompt: { text: "bridge", speak: "de brug" },
      answer: "brug",
      says: "de brug",
    },
    "cloze-choice": { prompt: blank, answer: "brug", says: SENTENCE, sentence: true },
    "cloze-typed": { prompt: blank, answer: "brug", says: SENTENCE, sentence: true },
    "topic-cloze": { prompt: blank, answer: "brug", says: SENTENCE, sentence: true },
    gender: { prompt: { text: "gracht" }, answer: "de", says: "de gracht" },
    separable: {
      prompt: { text: "opbellen" },
      answer: "Ik bel op.",
      says: "Ik bel op.",
      sentence: true,
    },
    perfect: {
      prompt: { text: "Ik ____ (lezen), perfect tense" },
      answer: "heb gelezen",
      says: "heb gelezen",
    },
    "verb-form": { prompt: { text: "wij ____" }, answer: "liepen", says: "liepen" },
    "adjective-e": { prompt: { text: "de ____ man" }, answer: "mooie", says: "mooie" },
    write: { prompt: { text: "canal" }, answer: "de gracht", says: "de gracht" },
    // Tiles make a sentence, with or without its last mark.
    scramble: {
      prompt: { text: "" },
      pieces: tiles,
      answer: "Wij lopen over de brug",
      says: "Wij lopen over de brug",
      sentence: true,
    },
    "listen-build": {
      prompt: { text: "", speak: SENTENCE },
      pieces: tiles,
      answer: SENTENCE,
      says: SENTENCE,
      sentence: true,
    },
    dictation: {
      prompt: { text: "", speak: SENTENCE },
      answer: SENTENCE,
      says: SENTENCE,
      sentence: true,
    },
    say: {
      prompt: { text: SENTENCE, sentence: SENTENCE, speak: SENTENCE },
      answer: SENTENCE,
      says: SENTENCE,
      sentence: true,
    },
    use: {
      prompt: { text: "de brug" },
      answer: "brug",
      submitted: SENTENCE,
      says: SENTENCE,
      sentence: true,
    },
  };

  function expectName(kind: ExerciseKind, c: Case) {
    const onSpeak = vi.fn();
    const { container } = render(
      <ExerciseCard
        exercise={
          {
            ...cloze,
            kind,
            prompt: c.prompt,
            answer: c.answer,
            ...(c.pieces ? { pieces: c.pieces } : {}),
          } as Exercise
        }
        feedback={{ correct: false }}
        submitted={c.submitted ?? "iets"}
        onSubmit={() => {}}
        onContinue={() => {}}
        onSpeak={onSpeak}
      />,
    );
    const speaker = container.querySelector<HTMLElement>(".ex-strip .ex-say")!;
    expect(speaker).toHaveAccessibleName(c.sentence ? "Play the sentence" : `Play ${c.says}`);
    if (!c.sentence)
      expect(speaker.querySelector('[lang="nl"]')).toHaveAttribute("aria-label", c.says);
    arrived();
    fireEvent.click(speaker);
    expect(onSpeak).toHaveBeenCalledWith(c.says, undefined);
  }

  it.each(Object.entries(CASES))("%s", (kind, c) => {
    expectName(kind as ExerciseKind, c);
  });

  it("a dictation of a word with no example sentence names the word", () => {
    expectName("dictation", {
      prompt: { text: "", speak: "gracht", hint: "canal" },
      answer: "gracht",
      says: "gracht",
    });
  });
});

describe("the card's keys", () => {
  const exercise = {
    id: "w-gracht",
    kind: "meaning-choice",
    skill: "recognition",
    key: "gracht",
    instruction: "Choose the meaning",
    prompt: { text: "de gracht" },
    choices: ["canal", "bridge"],
    answer: "canal",
  } as Exercise;

  it("do nothing when they are switched off", async () => {
    const onSubmit = vi.fn();
    const props = { exercise, onSubmit, onContinue: vi.fn(), feedback: null };
    const { rerender } = render(<ExerciseCard {...props} keys={false} />);
    await userEvent.keyboard("1");
    expect(onSubmit).not.toHaveBeenCalled();
    rerender(<ExerciseCard {...props} />);
    await userEvent.keyboard("1");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("a held Enter does not press Continue (keys: %s)", (keys) => {
    const props = { exercise, onSubmit: vi.fn(), onContinue: vi.fn(), keys };
    render(<ExerciseCard {...props} feedback={{ correct: true }} submitted="canal" />);
    const go = screen.getByRole("button", { name: /^Continue/ });
    // False: the browser does not press the button.
    expect(fireEvent.keyDown(go, { key: "Enter", repeat: true })).toBe(false);
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it("Space on Continue still plays the Dutch, unless Tab went there", async () => {
    const onSpeak = vi.fn();
    const onContinue = vi.fn();
    render(
      <ExerciseCard
        exercise={exercise}
        onSubmit={vi.fn()}
        onContinue={onContinue}
        onSpeak={onSpeak}
        feedback={{ correct: true }}
        submitted="canal"
      />,
    );
    const go = screen.getByRole("button", { name: /^Continue/ });
    go.focus();
    await userEvent.keyboard(" ");
    expect(onSpeak).toHaveBeenCalledWith("de gracht");
    expect(onContinue).not.toHaveBeenCalled();
    await userEvent.tab({ shift: true });
    await userEvent.tab();
    expect(go).toHaveFocus();
    arrived();
    await userEvent.keyboard(" ");
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});

/* ---------- The kinds in the lesson's frame ---------- */

const PAIRS = [
  { nl: "de toren", en: "the tower" },
  { nl: "klimmen", en: "to climb" },
  { nl: "de boer", en: "the farmer" },
];
const pairs = {
  id: "p1",
  kind: "pairs",
  skill: "recognition",
  key: "toren",
  instruction: "Match the pairs",
  prompt: { text: "" },
  answer: "",
  pairs: PAIRS,
} as Exercise;
const meaning = {
  id: "c1",
  kind: "meaning-choice",
  skill: "recognition",
  key: "gracht",
  instruction: "Choose the meaning",
  prompt: { text: "de gracht" },
  choices: ["canal", "garden", "bridge"],
  answer: "canal",
} as Exercise;
const gender = {
  ...meaning,
  id: "g2",
  kind: "gender",
  instruction: "de or het?",
  prompt: { text: "gesprek" },
  choices: ["de", "het"],
  answer: "het",
} as Exercise;
const setCard = (exercise: Exercise, more: object = {}) => {
  const props = { feedback: null, onSubmit: vi.fn(), onContinue: vi.fn(), ...more };
  const view = render(<ExerciseCard exercise={exercise} {...props} />);
  const again = (next: object) =>
    view.rerender(<ExerciseCard exercise={exercise} {...props} {...next} />);
  return { ...props, again };
};
const go = () => screen.getByRole("button", { name: /^Continue/ });

describe("the pairs", () => {
  it("Continue waits for the last pair, and Enter with it", async () => {
    const user = userEvent.setup();
    const { onContinue } = setCard(pairs);
    for (const p of PAIRS) {
      expect(go()).toBeDisabled();
      await user.keyboard("{Enter}");
      await user.click(screen.getByRole("button", { name: p.nl }));
      await user.click(screen.getByRole("button", { name: p.en }));
    }
    expect(onContinue).not.toHaveBeenCalled();
    expect(go()).toBeEnabled();
    await user.keyboard("{Enter}");
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("a wrong pair stays open, and the picked word is said to be pressed", async () => {
    const onMiss = vi.fn();
    const onTick = vi.fn();
    const user = userEvent.setup();
    setCard(pairs, { onMiss, onTick });
    await user.click(screen.getByRole("button", { name: "klimmen" }));
    expect(screen.getByRole("button", { name: "klimmen" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "the tower" }));
    expect(onMiss).toHaveBeenCalledTimes(1);
    expect(onTick).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "klimmen" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "the tower" })).toBeEnabled();
  });

  it("the English word can be picked first", async () => {
    const onMiss = vi.fn();
    const onTick = vi.fn();
    const user = userEvent.setup();
    setCard(pairs, { onMiss, onTick });
    const tile = (name: string) => screen.getByRole("button", { name });
    await user.click(tile("the tower"));
    expect(tile("the tower")).toHaveAttribute("aria-pressed", "true");
    await user.click(tile("to climb"));
    expect(tile("the tower")).toHaveAttribute("aria-pressed", "false");
    await user.click(tile("de toren"));
    expect(onMiss).toHaveBeenCalledTimes(1);
    await user.click(tile("klimmen"));
    expect(onTick).toHaveBeenCalledTimes(1);
    expect(screen.getByText("klimmen", { selector: ".ex-pair" })).toBeDisabled();
    expect(tile("de toren")).toBeEnabled();
  });

  it("the number keys pick a Dutch word and then its meaning, and nothing with the keys off", async () => {
    const user = userEvent.setup();
    const { again } = setCard(pairs, { keys: false });
    const first = screen.getByRole("button", { name: PAIRS[0]!.nl });
    await user.keyboard("1");
    expect(first).toHaveAttribute("aria-pressed", "false");
    again({ keys: true });
    await user.keyboard("1");
    expect(first).toHaveAttribute("aria-pressed", "true");
    const meanings = [...screen.getByRole("group", { name: "Meanings" }).children];
    const at = meanings.findIndex((m) => m.textContent === PAIRS[0]!.en);
    await user.keyboard(String(at + 1));
    expect(first).toBeDisabled();
  });

  it("the last pair has the sound of a right answer, and then the board shows the tick", async () => {
    const onTick = vi.fn();
    const onRight = vi.fn();
    const user = userEvent.setup();
    setCard(pairs, { onTick, onRight });
    for (const p of PAIRS) {
      expect(onRight).not.toHaveBeenCalled();
      expect(document.querySelector(".ex-pairs .ex-tick")).toBeNull();
      await user.click(screen.getByRole("button", { name: p.nl }));
      await user.click(screen.getByRole("button", { name: p.en }));
    }
    expect(onTick).toHaveBeenCalledTimes(PAIRS.length - 1);
    expect(onRight).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.querySelector(".ex-pairs .ex-tick")).toBeInTheDocument());
  });

  describe("a matched pair leaves", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    const word = (text: string) => screen.getByText(text, { selector: ".ex-pair" });
    const match = (p: (typeof PAIRS)[number]) => {
      fireEvent.click(word(p.nl));
      fireEvent.click(word(p.en));
    };
    const lines = () => document.querySelectorAll(".ex-pair-link line").length;
    const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

    it("a line joins its words, then all three go and the places stay", () => {
      setCard(pairs);
      match(PAIRS[0]!);
      expect(lines()).toBe(1);
      for (const w of ["de toren", "the tower"]) expect(word(w)).toHaveClass("ex-pair--match");
      wait(500);
      expect(lines()).toBe(0);
      for (const w of ["de toren", "the tower"]) {
        expect(word(w)).toHaveClass("ex-pair--done");
        expect(word(w)).not.toHaveClass("ex-pair--match");
      }
      expect(document.querySelectorAll(".ex-pair")).toHaveLength(6);
    });

    it("the next pair is taken while the last one leaves, and each has its own time", () => {
      const onTick = vi.fn();
      setCard(pairs, { onTick });
      match(PAIRS[0]!);
      wait(300);
      match(PAIRS[1]!);
      expect(lines()).toBe(2);
      // A second tap on a word that leaves does nothing.
      match(PAIRS[0]!);
      expect(onTick).toHaveBeenCalledTimes(2);
      expect(word("de toren")).toHaveAttribute("aria-pressed", "false");
      wait(200);
      expect(lines()).toBe(1);
      expect(word("de toren")).not.toHaveClass("ex-pair--match");
      expect(word("klimmen")).toHaveClass("ex-pair--match");
      wait(300);
      expect(lines()).toBe(0);
    });

    it("a pair that is right just after a miss leaves in green", () => {
      setCard(pairs);
      fireEvent.click(word("klimmen"));
      fireEvent.click(word("the tower"));
      expect(word("klimmen")).toHaveClass("ex-pair--miss");
      fireEvent.click(word("to climb"));
      expect(word("klimmen")).toHaveClass("ex-pair--match");
      expect(word("klimmen")).not.toHaveClass("ex-pair--miss");
    });

    it("the focus goes to the next Dutch word that is left, and to Continue after the last", () => {
      setCard(pairs);
      match(PAIRS[1]!);
      expect(word("de boer")).toHaveFocus();
      match(PAIRS[2]!);
      expect(word("de toren")).toHaveFocus();
      match(PAIRS[0]!);
      expect(go()).toBeEnabled();
      expect(go()).toHaveFocus();
    });

    it("a screen reader hears that the pair is right", () => {
      setCard(pairs);
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      match(PAIRS[0]!);
      expect(screen.getByRole("status")).toHaveTextContent("Right: de toren, the tower");
      match(PAIRS[1]!);
      expect(screen.getByRole("status")).toHaveTextContent("Right: klimmen, to climb");
    });

    it("an Enter that is still held presses neither the next word nor Continue", () => {
      setCard(pairs);
      const held = { key: "Enter", repeat: true };
      match(PAIRS[0]!);
      expect(fireEvent.keyDown(document.activeElement!, held)).toBe(false);
      match(PAIRS[1]!);
      match(PAIRS[2]!);
      expect(fireEvent.keyDown(go(), held)).toBe(false);
    });
  });
});

describe("choices and de or het", () => {
  it.each([
    ["2", meaning, "garden"],
    ["d", gender, "de"],
    ["h", gender, "het"],
    ["1", gender, "de"],
  ])("key %s answers at once", async (key, exercise, answer) => {
    const { onSubmit } = setCard(exercise);
    await userEvent.keyboard(key);
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ answer, hintsUsed: 0 });
  });

  it("without a Dutch voice no speaker shows", () => {
    setCard({ ...meaning, kind: "word-choice" });
    setCard(gender);
    expect(screen.queryByRole("button", { name: /^Play/ })).toBeNull();
  });
});

describe("the look of the kinds", () => {
  const mark = (name: RegExp) => screen.getByRole("button", { name }).querySelector("svg");

  it("the right choice gets a tick, a wrong pick a cross, and the pick is said to be chosen", () => {
    const { again } = setCard(meaning);
    expect(document.querySelector(".ex-choice svg")).toBeNull();
    expect(screen.getByRole("button", { name: /garden/ })).not.toHaveAttribute("aria-pressed");
    again({ feedback: { correct: false }, submitted: "garden" });
    expect(mark(/canal/)).toHaveClass("ex-mark--right");
    expect(mark(/garden/)).toHaveClass("ex-mark--wrong");
    expect(mark(/bridge/)).toBeNull();
    expect(screen.getByRole("button", { name: /garden/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /canal/ })).not.toHaveAttribute("aria-pressed");
  });

  it("the picked word fills the blank of a topic cloze", () => {
    const cloze = {
      ...meaning,
      kind: "topic-cloze",
      prompt: { text: "Zij woont op de ____ verdieping." },
      choices: ["eerste", "tweede"],
      answer: "tweede",
    } as Exercise;
    const { again } = setCard(cloze);
    const line = document.querySelector(".ex-prompt")!;
    expect(within(line as HTMLElement).getByRole("img", { name: "blank" })).toBeInTheDocument();
    again({ feedback: { correct: false }, submitted: "eerste" });
    expect(line).toHaveTextContent("Zij woont op de eerste verdieping.");
    expect(line.querySelector(".ex-blank")).toHaveAttribute("data-s", "wrong");
    expect(screen.queryByRole("img", { name: "blank" })).toBeNull();
  });

  it("the pairs say that they are not counted", () => {
    setCard(pairs);
    expect(screen.getByText("This warm-up is not counted.")).toBeInTheDocument();
  });
});

describe("onFoot: the main button in the frame's bar", () => {
  it("a new word and the pairs give theirs away, a choice gives none, and it goes with the card", () => {
    const onFoot = vi.fn();
    const meet = { ...meaning, kind: "meet" } as Exercise;
    const props = { feedback: null, onSubmit: vi.fn(), onContinue: vi.fn(), onFoot };
    const given = () => onFoot.mock.lastCall?.[0] as ReactNode;
    for (const [exercise, button] of [
      [meet, /Got it/],
      [pairs, /^Continue/],
    ] as const) {
      const { unmount } = render(<ExerciseCard exercise={exercise} {...props} />);
      expect(screen.queryByRole("button", { name: button })).toBeNull();
      const bar = render(<>{given()}</>);
      expect(within(bar.container).getByRole("button", { name: button })).toBeInTheDocument();
      bar.unmount();
      unmount();
      expect(given()).toBeNull();
    }
    onFoot.mockClear();
    render(<ExerciseCard exercise={meaning} {...props} />);
    expect(onFoot).not.toHaveBeenCalled();
  });
});

describe("ExerciseCard tiles: the meaning, the right order and the hint (L18, L19, L21)", () => {
  const scramble = {
    id: "s2",
    kind: "scramble",
    skill: "form",
    key: "bellen",
    instruction: "Put the words in order",
    prompt: { text: "" },
    pieces: ["Ik", "bel", "hem"],
    answer: "Ik bel hem",
  } as Exercise;
  const props = { exercise: scramble, onSubmit: vi.fn(), onContinue: vi.fn(), feedback: null };
  const words = () => screen.getByRole("group", { name: "Words" });
  const tile = (name: string) => within(words()).getByRole("button", { name });
  const placed = () =>
    within(screen.getByRole("group", { name: "Your sentence" }))
      .queryAllByRole("button")
      .map((b) => b.textContent);
  afterEach(() => {
    vi.useRealTimers();
    delete (Element.prototype as { animate?: unknown }).animate;
  });

  it("a tile placed with the keyboard gives the focus to the next one, and the last to Check", async () => {
    const onSubmit = vi.fn();
    render(<ExerciseCard {...props} onSubmit={onSubmit} />);
    while (document.activeElement !== tile("bel")) await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    expect(tile("hem")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(placed()).toEqual(["bel", "hem"]);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(tile("Ik")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: /^Check/ })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("a word taken back with the keyboard has the focus in its old place", async () => {
    const onSubmit = vi.fn();
    render(<ExerciseCard {...props} onSubmit={onSubmit} />);
    await userEvent.click(tile("Ik"));
    await userEvent.click(tile("bel"));
    const built = within(screen.getByRole("group", { name: "Your sentence" }));
    while (document.activeElement !== built.getByRole("button", { name: "Ik" }))
      await userEvent.tab({ shift: true });
    await userEvent.keyboard("{Enter}");
    expect(placed()).toEqual(["bel"]);
    expect(tile("Ik")).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("a held Enter places one tile", () => {
    render(<ExerciseCard {...props} />);
    expect(fireEvent.keyDown(tile("Ik"), { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(tile("bel"), { key: "Enter", repeat: true })).toBe(false);
  });

  it("a tile placed with its number sounds and is said, as with a click", () => {
    const onTick = vi.fn();
    const onSpeak = vi.fn();
    render(<ExerciseCard {...props} onTick={onTick} onSpeak={onSpeak} />);
    fireEvent.keyDown(document.body, { key: "2" });
    expect(placed()).toEqual(["bel"]);
    expect(onTick).toHaveBeenCalledOnce();
    expect(onSpeak).toHaveBeenCalledWith("bel", undefined);
  });

  it("a press of 500 ms on a tile shows its meaning and places nothing", () => {
    vi.useFakeTimers();
    const onWord = vi.fn();
    render(<ExerciseCard {...props} onWord={onWord} />);
    fireEvent.pointerDown(tile("bel"), { button: 0, pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(499));
    expect(onWord).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(onWord).toHaveBeenCalledWith("bel", undefined, tile("bel"));
    fireEvent.pointerUp(tile("bel"));
    fireEvent.click(tile("bel"));
    expect(placed()).toEqual([]);
  });

  it("a right-click on a tile shows its meaning and places nothing", () => {
    const onWord = vi.fn();
    render(<ExerciseCard {...props} onWord={onWord} />);
    fireEvent.contextMenu(tile("hem"));
    expect(onWord).toHaveBeenCalledWith("hem", undefined, tile("hem"));
    expect(placed()).toEqual([]);
  });

  it.each([true, false])("after a wrong order the tiles stand right (movement %s)", (motion) => {
    Element.prototype.animate = vi.fn() as never;
    vi.useFakeTimers();
    const { rerender } = render(<ExerciseCard {...props} motion={motion} />);
    for (const w of ["hem", "bel", "Ik"]) fireEvent.click(tile(w));
    rerender(
      <ExerciseCard
        {...props}
        motion={motion}
        feedback={{ correct: false }}
        submitted="hem bel Ik"
      />,
    );
    if (motion) act(() => void vi.advanceTimersByTime(750));
    expect(placed()).toEqual(["Ik", "bel", "hem"]);
  });

  it("Place the next word puts one right tile in place each time", () => {
    render(<ExerciseCard {...props} />);
    const hint = () => screen.getByRole("button", { name: "Show a hint" });
    fireEvent.click(hint());
    expect(placed()).toEqual(["Ik"]);
    fireEvent.click(hint());
    expect(placed()).toEqual(["Ik", "bel"]);
  });
});

describe("ExerciseCard: the main button of tiles, typed answers and speaking", () => {
  const base = { skill: "form", key: "brug", instruction: "Do it" };
  it.each([
    [{ ...base, id: "f1", kind: "scramble", prompt: { text: "" }, pieces: ["a"], answer: "a" }],
    [cloze],
    [{ ...base, id: "f3", kind: "dictation", prompt: { text: "" }, answer: "brug" }],
    [{ ...base, id: "f4", kind: "use", prompt: { text: "de brug" }, answer: "brug" }],
  ] as unknown as [Exercise][])("goes to the bottom bar, and goes after the answer (%#)", (e) => {
    const onFoot = vi.fn();
    const props = { exercise: e, onSubmit: vi.fn(), onContinue: vi.fn(), onFoot };
    const { rerender, container } = render(<ExerciseCard {...props} feedback={null} />);
    expect(within(container).queryByRole("button", { name: /^Check/ })).toBeNull();
    const bar = render(<>{onFoot.mock.lastCall?.[0] as ReactNode}</>);
    expect(within(bar.container).getByRole("button", { name: /^Check/ })).toBeInTheDocument();
    bar.unmount();
    rerender(<ExerciseCard {...props} feedback={{ correct: true }} />);
    const after = render(<>{onFoot.mock.lastCall?.[0] as ReactNode}</>);
    expect(within(after.container).queryByRole("button", { name: /^Check/ })).toBeNull();
    expect(within(after.container).getByRole("button", { name: /^Continue/ })).toBeInTheDocument();
  });

  it("de or het has an ellipsis before the noun, which a screen reader skips", () => {
    const gender = {
      ...base,
      id: "g9",
      kind: "gender",
      prompt: { text: "huis" },
      answer: "het",
    } as unknown as Exercise;
    const { container } = render(
      <ExerciseCard
        exercise={gender}
        onSubmit={vi.fn()}
        onContinue={vi.fn()}
        onSpeak={vi.fn()}
        feedback={null}
      />,
    );
    const dots = screen.getByText("…", { exact: false, selector: "[aria-hidden]" });
    expect(dots.closest(".ex-prompt")).toHaveTextContent("… huis");
    expect(container.querySelector(".ex-say")).not.toBeNull();
  });
});

describe("ExerciseCard: the field of a missing word stands in its sentence", () => {
  it("is in the sentence, keeps the focus and checks on Enter", async () => {
    const onSubmit = vi.fn();
    render(
      <ExerciseCard
        exercise={cloze}
        onSubmit={onSubmit}
        onContinue={vi.fn()}
        onFoot={vi.fn()}
        feedback={null}
      />,
    );
    const field = screen.getByRole("textbox", { name: "The missing word" });
    expect(field.closest(".ex-prompt")).toHaveTextContent("Wij lopen over de");
    expect(field).toHaveFocus();
    await userEvent.keyboard("brug{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ answer: "brug", hintsUsed: 0 });
  });
});

it("a sentence with two blanks keeps one field under it", () => {
  const two = { ...cloze, id: "two", prompt: { text: "Hij ____ ____ naar huis." } };
  render(<ExerciseCard exercise={two} onSubmit={vi.fn()} onContinue={vi.fn()} feedback={null} />);
  expect(screen.getAllByRole("textbox", { name: "Your answer" })).toHaveLength(1);
});

it("after a miss with Movement off the tiles turn green in their right places", () => {
  const scramble = {
    id: "green",
    kind: "scramble",
    skill: "form",
    key: "bellen",
    instruction: "Put the words in order",
    prompt: { text: "I will call him." },
    pieces: ["bel", "Ik", "hem."],
    answer: "Ik bel hem.",
  } as Exercise;
  const props = { exercise: scramble, onSubmit: vi.fn(), onContinue: vi.fn(), motion: false };
  const { rerender, container } = render(<ExerciseCard {...props} feedback={null} />);
  fireEvent.keyDown(document.body, { key: "1" });
  fireEvent.keyDown(document.body, { key: "2" });
  fireEvent.keyDown(document.body, { key: "3" });
  rerender(<ExerciseCard {...props} feedback={{ correct: false } as never} />);
  expect(container.querySelectorAll(".ex-built .ex-piece--now-right")).toHaveLength(3);
});

it("outside a lesson's frame the field of a missing word stands under the sentence", () => {
  render(<ExerciseCard exercise={cloze} onSubmit={vi.fn()} onContinue={vi.fn()} feedback={null} />);
  expect(screen.getByRole("textbox").closest(".ex-prompt")).toBeNull();
});

describe("ExerciseCard: the exercises as the mock has them", () => {
  const card = (over: object) => ({ ...cloze, ...over }) as Exercise;
  const dictation = card({
    id: "d1",
    kind: "dictation",
    prompt: { text: "", speak: "het huis" },
    answer: "het huis",
  });
  const tiles = card({
    id: "t1",
    kind: "scramble",
    prompt: { text: "The bike is red.", translation: "The bike is red." },
    pieces: ["rood", "De", "is", "fiets"],
    answer: "De fiets is rood",
  });
  const show = (exercise: Exercise, more: object = {}) => {
    const onSubmit = vi.fn();
    const view = render(
      <ExerciseCard
        exercise={exercise}
        onSubmit={onSubmit}
        onContinue={vi.fn()}
        onSpeak={vi.fn()}
        feedback={null}
        {...more}
      />,
    );
    return { ...view, onSubmit };
  };

  it("hearing has the speaker with its line, Play it slowly and a tall field Enter checks", async () => {
    const onSpeak = vi.fn();
    const { onSubmit } = show(dictation, { onSpeak });
    screen.getByText("Press the speaker to hear it again.");
    fireEvent.click(screen.getByRole("button", { name: "Play the sentence" }));
    fireEvent.click(screen.getByRole("button", { name: "Play it slowly" }));
    expect(onSpeak).toHaveBeenLastCalledWith("het huis", 0.6);
    const field = screen.getByRole("textbox", { name: "The Dutch sentence" });
    expect(field.tagName).toBe("TEXTAREA");
    expect(field).toHaveFocus();
    await userEvent.keyboard("het huis{Enter}");
    expect(field).toHaveValue("het huis");
    expect(onSubmit).toHaveBeenCalledWith({ answer: "het huis", hintsUsed: 0 });
    // Space plays it again once the field doesn't have the focus.
    field.blur();
    onSpeak.mockClear();
    fireEvent.keyDown(document.body, { key: " " });
    expect(onSpeak).toHaveBeenCalledWith("het huis");
  });

  it("? in your own sentence is typed", async () => {
    show(card({ id: "u1", kind: "use", prompt: { text: "huis" }, answer: "huis" }));
    const field = screen.getByRole("textbox", { name: "Your answer" });
    await userEvent.type(field, "Waar?");
    expect(field).toHaveValue("Waar?");
  });

  it("? is an ordinary letter wherever the answer is typed", async () => {
    const { unmount } = show(dictation);
    const field = screen.getByRole("textbox", { name: "The Dutch sentence" });
    await userEvent.type(field, "Waar is het?");
    expect(field).toHaveValue("Waar is het?");
    expect(document.querySelector(".ex-letters")).toBeNull();
    unmount();
    show(cloze, { onFoot: vi.fn() });
    const blank = screen.getByRole("textbox", { name: "The missing word" });
    await userEvent.type(blank, "brug?");
    expect(blank).toHaveValue("brug?");
    expect(document.querySelector(".ex-letters")).toBeNull();
  });

  it("only the hint of the tiles shows ? as its key", () => {
    const { unmount } = show(cloze);
    expect(screen.getByRole("button", { name: "Show a hint" })).not.toHaveTextContent("?");
    unmount();
    show(tiles);
    expect(screen.getByRole("button", { name: "Show a hint" })).toHaveTextContent("?");
  });

  it.each([
    ["under its sentence", {}],
    ["in the blank of its sentence", { onFoot: vi.fn() }],
  ])("the field %s is described by the task and the question", (_, more) => {
    show({ ...cloze, prompt: { ...cloze.prompt, hint: "a bridge" } }, more);
    expect(screen.getByRole("textbox")).toHaveAccessibleDescription(
      "Type the missing word Wij lopen over de blank naar het station. a bridge",
    );
  });

  it("the field of what is heard is described by the task alone", () => {
    show({ ...dictation, instruction: "Write what you hear" });
    expect(screen.getByRole("textbox")).toHaveAccessibleDescription("Write what you hear");
  });

  it("the blank of a sentence is named The missing word", () => {
    show(cloze, { onFoot: vi.fn() });
    screen.getByRole("textbox", { name: "The missing word" });
  });

  it("Show a hint is a link that gives a letter, keeps the focus and ends in Show the answer", async () => {
    const { onSubmit } = show({ ...dictation, answer: "ja" });
    const link = screen.getByRole("button", { name: "Show a hint" });
    expect(link).toHaveClass("k-link");
    expect(link.closest(".ex-foot")).toBeNull();
    await userEvent.click(link);
    expect(screen.getByText("j…")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("textbox")).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Show the answer" }));
    expect(onSubmit).toHaveBeenCalledWith({ answer: "", hintsUsed: 1 });
  });

  it("on tiles the hint is the same link, and Check is off with no tile placed", async () => {
    const { container, onSubmit } = show(tiles);
    expect(screen.getByRole("button", { name: /^Check/ })).toBeDisabled();
    const link = screen.getByRole("button", { name: "Show a hint" });
    expect(link).toHaveClass("k-link");
    await userEvent.click(screen.getByRole("button", { name: "rood" }));
    await userEvent.click(link); // a wrong start is cleared first
    expect(container.querySelectorAll(".ex-built .ex-piece")).toHaveLength(0);
    await userEvent.click(link);
    await userEvent.click(screen.getByRole("button", { name: /^Check/ }));
    expect(onSubmit).toHaveBeenCalledWith({ answer: "De", hintsUsed: 2 });
  });

  it("tiles have their English small and a dashed place for the next word", async () => {
    const { container } = show(tiles);
    expect(screen.getByText("The bike is red.")).toHaveClass("ex-en");
    expect(container.querySelector(".ex-built .ex-slot")).not.toBeNull();
    for (const k of ["1", "2", "3", "4"]) fireEvent.keyDown(document.body, { key: k });
    expect(container.querySelector(".ex-slot")).toBeNull();
  });

  it("de or het? marks its two words as Dutch", () => {
    show(card({ id: "g1", kind: "gender", instruction: "de or het?", prompt: { text: "huis" } }));
    const title = screen.getByRole("heading", { name: "de or het?" });
    expect([...title.querySelectorAll('[lang="nl"]')].map((n) => n.textContent)).toEqual([
      "de",
      "het",
    ]);
  });

  it("the helps of an own sentence are a link under its tall field", () => {
    show(card({ id: "u1", kind: "use", prompt: { text: "de reis", blocks: ["de", "reis"] } }));
    expect(screen.getByRole("textbox", { name: "Your answer" }).tagName).toBe("TEXTAREA");
    expect(screen.getByRole("button", { name: "Give me some words" })).toHaveClass("k-link");
  });

  it("the click that ends a hold does not reach the word panel's outside tap", () => {
    vi.useFakeTimers();
    const outside = vi.fn();
    document.addEventListener("click", outside);
    show(tiles, { onWord: vi.fn() });
    const tile = screen.getByRole("button", { name: "rood" });
    fireEvent.pointerDown(tile, { button: 0, pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.pointerUp(tile);
    fireEvent.click(tile);
    expect(outside).not.toHaveBeenCalled();
    document.removeEventListener("click", outside);
    vi.useRealTimers();
  });
});

describe("another word with the same English in a blank", () => {
  const TRY = "That word can mean the same. Try another one.";
  const spring: Exercise = {
    ...cloze,
    id: "e-lente",
    key: "lente",
    prompt: { text: "De ____ komt eraan!", sentence: "De lente komt eraan!", hint: "spring" },
    answer: "lente",
    accept: ["veer", "voorjaar"],
  };
  const setup = (over: Partial<Parameters<typeof ExerciseCard>[0]> = {}) => {
    const onSubmit = vi.fn();
    const props = { exercise: spring, onSubmit, onContinue: vi.fn(), feedback: null, ...over };
    const view = render(<ExerciseCard {...props} />);
    const field = () => screen.getByRole<HTMLInputElement>("textbox");
    const type = (word: string) => fireEvent.change(field(), { target: { value: word } });
    return { ...view, props, onSubmit, field, type };
  };

  it("sends nothing, says so under the field, and selects what was typed", () => {
    const { onSubmit, field, type } = setup();
    expect(screen.queryByText(TRY)).toBeNull();
    type("veer");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field()).toHaveValue("veer");
    expect(field()).not.toHaveAttribute("readonly");
    expect(field()).toHaveFocus();
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4]);
    expect(document.querySelector("p.ex-note")).toHaveTextContent(TRY);
    expect(screen.getByRole("status")).toHaveTextContent(TRY);
  });

  it("the field has the focus again after a press on Check", async () => {
    const { onSubmit, field, type } = setup();
    type("veer");
    await userEvent.setup().click(screen.getByRole("button", { name: /Check/ }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field()).toHaveFocus();
  });

  it("the next answer is sent as always, and the line goes with the result", () => {
    const { rerender, props, onSubmit, field, type } = setup();
    type("veer");
    fireEvent.keyDown(field(), { key: "Enter" });
    type("lente");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSubmit.mock.calls).toEqual([[{ answer: "lente", hintsUsed: 0 }]]);
    rerender(<ExerciseCard {...props} feedback={{ correct: true }} submitted="lente" />);
    expect(screen.queryByText(TRY)).toBeNull();
  });

  it("the same word a second time is sent, another such word is not", () => {
    const { onSubmit, field, type } = setup();
    for (const word of ["veer", "voorjaar"]) {
      type(word);
      fireEvent.keyDown(field(), { key: "Enter" });
    }
    expect(onSubmit).not.toHaveBeenCalled();
    type("Veer ");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onSubmit.mock.calls).toEqual([[{ answer: "Veer", hintsUsed: 0 }]]);
  });
});
