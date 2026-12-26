/** The panel after an answer, in the lesson's frame and outside it. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ExerciseCard, type ExerciseCardProps } from "../ExerciseCard.js";
import { LessonFrame } from "../LessonFrame.js";

const gracht = {
  id: "m-gracht",
  kind: "meaning-choice",
  skill: "recognition",
  key: "gracht",
  instruction: "Choose the meaning",
  prompt: { text: "de gracht" },
  choices: ["garden", "canal", "bridge"],
  answer: "canal",
} as Exercise;
const typed = {
  ...gracht,
  id: "c-gracht",
  kind: "cloze-typed",
  instruction: "Type the missing word",
  prompt: { text: "Ik woon aan de ____.", sentence: "Ik woon aan de gracht." },
  choices: undefined,
  answer: "gracht",
} as unknown as Exercise;

type Given = Partial<ExerciseCardProps> & { given: string };
const noop = () => {};

function card({ given, ...p }: Given, onFoot?: ExerciseCardProps["onFoot"]) {
  const exercise = p.exercise ?? gracht;
  return (
    <ExerciseCard
      exercise={exercise}
      submitted={given}
      feedback={{ correct: given === exercise.answer }}
      onSubmit={noop}
      onContinue={noop}
      onSpeak={noop}
      {...p}
      {...(onFoot ? { onFoot } : {})}
    />
  );
}

/** The card in the lesson's frame, with the panel in the place of the bottom bar. */
function InFrame(p: Given) {
  const [foot] = useState(() => {
    let set: (n: ReactNode) => void = noop;
    return { put: (n: ReactNode) => set(n), on: (f: typeof set) => (set = f) };
  });
  return (
    <LessonFrame label="Lesson" top={null} onLeave={noop} bottom={<Bar on={foot.on} />}>
      {card(p, foot.put)}
    </LessonFrame>
  );
}
function Bar({ on }: { on: (f: (n: ReactNode) => void) => void }) {
  const [node, setNode] = useState<ReactNode>(null);
  // The card gives its node before this one's effects run.
  on(setNode);
  return node;
}
const sheet = () => screen.getByTestId("result");

let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("what the panel holds", () => {
  it("a wrong choice: the answer in the title, and only your choice is red", () => {
    render(<InFrame given="garden" />);
    expect(within(sheet()).getByText(/^Not quite\. The answer is/)).toHaveTextContent(
      "Not quite. The answer is canal.",
    );
    const wrong = document.querySelectorAll('[data-result="wrong"]');
    expect(wrong).toHaveLength(1);
    expect(wrong[0]).toHaveTextContent("garden");
    expect(document.querySelectorAll('[data-result="right"]')).toHaveLength(1);
  });

  it("a wrong choice with a correcting line has both words in it", () => {
    const line = "de gracht is the canal. The garden is de tuin.";
    render(<InFrame given="garden" feedback={{ correct: false, line }} />);
    expect(within(sheet()).getByText(line)).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: /Play/ })).toBeNull();
  });

  it("the Dutch words of the correcting line are marked as Dutch", () => {
    const line = "de gracht is the canal. The garden is de tuin.";
    const pairOf = {
      canal: { nl: "de gracht", en: "canal" },
      garden: { nl: "de tuin", en: "garden" },
    };
    const exercise = { ...gracht, pairOf };
    render(
      <InFrame
        given="garden"
        exercise={exercise}
        onWord={noop}
        feedback={{ correct: false, line }}
      />,
    );
    const p = sheet().querySelector(".ex-line")!;
    expect(p).toHaveTextContent(line);
    expect([...p.querySelectorAll('[lang="nl"]')].map((n) => n.textContent)).toEqual([
      "de gracht",
      "de tuin",
    ]);
    // Each opens the word card, as the Dutch under a miss does.
    expect([...p.querySelectorAll("[data-word]")].map((n) => n.textContent)).toEqual([
      "de",
      "gracht",
      "de",
      "tuin",
    ]);
  });

  it("a topic's exercise: its note in the place of Where you met it, and its own line", () => {
    const exercise: Exercise = {
      ...gracht,
      fromTopic: true,
      metIn: { text: "Ze woont aan een gracht." },
      explanation: "«grachten» is the plural of «gracht» (-en).",
    };
    const back = "This exercise comes back at the end of the lesson.";
    const { rerender } = render(
      <InFrame given="garden" exercise={exercise} comesBack topicBack={back} />,
    );
    const lines = () => [...sheet().querySelectorAll(".k-result-text > p")];
    expect(sheet()).not.toHaveTextContent("Where you met it");
    expect(sheet()).toHaveTextContent(back);
    expect(sheet()).not.toHaveTextContent("This word comes back");
    expect(lines().at(-1)).toHaveTextContent("«grachten» is the plural of «gracht» (-en).");
    expect([...lines().at(-1)!.querySelectorAll('[lang="nl"]')].map((n) => n.textContent)).toEqual([
      "«grachten»",
      "«gracht»",
    ]);
    rerender(<InFrame given="canal" exercise={exercise} topicBack={back} />);
    expect(lines().at(-1)).toHaveTextContent(/^«grachten»/);
    expect(sheet()).not.toHaveTextContent("Where you met it");
  });

  it("a right answer that could not be saved after a miss says so in the panel", () => {
    render(<InFrame given="garden" saveError="The answer could not be saved." />);
    expect(within(sheet()).getByRole("alert")).toHaveTextContent("The answer could not be saved.");
  });

  it("a right answer has the tick and no second speaker", () => {
    render(<InFrame given="canal" />);
    expect(sheet()).toHaveAttribute("data-tone", "right");
    expect(sheet().querySelector(".ex-tick")).toBeInTheDocument();
    expect(within(sheet()).queryByRole("button", { name: /Play/ })).toBeNull();
  });

  it("a miss has no tick, keeps the Dutch with its speaker, and the letters that differ", () => {
    render(<InFrame exercise={typed} given="gragt" />);
    expect(sheet()).toHaveAttribute("data-tone", "wrong");
    expect(sheet().querySelector(".ex-tick")).toBeNull();
    expect(within(sheet()).getByRole("button", { name: "Play the sentence" })).toBeVisible();
    // The letters are drawn one by one, and a screen reader has the word.
    expect(within(sheet()).getByText("Answer: gracht")).toHaveClass("k-sr");
    expect(sheet().querySelector(".ex-letter-diff")).toHaveAttribute("aria-hidden", "true");
  });

  it("the tick stands still with Movement off", () => {
    render(<InFrame given="canal" motion={false} />);
    expect(sheet()).toHaveAttribute("data-motion", "off");
  });

  it("the main button says Continue after a miss too", () => {
    render(<InFrame given="garden" />);
    expect(within(sheet()).getByRole("button", { name: /^Continue/ })).toBeVisible();
  });

  it("a word that moves up again has the rung's name with its marks, and no sentence", () => {
    const up = (first: boolean) => ({ correct: true, movedUp: { rung: 2 as const, first } });
    const { rerender } = render(<InFrame given="canal" feedback={up(false)} />);
    expect(within(sheet()).getByText("Build")).toBeVisible();
    expect(sheet().querySelectorAll(".ex-rung i")).toHaveLength(3);
    expect(sheet().querySelectorAll(".ex-rung i[data-on]")).toHaveLength(2);
    expect(within(sheet()).queryByText(/moves up/)).toBeNull();
    rerender(<InFrame given="canal" feedback={up(true)} />);
    expect(sheet()).toHaveTextContent(
      "de gracht moves up to Build, so next you use it in sentences.",
    );
  });

  it("More about the topic is a row of its own after a miss, without an explanation too", () => {
    const onOpen = vi.fn();
    const topic = { title: "de and het", onOpen };
    const { rerender } = render(<InFrame given="garden" topic={topic} />);
    clock = 401;
    fireEvent.pointerDown(within(sheet()).getByRole("button", { name: "More about de and het" }));
    fireEvent.click(within(sheet()).getByRole("button", { name: "More about de and het" }));
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<InFrame given="canal" topic={topic} />);
    expect(within(sheet()).queryByRole("button", { name: /More about/ })).toBeNull();
  });

  it("Where you met it has the title of the text, when there is one", () => {
    const text = "Ze woont aan een gracht.";
    const metIn = { text, title: "Een dag in Utrecht" };
    const { rerender } = render(<InFrame given="canal" exercise={{ ...gracht, metIn }} />);
    const line = () => sheet().querySelector(".ex-metin")!;
    expect(line()).toHaveTextContent(`Where you met it: ${text} Een dag in Utrecht`);
    expect(within(sheet()).getByText("Een dag in Utrecht")).toHaveAttribute("lang", "nl");
    rerender(<InFrame given="canal" exercise={{ ...gracht, metIn: { text } }} />);
    expect(line()).toHaveTextContent(new RegExp(`${text}$`));
  });

  it("the words of Where you met it open the word card, after a right answer too", () => {
    const onWord = vi.fn();
    const met = "Ze woont aan een gracht.";
    render(
      <InFrame given="canal" onWord={onWord} exercise={{ ...gracht, metIn: { text: met } }} />,
    );
    clock = 500;
    const word = within(sheet()).getByRole("button", { name: "gracht" });
    fireEvent.pointerDown(word);
    fireEvent.click(word);
    expect(onWord).toHaveBeenCalledWith("gracht", met, word);
  });
});

describe("the panel's place and its presses", () => {
  it("in a lesson the last tile placed with the keyboard gives the focus to Check in the bar", () => {
    const tiles = {
      ...gracht,
      id: "t1",
      kind: "scramble",
      choices: undefined,
      pieces: ["Zij", "reist"],
    };
    render(<InFrame given="" feedback={null} exercise={tiles as unknown as Exercise} />);
    const words = within(screen.getByRole("group", { name: "Words" }));
    fireEvent.click(words.getByRole("button", { name: "Zij" }));
    fireEvent.click(words.getByRole("button", { name: "reist" }));
    expect(screen.getByRole("button", { name: /^Check/ })).toHaveFocus();
  });

  it("in a lesson it stands beside the card's scroll, elsewhere in the card", () => {
    const { unmount } = render(<InFrame given="canal" />);
    expect(sheet().closest(".k-lesson-scroll")).toBeNull();
    unmount();
    render(card({ given: "canal" }));
    expect(sheet().closest(".ex-card")).not.toBeNull();
  });

  it("a press as it arrives does not go on", () => {
    const onContinue = vi.fn();
    render(<InFrame given="canal" onContinue={onContinue} />);
    const go = within(sheet()).getByRole("button", { name: /^Continue/ });
    const press = () => {
      fireEvent.pointerDown(go);
      fireEvent.click(go);
    };
    clock = 80;
    press();
    expect(onContinue).not.toHaveBeenCalled();
    clock = 401;
    press();
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("a held Enter does not press Continue", () => {
    render(<InFrame given="canal" />);
    const go = within(sheet()).getByRole("button", { name: /^Continue/ });
    expect(fireEvent.keyDown(go, { key: "Enter", repeat: true })).toBe(false);
  });

  describe("a key as the panel arrives", () => {
    const go = () => within(sheet()).getByRole("button", { name: /^Continue/ });
    const key = (at: Element, k: string, repeat = false) =>
      fireEvent.keyDown(at, { key: k, repeat });

    it.each([true, false])("Enter goes on only after 400 ms (keys for answers: %s)", (keys) => {
      const onContinue = vi.fn();
      render(<InFrame given="garden" onContinue={onContinue} keys={keys} />);
      for (clock of [0, 80, 400]) {
        // False: the browser does not press the button either.
        expect(key(go(), "Enter")).toBe(false);
        if (keys) key(document.body, "Enter");
      }
      expect(onContinue).not.toHaveBeenCalled();
      clock = 401;
      // Without the keys the browser presses the button that has the focus.
      expect(key(go(), "Enter")).toBe(!keys);
      expect(onContinue).toHaveBeenCalledTimes(keys ? 1 : 0);
    });

    it.each(["Enter", " "])("Continue reached with Tab rests too (%j)", (k) => {
      const onSpeak = vi.fn();
      render(<InFrame given="canal" onSpeak={onSpeak} />);
      key(document.body, "Tab");
      expect(key(go(), k)).toBe(false);
      // The key is held past the rest, and then comes up: Firefox would press the button there.
      clock = 900;
      expect(key(go(), k, true)).toBe(false);
      if (k === " ") expect(fireEvent.keyUp(go(), { key: k })).toBe(false);
      expect(onSpeak).not.toHaveBeenCalled();
      expect(key(go(), k)).toBe(true);
      expect(fireEvent.keyUp(go(), { key: k })).toBe(true);
    });

    it("Space plays the Dutch at once, as it goes nowhere", () => {
      const onSpeak = vi.fn();
      render(<InFrame given="canal" onSpeak={onSpeak} />);
      key(go(), " ");
      expect(onSpeak).toHaveBeenCalledWith("de gracht");
    });

    it("the rest begins with the answer, not with the question", () => {
      const onContinue = vi.fn();
      const p = { given: "canal", onContinue };
      const { rerender } = render(<InFrame {...p} feedback={null} />);
      clock = 5000;
      rerender(<InFrame {...p} />);
      key(document.body, "Enter");
      expect(onContinue).not.toHaveBeenCalled();
      clock = 5401;
      key(document.body, "Enter");
      expect(onContinue).toHaveBeenCalledOnce();
    });
  });

  it("I said it right gives the focus to Continue, and rests again", () => {
    const say = {
      ...gracht,
      id: "say-1",
      kind: "say",
      prompt: { text: "Mag ik?", speak: "Mag ik?" },
      choices: undefined,
      answer: "Mag ik?",
    } as unknown as Exercise;
    const onContinue = vi.fn();
    const p = { given: "Mag", exercise: say, onSaidRight: noop, onContinue };
    const { rerender } = render(<InFrame {...p} feedback={{ correct: false }} />);
    clock = 1000;
    screen.getByRole("button", { name: "I said it right" }).focus();
    rerender(<InFrame {...p} feedback={{ correct: true }} />);
    expect(screen.queryByRole("button", { name: "I said it right" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Continue/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(onContinue).not.toHaveBeenCalled();
    clock = 1401;
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("a screen reader hears it once, with the answer", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<InFrame exercise={typed} given="brug" />);
    expect(sheet()).not.toHaveAttribute("role");
    expect(sheet()).not.toHaveAttribute("aria-live");
    act(() => void vi.advanceTimersByTime(150));
    const said = [...document.querySelectorAll('[aria-live="polite"]')].map((n) => n.textContent);
    expect(said).toEqual(["Not quite. Ik woon aan de gracht."]);
  });

  it("a screen reader hears the note too, after a right answer and after a miss", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const note = "Also right. The word here was de.";
    const heard = () => document.querySelector('[aria-live="polite"]')!.textContent;
    const { unmount } = render(<InFrame given="canal" feedback={{ correct: true, note }} />);
    act(() => void vi.advanceTimersByTime(150));
    expect(heard()).toMatch(/^[\w ]+\. Also right\. The word here was de\.$/);
    unmount();
    render(<InFrame given="garden" feedback={{ correct: false, note: "Heard: tuin" }} />);
    act(() => void vi.advanceTimersByTime(150));
    expect(heard()).toBe("Not quite. The answer is canal. Heard: tuin");
  });

  it("outside a lesson the panel itself is read", () => {
    render(card({ given: "garden" }));
    expect(screen.getAllByRole("status")).toEqual([sheet()]);
  });
});

describe("the sparks of a right answer (G13)", () => {
  const sparks = () => document.querySelectorAll(".ex-sparks i");

  it("five leave the tick in the chosen answer, and none leaves Continue", () => {
    render(<InFrame given="canal" />);
    expect(sparks()).toHaveLength(5);
    const chosen = document.querySelector('[data-result="right"]')!;
    expect(chosen.querySelector(".ex-mark + .ex-sparks")).toBeInTheDocument();
    expect(sheet().querySelector(".ex-sparks")).toBeNull();
  });

  it("a miss has none, on the right answer neither", () => {
    render(<InFrame given="garden" />);
    expect(sparks()).toHaveLength(0);
  });

  it("with Movement off there are none", () => {
    render(<InFrame given="canal" motion={false} />);
    expect(sparks()).toHaveLength(0);
  });

  it("an answer that was typed has the round tick only", () => {
    render(<InFrame exercise={typed} given="gracht" />);
    expect(sheet().querySelector(".ex-tick")).toBeInTheDocument();
    expect(sparks()).toHaveLength(0);
  });
});

describe("what the lesson's frame says", () => {
  const said = () => {
    act(() => void vi.advanceTimersByTime(200));
    return document.querySelector("[aria-live].k-sr")!;
  };
  const dutch = (el: Element) => [...el.querySelectorAll('[lang="nl"]')].map((n) => n.textContent);

  it("marks the Dutch of a missed typed word", () => {
    vi.useFakeTimers();
    render(<InFrame exercise={typed} given="tuin" />);
    const region = said();
    expect(region.textContent).toBe("Not quite. Ik woon aan de gracht.");
    expect(dutch(region)).toEqual(["Ik woon aan de gracht."]);
  });

  it("marks the Dutch answer in the title of a choice", () => {
    vi.useFakeTimers();
    const exercise = { ...gracht, id: "g1", kind: "word-choice", answer: "gracht" } as Exercise;
    render(<InFrame exercise={{ ...exercise, choices: ["tuin", "gracht"] }} given="tuin" />);
    const region = said();
    expect(region.textContent).toBe("Not quite. The answer is gracht.");
    expect(dutch(region)).toEqual(["gracht"]);
  });

  it("leaves out your own sentence when it is wrong and not put right", () => {
    vi.useFakeTimers();
    const exercise = {
      ...gracht,
      id: "u1",
      kind: "use",
      prompt: { text: "reis" },
      choices: undefined,
      answer: "reis",
    } as unknown as Exercise;
    render(
      <InFrame exercise={exercise} given="Ik vind reis mooi." feedback={{ correct: false }} />,
    );
    expect(said().textContent).toBe("Not quite");
  });
});

it("a wrong word order: the sentence so far says nothing more once it is answered", () => {
  const tiles = {
    ...gracht,
    id: "t1",
    kind: "scramble",
    prompt: { text: "I call him." },
    choices: undefined,
    pieces: ["hem.", "Ik", "bel"],
    answer: "Ik bel hem.",
  } as unknown as Exercise;
  const props = { exercise: tiles, onSubmit: noop, onContinue: noop, motion: false };
  const { rerender } = render(<ExerciseCard {...props} feedback={null} />);
  const built = screen.getByRole("group", { name: "Your sentence" });
  expect(built).toHaveAttribute("aria-live", "polite");
  rerender(<ExerciseCard {...props} feedback={{ correct: false }} />);
  expect(built).toHaveAttribute("aria-live", "off");
});
