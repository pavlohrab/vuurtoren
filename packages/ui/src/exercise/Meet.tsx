import { Undo2 } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import type { Exercise } from "@app/core";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { Lit } from "../Lit.js";
import { type LessonParts, Parts } from "./Parts.js";
import { lettersStyle, SpeakButton, useFoot } from "./shared.js";
import { Wire } from "./Wire.js";

interface MeetProps {
  e: Exercise;
  saying: boolean;
  missed: boolean;
  cardRef: RefObject<HTMLElement | null>;
  onSpeak: ExerciseCardProps["onSpeak"];
  known: ExerciseCardProps["known"];
  checking: boolean;
  onKnown: ExerciseCardProps["onKnown"];
  onContinue: () => void;
  onFoot: ExerciseCardProps["onFoot"];
  parts: LessonParts | null;
}

/** Where the word stands in its sentence, with its article when that stands before it. */
function placeOf({ text, sentence = "", blank }: Exercise["prompt"]): [number, number][] {
  if (!blank) return [];
  const [from, to] = blank;
  const article = /^(de|het) /.exec(text)?.[0];
  const before = /(?<!\p{L})(de|het) $/iu.exec(sentence.slice(0, from))?.[0];
  return [[before && before.toLowerCase() === article ? from - before.length : from, to]];
}

/** A new word's card. On a computer a line leads from the word to its meaning. */
export function Meet({
  e,
  saying,
  missed,
  cardRef,
  onSpeak,
  known,
  checking,
  onKnown,
  onContinue,
  onFoot,
  parts,
}: MeetProps) {
  const two = parts === "computer";
  const foot = useFoot(
    onFoot,
    <MeetFoot known={known} checking={checking} onKnown={onKnown} onContinue={onContinue} />,
  );
  const word = (
    <p className="ex-prompt-row">
      {onSpeak ? <SpeakButton onClick={() => onSpeak(e.prompt.text)} word={e.prompt.text} /> : null}
      <span className="ex-meet-word ex-dutch" lang="nl" style={lettersStyle(e.prompt.text)}>
        {two ? <mark className="k-lit">{e.prompt.text}</mark> : e.prompt.text}
      </span>
    </p>
  );
  const meaning = (
    <>
      {e.prompt.hint ? <p className="ex-meet-meaning">{e.prompt.hint}</p> : null}
      {e.prompt.sentence ? (
        <p className="ex-dutch ex-meet-sentence" lang="nl">
          {two ? <Lit text={e.prompt.sentence} spans={placeOf(e.prompt)} /> : e.prompt.sentence}
        </p>
      ) : null}
      {e.prompt.translation ? <p className="ex-en">{e.prompt.translation}</p> : null}
    </>
  );
  return (
    <section
      className={cn("ex-card", saying && "ex-card--saying", missed && "ex-card--missed")}
      aria-label="Exercise"
      ref={cardRef}
    >
      <Parts
        parts={parts}
        ask={<h2 className="ex-ask">{e.instruction}</h2>}
        question={parts ? <div className="ex-meet">{word}</div> : undefined}
        answers={
          <>
            <div className="ex-meet">
              {parts ? null : word}
              {meaning}
            </div>
            {two && e.prompt.hint ? (
              <Wire from=".ex-q .k-lit" to=".ex-meet-meaning" tone="word" />
            ) : null}
            {foot}
          </>
        }
      />
    </section>
  );
}

/** "I know it" and "Got it", or the line with Undo and Continue once the word is marked known. */
function MeetFoot({
  known,
  checking,
  onKnown,
  onContinue,
}: Pick<MeetProps, "known" | "checking" | "onKnown" | "onContinue">) {
  const footRef = useRef<HTMLDivElement>(null);
  // The focus follows "I know it" to Continue, and its Undo back.
  const wasKnown = useRef(!!known);
  useEffect(() => {
    if (wasKnown.current === !!known) return;
    wasKnown.current = !!known;
    footRef.current?.querySelector<HTMLElement>(known ? ".ex-check" : ".ex-known")?.focus();
  }, [!!known]);
  // Not saved: the focus, which the button lost while it was off, goes back to it.
  const pressed = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (checking) return;
    const button = pressed.current;
    pressed.current = null;
    const at = document.activeElement;
    if (button?.isConnected && (!at || at === document.body)) button.focus();
  }, [checking]);
  return (
    <div className={cn("ex-foot ex-foot--meet", known && "ex-foot--known")} ref={footRef}>
      {/* Always here, so a screen reader hears the line when it is filled. */}
      <div className="ex-marked">
        <p role="status">
          {known ? (
            <>
              <span className="ex-marked-word">Known</span>, marked just now
            </>
          ) : null}
        </p>
        {known?.onUndo ? (
          <button
            type="button"
            className="ex-undo"
            disabled={checking}
            onClick={(ev) => {
              pressed.current = ev.currentTarget;
              known.onUndo?.();
            }}
          >
            <Undo2 size={14} aria-hidden />
            Undo
          </button>
        ) : null}
      </div>
      {onKnown && !known ? (
        <Button
          className="ex-known"
          disabled={checking}
          onClick={(ev) => {
            pressed.current = ev.currentTarget;
            onKnown();
          }}
        >
          I know it
        </Button>
      ) : null}
      <Button variant="primary" className="ex-check" disabled={checking} onClick={onContinue}>
        {known ? "Continue" : "Got it"} <kbd className="ex-key">Enter</kbd>
      </Button>
    </div>
  );
}
