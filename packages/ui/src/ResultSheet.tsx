import { type ReactNode, useContext, useEffect } from "react";
import { motionAttr, useMotion } from "./motion.js";
import { SayResult } from "./sayResult.js";
import { useArmed } from "./useArmed.js";

export interface ResultSheetProps {
  tone: "right" | "wrong" | "none";
  title: string;
  children?: ReactNode;
  /** Continue and what stands beside it. They stay in view while the rest scrolls. */
  actions: ReactNode;
  /**
   * When the sheet starts to show, a `performance.now()` time. After a check by the AI or a slow
   * save that is later than the answer.
   */
  arrivedAt: number;
  /** The screen's own Movement setting; off moves as under reduced motion. */
  motion?: boolean;
}

/** It waits 100 ms and rises for 200 ms (lessonFrame.css). */
const ARRIVES = 300;

/**
 * The result of an answer, at the bottom of the frame in place of Check. It is no dialog: the
 * page stays live and it never takes the focus. A press that starts before it has arrived does
 * nothing, so a double tap on Check does not skip it. LessonFrame's live region says the title.
 */
export function ResultSheet(p: ResultSheetProps) {
  const armed = useArmed(p.arrivedAt + ARRIVES);
  const moves = useMotion(p.motion);
  const say = useContext(SayResult);
  useEffect(() => say?.(p.title), [say, p.title]);
  return (
    <div
      className="k-result"
      data-tone={p.tone}
      data-rm-fade=""
      {...motionAttr(moves)}
      onPointerDownCapture={armed.onPointerDownCapture}
      onClickCapture={(e) => {
        if (armed.take()) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="k-result-text">
        <p className="k-result-title">{p.title}</p>
        {p.children}
      </div>
      <div className="k-result-actions">{p.actions}</div>
    </div>
  );
}
