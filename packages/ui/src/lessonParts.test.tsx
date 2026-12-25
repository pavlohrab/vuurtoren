import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ExerciseCard, type ExerciseFeedback } from "./ExerciseCard.js";
import { Parts } from "./exercise/Parts.js";
import { Wire } from "./exercise/Wire.js";
import { LessonFrame } from "./LessonFrame.js";
import { ComputerFrameContext } from "./mode.js";

const word: Exercise = {
  id: "e1",
  kind: "meaning-choice",
  skill: "recognize",
  key: "gracht",
  instruction: "Choose the meaning",
  prompt: { text: "de gracht", translation: "the canal" },
  answer: "the canal",
  choices: ["the garden", "the canal", "the bridge", "the street"],
} as unknown as Exercise;
const gap = {
  ...word,
  id: "e2",
  kind: "cloze-choice",
  instruction: "Choose the missing word",
  prompt: { text: "Zij maakt een lange ____ door Europa.", translation: "She travels." },
  answer: "reis",
  choices: ["reis", "regen", "ruimte", "rust"],
} as unknown as Exercise;
const typed = { ...gap, id: "e3", kind: "cloze-typed", choices: undefined } as unknown as Exercise;
const tiles = {
  ...gap,
  id: "e4",
  kind: "scramble",
  prompt: { text: "She travels." },
  answer: "Zij reist.",
  choices: undefined,
  pieces: ["reist.", "Zij"],
} as unknown as Exercise;
const pairs = {
  ...gap,
  id: "e5",
  kind: "pairs",
  choices: undefined,
  pairs: [{ nl: "de reis", en: "the journey" }],
} as unknown as Exercise;
const meet = {
  ...word,
  id: "e6",
  kind: "meet",
  choices: undefined,
  prompt: {
    text: "de gracht",
    hint: "the canal",
    sentence: "Langs de gracht staan huizen.",
    blank: [9, 15],
    translation: "Along the canal stand houses.",
  },
} as unknown as Exercise;

const own = {
  ...word,
  id: "e16",
  kind: "use",
  instruction: "Write your own sentence",
  choices: undefined,
  prompt: { text: "de reis", hint: "the journey", starter: "Mijn reis was", blocks: ["lang"] },
  answer: "reis",
} as unknown as Exercise;
const say = {
  ...word,
  id: "e17",
  kind: "say",
  instruction: "Say this sentence",
  choices: undefined,
  prompt: { text: "Mag ik een afspraak maken?", translation: "May I make an appointment?" },
  answer: "Mag ik een afspraak maken?",
} as unknown as Exercise;

const put = vi.fn<(foot: ReactNode, result?: boolean) => void>();
function Lesson({
  e = word,
  computer = true,
  parts = true,
  feedback = null,
  submitted = null,
}: {
  e?: Exercise;
  computer?: boolean;
  parts?: boolean;
  feedback?: ExerciseFeedback | null;
  submitted?: string | null;
}) {
  return (
    <ComputerFrameContext.Provider value={computer}>
      <LessonFrame label="A lesson" top={<h1>Top</h1>} parts={parts} onLeave={() => {}}>
        <ExerciseCard
          key={e.id}
          exercise={e}
          feedback={feedback}
          submitted={submitted}
          onSubmit={() => {}}
          onContinue={() => {}}
          onSpeak={() => {}}
          onFoot={put}
        />
      </LessonFrame>
    </ComputerFrameContext.Provider>
  );
}
const card = () => screen.getByRole("region", { name: "Exercise" });
const question = () => card().querySelector<HTMLElement>(":scope > .ex-q");
const answers = () => card().querySelector<HTMLElement>(":scope > .ex-a");

describe("A lesson on a computer", () => {
  it.each([
    ["a choice", word, "de gracht", "the garden"],
    ["tiles", tiles, "Choose the missing word", "She travels."],
    ["pairs", pairs, "de reis", "the journey"],
    ["a new word", meet, "de gracht", "the canal"],
  ])("%s has its question and its answers in two parts", (_, e, asked, answer) => {
    render(<Lesson e={e} />);
    expect(card().children).toHaveLength(2);
    expect(question()).toHaveTextContent(asked);
    expect(question()).toContainElement(screen.getByRole("heading", { level: 2 }));
    expect(answers()).toHaveTextContent(answer);
    expect(question()).not.toHaveTextContent(answer);
  });

  it("the field in a sentence stays in the question", () => {
    render(<Lesson e={typed} />);
    expect(question()).toContainElement(screen.getByRole("textbox"));
  });

  it("the field stands on the sheet, and what it is about under the line describes it", () => {
    const write = { ...typed, id: "e12", kind: "write", prompt: { text: "the journey" } };
    const hear = { ...typed, id: "e13", kind: "dictation", prompt: { text: "", speak: "de reis" } };
    const two = { ...typed, id: "e14", prompt: { text: "Zij ____ naar huis ____." } };
    const { rerender } = render(<Lesson e={typed} />);
    const field = () => screen.getByRole("textbox");
    expect(answers()).toHaveTextContent("She travels.");
    expect(field()).toHaveAccessibleDescription("She travels.");
    rerender(<Lesson e={write as unknown as Exercise} />);
    expect(question()).toContainElement(field());
    expect(question()).not.toHaveTextContent("the journey");
    expect(field()).toHaveAccessibleDescription("the journey");
    for (const e of [hear, two] as unknown as Exercise[]) {
      rerender(<Lesson e={e} />);
      expect(question()).toContainElement(field());
      expect(field()).not.toHaveAttribute("aria-describedby");
    }
  });

  it("your own sentence is written on the sheet, with its word and the helps under the line", () => {
    const foot = () => render(<>{put.mock.lastCall![0]}</>);
    const { rerender } = render(<Lesson e={own} />);
    const field = screen.getByRole("textbox", { name: "Your answer" });
    expect(question()).toContainElement(field);
    expect(question()).not.toHaveTextContent("de reis");
    expect(answers()).toHaveTextContent("de reis");
    expect(field).toHaveAccessibleDescription("de reis the journey");
    expect(answers()).toContainElement(screen.getByRole("button", { name: "Play de reis" }));
    let bar = foot();
    fireEvent.click(bar.getByRole("button", { name: "Give me some words" }));
    bar.unmount();
    expect(answers()).toHaveTextContent("Words you could use: lang");
    bar = foot();
    fireEvent.click(bar.getByRole("button", { name: "Help me start" }));
    bar.unmount();
    expect(field).toHaveValue("Mijn reis was ");
    expect(card().querySelector(".ex-letters")).toBeNull();
    // A sentence that can be better is still the learner's own, and is not colored as a mistake.
    rerender(<Lesson e={own} feedback={{ correct: false }} submitted="Mijn reis was" />);
    expect(field).not.toHaveAttribute("data-s");
    rerender(<Lesson e={own} feedback={{ correct: true }} submitted="Mijn reis was" />);
    expect(field).toHaveAttribute("data-s", "right");
  });

  it("the sentence to say stands on the sheet with its speaker, and its English under the line", () => {
    render(<Lesson e={say} />);
    expect(question()).toHaveTextContent("Mag ik een afspraak maken?");
    expect(question()).toContainElement(screen.getByRole("button", { name: "Play the sentence" }));
    expect(question()).not.toHaveTextContent("May I make");
    expect(answers()).toHaveTextContent("May I make an appointment?");
  });

  it("the Dutch words of the pairs stand on the sheet and their meanings under the line", () => {
    const e = {
      ...pairs,
      id: "e18",
      pairs: [...pairs.pairs!, { nl: "de brug", en: "the bridge" }],
    } as Exercise;
    render(<Lesson e={e} />);
    const dutch = screen.getByRole("group", { name: "Dutch" });
    const meanings = screen.getByRole("group", { name: "Meanings" });
    expect(question()).toContainElement(dutch);
    expect(answers()).toContainElement(meanings);
    expect(answers()).toHaveTextContent("This warm-up is not counted.");
    // The number keys go to the row that has its numbers.
    expect(dutch).toHaveAttribute("data-turn");
    fireEvent.keyDown(document.body, { key: "1" });
    expect(screen.getByRole("button", { name: "de reis" })).toHaveAttribute("aria-pressed", "true");
    expect(meanings).toHaveAttribute("data-turn");
    // A meaning can still be the first of its pair.
    fireEvent.click(screen.getByRole("button", { name: "the journey" }));
    expect(answers()!.querySelectorAll(".ex-pair-link line")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "de brug" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "the bridge" }));
    expect(screen.getByRole("button", { name: "the bridge" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "de brug" }));
    expect(render(<>{put.mock.lastCall![0]}</>).container.querySelector("button")).toBeEnabled();
  });

  it("the sentence is built on the sheet from the words under the line", () => {
    const { rerender } = render(<Lesson e={tiles} />);
    const built = screen.getByRole("group", { name: "Your sentence" });
    expect(question()).toContainElement(built);
    expect(answers()).toContainElement(screen.getByRole("group", { name: "Words" }));
    fireEvent.click(screen.getByRole("button", { name: "Zij" }));
    fireEvent.keyDown(document.body, { key: "1" });
    expect(built).toHaveTextContent(/^Zijreist\.$/);
    fireEvent.click(screen.getAllByRole("button", { name: "Zij" })[0]!);
    expect(built).toHaveTextContent(/^reist\.$/);
    // The hint first takes a wrong start away, and then gives the right word.
    fireEvent.keyDown(document.body, { key: "?" });
    fireEvent.keyDown(document.body, { key: "?" });
    expect(built).toHaveTextContent(/^Zij$/);
    rerender(<Lesson e={tiles} computer={false} />);
    expect(screen.getByRole("group", { name: "Your sentence" })).toBe(built);
    expect(built).toHaveTextContent(/^Zij$/);
  });

  it("the hint stands with the button, and hearing it slowly under the line", () => {
    const hear = {
      ...tiles,
      id: "e15",
      kind: "listen-build",
      prompt: { text: "", speak: "Zij reist." },
    } as unknown as Exercise;
    render(<Lesson e={hear} />);
    expect(card().querySelector(".ex-help")).toBeNull();
    const foot = render(<>{put.mock.lastCall![0]}</>);
    expect(foot.container.querySelector(".ex-foot .ex-help")).toHaveTextContent("Show a hint");
    expect(answers()).toContainElement(screen.getByRole("button", { name: "Play slowly" }));
    expect(answers()).toContainElement(screen.getByRole("button", { name: "Play the sentence" }));
  });

  it("an answer keeps the word in its place and colors it", () => {
    const { rerender } = render(<Lesson />);
    const lit = question()!.querySelector("mark")!;
    expect(lit).toHaveTextContent("de gracht");
    rerender(<Lesson feedback={{ correct: true }} submitted="the canal" />);
    expect(question()!.querySelector("mark")).toBe(lit);
    expect(lit).toHaveAttribute("data-s", "right");
  });

  it("a line joins the question to the right answer, and never a wrong word to it", () => {
    const wire = () => card().querySelector("svg.ex-wire");
    const { rerender } = render(<Lesson />);
    expect(wire()).toBeNull();
    rerender(<Lesson feedback={{ correct: false }} submitted="the garden" />);
    expect(wire()).toHaveAttribute("aria-hidden", "true");
    rerender(<Lesson e={gap} />);
    rerender(<Lesson e={gap} feedback={{ correct: false }} submitted="rust" />);
    expect(wire()).toBeNull();
    rerender(<Lesson e={{ ...gap, id: "e8" }} />);
    rerender(<Lesson e={{ ...gap, id: "e8" }} feedback={{ correct: true }} submitted="reis" />);
    expect(wire()).not.toBeNull();
  });

  it("the line takes its two ends and its color from the kind that draws it", () => {
    render(
      <section className="ex-card">
        <Parts
          two
          ask="Task"
          question={<b className="a">de gracht</b>}
          answers={
            <>
              <p className="b">the canal</p>
              <Wire from=".a" to=".b" tone="word" />
            </>
          }
        />
      </section>,
    );
    const wire = document.querySelector("svg.ex-wire");
    expect(wire).toHaveAttribute("data-tone", "word");
    expect(wire!.querySelector("path")).toHaveAttribute("d");
  });

  it("a new word has a brown line to its meaning, and is lit in its sentence with its article", () => {
    const { rerender } = render(<Lesson e={meet} />);
    expect(answers()!.querySelector("svg.ex-wire")).toHaveAttribute("data-tone", "word");
    const lit = () => answers()!.querySelector("mark");
    expect(lit()).toHaveTextContent(/^de gracht$/);
    expect(answers()).toHaveTextContent("Langs de gracht staan huizen.");
    // Another article in the sentence is not the word's.
    const other = { ...meet.prompt, sentence: "Hij ziet een gracht.", blank: [13, 19] };
    rerender(<Lesson e={{ ...meet, id: "e10", prompt: other } as Exercise} />);
    expect(lit()).toHaveTextContent(/^gracht$/);
    rerender(<Lesson e={{ ...meet, id: "e11", prompt: { text: "ja", hint: "yes" } }} />);
    expect(lit()).toBeNull();
  });

  it("de or het: the article comes in its own place before the word", () => {
    const e = {
      ...word,
      id: "e9",
      kind: "gender",
      instruction: "de or het?",
      prompt: { text: "gesprek" },
      answer: "het",
      choices: undefined,
    } as unknown as Exercise;
    const { rerender } = render(<Lesson e={e} />);
    const place = question()!.querySelector(".ex-article");
    expect(place).toHaveTextContent("…");
    rerender(<Lesson e={e} feedback={{ correct: false }} submitted="de" />);
    expect(question()!.querySelector(".ex-article")).toBe(place);
    expect(place).toHaveTextContent("het");
  });

  it("a sentence in the right order is green on the sheet, and a missed one is not", () => {
    const { rerender } = render(<Lesson e={tiles} />);
    const built = screen.getByRole("group", { name: "Your sentence" });
    fireEvent.click(screen.getByRole("button", { name: "Zij" }));
    fireEvent.click(screen.getByRole("button", { name: "reist." }));
    expect(built).not.toHaveAttribute("data-s");
    rerender(<Lesson e={tiles} feedback={{ correct: false }} submitted="reist. Zij" />);
    expect(built).not.toHaveAttribute("data-s");
    rerender(<Lesson e={tiles} feedback={{ correct: true }} submitted="Zij reist." />);
    expect(built).toHaveAttribute("data-s", "right");
  });

  it("your own sentence has one size from its first letter", () => {
    render(<Lesson e={own} />);
    expect(screen.getByRole("textbox")).toHaveAttribute("data-long");
  });

  it("a middling sentence to hear is marked for a narrow lesson", () => {
    const hear = (id: string, answer: string) =>
      ({ ...typed, id, kind: "dictation", prompt: { text: "" }, answer }) as unknown as Exercise;
    const { rerender } = render(<Lesson e={hear("e20", "de reis")} />);
    expect(screen.getByRole("textbox")).not.toHaveAttribute("data-long");
    rerender(<Lesson e={hear("e21", "Zij reist morgen met haar zus naar het huis van oma.")} />);
    expect(screen.getByRole("textbox")).toHaveAttribute("data-mid");
    rerender(<Lesson e={hear("e22", "Zij reist morgen met haar zus ".repeat(3))} />);
    expect(screen.getByRole("textbox")).toHaveAttribute("data-long");
    expect(screen.getByRole("textbox")).not.toHaveAttribute("data-mid");
  });

  it("says how many answers stand beside each other", () => {
    const cols = () => screen.getByRole("group", { name: "Answers" }).dataset["cols"];
    const { rerender } = render(<Lesson />);
    expect(cols()).toBe("4");
    const long = "with a sentence that takes more than one line";
    rerender(
      <Lesson e={{ ...word, id: "e7", choices: [long, "the canal", "b", "c"] } as Exercise} />,
    );
    expect(cols()).toBe("2");
  });

  it("keeps the exercise and what is typed when the window becomes a phone's", () => {
    const { rerender } = render(<Lesson e={typed} />);
    const field = screen.getByRole("textbox");
    act(() => field.focus());
    rerender(<Lesson e={typed} computer={false} />);
    expect(screen.getByRole("textbox")).toBe(field);
    expect(field).toHaveFocus();
  });

  it.each([
    ["on a phone", { computer: false }],
    ["in a frame without parts", { parts: false }],
  ])("%s nothing stands around the question", (_, props) => {
    for (const e of [word, gap, typed, tiles, pairs, meet, own, say]) {
      const { unmount } = render(<Lesson e={e} {...props} />);
      expect(
        card().querySelector(
          ".ex-q, .ex-a, .ex-q-main, .ex-wire, .ex-article, .ex-about, mark, [data-cols], [data-row]",
        ),
      ).toBeNull();
      expect(document.querySelector("[data-parts]")).toBeNull();
      expect(screen.getByRole("heading", { level: 2 }).parentElement).toBe(card());
      unmount();
    }
  });
});
