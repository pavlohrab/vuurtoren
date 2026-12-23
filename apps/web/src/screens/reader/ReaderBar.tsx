import { ChevronLeft, Maximize2, MoreHorizontal, TableOfContents } from "lucide-react";
import type { ComponentProps, RefObject } from "react";
import { createPortal } from "react-dom";
import { type HelpLevel, helpLevel } from "@app/core";
import { Button, type ReaderMode, Tabs } from "@app/ui";
import type { AppServices } from "../../services/types.js";
import { UpLink } from "../../shell/UpLink.js";
import { Ribbon } from "./annotations/Ribbon.js";
import { ModeMenu } from "./ModeMenu.js";
import { FocusChip } from "./ReaderGrammar.js";
import { type MenuView, ReaderMenu } from "./ReaderMenu.js";
import type { ReaderPrefs } from "./readerPrefs.js";
import { ReadingSettings } from "./ReadingSettings.js";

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

/** The reader's bar, in the shell's top bar. */
export function ReaderBar({
  toolbarEl,
  textId,
  title,
  flow,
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
}: {
  toolbarEl: HTMLElement | null;
  textId: string;
  title: string;
  flow: boolean;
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
  onReadingFocus: (v: boolean | ((on: boolean) => boolean)) => void;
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
  return toolbarEl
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
          {flow ? <h1 className="rbar-title">{title}</h1> : null}
          <span className="rbar-known" title={knownTitle}>
            {known}% known
          </span>
          {grammar.value ? (
            <FocusChip
              topic={grammar.value}
              count={grammar.count}
              current={grammar.current}
              canStep={grammar.canStep}
              onStep={grammar.onStep}
              onClear={() => grammar.onChange(null)}
              onChange={() => {
                onMenuView("grammar");
                onMenuOpen(true);
              }}
            />
          ) : null}
          <span className="rbar-spacer" />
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
              open={menuOpen}
              onOpenChange={onMenuOpen}
              view={menuView}
              onViewChange={onMenuView}
              textId={textId}
              summary={knownTitle}
              about={about}
              grammar={grammar}
              readingFocus={readingFocus}
              onFocusMode={() => onReadingFocus((v) => !v)}
              onShowAnswers={onShowAnswers}
              onSimplify={onSimplify}
              onEditDetails={onEditDetails}
              onMarkNotRead={onMarkNotRead}
              onShortcuts={onShortcuts}
            />
            {flow && ribbon ? (
              <Ribbon marked={ribbon.marked} label={ribbon.label} onToggle={ribbon.onToggle} />
            ) : null}
          </span>
          {/* On a computer the way back is always in the bar; the phone has ‹ or tabs. */}
          <UpLink to="/library" className="rbar-home">
            Back to library
          </UpLink>
        </>,
        toolbarEl,
      )
    : null;
}

/** What shows while the bar is hidden: the way back, the title, ⋯ and the ribbon. */
export function ReaderFloats({
  marginRef,
  bare,
  floatAt,
  title,
  onControls,
  ribbon,
}: {
  marginRef: RefObject<HTMLDivElement | null>;
  bare: boolean;
  floatAt: Record<string, string> | null;
  title: string;
  onControls: () => void;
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
      <span className="book-margin-title">{title}</span>
      <button
        type="button"
        className="book-margin-more"
        aria-label="Reading controls"
        title="Reading controls"
        tabIndex={bare ? 0 : -1}
        onClick={onControls}
      >
        <MoreHorizontal size={18} aria-hidden />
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
export function FocusExits({ onLeave }: { onLeave: () => void }) {
  return (
    <div className="reader-focus-exits">
      <UpLink to="/library" className="reader-focus-exit">
        Back to library
      </UpLink>
      <button type="button" className="reader-focus-exit" onClick={onLeave}>
        Leave focus mode <kbd>Esc</kbd>
      </button>
    </div>
  );
}
