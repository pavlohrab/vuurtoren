/** What the card and its parts share: who owns a key, the speaker and comparing words. */
import { Volume2 } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { usePlayName } from "../usePlayName.js";

/** Elements that mean another layer (dialog, command palette) owns the keyboard. */
const OVERLAY = '[role="dialog"],[role="alertdialog"],[cmdk-root],[data-shortcuts-blocked]';

/**
 * True when a window-level shortcut must not fire for `ev`: it was already handled, it comes
 * from an editable element outside `scope` (e.g. the command palette's search box), or a dialog
 * or palette is open. Register shortcut listeners in the capture phase so a dialog that closes
 * on this very key press is still seen as open.
 */
export function shortcutBlocked(ev: KeyboardEvent, scope?: Element | null): boolean {
  if (ev.defaultPrevented) return true;
  const t = ev.target instanceof Element ? ev.target : null;
  if (t?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) {
    if (!scope || !scope.contains(t)) return true;
  }
  return document.querySelector(OVERLAY) !== null;
}

/**
 * Whether the learner moved focus with Tab since their last click. A button that only kept
 * focus after a click (a speaker, a tile, an answer) must not take Enter away from Check and
 * Continue; one reached with Tab keeps it.
 */
export function useTabbed() {
  const tabbed = useRef(false);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Tab") tabbed.current = true;
    };
    const point = () => {
      tabbed.current = false;
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", point, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", point, true);
    };
  }, []);
  /** The focused control handles Enter itself (it was reached with Tab and still works). */
  return (ev: KeyboardEvent): boolean => {
    if (!tabbed.current || !(ev.target instanceof Element)) return false;
    const control = ev.target.closest("button,a,summary,[data-word]");
    return !!control && !(control instanceof HTMLButtonElement && control.disabled);
  };
}

export type Mode =
  "choice" | "gender" | "scramble" | "typed" | "dictation" | "say" | "meet" | "pairs";

/** Fold a word for comparing: lower case, no punctuation at the edges. */
export const fold = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** The letters of the longest part of a word: a phone sets it as large as that fits (parts.css). */
export const lettersStyle = (word: string) =>
  ({ "--letters": Math.max(...word.split(/\s+/).map((w) => w.length)) }) as CSSProperties;

/** A tile's word without its punctuation, for comparing with the answer ("rood." is "rood"). */
export const bare = (w: string) => w.replace(/[.,!?;:"'«»]/g, "").toLowerCase();

/**
 * A kind's main button. In a lesson `onFoot` takes it to the frame's bottom bar, for as long as the
 * card shows; anywhere else it comes back, for the card to draw under its answers. `result` says that
 * it is the panel after an answer, which takes the bar's place.
 */
export function useFoot(
  onFoot: ExerciseCardProps["onFoot"],
  foot: ReactNode,
  result = false,
): ReactNode {
  useLayoutEffect(() => onFoot?.(foot, result));
  useLayoutEffect(() => (onFoot ? () => onFoot(null) : undefined), [onFoot]);
  return onFoot ? null : foot;
}

/** The tick or the cross on an answer. The result says the same in words. */
export function Mark({ right }: { right: boolean }) {
  return (
    <svg
      className={`ex-mark ex-mark--${right ? "right" : "wrong"}`}
      viewBox="0 0 24 24"
      aria-hidden
    >
      <path pathLength={1} d={right ? "M4 12l5 5L20 6" : "M18 6 6 18M6 6l12 12"} />
    </svg>
  );
}

/** The round tick of a right answer, that pops and draws itself. */
export const Tick = () => (
  <svg className="ex-tick" viewBox="0 0 40 40" aria-hidden>
    <circle cx="20" cy="20" r="20" />
    <path d="M12 21 l6 6 l11 -13" />
  </svg>
);

/** The panel after an answer, in the bar's place or in the card. */
export function ResultPlace({
  onFoot,
  children,
}: {
  onFoot: ExerciseCardProps["onFoot"];
  children: ReactNode;
}) {
  return useFoot(onFoot, children, true);
}

/** The round speaker button next to Dutch text. */
export function SpeakButton({
  onClick,
  label,
  word,
  quiet = false,
}: {
  onClick: () => void;
  label?: string;
  /** Another speaker of the card is the one that sounds: this one does not pulse. */
  quiet?: boolean;
  /** The Dutch word it says, which names it. */
  word?: string;
}) {
  const name = usePlayName(word);
  return (
    <button
      type="button"
      className="ex-say"
      data-quiet={quiet || undefined}
      onClick={onClick}
      aria-label={label}
      {...name.props}
    >
      <Volume2 size={15} aria-hidden />
      {name.parts}
    </button>
  );
}
