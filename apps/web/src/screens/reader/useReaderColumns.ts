import { useLayoutEffect, useRef, useState } from "react";
import { useShell } from "../../shell/ShellContext.js";
import { bookAside } from "./columns.js";
import { phoneWide } from "./useBars.js";

/**
 * Contents open or closed, as a column beside the word card. `shown` is false on the finish page,
 * `fontPx` is the text's size.
 */
export function useReaderColumns(shown: boolean, fontPx: number) {
  const {
    inspectorOpen,
    setInspectorOpen,
    contentsWidth,
    setContentsColumn,
    cardWidth,
    readerRoom,
    bothFit,
  } = useShell();
  const [contentsOpen, setContentsOpen] = useState(false);
  // On a phone Contents is a sheet and takes no width.
  const column = shown && contentsOpen && !phoneWide();
  // Before the paint, so the text is laid out once for the new widths.
  useLayoutEffect(() => {
    setContentsColumn(column);
    return () => setContentsColumn(false);
  }, [column, setContentsColumn]);

  const room = () => !phoneWide() && bothFit;
  /** Which of the two was opened first. */
  const first = useRef<"contents" | "card">("contents");
  // A window that got narrower with both open: the one opened first closes.
  useLayoutEffect(() => {
    if (bothFit || !contentsOpen || !inspectorOpen) return;
    if (first.current === "card") setInspectorOpen(false);
    else setContentsOpen(false);
  }, [bothFit, contentsOpen, inspectorOpen, setInspectorOpen]);
  return {
    contentsOpen,
    setContentsOpen,
    /** What Book counts as its own width beside it (BookPages, `aside`). */
    aside: phoneWide()
      ? 0
      : bookAside({
          page: readerRoom,
          contents: column ? contentsWidth : 0,
          card: cardWidth,
          fontPx,
        }),
    /** The word card opens: with no room for both, Contents closes. */
    openCard: () => {
      if (!inspectorOpen) first.current = contentsOpen ? "contents" : "card";
      if (contentsOpen && !inspectorOpen && !room()) setContentsOpen(false);
      setInspectorOpen(true);
    },
    toggleContents: () => {
      if (!contentsOpen) first.current = inspectorOpen ? "card" : "contents";
      if (!contentsOpen && inspectorOpen && !room()) setInspectorOpen(false);
      setContentsOpen((v) => !v);
    },
  };
}
