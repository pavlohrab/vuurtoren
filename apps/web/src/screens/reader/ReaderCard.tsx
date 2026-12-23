import { createPortal } from "react-dom";
import type { GrammarHit } from "@app/core";
import { WordInspector } from "@app/ui";
import type { useReaderAudio } from "../../audio/ReaderAudio.js";
import { errorText } from "../../services/errors.js";
import type { ReadingView } from "../../services/types.js";
import { PracticeStepLine } from "../PracticeLadder.js";
import { SentencePanel } from "../ReaderAI.js";
import type { useWordActions } from "../useWordActions.js";
import { DictionaryMissing } from "./DictionaryMissing.js";
import { SentenceTab } from "./SentenceTab.js";
import type { useReaderEnglish } from "./useReaderEnglish.js";
import type { useReaderGrammar } from "./useReaderGrammar.js";
import type { useCardWords, useWordCard } from "./useWordCard.js";
import { dictionaryCard } from "./WordEntry.js";
import { WordGrammar } from "./WordGrammar.js";

/** The word card, in the shell's word panel. */
export function ReaderCard({
  inspectorEl,
  data,
  selected,
  card,
  words: { inspect, entry, opened, openedEntry, shown, dict, formInfo },
  audio,
  actions,
  hits,
  sentenceFor,
  english: { tabSent, tabPairs },
  grammar: { sentenceGrammar, chooseFocus, showInText },
}: {
  /** The shell's place for the card. */
  inspectorEl: HTMLElement;
  data: ReadingView;
  selected: number | null;
  /** The words opened from the card. */
  card: ReturnType<typeof useWordCard>;
  /** The text's word, the one opened from the card, and what the card shows of them. */
  words: ReturnType<typeof useCardWords>;
  audio: ReturnType<typeof useReaderAudio>;
  actions: ReturnType<typeof useWordActions>;
  hits: readonly GrammarHit[];
  /** The Sentence tab asked for (Side by side's English, Ctrl-click). */
  sentenceFor: { n: number; token: number } | undefined;
  /** The sentence of the Sentence tab, and its word pairs. */
  english: Pick<ReturnType<typeof useReaderEnglish>, "tabSent" | "tabPairs">;
  grammar: Pick<
    ReturnType<typeof useReaderGrammar>,
    "sentenceGrammar" | "chooseFocus" | "showInText"
  >;
}) {
  const { stack, openWord, backWord } = card;
  return createPortal(
    <>
      <WordInspector
        entry={shown}
        loading={
          opened
            ? !openedEntry.data && !openedEntry.isError
            : selected !== null && !entry && !inspect.isError
        }
        error={
          opened && openedEntry.isError
            ? errorText(openedEntry.error)
            : selected !== null && inspect.isError
              ? errorText(inspect.error)
              : null
        }
        onRetry={() => void (opened ? openedEntry.refetch() : inspect.refetch())}
        headerAction={audio.wordButton(shown)}
        form={formInfo}
        card={
          shown
            ? dictionaryCard(
                shown,
                dict,
                audio.say,
                openWord,
                formInfo?.said.includes("…") ? (
                  <p className="k-card-note" lang="nl">
                    {formInfo.said} is one verb
                  </p>
                ) : null,
                <PracticeStepLine wordKey={shown.key} />,
                actions.senseStudy(shown),
              )
            : undefined
        }
        backTo={
          opened ? { label: stack.at(-2) ?? entry?.lemma ?? "", onBack: backWord } : undefined
        }
        {...actions.props(shown)}
        wordExtra={
          shown && entry ? (
            <>
              <DictionaryMissing />
              {opened ? null : (
                <WordGrammar
                  tokens={data.tokens}
                  index={entry.tokenIndex}
                  hits={hits}
                  article={entry.article}
                  onFocus={chooseFocus}
                />
              )}
            </>
          ) : null
        }
        {...(sentenceFor ? { sentenceFor } : {})}
        sentencePanel={
          entry && entry.sentence && tabSent !== undefined ? (
            <SentenceTab
              key={tabSent}
              tokens={data.tokens}
              sent={tabSent}
              text={data.text.content}
              sentence={entry.sentence}
              translation={entry.sentenceTranslation}
              pairs={tabPairs}
              grammar={sentenceGrammar}
              onFocusTopic={showInText}
            />
          ) : (
            <SentencePanel
              sentence={entry?.sentence}
              translation={entry?.sentenceTranslation}
              grammar={sentenceGrammar}
              onFocusTopic={showInText}
            />
          )
        }
      />
    </>,
    inspectorEl,
  );
}
