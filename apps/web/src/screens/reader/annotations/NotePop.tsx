/**
 * A note on a highlight, in a pane under the bar's row: the note as it is (empty for a new one),
 * then Cancel and Save. Save sends the note trimmed; an empty one clears it. What is typed goes to
 * `onText` as well, so it can wait for the next time (noteDrafts.ts).
 */
import type { Annotation } from "@app/db";
import { useEffect, useRef, useState } from "react";

export function NotePop(props: {
  /** The highlight whose note this is; none for a fresh selection. */
  a?: Annotation;
  /** The pane's id (Note controls it). */
  id?: string;
  /** Typed here before and not saved: it stands in the field again. */
  unsaved?: string | undefined;
  /** What is typed; null when Cancel gives it up. */
  onText?: (text: string | null) => void;
  onSave: (note: string) => void | Promise<unknown>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  /** No more words until it is saved, or could not be: they would be lost. */
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="sel-bar-pane note-pane" data-look="0.5" {...(props.id ? { id: props.id } : {})}>
      <textarea
        ref={ref}
        className="k-textarea"
        dir="auto"
        readOnly={saving}
        aria-label="Note"
        placeholder="Write a note"
        defaultValue={props.unsaved ?? props.a?.note ?? ""}
        onChange={(e) => props.onText?.(e.target.value)}
      />
      <div className="note-pane-row">
        <button
          type="button"
          className="k-btn k-btn--ghost"
          onClick={() => {
            // While it is saved, the text waits for how that ends.
            if (!saving) props.onText?.(null);
            props.onClose();
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          className="k-btn k-btn--primary"
          onClick={() => {
            setSaving(true);
            void Promise.resolve(props.onSave(ref.current?.value.trim() ?? "")).finally(() =>
              setSaving(false),
            );
          }}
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
