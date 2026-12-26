/** A session's page, without the menus: a lesson's frame with the time and Hand in. */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { LessonFrame, LessonLine, useMotion } from "@app/ui";
import { useIsComputer } from "../../shell/isComputer.js";
import { useNoMenus } from "../../shell/pages.js";
import { useSheetBars } from "../../theme.js";
import { ExamClock, TimeSaid } from "./shared.js";

/** The session's own page, without the menus: a lesson's frame with the time and Hand in. */
export function SessionFrame({
  label,
  place,
  screenKey,
  share,
  onClose,
  onEsc,
  clock,
  handIn,
  onHandIn,
  checking = false,
  children,
}: {
  label: string;
  /** "Text 2 of 8". */
  place: string;
  screenKey: string;
  share: number;
  onClose: () => void;
  onEsc?: (() => void) | undefined;
  /** None after the time stopped, and where each question has its own clock. */
  clock?: { remaining: number | null; elapsed: number; minutes?: boolean } | undefined;
  /** The button at the end of the line. */
  handIn?: string | undefined;
  onHandIn?: () => void;
  /** The learner checks what they wrote or said: one long page, and no text beside it. */
  checking?: boolean;
  children: ReactNode;
}) {
  useNoMenus();
  const moves = useMotion();
  const computer = useIsComputer(false);
  // A new text starts at its top, for the keyboard and a screen reader too. A result starts at
  // its title.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const title = content.current?.querySelector<HTMLElement>("[data-title]");
    (title ?? content.current)?.focus({ preventScroll: true });
  }, [screenKey]);
  useSheetBars(useSheetOver(content, checking && !computer));
  const time = clock ? (
    <ExamClock
      remaining={clock.remaining}
      elapsed={clock.elapsed}
      minutes={!!clock.minutes && !computer}
    />
  ) : null;
  return (
    <LessonFrame
      label={label}
      contentKey={screenKey}
      end={checking}
      onLeave={() => onEsc?.()}
      top={
        <>
          <h1 className="k-sr">{label}</h1>
          <LessonLine
            close="Close"
            onClose={onClose}
            bar={label}
            share={share}
            barText={place}
            moves={moves}
          >
            <span className="exam-place">{place}</span>
            {computer ? time : null}
            {handIn ? (
              <button type="button" className="k-link k-link--sm exam-hand" onClick={onHandIn}>
                {handIn}
              </button>
            ) : null}
          </LessonLine>
          {computer || !time ? null : <div className="exam-time">{time}</div>}
          {clock && clock.remaining !== null ? <TimeSaid remaining={clock.remaining} /> : null}
        </>
      }
    >
      <div
        className="exam-screen"
        data-checking={checking || undefined}
        ref={content}
        tabIndex={-1}
        role="group"
        aria-label={place}
        // The browser scrolls a field reached by key only as far as its caret, which leaves a
        // tall one under the buttons of a computer.
        onKeyUp={(e) => {
          if (computer && e.key === "Tab" && (e.target as Element).matches("input, textarea"))
            (e.target as Element).scrollIntoView({ block: "nearest" });
        }}
      >
        {children}
      </div>
    </LessonFrame>
  );
}

/** Whether the score's sheet is still under the phone's bar: the answers under it scroll over that. */
function useSheetOver(content: RefObject<HTMLElement | null>, on: boolean): boolean {
  const [over, setOver] = useState(on);
  useLayoutEffect(() => {
    const scroller = content.current?.closest(".k-lesson-scroll");
    if (!on || !scroller) return;
    const look = () => {
      const sheet = scroller.querySelector(".k-psheet-phone");
      setOver(
        !!sheet && sheet.getBoundingClientRect().bottom > scroller.getBoundingClientRect().top,
      );
    };
    look();
    scroller.addEventListener("scroll", look, { passive: true });
    return () => scroller.removeEventListener("scroll", look);
  }, [content, on]);
  return on && over;
}
