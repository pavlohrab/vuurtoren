/**
 * The text's words by token index, from one scan of the text, kept until a word is added or taken
 * away. The selection, its bar, Translate and the highlights look words up here on every scroll
 * and every move, so the text is scanned at most once per layout.
 */
import { indexOf, WORD, WORD_OR_BLANK } from "../flowAnchor.js";

interface Index {
  mo: MutationObserver;
  /** The words (first one wins), never a page turn's copy. */
  words: Map<number, HTMLElement>;
  /** The words and the open blanks (last one wins). */
  all: Map<number, HTMLElement>;
  dirty: boolean;
}

const indexes = new WeakMap<HTMLElement, Index>();

/** A change that adds or takes away words: anything but the highlight layer's boxes and marks. */
const movesWords = (list: MutationRecord[]) =>
  list.some((m) => !(m.target instanceof Element && m.target.closest(".hl-layer, .hl-notes")));

function indexOfRoot(root: HTMLElement): Index {
  let ix = indexes.get(root);
  if (!ix) {
    const mo = new MutationObserver((list) => {
      if (movesWords(list)) ix!.dirty = true;
    });
    mo.observe(root, { childList: true, subtree: true });
    ix = { mo, words: new Map(), all: new Map(), dirty: true };
    indexes.set(root, ix);
  }
  // Changes the observer has not reported yet (it reports after this task).
  if (movesWords(ix.mo.takeRecords())) ix.dirty = true;
  if (ix.dirty) {
    ix.words.clear();
    ix.all.clear();
    for (const w of root.querySelectorAll<HTMLElement>(WORD_OR_BLANK)) {
      if (w.closest(".book-leaves")) continue;
      const i = indexOf(w);
      ix.all.set(i, w);
      if (w.matches(WORD) && !ix.words.has(i)) ix.words.set(i, w);
    }
    ix.dirty = false;
  }
  return ix;
}

function lookUp(root: HTMLElement, i: number, which: "words" | "all"): HTMLElement | null {
  const w = indexOfRoot(root)[which].get(i);
  if (!w || w.isConnected) return w ?? null;
  // Gone from the page since the scan: scan again.
  indexOfRoot(root).dirty = true;
  return indexOfRoot(root)[which].get(i) ?? null;
}

/** The live word with token index `i` (never a page turn's copy). */
export const wordEl = (root: HTMLElement, i: number): HTMLElement | null =>
  lookUp(root, i, "words");

/** The live word or open blank with token index `i`. */
export const wordOrBlankEl = (root: HTMLElement, i: number): HTMLElement | null =>
  lookUp(root, i, "all");
