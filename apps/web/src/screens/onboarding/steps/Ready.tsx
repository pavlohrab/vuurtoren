import { Button, PageHead } from "@app/ui";
import { ArrowRight } from "lucide-react";
import { useAddTextOffered } from "../../../platform/canAddTexts.js";
import { RecordingsPack } from "../../settings/RecordingsPack.js";
import { NotSaved } from "./NotSaved.js";

/** The last step: Today, or a text of your own. */
export function Ready({
  today,
  asksRecordings,
  busy,
  error,
  onToday,
  onAddText,
  onPractice,
}: {
  /** What Today has, or null on a device that joined, whose Today has begun elsewhere. */
  today: "lesson" | "story" | null;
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
      <PageHead
        title="You are ready"
        line={
          today === "lesson"
            ? "Today has your first lesson and your first story."
            : today === "story"
              ? "Today has your first story."
              : null
        }
      />
      <NotSaved error={error} />
      <div className="ob-acts">
        <Button variant="primary" size="lg" disabled={busy} onClick={onToday}>
          Open Today
        </Button>
      </div>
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
