import type { ReaderLayer } from "./useReaderKeys.js";
import type { useFocusMode } from "./useFocusMode.js";
import type { useReaderColumns } from "./useReaderColumns.js";
import type { useReaderSelection } from "./useReaderSelection.js";
import type { useSimplify } from "./SimplifyPage.js";
import type { useWordCard } from "./useWordCard.js";

/**
 * What Esc and Back close in the reader, the first to close first. A menu, a sheet and a dialog are
 * not here: they lie over all of it and close themselves first (useReaderKeys).
 */
export function useReaderLayers({
  shown,
  simplify,
  selection: s,
  columns,
  card,
  cardOpen,
  onCloseCard,
  topic,
  onCloseTopic,
  focus,
}: {
  /** The text shows, not its finish screen. */
  shown: boolean;
  simplify: Pick<ReturnType<typeof useSimplify>, "open" | "close">;
  selection: Pick<
    ReturnType<typeof useReaderSelection>,
    | "sel"
    | "hlOpen"
    | "notingSel"
    | "notingOpenHl"
    | "translating"
    | "setNoteFor"
    | "setNotingHl"
    | "setTranslateFor"
    | "doneSel"
    | "doneHl"
  >;
  columns: Pick<ReturnType<typeof useReaderColumns>, "contentsOpen" | "setContentsOpen">;
  card: Pick<ReturnType<typeof useWordCard>, "stack" | "backWord">;
  cardOpen: boolean;
  onCloseCard: () => void;
  /** Show grammar is on. */
  topic: boolean;
  onCloseTopic: () => void;
  focus: Pick<ReturnType<typeof useFocusMode>, "readingFocus" | "setReadingFocus">;
}): ReaderLayer[] {
  const { sel, hlOpen } = s;
  const layers: ReaderLayer[] = [
    { id: "simplify", open: simplify.open, close: simplify.close },
    // What was typed stays for the next time (noteDrafts.ts); Cancel gives it up.
    {
      id: "note",
      open: s.notingSel || (hlOpen !== null && s.notingOpenHl),
      close: () => (s.notingSel ? s.setNoteFor(null) : s.setNotingHl(null)),
    },
    { id: "translate", open: s.translating, close: () => s.setTranslateFor(null) },
    {
      id: "selection",
      open: sel !== null || hlOpen !== null,
      close: () => (sel ? s.doneSel() : s.doneHl()),
    },
    {
      id: "contents",
      open: columns.contentsOpen,
      close: () => columns.setContentsOpen(false),
    },
    {
      id: "card",
      open: cardOpen,
      // A word opened from the card: back one word first. Then the card closes.
      close: () => (card.stack.length > 0 ? card.backWord() : onCloseCard()),
    },
    {
      id: "grammar",
      open: topic,
      close: () => {
        // Its bar goes with the focus in it: back to the menu it was chosen in.
        if (document.activeElement?.closest(".gfocus"))
          document
            .querySelector<HTMLElement>('.rbar [aria-label="More reading options"]')
            ?.focus({ preventScroll: true });
        onCloseTopic();
      },
    },
  ];
  return [
    ...(shown ? layers : []),
    { id: "focus", open: focus.readingFocus, close: () => focus.setReadingFocus(false) },
  ];
}
