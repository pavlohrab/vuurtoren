import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@app/ui";
import { usePracticeTheseWords } from "../practiceTheseWords.js";
import { PRACTICE_FROM, TextComplete } from "../TextComplete.js";
import { useServices } from "../../services/context.js";
import type { ReadingView } from "../../services/types.js";
import { NewsCredit } from "./NewsCredit.js";
import { SidebarButton } from "./ReaderBar.js";
import { StoryCredit } from "./StoryCredit.js";

/** Where a story or a news text comes from. */
function Credit({ sourceRef }: { sourceRef: ReadingView["text"]["sourceRef"] }) {
  return (
    <>
      <StoryCredit sourceRef={sourceRef} />
      <NewsCredit sourceRef={sourceRef} />
    </>
  );
}

/**
 * Whether today counted already when the text opened: the end of the text reads it again and
 * says when this text made the day count. Not known counts as counted, so nothing is claimed.
 * Once that was said it counts as counted too, so a second Finish does not say it again.
 */
export function useCountedAtOpen() {
  const services = useServices();
  const [countedAtOpen, setCounted] = useState(async () => {
    try {
      return (await services.todayCounts()).counts;
    } catch {
      return true;
    }
  });
  const daySaid = useCallback(() => setCounted(Promise.resolve(true)), []);
  return { countedAtOpen, daySaid };
}

/**
 * Book after Read it again: the focus on the text, as Scroll takes it by itself. Set from
 * outside, as the book stays as it is. No ring: the whole page is not a control.
 */
export function useBookFocus(page: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const book = on ? page.current?.querySelector<HTMLElement>(".book") : null;
    const at = document.activeElement;
    if (!book || (at && !at.contains(book))) return;
    book.tabIndex = -1;
    book.style.outline = "none";
    book.focus({ preventScroll: true });
  }, [page, on]);
}

/**
 * Each tapped word of the text once, without those that are ignored now: a lesson leaves them out.
 * A name has the same label in the plan and is no ignored word.
 */
function tappedOf(
  pageTaps: ReadonlyMap<number, readonly string[]>,
  { plans, tokens }: Pick<ReadingView, "plans" | "tokens">,
): string[] {
  const tapped = new Set([...pageTaps.values()].flat());
  if (!tapped.size) return [];
  const names = new Set(tokens.flatMap((t) => (t.is_propn || t.is_num || t.unlisted ? [t.i] : [])));
  for (const plan of plans)
    for (const t of plan.tokens)
      if (t.label === "ignored" && t.key && !names.has(t.i)) tapped.delete(t.key);
  return [...tapped];
}

/** The end of the text has a button for the words that were tapped. */
export const offersPractice = (
  pageTaps: ReadonlyMap<number, readonly string[]>,
  data: ReadingView,
) => tappedOf(pageTaps, data).length >= PRACTICE_FROM;

/** The finish screen. */
export function ReaderFinish({
  textId,
  data,
  book,
  known,
  pageTaps,
  countedAtOpen,
  daySaid,
  onReadAgain,
}: {
  textId: string;
  data: ReadingView;
  book: boolean;
  /** The whole text's share of known words that the ⋯ menu has, in percent. */
  known: number;
  pageTaps: ReadonlyMap<number, readonly string[]>;
  countedAtOpen: Promise<boolean>;
  daySaid: () => void;
  onReadAgain: () => void;
}) {
  const { text } = data;
  return (
    <TextComplete
      textId={textId}
      title={text.title}
      lang={text.lang}
      sourceRef={text.sourceRef}
      share={known}
      sidebar={<SidebarButton />}
      tapped={tappedOf(pageTaps, data)}
      countedAtOpen={countedAtOpen}
      onDaySaid={daySaid}
      // In Book the credit waits for the end: under the book it took the pages' room.
      credit={book ? <Credit sourceRef={text.sourceRef} /> : null}
      onReadAgain={onReadAgain}
    />
  );
}

/**
 * Starts a lesson of the tapped words. In Book its page is laid out from the start, so until that
 * page shows the button can't take the focus, which would turn the book to it.
 */
function PracticeLink({ textId, words, book }: { textId: string; words: string[]; book: boolean }) {
  const link = useRef<HTMLAnchorElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!book || !link.current) return;
    const seen = new IntersectionObserver((all) => setShown(all.at(-1)!.isIntersecting));
    seen.observe(link.current);
    return () => seen.disconnect();
  }, [book]);
  return (
    <Link
      ref={link}
      to="/practice"
      search={{ words: words.join(","), start: "1", from: `text:${textId}` }}
      className="k-btn k-btn--secondary"
      inert={book && !shown}
    >
      {usePracticeTheseWords(words.length)}
    </Link>
  );
}

/** The end of the text, under its last words. */
export function ReaderEnd({
  textId,
  sourceRef,
  book,
  pageTaps,
  data,
  finishing,
  onFinish,
}: {
  textId: string;
  sourceRef: ReadingView["text"]["sourceRef"];
  book: boolean;
  /** The words tapped, by page. */
  pageTaps: ReadonlyMap<number, readonly string[]>;
  data: ReadingView;
  finishing: boolean;
  onFinish: () => void;
}) {
  // The words to practice at the end: all of the text's taps.
  const endTaps = tappedOf(pageTaps, data);
  return (
    <>
      {/* Scroll's end card: the credits, the words to practice, Finish. The book shows the
          credits on the finish screen instead. */}
      {book ? null : <Credit sourceRef={sourceRef} />}
      {endTaps.length >= PRACTICE_FROM ? (
        <section className="page-end" aria-label="Practice the words you tapped">
          <div className="page-end-chips" lang="nl">
            {/* The same list as the count and the link: in one flow a page with no taps of its
                own still shows the text's words. */}
            {endTaps.slice(0, 6).map((k) => (
              <span key={k} className="page-end-chip">
                {k}
              </span>
            ))}
            {endTaps.length > 6 ? (
              <span className="page-end-chip">+{endTaps.length - 6}</span>
            ) : null}
          </div>
          <PracticeLink textId={textId} words={endTaps} book={book} />
        </section>
      ) : null}
      {book ? null : (
        <div className="scroll-end">
          {/* Only this ends the text: a fling to the bottom does not. */}
          <Button variant="primary" disabled={finishing} onClick={onFinish}>
            Finish
          </Button>
        </div>
      )}
    </>
  );
}
