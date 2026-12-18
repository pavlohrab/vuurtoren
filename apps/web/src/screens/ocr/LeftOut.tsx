import { useId } from "react";
import { Button } from "@app/ui";
import type { ReviewState } from "../../services/ocrReview.js";

/**
 * Why a block was left out of the text or marked in it, one plain line per reason: the layout
 * detector's (header, footer, number), the rules' (server/nlp scan_layout.py REASONS) and the
 * marks of blocks that stay in the text.
 */
const REASON: Record<string, string> = {
  header: "Page header",
  footer: "Page footer",
  number: "Page number",
  head: "Line at the edge of the page",
  sideways: "Sideways text",
  address: "Address",
  code: "Code",
  label: "Small print at the top",
  logo: "Logo",
  noise: "Could not be read",
  caption: "Caption",
  footnote: "Footnote",
  aside: "Side text",
};

/** The label of a reason; a reason this app does not know yet reads "Left out". */
export const reasonLabel = (reason: string): string =>
  Object.hasOwn(REASON, reason) ? (REASON[reason] ?? "Left out") : "Left out";

/** The first five words of `text`, for a control's name. */
export function shortText(text: string): string {
  const words = text.trim().split(/\s+/);
  return words.length > 5 ? `${words.slice(0, 5).join(" ")}…` : words.join(" ");
}

export interface LeftOutProps {
  /** The blocks of one page, with their index in the review's `leftOut`. */
  blocks: { i: number; block: ReviewState["leftOut"][number] }[];
  /** The group's name: "Left out of page 2". */
  label: string;
  /** Bring block `i` back, or leave it out again. */
  onToggle: (i: number) => void;
}

/**
 * The page furniture the server left out of a page's text, under that page's text: each block
 * struck out with why it was left out, and one button to bring it back (and to leave it out again).
 */
export function LeftOut({ blocks, label, onToggle }: LeftOutProps) {
  const id = useId();
  return (
    <div className="ocr-leftout" role="group" aria-labelledby={id} lang="en">
      <p className="ocr-leftout__label" id={id}>
        {label}
      </p>
      <ul className="ocr-leftout__list">
        {blocks.map(({ i, block }) => {
          const name = shortText(block.text);
          return (
            <li key={i} className="ocr-leftout__row" data-back={block.back || undefined}>
              <span className="ocr-leftout__body">
                <span className="ocr-leftout__why">{reasonLabel(block.reason)}</span>
                {block.back ? (
                  <span className="ocr-leftout__text" lang="nl">
                    {block.text}
                  </span>
                ) : (
                  <s className="ocr-leftout__text" lang="nl">
                    {block.text}
                  </s>
                )}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="ocr-hit"
                aria-label={block.back ? `Leave out “${name}”` : `Bring back “${name}”`}
                onClick={() => onToggle(i)}
              >
                {block.back ? "Leave out" : "Bring back"}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
