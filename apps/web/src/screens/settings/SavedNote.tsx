import { Check } from "lucide-react";
import { type SaveStatus, notSavedText } from "./useAutosave.js";

/** The quiet autosave indicator: "Saving…", "Saved", or what went wrong. */
export function SavedNote({ status, error }: { status: SaveStatus; error?: unknown }) {
  return (
    <span className="saved-note" role="status" aria-live="polite" data-status={status}>
      {status === "saving" ? (
        "Saving…"
      ) : status === "saved" ? (
        <>
          <Check size={14} aria-hidden /> Saved
        </>
      ) : status === "error" ? (
        notSavedText(error)
      ) : null}
    </span>
  );
}
