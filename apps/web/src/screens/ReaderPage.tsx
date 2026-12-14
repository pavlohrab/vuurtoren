import { PracticeStepLine } from "./PracticeLadder.js";
import { grammarLevel, levelsLine, roughTextLevel, starterRanks } from "../services/textLevel.js";
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ChevronLeft, Maximize2, MoreHorizontal } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ModeMenu } from "./reader/ModeMenu.js";
import { type BookHandle, BookPages, type BookScreen, OWN_TAP } from "./reader/BookPages.js";
import { BookScrub } from "./reader/BookScrub.js";
import { DEFAULT_WPM, minutesFor, nextWpm, segmentOfToken } from "./reader/bookMath.js";
import { segmentAtChar } from "./reader/flowAnchor.js";
import { type FlowAnchor, ScrollFlow, type ScrollHandle } from "./reader/ScrollFlow.js";
import { takeVolumeKeys } from "../platform/volumeKeys.js";
import { useWordCard } from "./reader/useWordCard.js";
import {
  contextGloss,
  expectedUnknown,
  formLine,
  glossTargets,
  type HelpLevel,
  helpLevel,
  hitsInSentence,
  relabelKey,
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
  type ReaderMode,
  SideBySide,
  Skeleton,
  type StructureNote,
  Tabs,
  WordInspector,
  matchAnswer,
  useToast,
} from "@app/ui";
import { useServices } from "../services/context.js";
import { storySlugOf } from "../services/stories.js";
import type { InspectorEntry, ReadingView } from "../services/types.js";
import { notesFor } from "./GrammarNotes.js";
import {
  type MarginMark,
  hitsForTopic,
  levelFromVocabulary,
  marginMarks,
  noteRecentTopic,
  readRecentTopics,
  topicPriority,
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

/** Words tapped on a page before its end offers to practise them. */
const PRACTISE_FROM = 2;
const HARD_SEEN = "vuurtoren-hard-seen:";
/** The reader's own speed, words a minute (book mode's time left), per device. */
const WPM_KEY = "vuurtoren-reading-wpm";
/** How long the place waits before it is saved, so quick turns make one event. */
const PLACE_DELAY = 1500;
type Place = NonNullable<ReadingView["text"]["place"]>;
/**
 * The newest place asked for per text, kept across visits. A load of the text can bring an
 * older place into the cache, so the save after a pass reads it from here.
 */
const newestPlace = new Map<string, Place>();
/** A page's save failed right after the save it waited for: the reader already has that error. */
class SavedErrorShown extends Error {}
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

/** The sentence numbers of a page's words, in text order. */
function sentencesOf(p: SegmentPlan, tokens: readonly { sent: number }[]): number[] {
  return [...new Set(p.tokens.map((t) => tokens[t.i]?.sent).filter((s) => s !== undefined))].sort(
    (a, b) => a - b,
  );
}

/** Words that count as reading on a page (not punctuation or ignored tokens). */
const isWord = (t: { label: string }) => t.label !== "nonword" && t.label !== "ignored";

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

/** Elements whose own keyboard handling the reader's global shortcuts must not steal. */
const WIDGET_SELECTOR = [
  "input",
  "textarea",
  "select",
  "button",
  "[data-tok]",
  "[role=dialog]",
  "[role=slider]",
  "[role=tab]",
  "[role=listbox]",
  "[role=option]",
  "[role=combobox]",
].join(",");
/** Overlays that own Esc (closing them must not also clear the selection). */
const OVERLAY_SELECTOR = "[role=dialog],[role=listbox],[role=option],[role=combobox],[role=menu]";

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
/**
 * The view with `fresh`'s plans for the pages after `seg`. Only when the pages are the same pages
 * (same count, same text ranges); otherwise the view stays as it is.
 */
export function withLaterPlans(view: ReadingView, fresh: ReadingView, seg: number): ReadingView {
  const a = view.plans;
  const b = fresh.plans;
  const same =
    a.length === b.length &&
    a.every(
      (p, i) =>
        p.segment.charStart === b[i]!.segment.charStart &&
        p.segment.charEnd === b[i]!.segment.charEnd,
    );
  if (!same) return view;
  return { ...view, plans: [...a.slice(0, seg + 1), ...b.slice(seg + 1)] };
}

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
  const navigate = useNavigate();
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
  const [revealed, setRevealed] = useState<ReadonlySet<number>>(new Set());
  /** Credit per answered cloze token: 1 unaided, 0.5 with the letter hint, 0 wrong or revealed. */
  const [credits, setCredits] = useState<ReadonlyMap<number, number>>(new Map());
  /** Taps on each page (by segment): the next page's words are on screen before it is read. */
  const lookups = useRef(new Map<number, number>());
  /**
   * Words tapped on each page that are not blanks and have no English on screen, by token index:
   * the look-ups of the signal for new words, each word once, as `expectedUnknown` counts it.
   */
  const plainLookups = useRef(new Map<number, Set<number>>());
  /** The words tapped on each page, for "Practise these words" at its end (algorithms.md 5.7.7). */
  const [pageTaps, setPageTaps] = useState<Map<number, string[]>>(new Map());
  /** Segments finished in this visit; going back and forward again must not re-submit them. */
  const finished = useRef(new Set<number>());
  /** Segments being saved right now. */
  const saving = useRef(new Map<number, Promise<void>>());
  const [finishing, setFinishing] = useState(false);
  /** The last page was finished: show the calm completion panel with the next steps. */
  const [complete, setComplete] = useState(startDone);
  /** The "this text is hard for you" note was closed for this text. */
  const [hardSeen, setHardSeen] = useState(() => readLocal(`${HARD_SEEN}${textId}`) === "1");
  /** The help note was offered on the first page: it stays until it is dismissed. */
  const [hardOffered, setHardOffered] = useState(false);
  /** The reader's speed (words a minute), read once and kept current as pages are finished. */
  const [wpm, setWpm] = useState(() => Number(readLocal(WPM_KEY)) || DEFAULT_WPM);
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
  // Wait for a settled (not refetching) result before starting, so a stale cached plan or
  // resume point is never used.
  const settled = data != null && !data.analysisPending && !reading.isFetching;
  // Resume at the saved place (book mode keeps it to the word), else the next segment to
  // read, clamped to the available segments.
  const resume = Math.min(
    data?.text.place?.segment ?? data?.text.lastSegment ?? 0,
    Math.max(0, (plans?.length ?? 1) - 1),
  );
  if (segment === null && settled) setSegment(resume);
  /** Book mode opens on this word once: back from grammar, or the saved place. */
  const [startPlace, setStartPlace] = useState<{ segment: number; char: number } | null>();
  if (startPlace === undefined && settled && data) {
    const sel = back?.selected != null ? data.tokens[back.selected] : undefined;
    setStartPlace(
      sel && back
        ? { segment: back.segment, char: sel.start }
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

  usePageHeader(data?.text.title ?? "Reading", {
    reader: !complete && !data?.analysisPending,
    heading: !data?.analysisPending,
  });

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

  /** When this page was opened, for the reading speed. */
  const pageStart = useRef(0);
  useEffect(() => {
    pageStart.current = Date.now();
  }, [current]);
  const resetSegmentState = useCallback(() => {
    setOpenMark(null);
    setHitIndex(null);
    setSelected(null);
    setRevealed(new Set());
    setCredits(new Map());
    lookups.current.clear();
    plainLookups.current.clear();
  }, []);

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
  const [bookAt, setBookAt] = useState<BookScreen>({ screen: 0, screens: 1, anchor: null });
  /** Scroll mode: the first word on screen, once the reader has scrolled. */
  const [scrollAt, setScrollAt] = useState<{ i: number; char: number } | null>(null);
  // Book and Scroll switched mid-text, or the text planned again: the flow opens on the same word.
  const [shownFlow, setShownFlow] = useState({ book, epoch });
  if (shownFlow.book !== book || shownFlow.epoch !== epoch) {
    setShownFlow({ book, epoch });
    const char = shownFlow.book
      ? bookAt.anchor !== null
        ? data?.tokens[bookAt.anchor]?.start
        : undefined
      : scrollAt?.char;
    if (char !== undefined) setStartPlace({ segment: current, char });
    if (shownFlow.book !== book) {
      setScrollAt(null);
      setBookAt((b) => ({ ...b, anchor: null }));
    }
  }
  /** Where the flow opens: the saved word, else the start of the resume segment. */
  const flowStart = plan
    ? { segment: current, char: startPlace?.char ?? plan.segment.charStart }
    : null;
  // The whole text's coverage: once per change of the plans, not on every render.
  const difficulty = useMemo(
    () => (plan ? textDifficulty(plans ?? [plan]) : { coverage: 0 }),
    [plans, plan],
  );
  // Where the reader is in the text and the time left, from the first word on the screen and
  // the reader's own speed: one line, the only counter in book mode.
  const timeLeft = useMemo(() => {
    if (!book || !data) return null;
    const anchor = bookAt.anchor ?? -1;
    const left = flowPlans.reduce(
      (n, p) => n + p.tokens.filter((t) => isWord(t) && t.i >= anchor).length,
      0,
    );
    return {
      page: `${bookAt.screen + 1} of ${Math.max(1, bookAt.screens)}`,
      left: `${minutesFor(left, wpm)} min left`,
    };
  }, [book, data, flowPlans, bookAt.anchor, bookAt.screen, bookAt.screens, wpm]);
  // Scroll mode's one line: the share of the words before the first word on screen, and the
  // time left.
  const flowChar = scrollAt?.char ?? flowStart?.char;
  const scrollLeft = useMemo(() => {
    if (book || !data || flowChar === undefined) return null;
    let words = 0;
    let before = 0;
    for (const p of flowPlans)
      for (const t of p.tokens) {
        if (!isWord(t)) continue;
        words++;
        if ((data.tokens[t.i]?.start ?? 0) < flowChar) before++;
      }
    const pct = words > 0 ? Math.round((before / words) * 100) : 0;
    return `${pct}% · ${minutesFor(words - before, wpm)} min left`;
  }, [book, data, flowPlans, flowChar, wpm]);
  /**
   * The reading controls: hidden by a tap in the middle of the page, and on a phone hidden when
   * the reader opens and again after a page turn or a few seconds. What stays is the paper's margin
   * rows: the title with Reading controls (⋯), and the page with the time left.
   */
  const [bare, setBare] = useState(phoneWide);
  /** How far the text is lifted so the tapped word shows above the word sheet. */
  const [lift, setLift] = useState(0);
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
  // On a phone the controls go again after a few seconds without a touch on them, unless a menu
  // or a sheet of theirs is open.
  useEffect(() => {
    if (!flow || bare || !phoneWide()) return;
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const busy = document.querySelector(
          '.topbar [aria-expanded="true"], [role="menu"], [role="dialog"]',
        );
        if (busy) later();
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
        if (
          document.querySelector('.topbar [aria-expanded="true"], [role="menu"], [role="dialog"]')
        )
          calm();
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
  // The "…" menu (and its grammar view), the shortcuts list and Simplify this page.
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

  // Esc steps back one layer: the selected word, then the highlighting, then focus mode.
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
      if (e.key === "?" && !typing && !t?.closest(OVERLAY_SELECTOR)) {
        e.preventDefault();
        setShortcutsOpen(true);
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
  const grammarQ = useQuery({
    queryKey: ["grammar", "text", textId],
    queryFn: () => services.textGrammar(textId),
    enabled: data != null && !data.analysisPending,
    staleTime: Infinity,
    retry: 1,
  });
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
  const englishAI = prefs.englishAI && aiReady;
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
  // A new text is a new page (its key). "Read it again" keeps the list: those answers are here.
  const askKey = [epoch, mode, glossHelp, blanks, prefs.clozeMeaning, englishAI].join();
  const [asked, setAsked] = useState<{ key: string; segs: number[] }>({ key: askKey, segs: [] });
  const helpSegs = useMemo(() => {
    const before = asked.key === askKey ? asked.segs : [];
    return [...near, ...before.filter((k) => !near.includes(k) && !!plans?.[k])];
  }, [near, asked, askKey, plans]);
  // The words that get help, per segment. One query per segment, so moving on fetches only the
  // new one (the pair used to be fetched again as a new set).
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
  const pairKey = (p: (typeof pairSets)[number]) => [
    "pairs",
    textId,
    p.seg,
    englishAI,
    p.sents.join(","),
  ];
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
      queryFn: () => services.sentencePairs(textId, p.sents, { ai: englishAI }),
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
    queryKey: ["pairs", textId, "tab", tabSent, englishAI],
    queryFn: () => services.sentencePairs(textId, [tabSent as number], { ai: englishAI }),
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
  // count and ‹ ›).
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
  const currentHitTokens = useMemo(
    () => new Set(hitIndex !== null ? (focusHits[hitIndex]?.tokens ?? []) : []),
    [hitIndex, focusHits],
  );
  const pickerTopics = useMemo(() => topicsInText(hits), [hits]);
  const suggestedTopics = useMemo(
    () =>
      pickerTopics
        .map((t) => ({ ...t, score: topicPriority(t.topic, markContext) }))
        .filter((t) => t.score >= 1.5)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4),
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
  /** "Highlight this" from the Sentence tab: the phone has no margin marks. */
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
    const next = hitIndex === null ? (dir === 1 ? 0 : n - 1) : (hitIndex + dir + n) % n;
    setHitIndex(next);
    const first = focusHits[next]?.tokens[0];
    const el = document.querySelector<HTMLElement>(`.k-reader [data-i="${first}"]`);
    el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  };

  // While a word's sheet is open, lift the text so the word stays above it, as the sheet slides
  // up, fills with the entry, or is pulled up. Scroll lifts too: scrolling would move the place.
  useEffect(() => {
    if (!flow || selected === null || !inspectorOpen) {
      liftRest.current = 0;
      return;
    }
    const sheet = document.querySelector(".inspector-panel");
    if (!sheet) return;
    let frame = 0;
    const run = () => {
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
    // The sheet's box keeps its size when the entry arrives or the sheet is pulled up. Only the
    // peek's height in its style, or `data-sheet`, says where it comes to rest now.
    const grown = new MutationObserver(run);
    grown.observe(sheet, { attributeFilter: ["style", "data-sheet"] });
    sheet.addEventListener("transitionend", run);
    return () => {
      cancelAnimationFrame(frame);
      later.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
      grown.disconnect();
      sheet.removeEventListener("transitionend", run);
    };
  }, [flow, selected, inspectorOpen]);

  /** The Sentence tab asked for (Side by side's English, Ctrl-click). */
  const [sentenceFor, setSentenceFor] = useState<{ n: number; token: number }>();
  // Stable for the memo'd Reader: a tap draws the text once, not again per lookup.
  const onTokenClick = useStableHandler((i: number) => {
    setSelected(i);
    card.restart();
    setInspectorOpen(true);
    // On a phone the inspector is a bottom sheet: the text lifts so the word stays above it
    // (the effect above).
    // The tour opening a word's card is not the learner looking it up.
    if (isTourTap()) return;
    // In the flow the tap may be on another segment: the word is looked up and filed there.
    const seg = plans ? segmentOfToken(plans, i, current) : current;
    const segPlan = seg === current ? plan : plans?.[seg];
    const key = segPlan?.tokens.find((t) => t.i === i)?.key;
    const tok = data?.tokens[i];
    const t = tok && tok.particle_of !== null ? (data?.tokens[tok.particle_of] ?? tok) : tok;
    // A word that is another word here ("zijn hond" is not the verb "zijn"; a name; a
    // diminutive) counts as help on this page, but must not bring the lemma's card back.
    const shown = englishOnScreen(seg);
    const blank = segPlan?.clozes.includes(i) || (t && segPlan?.clozes.includes(t.i));
    if (key) lookups.current.set(seg, (lookups.current.get(seg) ?? 0) + 1);
    if (key && t && shown && !shown.has(t.i) && !blank)
      plainLookups.current.set(seg, (plainLookups.current.get(seg) ?? new Set()).add(t.i));
    if (key && !(t && contextGloss(t).notTheCard)) {
      setPageTaps((m) => {
        const cur = m.get(seg) ?? [];
        return cur.includes(key) ? m : new Map(m).set(seg, [...cur, key]);
      });
      // Fire and forget: a failed lookup count is not worth interrupting the reading.
      services.recordLookup(textId, key).catch((e: unknown) => {
        console.warn("Could not record the lookup:", e);
      });
    }
  });

  const onClozeAnswer = useStableHandler((i: number, answer: string, hints: number) => {
    const tok = data?.tokens[i];
    if (!tok) return;
    // Credit by help used: unaided 1, first letter 0.5, half the word 0.25, revealed 0.
    const correct = answer !== "" && matchAnswer(answer, tok.text) !== "incorrect";
    const credit = !correct ? 0 : hints === 0 ? 1 : hints === 1 ? 0.5 : hints === 2 ? 0.25 : 0;
    setCredits((prev) => new Map(prev).set(i, credit));
    // The first answer per blank teaches the learner model; retries do not count. The blank may
    // be on another segment of the flow: its key is in that segment's plan.
    const seg = plans ? segmentOfToken(plans, i, current) : current;
    const key = (seg === current ? plan : plans?.[seg])?.tokens.find((t) => t.i === i)?.key;
    if (key && !credits.has(i)) {
      services.recordClozeAnswer(key, correct && hints < 3, hints > 0).catch((e: unknown) => {
        console.warn("Could not record the cloze answer:", e);
      });
    }
  });
  const onMarkClick = useStableHandler((sent: number, el: HTMLElement) =>
    setOpenMark((cur) => (cur?.sent === sent ? null : { sent, el })),
  );

  const actions = useWordActions(
    reading.data?.text.sourceKind === "ai" ? "ai" : "reading",
    () => qc.invalidateQueries({ queryKey: ["reading", textId] }),
    (key, change) => setFrozen((f) => (f ? { ...f, plan: relabelKey(f.plan, key, change) } : f)),
  );

  const goTo = (n: number) => {
    resetSegmentState();
    setSegment(n);
  };

  /**
   * Record that segment `seg` was read (its stats, the reading speed, the resume point). A
   * segment already recorded, or before the resume point, is not sent again: it would read as an
   * "easy" signal with no stats.
   */
  const recordSegment = async (seg: number, p: SegmentPlan) => {
    // A pass and Finish can meet on one page: the second waits for the save that is running, and
    // saves the page itself only when that one failed.
    let waitedFailed = false;
    while (saving.current.has(seg))
      await saving.current.get(seg)!.catch(() => {
        waitedFailed = true;
      });
    if (!data || finished.current.has(seg) || seg < data.text.lastSegment) return;
    const save = saveSegment(data, seg, p);
    saving.current.set(seg, save);
    try {
      await save;
    } catch (e) {
      // The save it waited for also failed, and that error is already on screen.
      throw waitedFailed ? new SavedErrorShown() : e;
    } finally {
      saving.current.delete(seg);
    }
  };
  const saveSegment = async (data: ReadingView, seg: number, p: SegmentPlan) => {
    const words = p.tokens.filter(isWord).length;
    // In one flow (book mode) the answers of all pages are kept: count this page's own.
    const own = new Set(p.clozes);
    const mine = [...credits].filter(([i]) => own.has(i));
    // Blanks shown in Cloze mode count as answered even if left empty or revealed (0 credit).
    const tested = Math.max(mine.length, blanks ? p.clozes.length : 0);
    const credit = mine.reduce((a, [, c]) => a + c, 0);
    // Each answered or revealed blank's credit, in page order (revealed is 0). A blank skipped
    // without an answer says nothing about the blank cut.
    const blankCredits = p.clozes
      .filter((i) => credits.has(i) || revealed.has(i))
      .map((i) => credits.get(i) ?? 0);
    const shown = englishOnScreen(seg);
    const per100 = (n: number) => (words > 0 ? (n / words) * 100 : 0);
    await services.finishSegment(textId, seg, {
      clozeAccuracy: tested > 0 ? credit / tested : null,
      lookupsPer100: per100(lookups.current.get(seg) ?? 0),
      englishShown: mode === "gloss" || mode === "side",
      // Look-ups against the unknown words the model expects, both over the words without
      // their English on screen; Side by side shows every word's English.
      signal: {
        lookupsPer100: per100(plainLookups.current.get(seg)?.size ?? 0),
        expectedPer100: shown ? per100(expectedUnknown(p, data.tokens, shown)) : 0,
      },
      blankCredits,
    });
    finished.current.add(seg);
    lookups.current.delete(seg);
    plainLookups.current.delete(seg);
    // The reader's speed, for the time left: this page's words over the time it was open.
    const faster = nextWpm(wpm, words, Date.now() - pageStart.current);
    writeLocal(WPM_KEY, String(faster));
    setWpm(faster);
    pageStart.current = Date.now();
    // Keep the cached resume point current so reopening the text does not use a stale one.
    qc.setQueryData<ReadingView | null>(["reading", textId], (d) =>
      d ? { ...d, text: { ...d.text, lastSegment: Math.max(d.text.lastSegment, seg + 1) } } : d,
    );
    // The page moved the amount of help; the pages after it get plans with the new amount now, so
    // it shows at the turn. This page and the ones before keep theirs (nothing moves).
    void services
      .getReading(textId)
      .then((fresh) => {
        if (fresh)
          qc.setQueryData<ReadingView | null>(["reading", textId], (d) =>
            d ? withLaterPlans(d, fresh, seg) : d,
          );
      })
      .catch(() => {});
    void qc.invalidateQueries({ queryKey: ["texts"], refetchType: "none" });
  };

  /**
   * The text is one flow (Book and Scroll), its segments one after another. When the first word
   * on the screen is in a later segment, the ones before are recorded as read (as Next did);
   * going back just moves the place. The text stays on screen throughout.
   */
  const passing = useRef(false);
  const passTo = async (n: number): Promise<void> => {
    if (passing.current) return;
    if (!plans || n === current) return;
    if (n < current) {
      setSegment(n);
      return;
    }
    passing.current = true;
    try {
      for (let k = current; k < n; k++) {
        const p = k === current ? plan : plans[k];
        if (p) await recordSegment(k, p);
      }
      setSegment(n);
    } catch (e) {
      if (!(e instanceof SavedErrorShown)) toast("Could not save your progress", errorText(e));
    } finally {
      passing.current = false;
      // A place saved during this pass is older than the pages recorded after it, so it is saved
      // again. The newest place is saved, also when the text was left and opened again since.
      const ps = placeSave.current;
      const place = ps.duringPass && newestPlace.get(textId);
      ps.duringPass = null;
      if (place) writePlace(place);
    }
  };
  // Which segment the screen starts in: the place moves with the reader. An effect, so a move
  // made while a pass was recording is caught up as soon as that pass is in (current changes).
  const anchorChar = book
    ? bookAt.anchor !== null
      ? data?.tokens[bookAt.anchor]?.start
      : undefined
    : scrollAt?.char;
  useEffect(() => {
    if (anchorChar === undefined || !plans) return;
    const seg = segmentAtChar(plans, anchorChar);
    if (seg >= 0 && seg !== current) void Promise.resolve().then(() => passTo(seg));
    // passTo reads the latest state; this runs when the place or the segment moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorChar, current]);
  /** The end of the flow: every segment read, then the text is done. */
  const finishFlow = async () => {
    if (!plans || !data || finishing) return;
    setFinishing(true);
    try {
      for (let k = current; k < plans.length; k++) {
        const p = k === current ? plan : plans[k];
        if (p) await recordSegment(k, p);
      }
      setSegment(plans.length - 1);
      resetSegmentState();
      setInspectorOpen(false);
      setComplete(true);
      void qc.invalidateQueries({ queryKey: ["activity"] });
    } catch (e) {
      if (!(e instanceof SavedErrorShown)) toast("Could not save your progress", errorText(e));
    } finally {
      setFinishing(false);
    }
  };

  // ← → turn the book's page, or scroll a screen.
  useEffect(() => {
    stepRef.current = (dir) => {
      if (book) bookRef.current?.turn(dir);
      else scrollRef.current?.step(dir);
    };
  });
  // Android: the volume keys turn pages while the reader is open, when asked for.
  const volumeOn = book && prefs.volumeKeys && !complete;
  useEffect(() => {
    if (!volumeOn) return;
    return takeVolumeKeys((dir) => stepRef.current(dir));
  }, [volumeOn]);

  // The place to the word, saved a little after the reader stops (and on leaving).
  const placeSave = useRef<{
    key: string;
    timer: number;
    run: (() => void) | null;
    /** The place saved while a pass was being recorded. */
    duringPass: Place | null;
  }>({ key: "", timer: 0, run: null, duringPass: null });
  const writePlace = ({ segment, char }: Place) => {
    services.savePlace?.(textId, segment, char).catch((e: unknown) => {
      console.warn("Could not save the place:", e);
    });
  };
  const charOfToken = useCallback((i: number) => data?.tokens[i]?.start, [data]);
  const onBookScreen = (s: BookScreen) => {
    if (s.screen !== bookAt.screen) {
      setLift(0);
      // A page turn puts the controls away on a phone: the page is the screen.
      if (phoneWide()) setBare(true);
    }
    setBookAt(s);
    const char = s.anchor !== null ? charOfToken(s.anchor) : undefined;
    if (char !== undefined) savePlaceSoon(char);
  };
  /** Save the place at `char` after the pause. `opened` is where this visit opened, if known. */
  const savePlaceSoon = (char: number, opened?: string) => {
    if (!services.savePlace) return;
    const ps = placeSave.current;
    const key = String(char);
    // The first place of a visit is where it opened: nothing new to save.
    if (!ps.key) {
      ps.key = opened ?? key;
      if (ps.key === key) return;
    }
    if (key === ps.key) return;
    ps.key = key;
    window.clearTimeout(ps.timer);
    // The page that holds the word: `current` is behind while a pass is being recorded.
    const at = segmentAtChar(plans ?? [], char);
    const place = { segment: at >= 0 ? at : current, char };
    ps.run = () => {
      ps.run = null;
      newestPlace.set(textId, place);
      // The text opened again soon comes from the cache, so the place goes there too.
      qc.setQueryData<ReadingView | null>(["reading", textId], (d) =>
        d ? { ...d, text: { ...d.text, place } } : d,
      );
      // Saved at once, because the app can close before the pass is done.
      ps.duringPass = passing.current ? place : null;
      writePlace(place);
    };
    ps.timer = window.setTimeout(() => ps.run?.(), PLACE_DELAY);
  };
  /** Mark as not read: no place is saved after it, also not by a pass that is running. */
  const forgetPlace = () => {
    const ps = placeSave.current;
    window.clearTimeout(ps.timer);
    ps.run = null;
    ps.duringPass = null;
    newestPlace.delete(textId);
  };
  useEffect(
    () => () => {
      const ps = placeSave.current;
      window.clearTimeout(ps.timer);
      ps.run?.();
    },
    [],
  );
  /** Scroll mode: the first word on screen, reported once the scrolling settles. */
  const onScrollAnchor = (a: FlowAnchor) => {
    // The same word again (a reflow, a small scroll): nothing moved.
    if (a.char === scrollAt?.char) return;
    // Scrolling on puts the controls away on a phone, as a page turn does.
    if (phoneWide()) setBare(true);
    setScrollAt({ i: a.i, char: a.char });
    savePlaceSoon(a.char, flowStart ? String(flowStart.char) : undefined);
  };

  if (reading.isError && !reading.data && waitingForComputer) {
    return (
      <div className="page">
        <EmptyState
          title="Waiting for your computer to prepare this text"
          description="It opens here when it's ready."
          action={
            <Link to="/" className="k-btn k-btn--secondary">
              Back to library
            </Link>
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
                Retry
              </Button>
              <Link to="/" className="k-btn">
                Back to Read
              </Link>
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
          <Link to="/">Back to library</Link>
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
            Retry word help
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
            <Link to="/" className="k-btn k-btn--primary">
              Back to Read
            </Link>
          }
        />
      </div>
    );
  }

  const allAnswered = plan.clozes.every((i) => credits.has(i) || revealed.has(i));
  const closeHard = () => {
    writeLocal(`${HARD_SEEN}${textId}`, "1");
    setHardSeen(true);
  };
  // The whole text's coverage, the same number as on Read.
  const known = Math.round(difficulty.coverage * 100);
  // The highlighted (amber) words to learn, not every unknown word.
  const toLearn = plan.introduce.length;
  const knownTitle = `${known}% of this text known · ${toLearn} ${toLearn === 1 ? "word" : "words"} to learn on this page`;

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
            setScrollAt(null);
            setBookAt((b) => ({ ...b, anchor: null }));
            setStartPlace(null);
            goTo(0);
            savePlaceSoon(plans?.[0]?.segment.charStart ?? 0);
          }}
        />
        {/* In book mode the credit waits for the end: under the book it took the pages' room. */}
        {book ? (
          <>
            <StoryCredit sourceRef={data.text.sourceRef} />
            <NewsCredit sourceRef={data.text.sourceRef} />
          </>
        ) : null}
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
        {/* The two modes that help with a hard text, named as their tabs are. */}
        <span>
          This text has many new words. Side by side shows the English of each sentence, and Gloss
          shows the meaning of the new words.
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
  // The words to practise at the end: all of the text's taps.
  const endTaps = [...new Set([...pageTaps.values()].flat())];
  const pageBody = (
    <>
      {/* Every page shows as one flow, so the notice is for the whole text. */}
      {mode === "cloze" && flowPlans.every((p) => p.clozes.length === 0) ? (
        <p className="reader-cloze-empty" role="status">
          Cloze hides only words you know well, and this page has none yet.
        </p>
      ) : null}
      <div key="flow" className="reader-turn">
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
            onTokenClick={onTokenClick}
            onClozeAnswer={onClozeAnswer}
          />
        )}
      </div>
      {/* Scroll's end card: the credits, the words to practise, Finish. The book shows the
          credits on the finish screen instead. */}
      {book ? null : (
        <>
          <StoryCredit sourceRef={data.text.sourceRef} />
          <NewsCredit sourceRef={data.text.sourceRef} />
        </>
      )}
      {endTaps.length >= PRACTISE_FROM ? (
        <section className="page-end" aria-label="Practice this page's words">
          <div className="page-end-chips" lang="nl">
            {/* The same list as the count and the link: in one flow a page with no taps of its
                own still shows the text's words (it read pageTaps.get(current)! and crashed). */}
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
          <Button variant="primary" disabled={finishing} onClick={() => void finishFlow()}>
            Finish
          </Button>
        </div>
      )}
    </>
  );

  return (
    <ReaderLeave.Provider value={leaveFor}>
      <div
        className="reader-page"
        style={prefsStyle(prefs)}
        {...(prefs.theme !== "app" ? { "data-reading-theme": prefs.theme } : {})}
        {...(readingFocus ? { "data-focus": "" } : {})}
        {...(flow ? { "data-book": "" } : {})}
      >
        {toolbarEl
          ? createPortal(
              <>
                {/* The reader on a phone has no tab bar: the way back to Read. */}
                {flow ? (
                  <Link
                    to="/"
                    className="rbar-back"
                    aria-label="Back to library"
                    title="Back to library"
                  >
                    <ChevronLeft size={20} aria-hidden />
                    <span className="rbar-back-label">Library</span>
                  </Link>
                ) : null}
                {flow ? <span className="rbar-title">{data.text.title}</span> : null}
                <span className="rbar-known" title={knownTitle}>
                  {known}% known
                </span>
                {focusTopic ? (
                  <FocusChip
                    topic={focusTopic}
                    count={focusHits.length}
                    current={hitIndex}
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
                      aiReady,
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
                      blanks && plan.clozes.length > 0 && !allAnswered
                        ? () => setRevealed(new Set(plan.clozes))
                        : undefined
                    }
                    onSimplify={aiReady ? () => setSimplifyAt(current) : undefined}
                    onEditDetails={() => setDetailsOpen(true)}
                    onMarkNotRead={
                      services.markNotRead && (data.text.lastSegment > 0 || data.text.place)
                        ? () => {
                            forgetPlace();
                            void services.markNotRead!(textId)
                              .then(async () => {
                                await qc.invalidateQueries();
                                toast(
                                  "Marked as not read",
                                  "Its reviews and words stay as they are.",
                                );
                                void navigate({ to: "/" });
                              })
                              .catch((e: unknown) =>
                                toast("Couldn't mark it as not read", errorText(e)),
                              );
                          }
                        : undefined
                    }
                    onShortcuts={() => setShortcutsOpen(true)}
                  />
                </span>
                {/* On a computer the way back is always in the bar; the phone has ‹ or tabs. */}
                <Link to="/" className="rbar-home">
                  Back to library
                </Link>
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
            <Link to="/" className="reader-focus-exit">
              Back to library
            </Link>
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
            layoutKey={[
              prefs.size,
              prefs.leading,
              prefs.font,
              prefs.margins,
              prefs.spread,
              prefs.justify,
              prefs.english,
            ].join("-")}
            prefs={prefs}
            lang={data.text.lang}
            start={
              // Open where the reader was: the saved word, else the start of the resume segment.
              { pageKey: `flow-${epoch}`, char: startPlace?.char ?? plan.segment.charStart }
            }
            charOf={charOfToken}
            // One flow: only the end of the text leads on (to the finish).
            canLeave={(dir) => dir > 0 && !finishing && !complete}
            onLeave={() => void finishFlow()}
            onScreen={onBookScreen}
            onMiddle={() => setBare((v) => !v)}
            lift={inspectorOpen ? lift : 0}
            handle={bookRef}
          >
            {pageBody}
          </BookPages>
        ) : flowStart ? (
          <ScrollFlow
            key={`flow-${epoch}`}
            start={flowStart}
            plans={plans ?? [plan]}
            charOf={charOfToken}
            onAnchor={onScrollAnchor}
            // The place records the pages passed (passTo, as in the book): nothing to do here.
            onPass={() => {}}
            volumeKeys={prefs.volumeKeys && !complete}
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
          >
            <div
              className="scroll-lift"
              onClick={(e) => {
                // A tap on the text away from a word hides or shows the controls (Book's middle
                // tap; Scroll has no sides to turn).
                if (e.defaultPrevented || !(e.target instanceof Element)) return;
                if (e.target.closest(OWN_TAP) || window.getSelection()?.toString()) return;
                setBare((v) => !v);
              }}
              style={{ "--book-lift": `${inspectorOpen ? lift : 0}px` } as CSSProperties}
            >
              {pageBody}
            </div>
          </ScrollFlow>
        ) : null}
        {/* The easier version opens over the page, not in its flow: in the flow it made the page
            longer and the screens re-measure. */}
        {simplifyAt === current ? (
          <div className="simplify-over" role="dialog" aria-label="Simplify this page">
            <SimplifyPage
              key={current}
              text={data.text.content.slice(plan.segment.charStart, plan.segment.charEnd)}
              onClose={() => setSimplifyAt(null)}
            />
          </div>
        ) : null}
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
          <div className="book-margin" aria-hidden={!bare}>
            {/* The phone's way back while the controls are hidden. */}
            <Link to="/" className="book-margin-back" tabIndex={bare ? 0 : -1}>
              <span aria-hidden>‹</span> Library
            </Link>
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
    </ReaderLeave.Provider>
  );
}
