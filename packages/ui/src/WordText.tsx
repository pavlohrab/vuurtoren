import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";

/** A word: letters, with inner apostrophes and hyphens ("zo'n", "e-mail"). */
const WORD = /(\p{L}+(?:['’-]\p{L}+)*)/u;

/** The first word in `text`: a tile's word without its punctuation. */
export const wordIn = (text: string): string | undefined => WORD.exec(text)?.[0];

/** A stretch of a text that has a look of its own. */
export interface TextPart {
  text: string;
  /** Draws what stands around its words. */
  draw?: ((words: ReactNode) => ReactNode) | undefined;
  /** Draws the letters of a word, or of what stands between two, from `at` in the part's text. */
  letters?: ((text: string, at: number) => ReactNode) | undefined;
  /** The word that opens for one as it is written here. */
  form?: ((written: string) => string) | undefined;
  /** Its words open nothing. */
  plain?: boolean | undefined;
}

export interface WordTextProps {
  /** The text, or its stretches in their order. */
  text: string | readonly TextPart[];
  /**
   * A word was chosen: its form, the element (to reveal it above a sheet) and the stretch it stands
   * in. Without this the text is drawn the same, and nothing in it opens.
   */
  onWord: ((form: string, el: HTMLElement, part: TextPart) => void) | undefined;
  /**
   * The words will open later. They have their own boxes from the start: a box is rounded to 1/64 px,
   * and a letter could move by a pixel when it came.
   */
  waits?: boolean;
  /** The word whose inspector is open (marked like a selected reader word). */
  selected?: string | null;
  /** Words to mark as new, in lower case. */
  marked?: ReadonlySet<string> | undefined;
}

/**
 * The keys of words in a row: one tab stop for all of them, the arrow keys go between them, Enter or
 * Space opens one. In a lesson that can say the sentence, Space plays it and only Enter opens
 * (useExerciseKeys takes Space first). Gives the props of word `n` of `count`.
 */
export function useWordRow() {
  const words = useRef<(HTMLElement | null)[]>([]);
  const [stop, setStop] = useState(0);
  return (n: number, count: number, open: (el: HTMLElement) => void) => ({
    ref: (el: HTMLElement | null) => {
      words.current[n] = el;
    },
    "data-word": "",
    tabIndex: n === (stop < count ? stop : 0) ? 0 : -1,
    onFocus: () => setStop(n),
    onClick: (e: MouseEvent<HTMLElement>) => open(e.currentTarget),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      // A shortcut above already used this key (Enter going on in a lesson).
      if (e.nativeEvent.defaultPrevented) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open(e.currentTarget);
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const to = n + (e.key === "ArrowRight" ? 1 : -1);
        words.current[Math.max(0, Math.min(count - 1, to))]?.focus();
      }
    },
  });
}

/**
 * Dutch text whose words open the word inspector, as in the reader: one tab stop for the
 * whole text, arrow keys move between words, the keys as in useWordRow.
 */
export function WordText({ text, onWord, waits = false, selected, marked }: WordTextProps) {
  const word = useWordRow();
  const parts: readonly TextPart[] = typeof text === "string" ? [{ text }] : text;
  const opens = (part: TextPart) => !!onWord && !part.plain;
  const count = parts.reduce(
    (sum, part) => sum + (opens(part) ? (part.text.split(WORD).length - 1) / 2 : 0),
    0,
  );
  let n = -1;
  return (
    <>
      {parts.map((part, k) => {
        const letters = part.letters ?? ((t: string): ReactNode => t);
        let at = 0;
        const words = !opens(part)
          ? waits && part.text
            ? part.text.split(WORD).map((p, i) => (i % 2 ? <span key={i}>{p}</span> : p))
            : letters(part.text, 0)
          : part.text.split(WORD).map((p, i) => {
              const from = at;
              at += p.length;
              if (i % 2 === 0) return p && <Fragment key={i}>{letters(p, from)}</Fragment>;
              n += 1;
              return (
                <span
                  key={i}
                  {...word(n, count, (el) => onWord!(part.form?.(p) ?? p, el, part))}
                  className="k-tok"
                  data-new={marked?.has(p.toLowerCase()) || undefined}
                  role="button"
                  // Drawn letter by letter, it is still one word.
                  aria-label={part.letters ? p : undefined}
                  data-selected={selected != null && p.toLowerCase() === selected.toLowerCase()}
                >
                  {letters(p, from)}
                </span>
              );
            });
        return <Fragment key={k}>{part.draw ? part.draw(words) : words}</Fragment>;
      })}
    </>
  );
}
