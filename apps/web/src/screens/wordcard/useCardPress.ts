/** What the buttons at the foot of a word card do, with the presses that are not meant left out. */
import { useLayoutEffect, useRef } from "react";
import type { CardAct } from "@app/ui";
import type { useWordActions } from "../useWordActions.js";

/** A second press this soon after the first is the end of a double tap. */
const DOUBLE_TAP_MS = 300;
/** A press this soon after Undo went was meant for Undo, not for the button in its place. */
const LATE_UNDO_MS = 500;

export function useCardPress(
  does: ReturnType<ReturnType<typeof useWordActions>["props"]>,
  onRetry: () => void,
) {
  const pressed = useRef(-Infinity);
  const undoWent = useRef(-Infinity);
  const canUndo = !!does.onUndo;
  useLayoutEffect(() => {
    if (!canUndo) return;
    return () => void (undoWent.current = performance.now());
  }, [canUndo]);
  /** False for the second press of a double tap. */
  const take = (): boolean => {
    const now = performance.now();
    if (now - pressed.current < DOUBLE_TAP_MS) return false;
    pressed.current = now;
    return true;
  };
  const onAct = (act: CardAct) => {
    if (!take()) return;
    if (act === "relearn" && performance.now() - undoWent.current < LATE_UNDO_MS) return;
    if (act === "retry") return onRetry();
    const run = {
      add: does.onAddToAnki,
      learn: does.onLearnNext,
      know: does.onMarkKnown,
      relearn: does.onRelearn,
      undo: does.onUndo,
      unignore: does.onReset,
      followPractice: does.onReset,
      followAnki: does.onReset,
    }[act];
    run?.();
  };
  return { take, onAct };
}
