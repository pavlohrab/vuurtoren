import {
  type CSSProperties,
  type Dispatch,
  type FormEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useLayoutEffect,
  useRef,
} from "react";
import type { Exercise } from "@app/core";
import { ArrowRight } from "lucide-react";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import { type Mode, useFoot } from "./shared.js";

interface FieldProps {
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  text: string;
  setText: (text: string) => void;
  answered: boolean;
  checking: boolean;
  /** The answer is being saved. */
  saving: boolean;
  /** The elements that say what to type: the task, the question and the hint. */
  describedBy?: string | undefined;
  /** The right answer as words that open their card: they take the field's place. */
  words?: ReactNode;
}

/** The field's class where it stands on the sheet by itself. */
export const SHEET_FIELD = "ex-sheet-field";

/**
 * Makes a field in a blank or on the sheet as wide as the letters in it (--typed). `ch` is the width
 * of a zero, so a word with an m or a w was cut off. In em, so it follows the text size.
 */
export function fitBlank(field: HTMLInputElement | HTMLTextAreaElement | null) {
  if (!field) return;
  const fit = () => {
    const css = getComputedStyle(field);
    field.style.width = "0";
    const all = field.scrollWidth;
    const text = all - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
    field.style.width = "";
    // Nothing is laid out, so there is nothing to measure.
    if (!all) return;
    field.style.setProperty("--typed", `calc(${text / parseFloat(css.fontSize)}em + 0.5ch)`);
  };
  fit();
  if (document.fonts?.status === "loading") void document.fonts.ready.then(fit);
}

/** The field a typed answer goes in: under the question, or in the blank of its sentence. */
export function AnswerField({
  inputRef,
  text,
  setText,
  answered,
  checking,
  saving,
  form,
  className,
  style,
  state,
  tall = false,
  long = false,
  mid = false,
  label = "Your answer",
  describedBy,
  words,
}: FieldProps & {
  /** Room for a whole sentence. Enter still checks. */
  tall?: boolean;
  /** A long sentence stands smaller on the sheet. */
  long?: boolean;
  /** The same in a narrow lesson only. */
  mid?: boolean;
  /** What goes there, for a screen reader. */
  label?: string;
  /** The form it belongs to, when it stands outside of it. */
  form?: string;
  className?: string;
  style?: CSSProperties;
  state?: "right" | "wrong" | undefined;
}) {
  const Field = tall ? "textarea" : "input";
  // On the sheet a sentence's field starts as one line and grows with what is typed.
  const grows = tall && className === SHEET_FIELD;
  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!grows || !field) return;
    const fit = () => {
      field.style.height = "0";
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    };
    fit();
    void document.fonts?.ready.then(fit);
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [grows, text, inputRef]);
  useLayoutEffect(() => {
    if (!tall) fitBlank(inputRef.current);
  }, [tall, text, inputRef]);
  const measured = useRef({ css: "", height: "" });
  const box = useRef<HTMLSpanElement>(null);
  // The words take the place of the field to the pixel, so its last size goes to their box.
  useLayoutEffect(() => {
    const field = inputRef.current;
    if (field) measured.current = { css: field.style.cssText, height: `${field.offsetHeight}px` };
  });
  const said = !!words;
  useLayoutEffect(() => {
    const el = box.current;
    if (!said || !el) return;
    el.style.cssText = measured.current.css;
    if (!tall || measured.current.height === "0px") return;
    el.style.height = measured.current.height;
    const free = () => (el.style.height = "");
    window.addEventListener("resize", free);
    return () => window.removeEventListener("resize", free);
  }, [said, tall]);
  if (said)
    return (
      <span
        ref={box}
        className={cn("k-input ex-input ex-dutch ex-said", tall && "ex-input--tall", className)}
        data-s={state}
        data-long={long || undefined}
        data-mid={mid || undefined}
        lang="nl"
        role="group"
        aria-label={label}
      >
        <span>{words}</span>
      </span>
    );
  return (
    <Field
      ref={inputRef as never}
      form={form}
      className={cn("k-input ex-input ex-dutch", tall && "ex-input--tall", className)}
      style={style}
      data-s={state}
      data-long={long || undefined}
      data-mid={mid || undefined}
      lang="nl"
      aria-label={label}
      aria-describedby={describedBy}
      {...(grows ? { rows: 1 } : {})}
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      value={text}
      readOnly={answered || checking || saving}
      // A pasted line break is a space: the answer is one line.
      onChange={(ev) => setText(ev.target.value.replace(/\n+/g, " "))}
      onKeyDown={(ev) => {
        if (checking) return;
        if (ev.key === "Enter" && !ev.nativeEvent.isComposing && !answered) {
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
  /** The field stands in the question: in the sentence's blank, or on a computer's sheet. */
  inQuestion: boolean;
}

/** The form of a typed answer, with the letters and words given as help. */
export function Typed({
  e,
  onTypedSubmit,
  hintText,
  blocksShown,
  inQuestion,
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
      {inQuestion ? null : (
        <AnswerField
          {...field}
          tall={e.kind === "dictation" || e.kind === "use"}
          {...(e.kind === "dictation" ? { label: "The Dutch sentence" } : {})}
        />
      )}
    </form>
  );
}

interface HelpLinkProps {
  e: Exercise;
  mode: Mode;
  nextTile: () => void;
  revealHint: () => void;
  lastStep: boolean;
  blocksShown: boolean;
  starterUsed: boolean;
  setBlocksShown: (on: boolean) => void;
  setStarterUsed: (on: boolean) => void;
  setHints: Dispatch<SetStateAction<number>>;
  setText: (text: string) => void;
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  saving: boolean;
}

/** The help a kind has, as a link under its answer: a hint, or words to start a sentence with. */
export function HelpLink({
  e,
  mode,
  nextTile,
  revealHint,
  lastStep,
  blocksShown,
  starterUsed,
  setBlocksShown,
  setStarterUsed,
  setHints,
  setText,
  inputRef,
  saving,
}: HelpLinkProps) {
  const link = (label: string, onClick: () => void, key?: string) => (
    <button type="button" className="k-link k-link--sm ex-help" onClick={() => saving || onClick()}>
      {label}
      <ArrowRight size={14} aria-hidden />
      {key ? (
        <kbd className="ex-key" aria-hidden>
          {key}
        </kbd>
      ) : null}
    </button>
  );
  if (mode === "scramble") return link("Show a hint", nextTile, "?");
  if (e.kind !== "use") return link(lastStep ? "Show the answer" : "Show a hint", revealHint);
  // The lighter help first: a few words to build with. It counts as help.
  if (e.prompt.blocks && !blocksShown && !starterUsed)
    return link("Give me some words", () => {
      setBlocksShown(true);
      setHints((h) => Math.max(h, 1));
      inputRef.current?.focus();
    });
  // A step before writing alone: the start of a sentence to finish. Taking it counts as help, so
  // the answer counts less than one written alone.
  if (e.prompt.starter && !starterUsed)
    return link("Help me start", () => {
      setText(`${e.prompt.starter} `);
      setStarterUsed(true);
      setHints((h) => h + 1);
      inputRef.current?.focus();
    });
  return null;
}

interface AnswerFootProps {
  e: Exercise;
  mode: Mode;
  picked: number[];
  submit: (answer: string) => void;
  scrambleAnswer: () => string;
  checking: boolean;
  text: string;
  onFoot: ((foot: ReactNode) => void) | undefined;
  /** On a computer the hint stands before the button. */
  help?: ReactNode;
  two: boolean;
}

/** Check, under tiles or a typed answer: in a lesson in the bottom bar. */
export function AnswerFoot({
  e,
  mode,
  picked,
  submit,
  scrambleAnswer,
  checking,
  text,
  onFoot,
  help,
  two,
}: AnswerFootProps) {
  return useFoot(
    onFoot,
    <div className="ex-foot ex-foot--answer">
      {mode === "scramble" ? (
        // On a computer the band says how the tiles work.
        <p className="ex-foot-keys k-keyhint">
          Click a tile or press its number. <kbd className="ex-key">⌫</kbd> takes one back.
        </p>
      ) : null}
      {help}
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
          {!checking ? (
            "Check"
          ) : two ? (
            // The button keeps its width there. A screen reader hears the whole line.
            <span role="status">
              <span className="k-sr">Checking your sentence…</span>
              <span aria-hidden>Checking…</span>
            </span>
          ) : (
            <span role="status">Checking your sentence…</span>
          )}{" "}
          <kbd className="ex-key" aria-hidden>
            Enter
          </kbd>
        </Button>
      )}
    </div>,
  );
}
