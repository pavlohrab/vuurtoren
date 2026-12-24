import { useLayoutEffect, useState } from "react";
import { useShell } from "../../shell/ShellContext.js";
import { roomForBoth } from "./columns.js";
import { phoneWide } from "./useBars.js";

/** Contents open or closed, as a column beside the word card. `shown` is false on the finish page. */
export function useReaderColumns(shown: boolean) {
  const { inspectorOpen, setInspectorOpen, contentsWidth, setContentsColumn } = useShell();
  const [contentsOpen, setContentsOpen] = useState(false);
  // On a phone Contents is a sheet and takes no width.
  const column = shown && contentsOpen && !phoneWide();
  // Before the paint, so the text is laid out once for the new widths.
  useLayoutEffect(() => {
    setContentsColumn(column);
    return () => setContentsColumn(false);
  }, [column, setContentsColumn]);

  const room = () => !phoneWide() && roomForBoth(window.innerWidth);
  return {
    contentsOpen,
    setContentsOpen,
    aside: column ? contentsWidth : 0,
    /** The word card opens: with no room for both, Contents closes. */
    openCard: () => {
      if (contentsOpen && !inspectorOpen && !room()) setContentsOpen(false);
      setInspectorOpen(true);
    },
    toggleContents: () => {
      if (!contentsOpen && inspectorOpen && !room()) setInspectorOpen(false);
      setContentsOpen((v) => !v);
    },
  };
}
