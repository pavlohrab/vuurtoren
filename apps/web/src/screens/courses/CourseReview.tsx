import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@app/ui";
import {
  type CourseReviewPage,
  type ReviewState,
  type TextEdit,
  acceptAllSuggestions,
  initReview,
  openCount,
  reviewEdits,
  suggestionCount,
} from "../../services/ocrReview.js";
import { OcrReview } from "../ocr/OcrReview.js";

interface Props {
  pages: CourseReviewPage[];
  /** The fixes per page number, or null to keep the text as recognised. */
  onDone: (edits: Map<number, TextEdit[]> | null) => void;
}

/** The "Check" step of a course import: the flagged pages, one at a time. */
export function CourseReview({ pages, onDone }: Props) {
  const [states, setStates] = useState<ReviewState[]>(() =>
    pages.map((p) => initReview(p.text, p.flags)),
  );
  const [at, setAt] = useState(0);
  // Page pictures load when a page is first shown (object URLs, freed on leaving).
  const [images, setImages] = useState<Record<number, string | null>>({});
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const page = pages[at];
  useEffect(() => {
    if (!page?.image || page.n in images) return;
    let live = true;
    void page.image().then((src) => {
      if (src) urls.current.push(src);
      if (live) setImages((m) => ({ ...m, [page.n]: src }));
    });
    return () => {
      live = false;
    };
  }, [page, images]);

  const state = states[at];
  if (!page || !state) return null;
  const words = states.reduce((n, s) => n + openCount(s), 0);
  const withSuggestions = states.reduce((n, s) => n + suggestionCount(s), 0);
  const finish = () => {
    const out = new Map<number, TextEdit[]>();
    states.forEach((s, i) => {
      const edits = reviewEdits(s);
      const n = pages[i]?.n;
      if (edits.length > 0 && n !== undefined) out.set(n, edits);
    });
    onDone(out);
  };

  return (
    <div className="cs-check">
      <p className="page-lede" tabIndex={-1}>
        {words === 0
          ? "You checked every marked word."
          : `${words} ${words === 1 ? "word" : "words"} on ${pages.length} ${
              pages.length === 1 ? "page" : "pages"
            } may be misread. Check the pages that matter to you, or skip this step.`}
      </p>
      <OcrReview
        value={state}
        onChange={(next) => setStates((all) => all.map((s, i) => (i === at ? next : s)))}
        image={() => {
          if (!page.image) return null;
          const src = images[page.n];
          return src === undefined ? undefined : src === null ? null : { src };
        }}
        label={
          <span className="cs-review-pages">
            <Button
              size="sm"
              variant="ghost"
              icon
              aria-label="Previous page"
              // Not `disabled`: the focus stays on it.
              aria-disabled={at === 0 || undefined}
              onClick={() => setAt(Math.max(0, at - 1))}
            >
              <ChevronLeft size={16} aria-hidden />
            </Button>
            Page {page.n}
            <Button
              size="sm"
              variant="ghost"
              icon
              aria-label="Next page"
              aria-disabled={at === pages.length - 1 || undefined}
              onClick={() => setAt(Math.min(pages.length - 1, at + 1))}
            >
              <ChevronRight size={16} aria-hidden />
            </Button>
          </span>
        }
        more={[
          ...(withSuggestions > 0
            ? [
                {
                  label: "Accept all suggestions",
                  onSelect: () => setStates((all) => all.map(acceptAllSuggestions)),
                },
              ]
            : []),
          { label: "Skip review", onSelect: () => onDone(null) },
        ]}
        actions={
          <>
            <Button size="sm" variant="primary" onClick={finish}>
              Continue
            </Button>
          </>
        }
      />
    </div>
  );
}
