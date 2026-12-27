import type { CSSProperties } from "react";
import { choiceWords, type Exercise } from "@app/core";
import { cn } from "../cn.js";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { Mark, type Mode, SpeakButton } from "./shared.js";
import { Sparks } from "./Sparks.js";
import { WordText } from "../WordText.js";

interface ChoicesProps {
  e: Exercise;
  mode: Mode;
  choices: readonly string[];
  answered: boolean;
  submitted: ExerciseCardProps["submitted"];
  submit: (answer: string) => void;
  onSpeak: ExerciseCardProps["onSpeak"];
  say: (text: string, rate?: number) => void;
  /** What the card says now. */
  saying: string | undefined;
  motion: boolean;
  /** On a computer the answers stand beside each other under the question's line. */
  two?: boolean;
  onWord: ExerciseCardProps["onWord"];
}

/** From here on two answers stand beside each other and not four: they have more room. */
const LONG_ANSWER = 30;

/** Kinds whose answers are Dutch that stands nowhere else on the screen after a right one. */
const WHOLE: ReadonlySet<Exercise["kind"]> = new Set(["word-choice", "separable"]);

/** The answers to pick from, de or het among them. */
export function Choices({
  e,
  mode,
  choices,
  answered,
  submitted,
  submit,
  onSpeak,
  say,
  saying,
  motion,
  two = false,
  onWord,
}: ChoicesProps) {
  const said = choiceWords(e);
  const sentence = e.prompt.sentence ?? e.answer;
  const speaks = e.kind === "word-choice" && !!onSpeak;
  // The right word is also said by itself after the answer, with its article.
  const sounds = choices.find((c) => c !== e.answer && c === saying) ?? e.answer;
  return (
    <div
      className={cn("ex-choices", mode === "gender" && "ex-choices--gender")}
      {...(two
        ? {
            "data-cols": columnsOf(choices.map(said)),
            "data-speaks": speaks || undefined,
            style: { "--letters": lettersOf(choices.map(said), dutchChoice(e)) } as CSSProperties,
          }
        : {})}
      role="group"
      aria-label="Answers"
    >
      {choices.map((c, i) => {
        const state = !answered
          ? undefined
          : c === e.answer
            ? "right"
            : c === submitted
              ? "wrong"
              : "idle";
        // The right answer that is Dutch by itself is no button any more: its words are.
        const words = state === "right" && onWord && WHOLE.has(e.kind);
        const inside = (
          <>
            <kbd className="ex-key">{i + 1}</kbd>
            {words ? (
              // It is no button, which would say that it was pressed.
              <span className="k-sr">
                {c === submitted ? "Your answer, right" : "The right answer"}
              </span>
            ) : null}
            <span
              className={cn(mode === "gender" && "ex-gender", dutchChoice(e) && "ex-dutch")}
              lang={dutchChoice(e) ? "nl" : undefined}
            >
              {words ? (
                <WordText text={said(c)} onWord={(form, el) => onWord(form, sentence, el)} />
              ) : (
                said(c)
              )}
            </span>
            {state === "right" || state === "wrong" ? (
              <span className="ex-mark-place">
                <Mark right={state === "right"} />
                {motion && state === "right" && c === submitted ? <Sparks /> : null}
              </span>
            ) : null}
          </>
        );
        const choice = words ? (
          <div
            key={c}
            className={cn("ex-choice ex-choice--words", `ex-choice--${state}`)}
            data-result={state}
          >
            {inside}
          </div>
        ) : (
          <button
            key={c}
            type="button"
            className={cn("ex-choice", state && `ex-choice--${state}`)}
            data-result={state === "idle" ? undefined : state}
            disabled={answered}
            aria-pressed={answered && c === submitted ? true : undefined}
            onClick={() => submit(c)}
          >
            {inside}
          </button>
        );
        return speaks ? (
          <div key={c} className="ex-choice-with-audio">
            {choice}
            <SpeakButton
              onClick={() => say(c === e.answer ? (e.prompt.speak ?? c) : c)}
              word={c}
              quiet={saying !== undefined && c !== sounds}
            />
          </div>
        ) : (
          choice
        );
      })}
    </div>
  );
}

const columnsOf = (answers: readonly string[]): number =>
  answers.some((a) => a.length > LONG_ANSWER) ? 2 : Math.min(answers.length, 5);

/**
 * The letters that have to stay on one line: a Dutch word with its article, and else the longest word.
 * The columns get fewer where they don't fit (parts.css).
 */
const lettersOf = (answers: readonly string[], dutch: boolean): number =>
  Math.max(
    0,
    ...answers
      .flatMap((a) => (dutch && a.length <= LONG_ANSWER ? [a] : a.split(/\s+/)))
      .map((part) => part.length),
  );

/** Choices are Dutch words for the reverse and cloze exercises; English meanings otherwise. */
function dutchChoice(e: Exercise): boolean {
  return e.kind !== "meaning-choice";
}
