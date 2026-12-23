/**
 * A note on a highlight, in a pane under the bar's row: the note as it is (empty for a new one),
 * then Cancel and Save. Save sends the note trimmed; an empty one clears it.
 */
import type { Annotation } from "@app/db";
import { useEffect, useRef } from "react";

export function NotePop(props: {
  /** The highlight whose note this is; none for a fresh selection. */
  a?: Annotation;
  /** The pane's id (Note controls it). */
  id?: string;
  onSave: (note: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="sel-bar-pane note-pane" data-look="0.5" {...(props.id ? { id: props.id } : {})}>
      <textarea
        ref={ref}
        className="k-textarea"
        dir="auto"
        aria-label="Note"
        placeholder="Write a note"
        defaultValue={props.a?.note ?? ""}
      />
      <div className="note-pane-row">
        <button type="button" className="k-btn k-btn--ghost" onClick={props.onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="k-btn k-btn--primary"
          onClick={() => props.onSave(ref.current?.value.trim() ?? "")}
        >
          Save
        </button>
      </div>
    </div>
  );
}

/**
 * The bar's Note button (the ref to give it): when the note's pane closes and the bar stays
 * (`open`), the focus goes back to it, not to the page's top.
 */
export function useNoteButton(noting: boolean, open: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const was = useRef(noting);
  useEffect(() => {
    if (was.current && !noting && open) ref.current?.focus({ preventScroll: true });
    was.current = noting;
  }, [noting, open]);
  return ref;
}
