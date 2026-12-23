import { ChevronLeft, Maximize2, MoreHorizontal, PanelLeft, TableOfContents } from "lucide-react";
import { type ComponentProps, type MouseEvent, type RefObject, useRef } from "react";
import { type HelpLevel, helpLevel } from "@app/core";
import { Button, type ReaderMode, Tabs } from "@app/ui";
import type { AppServices } from "../../services/types.js";
import { useShell } from "../../shell/ShellContext.js";
import { UpLink } from "../../shell/UpLink.js";
import { Ribbon } from "./annotations/Ribbon.js";
import { ModeMenu } from "./ModeMenu.js";
import { FocusChip, useLeaving } from "./ReaderGrammar.js";
import { type MenuView, ReaderMenu } from "./ReaderMenu.js";
import type { ReaderPrefs } from "./readerPrefs.js";
import { ReadingSettings } from "./ReadingSettings.js";
import type { BarRefs } from "./useBars.js";

const HELP_LABEL: Record<HelpLevel, string> = {
  off: "Off",
  new: "New words",
  shaky: "New words and words you're learning",
  most: "Most words",
};
const MODES = [
  { value: "read", label: "Read" },
  { value: "cloze", label: "Cloze" },
  { value: "gloss", label: "Gloss" },
  { value: "side", label: "Side by side", short: "Side" },
] as const;

/** The bookmark button: whether the screen has a bookmark, and its tap. */
type RibbonState = Pick<ComponentProps<typeof Ribbon>, "marked" | "label" | "onToggle">;

function SidebarButton() {
  const { sidebarCollapsed, toggleSidebar } = useShell();
  return (
    <Button
      variant="ghost"
      size="sm"
      icon
      className="rbar-sidebar"
      aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
      onClick={toggleSidebar}
    >
      <PanelLeft size={16} aria-hidden />
    </Button>
  );
}

/** The bar of the end screen: the title is the page's h1, and the way back is on the page. */
export function ReaderEndBar({ title, lang }: { title: string; lang: string }) {
  return (
    <header className="rbar" data-look="0.5">
      <SidebarButton />
      <h1 className="rbar-title" lang={lang} dir="auto">
        {title}
      </h1>
    </header>
  );
}

/**
 * The reader's bar, over its page and beside it in the DOM, so it keeps the app's theme. Its order
 * is the one on the screen; bar.css shows what a phone and a computer have.
 */
export function ReaderBar({
  barRef,
  moreRef,
  ribbonRef,
  textId,
  title,
  lang,
  known,
  knownTitle,
  about,
  showContents,
  contentsOpen,
  onContents,
  mode,
  onMode,
  grammar,
  readingFocus,
  onReadingFocus,
  prefs,
  onPrefs,
  help,
  onHelpDraft,
  onSaveSettings,
  newWords,
  marksOn,
  blanks,
  hasBlanks,
  menuOpen,
  onMenuOpen,
  menuView,
  onMenuView,
  onShowAnswers,
  onSimplify,
  onEditDetails,
  onMarkNotRead,
  onShortcuts,
  ribbon,
}: BarRefs & {
  textId: string;
  title: string;
  lang: string;
  /** The share of the text's words that are known, in percent. */
  known: number;
  /** "82% of this text known". */
  knownTitle: string;
  /** "A1 words · A2 grammar · 233 words", or null. */
  about: string | null;
  showContents: boolean;
  contentsOpen: boolean;
  onContents: () => void;
  mode: ReaderMode;
  onMode: (mode: ReaderMode) => void;
  /** Show grammar: the picker's topics, and the chip of the topic shown. */
  grammar: ComponentProps<typeof ReaderMenu>["grammar"] & {
    /** The topic's hits on screen, and the one jumped to among them. */
    count: number;
    current: number | null;
    canStep: boolean;
    onStep: (dir: 1 | -1) => void;
  };
  readingFocus: boolean;
  /** Null on a phone, which has no focus mode. */
  onReadingFocus: ((v: boolean | ((on: boolean) => boolean)) => void) | null;
  prefs: ReaderPrefs;
  onPrefs: (patch: Partial<ReaderPrefs>) => void;
  /** The help dial, from 0 to 1, and its place while it is dragged. */
  help: number;
  onHelpDraft: (help: number) => void;
  onSaveSettings: (patch: Parameters<AppServices["saveSettings"]>[0]) => void;
  newWords: number | "auto";
  marksOn: boolean;
  /** The blanks show, and the page has some. */
  blanks: boolean;
  hasBlanks: boolean;
  menuOpen: boolean;
  onMenuOpen: (open: boolean) => void;
  menuView: MenuView;
  onMenuView: (view: MenuView) => void;
  /** Only while some blanks on screen are hidden. */
  onShowAnswers: (() => void) | undefined;
  /** Only with an AI provider. */
  onSimplify: (() => void) | undefined;
  onEditDetails: () => void;
  /** Only when the text has some progress. */
  onMarkNotRead: (() => void) | undefined;
  onShortcuts: () => void;
  /** Null without bookmarks on this device. */
  ribbon: RibbonState | null;
}) {
  /** The picker was opened by the chip's topic: closing it gives the focus back there. */
  const fromChip = useRef(false);
  const { value: topic, count, current, canStep } = grammar;
  const chip = useLeaving(topic ? { topic, count, current, canStep } : null);
  const backToChip = (e: Event) => {
    if (!fromChip.current) return;
    fromChip.current = false;
    // Not after "Stop showing grammar": the chip is gone, and ⋯ takes the focus.
    const topic = document.querySelector<HTMLElement>(".gfocus:not([data-leaving]) .gfocus-topic");
    if (!topic) return;
    e.preventDefault();
    topic.focus({ preventScroll: true });
  };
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
      onClick={onContents}
    >
      <TableOfContents size={16} aria-hidden />
    </Button>
  );
  return (
    <header ref={barRef} className="rbar rbar--text" data-look="0.5">
      <SidebarButton />
      {/* Contents: on a computer first, right after the sidebar button. */}
      {showContents ? contentsButton("desk") : null}
      <div className="rbar-head">
        {/* On a phone its target covers the title too (bar.css): one link, ‹ with the title. */}
        <UpLink to="/library" className="rbar-back" aria-label="Back to Library">
          <ChevronLeft size={20} className="rbar-chevron" aria-hidden />
          <span className="rbar-library" aria-hidden>
            ‹ Library
          </span>
        </UpLink>
        {/* The share known goes first when the bar is narrow, then the title gives way. */}
        <div className="rbar-names">
          <h1 className="rbar-title" lang={lang} dir="auto">
            {title}
          </h1>
          <span className="rbar-known" title={knownTitle}>
            {known}% known
          </span>
        </div>
      </div>
      {chip.shown ? (
        <FocusChip
          leaving={chip.gone}
          {...chip.shown}
          onStep={grammar.onStep}
          onClear={() => grammar.onChange(null)}
          onChange={() => {
            fromChip.current = true;
            onMenuView("grammar");
            onMenuOpen(true);
          }}
        />
      ) : null}
      <span className="rbar-modes">
        <Tabs
          aria-label="Reading mode"
          items={MODES}
          value={mode}
          onValueChange={(v) => onMode(v as ReaderMode)}
        />
      </span>
      <ModeMenu modes={MODES} value={mode} onChange={(v) => onMode(v as ReaderMode)} />
      {/* On a phone beside the mode menu. */}
      {showContents ? contentsButton("phone") : null}
      <span className="rbar-tools">
        {/* Focus mode (full screen), easy to find. */}
        {onReadingFocus ? (
          <Button
            variant="ghost"
            size="sm"
            icon
            className="rbar-focus"
            aria-label="Focus mode (F)"
            title="Focus mode (F)"
            onClick={() => onReadingFocus(true)}
          >
            <Maximize2 size={16} aria-hidden />
          </Button>
        ) : null}
        <ReadingSettings
          prefs={prefs}
          onChange={onPrefs}
          settings={{
            mode,
            ...(mode === "gloss"
              ? {
                  help: {
                    value: Math.round(help * 100),
                    label: HELP_LABEL[helpLevel(help)],
                    onChange: (v: number) => onHelpDraft(v / 100),
                    onCommit: (v: number) => onSaveSettings({ help: v / 100 }),
                  },
                }
              : {}),
            ...(mode === "gloss" && hasBlanks
              ? {
                  blanks: {
                    on: blanks,
                    onToggle: () => onSaveSettings({ glossClozes: !blanks }),
                  },
                }
              : {}),
            newWords: {
              value: String(newWords),
              onChange: (v: string) =>
                onSaveSettings({ newWords: v === "auto" ? "auto" : Number(v) }),
            },
            marks: {
              on: marksOn,
              onToggle: () => onSaveSettings({ grammarMarks: !marksOn }),
            },
          }}
        />
        <ReaderMenu
          buttonRef={moreRef}
          open={menuOpen}
          onOpenChange={onMenuOpen}
          view={menuView}
          onViewChange={onMenuView}
          textId={textId}
          summary={knownTitle}
          about={about}
          grammar={grammar}
          readingFocus={readingFocus}
          onFocusMode={onReadingFocus ? () => onReadingFocus((v) => !v) : undefined}
          onShowAnswers={onShowAnswers}
          onSimplify={onSimplify}
          onEditDetails={onEditDetails}
          onMarkNotRead={onMarkNotRead}
          onShortcuts={onShortcuts}
          onCloseAutoFocus={backToChip}
        />
        {ribbon ? (
          <Ribbon
            ref={ribbonRef}
            marked={ribbon.marked}
            label={ribbon.label}
            onToggle={ribbon.onToggle}
          />
        ) : null}
      </span>
    </header>
  );
}

/** What shows while the bar is hidden: ⋯ and the ribbon, the title, and a phone's way back. */
export function ReaderFloats({
  marginRef,
  bare,
  floatAt,
  title,
  lang,
  onControls,
  ribbon,
}: {
  marginRef: RefObject<HTMLDivElement | null>;
  bare: boolean;
  floatAt: Record<string, string> | null;
  title: string;
  lang: string;
  onControls: (e: MouseEvent<HTMLButtonElement>) => void;
  ribbon: RibbonState | null;
}) {
  return (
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
      <span className="book-margin-title" lang={lang} dir="auto">
        {title}
      </span>
      <button
        type="button"
        className="book-margin-more"
        aria-label="Reading controls"
        title="Reading controls"
        tabIndex={bare ? 0 : -1}
        onClick={onControls}
      >
        <MoreHorizontal size={17} aria-hidden />
      </button>
      {ribbon ? (
        <Ribbon
          className="book-margin-ribbon"
          marked={ribbon.marked}
          label={ribbon.label}
          onToggle={ribbon.onToggle}
          tabIndex={bare ? 0 : -1}
        />
      ) : null}
    </div>
  );
}

/** Focus mode's two ways out. */
export function FocusExits({
  ref,
  onLeave,
}: {
  ref: RefObject<HTMLDivElement | null>;
  onLeave: () => void;
}) {
  return (
    <div
      ref={ref}
      className="reader-focus-exits"
      // Whether one of them had the focus when they went (useFocusMode).
      onFocus={(e) => (e.currentTarget.dataset["focused"] = "")}
      onBlur={(e) => delete e.currentTarget.dataset["focused"]}
    >
      <UpLink to="/library" className="reader-focus-exit">
        Back to Library
      </UpLink>
      <button type="button" className="reader-focus-exit" onClick={onLeave}>
        Leave focus mode <kbd>Esc</kbd>
      </button>
    </div>
  );
}
