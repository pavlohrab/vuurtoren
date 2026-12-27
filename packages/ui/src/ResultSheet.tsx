import {
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { cn } from "./cn.js";
import { GESTURE } from "./gesture.js";
import { motionAttr, useMotion } from "./motion.js";
import { type Said, SayResult } from "./sayResult.js";
import { useArmed } from "./useArmed.js";

type DivProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "title" | "children" | "onPointerDownCapture" | "onClickCapture"
>;

export interface ResultSheetProps extends DivProps {
  tone: "right" | "wrong" | "none";
  title: string;
  /** The title as it is drawn, when it has more than its words: a tick, Dutch letters. */
  heading?: ReactNode;
  /** What a screen reader hears, when it is more than the title. */
  say?: Said;
  /** Its words are an alert, read at once. The frame's live region then says nothing. */
  alert?: boolean;
  /**
   * On a computer: the title with these words under it is the first column, and the children the
   * second one.
   */
  under?: ReactNode;
  ref?: Ref<HTMLDivElement> | undefined;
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
export const ARRIVES = 300;
/** How long after it came the sheet takes no press, and Enter does not go on (ms). */
export const RESULT_RESTS = ARRIVES + GESTURE.armMs;

/**
 * The result of an answer, at the bottom of the frame in place of Check. It is no dialog: the
 * page stays live and it never takes the focus. A press that starts before it has arrived does
 * nothing, so a double tap on Check does not skip it. LessonFrame's live region says the title.
 */
export function ResultSheet({
  tone,
  title,
  heading,
  under,
  say: said = title,
  alert = false,
  children,
  actions,
  arrivedAt,
  motion,
  className,
  ...rest
}: ResultSheetProps) {
  const armed = useArmed(arrivedAt + ARRIVES);
  const moves = useMotion(motion);
  const say = useContext(SayResult);
  // By its words: a list of parts is new at every render, and would be said again.
  const words = JSON.stringify(said);
  useEffect(() => (alert ? undefined : say?.(JSON.parse(words) as Said)), [say, words, alert]);
  // Whether words are left under its edge, for the fade that shows it.
  const text = useRef<HTMLDivElement>(null);
  const markMore = () => {
    const el = text.current;
    el?.toggleAttribute("data-more", el.scrollHeight - el.clientHeight - el.scrollTop > 2);
  };
  useLayoutEffect(markMore);
  useEffect(() => {
    if (!text.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(markMore);
    ro.observe(text.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      {...rest}
      className={cn("k-result", className)}
      data-tone={tone}
      data-rm-fade=""
      {...motionAttr(moves)}
      onPointerDownCapture={armed.onPointerDownCapture}
      onClickCapture={(e) => {
        if (armed.take()) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div
        className="k-result-text"
        ref={text}
        role={alert ? "alert" : undefined}
        onScroll={markMore}
      >
        {under === undefined ? (
          <>
            <p className="k-result-title">{heading ?? title}</p> {children}
          </>
        ) : (
          <>
            <div className="k-result-head">
              <p className="k-result-title">{heading ?? title}</p>
              {under}
            </div>
            <div className="k-result-rest">{children}</div>
          </>
        )}
      </div>
      <div className="k-result-actions">{actions}</div>
    </div>
  );
}
