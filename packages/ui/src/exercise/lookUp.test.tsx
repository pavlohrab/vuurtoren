/** After an answer every word of the Dutch on the screen opens its card. Before it, none does. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ExerciseCard, type ExerciseCardProps } from "../ExerciseCard.js";
import { LessonFrame } from "../LessonFrame.js";
import { ComputerFrameContext } from "../mode.js";

let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => void vi.restoreAllMocks());

const noop = () => {};
const ex = (kind: string, rest: object) =>
  ({ id: kind, kind, skill: "recall", key: "reis", instruction: "Do it", ...rest }) as Exercise;

function Lesson({ computer, ...p }: Partial<ExerciseCardProps> & { computer: boolean }) {
  const [foot, setFoot] = useState<ReactNode>(null);
  const [put] = useState(() => {
    // The card gives its foot at every render: a new one each time would not end.
    let last = "";
    return (node: ReactNode, result = false) => {
      const now = `${node !== null}${result}`;
      if (now !== last) setFoot(node);
      last = now;
    };
  });
  return (
    <ComputerFrameContext value={computer}>
      <LessonFrame label="Lesson" top={null} onLeave={noop} parts bottom={foot}>
        <ExerciseCard
          exercise={p.exercise!}
          feedback={null}
          onSubmit={noop}
          onContinue={noop}
          onFoot={put}
          motion={false}
          {...p}
        />
      </LessonFrame>
    </ComputerFrameContext>
  );
}

const TRIP = "Zij maakt een lange reis door Europa.";
const gap = {
  prompt: { text: "Zij maakt een lange ____ door Europa.", sentence: TRIP, translation: "A trip." },
  answer: "reis",
};
const BIKE = "De fiets is rood.";
const bike = { pieces: ["rood", "is", "de", "fiets"], answer: BIKE };
const split = (s: string) => s.match(/[\p{L}'’-]+/gu)!;

interface Case {
  name: string;
  e: Exercise;
  given: string;
  right?: boolean;
  better?: string;
  /** The words over the panel that open, in their order. */
  big: string[];
  /** The sentence that they open with. */
  sentence: string;
  /** The words in the panel that open. */
  panel?: string[];
  /** What is tapped: one from the middle and the one in the gap. */
  tap: string[];
}
const own = ex("use", { prompt: { text: "de reis", hint: "journey" }, answer: "reis" });
const separable = ex("separable", {
  prompt: { text: "opbellen", translation: "Call me." },
  choices: ["Bel mij op.", "Op bel mij."],
  answer: "Bel mij op.",
});
const CASES: Case[] = [
  {
    name: "Choose the missing word, right",
    e: ex("cloze-choice", { ...gap, choices: ["reis", "rust"] }),
    given: "reis",
    right: true,
    big: split(TRIP),
    sentence: TRIP,
    tap: ["lange", "reis"],
  },
  {
    name: "Choose the missing word, wrong",
    e: ex("cloze-choice", { ...gap, choices: ["reis", "rust"] }),
    given: "rust",
    big: split(TRIP).filter((w) => w !== "reis"),
    sentence: TRIP,
    panel: ["reis", ...split(TRIP)],
    tap: ["lange"],
  },
  {
    name: "a topic's missing word",
    e: ex("topic-cloze", { ...gap, choices: ["reis", "rust"] }),
    given: "reis",
    right: true,
    big: split(TRIP),
    sentence: TRIP,
    tap: ["door", "reis"],
  },
  {
    name: "the adjective",
    e: ex("adjective-e", {
      prompt: { text: "een ____ huis" },
      choices: ["mooi", "mooie"],
      answer: "mooi",
    }),
    given: "mooi",
    right: true,
    big: ["een", "mooi", "huis"],
    sentence: "een mooi huis",
    tap: ["huis", "mooi"],
  },
  {
    name: "Type the missing word, right",
    e: ex("cloze-typed", gap),
    given: "reis",
    right: true,
    big: split(TRIP),
    sentence: TRIP,
    tap: ["lange", "reis"],
  },
  {
    name: "Type the missing word, wrong",
    e: ex("cloze-typed", gap),
    given: "reus",
    big: split(TRIP).filter((w) => w !== "reis"),
    sentence: TRIP,
    tap: ["lange"],
  },
  {
    name: "the verb's form",
    e: ex("verb-form", { prompt: { text: "wij ____" }, answer: "liepen" }),
    given: "liepen",
    right: true,
    big: ["wij", "liepen"],
    sentence: "wij liepen",
    tap: ["wij", "liepen"],
  },
  {
    name: "the perfect tense, whose last words are English",
    e: ex("perfect", {
      prompt: { text: "Ik ____ (lezen), perfect tense" },
      answer: "heb gelezen",
    }),
    given: "heb gelezen",
    right: true,
    big: ["Ik", "heb", "gelezen", "lezen"],
    sentence: "Ik heb gelezen",
    tap: ["Ik", "gelezen"],
  },
  {
    name: "Put the words in order, right",
    e: ex("scramble", { prompt: { text: "The bike is red." }, ...bike }),
    given: "de fiets is rood",
    right: true,
    big: ["de", "fiets", "is", "rood"],
    sentence: BIKE,
    tap: ["fiets", "rood"],
  },
  {
    name: "Put the words in order, wrong",
    e: ex("scramble", { prompt: { text: "The bike is red." }, ...bike }),
    given: "fiets de is rood",
    big: ["de", "fiets", "is", "rood"],
    sentence: BIKE,
    panel: split(BIKE),
    tap: ["fiets", "is"],
  },
  {
    name: "Put what you hear in order",
    e: ex("listen-build", { prompt: { text: "", speak: BIKE }, ...bike }),
    given: "de fiets is rood",
    right: true,
    big: ["de", "fiets", "is", "rood"],
    sentence: BIKE,
    tap: ["is"],
  },
  {
    name: "Write what you hear, right",
    e: ex("dictation", { prompt: { text: "", speak: BIKE }, answer: BIKE }),
    given: "de fiets is rood",
    right: true,
    big: ["de", "fiets", "is", "rood"],
    sentence: BIKE,
    tap: ["fiets"],
  },
  {
    name: "Write it in Dutch, right",
    e: ex("write", { prompt: { text: "the journey" }, answer: "de reis" }),
    given: "de reis",
    right: true,
    big: ["de", "reis"],
    sentence: "de reis",
    tap: ["reis"],
  },
  {
    name: "Say this sentence",
    e: ex("say", { prompt: { text: BIKE, sentence: BIKE }, answer: BIKE }),
    given: "de fiets is",
    big: split(BIKE),
    sentence: BIKE,
    panel: split(BIKE),
    tap: ["is"],
  },
  {
    name: "your own sentence, right",
    e: own,
    given: "Mijn reis was lang.",
    right: true,
    big: ["Mijn", "reis", "was", "lang", "de", "reis"],
    sentence: "Mijn reis was lang.",
    tap: ["was"],
  },
  {
    name: "your own sentence, put right",
    e: own,
    given: "Mijn reis is lang geweest.",
    better: "Mijn reis was lang.",
    big: ["de", "reis"],
    sentence: "de reis",
    panel: ["Mijn", "reis", "was", "lang"],
    tap: ["de"],
  },
  {
    name: "Choose the correct sentence, right",
    e: separable,
    given: "Bel mij op.",
    right: true,
    big: ["opbellen", "Bel", "mij", "op"],
    sentence: "Bel mij op.",
    tap: ["mij"],
  },
  {
    name: "Choose the Dutch word, right",
    e: ex("word-choice", {
      prompt: { text: "journey" },
      choices: ["reis", "rust"],
      answer: "reis",
    }),
    given: "reis",
    right: true,
    big: ["reis"],
    sentence: "reis",
    tap: ["reis"],
  },
  {
    name: "de or het",
    e: ex("gender", { prompt: { text: "reis" }, choices: ["de", "het"], answer: "de" }),
    given: "de",
    right: true,
    big: ["reis"],
    sentence: "de reis",
    tap: ["reis"],
  },
  {
    name: "Choose the meaning",
    e: ex("meaning-choice", { prompt: { text: "de reis" }, choices: ["a", "b"], answer: "a" }),
    given: "a",
    right: true,
    big: ["de", "reis"],
    sentence: "de reis",
    tap: ["reis"],
  },
];

const said = (el: Element) => el.getAttribute("aria-label") ?? el.textContent;
const openable = (root: string) => [...document.querySelectorAll(`${root} [data-word]`)];
const same = (a: (string | null)[], b: string[]) => expect([...a].sort()).toEqual([...b].sort());

/** Asks the question, gives the answer as a learner does, and shows the result. */
function answer(c: Case, computer: boolean, onWord = vi.fn()) {
  const p = { exercise: c.e, computer, onWord };
  const view = render(<Lesson {...p} />);
  expect(openable("body"), "before the answer no word opens").toEqual([]);
  const field = document.querySelector<HTMLInputElement>("input, textarea");
  if (field) fireEvent.change(field, { target: { value: c.given } });
  for (const w of c.e.pieces ? c.given.split(" ") : [])
    fireEvent.click(
      [...document.querySelectorAll(".ex-pieces button")].find((b) =>
        new RegExp(`${w}$`).test(b.textContent),
      )!,
    );
  const feedback = { correct: !!c.right, ...(c.better ? { better: c.better } : {}) };
  view.rerender(<Lesson {...p} feedback={feedback} submitted={c.given} />);
  return { onWord, ...view };
}

describe.each([
  ["phone", false],
  ["computer", true],
])("after the answer, on a %s", (_size, computer) => {
  it.each(CASES)("$name: every word opens with its sentence", (c) => {
    const { onWord } = answer(c, computer);
    same(openable(".ex-card").map(said), c.big);
    if (c.panel) expect(openable(".k-result").map(said)).toEqual(expect.arrayContaining(c.panel));
    clock = 1000;
    for (const w of c.tap) {
      const el = openable(".ex-card").find((x) => said(x) === w)!;
      fireEvent.pointerDown(el);
      fireEvent.click(el);
      expect(onWord).toHaveBeenLastCalledWith(w, c.sentence, el);
    }
  });

  it("the words marked as wrong open too, from the panel", () => {
    const { onWord } = answer(
      CASES.find((c) => c.name.endsWith("order, wrong"))!,
      computer,
    );
    clock = 1000;
    const wrong = document.querySelector("u.ex-diff [data-word]")!;
    fireEvent.pointerDown(wrong);
    fireEvent.click(wrong);
    expect(onWord).toHaveBeenLastCalledWith("De", BIKE, wrong);
  });

  it("the right word opens where its letters are compared, and is one word", () => {
    const hear = ex("dictation", { prompt: { text: "", speak: BIKE }, answer: BIKE });
    const c = { ...CASES[0]!, e: hear, given: "de fits is rood", right: false };
    const { onWord } = answer(c, computer);
    clock = 1000;
    const word = openable(".k-result").find((x) => said(x) === "fiets")!;
    expect(word.querySelectorAll(".no, .ok")).toHaveLength(5);
    fireEvent.pointerDown(word);
    fireEvent.click(word);
    expect(onWord).toHaveBeenLastCalledWith("fiets", BIKE, word);
  });

  it("one Tab stop for a sentence, and the arrow keys go through the gap", () => {
    answer(
      CASES.find((c) => c.name === "Type the missing word, right")!,
      computer,
    );
    const words = openable(".ex-card") as HTMLElement[];
    expect(words.filter((w) => w.tabIndex === 0)).toHaveLength(1);
    act(() => words[3]!.focus());
    fireEvent.keyDown(words[3]!, { key: "ArrowRight" });
    expect(words[4]).toHaveFocus();
    expect(words[4]).toHaveTextContent("reis");
    fireEvent.keyDown(words[4]!, { key: "ArrowRight" });
    expect(words[5]).toHaveFocus();
    expect(words.filter((w) => w.tabIndex === 0)).toEqual([words[5]]);
  });

  it("one Tab stop for the tiles", () => {
    answer(
      CASES.find((c) => c.name.endsWith("order, right"))!,
      computer,
    );
    const words = openable(".ex-built") as HTMLElement[];
    expect(words.filter((w) => w.tabIndex === 0)).toEqual([words[0]]);
    act(() => words[0]!.focus());
    fireEvent.keyDown(words[0]!, { key: "ArrowRight" });
    expect(words[1]).toHaveFocus();
  });

  it("the second tap of a double tap opens nothing", () => {
    clock = 5000;
    const { onWord } = answer(CASES[0]!, computer);
    const word = openable(".ex-card")[2]!;
    clock = 5200;
    fireEvent.pointerDown(word);
    fireEvent.click(word);
    expect(onWord).not.toHaveBeenCalled();
    // A press that was down before the answer came does not count either.
    clock = 5500;
    fireEvent.pointerDown(word);
    fireEvent.click(word);
    expect(onWord).toHaveBeenCalledOnce();
  });
});

it("a word that was typed without its accent opens as the answer spells it", () => {
  const e = ex("cloze-typed", {
    prompt: { text: "Er is maar ____ brug.", sentence: "Er is maar één brug." },
    answer: "één",
  });
  const c = { ...CASES[0]!, e, given: "een", right: true };
  const { onWord } = answer(c, true);
  fireEvent.click(screen.getByRole("button", { name: "een" }));
  expect(onWord).toHaveBeenLastCalledWith("één", "Er is maar één brug.", expect.anything());
});

it("another right word opens with itself in the sentence", () => {
  const e = ex("cloze-typed", { ...gap, accept: ["tocht"] });
  const c = { ...CASES[0]!, e, given: "tocht", right: true };
  const { onWord } = answer(c, true);
  fireEvent.click(screen.getByRole("button", { name: "tocht" }));
  const now = TRIP.replace("reis", "tocht");
  expect(onWord).toHaveBeenLastCalledWith("tocht", now, expect.anything());
});

it("Space on a word of the tiles plays the sentence, as on any other word", () => {
  const onSpeak = vi.fn();
  const c = CASES.find((x) => x.name.endsWith("order, right"))!;
  const p = { exercise: c.e, computer: true, onWord: vi.fn(), onSpeak };
  const view = render(<Lesson {...p} />);
  for (const w of ["de", "fiets", "is", "rood"])
    fireEvent.click(
      [...document.querySelectorAll(".ex-pieces button")].find((b) => b.textContent.endsWith(w))!,
    );
  view.rerender(<Lesson {...p} feedback={{ correct: true }} submitted={c.given} />);
  onSpeak.mockClear();
  clock = 1000;
  const word = openable(".ex-built")[0] as HTMLElement;
  act(() => word.focus());
  fireEvent.keyDown(word, { key: " " });
  expect(onSpeak).toHaveBeenCalledWith(BIKE);
  expect(p.onWord).not.toHaveBeenCalled();
});

it("a right typed answer keeps the name its field had", () => {
  const c = CASES.find((x) => x.name === "Type the missing word, right")!;
  answer(c, true);
  const box = screen.getByRole("group", { name: "The missing word" });
  expect(box.textContent).toBe("reis");
});

it("a right answer that was written under the question keeps its name", () => {
  answer(
    CASES.find((x) => x.name === "Write what you hear, right")!,
    false,
  );
  expect(screen.getByRole("group", { name: "The Dutch sentence" })).toBeInTheDocument();
});

it("the sentence of a question has a name once its words open", () => {
  const c = CASES.find((x) => x.name === "Choose the missing word, right")!;
  const p = { exercise: c.e, computer: true, onWord: vi.fn() };
  const view = render(<Lesson {...p} />);
  expect(screen.queryByRole("group", { name: "Sentence" })).toBeNull();
  view.rerender(<Lesson {...p} feedback={{ correct: true }} submitted="reis" />);
  expect(screen.getByRole("group", { name: "Sentence" }).textContent).toBe(TRIP);
});

it.each([
  ["reis", true, "Your answer, right"],
  ["rust", false, "The right answer"],
])("a screen reader hears what became of the answer %s", (given, right, heard) => {
  const c = CASES.find((x) => x.name === "Choose the Dutch word, right")!;
  answer({ ...c, given, right, big: [] }, true);
  const choice = document.querySelector(".ex-choice--right")!;
  expect(choice.querySelector(".k-sr")?.textContent).toBe(heard);
});
