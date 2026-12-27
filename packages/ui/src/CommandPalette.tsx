import { Command, defaultFilter } from "cmdk";
import * as RDialog from "@radix-ui/react-dialog";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export interface CommandEntry {
  id: string;
  label: string;
  /** Extra search terms. */
  keywords?: string[];
  icon?: ReactNode;
  /** A page: it comes before a word or a text that matches as well. */
  first?: boolean;
  onSelect: () => void;
}

export interface CommandGroup {
  heading: string;
  entries: CommandEntry[];
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: CommandGroup[];
  placeholder?: string;
  /** The typed search, for groups that load their entries as the learner types. */
  onSearchChange?: (search: string) => void;
}

/** Without capitals and accents, and with a straight apostrophe. */
const plain = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase();

/**
 * How well an entry answers the search, 0 for not at all. A label that starts with what was typed
 * comes first, then a word in the label that starts with it, a label that has it, the keywords.
 */
function score(label: string, keywords: string[], search: string): number {
  const typed = plain(search).trim();
  const name = plain(label);
  if (name.startsWith(typed)) return 4;
  for (let at = name.indexOf(typed); at > 0; at = name.indexOf(typed, at + 1))
    if (/[^\p{L}\p{N}]/u.test(name[at - 1]!)) return 3;
  if (name.includes(typed)) return 2;
  if (keywords.some((k) => plain(k).includes(typed))) return 1;
  // Last, a label with a letter left out or typed wrong ("setings"), and no far-off guesses.
  const close = typed.length > 2 ? defaultFilter(name, typed) : 0;
  return close > 0.1 ? close / 2 : 0;
}

/** The keys with which cmdk moves the highlight. */
const movesHighlight = (e: KeyboardEvent) =>
  ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) ||
  (e.ctrlKey && ["n", "j", "p", "k"].includes(e.key));

/**
 * The highlighted row is the one a screen reader hears, and it is in view (`show`). cmdk 1.1 does
 * neither when the row is set from outside or the list changes under it: the search field then
 * names the row before, or one that is gone.
 */
function keepTogether(list: HTMLElement, show: boolean): void {
  const row = list.querySelector<HTMLElement>('[cmdk-item][aria-selected="true"]');
  const input = list.closest("[cmdk-root]")?.querySelector("[cmdk-input]");
  for (const el of [input, list]) {
    if (!el || el.getAttribute("aria-activedescendant") === (row?.id ?? null)) continue;
    if (row) el.setAttribute("aria-activedescendant", row.id);
    else el.removeAttribute("aria-activedescendant");
  }
  if (!row || !show) return;
  // With the first row, its heading too.
  if (row === list.querySelector("[cmdk-item]")) list.scrollTop = 0;
  row.scrollIntoView({ block: "nearest" });
}

/** Command palette (cmdk) shown in a modal. Selecting an entry runs it and closes the palette. */
export function CommandPalette({
  open,
  onOpenChange,
  groups,
  placeholder = "Search pages and texts",
  onSearchChange,
}: CommandPaletteProps) {
  // The palette has no Radix trigger (a button or Ctrl+K opens it), so Radix has nowhere to put
  // the focus back on close: we keep what had it when the palette opened. A chosen entry may open
  // a screen, which then keeps the focus; only a close without a choice goes back.
  const back = useRef<HTMLElement | null>(null);
  const chosen = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    back.current = document.activeElement as HTMLElement | null;
    chosen.current = false;
  }, [open]);
  const [search, setSearch] = useState("");
  // The highlighted row, which Enter takes. cmdk keeps it when better rows come later (the words
  // are looked up as the learner types), so it goes to the first row until the learner moves it.
  const [row, setRow] = useState("");
  const [list, setList] = useState<HTMLElement | null>(null);
  const moved = useRef(false);
  const pointed = useRef(false);
  useLayoutEffect(() => {
    if (open) return;
    setSearch("");
    setRow("");
    moved.current = false;
  }, [open]);
  useEffect(() => {
    if (!list) return;
    const toFirst = () => {
      if (moved.current) return;
      const first = list.querySelector<HTMLElement>("[cmdk-item]")?.dataset["value"];
      if (first) setRow(first);
    };
    toFirst();
    keepTogether(list, true);
    const root = list.closest("[cmdk-root]") ?? list;
    const rows = new MutationObserver((changes) => {
      const listed = changes.some((c) => c.type === "childList");
      if (listed) toFirst();
      const other = changes.some((c) => c.attributeName === "aria-selected");
      // A row under the pointer is in view already, and the list would move away under it.
      keepTogether(list, listed || (other && !pointed.current));
    });
    rows.observe(root, {
      ...{ childList: true, subtree: true },
      attributeFilter: ["aria-selected", "aria-activedescendant"],
    });
    return () => rows.disconnect();
  }, [list]);
  const pages = new Set(groups.flatMap((g) => g.entries.filter((e) => e.first).map((e) => e.id)));
  const rank = (e: CommandEntry, typed: string) => {
    const found = score(e.label, e.keywords ?? [], typed);
    return found && found + (pages.has(e.id) ? 0.5 : 0);
  };
  // cmdk 1.1 sorts the entries of a group but leaves the groups in their places, and Enter takes
  // the first one: we put the group with the best entry first.
  const best = (g: CommandGroup) => Math.max(0, ...g.entries.map((e) => rank(e, search)));
  const sorted = search.trim() ? [...groups].sort((a, b) => best(b) - best(a)) : groups;
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="k-overlay k-overlay--still" data-rm-fade="" />
        <RDialog.Content
          className="k-command"
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (!chosen.current) back.current?.focus();
          }}
        >
          <RDialog.Title style={{ position: "absolute", left: -9999 }}>Command menu</RDialog.Title>
          <Command
            label="Command menu"
            loop
            value={row}
            onValueChange={setRow}
            onKeyDown={(e) => {
              pointed.current = false;
              if (movesHighlight(e)) moved.current = true;
            }}
            // The `value` is an id, for cmdk to tell entries apart: it is never searched.
            filter={(value, typed, keywords = []) => {
              const [label = "", ...more] = keywords;
              return rank({ id: value, label, keywords: more, onSelect: () => {} }, typed);
            }}
          >
            <Command.Input
              className="k-command-input"
              placeholder={placeholder}
              autoFocus
              onValueChange={(typed) => {
                moved.current = false;
                pointed.current = false;
                setSearch(typed);
                onSearchChange?.(typed);
              }}
            />
            <Command.List
              ref={setList}
              className="k-command-list"
              onPointerMoveCapture={() => {
                pointed.current = true;
              }}
            >
              <Command.Empty className="k-command-empty">Nothing matches.</Command.Empty>
              {sorted.map((g) => (
                <Command.Group key={g.heading} heading={g.heading} className="k-command-group">
                  {g.entries.map((e) => (
                    <Command.Item
                      key={e.id}
                      // cmdk identifies items by `value`: use the unique id so two entries with
                      // the same label (e.g. two texts titled alike) never collide.
                      value={e.id}
                      keywords={[e.label, ...(e.keywords ?? [])]}
                      className="k-command-item"
                      onMouseMove={() => {
                        moved.current = true;
                      }}
                      onSelect={() => {
                        chosen.current = true;
                        onOpenChange(false);
                        e.onSelect();
                      }}
                    >
                      {e.icon}
                      {e.label}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            </Command.List>
          </Command>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
