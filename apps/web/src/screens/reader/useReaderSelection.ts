import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { HighlightColor } from "@app/db";
import { type ReaderMode, readingThemeStyle, useToast } from "@app/ui";
import { errorText } from "../../services/errors.js";
import type { ReadingView } from "../../services/types.js";
import {
  highlightAt,
  highlightedTokens,
  type PlacedHighlight,
  placeHighlights,
} from "./annotations/HighlightLayer.js";
import { pageBounds, type Sel, selRange } from "./annotations/selection.js";
import { selBox, selectedWords, sentenceRun } from "./annotations/SelectionBar.js";
import { NoteDrafts, type NotePlace } from "./annotations/noteDrafts.js";
import type { PairMark } from "./annotations/TranslatePop.js";
import type { useAnnotations } from "./annotations/useAnnotations.js";
import { useHoldSelect } from "./annotations/useHoldSelect.js";
import { wordEl } from "./annotations/wordIndex.js";
import type { ReaderPrefs } from "./readerPrefs.js";
import type { useReaderContents } from "./useReaderContents.js";

/** The selection and the highlights: what is selected, which bar is open, and what they do. */
export function useReaderSelection({
  textId,
  data,
  plans,
  annotations,
  flow,
  book,
  complete,
  epoch,
  mode,
  blanks,
  prefs,
  screenWords,
  bookAt,
  contents: { bookLayout, bookLayoutKey },
  pageRef,
  noteWordsRef,
  onHold,
}: {
  textId: string;
  data: ReadingView | null | undefined;
  plans: ReadingView["plans"] | undefined;
  annotations: ReturnType<typeof useAnnotations>;
  flow: boolean;
  book: boolean;
  /** The finish screen shows. */
  complete: boolean;
  epoch: number;
  mode: ReaderMode;
  /** The text has blanks now. */
  blanks: boolean;
  prefs: ReaderPrefs;
  /** The words on screen. */
  screenWords: { first: number; last: number } | null;
  bookAt: { screen: number; screens: number };
  contents: Pick<ReturnType<typeof useReaderContents>, "bookLayout" | "bookLayoutKey">;
  pageRef: RefObject<HTMLDivElement | null>;
  /** A hold selected a word, or opened a highlight's bar. */
  onHold: () => void;
  /** The words an open note is about: set here. */
  noteWordsRef: RefObject<() => DOMRect | null>;
}) {
  const toast = useToast();
  // Press and hold a word to select it; the selection bar opens on the selection.
  const [turnEl, setTurnEl] = useState<HTMLDivElement | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  /** A selection handle is being dragged: the bar waits. */
  const [selDragging, setSelDragging] = useState(false);
  /** The selection is scrolled out of the text area: the bar hides until it is back. */
  const [selAway, setSelAway] = useState(false);
  const tokenCount = data?.tokens.length ?? 0;
  /**
   * The words a selection may cover. In Book the words on screen, and none until the book has
   * reported them, so a selection never reaches a hidden page.
   */
  const selBounds = useMemo(
    () =>
      !book
        ? pageBounds({ first: null, i: 0, char: 0, last: null }, tokenCount, "scroll")
        : screenWords
          ? pageBounds({ ...screenWords, i: screenWords.first, char: 0 }, tokenCount, "book")
          : null,
    [book, screenWords, tokenCount],
  );
  // The learner's highlights, where they are in the text now.
  const placedHighlights = useMemo(
    () => (data ? placeHighlights(annotations.highlights, data.text.content, data.tokens) : []),
    [annotations.highlights, data],
  );
  /** Translate is open on this selection (a new selection closes it). */
  const [translateFor, setTranslateFor] = useState<Sel | null>(null);
  const translating = sel !== null && translateFor === sel;
  /** The note's pane is open on this selection (a new selection closes it). */
  const [noteFor, setNoteFor] = useState<Sel | null>(null);
  const notingSel = sel !== null && noteFor === sel;
  /** Translate's colored pairs: on the words while its pane is open, never saved. */
  const [pairMarks, setPairMarks] = useState<readonly PairMark[]>([]);
  const trPaneId = useId();
  const notePaneId = useId();
  /** The selected sentences: with Translate open the bar sits against them, never over them. */
  const trAround = useMemo(
    () => (sel && data ? sentenceRun(data.tokens, sel) : undefined),
    [data, sel],
  );
  /** The selected Dutch words, whose English Translate marks. */
  const trLit = useMemo(
    () => (sel && data ? selectedWords(data.tokens, sel) : undefined),
    [data, sel],
  );
  /**
   * The words on a highlight's or a Translate pair's box: on them a to-learn fill gives way, so the
   * box shows; the word's line stays. The search's matches do the same through the layer
   * (data-found), so a search does not draw every word again.
   */
  const highlighted = useMemo(() => {
    const s = highlightedTokens(placedHighlights);
    if (!pairMarks.length) return s;
    const all = new Set(s);
    for (const m of pairMarks) for (const i of m.tokens) all.add(i);
    return all;
  }, [placedHighlights, pairMarks]);
  /** The selected sentences, in text order. */
  const selSents = useMemo(() => {
    if (!sel || !data) return [];
    const out = new Set<number>();
    for (let i = sel.first; i <= sel.last; i++) {
      const t = data.tokens[i];
      if (t) out.add(t.sent);
    }
    return [...out];
  }, [sel, data]);
  /** A sentence's Dutch, from its first token to its last. */
  const sentenceText = (n: number) => {
    const ts = data?.tokens.filter((t) => t.sent === n) ?? [];
    return ts.length ? data!.text.content.slice(ts[0]!.start, ts[ts.length - 1]!.end) : "";
  };
  const wordText = (i: number) => {
    const t = data?.tokens[i];
    return t ? data.text.content.slice(t.start, t.end) : "";
  };
  /** The colors of the highlights over these tokens. */
  const colorsUnder = (tokens: number[]) =>
    placedHighlights
      .filter((p) => tokens.some((i) => i >= p.first && i <= p.last))
      .map((p) => p.a.color ?? "yellow");
  /** The highlight whose bar is open, and the word held to open it (the bar sits on it). */
  const [hlHeld, setHlHeld] = useState<{
    annId: string;
    i: number;
    /** A note saved on a selection: the bar sits on all its words, on the side the bar had. */
    last?: number;
    side?: "top" | "bottom";
  } | null>(null);
  /** The side the selection's bar sits on: the highlight's bar a note saved opens there too. */
  const selBarSide = useRef<"top" | "bottom">("top");
  const onSelBarSide = useCallback((s: "top" | "bottom") => {
    selBarSide.current = s;
  }, []);
  /** The word a selection's hold started on: over both pages of a spread its bar sits there. */
  const [selHeld, setSelHeld] = useState<number | undefined>(undefined);
  const hlOpen = placedHighlights.find((p) => p.a.annId === hlHeld?.annId) ?? null;
  /** The words the highlight's bar sits on: one object while it stays open on them. */
  const hlSel = useMemo(
    () => (hlHeld ? { first: hlHeld.i, last: hlHeld.last ?? hlHeld.i } : null),
    [hlHeld],
  );
  /** The note's pane is open on the highlight bar (another highlight's bar closes it). */
  const [notingHl, setNotingHl] = useState<{ annId: string; i: number } | null>(null);
  const notingOpenHl = notingHl !== null && notingHl === hlHeld;
  const hold = useHoldSelect({
    root: turnEl,
    stage: () => (book ? (pageRef.current?.querySelector<HTMLElement>(".book") ?? null) : null),
    enabled: flow && !complete,
    bounds: selBounds,
    onSelect: (s) => {
      setHlHeld(null);
      // A hold starts on one word; the held finger then extends from it.
      if (s.first === s.last) {
        setSelHeld(s.first);
        onHold();
      }
      setSel(s);
    },
    // A hold on a highlight opens its bar instead of a new selection.
    takeHold: (i) => {
      const h = highlightAt(placedHighlights, i);
      if (!h) return false;
      setSel(null);
      setHlHeld({ annId: h.a.annId, i });
      onHold();
      return true;
    },
  });
  useEffect(() => {
    noteWordsRef.current = () => {
      const box = selBox(turnEl, sel ?? hlSel, sel ? selHeld : undefined);
      return box.height > 0 ? box : null;
    };
  });
  const closeSel = useCallback(() => setSel(null), []);
  const closeHl = useCallback(() => setHlHeld(null), []);
  /** The focus goes back to word `i` as the bar closes (as Esc does), not to the page's top. */
  const focusWord = (i: number | undefined) => {
    if (turnEl && i !== undefined) wordEl(turnEl, i)?.focus({ preventScroll: true });
  };
  /** A bar's button closes it: the focus goes to the first selected word. */
  const doneSel = () => {
    focusWord(sel?.first);
    setSel(null);
  };
  const doneHl = () => {
    focusWord(hlHeld?.i);
    setHlHeld(null);
  };
  /** What was typed in a note and is not saved, until the reader is left. */
  const [drafts] = useState(() => new NoteDrafts());
  const live = placedHighlights.map((p) => p.a.annId);
  /** The words of the open note, and their highlight. */
  const notePlace: NotePlace | null = notingSel
    ? { ...sel, a: null }
    : notingOpenHl
      ? hlOpen
      : null;
  const unsavedNote = notePlace ? drafts.find(notePlace, live)?.text : undefined;
  const onNoteText = (text: string | null) => {
    if (!notePlace) return;
    if (text === null) drafts.drop(drafts.find(notePlace, live));
    else drafts.keep(notePlace, text, live);
  };
  const savingNote = useRef(false);
  /** A swatch on a fresh selection saves it as a highlight in that color. */
  const highlightSel = (color: HighlightColor) => {
    if (!sel || !data || savingNote.current) return;
    const range = selRange(sel, data.tokens, data.text.content, plans ?? []);
    doneSel();
    annotations
      .add({ textId, kind: "highlight", color, ...range })
      .catch((e: unknown) => toast("The highlight could not be saved.", errorText(e)));
  };
  /** The selection as it is when a save ends, and whether a note is being saved. */
  const selNow = useRef(sel);
  const hlNow = useRef(hlHeld);
  useEffect(() => {
    selNow.current = sel;
    hlNow.current = hlHeld;
  });
  /**
   * Note on a fresh selection: saved as a yellow highlight that carries the note, and the new
   * highlight's bar opens on it, showing the note. The pane stays open until then, so what was
   * typed stays when it could not be saved.
   */
  const noteSel = (note: string) => {
    if (!sel || !data || savingNote.current) return;
    savingNote.current = true;
    const range = selRange(sel, data.tokens, data.text.content, plans ?? []);
    const { first, last } = sel;
    const side = selBarSide.current;
    const draft = drafts.find({ ...sel, a: null }, live);
    return annotations
      .add({ textId, kind: "highlight", color: "yellow", ...(note ? { note } : {}), ...range })
      .then(
        (annId) => {
          drafts.drop(draft);
          // Closed, or another selection made meanwhile: what is open now stays.
          if (selNow.current !== sel) return;
          doneSel();
          // Where the selection's bar was, on the same side.
          setHlHeld((cur) => cur ?? { annId, i: first, last, side });
        },
        (e: unknown) => toast("The highlight could not be saved.", errorText(e)),
      )
      .finally(() => {
        savingNote.current = false;
      });
  };
  /** Save on a highlight's note: open until it is saved, so what was typed stays when it is not. */
  const noteHl = async (note: string) => {
    if (!hlOpen) return;
    const { a, first, last } = hlOpen;
    const draft = drafts.find(hlOpen, live);
    const end = await annotations.setNote(a, note);
    if (end === "saved") {
      drafts.drop(draft);
      setNotingHl((cur) => (cur === hlHeld ? null : cur));
    }
    // Its highlight went on another device: its words are selected, with the text in their note.
    if (end !== "gone" || hlNow.current !== hlHeld || selNow.current) return;
    if (!draft) drafts.keep({ first, last, a: null }, note, []);
    const again = {
      first: Math.max(first, selBounds?.min ?? first),
      last: Math.min(last, selBounds?.max ?? last),
    };
    setHlHeld(null);
    setSelHeld(hlHeld?.i);
    setSel(again);
    setNoteFor(again);
  };
  /** A tap on a note mark: the highlight's bar, with its note. */
  const openNote = (h: PlacedHighlight) => {
    setSel(null);
    setHlHeld({ annId: h.a.annId, i: h.last });
  };
  /** The text area (Book's stage, Scroll's scroller): the selection shows only inside it. */
  const selArea = () => turnEl?.closest<HTMLElement>(book ? ".book" : ".scroll-flow") ?? null;
  /** The bar and the handles sit on the text, so they wear its reading theme. */
  const selStyle = useMemo(
    () => (prefs.theme !== "app" ? readingThemeStyle(prefs.theme) : undefined),
    [prefs.theme],
  );
  // A page turn, a relayout or another view takes the selection away.
  const selKey = [bookAt.screen, bookLayout, bookLayoutKey, epoch, book, mode].join("|");
  /**
   * The text laid out again (its screens counted again, a blank answered): the highlights are
   * measured again. A page turn moves them with the text, so it is not one.
   */
  const hlLayoutKey = [
    bookLayout,
    bookLayoutKey,
    epoch,
    book,
    mode,
    bookAt.screens,
    blanks,
    prefs.pages,
  ].join("|");
  const [selShownAt, setSelShownAt] = useState(selKey);
  if (selShownAt !== selKey) {
    setSelShownAt(selKey);
    setSel(null);
    setHlHeld(null);
  }
  return {
    turnEl,
    setTurnEl,
    sel,
    setSel,
    selDragging,
    setSelDragging,
    selAway,
    setSelAway,
    selBounds,
    placedHighlights,
    setTranslateFor,
    translating,
    setNoteFor,
    notingSel,
    pairMarks,
    setPairMarks,
    trPaneId,
    notePaneId,
    trAround,
    trLit,
    highlighted,
    selSents,
    sentenceText,
    wordText,
    colorsUnder,
    hlHeld,
    onSelBarSide,
    selHeld,
    hlOpen,
    hlSel,
    setNotingHl,
    notingOpenHl,
    hold,
    closeSel,
    closeHl,
    doneSel,
    doneHl,
    highlightSel,
    noteSel,
    noteHl,
    unsavedNote,
    onNoteText,
    openNote,
    selArea,
    selStyle,
    hlLayoutKey,
  };
}
