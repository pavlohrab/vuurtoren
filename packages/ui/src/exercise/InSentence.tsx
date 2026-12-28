import { useEffect, useRef } from "react";
import { WordText } from "../WordText.js";

/** Where `word` (with or without its article) stands in `sentence`, from and to. */
function placeOf(word: string, sentence: string): [number, number] | null {
  const [, article, noun = word] = /^(de|het) (.+)$/.exec(word) ?? [];
  const found = (text: string) => {
    const safe = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const at = new RegExp(`(?<!\\p{L})${safe}(?!\\p{L})`, "iu").exec(sentence);
    return at ? ([at.index, at.index + at[0].length] as [number, number]) : null;
  };
  return (article ? found(word) : null) ?? found(noun);
}

/**
 * The panel grows with the sentence. The sheet over it keeps its height, so the word stays where it
 * is, and the answers go under the panel. The title has the right one after a miss.
 */
export function holdQuestion() {
  const sheet = document.querySelector<HTMLElement>(".k-lesson .ex-q");
  if (!sheet) return;
  sheet.style.flex = `0 0 ${sheet.offsetHeight}px`;
  window.addEventListener("resize", () => (sheet.style.flex = ""), { once: true });
}

/**
 * The sentence of a question about one word, opened with "See it in a sentence". It takes the focus
 * from the button that opened it, so it is read out and Tab goes on from here.
 */
export function InSentence({
  word,
  text,
  translation,
  title,
  onWord,
}: {
  word: string;
  text: string;
  translation?: string | undefined;
  title?: string | undefined;
  onWord: ((form: string, sentence: string | undefined, el: HTMLElement) => void) | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  const at = placeOf(word, text);
  return (
    <div className="ex-in-sentence" ref={ref} tabIndex={-1} role="group" aria-label="In a sentence">
      <p className="ex-dutch" lang="nl">
        <WordText
          text={
            at
              ? [
                  { text: text.slice(0, at[0]) },
                  {
                    text: text.slice(...at),
                    draw: (word) => <mark className="k-lit">{word}</mark>,
                  },
                  { text: text.slice(at[1]) },
                ]
              : text
          }
          onWord={onWord && ((form, el) => onWord(form, text, el))}
        />
      </p>
      {translation ? <p className="ex-translation">{translation}</p> : null}
      {title ? (
        <p className="ex-metin">
          Where you met it:{" "}
          <span className="ex-metin-title" lang="nl">
            {title}
          </span>
        </p>
      ) : null}
    </div>
  );
}
