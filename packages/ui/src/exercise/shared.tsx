/** What the card and its parts share: who owns a key, the speaker and comparing words. */
import { Volume2 } from "lucide-react";
import { useEffect, useRef } from "react";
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

/** A tile's word without its punctuation, for comparing with the answer ("rood." is "rood"). */
export const bare = (w: string) => w.replace(/[.,!?;:"'«»]/g, "").toLowerCase();

/** The round speaker button next to Dutch text. */
export function SpeakButton({
  onClick,
  label,
  word,
}: {
  onClick: () => void;
  label?: string;
  /** The Dutch word it says, which names it. */
  word?: string;
}) {
  const name = usePlayName(word);
  return (
    <button type="button" className="ex-say" onClick={onClick} aria-label={label} {...name.props}>
      <Volume2 size={15} aria-hidden />
      {name.parts}
    </button>
  );
}
