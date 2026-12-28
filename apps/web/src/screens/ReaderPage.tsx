import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearch } from "@tanstack/react-router";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type BookHandle, BookPages, type BookScreen } from "./reader/BookPages.js";
import { type FlowAnchor } from "./reader/flowAnchor.js";
import { ScrollFlow, type ScrollHandle } from "./reader/ScrollFlow.js";
import { useCardWords, useWordCard } from "./reader/useWordCard.js";
import { useOutline } from "./reader/useOutline.js";
import { phoneWide, useBars, useKeptBars } from "./reader/useBars.js";
import { useFlowPlan } from "./reader/useFlowPlan.js";
import { useWordColors } from "./reader/useWordColors.js";
import { useReaderSettings } from "./reader/useReaderSettings.js";
import { useFocusMode, useFullScreen } from "./reader/useFocusMode.js";
import { useReaderBookmarks } from "./reader/useReaderBookmarks.js";
import { type ScreenWords, screenWords as wordsOnScreen } from "./reader/screenWords.js";
import { useFocusAfterJump, useReaderContents } from "./reader/useReaderContents.js";
import { useReaderEnglish } from "./reader/useReaderEnglish.js";
import {
  useGrammarChoice,
  useGrammarHits,
  useMarkContext,
  useReaderGrammar,
} from "./reader/useReaderGrammar.js";
import { useReaderSearch } from "./reader/useReaderSearch.js";
import { useReaderSelection } from "./reader/useReaderSelection.js";
import { useAboutText, useFactsForReport, useMinutesLeft } from "./reader/useTextFacts.js";
import { useWordLift } from "./reader/useWordLift.js";
import { focusTappedWord } from "./reader/textFocus.js";
import { useWordOnPage } from "./reader/useWordOnPage.js";
import { useReaderKeys, useReaderStep } from "./reader/useReaderKeys.js";
import { useReaderLayers } from "./reader/useReaderLayers.js";
import { FocusExits, ReaderBar, ReaderFloats } from "./reader/ReaderBar.js";
import { ReaderCard } from "./reader/ReaderCard.js";
import {
  offersPractice,
  ReaderFinish,
  useCountedAtOpen,
  useBookFocus,
} from "./reader/ReaderEnd.js";
import { ReaderFoot } from "./reader/ReaderFoot.js";
import { MarkPop } from "./reader/ReaderGrammar.js";
import { ReaderBottom } from "./reader/ReaderBottom.js";
import { ReaderPanel } from "./reader/ReaderPanel.js";
import { ReaderSelection } from "./reader/ReaderSelection.js";
import { ReaderStates } from "./reader/ReaderStates.js";
import { ReaderText } from "./reader/ReaderText.js";
import { MarginMarks } from "./reader/annotations/MarginMarks.js";
import { headingMap, textDifficulty } from "@app/core";
import { knownPercent, useToast } from "@app/ui";
import { useServices } from "../services/context.js";
import { type MenuView, ShortcutsDialog } from "./reader/ReaderMenu.js";
import { TextDetailsDialog } from "./library/TextDetailsDialog.js";
import { prefsStyle, TEXT_SIZES, useReaderPrefs } from "./reader/readerPrefs.js";
import "./reader/reader.css";
import { SimplifyOver, useSimplify } from "./reader/SimplifyPage.js";
import { useAIReady } from "./StoryForm.js";
import { writeLastText } from "../lastText.js";
import { useStableHandler } from "../useStableHandler.js";
import { errorText, underlyingError } from "../services/errors.js";
import { recordError } from "../feedback/feedback.js";
import { useShell } from "../shell/ShellContext.js";
import { useReaderAudio } from "../audio/ReaderAudio.js";
import { useCanAddTexts } from "../platform/canAddTexts.js";
import { readLocal, writeLocal } from "../storage/local.js";
import { useReadingSession } from "./readingSession.js";
import { useReaderColumns } from "./reader/useReaderColumns.js";
import { usePlaceSave } from "./reader/usePlaceSave.js";
import { ReaderLeave, rememberReader, takeReaderReturn } from "./reader/readerReturn.js";
import { pageNeedsHelp } from "./reader/pageNeedsHelp.js";
import { useSoundUnlock } from "../practice/feel.js";
import { usePhoneWindow } from "../shell/revealAboveSheet.js";
import { isTourTap } from "../shell/tourTap.js";
import { currentDevice } from "../platform/index.js";
import { useGoUp, useTextOrigin } from "../shell/UpLink.js";

const HARD_SEEN = "vuurtoren-hard-seen:";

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
 * Reader page: the whole text as one flow, in Book or in Scroll. Its controls live in its own bar (ReaderBar.tsx: title, "82% known", Read | Cloze | Gloss | Side by side, Aa, …); the word inspector
 * slides in from the right when a word is chosen.
 */
export function ReaderPage({ textId, startDone = false }: { textId: string; startDone?: boolean }) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const goUp = useGoUp();
  const origin = useTextOrigin();
  const { mode, setMode, inspectorEl, inspectorOpen, setInspectorAvailable, setInspectorOpen } =
    useShell();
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
  // Unknown while the list is on its way: nothing says it failed until then.
  const waitingForComputer =
    reading.isError && !canAdd && listed.isPending
      ? undefined
      : !canAdd && listed.data?.some((t) => t.id === textId && !t.analyzed) === true;

  // Back from a grammar topic this reader opened: the same page, the same word.
  const [back] = useState(() => takeReaderReturn(textId));
  const [segment, setSegment] = useState<number | null>(back?.segment ?? null);
  const [selected, setSelected] = useState<number | null>(back?.selected ?? null);
  /** Words opened from the card, and its tab. */
  const card = useWordCard(back?.card);
  const { stack, close: closeCard } = card;
  /** The restored word's sheet has not opened yet: closing logic must not clear it. */
  const restoring = useRef(back?.selected != null);
  /** The "this text is hard for you" note was closed for this text. */
  const [hardSeen, setHardSeen] = useState(() => readLocal(`${HARD_SEEN}${textId}`) === "1");
  /** The help note was offered on the first page: it stays until it is dismissed. */
  const [hardOffered, setHardOffered] = useState(false);
  const [clozeSeen, setClozeSeen] = useState(false);
  /** Bumped when the plan is deliberately recomputed (new-word budget changed). */
  const [epoch, setEpoch] = useState(0);
  const grammarChoice = useGrammarChoice(back?.focusTopic);
  const { focusTopic, openMark, setOpenMark, setHitIndex } = grammarChoice;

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
      card: { stack, tab: card.tab },
    });

  const { plan, flowPlans, flowPlan, setFrozen } = useFlowPlan({ plans, current, segment, epoch });

  useEffect(() => {
    if (data?.analysisPending) return;
    // Back from a grammar topic with a word selected: its sheet opens again, as it was.
    if (back?.selected != null) setInspectorOpen(true);
    return () => setInspectorOpen(false);
  }, [setInspectorOpen, back?.selected, data?.analysisPending]);
  // On a phone the panel stays away: the card is a sheet of its own.
  const inPanel = !usePhoneWindow() && !data?.analysisPending;
  useEffect(() => {
    setInspectorAvailable(inPanel);
    return () => setInspectorAvailable(false);
  }, [inPanel, setInspectorAvailable]);
  useEffect(() => writeLastText(textId), [textId]);

  // Reading comforts (per device) and reading focus mode.
  const [prefs, setPrefs] = useReaderPrefs();
  // The end of a text plays the chime: wake the sound on the reader's first tap or key, as
  // Practice does (browsers keep audio asleep until a gesture).
  useSoundUnlock();
  const { readingFocus, setReadingFocus, canFocus } = useFocusMode();
  // Both page modes show the text as one flow: Book turns it (BookPages.tsx), Scroll scrolls it
  // (ScrollFlow.tsx). While the analysis runs the text shows plain instead (below).
  const flow = !data?.analysisPending;
  const book = prefs.pages === "turn" && flow;
  const bookRef = useRef<BookHandle | null>(null);
  const scrollRef = useRef<ScrollHandle | null>(null);
  const [bookAt, setBookAt] = useState({ screen: 0, screens: 1 });
  /** The words on screen, from Book or Scroll. In Scroll null until the reader has scrolled. */
  const [at, setAt] = useState<FlowAnchor | null>(null);
  /** Book: the reader's place, which stays when the book only shows a tapped word's page. */
  const [placeAt, setPlaceAt] = useState<number | undefined>(undefined);
  // Kept while the tokens are the same: saving the place refetches the text, not its words.
  const tokens = data?.tokens;
  const charOfToken = useCallback((i: number) => tokens?.[i]?.start, [tokens]);
  /** The same, also when the text opens and when its lines move. The place is never read from it. */
  const [screenWords, setScreenWords] = useState<ScreenWords | null>(null);
  const showWords = (
    a: FlowAnchor | null,
    how?: { opened?: number | undefined; stays?: boolean },
  ) => setScreenWords((was) => wordsOnScreen(was, a, charOfToken, how));
  /** How far the text is lifted so the tapped word shows above the word sheet. */
  const [lift, setLift] = useState(0);
  // Book and Scroll switched mid-text, or the text planned again: the flow opens on the same word.
  const [shownFlow, setShownFlow] = useState({ book, epoch });
  if (shownFlow.book !== book || shownFlow.epoch !== epoch) {
    setShownFlow({ book, epoch });
    if (at) setStartPlace({ char: at.char });
    if (shownFlow.book !== book) {
      setAt(null);
      setPlaceAt(undefined);
      setScreenWords(null);
      setLift(0);
    }
  }
  /** Where the flow opens: the saved word, else the start of the resume segment. */
  const flowStart = plan ? { char: startPlace?.char ?? plan.segment.charStart } : null;
  const { onOpen, savePlaceSoon, onPass, forgetPlace } = usePlaceSave(textId, plans, current);

  const bookmarks = useReaderBookmarks({ textId, data, plans, current, book, at, flowStart });
  const { annotations, canBookmark, ribbonPlace, toggleBookmark } = bookmarks;
  /** The characters on screen that can count as read: to the end of the last word. */
  const screenRange = useMemo(() => {
    const first = screenWords ? data?.tokens[screenWords.first] : undefined;
    const last = screenWords ? data?.tokens[screenWords.last] : undefined;
    if (!screenWords || !first || !last) return null;
    return { start: Math.max(first.start, screenWords.from), end: last.end };
  }, [screenWords, data?.tokens]);
  // The session calls these only from events and effects, so they may use what is defined below.
  const session = useReadingSession({
    textId,
    data,
    plan,
    current,
    mode,
    startDone,
    anchorChar: book ? placeAt : at?.char,
    screen: screenRange,
    view: (seg) => english.pageView(seg),
    setSegment,
    onFinished: () => {
      resetSegmentState();
      setInspectorOpen(false);
    },
    onPass,
  });
  const { revealed, credits, finishing, complete, leaveEnd, resetPage } = session;
  const today = useCountedAtOpen();
  const colors = useWordColors(plan, setFrozen, session.replan, session.tapsFollow);
  const resetSegmentState = useCallback(() => {
    setOpenMark(null);
    setHitIndex(null);
    setSelected(null);
    resetPage();
  }, [resetPage, setOpenMark, setHitIndex]);

  // The whole text's coverage: once per change of the plans, not on every render.
  const difficulty = useMemo(
    () => (plan ? textDifficulty(plans ?? [plan]) : { coverage: 0 }),
    [plans, plan],
  );
  const flowChar = at?.char ?? flowStart?.char;
  const [again, setAgain] = useState(false);
  const minutes = useMinutesLeft(textId, data, session, again ? flowChar : undefined);
  /** Scroll, at the end of the text: the lift that could not become scroll. It stays meanwhile. */
  const liftRest = useRef(0);
  const pageRef = useRef<HTMLDivElement>(null);
  const { bare, setBare, toggleBars, showBars, floatAt, marginRef, barRefs } = useBars({
    flow,
    book,
    complete,
    readingFocus,
    canBookmark,
    plan,
    pageRef,
  });
  useBookFocus(pageRef, again && book && !complete);
  // The "…" menu (and its grammar view), the shortcuts list and Simplify this part.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuView, setMenuView] = useState<MenuView>("menu");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const simplify = useSimplify();
  const chipPicker = useRef(false);
  const { barRef } = barRefs;
  const exitsRef = useFullScreen({ readingFocus, setReadingFocus, flow, barRef });

  /** The word chosen, as the page last showed it. */
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  });
  /** Turns the page (set below, once the page's navigation is known). */
  const stepRef = useRef<(dir: 1 | -1) => void>(() => {});
  /** The / key: the search field, in Contents (set below). */
  const searchKeyRef = useRef<() => void>(() => {});
  const heldRef = useRef(false);
  const closeWord = useStableHandler((why: "close" | "hold") => {
    heldRef.current = why === "hold" && inspectorOpen;
    setInspectorOpen(false);
  });
  // Closing the card clears the selection and gives the focus back to the word, if it is on show.
  useEffect(() => {
    if (inspectorOpen) {
      restoring.current = false;
      return;
    }
    // Back from grammar: the sheet is about to open again.
    if (restoring.current) return;
    const i = selectedRef.current;
    if (i === null) return;
    // The card is on its way out: the page is drawn for it between the frames.
    startTransition(() => {
      setSelected(null);
      closeCard();
    });
    // After a hold the selection has the focus.
    const held = heldRef.current;
    heldRef.current = false;
    if (held) return;
    focusTappedWord(i);
  }, [inspectorOpen, closeCard]);

  const words = useCardWords(textId, data, selected, stack);

  const { settingsQ, help, setHelpDraft, glossHelp, saveSettings } = useReaderSettings({
    textId,
    resetSegmentState,
    setEpoch,
  });

  // Grammar: hits are detected once per text and stored. The reader shows them as quiet
  // margin marks, or all hits of one focus topic.
  // They are also loaded when a word is selected, as context for "Explain this sentence".
  const marksOn = settingsQ.data?.grammarMarks ?? true;
  const { grammarQ, hits } = useGrammarHits(textId, data);
  useFactsForReport({ textId, data, plan, current, mode, prefs, grammarQ });
  const aboutText = useAboutText(data, hits);
  const { markContext, setRecent } = useMarkContext();

  // Translations by mode: Read shows none (clean text; click a word for its meaning), Cloze
  // only the blanks' meanings (the hint), Gloss whatever the dial selects.
  // Blanks: always in Cloze mode; in Gloss mode only when the user turns them on.
  const blanks = mode === "cloze" || (mode === "gloss" && (settingsQ.data?.glossClozes ?? false));
  const english = useReaderEnglish({
    textId,
    data,
    plan,
    plans,
    current,
    epoch,
    mode,
    glossHelp,
    blanks,
    prefs,
    hits,
    words,
  });
  const audio = useReaderAudio();
  const grammar = useReaderGrammar({
    data,
    plan,
    hits,
    marksOn,
    english,
    flowPlans,
    screenWords,
    selected,
    onShown: () => closeWord("close"),
    markContext,
    setRecent,
    ...grammarChoice,
  });

  useWordLift({ flow, book, selected, inspectorOpen, setLift, liftRestRef: liftRest });

  // Contents: a column on the left on a computer, a sheet on a phone.
  const showContents = flow && !complete;
  const columns = useReaderColumns(showContents, TEXT_SIZES[prefs.size] ?? 19.5);
  const { contentsOpen, setContentsOpen } = columns;
  // Stable for the memo'd Reader: a tap draws the text once, not again per lookup.
  const onTokenClick = useStableHandler((i: number) => {
    setSelected(i);
    card.restart();
    columns.openCard();
    // The tour opening a word's card is not the learner looking it up.
    if (isTourTap()) return;
    // In the flow the tap may be on another segment: the word is looked up and filed there.
    session.onTap(i);
  });

  const onMarkClick = useStableHandler((sent: number, el: HTMLElement) =>
    setOpenMark((cur) => (cur?.sent === sent ? null : { sent, el })),
  );

  const steppedRef = useKeptBars();
  const stepGrammar = (dir: 1 | -1) => {
    steppedRef.current = true;
    grammar.stepHit(dir);
  };

  const goTo = (n: number) => {
    resetSegmentState();
    setSegment(n);
  };

  // Android: the volume keys turn or scroll while the text is open, when that setting is on.
  const volumeOn = flow && !!plan && prefs.volumeKeys && !complete;
  useReaderStep({ stepRef, book, bookRef, scrollRef, volumeOn });

  const onFlowOpen = (a: FlowAnchor) => {
    onOpen(a);
    showWords(a, { opened: flowStart?.char });
  };
  const isWordsPage = useWordOnPage({
    book,
    selected,
    cardOpen: inspectorOpen,
    contentsOpen,
    at,
    screen: bookAt,
    bookRef,
    pageRef,
    charOf: charOfToken,
  });
  const onBookScreen = ({ screen, screens, anchor }: BookScreen) => {
    // The tapped word's page, after the card opened or closed: the place stays.
    const stays = isWordsPage(anchor);
    // A jump that left the same word first did not move the place: nothing to wait for.
    if (anchor?.char === at?.char) session.setJumping(false);
    // The page a jump landed on, also when it is cut again (the word kept on it is the same, or it
    // is the same screen). After a turn the place is the screen's first word again.
    const same = screen === bookAt.screen && screens === bookAt.screens;
    setJumpedTo((j) =>
      j && anchor && (stays || j.at === null || j.at === anchor.char || same)
        ? { ...j, at: anchor.char }
        : null,
    );
    if (screen !== bookAt.screen) {
      setLift(0);
      // A page turn puts the controls away on a phone: the page is the screen.
      if (phoneWide() && !steppedRef.current) setBare(true);
    }
    setBookAt({ screen, screens });
    setAt(anchor);
    showWords(anchor, { stays });
    if (stays) return;
    setPlaceAt(anchor?.char);
    if (anchor) savePlaceSoon(anchor.char);
  };
  /** Scroll mode: the words on screen, reported once the scrolling settles. */
  const onScrollAnchor = (a: FlowAnchor, byLift: boolean) => {
    // A jump that left the same word at the top did not move the place: nothing to wait for.
    if (a.char === at?.char) session.setJumping(false);
    setAt(a);
    showWords(a, { stays: byLift });
    // The same word again (a small scroll): the place did not move.
    if (a.char === at?.char) return;
    // Scrolling on puts the controls away on a phone, as a page turn does.
    if (phoneWide() && !byLift && !steppedRef.current) setBare(true);
    savePlaceSoon(a.char);
  };
  /** Where the focus goes as Contents opens: the row where the reader is, or the search field. */
  const [contentsAt, setContentsAt] = useState<"row" | "search">("row");
  const toggleContents = (at: "row" | "search" = "row") => {
    setContentsAt(at);
    columns.toggleContents();
  };
  /**
   * A phone jump that moved the text: closing gave the focus to the Contents button; if the bars
   * went down with it, the focus goes to the word jumped to once the text has landed there.
   */
  const focusAfterJump = useRef<number | null>(null);
  /** The words an open note is about (set below, with the selection). */
  const noteWords = useRef<() => DOMRect | null>(() => null);
  const contents = useReaderContents({
    flow,
    book,
    complete,
    epoch,
    plan,
    prefs,
    outline,
    bookmarks,
    at,
    bookAt,
    charOfToken,
    session,
    pageRef,
    bookRef,
    scrollRef,
    searchKeyRef,
    noteWordsRef: noteWords,
    focusAfterJumpRef: focusAfterJump,
    contentsOpen,
    setContentsOpen,
    toggleContents,
  });
  const { bookLayoutKey, setJumpedTo } = contents;
  const find = useReaderSearch({
    data,
    outline,
    blanks,
    flowPlans,
    session,
    book,
    bookAt,
    contents,
    contentsOpen,
    pageRef,
  });

  useFocusAfterJump({
    focusAfterJumpRef: focusAfterJump,
    at,
    book,
    contents,
    charOfToken,
    bare,
    pageRef,
  });

  const selection = useReaderSelection({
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
    contents,
    pageRef,
    noteWordsRef: noteWords,
    // The sheet covers the words to select; the panel beside the text does not.
    onHold: () => (inPanel ? undefined : closeWord("hold")),
  });
  const layers = useReaderLayers({
    shown: flow && !complete,
    simplify,
    selection,
    columns,
    card,
    cardOpen: inspectorOpen,
    onCloseCard: () => closeWord("close"),
    topic: focusTopic !== null,
    onCloseTopic: () => grammar.chooseFocus(null),
    focus: { readingFocus, setReadingFocus },
  });
  useReaderKeys({
    layers,
    onSize: (d) => setPrefs({ size: d === 0 ? 2 : prefs.size + d }),
    onFocusMode: () => setReadingFocus((v) => !v),
    // The ribbon's tap: only while the text is open, not on the finish screen.
    onBookmark: flow && !complete ? toggleBookmark : () => {},
    onShortcuts: () => setShortcutsOpen(true),
    onSearch: () => searchKeyRef.current(),
    onStep: (dir) => stepRef.current(dir),
  });
  if (!data || !plan || data.analysisPending)
    return (
      <ReaderStates
        reading={reading}
        plan={plan}
        waiting={waitingForComputer}
        errorDetails={readingErrorDetails}
      />
    );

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
  // The whole text's coverage, the same number as at its end.
  const known = knownPercent(difficulty.coverage);
  const knownTitle = `${known}% of this text known`;

  if (complete) {
    return (
      <ReaderFinish
        textId={textId}
        data={data}
        book={book}
        known={known}
        pageTaps={session.pageTaps}
        {...today}
        onReadAgain={() => {
          leaveEnd(false);
          setAgain(true);
          // From the first word: not where this visit opened, nor where it ended.
          setAt(null);
          setPlaceAt(undefined);
          setStartPlace(null);
          goTo(0);
          savePlaceSoon(plans?.[0]?.segment.charStart ?? 0);
        }}
      />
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
  const pageBody = (
    <ReaderText
      textId={textId}
      data={data}
      plan={plan}
      flowPlan={flowPlan}
      flowPlans={flowPlans}
      headings={headings}
      book={book}
      epoch={epoch}
      mode={mode}
      blanks={blanks}
      prefs={prefs}
      selected={selected}
      session={session}
      english={english}
      grammar={grammar}
      openMark={openMark}
      onMarkClick={onMarkClick}
      selection={selection}
      find={find}
      audio={audio}
      onTokenClick={onTokenClick}
      onSentenceTab={() => card.setTab("sentence")}
    />
  );

  // Not over the button on Book's last page. Scroll has room under its own (scroll.css).
  const notesFit =
    book && bookAt.screen === bookAt.screens - 1 ? !offersPractice(session.pageTaps, data) : true;
  const ribbon = canBookmark
    ? {
        marked: bookmarks.bookmarksHere.length > 0,
        label: bookmarks.ribbonLabel,
        onToggle: toggleBookmark,
      }
    : null;

  return (
    <ReaderLeave.Provider value={leaveFor}>
      <ReaderBar
        {...barRefs}
        textId={textId}
        title={data.text.title}
        lang={data.text.lang}
        known={known}
        knownTitle={knownTitle}
        about={aboutText}
        showContents={showContents}
        contentsOpen={contentsOpen}
        onContents={() => toggleContents()}
        mode={mode}
        onMode={setMode}
        grammar={{
          value: focusTopic,
          topics: grammar.pickerTopics,
          suggested: grammar.suggestedTopics,
          onChange: grammar.chooseFocus,
          unavailable: grammarQ.isError,
          count: grammar.screenHits.length,
          current: grammar.hitOnScreen < 0 ? null : grammar.hitOnScreen,
          canStep: grammar.focusHits.length > 0,
          onStep: stepGrammar,
        }}
        readingFocus={readingFocus}
        onReadingFocus={canFocus ? setReadingFocus : null}
        prefs={prefs}
        onPrefs={setPrefs}
        help={help}
        onHelpDraft={setHelpDraft}
        onSaveSettings={(patch) => saveSettings.mutate(patch)}
        newWords={settingsQ.data?.newWords ?? "auto"}
        marksOn={marksOn}
        blanks={blanks}
        hasBlanks={plan.clozes.length > 0}
        menuOpen={menuOpen}
        onMenuOpen={setMenuOpen}
        menuView={menuView}
        onMenuView={setMenuView}
        onShowAnswers={blanks && !allAnswered ? () => session.reveal(screenBlanks) : undefined}
        onSimplify={aiReady ? () => simplify.show(current) : undefined}
        onEditDetails={() => setDetailsOpen(true)}
        onMarkNotRead={
          services.markNotRead && (data.text.lastSegment > 0 || data.text.place)
            ? () => {
                forgetPlace();
                void session
                  .markNotRead()
                  .then(async () => {
                    await qc.invalidateQueries();
                    toast("Marked as not read", "Its reviews and words stay as they are.");
                    // Up a level: the page before slides in from the left.
                    goUp(origin.target);
                  })
                  .catch((e: unknown) =>
                    toast("Could not mark this text as not read", errorText(e)),
                  );
              }
            : undefined
        }
        onShortcuts={() => setShortcutsOpen(true)}
        ribbon={ribbon}
        fromChipRef={chipPicker}
      />
      <div
        ref={pageRef}
        className="reader-page"
        data-look="0.5"
        style={prefsStyle(prefs)}
        {...(prefs.theme !== "app" ? { "data-reading-theme": prefs.theme } : {})}
        {...(readingFocus ? { "data-focus": "" } : {})}
        {...(flow ? { "data-book": "", "data-pages": prefs.pages } : {})}
        {...(showContents && contentsOpen ? { "data-contents": "" } : {})}
        {...(columns.aside > 0 ? { "data-beside": "" } : {})}
      >
        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
        <TextDetailsDialog
          text={detailsOpen ? data.text : null}
          onClose={() => setDetailsOpen(false)}
        />
        {readingFocus ? <FocusExits ref={exitsRef} onLeave={() => setReadingFocus(false)} /> : null}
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
            onMiddle={toggleBars}
            lift={inspectorOpen ? lift : 0}
            // A column that opens keeps the spread a spread (its pages narrower).
            aside={columns.aside}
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
            onReflow={(a) => showWords(a, { stays: true })}
            onMiddle={toggleBars}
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
              contents.bookmarkMarks.length > 0 && ribbonPlace !== null ? (
                <MarginMarks
                  marks={contents.bookmarkMarks}
                  topChar={ribbonPlace}
                  removable={canBookmark && !phoneWide()}
                  onRemove={contents.removeMark}
                  charOf={charOfToken}
                />
              ) : null
            }
          >
            {pageBody}
          </ScrollFlow>
        ) : null}
        <SimplifyOver simplify={simplify} content={data.text.content} plans={plans!} />
        <ReaderSelection textId={textId} annotations={annotations} selection={selection} />
        <MarkPop
          openMark={openMark}
          openMarkData={grammar.openMarkData}
          setOpenMark={setOpenMark}
          chooseFocus={grammar.chooseFocus}
        />
        {flow ? (
          <ReaderFloats
            marginRef={marginRef}
            bare={bare && !readingFocus}
            floatAt={floatAt}
            title={data.text.title}
            lang={data.text.lang}
            onControls={showBars}
            ribbon={ribbon}
          />
        ) : null}
        <ReaderFoot
          book={book}
          data={data}
          flowPlans={flowPlans}
          flowChar={flowChar}
          minutes={minutes}
          bookAt={bookAt}
          ticks={contents.ticks}
          onJump={(n) => bookRef.current?.go(n)}
          topic={
            focusTopic && (bare || readingFocus)
              ? {
                  title: focusTopic.title,
                  count: grammar.screenHits.length,
                  onShow: () => {
                    setReadingFocus(false);
                    setBare(false);
                  },
                }
              : null
          }
          chip={focusTopic !== null && canFocus}
        />
        <ReaderBottom
          help={
            notesFit && (book || flowStart) && hardOffered && mode !== "gloss" && !hardSeen
              ? { onMode: setMode, onClose: closeHard }
              : null
          }
          cloze={
            notesFit &&
            (book || flowStart) &&
            mode === "cloze" &&
            !clozeSeen &&
            flowPlans.every((p) => p.clozes.length === 0)
              ? { onClose: () => setClozeSeen(true) }
              : null
          }
          topic={focusTopic}
          grammar={grammar}
          onStep={stepGrammar}
          onPick={() => {
            chipPicker.current = true;
            setMenuView("grammar");
            setMenuOpen(true);
          }}
        />
        <ReaderCard
          inspectorEl={inspectorEl}
          open={inspectorOpen && selected !== null}
          onClose={closeWord}
          textId={textId}
          data={data}
          selected={selected}
          card={card}
          {...colors}
          hits={hits}
          focusTopic={focusTopic}
          english={english}
          grammar={grammar}
        />
      </div>
      {/* Beside the page, not in it: the panel keeps the app theme, as the bar and the word card
          do. Until the highlights come it has one tab. */}
      {showContents ? (
        <ReaderPanel
          data={data}
          book={book}
          outline={outline}
          annotations={annotations}
          contentsOpen={contentsOpen}
          setContentsOpen={setContentsOpen}
          contentsAt={contentsAt}
          contents={contents}
          canExport={canExport}
          find={find}
        />
      ) : null}
    </ReaderLeave.Provider>
  );
}
