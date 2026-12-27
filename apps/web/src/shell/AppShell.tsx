import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  BookOpen,
  BookText,
  ClipboardCheck,
  Layers,
  Command as CommandIcon,
  FileText,
  Languages,
  MessagesSquare,
  Monitor,
  Moon,
  PanelLeft,
  Settings as SettingsIcon,
  Sun,
  TrendingUp,
  Dumbbell,
  GraduationCap,
  Lighthouse,
  Plus,
} from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { splitMeaningKey, nextStudyDayStart } from "@app/core";
import type { CSSProperties, ReactNode } from "react";
import {
  Button,
  Chip,
  ComputerFrameContext,
  NativeModeContext,
  NativeModeKnownContext,
  CommandPalette,
  Tooltip,
  type CommandGroup,
  type ReaderMode,
} from "@app/ui";
import { useServices } from "../services/context.js";
import { readerColumns, roomForBoth } from "../screens/reader/columns.js";
import { startNext } from "../screens/today/startNext.js";
import { useSheetBars, useTheme, type ThemeChoice } from "../theme.js";
import { useAppInfo } from "./AppInfo.js";
import { DesktopSetup } from "../desktop/DesktopSetup.js";
import { DegradedIndicator, SyncStoppedLine } from "./DegradedIndicator.js";
import { SyncIndicator, useSyncToast } from "./SyncIndicator.js";
import { AnkiSyncLine } from "./AnkiSyncLine.js";
import { useAnkiAutoSync } from "./ankiSync.js";
import { useAutoTune } from "./autoTune.js";
import { useFinishWords } from "./useFinishWords.js";
import { ShellContext, type PageHeader, type ShellState } from "./ShellContext.js";
import { Tour } from "./Tour.js";
import { PhoneAsking } from "./PhoneAsking.js";
import { FeedbackProvider } from "../feedback/FeedbackSheet.js";
import { DictionaryPackKeeper } from "../screens/settings/DictionaryPack.js";
import { useAutoSync } from "./useAutoSync.js";
import { useSidebarOver } from "./useSidebarOver.js";
import { useLanguageRecheck } from "./useLanguageRecheck.js";
import { useResumeImports } from "./useResumeImports.js";
import { useBackClose } from "./backStack.js";
import { useIsComputer, useNarrow } from "./isComputer.js";
import { useKeepPlace } from "./keepPlace.js";
import { useOpenAtTop } from "./openAtTop.js";
import { InShellContext } from "./PageFrame.js";
import { SidebarNav } from "./SidebarNav.js";
import { TabBar } from "./TabBar.js";
import { MoreSheet } from "./MoreSheet.js";
import { hasNewLook, NO_MENUS, OPENED, OWN_SYNC_LINE, pageOf, READER, tabOf } from "./pages.js";
import { refreshToday, useTodayLeft } from "./todayBadge.js";
import { ResizeHandle, usePanelWidth } from "./PanelResize.js";
import { useDebounced } from "../useDebounced.js";
import { useAddTextOffered } from "../platform/canAddTexts.js";

/** The demo is slow in Firefox (its book pages and effects), so its bar says so there. */

const PAGE_TITLES: Record<string, string> = {
  "/": "Today",
  "/library": "Library",
  "/lesson": "Practice",
  "/import": "Add text",
  "/words": "Words",
  "/words/sort": "Sort new words",
  "/words/map": "The 5,000 words",
  "/practice": "Practice",
  "/review": "Review",
  "/courses": "Courses",
  "/talk": "Talk",
  "/grammar": "Grammar",
  "/exam": "Exam",
  "/progress": "Progress",
  "/settings": "Settings",
};

const THEME_NEXT: Record<ThemeChoice, ThemeChoice> = {
  system: "light",
  light: "dark",
  dark: "system",
};
const THEME_ICON: Record<ThemeChoice, ReactNode> = {
  system: <Monitor size={16} />,
  light: <Sun size={16} />,
  dark: <Moon size={16} />,
};

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The screens that say what today holds. */
const SHOWS_TODAY = /^\/(?:$|(?:words|practice|review)(?:\/|$))/;

/** The three-column app frame: sidebar, top bar with content, and the inspector panel. */
export function AppShell() {
  const services = useServices();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const from = useRouterState({ select: (s) => (s.location.search as { from?: unknown }).from });
  // `pathname` is the page to come while it loads. The frame goes with the page that is drawn, as
  // in Root, so the menus never leave Today before Today does. An address without a page has only
  // the root's match.
  const shown = useRouterState({
    select: (s) => (s.matches.length > 1 ? s.matches.at(-1)!.pathname : s.location.pathname),
  });
  const inReader = pageOf(shown) === READER;
  const phone = !useIsComputer(inReader);
  const narrow = useNarrow();
  const [theme, setTheme] = useTheme();
  const canAdd = useAddTextOffered();
  const { notice, demo, onLeaveDemo, desktop } = useAppInfo();
  const qc = useQueryClient();
  useAutoSync(services, qc);
  useLanguageRecheck(services);
  useAnkiAutoSync(services, qc, !demo);
  useResumeImports(services, qc);
  useSyncToast();
  // Lessons that run on a page with menus (useNoMenus).
  const [menuHolds, setMenuHolds] = useState(0);
  const holdMenusOff = useCallback(() => {
    setMenuHolds((n) => n + 1);
    return () => setMenuHolds((n) => n - 1);
  }, []);
  // A page that no list can name takes the top bar off itself (useNoTopBar).
  const [barHolds, setBarHolds] = useState(0);
  const holdTopBarOff = useCallback(() => {
    setBarHolds((n) => n + 1);
    return () => setBarHolds((n) => n - 1);
  }, []);
  const [menuShows, setMenuShows] = useState(0);
  const showMenus = useCallback(() => {
    setMenuShows((n) => n + 1);
    return () => setMenuShows((n) => n - 1);
  }, []);
  const left = useTodayLeft(menuHolds === 0);

  const [header, setHeader] = useState<PageHeader | null>(null);
  const [mode, setMode] = useState<ReaderMode>("read");
  const [inspectorEl, setInspectorEl] = useState<HTMLElement | null>(null);
  // Resizable panels on a computer: widths kept per device.
  const sidebarSize = usePanelWidth("vuurtoren.sidebar-w", 232, 180, 360);
  const inspectorSize = usePanelWidth("vuurtoren.inspector-w", 340, 300, 640);
  // usePanelWidth returns a new object at each render; the memo'd sidebar needs a stable one.
  const {
    width: sidebarW,
    set: sidebarSet,
    reset: sidebarReset,
    min: sidebarMin,
    max: sidebarMax,
  } = sidebarSize;
  const sidebarPanel = useMemo(
    () => ({
      width: sidebarW,
      set: sidebarSet,
      reset: sidebarReset,
      min: sidebarMin,
      max: sidebarMax,
    }),
    [sidebarW, sidebarSet, sidebarReset, sidebarMin, sidebarMax],
  );
  const [resizing, setResizing] = useState(false);
  /** The reader's Contents stands open as a column. */
  const [contentsColumn, setContentsColumn] = useState(false);
  const [contentEl, setContentEl] = useState<HTMLElement | null>(null);
  const pageTitleInView = usePageTitleInView(contentEl);
  // Not watched in the reader, where each page turn changes the content.
  const watchesSheet = phone && !inReader;
  const pageOnSheet = usePhoneSheet(watchesSheet ? contentEl : null) && watchesSheet;
  useSheetBars(pageOnSheet);
  useKeepPlace(contentEl, phone && !inReader);
  useOpenAtTop(contentEl);
  const [inspectorAvailable, setInspectorAvailable] = useState(false);
  // Closed until a word is chosen: it then slides in. On a phone it stays away: the card is a sheet.
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const toggleSidebar = useCallback(() => setSidebarCollapsed((c) => !c), []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Phone tab bar: the "More" sheet with the places without a tab. Transient: choosing an
  // item or any change of page closes it, and going back never brings it back.
  const [moreOpen, setMoreOpen] = useState(false);
  const [morePath, setMorePath] = useState(pathname);
  if (morePath !== pathname || (moreOpen && !phone)) {
    setMorePath(pathname);
    if (moreOpen) setMoreOpen(false);
  }
  const moreButton = useRef<HTMLButtonElement>(null);
  const toggleMore = useCallback(() => setMoreOpen((open) => !open), []);

  // The palette's Texts group: read when the palette opens, not at every start.
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: paletteOpen,
  });
  // The palette's Words group: looked up as the learner types (two letters or more).
  const [paletteSearch, setPaletteSearch] = useState("");
  const wordQuery = useDebounced(paletteSearch.trim(), 150);
  const paletteWords = useQuery({
    queryKey: ["words", "palette", wordQuery],
    queryFn: () => services.words({ query: wordQuery, limit: 8 }),
    enabled: paletteOpen && wordQuery.length >= 2,
    staleTime: 30_000,
  });
  // Native mode: Vuurtoren's own cards, and tuning by itself when it is time.
  const review = useQuery({
    queryKey: ["review", "overview"],
    // Another screen reads what it shows first: there the count is only in the menu.
    queryFn: () => services.reviewOverview({ later: !SHOWS_TODAY.test(pathname) }),
    staleTime: 60_000,
  });
  const native = review.data?.native === true;
  const ankiKnown = review.data?.native === false;
  useEffect(() => {
    let timer: number;
    const refreshAtDayStart = () => {
      timer = window.setTimeout(
        () => {
          void qc.invalidateQueries({ queryKey: ["review", "overview"] });
          void qc.invalidateQueries({ queryKey: ["practice", "overview"] });
          refreshToday(qc);
          refreshAtDayStart();
        },
        nextStudyDayStart(Date.now()) - Date.now() + 100,
      );
    };
    refreshAtDayStart();
    const onBack = () => {
      if (document.visibilityState === "visible") refreshToday(qc);
    };
    document.addEventListener("visibilitychange", onBack);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, [qc]);
  useAutoTune(services, qc, native && !demo);
  useFinishWords(services, qc, native && !demo);
  // Talk needs an AI provider: without one it stays out of the navigation.
  const ai = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  const talk = ai.data?.configured === true;
  // ⌘K / Ctrl+K opens the palette from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showInspector = inspectorAvailable && inspectorOpen;
  const bodyRef = useRef<HTMLDivElement>(null);
  const room = useRoom(bodyRef, contentsColumn || showInspector);
  const bothFit = roomForBoth(room.page);
  const columnsWith = (card: boolean) =>
    readerColumns({ ...room, contents: contentsColumn, card, cardWidth: inspectorSize.width });
  const { contents: contentsWidth, card: openCardWidth } = columnsWith(showInspector);
  // The card's own width also while it slides out.
  const { card: cardWidth, cardMax } = columnsWith(true);
  const cardSize = {
    ...inspectorSize,
    width: cardWidth,
    max: Math.min(inspectorSize.max, cardMax),
    set: (w: number) => inspectorSize.set(Math.min(w, cardMax)),
  };

  const shell = useMemo<ShellState>(
    () => ({
      setHeader,
      holdMenusOff,
      holdTopBarOff,
      showMenus,
      mode,
      setMode,
      sidebarCollapsed,
      toggleSidebar,
      inspectorEl,
      setInspectorAvailable,
      inspectorOpen,
      setInspectorOpen,
      contentsWidth,
      setContentsColumn,
      cardWidth: openCardWidth,
      readerRoom: room.page,
      bothFit,
    }),
    [
      holdMenusOff,
      holdTopBarOff,
      showMenus,
      mode,
      sidebarCollapsed,
      toggleSidebar,
      inspectorEl,
      inspectorOpen,
      contentsWidth,
      openCardWidth,
      room.page,
      bothFit,
    ],
  );

  const title =
    header?.title ??
    PAGE_TITLES[shown] ??
    (shown.startsWith("/courses/") ? "Courses" : "Vuurtoren");
  const closeCard = useCallback(() => setInspectorOpen(false), []);
  // The reader has the card in its own order (useReaderLayers.ts).
  useBackClose(showInspector && !inReader, closeCard);
  // The page's h1 already says it: the top bar shows the title once the h1 has scrolled away.
  const headingHidden = pageTitleInView && !header?.always;

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const nextTheme = useCallback(() => setTheme(THEME_NEXT[theme]), [setTheme, theme]);

  const onPaletteOpenChange = useCallback((o: boolean) => {
    setPaletteOpen(o);
    if (!o) setPaletteSearch("");
  }, []);

  const goto = useCallback(
    (to: string) => void navigate({ to } as Parameters<typeof navigate>[0]),
    [navigate],
  );

  const groups: CommandGroup[] = useMemo(() => {
    const pages: [string, string, ReactNode][] = [
      ["/", "Today", <Lighthouse key="t" size={16} />],
      ["/library", "Library", <BookOpen key="h" size={16} />],
      ["/words", "Words", <Languages key="w" size={16} />],
      ...(native
        ? [["/review", "Review", <Layers key="r" size={16} />] as [string, string, ReactNode]]
        : []),
      ["/practice", "Practice", <Dumbbell key="p" size={16} />],
      ["/progress", "Progress", <TrendingUp key="pr" size={16} />],
      ["/grammar", "Grammar", <BookText key="g" size={16} />],
      ["/exam", "Exam", <ClipboardCheck key="e" size={16} />],
      ["/courses", "Courses", <GraduationCap key="co" size={16} />],
      ...(talk
        ? [["/talk", "Talk", <MessagesSquare key="c" size={16} />] as [string, string, ReactNode]]
        : []),
      ["/settings", "Settings", <SettingsIcon key="s" size={16} />],
    ];
    const words = wordQuery.length >= 2 ? (paletteWords.data ?? []) : [];
    return [
      {
        heading: "Actions",
        entries: [
          ...(canAdd
            ? [
                {
                  id: "action:add-text",
                  label: "Add text",
                  keywords: ["import", "paste", "web", "pdf", "photo", "story"],
                  icon: <Plus size={16} />,
                  onSelect: () => goto("/import"),
                },
              ]
            : []),
          {
            id: "action:practice",
            label: "Practice for today",
            keywords: ["practise", "exercises", "start lesson", "flashcards", "continue"],
            icon: <Dumbbell size={16} />,
            onSelect: () => void startNext(qc, navigate, ankiKnown),
          },
        ],
      },
      {
        heading: "Words",
        entries: words.map((w) => ({
          id: `word:${w.key}`,
          label: [
            w.article
              ? `${w.article} ${splitMeaningKey(w.key).lemma}`
              : splitMeaningKey(w.key).lemma,
            w.gloss,
          ]
            .filter(Boolean)
            .join(", "),
          keywords: [w.key],
          icon: <Languages size={16} />,
          onSelect: () => void navigate({ to: "/words", search: { word: w.key }, state: OPENED }),
        })),
      },
      {
        heading: "Go to",
        entries: pages.map(([to, label, icon]) => ({
          id: to,
          label,
          icon,
          first: true,
          onSelect: () => goto(to),
        })),
      },
      {
        heading: "Texts",
        entries: (texts.data ?? []).map((t) => ({
          id: t.id,
          label: t.title,
          keywords: ["open", "read"],
          icon: <FileText size={16} />,
          onSelect: () => void navigate({ to: "/read/$textId", params: { textId: t.id } }),
        })),
      },
    ].filter((g) => g.entries.length > 0);
  }, [
    texts.data,
    goto,
    navigate,
    native,
    ankiKnown,
    qc,
    talk,
    wordQuery,
    paletteWords.data,
    canAdd,
  ]);

  // The page without a trailing slash, as the lists of pages have it.
  const path = pageOf(shown);
  // A tab is marked as it is pressed. A lesson has no tab: the one before it stays marked.
  const marked = NO_MENUS.includes(pageOf(pathname)) ? path : pageOf(pathname);
  const menus = menuHolds === 0 && (menuShows > 0 || !NO_MENUS.includes(path));
  const bare = barHolds > 0 || hasNewLook(path);
  // The column of signs, which opens over the page. The reader keeps its own frame.
  const signs = menus && !phone && narrow && !inReader;
  const sidebar = useRef<HTMLElement>(null);
  const {
    over,
    close: closeOver,
    toggle: toggleOver,
  } = useSidebarOver(signs && !paletteOpen, sidebar);
  const covered = over === "open";
  // The browser's Back changes the page under the open sidebar: it closes.
  useEffect(() => closeOver(), [pathname, closeOver]);

  return (
    <NativeModeContext.Provider value={native}>
      {/* Known once the overview loaded, or failed first (no retry): screens then show their own fallback. */}
      <NativeModeKnownContext.Provider value={review.data !== undefined || review.isError}>
        <ShellContext.Provider value={shell}>
          <FeedbackProvider>
            <div
              className="shell"
              data-frame={phone ? "phone" : "computer"}
              data-sidebar={sidebarCollapsed ? "collapsed" : "expanded"}
              data-inspector={showInspector ? "open" : "closed"}
              {...(over === "closed" ? {} : { "data-over": over })}
              {...(menus ? {} : { "data-menus": "off" })}
              {...(resizing ? { "data-resizing": "" } : {})}
              style={
                {
                  "--sidebar-w": `${sidebarSize.width}px`,
                  "--inspector-w": `${cardWidth}px`,
                  "--contents-w": `${contentsWidth || 330}px`,
                } as CSSProperties
              }
            >
              {/* The first Tab stop: past the sidebar to the page. */}
              <a className="skip-link" href="#content" inert={covered}>
                Skip to the page
              </a>
              {!menus ? null : phone ? (
                <>
                  <TabBar
                    here={tabOf(marked, from)}
                    waiting={left !== null}
                    moreButton={moreButton}
                    moreOpen={moreOpen}
                    onMore={toggleMore}
                  />
                  <MoreSheet
                    open={moreOpen}
                    onOpenChange={setMoreOpen}
                    talk={talk}
                    onPalette={openPalette}
                  />
                </>
              ) : (
                <SidebarNav
                  collapsed={sidebarCollapsed}
                  size={sidebarPanel}
                  onResizing={setResizing}
                  // Progress has its own link here, and Your route opens from it.
                  here={marked === "/progress" || marked === "/route" ? "progress" : tabOf(marked)}
                  talk={talk}
                  // Not while Today is open: its lesson card says it.
                  left={path === "/" ? null : left}
                  foot={bare}
                  onCollapse={toggleSidebar}
                  signs={signs}
                  over={covered}
                  onOver={toggleOver}
                  onChoice={closeOver}
                  sidebar={sidebar}
                  onPalette={openPalette}
                  theme={theme}
                  themeIcon={THEME_ICON[theme]}
                  onTheme={nextTheme}
                />
              )}

              {over === "closed" ? null : <div className="side-scrim" onClick={closeOver} />}

              <div
                className="main"
                inert={covered}
                {...(bare ? { "data-bare": "" } : {})}
                {...(pageOnSheet ? { "data-sheet": "" } : {})}
              >
                {desktop ? <DesktopSetup /> : null}
                <AnkiSyncLine />
                {/* Never on a reader page: the text must not move under the reader. */}
                {inReader || OWN_SYNC_LINE.includes(path) ? null : <SyncStoppedLine />}
                {notice || demo ? (
                  <div className="shell-notices">
                    {demo ? (
                      <div className="shell-notice shell-notice--demo" role="note">
                        <Chip tone="accent">Demo data</Chip>
                        <span className="shell-notice-text">Nothing here is saved.</span>
                        {onLeaveDemo ? (
                          <button
                            type="button"
                            className="link-button k-press"
                            onClick={onLeaveDemo}
                          >
                            Use my data
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {notice ? (
                      <div className="shell-notice" role="status">
                        <span>{notice}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {!menus || bare ? null : (
                  <header className="topbar" {...(headingHidden ? { "data-bare": "" } : {})}>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon
                      className="topbar-sidebar-toggle"
                      aria-label={sidebarCollapsed ? "Expand the sidebar" : "Collapse the sidebar"}
                      onClick={toggleSidebar}
                    >
                      <PanelLeft size={16} />
                    </Button>
                    <div className="topbar-heading" data-hidden={headingHidden || undefined}>
                      {header?.parent ? (
                        <>
                          <a
                            className="topbar-crumb"
                            href={header.parent.to}
                            onClick={(e) => {
                              e.preventDefault();
                              goto(header.parent!.to);
                            }}
                          >
                            {header.parent.label}
                          </a>
                          <span className="topbar-crumb-sep" aria-hidden>
                            /
                          </span>
                        </>
                      ) : null}
                      {/* One h1 per page: the page's own heading, unless it asks the top bar for it. */}
                      {header?.heading ? (
                        <h1 className="topbar-title">{title}</h1>
                      ) : (
                        <span className="topbar-title">{title}</span>
                      )}
                    </div>
                    <div className="topbar-spacer" />
                    <div className="topbar-group">
                      <SyncIndicator />
                      <DegradedIndicator />
                      <Button
                        variant="secondary"
                        size="sm"
                        className="topbar-palette"
                        aria-label="Open the command menu"
                        onClick={openPalette}
                      >
                        <CommandIcon size={14} />
                        <kbd className="topbar-kbd">{isMac ? "⌘K" : "Ctrl K"}</kbd>
                      </Button>
                      <Tooltip content={`Theme: ${theme}`}>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon
                          className="topbar-theme"
                          aria-label={`Theme: ${theme}. Switch theme`}
                          onClick={nextTheme}
                        >
                          {THEME_ICON[theme]}
                        </Button>
                      </Tooltip>
                    </div>
                  </header>
                )}
                <div className="main-body" ref={bodyRef}>
                  <main className="content" id="content" ref={setContentEl} tabIndex={-1}>
                    <InShellContext.Provider value={true}>
                      <ComputerFrameContext.Provider value={!phone}>
                        <Outlet />
                      </ComputerFrameContext.Provider>
                    </InShellContext.Provider>
                  </main>
                  {/* A computer: the word card's column beside the page. Closed it takes no space. */}
                  <aside
                    className="inspector-panel"
                    aria-label="Inspector"
                    hidden={!inspectorAvailable}
                    inert={!showInspector}
                  >
                    {showInspector && cardMax > 0 ? (
                      <ResizeHandle
                        size={cardSize}
                        grows="left"
                        label="Word panel width"
                        onResizing={setResizing}
                      />
                    ) : null}
                    <div className="inspector-scroll">
                      <div className="inspector-body" ref={setInspectorEl} />
                    </div>
                  </aside>
                </div>
              </div>
            </div>
            <Tour />
            <PhoneAsking />
            <DictionaryPackKeeper />
            {desktop ? <GrammarFiller /> : null}
            <CommandPalette
              open={paletteOpen}
              onOpenChange={onPaletteOpenChange}
              groups={groups}
              placeholder="Search pages, texts and words"
              onSearchChange={setPaletteSearch}
            />
          </FeedbackProvider>
        </ShellContext.Provider>
      </NativeModeKnownContext.Provider>
    </NativeModeContext.Provider>
  );
}

/** The window's width and the room beside the sidebar, followed while `on`. */
function useRoom(ref: RefObject<HTMLElement | null>, on: boolean) {
  const [room, setRoom] = useState({ window: 0, page: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const look = () => {
      const now = { window: window.innerWidth, page: el.clientWidth };
      setRoom((was) => (was.window === now.window && was.page === now.page ? was : now));
    };
    look();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, on]);
  return room;
}

/**
 * Whether the page's own title (the PageHeader h1) is visible in the scrolling content. Pages
 * render their header late (after loading), so the observed element is looked up again
 * whenever the content changes.
 */
function usePageTitleInView(contentEl: HTMLElement | null): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!contentEl) return;
    return watchInPage(contentEl, ".page-title, .k-pagehead-title", (el, seen) => {
      // A new title keeps what was known until it is looked at.
      if (!el || seen !== undefined) setInView(seen === true);
    });
  }, [contentEl]);
  return inView;
}

/**
 * Whether a phone's page has its sheet at the top of the screen. It is the first thing on its
 * page, so it is there until its end has scrolled away.
 */
function usePhoneSheet(contentEl: HTMLElement | null): boolean {
  const [there, setThere] = useState(false);
  useLayoutEffect(() => {
    if (!contentEl) return;
    let mounted = false;
    let sheet: Element | null = null;
    let last: boolean | undefined;
    // Measured before it is painted, so the status bar has its color in the same frame, and a
    // page that comes back scrolled does not have it.
    const look = () => {
      const now =
        !!sheet && sheet.getBoundingClientRect().bottom > contentEl.getBoundingClientRect().top;
      if (now === last) return;
      last = now;
      // A later page is found after React has drawn it, where only flushSync is in time.
      if (mounted) flushSync(() => setThere(now));
      else setThere(now);
    };
    const stop = watchInPage(contentEl, ".k-psheet-phone", (el, seen) => {
      sheet = el;
      if (seen === undefined) return look();
      last = seen;
      setThere(seen);
    });
    // The observer tells it a frame late: a page gets its place back after its sheet is there.
    contentEl.addEventListener("scroll", look, { passive: true });
    mounted = true;
    return () => {
      contentEl.removeEventListener("scroll", look);
      stop?.();
    };
  }, [contentEl]);
  return there;
}

/**
 * Follows the first `selector` in the content. `tell` hears of each new one, or that there is
 * none, and then whether it is in view.
 */
function watchInPage(
  contentEl: HTMLElement,
  selector: string,
  tell: (el: Element | null, seen?: boolean) => void,
): (() => void) | undefined {
  if (typeof IntersectionObserver === "undefined") return;
  let watched: Element | null = null;
  const io = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1);
      if (last) tell(last.target, last.isIntersecting);
    },
    { root: contentEl },
  );
  const attach = () => {
    const el = contentEl.querySelector(selector);
    if (el === watched) return;
    if (watched) io.unobserve(watched);
    watched = el;
    if (el) io.observe(el);
    tell(el);
  };
  attach();
  const mo = new MutationObserver(attach);
  mo.observe(contentEl, { childList: true, subtree: true });
  return () => {
    mo.disconnect();
    io.disconnect();
  };
}

/**
 * On a computer: grammar for texts that have none yet, now and then, so the bundles sync sends a
 * phone carry it. Quiet; stops for the round when the language server isn't up.
 */
function GrammarFiller() {
  const services = useServices();
  useEffect(() => {
    if (!services.fillGrammar) return;
    const run = () => void services.fillGrammar?.().catch(() => undefined);
    const first = window.setTimeout(run, 30_000);
    const every = window.setInterval(run, 10 * 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [services]);
  return null;
}
