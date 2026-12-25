/**
 * The rule for coloring words and their English, for the Sentence tab and for Translate in the
 * reader: a tap on a colored pair takes its color off, a tap on another gives it the next free
 * color. On the tab a plain tap starts over, and Ctrl or a long press adds; Translate always adds.
 */
import type { SentencePairs } from "@app/core";
import type { HighlightColor } from "@app/db";
import { type MouseEvent, type PointerEvent, useCallback, useRef } from "react";
import { LONG_PRESS_MS } from "../../platform/useLongPress.js";

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];
/** The tab's nine: Translate's five, then four of its own (cardSentence.css). */
export type PairColor = HighlightColor | "teal" | "amber" | "brown" | "slate";
export const TAB_COLORS: readonly PairColor[] = [
  ...HIGHLIGHT_COLORS,
  "teal",
  "amber",
  "brown",
  "slate",
];

/** Dutch words (by their token) in one color, and with them their English. */
export interface PairMark<C extends PairColor = PairColor> {
  c: C;
  tokens: number[];
}

/** The Dutch words of the pairs that word is in; `side` says which language the word is of. */
export function pairedDutch(pairs: SentencePairs | null, side: "nl" | "en", k: number): number[] {
  return [...new Set((pairs?.pairs ?? []).flatMap((p) => (p[side].includes(k) ? p.nl : [])))];
}

/** The marks after a tap on `tokens`. `add` keeps the others; `taken` colors are passed over. */
export function tapPair<C extends PairColor>(
  marks: readonly PairMark<C>[],
  tokens: number[],
  add: boolean,
  colors: readonly C[],
  taken: readonly C[] = [],
): PairMark<C>[] {
  const on = marks.find((m) => m.tokens.some((i) => tokens.includes(i)));
  if (on && (add || marks.length === 1)) return marks.filter((m) => m !== on);
  const kept = add ? marks : [];
  const used = new Set([...kept.map((m) => m.c), ...taken]);
  const c = colors.find((x) => !used.has(x)) ?? colors[kept.length % colors.length]!;
  return [...kept, { c, tokens }];
}

/** The English of a Dutch word, as a screen reader hears it on a colored one. */
export function englishOf(pairs: SentencePairs | null, i: number): string {
  return (pairs?.englishTokens ?? [])
    .filter((_, k) => pairs!.pairs.some((p) => p.nl.includes(i) && p.en.includes(k)))
    .map((w) => w.text)
    .join(" ");
}

/** What a word's button needs to tell a tap from Ctrl-click or a long press. */
export interface PickHandlers {
  onClick: (e: MouseEvent) => void;
  onPointerDown: (e: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onContextMenu: (e: MouseEvent) => void;
}

/** Tap = pick one; Ctrl/⌘-click or a long press (touch) = add one more. */
export function usePick(onPick: (tokens: number[], add: boolean) => void) {
  const timer = useRef<number | null>(null);
  const long = useRef(false);
  const touch = useRef(false);
  /** The long press already picked the word: the click that may follow it does nothing. */
  const done = useRef(false);
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return useCallback(
    (tokens: number[]): PickHandlers => ({
      onClick: (e) => {
        if (done.current) {
          done.current = false;
          return;
        }
        const add = e.ctrlKey || e.metaKey || long.current;
        long.current = false;
        onPick(tokens, add);
      },
      onPointerDown: (e) => {
        long.current = false;
        done.current = false;
        touch.current = e.pointerType !== "mouse";
        if (!touch.current) return;
        clear();
        timer.current = window.setTimeout(() => {
          long.current = true;
          navigator.vibrate?.(10);
        }, LONG_PRESS_MS);
      },
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      // Android answers a long press with the context menu (and would select the text): on a
      // touch screen that is the long press, so it adds the word, with no menu.
      onContextMenu: (e) => {
        if (!touch.current && !long.current) return;
        e.preventDefault();
        clear();
        long.current = false;
        done.current = true;
        // Android sends no click after it: the next finger down, on a word or beside one, is new.
        window.addEventListener("pointerdown", () => (done.current = false), {
          once: true,
          capture: true,
        });
        onPick(tokens, true);
      },
    }),
    [onPick],
  );
}

/** Half of the 44 px a finger needs. */
const REACH = 22;

/** A tap between the words, or just beside one, goes to the nearest button. */
export function tapNearest(e: MouseEvent<HTMLElement>): void {
  if (e.target instanceof Element && e.target.closest("button, [data-plain]")) return;
  let best: { el: HTMLElement; d: number } | null = null;
  for (const el of e.currentTarget.querySelectorAll<HTMLElement>("button"))
    for (const r of el.getClientRects()) {
      const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
      const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
      const d = Math.hypot(dx, dy);
      if (d <= REACH && (!best || d < best.d)) best = { el, d };
    }
  const { ctrlKey, metaKey } = e;
  best?.el.dispatchEvent(
    new window.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey, metaKey }),
  );
}
