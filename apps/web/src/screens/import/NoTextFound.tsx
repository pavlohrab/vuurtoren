import { useRef } from "react";
import { ArrowLeft, Image } from "lucide-react";
import { Button, PageHead } from "@app/ui";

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
 * for the Photo tab: the one that finds the text is the filled button. Add text and Cancel leave as on the check screen.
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
      <PageHead
        back={
          <button type="button" className="k-back" onClick={onBack}>
            <ArrowLeft size={16} aria-hidden /> Add text
          </button>
        }
        title="No text found"
        line="Scan the pages again, or choose a photo of them."
      />
      <div className="row">
        {onChoosePhoto ? (
          <>
            <Button variant="primary" size="lg" onClick={() => input.current?.click()}>
              <Image size={16} aria-hidden /> Choose photo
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
        <Button
          variant={onChoosePhoto ? "secondary" : "primary"}
          size="lg"
          disabled={!canTryAgain}
          onClick={onTryAgain}
        >
          Try again
        </Button>
        <Button variant="ghost" size="lg" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}
