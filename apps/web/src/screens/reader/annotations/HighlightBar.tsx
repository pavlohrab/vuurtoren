/**
 * The bar a hold on a highlight opens: its note, if it has one, then its five colors (its own
 * pressed), Note (Edit note when it has one), and Remove. It sits above the word held to open
 * it, or below it when there is no room above (a highlight can run over two pages).
 */
import type { Annotation, HighlightColor } from "@app/db";
import { AnchoredPopover } from "@app/ui";
import { Pencil, Trash2 } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useNoteButton } from "./NotePop.js";
import type { Sel } from "./selection.js";
import { selBox, Swatches, usePageBoundary } from "./SelectionBar.js";
import { wordEl } from "./wordIndex.js";

export function HighlightBar(props: {
  /** The text (`.reader-turn`). */
  root: HTMLElement | null;
  /** The highlight; null closes the bar. */
  a: Annotation | null;
  /** The word held to open it: the bar sits on it. */
  sel: Sel | null;
  onColor: (c: HighlightColor) => void;
  onNote: () => void;
  /** The note's pane is open: it (`children`) sits under the row. */
  noting?: boolean;
  children?: ReactNode;
  onRemove: () => void;
  onClose: () => void;
  /** The text area: the bar stays inside it, so it never covers the bars above the text. */
  area?: HTMLElement | null;
  /** The reading theme's custom properties: the bar sits on the text. */
  style?: CSSProperties;
}) {
  const { root: el, a, sel } = props;
  const first = a && sel && el ? wordEl(el, sel.first) : null;
  const area = props.area ?? null;
  // In a spread the bar stays on the held word's page.
  const page = usePageBoundary(el, a && sel ? sel.first : undefined, area);
  const noteRef = useNoteButton(!!props.noting, !!a);
  return (
    <AnchoredPopover
      anchor={first}
      onClose={props.onClose}
      label="Highlight"
      measure={() => selBox(el, sel)}
      side="top"
      align="center"
      className="sel-bar hl-bar"
      collisionBoundary={page.box ?? area}
      {...(props.style ? { style: props.style } : {})}
    >
      {page.node}
      {/* The note as typed: plain text, never Markdown. */}
      {a?.note && !props.noting ? <p className="sel-bar-note">{a.note}</p> : null}
      <div className="sel-bar-row">
        <Swatches current={a?.color ?? "yellow"} onColor={props.onColor} />
        <button
          ref={noteRef}
          type="button"
          className="sel-bar-act"
          aria-expanded={!!props.noting}
          onClick={props.onNote}
        >
          <Pencil aria-hidden />
          {a?.note ? "Edit note" : "Note"}
        </button>
        <button
          type="button"
          className="sel-bar-act sel-bar-remove"
          aria-label="Remove the highlight"
          title="Remove the highlight"
          onClick={props.onRemove}
        >
          <Trash2 aria-hidden />
        </button>
      </div>
      {props.noting ? props.children : null}
    </AnchoredPopover>
  );
}
