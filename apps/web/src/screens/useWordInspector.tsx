/**
 * The word card outside the reader and Words: Talk messages, a lesson's answers and its end, and a
 * course unit's words. A screen calls `open` with a word as written (and its sentence) or
 * `openKey` with a lemma key, and renders `portal`. On a phone the card is a sheet over the page,
 * on a computer (isComputer.ts) a column in the shell's panel.
 */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WordCardSheet } from "@app/ui";
import type { AddSource } from "../services/profileTypes.js";
import { useIsComputer } from "../shell/isComputer.js";
import { revealAboveSheet, standBack } from "../shell/revealAboveSheet.js";
import { useShell } from "../shell/ShellContext.js";
import type { AboutWord } from "./lesson/aboutWord.js";
import { WordCardPane, type WordCardPaneProps } from "./wordcard/WordCardPane.js";

type Target = Pick<WordCardPaneProps, "word" | "written" | "sentence" | "about"> & { tap: number };

export interface WordInspectorHandle {
  /** Open a word as written, with the sentence it stands in and the word its exercise is about. */
  open: (form: string, sentence?: string, el?: Element | null, about?: AboutWord) => void;
  /** Open a word by its lemma key. */
  openKey: (key: string, el?: Element | null) => void;
  /** Shut the card. */
  close: () => void;
  /** The form or key shown now (to mark the chosen word), or null. */
  current: string | null;
  /** Render this once in the screen. */
  portal: ReactNode;
}

/** What answers a tap itself, so that the card stays. */
const LIVE = "a, button, input, textarea, select, label, summary, [role], [tabindex='0']";

/**
 * `source` picks the deck that words added from this screen go to. `onDone` hears what was done to a
 * word on the card, `onLookup` which written word was opened. With `sheet` the card is a sheet on a
 * computer too.
 */
export function useWordInspector(
  source: AddSource,
  onDone?: WordCardPaneProps["onDone"],
  { sheet = false, onLookup }: { sheet?: boolean; onLookup?: (key: string) => void } = {},
): WordInspectorHandle {
  const { inspectorEl, setInspectorAvailable, inspectorOpen, setInspectorOpen } = useShell();
  const phone = !useIsComputer(false) || sheet;
  const [target, setTarget] = useState<Target | null>(null);
  const from = useRef<Element | null>(null);
  const isOpen = inspectorOpen && target !== null;

  // On a phone the panel stays away: the card is a sheet of its own.
  const inPanel = target !== null && !phone;
  useEffect(() => {
    setInspectorAvailable(inPanel);
    return () => setInspectorAvailable(false);
  }, [inPanel, setInspectorAvailable]);

  const show = useCallback(
    (word: Omit<Target, "tap">, el: Element | null = null) => {
      from.current = el;
      // Safari gives a pressed button no focus, and the card gives it back to what had it.
      if (el instanceof HTMLElement) el.focus({ preventScroll: true });
      setTarget((t) => ({ ...word, tap: (t?.tap ?? 0) + 1 }));
      setInspectorOpen(true);
      revealAboveSheet(el);
    },
    [setInspectorOpen],
  );
  const open = useCallback(
    (form: string, sentence?: string, el?: Element | null, about?: AboutWord) =>
      show({ word: form, written: true, sentence, about }, el),
    [show],
  );
  const openKey = useCallback(
    (key: string, el?: Element | null) => show({ word: key }, el),
    [show],
  );
  const close = useCallback(() => setInspectorOpen(false), [setInspectorOpen]);

  // While the card is open: a phone that is turned keeps the word over the card. Then the lesson
  // stands where it stood.
  useEffect(() => {
    if (!isOpen) return;
    const turned = () => {
      standBack();
      revealAboveSheet(from.current);
    };
    window.addEventListener("resize", turned);
    return () => {
      window.removeEventListener("resize", turned);
      standBack();
    };
  }, [isOpen]);

  // The word the card is about has a frame while the card is open.
  useEffect(() => {
    const el = from.current;
    if (!isOpen || !el) return;
    el.setAttribute("data-wc-word", "");
    return () => el.removeAttribute("data-wc-word");
  }, [isOpen, target]);

  // The panel closed with the focus in it: back to the word. The sheet does this itself.
  const was = useRef(false);
  useEffect(() => {
    const closed = was.current && !isOpen;
    was.current = isOpen && !phone;
    const at = document.activeElement;
    if (!closed || !(from.current instanceof HTMLElement)) return;
    if (!at || at === document.body || inspectorEl?.contains(at))
      from.current.focus({ preventScroll: true });
  }, [isOpen, phone, inspectorEl]);

  // At the peek the page is live: a tap on plain text closes the card.
  useEffect(() => {
    if (!isOpen || !phone) return;
    const onClick = (e: MouseEvent) => {
      const on = e.target instanceof Element ? e.target : null;
      const page = document.getElementById("content");
      if (!on || on === page || !page?.contains(on)) return;
      const live = on.closest(LIVE);
      if (!live || !page.contains(live) || live === page) close();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [isOpen, phone, close]);

  const card = target
    ? { ...target, source, onClose: close, onLookup, ...(onDone ? { onDone } : {}) }
    : null;
  const portal = !card ? null : phone ? (
    <WordCardSheet open={isOpen} onOpenChange={setInspectorOpen}>
      {(size) => <WordCardPane as="sheet" atPeek={size === "peek"} {...card} />}
    </WordCardSheet>
  ) : inspectorEl ? (
    createPortal(<WordCardPane as="region" shut={!isOpen} {...card} />, inspectorEl)
  ) : null;

  return { open, openKey, close, current: isOpen ? target.word : null, portal };
}
