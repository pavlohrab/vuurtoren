import { useMemo, useRef } from "react";
import { paragraphStarts } from "@app/core";
import { useToast } from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import type { ReadingView } from "../../services/types.js";
import { bookmarkPlace } from "./annotations/places.js";
import { useAnnotations } from "./annotations/useAnnotations.js";
import type { FlowAnchor } from "./flowAnchor.js";

/** The text's annotations, and the ribbon: the bookmarks on screen and its tap. */
export function useReaderBookmarks({
  textId,
  data,
  plans,
  current,
  book,
  at,
  flowStart,
}: {
  textId: string;
  data: ReadingView | null | undefined;
  plans: ReadingView["plans"] | undefined;
  current: number;
  book: boolean;
  /** The words on screen, from Book or Scroll. In Scroll null until the reader has scrolled. */
  at: FlowAnchor | null;
  /** Where the flow opens. */
  flowStart: { char: number } | null;
}) {
  const services = useServices();
  const toast = useToast();
  // Bookmarks: the ribbon marks the paragraph at the top (Scroll) or the page's first paragraph
  // (Book), and shows filled while the screen holds a bookmarked paragraph.
  const annotations = useAnnotations(textId);
  const canBookmark = services.addAnnotation != null && services.removeAnnotation != null;
  const content = data?.text.content;
  const starts = useMemo(() => (content ? paragraphStarts(content) : []), [content]);
  const charOf = (i: number) => data?.tokens[i]?.start;
  /** The words on screen; in Scroll the opening place until the reader scrolls. */
  const ribbonAnchor: FlowAnchor | null =
    at ?? (flowStart ? { first: null, i: -1, char: flowStart.char, last: null } : null);
  const ribbonPlace = ribbonAnchor
    ? bookmarkPlace(starts, ribbonAnchor, book ? "book" : "scroll", charOf)
    : null;
  const screenEnd = book && ribbonAnchor?.last != null ? charOf(ribbonAnchor.last) : undefined;
  const bookmarksHere =
    ribbonPlace === null
      ? []
      : annotations.bookmarks.filter((a) =>
          screenEnd !== undefined
            ? a.start >= ribbonPlace && a.start <= screenEnd
            : a.start === ribbonPlace,
        );
  const ribbonLabel = book ? "Bookmark this page" : "Bookmark this paragraph";
  /** A bookmark being saved: a quick second tap waits for it. */
  const bookmarking = useRef(false);
  const toggleBookmark = () => {
    if (!canBookmark || ribbonPlace === null || content === undefined || bookmarking.current)
      return;
    // Every bookmark on the screen goes, as one removal with one Undo.
    if (bookmarksHere.length > 0) {
      annotations.remove(bookmarksHere, "You removed the bookmark.");
      return;
    }
    const end = starts.find((s) => s > ribbonPlace) ?? content.length;
    const segment = plans?.findIndex(
      (p) => ribbonPlace >= p.segment.charStart && ribbonPlace < p.segment.charEnd,
    );
    bookmarking.current = true;
    annotations
      .add({
        textId,
        kind: "bookmark",
        start: ribbonPlace,
        end: ribbonPlace,
        segment: segment === undefined || segment < 0 ? current : segment,
        quote: content.slice(ribbonPlace, end).trimEnd().slice(0, 80),
      })
      .catch((e: unknown) => toast("The bookmark could not be saved.", errorText(e)))
      .finally(() => {
        bookmarking.current = false;
      });
  };
  return {
    annotations,
    canBookmark,
    starts,
    ribbonAnchor,
    ribbonPlace,
    bookmarksHere,
    ribbonLabel,
    toggleBookmark,
  };
}
