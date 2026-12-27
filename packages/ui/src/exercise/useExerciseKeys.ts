import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import type { Exercise } from "@app/core";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { RESULT_RESTS } from "../ResultSheet.js";
import { type Mode, shortcutBlocked, useTabbed } from "./shared.js";

interface ExerciseKeys {
  on: boolean;
  e: Exercise;
  mode: Mode;
  answered: boolean;
  right: boolean;
  checking: boolean;
  cardRef: RefObject<HTMLElement | null>;
  onContinue: () => void;
  onSpeak: ExerciseCardProps["onSpeak"];
  onSkipSpeaking: ExerciseCardProps["onSkipSpeaking"];
  resultSpeech: string;
  text: string;
  submit: (answer: string) => void;
  choices: readonly string[];
  pieces: readonly string[];
  picked: number[];
  placeTile: (i: number) => void;
  nextTile: () => void;
  takeBack: (at: number | "last") => void;
  scrambleAnswer: () => string;
}

const stopUp = (up: KeyboardEvent) => up.preventDefault();
/** Firefox presses the button when Space comes up. */
const stopNextUp = () => window.addEventListener("keyup", stopUp, { capture: true, once: true });

const isField = (at: EventTarget | null) =>
  at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement;

/** The card's keys (ExerciseCard says which). */
export function useExerciseKeys({
  on,
  e,
  mode,
  answered,
  right,
  checking,
  cardRef,
  onContinue,
  onSpeak,
  onSkipSpeaking,
  resultSpeech,
  text,
  submit,
  choices,
  pieces,
  picked,
  placeTile,
  nextTile,
  takeBack,
  scrambleAnswer,
}: ExerciseKeys) {
  const ownsEnter = useTabbed();
  // "I said it right" makes a new result of a miss, which rests as the first one did.
  const cameAt = useRef(0);
  useLayoutEffect(() => {
    cameAt.current = performance.now();
  }, [e.id, answered, right]);
  // Keyboard: window-level so it works without focusing a control first.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const at = ev.target;
      const onResult = answered && at instanceof Element && !!at.closest(".k-result");
      const rests = answered && performance.now() <= cameAt.current + RESULT_RESTS;
      const plays = on && !!onSpeak && !!resultSpeech && !ownsEnter(ev);
      // A result that has just come is not passed, by a button that has the focus either. Space on
      // Continue may still play the Dutch.
      if (
        onResult &&
        ((ev.key === "Enter" && rests) || (ev.key === " " && !plays && (rests || ev.repeat)))
      ) {
        ev.preventDefault();
        if (ev.key === " " && rests) stopNextUp();
        return;
      }
      // A held Enter would click the button that gets the focus: Continue after an answer, and
      // after "I know it" or Undo, and the next word after one that is placed.
      if (
        ev.repeat &&
        ev.key === "Enter" &&
        (mode === "meet" || mode === "scramble" || answered) &&
        // The buttons of a new word and of the result stand under the card in a lesson.
        (cardRef.current?.contains(at as Node) ||
          (at instanceof Element && at.closest(".k-lesson-pinned, .k-result")))
      )
        ev.preventDefault();
      if (ev.repeat || !on) return;
      if (shortcutBlocked(ev, cardRef.current)) return;
      // In a lesson: a button outside its frame (a toast, the word panel) has its own keys.
      const frame = cardRef.current?.closest(".k-lesson");
      if (frame && at instanceof HTMLElement && at !== document.body && !frame.contains(at)) return;
      if (checking) return;
      if (mode === "meet") {
        if (ev.key === "Enter" && !ownsEnter(ev)) {
          ev.preventDefault();
          onContinue();
        }
        return;
      }
      if (mode === "pairs") {
        if (!/^[1-9]$/.test(ev.key)) return;
        const words = cardRef.current?.querySelectorAll<HTMLButtonElement>("[data-turn] button");
        const word = words?.[Number(ev.key) - 1];
        if (!word) return;
        ev.preventDefault();
        word.click();
        return;
      }
      const typingNow = isField(ev.target);
      // Space hears the Dutch again: the sentence after answering, the word or sentence before.
      // (A focused button keeps Space as its click. Continue gets the focus by itself after an
      // answer, so there Space still plays, unless it was reached with Tab.)
      const pressed =
        ev.target instanceof HTMLButtonElement &&
        // A tile of an answered sentence is a word, as in any other text.
        !ev.target.matches("[data-word]") &&
        (!ev.target.matches(".ex-continue") || ownsEnter(ev));
      if (ev.key === " " && !typingNow && onSpeak && !pressed) {
        const before =
          e.kind === "meaning-choice" || e.kind === "gender" || e.kind === "say"
            ? e.prompt.text
            : e.kind === "listen-build" || e.kind === "dictation"
              ? (e.prompt.speak ?? e.answer)
              : null;
        const text = answered ? resultSpeech : before;
        if (text) {
          ev.preventDefault();
          stopNextUp();
          onSpeak(text);
          return;
        }
      }
      if (mode === "say" && !answered && /^s$/i.test(ev.key) && onSkipSpeaking) {
        ev.preventDefault();
        onSkipSpeaking();
        return;
      }
      if (answered) {
        // A button or word reached with Tab handles Enter itself (its click would otherwise
        // fire a second time, or a word would open and the card move on at once). One that
        // only kept focus after a click, or went disabled, leaves Enter to Continue.
        if (ev.key === "Enter" && !ownsEnter(ev)) {
          ev.preventDefault();
          if (!rests) onContinue();
        }
        return;
      }
      // Enter checks a typed answer from anywhere, not only from the field (after Hint, say).
      if (
        (mode === "typed" || mode === "dictation") &&
        ev.key === "Enter" &&
        !isField(ev.target) &&
        !ownsEnter(ev)
      ) {
        if (text.trim()) {
          ev.preventDefault();
          submit(text.trim());
        }
        return;
      }
      const typing = isField(ev.target);
      if ((mode === "choice" || mode === "gender") && /^[1-9]$/.test(ev.key)) {
        const c = choices[Number(ev.key) - 1];
        if (c !== undefined) {
          ev.preventDefault();
          submit(c);
        }
      } else if (mode === "gender" && !typing && /^[dh]$/i.test(ev.key)) {
        ev.preventDefault();
        submit(ev.key.toLowerCase() === "d" ? "de" : "het");
      } else if (mode === "scramble") {
        if (/^[1-9]$/.test(ev.key)) {
          const i = Number(ev.key) - 1;
          if (i < pieces.length && !picked.includes(i)) {
            ev.preventDefault();
            placeTile(i);
          }
        } else if (ev.key === "?") {
          ev.preventDefault();
          nextTile();
        } else if (ev.key === "Backspace") {
          ev.preventDefault();
          takeBack("last");
        } else if (ev.key === "Enter" && picked.length > 0 && !ownsEnter(ev)) {
          ev.preventDefault();
          submit(scrambleAnswer());
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
}
