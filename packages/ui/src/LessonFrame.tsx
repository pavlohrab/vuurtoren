import { type ReactNode, useEffect, useEffectEvent } from "react";

export interface LessonFrameProps {
  /** Its accessible name. */
  label: string;
  /** The line with × and the bar, and the counts under it (LessonTop). */
  top: ReactNode;
  children: ReactNode;
  /** The bar that stays at the bottom (PinnedBar). */
  bottom?: ReactNode;
  /** The result (ResultSheet). It takes the bar's place while it shows. */
  sheet?: ReactNode;
  /**
   * Where the content stands: a task starts 228 px under the frame's top on every kind of
   * exercise, and Review's card stands in the middle of the room.
   */
  place?: "task" | "center";
  onLeave: () => void;
}

/**
 * The frame of a lesson and of Review (element 11): the whole window, with nothing else on it.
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
  return (
    <section
      className="k-lesson"
      aria-label={p.label}
      data-look="0.5"
      data-place={p.place ?? "task"}
    >
      <div className="k-lesson-scroll">
        <div className="k-lesson-column">
          <div className="k-lesson-head">{p.top}</div>
          <div className="k-lesson-body">{p.children}</div>
        </div>
      </div>
      {p.sheet ?? p.bottom}
    </section>
  );
}

/** The bar that stays at the bottom of the frame: Check, Show answer, Review's four answers. */
export function PinnedBar({ children }: { children: ReactNode }) {
  return <div className="k-lesson-pinned">{children}</div>;
}
