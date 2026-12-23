import type { Dispatch, SetStateAction } from "react";
import { Reader, type ReaderMode, SideBySide } from "@app/ui";
import type { headingMap, SegmentPlan } from "@app/core";
import type { useReaderAudio } from "../../audio/ReaderAudio.js";
import type { ReadingView } from "../../services/types.js";
import type { useReadingSession } from "../readingSession.js";
import { HighlightLayer, NoteMarks } from "./annotations/HighlightLayer.js";
import { ReaderEnd } from "./ReaderEnd.js";
import type { ReaderPrefs } from "./readerPrefs.js";
import { ClozeEmpty } from "./ReaderStates.js";
import type { useReaderEnglish } from "./useReaderEnglish.js";
import type { useReaderGrammar } from "./useReaderGrammar.js";
import type { useReaderSearch } from "./useReaderSearch.js";
import type { useReaderSelection } from "./useReaderSelection.js";

/** The text as one flow, for Book and for Scroll: its words, the highlights over it, its end. */
export function ReaderText({
  textId,
  data,
  plan,
  flowPlan,
  flowPlans,
  headings,
  book,
  epoch,
  mode,
  blanks,
  prefs,
  selected,
  session,
  english: { side, sentencePairs, orderNotes, glosses, glossNotes },
  grammar: { spotlights, currentHitTokens, markLabels },
  openMark,
  onMarkClick,
  selection: { setTurnEl, placedHighlights, pairMarks, highlighted, openNote, hlLayoutKey },
  find: { searchTint, searchMark },
  audio,
  onTokenClick,
  setSentenceFor,
}: {
  textId: string;
  data: ReadingView;
  /** The current segment's plan. */
  plan: SegmentPlan;
  /** The whole flow as one plan, for Side by side. */
  flowPlan: SegmentPlan | undefined;
  flowPlans: SegmentPlan[];
  headings: ReturnType<typeof headingMap> | undefined;
  book: boolean;
  epoch: number;
  mode: ReaderMode;
  blanks: boolean;
  prefs: ReaderPrefs;
  selected: number | null;
  session: ReturnType<typeof useReadingSession>;
  english: ReturnType<typeof useReaderEnglish>;
  grammar: ReturnType<typeof useReaderGrammar>;
  openMark: { sent: number } | null;
  /** The same function at each render, as `onTokenClick`: the text is drawn once for a tap. */
  onMarkClick: (sent: number, el: HTMLElement) => void;
  selection: ReturnType<typeof useReaderSelection>;
  find: ReturnType<typeof useReaderSearch>;
  audio: ReturnType<typeof useReaderAudio>;
  onTokenClick: (i: number) => void;
  setSentenceFor: Dispatch<SetStateAction<{ n: number; token: number } | undefined>>;
}) {
  const { revealed, pageTaps, finishing } = session;
  return (
    <>
      {/* Every page shows as one flow, so the notice is for the whole text. */}
      {mode === "cloze" && flowPlans.every((p) => p.clozes.length === 0) ? <ClozeEmpty /> : null}
      <div key="flow" ref={setTurnEl} className="reader-turn">
        {/* First, so a page turn's copy of the page keeps it (the words after a screen go). */}
        <HighlightLayer
          highlights={placedHighlights}
          pairs={pairMarks}
          found={searchTint}
          match={searchMark}
          layoutKey={hlLayoutKey}
        />
        {side ? (
          <SideBySide
            key={`flow-${epoch}`}
            text={data.text.content}
            tokens={data.tokens}
            plan={flowPlan ?? plan}
            pairs={sentencePairs}
            visibility={prefs.english}
            notes={orderNotes}
            selectedToken={selected}
            onTokenClick={onTokenClick}
            onSentenceOpen={(_sent, i) => {
              onTokenClick(i);
              setSentenceFor((cur) => ({ n: (cur?.n ?? 0) + 1, token: i }));
            }}
            sentenceAction={audio.sentenceButton}
            {...(headings ? { headings } : {})}
            highlighted={highlighted}
          />
        ) : (
          <Reader
            key={`flow-${epoch}`}
            text={data.text.content}
            tokens={data.tokens}
            plans={flowPlans}
            selectedToken={selected}
            revealed={revealed}
            mode={mode}
            blanks={blanks}
            glosses={glosses}
            glossNotes={glossNotes}
            {...(spotlights ? { spotlights } : {})}
            spotlightCurrent={currentHitTokens}
            marks={markLabels}
            openMark={openMark?.sent ?? null}
            onMarkClick={onMarkClick}
            focusParagraphs={!book && prefs.highlightParagraph}
            {...(headings ? { headings } : {})}
            highlighted={highlighted}
            onTokenClick={onTokenClick}
            onClozeAnswer={session.onClozeAnswer}
          />
        )}
        {/* Last, so the note marks come after the text in the focus order. */}
        <NoteMarks highlights={placedHighlights} onNote={openNote} />
      </div>
      <ReaderEnd
        textId={textId}
        sourceRef={data.text.sourceRef}
        book={book}
        pageTaps={pageTaps}
        finishing={finishing}
        onFinish={() => void session.finishFlow()}
      />
    </>
  );
}
