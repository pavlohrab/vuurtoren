import { Button, PageHead } from "@app/ui";
import { ArrowRight } from "lucide-react";
import { useAddTextOffered } from "../../../platform/canAddTexts.js";
import { RecordingsPack } from "../../settings/RecordingsPack.js";
import { hasLesson, useTodayView } from "../../today/useTodayView.js";
import { NotSaved } from "./NotSaved.js";

/** What Today has, asked in the way Today itself asks. Its line is kept free until it is known. */
function TodayHas() {
  const { view, loading } = useTodayView();
  // A list that is still made can turn out to have no lesson.
  if (loading || (view?.counting && !view.next)) return "\u00a0";
  return hasLesson(view)
    ? "Today has your first lesson and your first story."
    : "Today has your first story.";
}

/** The last step: Today, or a text of your own. */
export function Ready({
  joined,
  asksRecordings,
  busy,
  error,
  onToday,
  onAddText,
  onPractice,
}: {
  /** On a device that joined, Today has begun elsewhere. */
  joined: boolean;
  /** On a phone, unless it was asked already. */
  asksRecordings: boolean;
  busy: boolean;
  error: unknown;
  onToday: () => void;
  onAddText: () => void;
  onPractice: () => void;
}) {
  const canAdd = useAddTextOffered();
  return (
    <>
      <PageHead title="You are ready" line={joined ? null : <TodayHas />} />
      <NotSaved error={error} />
      <Button data-enter="" variant="primary" size="lg" busy={busy} onClick={onToday}>
        Open Today
      </Button>
      <div className="ob-links">
        {canAdd ? (
          <button type="button" className="k-link k-link--sm" disabled={busy} onClick={onAddText}>
            Add my own text
            <ArrowRight size={16} aria-hidden />
          </button>
        ) : null}
        {/* Optional, and back here. */}
        <button type="button" className="k-link k-link--sm" disabled={busy} onClick={onPractice}>
          Try a lesson
          <ArrowRight size={16} aria-hidden />
        </button>
      </div>
      {/* One yes or no for the recordings (230 MB): never a big download unasked. */}
      {asksRecordings ? <RecordingsPack ask /> : null}
    </>
  );
}
