/**
 * The bar a hold on a highlight opens: its five colors (its own pressed), Note (Edit note when it
 * has one), and Remove, with its note, if it has one, on the far side of that row from the words.
 * It sits above the word held to open it, or below it when there is no room above for it with
 * its note's pane (a highlight can run over two pages), and keeps that side while it is open.
 */
import type { Annotation, HighlightColor } from "@app/db";
import { AnchoredPopover } from "@app/ui";
import { Pencil, Trash2 } from "lucide-react";
import { type CSSProperties, type ReactNode, useId } from "react";
import { useNoteButton } from "./NotePop.js";
import type { Sel } from "./selection.js";
import { selBox, Swatches, useNoteRoom, useOpenSide, usePageBoundary } from "./SelectionBar.js";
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
  /** The side to open on, handed over (the selection's bar a note was saved from had it). */
  side?: "top" | "bottom";
  /** The note's pane's id (Note controls it). */
  paneId?: string;
}) {
  const { root: el, a, sel } = props;
  const first = a && sel && el ? wordEl(el, sel.first) : null;
  const area = props.area ?? null;
  // In a spread the bar stays on the held word's page.
  const page = usePageBoundary(el, a && sel ? sel.first : undefined, area);
  const noteRef = useNoteButton(!!props.noting, !!a);
  const box = () => selBox(el, sel);
  const noteId = useId();
  const side = useOpenSide(a && sel ? sel : null, box, area, props.side);
  const noting = !!props.noting && !!a;
  const room = useNoteRoom(noting, side, box, el, area);
  const style: CSSProperties = {
    ...props.style,
    ...(room !== null ? ({ "--bar-room": `${room}px` } as CSSProperties) : {}),
  };
  const classes = [
    "sel-bar",
    "hl-bar",
    side === "top" ? "sel-bar--above" : "sel-bar--below",
    room !== null && "sel-bar--fit",
  ];
  // The note as typed (plain text, never Markdown), or the pane that writes it: on the far side
  // of the row from the words, so the row stays where it is when one takes the other's place.
  const extra = props.noting ? (
    props.children
  ) : a?.note ? (
    <p id={noteId} className="sel-bar-note">
      {a.note}
    </p>
  ) : null;
  return (
    <AnchoredPopover
      anchor={first}
      onClose={props.onClose}
      label="Highlight"
      measure={box}
      side={side}
      align="center"
      className={classes.filter(Boolean).join(" ")}
      collisionBoundary={page.box ?? area}
      // Opened from its mark, the bar reads out its note.
      {...(a?.note && !props.noting ? { describedBy: noteId } : {})}
      style={style}
    >
      {page.node}
      {side === "top" ? extra : null}
      <div className="sel-bar-row">
        <Swatches current={a?.color ?? "yellow"} onColor={props.onColor} />
        <button
          ref={noteRef}
          type="button"
          className="sel-bar-act"
          aria-expanded={!!props.noting}
          {...(props.noting && props.paneId ? { "aria-controls": props.paneId } : {})}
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
      {side === "top" ? null : extra}
    </AnchoredPopover>
  );
}
