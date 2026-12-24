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
  X,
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
import { splitMeaningKey, nextStudyDayStart } from "@app/core";
import type { CSSProperties, ReactNode } from "react";
import {
  Button,
  Chip,
  INSPECTOR_EXPAND,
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
import { useTheme, type ThemeChoice } from "../theme.js";
import { useAppInfo } from "./AppInfo.js";
import { DesktopSetup } from "../desktop/DesktopSetup.js";
import { DegradedIndicator, SyncStoppedLine } from "./DegradedIndicator.js";
import { SyncIndicator, useSyncToast } from "./SyncIndicator.js";
import { AnkiSyncLine } from "./AnkiSyncLine.js";
import { useAnkiAutoSync } from "./ankiSync.js";
import { useAutoTune } from "./autoTune.js";
import { useFinishWords } from "./useFinishWords.js";
import { ShellContext, type PageHeader, type ShellState } from "./ShellContext.js";
import { useBottomSheet } from "./useBottomSheet.js";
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
import { SidebarNav } from "./SidebarNav.js";
import { TabBar } from "./TabBar.js";
import { MoreSheet } from "./MoreSheet.js";
import { isNewWords, MOVED, NO_MENUS, OWN_SYNC_LINE, pageOf, READER, tabOf } from "./pages.js";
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
  "/words/all": "Words",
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

/** The phone's More sheet: short enough for two columns at 360 px, nothing cut off. */
const THEME_LABEL: Record<ThemeChoice, string> = {
  system: "Theme: device",
  light: "Theme: light",
  dark: "Theme: dark",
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
  const inReader = pageOf(pathname) === READER;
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
  // The full entry has its own width: about 0.7 of the old fixed one, draggable too.
  const inspectorWideSize = usePanelWidth(
    "vuurtoren.inspector-wide-w",
    typeof window === "undefined" ? 620 : Math.round(Math.min(window.innerWidth * 0.44, 690)),
    480,
    1400,
  );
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
  /** A word's full entry widens the panel; closing the panel ends it. */
  const [inspectorWide, setInspectorWide] = useState(false);
  const [contentEl, setContentEl] = useState<HTMLElement | null>(null);
  const pageTitleInView = usePageTitleInView(contentEl);
  useKeepPlace(contentEl, phone && !inReader);
  const [inspectorAvailable, setInspectorAvailable] = useState(false);
  // Closed until a word is chosen: it then slides in (a bottom sheet on a phone).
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
  const contentsWidth = columnsWith(showInspector).contents;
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
      bothFit,
      inspectorWide: inspectorWide && inspectorOpen,
      setInspectorWide,
    }),
    [
      holdMenusOff,
      showMenus,
      mode,
      sidebarCollapsed,
      toggleSidebar,
      inspectorEl,
      inspectorOpen,
      contentsWidth,
      bothFit,
      inspectorWide,
    ],
  );

  const title =
    header?.title ??
    PAGE_TITLES[pathname] ??
    (pathname.startsWith("/courses/") ? "Courses" : "Vuurtoren");
  // Only while the panel is open: closed, the next word opens at the normal width.
  const wideNow = inspectorWide && showInspector;
  const sheetRef = useRef<HTMLElement>(null);
  const closeSheet = useCallback(() => setInspectorOpen(false), []);
  const sheet = useBottomSheet(sheetRef, showInspector, closeSheet);
  // The peek's "Word details" button opens the sheet all the way.
  const expandSheet = sheet.expand;
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    el.addEventListener(INSPECTOR_EXPAND, expandSheet);
    return () => el.removeEventListener(INSPECTOR_EXPAND, expandSheet);
  }, [expandSheet]);
  // The reader has the card in its own order (useReaderLayers.ts).
  useBackClose(showInspector && !inReader, closeSheet);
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
            label: "Start lesson",
            keywords: ["practise", "exercises"],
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
            .join(" · "),
          keywords: [w.key],
          icon: <Languages size={16} />,
          onSelect: () => void navigate({ to: "/words/all", search: { word: w.key } }),
        })),
      },
      {
        heading: "Go to",
        entries: pages.map(([to, label, icon]) => ({
          id: to,
          label,
          icon,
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
  const path = pageOf(pathname);
  const menus = menuHolds === 0 && (menuShows > 0 || !NO_MENUS.includes(path));
  const newWords = useRouterState({ select: (s) => isNewWords(path, s.location.search) });
  const bare = MOVED.includes(path) || newWords;
  // The column of signs, which opens over the page. The reader keeps its own frame.
  const signs = menus && !phone && narrow && !inReader;
  const sidebar = useRef<HTMLElement>(null);
  const {
    over,
    close: closeOver,
    choose: chooseOver,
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
                  "--inspector-w": wideNow
                    ? `min(${Math.max(inspectorWideSize.width, inspectorSize.width)}px, calc(100vw - 360px))`
                    : `${cardWidth}px`,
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
                    here={tabOf(path, from)}
                    waiting={left !== null}
                    moreButton={moreButton}
                    moreOpen={moreOpen}
                    onMore={toggleMore}
                  />
                  <MoreSheet
                    open={moreOpen}
                    onOpenChange={setMoreOpen}
                    talk={talk}
                    themeIcon={THEME_ICON[theme]}
                    themeLabel={THEME_LABEL[theme]}
                    onTheme={nextTheme}
                    onPalette={openPalette}
                  />
                </>
              ) : (
                <SidebarNav
                  collapsed={sidebarCollapsed}
                  size={sidebarPanel}
                  onResizing={setResizing}
                  // Progress has its own link here.
                  here={path === "/progress" ? null : tabOf(path)}
                  talk={talk}
                  // Not while Today is open: its lesson card says it.
                  left={path === "/" ? null : left}
                  foot={bare}
                  onCollapse={toggleSidebar}
                  signs={signs}
                  over={covered}
                  onOver={toggleOver}
                  onChoice={chooseOver}
                  sidebar={sidebar}
                  onPalette={openPalette}
                  theme={theme}
                  themeIcon={THEME_ICON[theme]}
                  onTheme={nextTheme}
                />
              )}

              {over === "closed" ? null : <div className="side-scrim" onClick={closeOver} />}

              <div className="main" inert={covered} {...(bare ? { "data-bare": "" } : {})}>
                {desktop ? <DesktopSetup /> : null}
                <AnkiSyncLine />
                {/* Never on a reader page: the text must not move under the reader. */}
                {inReader || newWords || OWN_SYNC_LINE.includes(path) ? null : <SyncStoppedLine />}
                {notice || demo ? (
                  <div className="shell-notices">
                    {demo ? (
                      <div className="shell-notice shell-notice--demo" role="note">
                        <Chip tone="accent">Demo data</Chip>
                        <span className="shell-notice-text">
                          Nothing here is saved to your account.
                        </span>
                        {onLeaveDemo ? (
                          <button type="button" className="link-button" onClick={onLeaveDemo}>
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
                      aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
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
                        aria-label="Open command palette"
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
                    <Outlet />
                  </main>
                  {/* Over the content, not beside it: closed it takes no space, open it slides in and
                the reader column moves aside (transform only, no reflow). */}
                  <aside
                    ref={sheetRef}
                    className="inspector-panel"
                    aria-label="Inspector"
                    hidden={!inspectorAvailable}
                    inert={!showInspector}
                    data-sheet={sheet.size}
                  >
                    {showInspector && cardMax > 0 ? (
                      <ResizeHandle
                        size={wideNow ? inspectorWideSize : cardSize}
                        grows="left"
                        label={wideNow ? "Full entry width" : "Word panel width"}
                        onResizing={setResizing}
                      />
                    ) : null}
                    {/* Phones and tablets: the grab handle of the bottom sheet (also a button). */}
                    <button
                      type="button"
                      className="sheet-grip"
                      aria-label={
                        sheet.size === "peek"
                          ? "Show all of the word panel"
                          : "Show less of the word panel"
                      }
                      aria-expanded={sheet.size === "full"}
                      onClick={sheet.toggle}
                    >
                      <span className="sheet-grip-bar" aria-hidden />
                    </button>
                    <div className="inspector-head">
                      <span className="k-overline">Word</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon
                        aria-label="Close the word panel (Esc)"
                        onClick={() => setInspectorOpen(false)}
                      >
                        <X size={16} />
                      </Button>
                    </div>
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
    if (!contentEl || typeof IntersectionObserver === "undefined") return;
    let watched: Element | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        if (last) setInView(last.isIntersecting);
      },
      { root: contentEl },
    );
    const attach = () => {
      const h = contentEl.querySelector(".page-title, .k-pagehead-title");
      if (h === watched) return;
      if (watched) io.unobserve(watched);
      watched = h;
      if (h) io.observe(h);
      else setInView(false);
    };
    attach();
    const mo = new MutationObserver(attach);
    mo.observe(contentEl, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      io.disconnect();
    };
  }, [contentEl]);
  return inView;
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
