import { PracticeStepLine } from "./PracticeLadder.js";
import { grammarLevel, levelsLine, roughTextLevel, starterRanks } from "../services/textLevel.js";
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ChevronLeft, Maximize2, MoreHorizontal, TableOfContents } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HighlightColor } from "@app/db";
import { createPortal } from "react-dom";
import { ModeMenu } from "./reader/ModeMenu.js";
import { type BookHandle, BookPages, type BookScreen } from "./reader/BookPages.js";
import { BookScrub } from "./reader/BookScrub.js";
import { minutesLeft } from "../textPages.js";
import { type FlowAnchor, wordAtChar } from "./reader/flowAnchor.js";
import { ScrollFlow, type ScrollHandle } from "./reader/ScrollFlow.js";
import { takeVolumeKeys } from "../platform/volumeKeys.js";
import { useWordCard } from "./reader/useWordCard.js";
import { useOutline } from "./reader/useOutline.js";
import { bookmarkScreens, wordScreens } from "./reader/annotations/bookPlace.js";
import { ContentsPanel } from "./reader/annotations/ContentsPanel.js";
import { ContentsTab } from "./reader/annotations/ContentsTab.js";
import { ExportButton } from "./reader/annotations/ExportButton.js";
import { HighlightsTab } from "./reader/annotations/HighlightsTab.js";
import {
  SearchField,
  SearchResults,
  searchStatus,
  useTextSearch,
} from "./reader/annotations/SearchBox.js";
import { useJump } from "./reader/annotations/useJump.js";
import { pageShift, useHeldPage } from "./reader/heldPage.js";
import { MarginMarks } from "./reader/annotations/MarginMarks.js";
import { bookmarkPlace, headingAt } from "./reader/annotations/places.js";
import { Ribbon } from "./reader/annotations/Ribbon.js";
import { useAnnotations } from "./reader/annotations/useAnnotations.js";
import { pageBounds, type Sel, selRange } from "./reader/annotations/selection.js";
import { HighlightBar } from "./reader/annotations/HighlightBar.js";
import { NotePop } from "./reader/annotations/NotePop.js";
import {
  highlightAt,
  highlightedTokens,
  HighlightLayer,
  NoteMarks,
  type PlacedHighlight,
  placeHighlights,
  wordSpan,
} from "./reader/annotations/HighlightLayer.js";
import {
  SelectionBar,
  selBox,
  selectedWords,
  sentenceRun,
} from "./reader/annotations/SelectionBar.js";
import { SelectionLayer } from "./reader/annotations/SelectionLayer.js";
import { wordEl } from "./reader/annotations/wordIndex.js";
import { type PairMark, TranslatePop } from "./reader/annotations/TranslatePop.js";
import { useHoldSelect } from "./reader/annotations/useHoldSelect.js";
import {
  formLine,
  glossTargets,
  headingMap,
  type HelpLevel,
  helpLevel,
  hitsInSentence,
  paragraphStarts,
  relabelKey,
  seenShare,
  type SegmentPlan,
  type SentencePairs,
  textDifficulty,
  wordOrderNote,
} from "@app/core";
import { type GrammarTopic, grammarTopic } from "@app/content";
import {
  AnchoredPopover,
  Button,
  EmptyState,
  Reader,
  readingThemeStyle,
  type ReaderMode,
  scrollBehavior,
  SideBySide,
  Skeleton,
  type StructureNote,
  Tabs,
  WordInspector,
  useToast,
} from "@app/ui";
import { useServices } from "../services/context.js";
import { storySlugOf } from "../services/stories.js";
import type { InspectorEntry } from "../services/types.js";
import { notesFor } from "./GrammarNotes.js";
import {
  type MarginMark,
  hitsForTopic,
  levelFromVocabulary,
  marginMarks,
  noteRecentTopic,
  readRecentTopics,
  suggestTopics,
  topicsInText,
} from "./reader/grammarMarks.js";
import { FocusChip, MarkCard } from "./reader/ReaderGrammar.js";
import { type MenuView, ReaderMenu, ShortcutsDialog } from "./reader/ReaderMenu.js";
import { TextDetailsDialog } from "./library/TextDetailsDialog.js";
import { ReadingSettings } from "./reader/ReadingSettings.js";
import { NewsCredit } from "./reader/NewsCredit.js";
import { StoryCredit } from "./reader/StoryCredit.js";
import { WordGrammar } from "./reader/WordGrammar.js";
import { prefsStyle, useReaderPrefs } from "./reader/readerPrefs.js";
import "./reader/reader.css";
import { SentencePanel, SimplifyPage } from "./ReaderAI.js";
import { useAIReady } from "./StoryForm.js";
import { writeLastText } from "../lastText.js";
import { useDebounced } from "../useDebounced.js";
import { useStableHandler } from "../useStableHandler.js";
import { useWordActions } from "./useWordActions.js";
import { TextComplete } from "./TextComplete.js";
import { errorText, underlyingError } from "../services/errors.js";
import { recordError } from "../feedback/feedback.js";
import { usePageHeader, useShell } from "../shell/ShellContext.js";
import { liftAboveSheet } from "../shell/revealAboveSheet.js";
import { useReaderAudio } from "../audio/ReaderAudio.js";
import { useCanAddTexts } from "../platform/canAddTexts.js";
import { readLocal, writeLocal } from "../storage/local.js";
import { isWord, type PageView, useReadingSession } from "./readingSession.js";
import { usePlaceSave } from "./reader/usePlaceSave.js";
import { ReaderLeave, rememberReader, takeReaderReturn } from "./reader/readerReturn.js";
import { dictionaryCard, useWordEntry } from "./reader/WordEntry.js";
import { DictionaryMissing } from "./reader/DictionaryMissing.js";
import { SentenceTab } from "./reader/SentenceTab.js";
import { onFullScreenLeft, setFullScreen } from "../platform/fullScreen.js";
import { setReadingFacts } from "../feedback/readingFacts.js";
import { pageNeedsHelp } from "./reader/pageNeedsHelp.js";
import { useSoundUnlock } from "../practice/feel.js";
import { useBackClose } from "../shell/backStack.js";
import { isTourTap } from "../shell/tourTap.js";
import { currentDevice } from "../platform/index.js";
import { UpLink, useGoUp } from "../shell/UpLink.js";
import { topicsReadyChanged } from "./grammar/topicReady.js";

/** Scroll's line: how far through the text the place is, and the minutes of it not read yet. */
const throughLine = (pct: number, minutes: number) =>
  `You are at ${pct}% of the text · ${minutes} min left`;
/** From this many tapped words, the end of the text offers to practice them. */
const PRACTICE_FROM = 2;
const HARD_SEEN = "vuurtoren-hard-seen:";
/** On a phone the reading controls go again after this long without a touch on them. */
const CONTROLS_IDLE_MS = 4000;
/** On a computer the bar's reading tools fade after this long without the mouse or a key. */
const TOOLS_IDLE_MS = 3000;
const READING_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  " ",
  "PageUp",
  "PageDown",
]);
/** A phone-sized window: the reader opens there with its controls hidden. */
const phoneWide = () =>
  window.matchMedia?.("(max-width: 699px), (max-height: 559px)").matches === true;

/** No search spans: one array, so the layer is not drawn again for an empty one. */
const NO_SPANS: readonly { first: number; last: number }[] = [];

/** Contents' column on a computer (reader.css, .contents-panel). */
const CONTENTS_W = 330;
/**
 * Contents and the word card both open leave the text this much room at least, or opening one
 * closes the other: a 480 px column and its margins (1440 px keeps both, 1024 px does not).
 */
const ROOM_FOR_BOTH = 480 + 44;

/** A menu or a sheet is open, so the bar stays. */
const toolsInUse = () =>
  document.querySelector(
    '.topbar [aria-expanded="true"], [role="menu"], [role="dialog"], [role="alertdialog"]',
  ) !== null;

/** The sentence numbers of a page's words, in text order. */
function sentencesOf(p: SegmentPlan, tokens: readonly { sent: number }[]): number[] {
  return [...new Set(p.tokens.map((t) => tokens[t.i]?.sent).filter((s) => s !== undefined))].sort(
    (a, b) => a - b,
  );
}

const HELP_LABEL: Record<HelpLevel, string> = {
  off: "Off",
  new: "New words",
  shaky: "New words and words you're learning",
  most: "Most words",
};
/** Gloss mode translates at least this many words on a page (unless the dial is off). */
const GLOSS_MIN = 2;
const MODES = [
  { value: "read", label: "Read" },
  { value: "cloze", label: "Cloze" },
  { value: "gloss", label: "Gloss" },
  { value: "side", label: "Side by side", short: "Side" },
] as const;

/**
 * Elements that use the arrow keys themselves, so ← → do not turn the page there. A plain button
 * (the ribbon, ⋯, Contents, a row in it) does not: after a click on one the arrows still turn.
 */
const WIDGET_SELECTOR = [
  "input",
  "textarea",
  "select",
  "[contenteditable=true]",
  "[data-tok]",
  "[role=dialog]",
  "[role=alertdialog]",
  "[role=slider]",
  "[role=tab]",
  "[role=radio]",
  "[role=menuitem]",
  "[role=menuitemradio]",
  "[role=menuitemcheckbox]",
  "[role=listbox]",
  "[role=option]",
  "[role=combobox]",
  "[role=spinbutton]",
].join(",");
/** Overlays that own Esc (closing them must not also clear the selection). */
const OVERLAY_SELECTOR =
  "[role=dialog],[role=alertdialog],[role=listbox],[role=option],[role=combobox],[role=menu]";

/**
 * Where a margin mark's popover goes: under the line of the last marked word, from the reading
 * column's left edge, so the underlined words stay visible above it.
 */
function belowHits(tokens: readonly number[]): DOMRect {
  const reader = document.querySelector(".k-reader")?.getBoundingClientRect();
  let best: DOMRect | null = null;
  for (const i of tokens) {
    const r = document.querySelector(`.k-reader [data-i="${i}"]`)?.getBoundingClientRect();
    if (r && (!best || r.bottom > best.bottom)) best = r;
  }
  if (!best || !reader) return reader ?? new DOMRect();
  return new DOMRect(reader.left, best.top, 0, best.height);
}

/**
 * Route component. Keying the page on the text id makes TanStack's reuse of the mounted
 * component (only `$textId` changed) start from a clean slate: segment, selection, answers
 * and counters of the previous text never carry over.
 */
export function ReaderRoute() {
  const { textId } = useParams({ from: "/read/$textId" });
  const { done } = useSearch({ from: "/read/$textId" });
  return <ReaderPage key={textId} textId={textId} startDone={done === "1"} />;
}

/**
 * Reader page: the whole text as one flow, in Book or in Scroll. Its controls live in the shell's top bar (one slim reader
 * bar: title, "82% known", Read | Cloze | Gloss | Side by side, Aa, …); the word inspector
 * slides in from the right when a word is chosen.
 */
export function ReaderPage({ textId, startDone = false }: { textId: string; startDone?: boolean }) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const goUp = useGoUp();
  const {
    mode,
    setMode,
    toolbarEl,
    inspectorEl,
    inspectorOpen,
    setInspectorAvailable,
    setInspectorOpen,
  } = useShell();
  const aiReady = useAIReady();

  const reading = useQuery({
    queryKey: ["reading", textId],
    queryFn: () => services.getReading(textId),
  });
  // What the text failed on, as the program said it: shown small and kept for a report.
  const readingError = reading.isError && !reading.data ? reading.error : null;
  const readingErrorDetails = readingError ? underlyingError(readingError) : undefined;
  useEffect(() => {
    if (readingError) recordError(underlyingError(readingError) ?? errorText(readingError));
  }, [readingError]);
  // A phone without a server can't prepare a text: it waits for the computer's analysis, and
  // opens here by itself when a sync brings it (the sync refreshes every query).
  const canAdd = useCanAddTexts();
  const listed = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: reading.isError && !canAdd,
  });
  const waitingForComputer =
    !canAdd && listed.data?.some((t) => t.id === textId && !t.analyzed) === true;

  // Back from a grammar topic this reader opened: the same page, the same word.
  const [back] = useState(() => takeReaderReturn(textId));
  const [segment, setSegment] = useState<number | null>(back?.segment ?? null);
  const [selected, setSelected] = useState<number | null>(back?.selected ?? null);
  /**
   * Words opened from the card (its base verb, a family word): the card shows the last one,
   * "← back" and Esc / Android Back go back one. Cleared when another word of the text is tapped or
   * the card closes.
   */
  const card = useWordCard(back?.card);
  const { stack, openWord, backWord, close: closeCard } = card;
  /** The restored word's sheet has not opened yet: closing logic must not clear it. */
  const restoring = useRef(back?.selected != null);
  /** The "this text is hard for you" note was closed for this text. */
  const [hardSeen, setHardSeen] = useState(() => readLocal(`${HARD_SEEN}${textId}`) === "1");
  /** The help note was offered on the first page: it stays until it is dismissed. */
  const [hardOffered, setHardOffered] = useState(false);
  /** Bumped when the plan is deliberately recomputed (new-word budget changed). */
  const [epoch, setEpoch] = useState(0);
  /** Grammar: the focus topic, the open margin mark and the focus hit jumped to. */
  const [focusTopic, setFocusTopic] = useState<GrammarTopic | null>(() =>
    back?.focusTopic ? (grammarTopic(back.focusTopic) ?? null) : null,
  );
  const [openMark, setOpenMark] = useState<{ sent: number; el: HTMLElement } | null>(null);
  const [hitIndex, setHitIndex] = useState<number | null>(null);

  const data = reading.data;
  const plans = data?.plans;
  // Headings: the text's outline, or the guess for an old imported text (never written).
  const outline = useOutline(data?.text);
  const headings = useMemo(() => (outline.length ? headingMap(outline) : undefined), [outline]);
  // Export saves through a download, which saves nothing in the Android app yet: no Export there.
  const [canExport] = useState(() => currentDevice().kind !== "android");
  // Wait for a settled (not refetching) result before starting, so a stale cached plan or
  // resume point is never used.
  const settled = data != null && !data.analysisPending && !reading.isFetching;
  // Resume at the saved place (kept to the word), else the next segment to
  // read, clamped to the available segments.
  const resume = Math.min(
    data?.text.place?.segment ?? data?.text.lastSegment ?? 0,
    Math.max(0, (plans?.length ?? 1) - 1),
  );
  if (segment === null && settled) setSegment(resume);
  /** The flow opens on this word once: back from grammar, or the saved place. */
  const [startPlace, setStartPlace] = useState<{ char: number } | null>();
  if (startPlace === undefined && settled && data) {
    const sel = back?.selected != null ? data.tokens[back.selected] : undefined;
    setStartPlace(
      sel && back
        ? { char: sel.start }
        : data.text.place?.segment === resume
          ? data.text.place
          : null,
    );
  }
  const current = segment ?? resume;
  /** Save where we are before a grammar link leaves the reader (Back returns here). */
  const leaveFor = (topic: string) =>
    rememberReader({
      textId,
      segment: current,
      selected,
      focusTopic: focusTopic?.id ?? null,
      topic,
      card: { stack },
    });

  // The plan of the current segment is frozen when the segment starts: answers are keyed by
  // token index, so word actions or a window-focus refetch must not move clozes or amber
  // words under the learner. It is refreshed on segment change or when `epoch` changes.
  const livePlan = plans?.[current];
  const [frozen, setFrozen] = useState<{
    segment: number;
    epoch: number;
    plan: SegmentPlan;
  } | null>(null);
  if (
    livePlan &&
    segment !== null &&
    (frozen === null || frozen.segment !== current || frozen.epoch !== epoch)
  ) {
    setFrozen({ segment: current, epoch, plan: livePlan });
  }
  const plan =
    frozen && frozen.segment === current && frozen.epoch === epoch ? frozen.plan : undefined;

  useEffect(() => {
    if (data?.analysisPending) return;
    setInspectorAvailable(true);
    // Back from a grammar topic with a word selected: its sheet opens again, as it was.
    if (back?.selected != null) setInspectorOpen(true);
    return () => {
      setInspectorAvailable(false);
      setInspectorOpen(false);
    };
  }, [setInspectorAvailable, setInspectorOpen, back?.selected, data?.analysisPending]);
  useEffect(() => writeLastText(textId), [textId]);

  // Reading comforts (per device) and reading focus mode.
  const [prefs, setPrefs] = useReaderPrefs();
  // The end of a text plays the chime: wake the sound on the reader's first tap or key, as
  // Practice does (browsers keep audio asleep until a gesture).
  useSoundUnlock();
  const [readingFocus, setReadingFocus] = useState(false);
  // Both page modes show the text as one flow: Book turns it (BookPages.tsx), Scroll scrolls it
  // (ScrollFlow.tsx). While the analysis runs the text shows plain instead (below).
  const flow = !data?.analysisPending;
  const book = prefs.pages === "turn" && flow;
  // The flow: every segment's plan, the current one held as it was frozen.
  const flowPlans = useMemo(
    () => (plan ? (plans ? plans.map((p, i) => (i === current ? plan : p)) : [plan]) : []),
    [plans, plan, current],
  );
  // Side by side in the book: the whole flow as one plan.
  const flowPlan = useMemo(
    () =>
      flowPlans.length > 1
        ? {
            ...flowPlans[0]!,
            segment: { ...flowPlans[0]!.segment, charEnd: flowPlans.at(-1)!.segment.charEnd },
            tokens: flowPlans.flatMap((p) => p.tokens),
          }
        : plan,
    [flowPlans, plan],
  );
  const bookRef = useRef<BookHandle | null>(null);
  const scrollRef = useRef<ScrollHandle | null>(null);
  const [bookAt, setBookAt] = useState({ screen: 0, screens: 1 });
  /** The words on screen, from Book or Scroll. In Scroll null until the reader has scrolled. */
  const [at, setAt] = useState<FlowAnchor | null>(null);
  /** The same, also when the text opens and when its lines move. The place is never read from it. */
  const [screenWords, setScreenWords] = useState<{ first: number; last: number } | null>(null);
  const showWords = (a: FlowAnchor | null) =>
    setScreenWords(a?.first == null || a.last == null ? null : { first: a.first, last: a.last });
  /** How far the text is lifted so the tapped word shows above the word sheet. */
  const [lift, setLift] = useState(0);
  // Book and Scroll switched mid-text, or the text planned again: the flow opens on the same word.
  const [shownFlow, setShownFlow] = useState({ book, epoch });
  if (shownFlow.book !== book || shownFlow.epoch !== epoch) {
    setShownFlow({ book, epoch });
    if (at) setStartPlace({ char: at.char });
    if (shownFlow.book !== book) {
      setAt(null);
      setScreenWords(null);
      setLift(0);
    }
  }
  /** Where the flow opens: the saved word, else the start of the resume segment. */
  const flowStart = plan ? { char: startPlace?.char ?? plan.segment.charStart } : null;
  const { onOpen, savePlaceSoon, onPass, forgetPlace } = usePlaceSave(textId, plans, current);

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
  /** The characters on screen, from its first word to the end of its last. */
  const screenRange = useMemo(() => {
    const first = screenWords ? data?.tokens[screenWords.first] : undefined;
    const last = screenWords ? data?.tokens[screenWords.last] : undefined;
    return first && last ? { start: first.start, end: last.end } : null;
  }, [screenWords, data?.tokens]);
  // The session calls these only from events and effects, so they may use what is defined below.
  const session = useReadingSession({
    textId,
    data,
    plan,
    current,
    mode,
    startDone,
    anchorChar: at?.char,
    screen: screenRange,
    view: (seg) => pageView(seg),
    setSegment,
    onFinished: () => {
      resetSegmentState();
      setInspectorOpen(false);
    },
    onPass,
  });
  const { revealed, credits, pageTaps, finishing, complete, setComplete, wpm, resetPage } = session;
  const resetSegmentState = useCallback(() => {
    setOpenMark(null);
    setHitIndex(null);
    setSelected(null);
    resetPage();
  }, [resetPage]);

  usePageHeader(data?.text.title ?? "Reading", {
    reader: !complete && !data?.analysisPending,
    // While the text is open the bar's own title is the h1 (it stands after Contents).
    heading: !data?.analysisPending && complete,
  });

  // The whole text's coverage: once per change of the plans, not on every render.
  const difficulty = useMemo(
    () => (plan ? textDifficulty(plans ?? [plan]) : { coverage: 0 }),
    [plans, plan],
  );
  // The ranges seen for 2 s on every device before this visit, for the minutes left. Not kept
  // after the visit: the next one asks again, with this visit's ranges in it.
  const seenBefore = useQuery({
    queryKey: ["seenRanges", textId],
    queryFn: async () => (await services.seenRanges?.(textId)) ?? [],
    gcTime: 0,
  });
  const { visitSeen } = session;
  // The minutes left as the library counts them, from the characters not seen yet, in Book and
  // in Scroll. Pages read on an app from before seen ranges count as seen from the start.
  const minutes = useMemo(() => {
    if (!data || !seenBefore.data) return null;
    const legacy = Math.min(data.text.legacySegment ?? 0, data.plans.length);
    const legacyEnd = legacy > 0 ? (data.plans[legacy - 1]?.segment.charEnd ?? 0) : 0;
    const share = seenShare(
      [{ start: 0, end: legacyEnd }, ...seenBefore.data, ...visitSeen],
      data.text.content.length,
    );
    return minutesLeft(
      { ...data.text, pages: data.plans.length, seenShare: share, rangesRecorded: true },
      wpm,
    );
  }, [data, wpm, seenBefore.data, visitSeen]);
  // Book's one line, the only counter there: the screen on show and the minutes left.
  const timeLeft = useMemo(() => {
    if (!book || !data || minutes === null) return null;
    return {
      page: `${bookAt.screen + 1} of ${Math.max(1, bookAt.screens)}`,
      left: `${minutes} min left`,
    };
  }, [book, data, minutes, bookAt.screen, bookAt.screens]);
  // Scroll mode's one line: the share of the words before the first word on screen (the place,
  // not what was read), and the minutes left.
  const flowChar = at?.char ?? flowStart?.char;
  const scrollLeft = useMemo(() => {
    if (book || !data || flowChar === undefined || minutes === null) return null;
    let words = 0;
    let before = 0;
    for (const p of flowPlans)
      for (const t of p.tokens) {
        if (!isWord(t)) continue;
        words++;
        if ((data.tokens[t.i]?.start ?? 0) < flowChar) before++;
      }
    const pct = words > 0 ? Math.round((before / words) * 100) : 0;
    return throughLine(pct, minutes);
  }, [book, data, flowPlans, flowChar, minutes]);
  /**
   * The reading controls: hidden by a tap in the middle of the page, and on a phone hidden when
   * the reader opens and again after a page turn or a few seconds. What stays is the paper's margin
   * rows: the title with Reading controls (⋯), and the page with the time left.
   */
  const [bare, setBare] = useState(phoneWide);
  /** Scroll, at the end of the text: the lift that could not become scroll. It stays meanwhile. */
  const liftRest = useRef(0);
  // Not on the finish screen: it is a normal page that scrolls, with the credit at its end.
  // Scroll has the book's margin row and quiet controls too.
  useEffect(() => {
    if (!flow || complete) return;
    const root = document.documentElement;
    root.dataset["book"] = "";
    if (bare) root.dataset["bookBare"] = "";
    return () => {
      delete root.dataset["book"];
      delete root.dataset["bookBare"];
    };
  }, [flow, bare, complete]);
  // Bars down: ⋯ and the ribbon float where the bar has them, so nothing moves (on a phone
  // reader.css moves them up into the camera band). The bar keeps its layout while it is slid away,
  // so its buttons are measured there, its slide taken off.
  const marginRef = useRef<HTMLDivElement>(null);
  const [floatAt, setFloatAt] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    if (!flow || !bare || complete) return;
    /** How far an element is moved by its slide or fade-in right now. */
    const shift = (el: Element) => {
      const t = getComputedStyle(el).transform;
      const m = t && t !== "none" ? new DOMMatrixReadOnly(t) : null;
      return { x: m?.m41 ?? 0, y: m?.m42 ?? 0 };
    };
    const place = () => {
      const el = marginRef.current;
      const bar = document.querySelector<HTMLElement>(".topbar");
      if (!el || !bar) return;
      const s = shift(el);
      const box = el.getBoundingClientRect();
      // The page moved up for the keyboard (heldPage.ts) takes the margin row with it, not the bar.
      const margin = { left: box.left - s.x, top: box.top - s.y + pageShift(pageRef.current) };
      const slide = shift(bar);
      const vars: Record<string, string> = {};
      let leftmost = box.width;
      for (const [name, selector] of [
        ["more", '.rbar-tools [aria-label="More reading options"]'],
        ["ribbon", ".rbar-tools > .ribbon"],
      ] as const) {
        const button = bar.querySelector(selector);
        // No ribbon without bookmarks on this device.
        if (!button) continue;
        const r = button.getBoundingClientRect();
        // Not laid out (focus mode, no layout): the float keeps its own corner.
        if (!r.width) {
          setFloatAt(null);
          return;
        }
        vars[`--float-${name}-x`] = `${r.left - slide.x - margin.left}px`;
        vars[`--float-${name}-y`] = `${r.top - slide.y - margin.top}px`;
        vars[`--float-${name}-w`] = `${r.width}px`;
        vars[`--float-${name}-h`] = `${r.height}px`;
        leftmost = Math.min(leftmost, r.left - slide.x - margin.left);
      }
      // The title's room ends 8 px before the float's first button.
      vars["--float-reserve"] = `${box.width - leftmost + 8}px`;
      setFloatAt(vars);
    };
    place();
    // Again when the bar's buttons settle: the window or the bar resized, the fonts loaded.
    window.addEventListener("resize", place);
    const bar = document.querySelector(".topbar");
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (bar) seen?.observe(bar);
    let live = true;
    void document.fonts?.ready.then(() => live && place());
    return () => {
      live = false;
      window.removeEventListener("resize", place);
      seen?.disconnect();
    };
  }, [flow, bare, complete, book, readingFocus, canBookmark, toolbarEl, plan]);
  // On a phone the controls go again after a few seconds without a touch on them, unless a menu
  // or a sheet of theirs is open.
  useEffect(() => {
    if (!flow || bare || !phoneWide()) return;
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (toolsInUse()) later();
        else setBare(true);
      }, CONTROLS_IDLE_MS);
    };
    later();
    const bar = document.querySelector(".topbar");
    bar?.addEventListener("pointerdown", later);
    return () => {
      window.clearTimeout(timer);
      bar?.removeEventListener("pointerdown", later);
    };
  }, [flow, bare]);
  // On a computer the bar's reading tools fade after a few seconds of reading and come back on
  // a mouse move near the top or any key; Back to library stays.
  useEffect(() => {
    if (phoneWide()) return;
    const root = document.documentElement;
    let timer = 0;
    const calm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (toolsInUse()) calm();
        else root.dataset["readerCalm"] = "";
      }, TOOLS_IDLE_MS);
    };
    const wake = () => {
      delete root.dataset["readerCalm"];
      calm();
    };
    // The keys that turn pages are reading, not asking for the tools.
    const key = (e: KeyboardEvent) => {
      if (!READING_KEYS.has(e.key)) wake();
    };
    const move = (e: MouseEvent) => {
      if (e.clientY < 120 || !("readerCalm" in root.dataset)) wake();
    };
    calm();
    window.addEventListener("mousemove", move);
    window.addEventListener("keydown", key);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("keydown", key);
      delete root.dataset["readerCalm"];
    };
  }, []);
  // The "…" menu (and its grammar view), the shortcuts list and Simplify this part.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuView, setMenuView] = useState<MenuView>("menu");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [simplifyAt, setSimplifyAt] = useState<number | null>(null);
  useBackClose(simplifyAt !== null, () => setSimplifyAt(null));
  /** A book on the Android phone is full screen while open (below); focus mode leaves it so. */
  const phoneBook = useRef(false);
  useEffect(() => {
    if (!readingFocus) return;
    document.documentElement.dataset["readingFocus"] = "";
    // The whole screen: no system bars, no window frame (fullScreen.ts).
    setFullScreen(true);
    const stop = onFullScreenLeft(() => setReadingFocus(false));
    return () => {
      stop();
      // The phone's book stays full screen after focus mode (below).
      if (!phoneBook.current) setFullScreen(false);
      delete document.documentElement.dataset["readingFocus"];
    };
  }, [readingFocus]);
  // A book on the Android phone fills the screen while it's open: no status or navigation bar
  // (a swipe from the edge shows them for a moment). Not tied to the controls: bars coming and
  // going would move the text. Scroll too, so both modes look the same.
  useEffect(() => {
    if (!flow || !window.VuurtorenScreen || !phoneWide()) return;
    phoneBook.current = true;
    setFullScreen(true);
    return () => {
      phoneBook.current = false;
      setFullScreen(false);
    };
  }, [flow]);
  // Android's back gesture leaves focus mode first.
  useBackClose(readingFocus, () => setReadingFocus(false));

  // Esc steps back one layer: the selected word, then the grammar shown, then focus mode.
  // j/k/arrows from nowhere move focus into the text; Ctrl/Cmd +/− change the text size; F
  // toggles focus mode. Keys that belong to a control (slider, tabs, select, buttons, dialogs)
  // are left alone.
  const keyState = useRef({
    selected,
    focusTopic,
    readingFocus,
    size: prefs.size,
    stacked: stack.length,
  });
  useEffect(() => {
    keyState.current = {
      selected,
      focusTopic,
      readingFocus,
      size: prefs.size,
      stacked: stack.length,
    };
  });
  /** Turns the page (set below, once the page's navigation is known). */
  const stepRef = useRef<(dir: 1 | -1) => void>(() => {});
  /** The / key: the search field, in Contents (set below). */
  const searchKeyRef = useRef<() => void>(() => {});
  /** The ribbon's tap, for the B key: only while the text is open, not on the finish screen. */
  const bookmarkRef = useRef(toggleBookmark);
  useEffect(() => {
    bookmarkRef.current = flow && !complete ? toggleBookmark : () => {};
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      const st = keyState.current;
      if (e.key === "Escape") {
        if (t?.closest(OVERLAY_SELECTOR)) return;
        if (st.selected === null && st.focusTopic) {
          setFocusTopic(null);
          setHitIndex(null);
          return;
        }
        if (st.selected === null && st.readingFocus) {
          setReadingFocus(false);
          return;
        }
        // A word opened from the card: back one word first.
        if (st.stacked > 0) {
          backWord();
          return;
        }
        // Then the card closes.
        setInspectorOpen(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && ["+", "=", "-", "0"].includes(e.key)) {
        e.preventDefault();
        setPrefs({ size: e.key === "0" ? 2 : st.size + (e.key === "-" ? -1 : 1) });
        return;
      }
      const typing = t?.closest("input, textarea, select, [contenteditable=true]");
      if (
        (e.key === "f" || e.key === "F") &&
        !typing &&
        !t?.closest(OVERLAY_SELECTOR) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setReadingFocus((v) => !v);
        return;
      }
      if (
        (e.key === "b" || e.key === "B") &&
        !typing &&
        !t?.closest(OVERLAY_SELECTOR) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        // Held down, the key repeats: one press is one toggle.
        if (!e.repeat) bookmarkRef.current();
        return;
      }
      if (e.key === "?" && !typing && !t?.closest(OVERLAY_SELECTOR)) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (
        e.key === "/" &&
        !typing &&
        !t?.closest(OVERLAY_SELECTOR) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        searchKeyRef.current();
        return;
      }
      if (t?.closest(WIDGET_SELECTOR) || e.metaKey || e.ctrlKey || e.altKey) return;
      // ← → from outside the text turn the page; inside it they move word by word.
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        stepRef.current(e.key === "ArrowRight" ? 1 : -1);
        return;
      }
      if (e.key === "j" || e.key === "k") {
        const el = document.querySelector<HTMLElement>('[data-tok][tabindex="0"]');
        if (el) {
          e.preventDefault();
          el.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setInspectorOpen, setPrefs, backWord]);

  // Closing the word panel (Esc or its close button) clears the selection and gives the focus
  // back to the word, so reading continues where it was.
  useEffect(() => {
    if (inspectorOpen) {
      restoring.current = false;
      return;
    }
    // Back from grammar: the sheet is about to open again for the restored word.
    if (restoring.current) return;
    const i = keyState.current.selected;
    if (i === null) return;
    setSelected(null);
    closeCard();
    document
      .querySelector<HTMLElement>(`.k-reader [data-i="${i}"]`)
      ?.focus({ preventScroll: true });
  }, [inspectorOpen, closeCard]);

  // The query data always belongs to the current key; keepPreviousData only avoids a flash, so
  // placeholder data (the previously selected word) is treated as "still loading".
  const inspect = useQuery({
    queryKey: ["inspect", textId, selected],
    queryFn: () => services.inspect(textId, selected as number),
    enabled: selected !== null,
    placeholderData: keepPreviousData,
  });
  const entry: InspectorEntry | null =
    selected !== null && !inspect.isPlaceholderData ? (inspect.data ?? null) : null;
  const opened = stack.at(-1) ?? null;
  const openedEntry = useQuery({
    queryKey: ["inspect-word", opened],
    queryFn: () => services.inspectWord(opened as string),
    enabled: opened !== null,
  });
  /** What the card shows: the word opened from the card, else the text's word. */
  const shown: InspectorEntry | null = opened ? (openedEntry.data ?? null) : entry;
  /** The shown word's dictionary entry, for the card's parts (one request, shared). */
  const dict = useWordEntry(shown?.lemma, shown?.pos ?? "");
  /** What the page's form is ("doet … open · present, ze"), for the text's own word. */
  const formInfo = !opened && selected !== null && data ? formLine(data.tokens, selected) : null;

  // Reader settings: the help dial (which words get a translation) and the new-word budget.
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const [helpDraft, setHelpDraft] = useState<number | null>(null);
  const help = helpDraft ?? settingsQ.data?.help ?? 0.25;
  // The English is asked for where the slider rests, not at each step on the way: each new set
  // of words is a request to the language server, seconds each.
  const glossHelp = useDebounced(help, 300);
  const saveSettings = useMutation({
    mutationFn: (patch: Parameters<typeof services.saveSettings>[0]) =>
      services.saveSettings(patch),
    onSuccess: async (_r, patch) => {
      await qc.invalidateQueries({ queryKey: ["settings"] });
      if ("newWords" in patch) {
        // A new budget re-plans the text: refetch, then start the segment again from the
        // fresh plan (the old answers were keyed to the old blanks).
        await qc.invalidateQueries({ queryKey: ["reading", textId] });
        void qc.invalidateQueries({ queryKey: ["texts"], refetchType: "none" });
        resetSegmentState();
        setEpoch((n) => n + 1);
      }
    },
    onError: (e) => toast("Could not save the reading setting", errorText(e)),
    onSettled: () => setHelpDraft(null),
  });

  // Grammar: hits are detected once per text and stored. The reader shows them as quiet
  // margin marks, or all hits of one focus topic.
  // They are also loaded when a word is selected, as context for "Explain this sentence".
  const marksOn = settingsQ.data?.grammarMarks ?? true;
  // Hits of an older grammar version stay shown while the newer ones are made.
  const storedGrammarQ = useQuery({
    queryKey: ["grammar", "stored", textId],
    queryFn: () => services.storedGrammar?.(textId) ?? null,
    enabled: data != null && !data.analysisPending && services.storedGrammar != null,
    staleTime: Infinity,
  });
  const grammarQ = useQuery({
    queryKey: ["grammar", "text", textId],
    queryFn: () => services.textGrammar(textId),
    enabled: data != null && !data.analysisPending,
    staleTime: Infinity,
    retry: 1,
    placeholderData: () => storedGrammarQ.data ?? undefined,
  });
  // Fresh hits can make a grammar topic ready for practice.
  const hitsAt = grammarQ.isSuccess && !grammarQ.isPlaceholderData ? grammarQ.dataUpdatedAt : 0;
  useEffect(() => {
    if (hitsAt) topicsReadyChanged(qc);
  }, [hitsAt, qc]);
  // For a report sent from here: what this device shows, to compare with another's.
  useEffect(() => {
    if (!data || !plan) return;
    setReadingFacts({
      text: textId,
      analyzer: data.text.analyzerVersion ?? "unknown",
      analysedAt: data.text.analyzedAt ? new Date(data.text.analyzedAt).toISOString() : "unknown",
      words: data.tokens.filter((t) => t.is_word).length,
      page: `${current + 1} of ${data.plans.length}`,
      mode,
      staircase: data.staircase,
      pageCoverage: Math.round(plan.coverage * 1000) / 1000,
      highlighted: plan.introduce.length,
      glossed: plan.gloss.length,
      clozes: plan.clozes.length,
      grammarHits: grammarQ.data?.length ?? "not loaded",
      prefs,
    });
  }, [data, plan, current, mode, prefs, grammarQ.data, textId]);
  useEffect(() => () => setReadingFacts(null), []);
  const hits = useMemo(() => grammarQ.data ?? [], [grammarQ.data]);
  // The text's levels, apart: its words (frequency bands) and its grammar.
  const ranksQ = useQuery({
    queryKey: ["starter-ranks"],
    queryFn: () => starterRanks(),
    staleTime: Infinity,
  });
  // A story has its levels from its own analysis, the same as on its cover.
  const storyQ = useQuery({
    queryKey: ["stories"],
    queryFn: () => services.storyShelf(),
    enabled: !!storySlugOf(data?.text.sourceRef),
  });
  const aboutText = useMemo(() => {
    if (!data) return null;
    const slug = storySlugOf(data.text.sourceRef);
    const story = slug ? storyQ.data?.find((c) => c.slug === slug) : undefined;
    const words = story
      ? story.wordsLevel
      : ranksQ.data
        ? roughTextLevel(data.tokens, ranksQ.data)
        : null;
    const levels = levelsLine(words, story ? story.grammarLevel : grammarLevel(hits));
    const count = `${data.text.wordCount.toLocaleString("en")} words`;
    return levels ? `${levels} · ${count}` : count;
  }, [data, ranksQ.data, hits, storyQ.data]);
  const learnerQ = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  const [recent, setRecent] = useState(readRecentTopics);
  const markContext = useMemo(
    () => ({
      level: levelFromVocabulary(learnerQ.data?.vocabEstimate),
      recentTopics: new Set(recent),
    }),
    [learnerQ.data?.vocabEstimate, recent],
  );
  const selectedSent = selected !== null ? data?.tokens[selected]?.sent : undefined;
  const sentenceGrammar = useMemo(
    () =>
      selectedSent === undefined
        ? []
        : notesFor(hitsInSentence(hits, selectedSent)).map(({ topic, note }) => ({
            id: topic.id,
            title: topic.title,
            note,
          })),
    [hits, selectedSent],
  );

  // Translations by mode: Read shows none (clean text; click a word for its meaning), Cloze
  // only the blanks' meanings (the hint), Gloss whatever the dial selects.
  // Blanks: always in Cloze mode; in Gloss mode only when the user turns them on.
  const blanks = mode === "cloze" || (mode === "gloss" && (settingsQ.data?.glossClozes ?? false));
  // The segments that get their English, in the order they are asked for: the current one, three
  // ahead (a spread shows up to four), the one behind. Then the ones asked for before: a segment
  // behind the reader keeps its English, because dropping it moved the text after a turn. One
  // the reader was never near is not asked for: its English would move the text as it lands.
  const near = useMemo(
    () => [current, current + 1, current + 2, current + 3, current - 1].filter((k) => !!plans?.[k]),
    [plans, current],
  );
  // What was asked for counts for one way of asking. A new plan (`epoch`), mode or help setting
  // lays the text out again anyway, and keeping the list would ask for all of it again at once.
  // A new text mounts a new ReaderPage (its key). "Read it again" keeps the list: those answers
  // are here.
  const askKey = [epoch, mode, glossHelp, blanks, prefs.clozeMeaning].join();
  const [asked, setAsked] = useState<{ key: string; segs: number[] }>({ key: askKey, segs: [] });
  const helpSegs = useMemo(() => {
    const before = asked.key === askKey ? asked.segs : [];
    return [...near, ...before.filter((k) => !near.includes(k) && !!plans?.[k])];
  }, [near, asked, askKey, plans]);
  // The words that get help, per segment. One query per segment, so moving on fetches only the
  // new one.
  const glossSets = useMemo(() => {
    if (!plan) return [];
    return helpSegs
      .map((k): [number, SegmentPlan] => [k, k === current ? plan : plans![k]!])
      .map(([seg, p]) => {
        let idx: number[] = [];
        // Detached particles ("op" in "bel ... op") share their verb's translation: show it once.
        if (mode === "gloss") {
          const dial = glossTargets(
            p.tokens.filter((t) => data?.tokens[t.i]?.particle_of == null),
            glossHelp,
            GLOSS_MIN,
          );
          idx = blanks ? [...new Set([...dial, ...p.clozes])] : dial;
        } else if (mode === "cloze" && prefs.clozeMeaning) idx = [...p.clozes];
        return { seg, idx: [...new Set(idx)].sort((a, b) => a - b) };
      })
      .filter((g) => g.idx.length > 0);
  }, [plan, plans, current, helpSegs, glossHelp, mode, data?.tokens, blanks, prefs.clozeMeaning]);
  // The segment on screen first; the others once it is in (SPEED: the language server takes
  // seconds per request, and five at once kept the one on screen waiting).
  const glossHere = glossSets.find((g) => g.seg === current);
  /**
   * The token indices of page `seg` whose English is on screen, or null when every word's is
   * (Side by side). A tapped particle is looked up as its verb, so its verb's index counts.
   */
  const englishOnScreen = (seg: number): ReadonlySet<number> | null =>
    mode === "side" ? null : new Set(glossSets.find((g) => g.seg === seg)?.idx ?? []);
  /** How page `seg` shows, for the reading session. */
  const pageView = (seg: number): PageView => ({ blanks, english: englishOnScreen(seg) });
  const glossHereKey = glossHere ? ["glosses", textId, current, glossHere.idx.join(",")] : null;
  const hereReady = !glossHereKey || qc.getQueryState(glossHereKey)?.status === "success";
  const glossData = useQueries({
    queries: glossSets.map((g) => ({
      queryKey: ["glosses", textId, g.seg, g.idx.join(",")],
      queryFn: () => services.glosses(textId, g.idx),
      placeholderData: keepPreviousData,
      enabled: g.seg === current || hereReady,
    })),
    // One value that only changes when an answer does.
    combine: (rs) => rs.map((r) => r.data),
  });
  const { glosses, glossNotes } = useMemo(() => {
    const text: Record<number, string> = {};
    const notes: Record<number, string> = {};
    glossSets.forEach((g, k) => {
      for (const i of g.idx) {
        const got = glossData[k]?.[i];
        if (got) text[i] = got.text;
        if (got?.note) notes[i] = got.note;
      }
    });
    return { glosses: text, glossNotes: notes };
  }, [glossSets, glossData]);

  // The pages whose grammar shows: the same ones as the English, in Book too (a spread shows two
  // pages, and a mark sits in the margin, so it does not move the text).
  const grammarPages = useMemo(
    () => helpSegs.map((k) => flowPlans[k]).filter((p) => p !== undefined),
    [helpSegs, flowPlans],
  );
  const pageTokens = useMemo(
    () => new Set(grammarPages.flatMap((p) => p.tokens.map((t) => t.i))),
    [grammarPages],
  );
  // Side by side: the page's sentences with their English and word pairs, and a word-order
  // note per sentence for the structure view.
  const side = mode === "side";

  const audio = useReaderAudio();
  // The sentences that get their English, per segment (the same segments, the same order), one
  // query per segment.
  const pairSets = useMemo(() => {
    if (!plan || !side || !data) return [];
    return helpSegs.map((seg) => ({
      seg,
      sents: sentencesOf(seg === current ? plan : plans![seg]!, data.tokens),
    }));
  }, [plan, plans, current, helpSegs, side, data]);
  const sentenceList = useMemo(() => pairSets.flatMap((p) => p.sents), [pairSets]);
  const pairKey = (p: (typeof pairSets)[number]) => ["pairs", textId, p.seg, p.sents.join(",")];
  // The segment on screen first here too.
  const pairsHere = pairSets.find((p) => p.seg === current && p.sents.length > 0);
  const pairsReady = !pairsHere || qc.getQueryState(pairKey(pairsHere))?.status === "success";
  // Remember what is asked for now. The ones near wait for the current one, so they count once
  // it is in.
  const asking = !plan ? [] : hereReady && pairsReady ? near : [current];
  const askedSegs = asked.key === askKey ? asked.segs : [];
  if (asked.key !== askKey || asking.some((k) => !askedSegs.includes(k)))
    setAsked({ key: askKey, segs: [...new Set([...askedSegs, ...asking])] });
  const pairData = useQueries({
    queries: pairSets.map((p) => ({
      queryKey: pairKey(p),
      queryFn: () => services.sentencePairs(textId, p.sents),
      enabled: p.sents.length > 0 && (p.seg === current || pairsReady),
      staleTime: Infinity,
      // Without pairs because the language server was not ready: ask again until it answers;
      // slowly when every sentence already shows its English (a phone away from its computer).
      refetchInterval: (q: { state: { data?: SentencePairs[] | undefined } }) => {
        const d = q.state.data;
        if (!d?.some((x) => x.retry)) return false;
        return d.some((x) => x.retry && !x.english) ? 4000 : 30_000;
      },
    })),
    combine: (rs) => rs.map((r) => r.data),
  });
  const sentencePairs = useMemo(
    () => new Map(pairData.flatMap((d) => d ?? []).map((x) => [x.sent, x])),
    [pairData],
  );
  // The Sentence tab's word pairs: the English lights up with the Dutch.
  const tabSent = entry && !opened ? data?.tokens[entry.tokenIndex]?.sent : undefined;
  const tabPairsQ = useQuery({
    queryKey: ["pairs", textId, "tab", tabSent],
    queryFn: () => services.sentencePairs(textId, [tabSent as number]),
    enabled: tabSent !== undefined && !sentencePairs.has(tabSent),
    staleTime: Infinity,
  });
  const tabPairs =
    tabSent === undefined ? undefined : (sentencePairs.get(tabSent) ?? tabPairsQ.data?.[0]);
  const orderNotes = useMemo(() => {
    const out = new Map<number, StructureNote>();
    if (!side || !data) return out;
    for (const sent of sentenceList) {
      const n = wordOrderNote(hits, sent, data.tokens);
      if (n) out.set(sent, { label: n.label, note: n.note });
    }
    return out;
  }, [side, data, hits, sentenceList]);

  const marks = useMemo(() => {
    const out = new Map<number, MarginMark>();
    if (!marksOn || focusTopic || side) return out;
    // Each page on its own, so a page keeps its marks while the reader scrolls.
    for (const p of grammarPages) {
      const sents = new Set(sentencesOf(p, data?.tokens ?? []));
      for (const [sent, m] of marginMarks(hits, markContext, sents))
        if (!out.has(sent)) out.set(sent, m);
    }
    return out;
  }, [marksOn, focusTopic, hits, markContext, grammarPages, data?.tokens, side]);
  const markLabels = useMemo(
    () => new Map([...marks].map(([sent, m]) => [sent, `Grammar: ${m.topic.title}`])),
    [marks],
  );
  const openMarkData = openMark ? marks.get(openMark.sent) : undefined;
  // Focus topic: its hits on the pages near the reader (`grammarPages`), in text order (for the
  // highlighting and ‹ ›).
  const focusHits = useMemo(
    () =>
      focusTopic
        ? hitsForTopic(hits, focusTopic).filter((h) => h.tokens.some((i) => pageTokens.has(i)))
        : [],
    [focusTopic, hits, pageTokens],
  );
  const spotlights = useMemo(() => {
    const shown = focusTopic ? focusHits : (openMarkData?.hits ?? []);
    if (shown.length === 0) return undefined;
    const label = focusTopic?.title ?? openMarkData?.topic.title ?? "";
    const out = new Map<number, string>();
    for (const h of shown) for (const i of h.tokens) out.set(i, label);
    return out;
  }, [focusTopic, focusHits, openMarkData]);
  // The pages near the reader change as they read: the hit jumped to stays the same one.
  const [hitsWere, setHitsWere] = useState(focusHits);
  if (plan && hitsWere !== focusHits) {
    setHitsWere(focusHits);
    const hit = hitIndex !== null ? hitsWere[hitIndex] : undefined;
    if (hit) {
      const k = focusHits.indexOf(hit);
      setHitIndex(k >= 0 ? k : null);
    }
  }
  // The count covers the hits on screen.
  const screenHits = useMemo(
    () =>
      screenWords
        ? focusHits.filter((h) =>
            h.tokens.some((i) => i >= screenWords.first && i <= screenWords.last),
          )
        : focusHits,
    [focusHits, screenWords],
  );
  const hitOnScreen = hitIndex === null ? -1 : screenHits.indexOf(focusHits[hitIndex]!);
  const currentHitTokens = useMemo(
    () => new Set(hitIndex !== null ? (focusHits[hitIndex]?.tokens ?? []) : []),
    [hitIndex, focusHits],
  );
  const pickerTopics = useMemo(() => topicsInText(hits), [hits]);
  const suggestedTopics = useMemo(
    () => suggestTopics(pickerTopics, markContext),
    [pickerTopics, markContext],
  );
  const chooseFocus = (topic: GrammarTopic | null) => {
    setOpenMark(null);
    setHitIndex(null);
    setFocusTopic(topic);
    if (topic) {
      noteRecentTopic(topic.id);
      setRecent(readRecentTopics());
    }
  };
  /** "Show in the text" from the Sentence tab: the phone has no margin marks. */
  const focusTopicById = (id: string) => {
    const t = pickerTopics.find((p) => p.topic.id === id)?.topic;
    if (!t) return;
    chooseFocus(t);
    // On a phone the sheet covers the text: close it, so the marks show.
    if (window.matchMedia?.("(max-width: 699px)").matches) {
      setSelected(null);
      closeCard();
    }
  };
  const stepHit = (dir: 1 | -1) => {
    if (focusHits.length === 0) return;
    const n = focusHits.length;
    // The first step goes to a hit on screen, or to the nearest one in that direction.
    const { first: from, last: to } = screenWords ?? { first: 0, last: Infinity };
    const start =
      dir === 1
        ? focusHits.findIndex((h) => h.tokens.some((i) => i >= from))
        : focusHits.findLastIndex((h) => h.tokens.some((i) => i <= to));
    const next =
      hitIndex !== null ? (hitIndex + dir + n) % n : start >= 0 ? start : dir === 1 ? 0 : n - 1;
    setHitIndex(next);
    const first = focusHits[next]?.tokens[0];
    const el = document.querySelector<HTMLElement>(`.k-reader [data-i="${first}"]`);
    el?.scrollIntoView?.({ block: "center", behavior: scrollBehavior() });
    el?.focus({ preventScroll: true });
  };

  // The lift Scroll kept at the end of the text does not carry over to Book.
  useEffect(() => {
    liftRest.current = 0;
  }, [book]);
  // While a word's sheet is open, lift the text so the word stays above its peek, as the sheet
  // slides up and fills with the entry. Pulling the card up or down leaves the text where it is.
  // Scroll lifts too: scrolling would move the place.
  useEffect(() => {
    if (!flow || selected === null || !inspectorOpen) {
      liftRest.current = 0;
      return;
    }
    const sheet = document.querySelector<HTMLElement>(".inspector-panel");
    if (!sheet) return;
    let frame = 0;
    const run = () => {
      // A drag writes the sheet's style on every move, and the peek stays where it is.
      if (sheet.dataset["dragging"] !== undefined) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const word = document.querySelector(
          `.book-flow .k-tok[data-i="${selected}"], .scroll-flow .k-tok[data-i="${selected}"]`,
        );
        const px = liftAboveSheet(word, document.querySelector(".book, .scroll-flow"));
        if (px !== null) setLift(Math.max(px, liftRest.current));
      });
    };
    run();
    // Measured while the sheet still slides up, the word can look clear of it: measure again
    // as the slide goes on, in case it ends before this listens.
    const later = [window.setTimeout(run, 200), window.setTimeout(run, 450)];
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(run) : null;
    ro?.observe(sheet);
    // The sheet's box keeps its size when the entry arrives. Only the peek's height in its style
    // says where the peek comes to rest now.
    const grown = new MutationObserver(run);
    grown.observe(sheet, { attributeFilter: ["style"] });
    sheet.addEventListener("transitionend", run);
    return () => {
      cancelAnimationFrame(frame);
      later.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
      grown.disconnect();
      sheet.removeEventListener("transitionend", run);
    };
  }, [flow, selected, inspectorOpen]);

  // Contents: a column on the left on a computer, a sheet on a phone.
  const pageRef = useRef<HTMLDivElement>(null);
  const [contentsOpen, setContentsOpen] = useState(false);
  /** The room the text would have beside Contents and the word card, on a computer. */
  const roomForBoth = () => {
    const page = pageRef.current?.clientWidth ?? 0;
    const shell = document.querySelector(".shell");
    const card = shell ? parseFloat(getComputedStyle(shell).getPropertyValue("--inspector-w")) : 0;
    // The page's width holds Contents' column as padding when it is open, and is already
    // narrowed by the card when that is open.
    return page - CONTENTS_W - (inspectorOpen ? 0 : card || 0);
  };
  /** The Sentence tab asked for (Side by side's English, Ctrl-click). */
  const [sentenceFor, setSentenceFor] = useState<{ n: number; token: number }>();
  // Stable for the memo'd Reader: a tap draws the text once, not again per lookup.
  const onTokenClick = useStableHandler((i: number) => {
    setSelected(i);
    card.restart();
    // A narrow computer has no room for Contents beside the card: the column goes.
    if (contentsOpen && !inspectorOpen && roomForBoth() < ROOM_FOR_BOTH) setContentsOpen(false);
    setInspectorOpen(true);
    // On a phone the inspector is a bottom sheet: the text lifts so the word stays above it
    // (the effect above).
    // The tour opening a word's card is not the learner looking it up.
    if (isTourTap()) return;
    // In the flow the tap may be on another segment: the word is looked up and filed there.
    session.onTap(i);
  });

  const onMarkClick = useStableHandler((sent: number, el: HTMLElement) =>
    setOpenMark((cur) => (cur?.sent === sent ? null : { sent, el })),
  );

  const actions = useWordActions(
    reading.data?.text.sourceKind === "ai" ? "ai" : "reading",
    session.replan,
    (key, change) => setFrozen((f) => (f ? { ...f, plan: relabelKey(f.plan, key, change) } : f)),
  );

  const goTo = (n: number) => {
    resetSegmentState();
    setSegment(n);
  };

  // ← → and the volume keys turn the book's page, or scroll a screen.
  useEffect(() => {
    stepRef.current = (dir) => {
      if (book) bookRef.current?.turn(dir);
      else scrollRef.current?.step(dir);
    };
  });
  // Android: the volume keys turn or scroll while the text is open, when that setting is on.
  const volumeOn = flow && !!plan && prefs.volumeKeys && !complete;
  useEffect(() => {
    if (!volumeOn) return;
    return takeVolumeKeys((dir) => stepRef.current(dir));
  }, [volumeOn]);

  // Kept while the tokens are the same: saving the place refetches the text, not its words.
  const tokens = data?.tokens;
  const charOfToken = useCallback((i: number) => tokens?.[i]?.start, [tokens]);
  const onFlowOpen = (a: FlowAnchor) => {
    onOpen(a);
    showWords(a);
  };
  const onBookScreen = ({ screen, screens, anchor }: BookScreen) => {
    // A jump that left the same word first did not move the place: nothing to wait for.
    if (anchor?.char === at?.char) session.setJumping(false);
    // The screen a jump landed on; leaving it, the place is the screen's first word again.
    setJumpedTo((j) => (j && (j.screen === null || j.screen === screen) ? { ...j, screen } : null));
    if (screen !== bookAt.screen) {
      setLift(0);
      // A page turn puts the controls away on a phone: the page is the screen.
      if (phoneWide()) setBare(true);
    }
    setBookAt({ screen, screens });
    setAt(anchor);
    showWords(anchor);
    if (anchor) savePlaceSoon(anchor.char);
  };
  /** Scroll mode: the words on screen, reported once the scrolling settles. */
  const onScrollAnchor = (a: FlowAnchor, byLift: boolean) => {
    // A jump that left the same word at the top did not move the place: nothing to wait for.
    if (a.char === at?.char) session.setJumping(false);
    setAt(a);
    showWords(a);
    // The same word again (a small scroll): the place did not move.
    if (a.char === at?.char) return;
    // Scrolling on puts the controls away on a phone, as a page turn does.
    if (phoneWide() && !byLift) setBare(true);
    savePlaceSoon(a.char);
  };
  const bookLayoutKey = [
    prefs.size,
    prefs.leading,
    prefs.font,
    prefs.margins,
    prefs.spread,
    prefs.justify,
    prefs.english,
  ].join("-");
  /**
   * Book's layout as BookPages set it on the stage (column, gap, screens). A page turn leaves it;
   * a relayout or a resize changes it.
   */
  const [bookLayout, setBookLayout] = useState("");
  const readBookLayout = useStableHandler(() => {
    const stage = pageRef.current?.querySelector<HTMLElement>(".book");
    const v = (name: string) => stage?.style.getPropertyValue(name) ?? "";
    const next = stage
      ? [v("--book-col"), v("--book-gap"), v("--book-vw"), v("--book-per")].join("/")
      : "";
    setBookLayout(next);
  });
  useEffect(() => {
    const stage = book ? pageRef.current?.querySelector<HTMLElement>(".book") : null;
    if (!stage) return;
    readBookLayout();
    const mo = new MutationObserver(() => readBookLayout());
    mo.observe(stage, { attributes: true, attributeFilter: ["style"] });
    return () => mo.disconnect();
  }, [book, epoch, plan, readBookLayout]);
  // Book: the screen of each bookmark, and of each heading while Contents is open, in one sweep
  // over the words. It is measured when they or the layout change, not on a page turn.
  const placeChars = useMemo(
    () =>
      book
        ? [
            ...annotations.bookmarks.map((a) => a.start),
            ...(contentsOpen ? outline.map((h) => h.char) : []),
          ]
        : [],
    [book, annotations.bookmarks, contentsOpen, outline],
  );
  const [placed, setPlaced] = useState<{ chars: number[]; screens: number[]; marks: number }>({
    chars: [],
    screens: [],
    marks: 0,
  });
  useLayoutEffect(() => {
    const stage =
      placeChars.length > 0 ? pageRef.current?.querySelector<HTMLElement>(".book") : null;
    const screens = stage
      ? bookmarkScreens(stage, placeChars, starts, charOfToken, bookAt.screens)
      : [];
    setPlaced((was) =>
      was.chars.join() === placeChars.join() && was.screens.join() === screens.join()
        ? was
        : { chars: placeChars, screens, marks: annotations.bookmarks.length },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the bookmarks come in placeChars
  }, [placeChars, starts, charOfToken, bookAt.screens, bookLayout, bookLayoutKey]);
  /** Book: a tick on the scrub bar for each screen with a bookmark. */
  const ticks = useMemo(
    () => [...new Set(placed.screens.slice(0, placed.marks))].sort((a, b) => a - b),
    [placed],
  );
  /** Book: the page (from 1) of each heading and bookmark in Contents. */
  const contentsPages = useMemo(
    () => new Map(placed.screens.map((screen, k) => [placed.chars[k]!, screen + 1])),
    [placed],
  );
  // Scroll: a mark in the margin beside each bookmarked paragraph.
  const bookmarkMarks = useMemo(
    () => annotations.bookmarks.map((a) => ({ char: a.start, annId: a.annId, quote: a.quote })),
    [annotations.bookmarks],
  );
  const removeMark = (annId: string) =>
    annotations.remove(
      annotations.bookmarks.filter((a) => a.annId === annId),
      "You removed the bookmark.",
    );
  /** Where the focus goes as Contents opens: the row where the reader is, or the search field. */
  const [contentsAt, setContentsAt] = useState<"row" | "search">("row");
  const toggleContents = (at: "row" | "search" = "row") => {
    // On a phone the sheet takes the word sheet's place; on a narrow computer the column does.
    if (!contentsOpen && inspectorOpen && (phoneWide() || roomForBoth() < ROOM_FOR_BOTH))
      setInspectorOpen(false);
    setContentsAt(at);
    setContentsOpen((v) => !v);
  };
  useEffect(() => {
    searchKeyRef.current = () => {
      if (!contentsOpen) return toggleContents("search");
      document.querySelector<HTMLElement>("#reader-contents .contents-search input")?.focus();
    };
  });
  /**
   * Book: the place a jump from Contents went to, and the screen it landed on (null until the book
   * reports it). While that screen shows, the reader is there, not at the screen's first word.
   */
  const [jumpedTo, setJumpedTo] = useState<{ char: number; screen: number | null } | null>(null);
  /** The heading the reader is under: Book from the screen's first word, Scroll from the top. */
  const placeChar =
    book && jumpedTo?.screen === bookAt.screen
      ? jumpedTo.char
      : book && at?.first != null
        ? charOfToken(at.first)
        : ribbonAnchor?.char;
  const currentHeading = placeChar === undefined ? null : headingAt(outline, placeChar);
  /** Book: the last jump's target was on the screen on show. */
  const jumpHere = useRef(false);
  /**
   * A phone jump that moved the text: closing gave the focus to the Contents button; if the bars
   * went down with it, the focus goes to the word jumped to once the text has landed there.
   */
  const focusAfterJump = useRef<number | null>(null);
  const jump = useJump(book ? "book" : "scroll", bookRef, scrollRef, pageRef, {
    charOf: charOfToken,
    screens: bookAt.screens,
    screen: bookAt.screen,
    paragraphs: starts,
    onHere: () => {
      jumpHere.current = true;
    },
  });
  /** The words an open note is about (set below, with the selection). */
  const noteWords = useRef<() => DOMRect | null>(() => null);
  // A field in use holds the page's height: the keyboard does not lay the text out again.
  const heldJump = useHeldPage(flow && !complete, pageRef, () => noteWords.current());
  /** `to.word`: a highlight's word, not a heading's or a bookmark's paragraph (useJump). */
  const jumpFromContents = (char: number, to?: { word?: boolean }) => {
    const phone = phoneWide();
    // On a phone the sheet goes, so the text shows.
    if (phone) setContentsOpen(false);
    // Only pages the learner sees count: the pages a jump skips are not recorded as read.
    session.setJumping(true);
    // Set first: the book may report the screen it lands on during the jump.
    setJumpedTo(book ? { char, screen: null } : null);
    jumpHere.current = false;
    focusAfterJump.current = null;
    const moved = jump(char, to);
    const text = pageRef.current?.querySelector<HTMLElement>(".book-flow, .scroll-flow");
    heldJump(text ? wordAtChar(text, char, charOfToken) : null, () => jumpFromContents(char, to));
    if (moved) {
      if (phone) focusAfterJump.current = char;
      return;
    }
    session.setJumping(false);
    // Already on show: the reader is at it. Refused during a turn: not yet.
    setJumpedTo(book && jumpHere.current ? { char, screen: bookAt.screen } : null);
  };
  // Search in this text, on top of Contents. A result's jump goes to the screen that holds the
  // match's first word, as a highlight's does, and marks the match there until the next tap.
  const [searchQuery, setSearchQuery] = useState("");
  /**
   * The text searched. In Cloze an open blank's word is hidden in it (underscores, as long as the
   * word), so the search neither finds it nor shows it in a snippet.
   */
  const searchContent = useMemo(() => {
    const content = data?.text.content ?? "";
    if (!blanks || !data) return content;
    const open = flowPlans
      .flatMap((p) => p.clozes)
      .filter((i) => !credits.has(i) && !revealed.has(i))
      .map((i) => data.tokens[i]!)
      .sort((a, b) => a.start - b.start);
    let out = "";
    let at = 0;
    for (const t of open) {
      out += content.slice(at, t.start) + "_".repeat(t.end - t.start);
      at = t.end;
    }
    return out + content.slice(at);
  }, [data, blanks, flowPlans, credits, revealed]);
  const { search, flush: flushSearch } = useTextSearch(searchContent, outline, searchQuery);
  /** The result jumped to last (its start), marked in the list. */
  const [searchAt, setSearchAt] = useState<number | null>(null);
  /** Its words, marked in the text until the next tap. Never saved. */
  const [searchMark, setSearchMark] = useState<{ first: number; last: number } | null>(null);
  /** Every match's words, while the search is on. */
  const searchSpans = useMemo(() => {
    if (!search || !tokens) return [];
    const out: { first: number; last: number }[] = [];
    for (const hit of search.all) {
      const span = wordSpan(tokens, hit.start, hit.end);
      if (span) out.push(span);
    }
    return out;
  }, [search, tokens]);
  /** On a computer the tints go while Contents is closed; the phone's stay after its sheet. */
  const tinting = contentsOpen || phoneWide();
  /** Tinted: every match's words but the one marked. Never saved. */
  const searchTint = useMemo(
    () =>
      !tinting
        ? NO_SPANS
        : searchMark
          ? searchSpans.filter((f) => f.first !== searchMark.first || f.last !== searchMark.last)
          : searchSpans,
    [searchSpans, searchMark, tinting],
  );
  /** Where a hit's jump goes: its first word's start (the start of a match inside a word). */
  const hitChar = useCallback(
    (hit: { start: number; end: number }) => {
      const span = tokens ? wordSpan(tokens, hit.start, hit.end) : null;
      return span ? tokens![span.first]!.start : hit.start;
    },
    [tokens],
  );
  /** A hit's first word on the live text, from the words' index. */
  const hitWord = useCallback(
    (root: HTMLElement, hit: { start: number; end: number }) => {
      const span = tokens ? wordSpan(tokens, hit.start, hit.end) : null;
      return span ? wordEl(root, span.first) : null;
    },
    [tokens],
  );
  const jumpToHit = (hit: { start: number; end: number }) => {
    setSearchAt(hit.start);
    setSearchMark(tokens ? wordSpan(tokens, hit.start, hit.end) : null);
    jumpFromContents(hitChar(hit), { word: true });
  };
  useEffect(() => {
    const page = pageRef.current;
    if (!searchMark || !page) return;
    const off = () => setSearchMark(null);
    page.addEventListener("pointerdown", off, true);
    page.addEventListener("click", off, true);
    return () => {
      page.removeEventListener("pointerdown", off, true);
      page.removeEventListener("click", off, true);
    };
  }, [searchMark]);
  /** Book: the page (from 1) of each result, by its start, while Contents shows them. */
  const pagedHits = useMemo(
    () => (book && contentsOpen && search ? search.groups.flatMap((g) => g.hits) : []),
    [book, contentsOpen, search],
  );
  const [hitPages, setHitPages] = useState<ReadonlyMap<number, number>>(new Map());
  useLayoutEffect(() => {
    const stage =
      pagedHits.length > 0 ? pageRef.current?.querySelector<HTMLElement>(".book") : null;
    // Each hit's first word, from the words' index (the one the highlight layer keeps on the
    // live text): no sweep over every word of the text.
    const root = stage?.querySelector<HTMLElement>(":scope > .book-inner .book-flow .reader-turn");
    const words = root ? pagedHits.map((h) => hitWord(root, h)) : [];
    const screens = stage ? wordScreens(stage, words, bookAt.screens) : [];
    const pages = new Map(
      screens.flatMap((screen, k) =>
        screen === null ? [] : [[pagedHits[k]!.start, screen + 1] as const],
      ),
    );
    setHitPages((was) =>
      was.size === pages.size && [...pages].every(([c, p]) => was.get(c) === p) ? was : pages,
    );
    // The layout (bookLayout, bookLayoutKey) moves the words: measured again.
  }, [pagedHits, hitWord, bookAt.screens, bookLayout, bookLayoutKey]);

  useEffect(() => {
    const char = focusAfterJump.current;
    if (char === null || !at || (book && jumpedTo?.screen == null)) return;
    focusAfterJump.current = null;
    // The bars stayed up: the Contents button has the focus (returnFocus).
    if (!bare) return;
    const flow = pageRef.current?.querySelector<HTMLElement>(".book-flow, .scroll-flow");
    let word = flow ? wordAtChar(flow, char, charOfToken) : null;
    // A Book jump to a paragraph can land on the page it runs on to: the screen's first word.
    if (book && word && at.first != null && Number(word.dataset["i"]) < at.first)
      word = flow?.querySelector<HTMLElement>(`[data-i="${at.first}"]`) ?? word;
    word?.focus({ preventScroll: true });
  }, [at, book, jumpedTo, charOfToken, bare]);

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
      if (s.first === s.last) setSelHeld(s.first);
      setSel(s);
    },
    // A hold on a highlight opens its bar instead of a new selection.
    takeHold: (i) => {
      const h = highlightAt(placedHighlights, i);
      if (!h) return false;
      setSel(null);
      setHlHeld({ annId: h.a.annId, i });
      return true;
    },
  });
  useEffect(() => {
    noteWords.current = () => {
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
  /** A swatch on a fresh selection saves it as a highlight in that color. */
  const highlightSel = (color: HighlightColor) => {
    if (!sel || !data) return;
    const range = selRange(sel, data.tokens, data.text.content, plans ?? []);
    doneSel();
    annotations
      .add({ textId, kind: "highlight", color, ...range })
      .catch((e: unknown) => toast("The highlight could not be saved.", errorText(e)));
  };
  /**
   * Note on a fresh selection: saved as a yellow highlight that carries the note, and the new
   * highlight's bar opens on it, showing the note.
   */
  const noteSel = (note: string) => {
    if (!sel || !data) return;
    const range = selRange(sel, data.tokens, data.text.content, plans ?? []);
    const { first, last } = sel;
    const side = selBarSide.current;
    doneSel();
    annotations
      .add({ textId, kind: "highlight", color: "yellow", ...(note ? { note } : {}), ...range })
      .then(
        // Unless another bar opened meanwhile. Where the selection's bar was, on the same side.
        (annId) => setHlHeld((cur) => cur ?? { annId, i: first, last, side }),
        (e: unknown) => toast("The highlight could not be saved.", errorText(e)),
      );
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
  if (reading.isError && !reading.data && waitingForComputer) {
    return (
      <div className="page">
        <EmptyState
          title="Waiting for your computer to prepare this text"
          description="It opens here when it's ready."
          action={
            <UpLink to="/library" className="k-btn k-btn--secondary">
              Back to library
            </UpLink>
          }
        />
      </div>
    );
  }
  // A failed background refetch keeps the text on screen; only a failed first load is an error page.
  if (reading.isError && !data) {
    return (
      <div className="page">
        <EmptyState
          title="This text could not be opened"
          description={
            <>
              {errorText(reading.error)}
              {readingErrorDetails ? (
                <small className="reader-error-details">{readingErrorDetails}</small>
              ) : null}
            </>
          }
          action={
            <div className="row">
              <Button variant="primary" onClick={() => void reading.refetch()}>
                Try again
              </Button>
              <UpLink to="/library" className="k-btn">
                Back to Library
              </UpLink>
            </div>
          }
        />
      </div>
    );
  }
  if (reading.isPending || (data && !plan && plans && plans.length > 0)) {
    return (
      <div className="reader-page">
        <div style={{ maxWidth: "var(--measure)", margin: "0 auto" }} className="stack">
          <Skeleton style={{ height: 24 }} />
          <Skeleton style={{ height: 24 }} />
          <Skeleton style={{ height: 24, width: "70%" }} />
        </div>
      </div>
    );
  }
  if (data?.analysisPending) {
    return (
      <div className="reader-page">
        <article className="reader-plain">
          <UpLink to="/library">Back to library</UpLink>
          <h1>{data.text.title}</h1>
          <p className="k-hint" role="status">
            {reading.isFetching ? "Preparing word help…" : "Word help is unavailable for now."}
          </p>
          <Button
            size="sm"
            variant="secondary"
            disabled={reading.isFetching}
            onClick={() => void reading.refetch()}
          >
            Try word help again
          </Button>
          <div lang={data.text.lang} className="reader-plain-content">
            {data.text.content}
          </div>
        </article>
      </div>
    );
  }
  if (!data || !plan) {
    return (
      <div className="page">
        <EmptyState
          title={data ? "There is nothing to read here yet" : "This text was not found"}
          description={data ? "The text has no readable words." : "It may have been deleted."}
          action={
            <UpLink to="/library" className="k-btn k-btn--primary">
              Back to Library
            </UpLink>
          }
        />
      </div>
    );
  }

  // Show answers opens the blanks on screen, or the current page's until Book or Scroll has
  // reported its words. An opened blank counts as missed, so the ones further on stay hidden.
  const screenBlanks = screenWords
    ? flowPlans.flatMap((p) =>
        p.clozes.filter((i) => i >= screenWords.first && i <= screenWords.last),
      )
    : plan.clozes;
  const allAnswered = screenBlanks.every((i) => credits.has(i) || revealed.has(i));
  const closeHard = () => {
    writeLocal(`${HARD_SEEN}${textId}`, "1");
    setHardSeen(true);
  };
  // The whole text's coverage, the same number as on Read.
  const known = Math.round(difficulty.coverage * 100);
  const knownTitle = `${known}% of this text known`;

  const credit = (
    <>
      <StoryCredit sourceRef={data.text.sourceRef} />
      <NewsCredit sourceRef={data.text.sourceRef} />
    </>
  );

  if (complete) {
    return (
      <div className="reader-page">
        <TextComplete
          textId={textId}
          title={data.text.title}
          wordCount={data.text.wordCount}
          onReadAgain={() => {
            setComplete(false);
            // From the first word: not where this visit opened, nor where it ended.
            setAt(null);
            setStartPlace(null);
            goTo(0);
            savePlaceSoon(plans?.[0]?.segment.charStart ?? 0);
          }}
        />
        {/* In Book the credit waits for the end: under the book it took the pages' room. */}
        {book ? credit : null}
      </div>
    );
  }

  // The help note sits above the text, outside the flow. Offered on the first page of a text
  // opened at its start, it stays until it is dismissed: leaving after a turn, it moved the text.
  if (
    !hardOffered &&
    current === 0 &&
    resume === 0 &&
    pageNeedsHelp(
      plan.newTypes.length,
      settingsQ.data?.newWords ?? "auto",
      data.staircase.newWordBudget,
      plan.tokens.filter((t) => t.label !== "nonword").length,
    ) &&
    !data.text.sourceRef?.startsWith("story:")
  )
    setHardOffered(true);
  const helpNote =
    hardOffered && mode !== "gloss" && !hardSeen ? (
      <div className="reader-hard" role="note">
        {/* The two modes that help with a hard text, by their full names. */}
        <span>
          This text has many new words. Side by side shows the English of each sentence, and Gloss
          shows the English under the words you may not know.
        </span>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            closeHard();
            setMode("side");
          }}
        >
          Side by side
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            closeHard();
            setMode("gloss");
          }}
        >
          Gloss
        </Button>
        <Button size="sm" variant="ghost" onClick={closeHard}>
          Dismiss
        </Button>
      </div>
    ) : null;
  // The words to practice at the end: all of the text's taps.
  const endTaps = [...new Set([...pageTaps.values()].flat())];
  const pageBody = (
    <>
      {/* Every page shows as one flow, so the notice is for the whole text. */}
      {mode === "cloze" && flowPlans.every((p) => p.clozes.length === 0) ? (
        <p className="reader-cloze-empty" role="status">
          Cloze hides only words you know well, and this text has none yet.
        </p>
      ) : null}
      <div key="flow" ref={setTurnEl} className="reader-turn">
        {/* First, so a page turn's copy of the page keeps it (the words after a screen go). */}
        <HighlightLayer
          highlights={placedHighlights}
          pairs={pairMarks}
          found={searchTint}
          match={searchMark}
          layoutKey={hlLayoutKey}
        />
        {side ? (
          <SideBySide
            key={`flow-${epoch}`}
            text={data.text.content}
            tokens={data.tokens}
            plan={flowPlan ?? plan}
            pairs={sentencePairs}
            visibility={prefs.english}
            notes={orderNotes}
            selectedToken={selected}
            onTokenClick={onTokenClick}
            onSentenceOpen={(_sent, i) => {
              onTokenClick(i);
              setSentenceFor((cur) => ({ n: (cur?.n ?? 0) + 1, token: i }));
            }}
            sentenceAction={audio.sentenceButton}
            {...(headings ? { headings } : {})}
            highlighted={highlighted}
          />
        ) : (
          <Reader
            key={`flow-${epoch}`}
            text={data.text.content}
            tokens={data.tokens}
            plans={flowPlans}
            selectedToken={selected}
            revealed={revealed}
            mode={mode}
            blanks={blanks}
            glosses={glosses}
            glossNotes={glossNotes}
            {...(spotlights ? { spotlights } : {})}
            spotlightCurrent={currentHitTokens}
            marks={markLabels}
            openMark={openMark?.sent ?? null}
            onMarkClick={onMarkClick}
            focusParagraphs={!book && prefs.highlightParagraph}
            {...(headings ? { headings } : {})}
            highlighted={highlighted}
            onTokenClick={onTokenClick}
            onClozeAnswer={session.onClozeAnswer}
          />
        )}
        {/* Last, so the note marks come after the text in the focus order. */}
        <NoteMarks highlights={placedHighlights} onNote={openNote} />
      </div>
      {/* Scroll's end card: the credits, the words to practice, Finish. The book shows the
          credits on the finish screen instead. */}
      {book ? null : credit}
      {endTaps.length >= PRACTICE_FROM ? (
        <section className="page-end" aria-label="Practice the words you tapped">
          <div className="page-end-chips" lang="nl">
            {/* The same list as the count and the link: in one flow a page with no taps of its
                own still shows the text's words. */}
            {endTaps.slice(0, 6).map((k) => (
              <span key={k} className="page-end-chip">
                {k}
              </span>
            ))}
            {endTaps.length > 6 ? (
              <span className="page-end-chip">+{endTaps.length - 6}</span>
            ) : null}
          </div>
          <Link
            to="/practice"
            search={{ words: endTaps.join(","), start: "1", from: `text:${textId}` }}
            className="k-btn k-btn--secondary"
          >
            Practice these {endTaps.length} words
          </Link>
        </section>
      ) : null}
      {book ? null : (
        <div className="scroll-end">
          {/* Only this ends the text: a fling to the bottom does not. */}
          <Button variant="primary" disabled={finishing} onClick={() => void session.finishFlow()}>
            Finish
          </Button>
        </div>
      )}
    </>
  );

  const showContents = flow && !complete;
  const contentsButton = (where: "desk" | "phone") => (
    <Button
      variant="ghost"
      size="sm"
      icon
      className={`rbar-contents rbar-contents--${where}`}
      aria-label="Contents"
      title="Contents"
      aria-expanded={contentsOpen}
      aria-controls="reader-contents"
      onClick={() => toggleContents()}
    >
      <TableOfContents size={16} aria-hidden />
    </Button>
  );

  return (
    <ReaderLeave.Provider value={leaveFor}>
      <div
        ref={pageRef}
        className="reader-page"
        style={prefsStyle(prefs)}
        {...(prefs.theme !== "app" ? { "data-reading-theme": prefs.theme } : {})}
        {...(readingFocus ? { "data-focus": "" } : {})}
        {...(flow ? { "data-book": "", "data-pages": prefs.pages } : {})}
        {...(helpNote ? { "data-help-note": "" } : {})}
        {...(showContents && contentsOpen ? { "data-contents": "" } : {})}
      >
        {toolbarEl
          ? createPortal(
              <>
                {/* Contents: on a computer first, right after the sidebar button. */}
                {showContents ? contentsButton("desk") : null}
                {/* The reader on a phone has no tab bar: the way back to Library. */}
                {flow ? (
                  <UpLink
                    to="/library"
                    className="rbar-back"
                    aria-label="Back to library"
                    title="Back to library"
                  >
                    <ChevronLeft size={20} aria-hidden />
                  </UpLink>
                ) : null}
                {flow ? <h1 className="rbar-title">{data.text.title}</h1> : null}
                <span className="rbar-known" title={knownTitle}>
                  {known}% known
                </span>
                {focusTopic ? (
                  <FocusChip
                    topic={focusTopic}
                    count={screenHits.length}
                    current={hitOnScreen < 0 ? null : hitOnScreen}
                    canStep={focusHits.length > 0}
                    onStep={stepHit}
                    onClear={() => chooseFocus(null)}
                    onChange={() => {
                      setMenuView("grammar");
                      setMenuOpen(true);
                    }}
                  />
                ) : null}
                <span className="rbar-spacer" />
                <span className="rbar-modes">
                  <Tabs
                    aria-label="Reading mode"
                    items={MODES}
                    value={mode}
                    onValueChange={(v) => setMode(v as ReaderMode)}
                  />
                </span>
                <ModeMenu modes={MODES} value={mode} onChange={(v) => setMode(v as ReaderMode)} />
                {/* On a phone beside the mode menu. */}
                {showContents ? contentsButton("phone") : null}
                <span className="rbar-tools">
                  {/* Focus mode (full screen), easy to find. */}
                  <Button
                    variant="ghost"
                    size="sm"
                    icon
                    className="rbar-focus"
                    aria-label="Focus mode (F)"
                    title="Focus mode (F)"
                    onClick={() => setReadingFocus(true)}
                  >
                    <Maximize2 size={16} aria-hidden />
                  </Button>
                  <ReadingSettings
                    prefs={prefs}
                    onChange={setPrefs}
                    settings={{
                      mode,
                      ...(mode === "gloss"
                        ? {
                            help: {
                              value: Math.round(help * 100),
                              label: HELP_LABEL[helpLevel(help)],
                              onChange: (v: number) => setHelpDraft(v / 100),
                              onCommit: (v: number) => saveSettings.mutate({ help: v / 100 }),
                            },
                          }
                        : {}),
                      ...(mode === "gloss" && plan.clozes.length > 0
                        ? {
                            blanks: {
                              on: blanks,
                              onToggle: () => saveSettings.mutate({ glossClozes: !blanks }),
                            },
                          }
                        : {}),
                      newWords: {
                        value: String(settingsQ.data?.newWords ?? "auto"),
                        onChange: (v: string) =>
                          saveSettings.mutate({ newWords: v === "auto" ? "auto" : Number(v) }),
                      },
                      marks: {
                        on: marksOn,
                        onToggle: () => saveSettings.mutate({ grammarMarks: !marksOn }),
                      },
                    }}
                  />
                  <ReaderMenu
                    open={menuOpen}
                    onOpenChange={setMenuOpen}
                    view={menuView}
                    onViewChange={setMenuView}
                    textId={textId}
                    summary={knownTitle}
                    about={aboutText}
                    grammar={{
                      value: focusTopic,
                      topics: pickerTopics,
                      suggested: suggestedTopics,
                      onChange: chooseFocus,
                      unavailable: grammarQ.isError,
                    }}
                    readingFocus={readingFocus}
                    onFocusMode={() => setReadingFocus((v) => !v)}
                    onShowAnswers={
                      blanks && !allAnswered ? () => session.reveal(screenBlanks) : undefined
                    }
                    onSimplify={aiReady ? () => setSimplifyAt(current) : undefined}
                    onEditDetails={() => setDetailsOpen(true)}
                    onMarkNotRead={
                      services.markNotRead && (data.text.lastSegment > 0 || data.text.place)
                        ? () => {
                            forgetPlace();
                            void session
                              .markNotRead()
                              .then(async () => {
                                await qc.invalidateQueries();
                                toast(
                                  "Marked as not read",
                                  "Its reviews and words stay as they are.",
                                );
                                // Up a level: the library slides in from the left.
                                goUp("/library");
                              })
                              .catch((e: unknown) =>
                                toast("Could not mark this text as not read", errorText(e)),
                              );
                          }
                        : undefined
                    }
                    onShortcuts={() => setShortcutsOpen(true)}
                  />
                  {flow && canBookmark ? (
                    <Ribbon
                      marked={bookmarksHere.length > 0}
                      label={ribbonLabel}
                      onToggle={toggleBookmark}
                    />
                  ) : null}
                </span>
                {/* On a computer the way back is always in the bar; the phone has ‹ or tabs. */}
                <UpLink to="/library" className="rbar-home">
                  Back to library
                </UpLink>
              </>,
              toolbarEl,
            )
          : null}
        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
        <TextDetailsDialog
          text={detailsOpen ? data.text : null}
          onClose={() => setDetailsOpen(false)}
        />
        {readingFocus ? (
          <div className="reader-focus-exits">
            <UpLink to="/library" className="reader-focus-exit">
              Back to library
            </UpLink>
            <button
              type="button"
              className="reader-focus-exit"
              onClick={() => setReadingFocus(false)}
            >
              Leave focus mode <kbd>Esc</kbd>
            </button>
          </div>
        ) : null}
        {book || flowStart ? helpNote : null}
        {book ? (
          <BookPages
            pageKey={`flow-${epoch}`}
            layoutKey={bookLayoutKey}
            prefs={prefs}
            lang={data.text.lang}
            start={flowStart}
            charOf={charOfToken}
            onOpen={onFlowOpen}
            // One flow: only the end of the text leads on (to the finish).
            canLeave={(dir) => dir > 0 && !finishing && !complete}
            onLeave={() => void session.finishFlow()}
            onScreen={onBookScreen}
            onMiddle={() => setBare((v) => !v)}
            lift={inspectorOpen ? lift : 0}
            // Contents' column keeps the spread a spread (its pages narrower).
            aside={showContents && contentsOpen && !phoneWide() ? CONTENTS_W : 0}
            handle={bookRef}
          >
            {pageBody}
          </BookPages>
        ) : flowStart ? (
          <ScrollFlow
            key={`flow-${epoch}`}
            start={flowStart}
            charOf={charOfToken}
            onOpen={onFlowOpen}
            onAnchor={onScrollAnchor}
            onReflow={showWords}
            onMiddle={() => setBare((v) => !v)}
            lift={inspectorOpen ? lift : 0}
            onLift={(rest) => {
              liftRest.current = rest;
              setLift(rest);
            }}
            handle={scrollRef}
            label={data.text.title}
            margins={prefs.margins}
            justify={prefs.justify}
            lang={data.text.lang}
            margin={
              bookmarkMarks.length > 0 && ribbonPlace !== null ? (
                <MarginMarks
                  marks={bookmarkMarks}
                  topChar={ribbonPlace}
                  removable={canBookmark && !phoneWide()}
                  onRemove={removeMark}
                  charOf={charOfToken}
                />
              ) : null
            }
          >
            {pageBody}
          </ScrollFlow>
        ) : null}
        {/* The easier version opens over the page, not in its flow: in the flow it made the page
            longer and the screens re-measure. */}
        {simplifyAt === current ? (
          <div className="simplify-over" role="dialog" aria-label="Simplify this part">
            <SimplifyPage
              key={current}
              text={data.text.content.slice(plan.segment.charStart, plan.segment.charEnd)}
              onClose={() => setSimplifyAt(null)}
            />
          </div>
        ) : null}
        {sel && turnEl && selBounds ? (
          <SelectionLayer
            root={turnEl}
            sel={sel}
            bounds={selBounds}
            onChange={setSel}
            onDrag={setSelDragging}
            onClose={closeSel}
            area={selArea}
            onAway={setSelAway}
            quiet={translating && pairMarks.length > 0}
            {...(selStyle ? { style: selStyle } : {})}
          />
        ) : null}
        <SelectionBar
          root={turnEl}
          sel={hold.busy || selDragging ? null : sel}
          onColor={highlightSel}
          {...(selHeld !== undefined ? { held: selHeld } : {})}
          onNote={() => {
            setTranslateFor(null);
            setNoteFor(notingSel ? null : sel);
          }}
          noting={notingSel}
          onTranslate={() => {
            setNoteFor(null);
            setTranslateFor(translating ? null : sel);
          }}
          translating={translating}
          paneId={trPaneId}
          notePaneId={notePaneId}
          {...(trAround ? { around: trAround } : {})}
          onClose={closeSel}
          onSide={onSelBarSide}
          away={selAway}
          area={sel ? selArea() : null}
          {...(selStyle ? { style: selStyle } : {})}
        >
          {translating ? (
            <TranslatePop
              id={trPaneId}
              textId={textId}
              sents={selSents}
              sentenceText={sentenceText}
              {...(trLit ? { lit: trLit } : {})}
              colorsUnder={colorsUnder}
              onMarks={setPairMarks}
            />
          ) : notingSel ? (
            <NotePop id={notePaneId} onSave={noteSel} onClose={() => setNoteFor(null)} />
          ) : null}
        </SelectionBar>
        <HighlightBar
          root={turnEl}
          a={hold.busy || !hlOpen ? null : hlOpen.a}
          sel={hlSel}
          {...(hlHeld?.side ? { side: hlHeld.side } : {})}
          paneId={notePaneId}
          onColor={(c) => hlOpen && annotations.setColor(hlOpen.a, c)}
          onNote={() => setNotingHl(notingOpenHl ? null : hlHeld)}
          noting={notingOpenHl}
          onRemove={() => {
            if (!hlOpen) return;
            doneHl();
            annotations.remove([hlOpen.a], "You removed the highlight.");
          }}
          onClose={closeHl}
          area={hlOpen ? selArea() : null}
          {...(selStyle ? { style: selStyle } : {})}
        >
          {notingOpenHl && hlOpen ? (
            <NotePop
              id={notePaneId}
              a={hlOpen.a}
              onSave={(note) => {
                annotations.setNote(hlOpen.a, note);
                setNotingHl(null);
              }}
              onClose={() => setNotingHl(null)}
            />
          ) : null}
        </HighlightBar>
        <AnchoredPopover
          anchor={openMarkData ? (openMark?.el ?? null) : null}
          onClose={() => setOpenMark(null)}
          label={openMarkData ? `Grammar: ${openMarkData.topic.title}` : "Grammar"}
          measure={() => belowHits(openMarkData?.hits.flatMap((h) => h.tokens) ?? [])}
          side="bottom"
          className="gmark-pop"
        >
          {openMarkData ? (
            <MarkCard
              topic={openMarkData.topic}
              note={openMarkData.hits[0]?.note}
              onFocus={() => chooseFocus(openMarkData.topic)}
            />
          ) : null}
        </AnchoredPopover>
        {flow ? (
          <div
            ref={marginRef}
            className="book-margin"
            aria-hidden={!bare}
            {...(floatAt ? { "data-placed": "", style: floatAt } : {})}
          >
            {/* The phone's way back while the controls are hidden. */}
            <UpLink to="/library" className="book-margin-back" tabIndex={bare ? 0 : -1}>
              <span aria-hidden>‹</span> Library
            </UpLink>
            <span className="book-margin-title">{data.text.title}</span>
            <button
              type="button"
              className="book-margin-more"
              aria-label="Reading controls"
              title="Reading controls"
              tabIndex={bare ? 0 : -1}
              onClick={() => setBare(false)}
            >
              <MoreHorizontal size={18} aria-hidden />
            </button>
            {canBookmark ? (
              <Ribbon
                className="book-margin-ribbon"
                marked={bookmarksHere.length > 0}
                label={ribbonLabel}
                onToggle={toggleBookmark}
                tabIndex={bare ? 0 : -1}
              />
            ) : null}
          </div>
        ) : null}
        {book ? (
          <div className="book-chrome">
            {/* One flow: the scrub bar runs over the whole text's screens; one quiet line. */}
            <BookScrub
              pages={bookAt.screens}
              current={bookAt.screen}
              onJump={(n) => bookRef.current?.go(n)}
              label={(n) => `Page ${n + 1} of ${Math.max(1, bookAt.screens)}`}
              ticks={ticks}
            />
            {timeLeft ? (
              <p className="book-left" aria-live="polite">
                {/* "2 of 11" on the left, "1 min left" on the right, read as one line;
                    "Page 2 of 11" while the controls show. */}
                <span>
                  <span className="book-left-page">Page </span>
                  {timeLeft.page}
                </span>
                <span>
                  <span className="book-left-dot"> · </span>
                  {timeLeft.left}
                </span>
              </p>
            ) : null}
          </div>
        ) : (
          <div className="book-chrome">
            <p className="book-left scroll-left">{scrollLeft}</p>
          </div>
        )}
        {inspectorEl
          ? createPortal(
              <>
                <WordInspector
                  entry={shown}
                  loading={
                    opened
                      ? !openedEntry.data && !openedEntry.isError
                      : selected !== null && !entry && !inspect.isError
                  }
                  error={
                    opened && openedEntry.isError
                      ? errorText(openedEntry.error)
                      : selected !== null && inspect.isError
                        ? errorText(inspect.error)
                        : null
                  }
                  onRetry={() => void (opened ? openedEntry.refetch() : inspect.refetch())}
                  headerAction={audio.wordButton(shown)}
                  form={formInfo}
                  card={
                    shown
                      ? dictionaryCard(
                          shown,
                          dict,
                          audio.say,
                          openWord,
                          formInfo?.said.includes("…") ? (
                            <p className="k-card-note" lang="nl">
                              {formInfo.said} is one verb
                            </p>
                          ) : null,
                          <PracticeStepLine wordKey={shown.key} />,
                          actions.senseStudy(shown),
                        )
                      : undefined
                  }
                  backTo={
                    opened
                      ? { label: stack.at(-2) ?? entry?.lemma ?? "", onBack: backWord }
                      : undefined
                  }
                  {...actions.props(shown)}
                  wordExtra={
                    shown && entry ? (
                      <>
                        <DictionaryMissing />
                        {opened ? null : (
                          <WordGrammar
                            tokens={data.tokens}
                            index={entry.tokenIndex}
                            hits={hits}
                            article={entry.article}
                            onFocus={chooseFocus}
                          />
                        )}
                      </>
                    ) : null
                  }
                  {...(sentenceFor ? { sentenceFor } : {})}
                  sentencePanel={
                    entry && entry.sentence && tabSent !== undefined ? (
                      <SentenceTab
                        key={tabSent}
                        tokens={data.tokens}
                        sent={tabSent}
                        text={data.text.content}
                        sentence={entry.sentence}
                        translation={entry.sentenceTranslation}
                        pairs={tabPairs}
                        grammar={sentenceGrammar}
                        onFocusTopic={focusTopicById}
                      />
                    ) : (
                      <SentencePanel
                        sentence={entry?.sentence}
                        translation={entry?.sentenceTranslation}
                        grammar={sentenceGrammar}
                        onFocusTopic={focusTopicById}
                      />
                    )
                  }
                />
              </>,
              inspectorEl,
            )
          : null}
      </div>
      {/* Beside the page, not in it: the panel keeps the app theme, as the bar and the word card
          do. Until the highlights come it has one tab. */}
      {showContents ? (
        <>
          <ContentsPanel
            open={contentsOpen}
            onClose={() => setContentsOpen(false)}
            modal={phoneWide()}
            startAt={contentsAt}
            status={searchStatus(search)}
            search={
              <SearchField
                value={searchQuery}
                onChange={(q) => {
                  setSearchQuery(q);
                  setSearchAt(null);
                  // Other words: the last jump's mark goes.
                  setSearchMark(null);
                }}
                onEnter={() => {
                  // What is typed now, not the search still waiting for the typing to stop.
                  const first = flushSearch()?.groups[0]?.hits[0];
                  if (first) jumpToHit(first);
                }}
              />
            }
            results={
              search ? (
                <SearchResults
                  search={search}
                  lang={data.text.lang}
                  current={searchAt}
                  {...(book ? { pageOf: (c: number) => hitPages.get(c) ?? null } : {})}
                  onJump={jumpToHit}
                />
              ) : null
            }
            returnFocus={() =>
              document
                .querySelector<HTMLElement>(
                  phoneWide() ? ".rbar-contents--phone" : ".rbar-contents--desk",
                )
                ?.focus({ preventScroll: true })
            }
            tabs={[
              {
                id: "contents",
                label: "Contents",
                panel: (
                  <ContentsTab
                    outline={outline}
                    bookmarks={annotations.bookmarks}
                    current={currentHeading}
                    lang={data.text.lang}
                    {...(book ? { pageOf: (c: number) => contentsPages.get(c) ?? null } : {})}
                    onJump={jumpFromContents}
                    onRemoveBookmark={(a) => annotations.remove([a], "You removed the bookmark.")}
                  />
                ),
              },
              {
                id: "highlights",
                label: "Highlights",
                count: annotations.highlights.length,
                panel: (
                  <HighlightsTab
                    outline={outline}
                    highlights={annotations.highlights}
                    content={data.text.content}
                    lang={data.text.lang}
                    onJump={(c) => jumpFromContents(c, { word: true })}
                    footer={
                      canExport ? (
                        <ExportButton
                          title={data.text.title}
                          outline={outline}
                          highlights={annotations.highlights}
                          content={data.text.content}
                        />
                      ) : undefined
                    }
                  />
                ),
              },
            ]}
          />
          {contentsOpen ? (
            <div className="contents-scrim" aria-hidden onClick={() => setContentsOpen(false)} />
          ) : null}
        </>
      ) : null}
    </ReaderLeave.Provider>
  );
}
