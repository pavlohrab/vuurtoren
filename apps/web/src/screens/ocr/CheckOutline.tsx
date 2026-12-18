import type { OutlineEntry } from "@app/core";
import { Check } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Button } from "@app/ui";
import { shortText } from "./LeftOut.js";

export interface CheckOutlineProps {
  /** The headings of the checked text (`reviewOutline`). */
  outline: readonly OutlineEntry[];
  /** True while each paragraph of the text offers a Heading toggle. */
  marking: boolean;
  onMarking: (on: boolean) => void;
  /** Turn the heading at `char` of the checked text into text; false when nothing changed. */
  onToggle: (char: number) => boolean;
}

/**
 * The headings of the text being checked, by level, above the text. Each can be turned into
 * text; Mark headings puts a Heading toggle at the start of each paragraph of the text.
 */
export function CheckOutline({ outline, marking, onMarking, onToggle }: CheckOutlineProps) {
  const id = useId();
  const box = useRef<HTMLElement>(null);
  // After a heading becomes text its button is gone: the focus goes to the heading now in its
  // place, else the one before, else Mark headings.
  const refocus = useRef<number | null>(null);
  useEffect(() => {
    const at = refocus.current;
    if (at === null) return;
    refocus.current = null;
    const buttons = box.current?.querySelectorAll<HTMLButtonElement>(".ocr-outline__list button");
    const next = buttons?.[Math.min(at, buttons.length - 1)];
    (next ?? box.current?.querySelector<HTMLButtonElement>(".ocr-outline__mark"))?.focus();
  }, [outline]);

  return (
    <section className="ocr-outline" aria-labelledby={id} lang="en" ref={box}>
      <div className="ocr-outline__head">
        <h2 className="k-section-title ocr-outline__title" id={id}>
          Headings
        </h2>
        <button
          type="button"
          className="k-toggle k-toggle--sm ocr-outline__mark ocr-hit"
          aria-pressed={marking}
          onClick={() => onMarking(!marking)}
        >
          {marking ? <Check size={14} aria-hidden /> : null}
          Mark headings
        </button>
      </div>
      {outline.length > 0 ? (
        <ol className="ocr-outline__list">
          {outline.map((o, k) => (
            <li key={o.char} className="ocr-outline__row" data-level={o.level}>
              <span className="ocr-outline__text" lang="nl">
                {o.text}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="ocr-hit"
                aria-label={`“${shortText(o.text)}” is not a heading`}
                onClick={() => {
                  if (onToggle(o.char)) refocus.current = k;
                }}
              >
                Not a heading
              </Button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="ocr-outline__none">
          No headings yet. Press Heading before a paragraph to make it one.
        </p>
      )}
    </section>
  );
}
