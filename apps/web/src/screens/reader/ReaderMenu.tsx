import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Ellipsis } from "lucide-react";
import type { KeyboardEvent, ReactNode, Ref } from "react";
import type { GrammarTopic } from "@app/content";
import { Dialog, Popover } from "@app/ui";
import { useMenuScrim } from "./menuScrim.js";
import { GrammarTopics, type PickerTopic } from "./ReaderGrammar.js";

export type MenuView = "menu" | "grammar";

/** Up/Down/Home/End move between the menu's items (a menu has one tab stop). */
function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]"));
  const at = items.indexOf(document.activeElement as HTMLElement);
  const go = (i: number) => {
    e.preventDefault();
    items[(i + items.length) % items.length]?.focus();
  };
  if (e.key === "ArrowDown") go(at + 1);
  else if (e.key === "ArrowUp") go(at < 0 ? -1 : at - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(-1);
}

function Item({
  onSelect,
  kbd,
  keyboardOnly = false,
  children,
}: {
  onSelect: () => void;
  kbd?: string;
  /** Only with a keyboard (the list of shortcuts): hidden on a touch screen. */
  keyboardOnly?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={keyboardOnly ? "rmenu-item k-keyhint" : "rmenu-item"}
      onClick={onSelect}
    >
      <span className="rmenu-label">{children}</span>
      {kbd ? (
        <kbd className="rmenu-kbd" aria-hidden>
          {kbd}
        </kbd>
      ) : null}
    </button>
  );
}

/**
 * The reader's "…" menu: the Show grammar picker (a second view of the same popover), focus
 * mode, Show answers, Simplify this part, Words from this text, Edit details, Mark as not read
 * and the keyboard shortcuts.
 */
export function ReaderMenu({
  buttonRef,
  open,
  onOpenChange,
  view,
  onViewChange,
  textId,
  summary,
  about = null,
  grammar,
  readingFocus,
  onFocusMode,
  onShowAnswers,
  onSimplify,
  onEditDetails,
  onMarkNotRead,
  onShortcuts,
  onCloseAutoFocus,
}: {
  /** The ⋯ button. */
  buttonRef: Ref<HTMLButtonElement>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: MenuView;
  onViewChange: (view: MenuView) => void;
  textId: string;
  /** "82% of this text known". */
  summary: string;
  /** "A1 words, A2 grammar, 233 words" (the text's levels, apart), or null. */
  about?: string | null;
  grammar: {
    value: GrammarTopic | null;
    topics: readonly PickerTopic[];
    suggested: readonly PickerTopic[];
    onChange: (topic: GrammarTopic | null) => void;
    unavailable: boolean;
  };
  readingFocus: boolean;
  /** Not on a phone, which has no focus mode. */
  onFocusMode: (() => void) | undefined;
  /** Open the blanks on screen (only while some are hidden). */
  onShowAnswers?: (() => void) | undefined;
  /** Only with an AI provider. */
  onSimplify?: (() => void) | undefined;
  onEditDetails: () => void;
  /** Read by mistake: the text's progress back to the start (only when it has some). */
  onMarkNotRead?: (() => void) | undefined;
  onShortcuts: () => void;
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const close = (then: () => void) => () => {
    onOpenChange(false);
    then();
  };
  const change = (o: boolean) => {
    onOpenChange(o);
    if (!o) onViewChange("menu");
  };
  const { scrim, keepFocus } = useMenuScrim(open, () => change(false));
  return (
    <>
      <Popover
        open={open}
        onOpenChange={change}
        label={view === "grammar" ? "Choose a grammar topic" : "More reading options"}
        className={view === "grammar" ? "rmenu rmenu--grammar" : "rmenu"}
        align="end"
        onCloseAutoFocus={(e) => {
          if (!keepFocus(e)) onCloseAutoFocus?.(e);
        }}
        trigger={
          <button
            ref={buttonRef}
            type="button"
            className="rbar-btn"
            aria-label="More reading options"
            aria-haspopup="menu"
            title="More"
          >
            <Ellipsis size={17} aria-hidden />
          </button>
        }
      >
        {view === "grammar" ? (
          <>
            <button type="button" className="rmenu-back" onClick={() => onViewChange("menu")}>
              <ChevronLeft size={15} aria-hidden />
              Show grammar
            </button>
            <GrammarTopics
              topics={grammar.topics}
              suggested={grammar.suggested}
              value={grammar.value}
              onChange={(t) => {
                grammar.onChange(t);
                onOpenChange(false);
                onViewChange("menu");
              }}
              unavailable={grammar.unavailable}
            />
          </>
        ) : (
          <>
            <div className="rmenu-summary">
              <p>{summary}</p>
              {about ? <p>{about}</p> : null}
            </div>
            <div role="menu" aria-label="More reading options" onKeyDown={onMenuKey}>
              <button
                type="button"
                role="menuitem"
                className="rmenu-item"
                aria-label={
                  grammar.value
                    ? `Show grammar: ${grammar.value.title}. Change`
                    : "Show grammar: off. Choose"
                }
                onClick={() => onViewChange("grammar")}
              >
                <span className="rmenu-label">Show grammar</span>
                <span className="rmenu-value">
                  <span>{grammar.value ? grammar.value.title : "Off"}</span>
                  <ChevronRight size={14} aria-hidden />
                </span>
              </button>
              {onFocusMode ? (
                <Item onSelect={close(onFocusMode)} kbd="F">
                  {readingFocus ? "Leave focus mode" : "Focus mode"}
                </Item>
              ) : null}
              {onShowAnswers ? <Item onSelect={close(onShowAnswers)}>Show answers</Item> : null}
              {onSimplify ? <Item onSelect={close(onSimplify)}>Simplify this part</Item> : null}
              <Link
                to="/read/$textId/words"
                params={{ textId }}
                role="menuitem"
                className="rmenu-item"
              >
                <span className="rmenu-label">Words from this text</span>
              </Link>
              <Item onSelect={close(onEditDetails)}>Edit details…</Item>
              {onMarkNotRead ? <Item onSelect={close(onMarkNotRead)}>Mark as not read</Item> : null}
              <hr className="rmenu-sep k-keyhint" />
              <Item onSelect={close(onShortcuts)} kbd="?" keyboardOnly>
                Keyboard shortcuts
              </Item>
            </div>
          </>
        )}
      </Popover>
      {scrim}
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ["j k", "Move into the text, then word by word with the arrows"],
  ["← →", "Turn the page, or scroll a screen"],
  ["Enter", "Open the selected word"],
  ["Esc", "Close what is open, one thing at a time, then leave focus mode"],
  ["F", "Focus mode"],
  ["B", "Bookmark this page or paragraph"],
  ["/", "Search this text"],
  ["?", "In a blank: a letter hint. Elsewhere: this list"],
  ["Ctrl + −", "Text size"],
  ["Ctrl K", "Command menu"],
];

/** The reader's keyboard shortcuts. */
export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Keyboard shortcuts">
      <dl className="rkeys">
        {SHORTCUTS.map(([key, what]) => {
          // Only a Mac's keyboard has ⌘.
          const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
          const k = mac ? key.replace("Ctrl", "⌘") : key;
          return (
            <div key={k} className="rkeys-row">
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          );
        })}
      </dl>
    </Dialog>
  );
}
