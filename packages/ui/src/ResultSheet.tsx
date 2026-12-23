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
import { motionAttr, useMotion } from "./motion.js";
import { SayResult } from "./sayResult.js";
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
  say?: string;
  /** Its words are an alert, read at once. The frame's live region then says nothing. */
  alert?: boolean;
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
const ARRIVES = 300;

/**
 * The result of an answer, at the bottom of the frame in place of Check. It is no dialog: the
 * page stays live and it never takes the focus. A press that starts before it has arrived does
 * nothing, so a double tap on Check does not skip it. LessonFrame's live region says the title.
 */
export function ResultSheet({
  tone,
  title,
  heading,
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
  useEffect(() => (alert ? undefined : say?.(said)), [say, said, alert]);
  // How high it is with all of its words, for CSS that lets it shrink (exercise/result.css).
  const text = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sheet = text.current?.parentElement;
    const buttons = text.current?.nextElementSibling as HTMLElement | null | undefined;
    if (!sheet || !text.current || !buttons) return;
    const s = getComputedStyle(sheet);
    const edges = [s.paddingTop, s.paddingBottom, s.borderTopWidth, s.borderBottomWidth];
    const whole = edges.reduce((n, e) => n + (parseFloat(e) || 0), 0);
    sheet.style.setProperty(
      "--whole",
      `${Math.ceil(whole + text.current.scrollHeight + buttons.offsetHeight)}px`,
    );
  });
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
      <div className="k-result-text" ref={text} role={alert ? "alert" : undefined}>
        <p className="k-result-title">{heading ?? title}</p> {children}
      </div>
      <div className="k-result-actions">{actions}</div>
    </div>
  );
}
