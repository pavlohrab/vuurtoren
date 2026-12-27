import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";
import { type LessonParts, LessonPartsContext } from "./exercise/Parts.js";
import { ComputerFrameContext } from "./mode.js";
import { type Said, SayResult } from "./sayResult.js";
import type { SwipeCard } from "./useSwipeCard.js";

export interface LessonFrameProps {
  /** Its accessible name. */
  label: string;
  /** The line with × and the bar, and the counts under it (LessonTop). */
  top: ReactNode;
  children: ReactNode;
  /**
   * An id of what `children` show: a card or an exercise. When it changes, the frame goes back to
   * its top. It stays the same while an answer or a result sheet comes to the same content.
   */
  contentKey?: string | number;
  /** The bar that stays at the bottom (PinnedBar). */
  bottom?: ReactNode;
  /** The result (ResultSheet). It takes the bar's place while it shows. */
  sheet?: ReactNode;
  /**
   * Where the content stands: a task starts 228 px under the frame's top on every kind of
   * exercise, and Review's card stands in the middle of the room. There a finger moves the card
   * and never the page, unless the card is longer than the room: then it scrolls up and down.
   */
  place?: "task" | "center";
  /**
   * With `place="center"`: the answer is in. The card keeps the top that its question had and
   * grows down; it moves up only as far as it must to end above the bar.
   */
  held?: boolean;
  /**
   * The question stands large on a sheet, and the answers under its line. For a frame that holds an
   * ExerciseCard or Review's card, or is about to. With `place="center"` the card stays at one
   * height on a computer and the sheet grows with a long one, and a phone has no sheet.
   */
  parts?: boolean;
  /**
   * What stands in it is the end, with a `PhoneSheet` of its own: on a phone the frame's top is one
   * paper with it.
   */
  end?: boolean;
  /** Review's `useSwipeCard(…).handlers`: a swipe can start anywhere on the frame. */
  swipe?: SwipeCard["handlers"];
  onLeave: () => void;
}

/** The result is said once the focus is on Continue, which would cut it off. */
const SAY_AFTER = 100;
/** Then the region is empty again, so the page holds the result once, in the sheet. */
const SAID_AFTER = 1100;

/**
 * The frame of a lesson and of Review: the whole window, with nothing else on it.
 * The content scrolls between the window's top and the bar, so the bar covers no part of it at
 * any text size. Esc leaves, unless something over the frame took the key: a sheet, a dialog
 * and a menu each close at Esc and prevent its default.
 */
export function LessonFrame(p: LessonFrameProps) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented && !e.repeat && !e.isComposing) p.onLeave();
  });
  useEffect(() => {
    // The window hears the key last, after every layer over the frame.
    const listen = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  // The region stands before there is a result: some screen readers say nothing when a region
  // comes onto the page together with its text. Written past React, which has nothing to redraw.
  const region = useRef<HTMLDivElement>(null);
  const say = useCallback((said: Said) => {
    const write = (parts: Said) =>
      region.current?.replaceChildren(
        ...(typeof parts === "string" ? [parts] : parts).map((part) => {
          if (typeof part === "string") return part;
          const dutch = document.createElement("span");
          dutch.lang = "nl";
          dutch.textContent = part.nl;
          return dutch;
        }),
      );
    const timers = [
      setTimeout(() => write(said), SAY_AFTER),
      setTimeout(() => write([]), SAID_AFTER),
    ];
    return () => {
      timers.forEach(clearTimeout);
      write([]);
    };
  }, []);
  const computer = useContext(ComputerFrameContext);
  const centered = p.place === "center";
  const parts = computer && !!p.parts;
  const phoneEnd = !computer && !!p.end;
  const phoneSheet = !computer && !!p.parts && !centered && !phoneEnd;
  const layout: LessonParts | null = parts ? "computer" : phoneSheet ? "phone" : null;
  const held = centered && !!p.held;
  const scroll = useRef<HTMLDivElement>(null);
  const middle = useRef<HTMLDivElement>(null);
  /** Where the question stands in the room, in px from its top. */
  const top = useRef<number | null>(null);
  // The frame stays from card to card, and so would its scroll.
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [p.contentKey]);
  useLayoutEffect(() => {
    const zone = scroll.current;
    const el = middle.current;
    const room = el?.parentElement;
    if (!centered || !zone || !el || !room) return;
    const place = () => {
      el.style.marginTop = "";
      if (parts) {
        // On the sheet every card starts at the same height, with its answer too.
        top.current = null;
      } else if (held) {
        // The room is as high as the card at least, so what is left is never under 0.
        const left = room.clientHeight - el.offsetHeight;
        el.style.marginTop = `${Math.min(top.current ?? left / 2, left)}px`;
      } else top.current = el.getBoundingClientRect().top - room.getBoundingClientRect().top;
      zone.toggleAttribute("data-long", zone.scrollHeight > zone.clientHeight);
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(place);
    for (const n of [zone, room, el]) ro.observe(n);
    return () => ro.disconnect();
  }, [centered, held, parts]);
  return (
    <section
      className="k-lesson"
      aria-label={p.label}
      data-look="0.5"
      data-place={p.place ?? "task"}
      data-held={held ? "" : undefined}
      data-parts={parts ? "" : undefined}
      data-sheet={phoneSheet ? "" : undefined}
      data-end={phoneEnd ? "" : undefined}
      {...p.swipe}
    >
      <div className="k-lesson-scroll" ref={scroll}>
        <div className="k-lesson-room">
          <div className="k-lesson-column">
            <div className="k-lesson-head">{p.top}</div>
            <div className="k-lesson-body">
              <LessonPartsContext value={layout}>
                {centered ? <div ref={middle}>{p.children}</div> : p.children}
              </LessonPartsContext>
            </div>
          </div>
        </div>
      </div>
      <div className="k-sr" aria-live="polite" aria-atomic="true" ref={region} />
      <SayResult value={say}>{p.sheet ?? p.bottom}</SayResult>
    </section>
  );
}

/** The bar that stays at the bottom of the frame: Check, Show answer, Review's four answers. */
export function PinnedBar({ children }: { children: ReactNode }) {
  return <div className="k-lesson-pinned">{children}</div>;
}
