import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ExerciseCard, ExerciseProgress } from "./ExerciseCard.js";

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
    expect(screen.queryByRole("button", { name: "Help me start" })).not.toBeInTheDocument();
    fireEvent.change(answer, { target: { value: "Wij lopen over de brug naar huis." } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ answer: "Wij lopen over de brug naar huis.", hintsUsed: 1 }),
    );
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
    fireEvent.click(screen.getByRole("button", { name: "Play “brug”" }));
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
    fireEvent.click(screen.getByRole("button", { name: "station" }));
    expect(onWord).toHaveBeenCalledWith("station", cloze.prompt.sentence, expect.any(HTMLElement));

    // A word reached with the keyboard opens on Enter, and the lesson stays.
    const lopen = screen.getByRole("button", { name: "lopen" });
    fireEvent.keyDown(document.body, { key: "Tab" });
    lopen.focus();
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
    const station = screen.getByRole("button", { name: "station" });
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
    await user.click(screen.getByRole("button", { name: "Play the Dutch word" }));
    expect(onSpeak).toHaveBeenCalledTimes(1);
    // Focus stays on the speaker; Enter is Continue, not a second click on it.
    await user.keyboard("{Enter}");
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onSpeak).toHaveBeenCalledTimes(1);
  });
});

describe("ExerciseProgress (G9, G10)", () => {
  it("the progress bar scales to its share and has no shine", () => {
    const { container } = render(<ExerciseProgress done={3} total={10} />);
    const bar = container.querySelector<HTMLElement>(".ex-progress-bar")!;
    expect(bar.style.getPropertyValue("--p")).toBe("0.3");
    expect(bar.style.width).toBe("");
    expect(container.querySelector(".ex-progress-shine")).toBeNull();
  });
});
