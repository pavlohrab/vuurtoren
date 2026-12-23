import { Undo2 } from "lucide-react";
import type { RefObject } from "react";
import type { Exercise } from "@app/core";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { SpeakButton } from "./shared.js";

interface MeetProps {
  e: Exercise;
  saying: boolean;
  missed: boolean;
  cardRef: RefObject<HTMLElement | null>;
  onSpeak: ExerciseCardProps["onSpeak"];
  known: ExerciseCardProps["known"];
  checking: boolean;
  /** The button that was pressed: the focus goes back to it when saving failed. */
  pressed: RefObject<HTMLButtonElement | null>;
  onKnown: ExerciseCardProps["onKnown"];
  onContinue: () => void;
}

/** A new word's card. */
export function Meet({
  e,
  saying,
  missed,
  cardRef,
  onSpeak,
  known,
  checking,
  pressed,
  onKnown,
  onContinue,
}: MeetProps) {
  return (
    <section
      className={cn("ex-card", saying && "ex-card--saying", missed && "ex-card--missed")}
      aria-label="Exercise"
      ref={cardRef}
    >
      <h2 className="ex-ask ex-tag">{e.instruction}</h2>
      <div className="ex-meet">
        <p className="ex-prompt-row">
          {onSpeak ? (
            <SpeakButton onClick={() => onSpeak(e.prompt.text)} word={e.prompt.text} />
          ) : null}
          <span className="ex-meet-word ex-dutch" lang="nl">
            {e.prompt.text}
          </span>
        </p>
        {e.prompt.hint ? <p className="ex-meet-meaning">{e.prompt.hint}</p> : null}
        {e.prompt.sentence ? (
          <p className="ex-dutch ex-meet-sentence" lang="nl">
            {e.prompt.sentence}
          </p>
        ) : null}
        {e.prompt.translation ? <p className="ex-en">{e.prompt.translation}</p> : null}
      </div>
      <div className={cn("ex-foot ex-foot--meet", known && "ex-foot--known")}>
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
    </section>
  );
}
