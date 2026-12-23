import type {
  CSSProperties,
  Dispatch,
  FormEvent,
  ReactNode,
  RefObject,
  SetStateAction,
} from "react";
import type { Exercise } from "@app/core";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import { type Mode, useFoot } from "./shared.js";

interface FieldProps {
  inputRef: RefObject<HTMLInputElement | null>;
  text: string;
  setText: (text: string) => void;
  answered: boolean;
  checking: boolean;
  /** `?` gives a hint. */
  keys: boolean;
  revealHint: () => void;
}

/** The field a typed answer goes in: under the question, or in the blank of its sentence. */
export function AnswerField({
  inputRef,
  text,
  setText,
  answered,
  checking,
  keys,
  revealHint,
  form,
  className,
  style,
  state,
}: FieldProps & {
  /** The form it belongs to, when it stands outside of it. */
  form?: string;
  className?: string;
  style?: CSSProperties;
  state?: "right" | "wrong" | undefined;
}) {
  return (
    <input
      ref={inputRef}
      form={form}
      className={cn("k-input ex-input ex-dutch", className)}
      style={style}
      data-s={state}
      lang="nl"
      aria-label="Your answer"
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      value={text}
      readOnly={answered || checking}
      onChange={(ev) => setText(ev.target.value)}
      onKeyDown={(ev) => {
        if (checking) return;
        if (keys && ev.key === "?") {
          ev.preventDefault();
          revealHint();
        } else if (ev.key === "Enter" && !ev.nativeEvent.isComposing && !answered) {
          // Submit explicitly rather than relying on implicit form submission.
          ev.preventDefault();
          ev.currentTarget.form?.requestSubmit();
        }
      }}
    />
  );
}

interface TypedProps extends FieldProps {
  e: Exercise;
  onTypedSubmit: (ev: FormEvent) => void;
  hintText: string;
  blocksShown: boolean;
  /** The field stands in the sentence's blank. */
  inSentence: boolean;
}

/** The form of a typed answer, with the letters and words given as help. */
export function Typed({
  e,
  onTypedSubmit,
  hintText,
  blocksShown,
  inSentence,
  ...field
}: TypedProps) {
  return (
    <form className="ex-typed" id={`ex-form-${e.id}`} onSubmit={onTypedSubmit}>
      {hintText ? (
        <p className="ex-letters ex-dutch" lang="nl" aria-live="polite">
          {hintText}
        </p>
      ) : null}
      {blocksShown && e.prompt.blocks ? (
        <p className="ex-blocks" aria-live="polite">
          <span className="ex-blocks-k">Words you could use:</span>{" "}
          {e.prompt.blocks.map((b) => (
            <span key={b} className="ex-block ex-dutch" lang="nl">
              {b}
            </span>
          ))}
        </p>
      ) : null}
      {inSentence ? null : <AnswerField {...field} />}
    </form>
  );
}

interface AnswerFootProps {
  e: Exercise;
  mode: Mode;
  nextTile: () => void;
  revealHint: () => void;
  lastStep: boolean;
  hintLabel: string;
  blocksShown: boolean;
  starterUsed: boolean;
  setBlocksShown: (on: boolean) => void;
  setStarterUsed: (on: boolean) => void;
  setHints: Dispatch<SetStateAction<number>>;
  setText: (text: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  picked: number[];
  submit: (answer: string) => void;
  scrambleAnswer: () => string;
  checking: boolean;
  text: string;
  onFoot: ((foot: ReactNode) => void) | undefined;
}

/** Hint and Check, under tiles or a typed answer: in a lesson in the bottom bar. */
export function AnswerFoot({
  e,
  mode,
  nextTile,
  revealHint,
  lastStep,
  hintLabel,
  blocksShown,
  starterUsed,
  setBlocksShown,
  setStarterUsed,
  setHints,
  setText,
  inputRef,
  picked,
  submit,
  scrambleAnswer,
  checking,
  text,
  onFoot,
}: AnswerFootProps) {
  return useFoot(
    onFoot,
    <div className="ex-foot ex-foot--answer">
      {mode === "scramble" ? (
        <Button
          variant="secondary"
          className="ex-hint-btn"
          onClick={nextTile}
          aria-label="Place the next word"
        >
          Hint <kbd className="ex-key">?</kbd>
        </Button>
      ) : e.kind !== "use" ? (
        <Button
          variant="secondary"
          className="ex-hint-btn"
          onClick={revealHint}
          aria-label={lastStep ? "Show the answer" : "Reveal a letter"}
        >
          {hintLabel} <kbd className="ex-key">?</kbd>
        </Button>
      ) : e.prompt.blocks && !blocksShown && !starterUsed ? (
        // The lighter help first: a few words to build with. It counts as help.
        <Button
          variant="secondary"
          className="ex-hint-btn"
          onClick={() => {
            setBlocksShown(true);
            setHints((h) => Math.max(h, 1));
            inputRef.current?.focus();
          }}
        >
          Give me some words
        </Button>
      ) : e.prompt.starter && !starterUsed ? (
        // A step before writing alone: the start of a sentence to finish. Taking it counts as
        // help, so the answer counts less than one written alone.
        <Button
          variant="secondary"
          className="ex-hint-btn"
          onClick={() => {
            setText(`${e.prompt.starter} `);
            setStarterUsed(true);
            setHints((h) => h + 1);
            inputRef.current?.focus();
          }}
        >
          Help me start
        </Button>
      ) : null}
      {mode === "scramble" ? (
        // On a computer the band says how the tiles work.
        <p className="ex-foot-keys k-keyhint">
          Click a tile or press its number. <kbd className="ex-key">⌫</kbd> takes one back.
        </p>
      ) : null}
      {mode === "scramble" ? (
        <Button
          variant="primary"
          className="ex-check"
          disabled={picked.length === 0}
          onClick={() => submit(scrambleAnswer())}
        >
          Check{" "}
          <kbd className="ex-key" aria-hidden>
            Enter
          </kbd>
        </Button>
      ) : (
        <Button
          variant="primary"
          className="ex-check"
          type="submit"
          form={`ex-form-${e.id}`}
          disabled={checking || !text.trim()}
        >
          {checking ? <span role="status">Checking your sentence…</span> : "Check"}{" "}
          <kbd className="ex-key" aria-hidden>
            Enter
          </kbd>
        </Button>
      )}
    </div>,
  );
}
