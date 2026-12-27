import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { type GrammarHit, hitsInSentence, splitMeaningKey } from "@app/core";
import { WordCardSheet } from "@app/ui";
import type { ReadingView } from "../../services/types.js";
import { usePhoneWindow } from "../../shell/revealAboveSheet.js";
import { notesFor } from "../GrammarNotes.js";
import { SentencePanel } from "../ReaderAI.js";
import type { useWordActions } from "../useWordActions.js";
import { SentenceTab } from "../wordcard/SentenceTab.js";
import { WordCardBody } from "../wordcard/WordCardBody.js";
import { isFrequent } from "./grammarMarks.js";
import type { GrammarTopic } from "@app/content";
import { pulseSaved } from "./savedPulse.js";
import type { useReaderEnglish } from "./useReaderEnglish.js";
import type { useReaderGrammar } from "./useReaderGrammar.js";
import { useCardWords, type useWordCard } from "./useWordCard.js";
import { ruleFor, RuleRow, WordGrammar, wordGrammarLines } from "./WordGrammar.js";

/** What a tap on the page is for, so that the card stays. */
const STAYS = [
  ".k-tok",
  ".k-word-chip",
  ".k-sbs",
  ".k-sheet",
  ".k-sheet-scrim",
  "[data-radix-popper-content-wrapper]",
  "[role=dialog]",
  "[role=alertdialog]",
  "[role=menu]",
].join(",");
/** Under these a tap on plain text does nothing but close the card. */
const TEXT = ".book, .scroll-flow";
/** These answer the tap that closes the card. */
const ANSWERS = "a, button, input, textarea, select, label, [role=button], [role=slider]";

/** The word card of the page's word: a sheet over the text on a phone, else in the shell's panel. */
export function ReaderCard({
  inspectorEl,
  open,
  onClose,
  textId,
  data,
  selected,
  card,
  refresh,
  changed,
  hits,
  focusTopic,
  english: { tabSent, tabPairs },
  grammar: { showInText },
}: {
  /** The shell's place for the card on a computer. */
  inspectorEl: HTMLElement | null;
  open: boolean;
  onClose(why: "close" | "hold"): void;
  textId: string;
  data: ReadingView;
  selected: number | null;
  /** The words opened from the card, and its tab. */
  card: ReturnType<typeof useWordCard>;
  /** What the page does after an action, as in `useWordActions`. */
  refresh: Parameters<typeof useWordActions>[1];
  changed: Parameters<typeof useWordActions>[2];
  hits: readonly GrammarHit[];
  /** The grammar topic shown in the text: the card of one of its words says its rule. */
  focusTopic: GrammarTopic | null;
  /** The sentence of the Sentence tab, and its word pairs. */
  english: Pick<ReturnType<typeof useReaderEnglish>, "tabSent" | "tabPairs">;
  grammar: Pick<ReturnType<typeof useReaderGrammar>, "showInText">;
}) {
  const phone = usePhoneWindow();
  // On its way out the card still shows its word.
  const [kept, setKept] = useState({ i: selected, stack: card.stack });
  if (open && selected !== null && (kept.i !== selected || kept.stack !== card.stack))
    setKept({ i: selected, stack: card.stack });
  const { i, stack } = kept;
  const { inspect, entry, opened, openedEntry, shown, formInfo } = useCardWords(
    textId,
    data,
    i,
    stack,
    open,
  );

  // Of the sentence shown, which is the entry's and not yet that of a word just tapped.
  const sent = entry ? data.tokens[entry.tokenIndex]?.sent : undefined;
  const sentenceGrammar = useMemo(
    () =>
      notesFor(sent === undefined ? [] : hitsInSentence(hits, sent)).map(({ topic, note }) => ({
        id: topic.id,
        title: topic.title,
        note,
        frequent: isFrequent(topic),
      })),
    [hits, sent],
  );

  // A tap on plain text closes the sheet, and the page neither turns nor shows its bars for it.
  const onTap = useEffectEvent((e: MouseEvent) => {
    const at = e.target instanceof Element ? e.target : null;
    if (!at || at.closest(STAYS)) return;
    if (at.closest(TEXT) && !at.closest(ANSWERS)) {
      e.preventDefault();
      e.stopPropagation();
    }
    onClose("close");
  });
  const live = open && phone;
  useEffect(() => {
    if (!live) return;
    const since = performance.now();
    // Not the tap that opened it.
    const hear = (e: MouseEvent) => (e.timeStamp < since ? undefined : onTap(e));
    window.addEventListener("click", hear, true);
    return () => window.removeEventListener("click", hear, true);
  }, [live]);

  if (i === null) return null;
  const query = opened ? openedEntry : inspect;
  const token = data.tokens[i];
  const said = opened ?? (token ? data.text.content.slice(token.start, token.end) : "");
  const close = () => onClose("close");
  // Of the page's word, not of one opened from the card.
  const rule =
    focusTopic && entry && !opened ? ruleFor(hits, entry.tokenIndex, focusTopic.id) : null;
  const lead =
    rule && entry
      ? wordGrammarLines(data.tokens, entry.tokenIndex, hits, entry.article, rule.topic.id).lead
      : null;
  // The words of the rule, where they stand in the card's sentence.
  const from = entry ? data.tokens[entry.tokenIndex]!.start - entry.sentenceHighlight![0] : 0;
  const marks = rule?.tokens.flatMap((k) => {
    const t = data.tokens[k];
    const said = t && data.text.content.slice(t.start, t.end);
    return t && entry?.sentence?.slice(t.start - from, t.end - from) === said
      ? [[t.start - from, t.end - from] as const]
      : [];
  });
  const body = (as: "sheet" | "region", atPeek: boolean) => (
    <WordCardBody
      entry={query.isError ? null : shown}
      wordId={JSON.stringify([card.tap, i, ...stack])}
      said={said}
      error={query.error}
      failed={query.isError && !query.isFetching}
      onRetry={() => void query.refetch()}
      rereading={query.isStale && query.isFetching}
      tab={card.tab}
      onTab={card.setTab}
      as={as}
      atPeek={atPeek}
      onClose={close}
      back={
        opened ? { label: stack.at(-2) ?? entry?.lemma ?? said, onBack: card.backWord } : undefined
      }
      onOpenWord={card.openWord}
      pageEscapes={as === "region"}
      source={data.text.sourceKind === "ai" ? "ai" : "reading"}
      refresh={refresh}
      changed={changed}
      onDone={(act, key) => {
        // A save can land late: only the word it saved pulses, not one tapped since.
        if (act !== "add" || !entry || opened) return;
        if (splitMeaningKey(key).lemma !== splitMeaningKey(entry.key).lemma) return;
        pulseSaved(document.querySelector(`.reader-turn .k-tok[data-i="${i}"]`));
      }}
      form={formInfo}
      marks={marks}
      oneVerbSaid={rule?.detector === "separable-verbs"}
      rule={
        rule && lead && as === "sheet" ? <RuleRow topic={rule.topic} note={lead.text} /> : undefined
      }
      grammar={
        entry && !opened ? (
          <WordGrammar
            tokens={data.tokens}
            index={entry.tokenIndex}
            hits={hits}
            article={entry.article}
            first={rule?.topic.id}
            above={as === "sheet"}
            onFocus={(topic) => showInText(topic.id)}
          />
        ) : undefined
      }
      sentence={
        entry?.sentence && tabSent !== undefined ? (
          <SentenceTab
            entry={entry}
            reader={{
              tokens: data.tokens,
              sent: tabSent,
              text: data.text.content,
              word: entry.tokenIndex,
              pairs: tabPairs ?? null,
              grammar: sentenceGrammar,
              onShowInText: showInText,
            }}
          />
        ) : (
          <div className="wc-sentence">
            <SentencePanel
              sentence={entry?.sentence}
              translation={entry?.sentenceTranslation}
              grammar={sentenceGrammar}
              onFocusTopic={showInText}
            />
          </div>
        )
      }
    />
  );
  return phone ? (
    <WordCardSheet open={open} onOpenChange={(o) => (o ? undefined : close())}>
      {(size) => body("sheet", size === "peek")}
    </WordCardSheet>
  ) : inspectorEl ? (
    createPortal(body("region", false), inspectorEl)
  ) : null;
}
