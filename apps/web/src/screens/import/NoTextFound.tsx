import { useRef } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@app/ui";
import { PageHeader } from "../../shell/PageHeader.js";

/** The line above the check screen naming the scanned pages where no text was found. */
export function emptyPagesLine(pages: number[]): string | null {
  if (pages.length === 0) return null;
  if (pages.length === 1) return `No text was found on page ${pages[0]}.`;
  const last = pages[pages.length - 1];
  return `No text was found on pages ${pages.slice(0, -1).join(", ")} and ${last}.`;
}

/**
 * In place of the check screen when a scan gave no text at all: scan again (the scanner has its
 * own gallery button), or, without the scanner and when the server reads photos, choose a photo
 * for the Photo tab. Add text and Cancel leave as on the check screen.
 */
export function NoTextFound({
  canTryAgain,
  onTryAgain,
  onChoosePhoto,
  onBack,
  onCancel,
}: {
  /** False while another text is being prepared. */
  canTryAgain: boolean;
  onTryAgain: () => void;
  /** Only without the scanner: Try again opens it, gallery button and all. */
  onChoosePhoto: ((f: File) => void) | null;
  /** Back to Add text; the scan is kept. */
  onBack: () => void;
  /** Back to Add text; the scan is deleted. */
  onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <PageHeader
        back={
          <button type="button" className="link-button" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden /> Add text
          </button>
        }
        title="No text found"
        lede="Scan the pages again, or choose a photo of them."
      />
      <div className="row">
        <Button variant="primary" disabled={!canTryAgain} onClick={onTryAgain}>
          Try again
        </Button>
        {onChoosePhoto ? (
          <>
            <Button variant="secondary" onClick={() => input.current?.click()}>
              Choose photo
            </Button>
            <input
              ref={input}
              type="file"
              accept="image/*"
              hidden
              aria-label="Choose photo"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onChoosePhoto(f);
              }}
            />
          </>
        ) : null}
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}
