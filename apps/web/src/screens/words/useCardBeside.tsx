/**
 * The card beside the list on a computer. It always has a word: the one in the address, else the
 * first. After Add or I know it the next one opens. J and K go through the list, A and I are the
 * card's two buttons, / goes to the search. The list is one stop for Tab, its chosen row, so the
 * card comes next, and Escape in the card goes back to the row.
 */
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@tanstack/react-router";
import { splitMeaningKey } from "@app/core";
import { Button, type CardAct } from "@app/ui";
import { CardMovesOn } from "../useWordActions.js";
import { WordCardPane } from "../wordcard/WordCardPane.js";
import type { WordRow } from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";

const num = new Intl.NumberFormat("en");
/** A key that is held goes through many words a second, and the address takes the last one. */
const PAUSE_MS = 250;
/** Keys that work in the list and in the card, for a screen reader. */
export const LIST_KEYS = "J K ArrowDown ArrowUp A I";
const CARD_KEYS = "J K A I";

const lemmaOf = (key: string) => splitMeaningKey(key).lemma;
export const isField = (el: Element) =>
  !!el.closest(
    "input:not([type='checkbox'], [type='radio']), textarea, select, [contenteditable]:not([contenteditable='false'])",
  );
/** What lies over the page has the keys for itself. */
export const OVER =
  "[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open'], " +
  "[data-radix-popper-content-wrapper], [cmdk-root], [data-shortcuts-blocked]";

/** A new word: no card and no decision yet. */
const toDecide = (r: WordRow) =>
  (r.state === "unknown" || r.state === "seen") && !r.hasCard && !r.hasMeanings;

/**
 * Where the list goes next: to the row of a word, with the focus on its button or its box, or on
 * the word of the card when a button of the card had it.
 */
interface Way {
  key: string;
  focus: "button" | "input" | "card" | null;
}

export function useCardBeside({
  on,
  slot,
  list,
  rows,
  asked,
  stale,
  name,
  leaves,
  word,
  setSearch,
  onActed,
}: {
  /** The page has a column for the card. */
  on: boolean;
  slot: HTMLElement | null;
  /** The part of the page with the rows. */
  list: RefObject<HTMLElement | null>;
  rows: readonly WordRow[];
  /** Another one is another list. */
  asked: string;
  /** The rows are those of the list before, until the new ones are read. */
  stale: boolean;
  name: string;
  /** A word that gets a state can leave this list. */
  leaves: boolean;
  /** The word in the address. */
  word: string | undefined;
  setSearch: WordsPageProps["setSearch"];
  onActed: (key: string) => void;
}): { chosen: string | undefined; pick: (key: string) => void; card: ReactNode } {
  const [picked, setPicked] = useState(word);
  const [written, setWritten] = useState(word);
  const [seen, setSeen] = useState({ word, asked });
  if (seen.word !== word || seen.asked !== asked) {
    setSeen({ word, asked });
    // Something else changed the address, or another list was asked for with no word.
    if (word !== written || word === undefined) {
      setPicked(word);
      setWritten(word);
    }
  }
  const { history } = useRouter();
  const write = useEffectEvent(() => {
    // Another page was chosen and is still loading: writing the word would bring Words back.
    if (history.location.pathname !== "/words") return;
    setWritten(picked);
    setSearch({ word: picked });
  });
  useEffect(() => {
    if (!on || picked === written) return;
    const t = setTimeout(() => write(), PAUSE_MS);
    return () => clearTimeout(t);
  }, [on, picked, written]);

  // The chosen row. When it leaves the list, the row that took its place is the chosen one.
  const [last, setLast] = useState<{ key: string; at: number; asked: string } | null>(null);
  const find = (key: string | undefined) => rows.findIndex((r) => r.key === key);
  let at = -1;
  if (on && rows.length) {
    at = find(picked);
    if (at < 0 && last?.asked === asked) {
      at = find(last.key);
      if (at < 0) at = Math.min(last.at, rows.length - 1);
    }
    if (at < 0) at = 0;
  }
  const row = rows[at];
  const after = row && rows[at + 1];
  if (row && !stale && (last?.key !== row.key || last.at !== at || last.asked !== asked))
    setLast({ key: row.key, at, asked });
  const chosen = row?.key;

  const [way, setWay] = useState<Way | null>(null);
  /** What of the list has the focus, when it is on this word's row. */
  const focusOn = (key?: string): Way["focus"] => {
    const has = document.activeElement;
    const el = has?.closest<HTMLElement>(".wl-row");
    if (!el || !list.current?.contains(el) || (key && el.dataset["key"] !== key)) return null;
    return has instanceof HTMLInputElement ? "input" : "button";
  };
  const pick = useCallback((key: string) => setPicked(key), []);
  const move = (by: 1 | -1) => {
    const to = rows[at + by];
    if (at < 0 || !to) return;
    pick(to.key);
    setWay({ key: to.key, focus: focusOn() });
  };

  // The list follows: the row comes into sight by as much as it has to, with the focus if the list
  // has it.
  useLayoutEffect(() => {
    if (!way) return;
    if (way.focus === "card")
      slot
        ?.querySelector<HTMLElement>(".wp-pane [role='tabpanel']:not([inert]) h2")
        ?.focus({ preventScroll: true });
    const el = [...(list.current?.querySelectorAll<HTMLElement>(".wl-row") ?? [])].find(
      (r) => r.dataset["key"] === way.key,
    );
    const page = document.getElementById("content");
    if (!el || !page) return;
    if (way.focus && way.focus !== "card")
      el.querySelector<HTMLElement>(way.focus === "input" ? "input" : ".wl-open")?.focus({
        preventScroll: true,
      });
    const view = page.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    // While words are chosen a line stays at the top and the bar at the bottom.
    const head = page.querySelector(".wm[data-choosing] .wm-head")?.getBoundingClientRect();
    const bar = page.querySelector(".k-selectbar")?.getBoundingClientRect();
    const top = view.top + (head?.height ?? 0);
    const bottom = view.bottom - (bar?.height ?? 0);
    if (box.top < top) page.scrollTop -= top - box.top;
    else if (box.bottom > bottom) page.scrollTop += box.bottom - bottom;
  }, [way, list, slot]);

  // The row with the focus left the list, and the focus with it.
  const lost = useEffectEvent(() => {
    const has = document.activeElement;
    if (!on || (has && has !== document.body)) return;
    if (chosen) setWay({ key: chosen, focus: "button" });
    // The last word of the view: the button of the empty list has the focus.
    else
      list.current?.querySelector<HTMLElement>(".wl-none button")?.focus({ preventScroll: true });
  });
  const had = useCallback(
    (e: FocusEvent) => (e.target as Element).closest<HTMLElement>(".wl-row")?.dataset["key"],
    [],
  );
  useEffect(() => {
    if (!on) return;
    let key: string | undefined;
    const into = (e: FocusEvent) => (key = had(e));
    // The browser says nothing when the element with the focus is taken away.
    const gone = new MutationObserver(() => {
      if (!key || document.activeElement !== document.body) return;
      const there = [...document.querySelectorAll<HTMLElement>(".wl-row")];
      if (there.some((r) => r.dataset["key"] === key)) return;
      key = undefined;
      lost();
    });
    const out = (e: FocusEvent) => {
      if (!e.relatedTarget && (e.target as Element).isConnected) key = undefined;
    };
    document.addEventListener("focusin", into);
    document.addEventListener("focusout", out);
    if (list.current) gone.observe(list.current, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", into);
      document.removeEventListener("focusout", out);
      gone.disconnect();
    };
  }, [on, had, list]);

  const onDone = (act: CardAct, key: string) => {
    onActed(key);
    if (!chosen) return;
    if (act === "undo") {
      if (lemmaOf(key) !== lemmaOf(chosen)) pick(key);
    } else if ((act === "add" || act === "know") && key === chosen && after) {
      // The button that was pressed is off while it saves, and the browser drops its focus.
      const has = document.activeElement;
      const inCard = !has || has === document.body || !!has.closest(".k-card-foot");
      const focus = inCard ? "card" : focusOn(key);
      pick(after.key);
      setWay({ key: after.key, focus });
    }
  };

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target || isField(target) || document.querySelector(OVER)) return;
    if (e.key === "/") {
      const field = list.current?.closest(".wp")?.querySelector<HTMLElement>(".wf-field input");
      if (!field) return;
      e.preventDefault();
      return field.focus();
    }
    const inList = !!target.closest(".wl-rows") && !!list.current?.contains(target);
    if (!inList && !slot?.contains(target)) return;
    if (e.key === "Escape") {
      if (inList || !chosen) return;
      e.preventDefault();
      return setWay({ key: chosen, focus: "button" });
    }
    const key = e.key.toLowerCase();
    // In the card the arrows scroll what they stand on.
    const by =
      key === "j" || (inList && e.key === "ArrowDown")
        ? 1
        : key === "k" || (inList && e.key === "ArrowUp")
          ? -1
          : 0;
    if (by) {
      e.preventDefault();
      return move(by);
    }
    const act = key === "a" ? "add" : key === "i" ? "know" : null;
    if (!act || e.repeat) return;
    // The card's own button: it is there, and on, only when it can be pressed.
    slot?.querySelector<HTMLButtonElement>(`.k-card-foot button[data-act="${act}"]`)?.click();
  });
  useEffect(() => {
    if (!on) return;
    const down = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [on]);

  const movesOn = (key: string) => key === chosen && (!!after || leaves);
  const chevron = (label: string, key: string, by: 1 | -1, icon: ReactNode) => (
    <Button
      variant="secondary"
      icon
      aria-label={label}
      aria-keyshortcuts={key}
      title={`${label} (${key})`}
      aria-disabled={!rows[at + by] || undefined}
      onClick={() => move(by)}
    >
      {icon}
    </Button>
  );
  const card =
    on && slot && row
      ? createPortal(
          <>
            <div className="wp-nav">
              <span className="wp-meta">
                {name}, {num.format(at + 1)} of {num.format(rows.length)}
              </span>
              <span className="wp-chev">
                {chevron("Previous word", "K", -1, <ChevronUp size={16} aria-hidden />)}
                {chevron("Next word", "J", 1, <ChevronDown size={16} aria-hidden />)}
              </span>
            </div>
            <div className="wp-pane" aria-keyshortcuts={CARD_KEYS}>
              <CardMovesOn value={movesOn}>
                <WordCardPane word={row.key} source="reading" as="region" onDone={onDone} />
              </CardMovesOn>
            </div>
            <p className="wp-then">
              {after && toDecide(row) ? (
                <>
                  Then <span lang="nl">{after.lemma}</span> opens.
                </>
              ) : null}
            </p>
          </>,
          slot,
        )
      : null;
  return { chosen, pick, card };
}
