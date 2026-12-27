/**
 * The word card outside the reader: it loads the word and gives it to `WordCardBody`. In a `WordCardSheet` on a phone, else a column.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";
import { type InspectorEntry, normalizeKey, splitMeaningKey } from "@app/core";
import type { CardAct, CardTab } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { AddSource } from "../../services/profileTypes.js";
import { useBackClose } from "../../shell/backStack.js";
import type { AboutWord } from "../lesson/aboutWord.js";
import { SentenceTab } from "./SentenceTab.js";
import { WordCardBody } from "./WordCardBody.js";

export interface WordCardPaneProps {
  /** The word's key, or with `written` the word as the page has it. */
  word: string;
  written?: boolean;
  sentence?: string | undefined;
  /** The word the exercise is about: when it is this one, its English stands in for a missing one. */
  about?: AboutWord | undefined;
  /** The deck that a new card goes to. */
  source: AddSource;
  as: "sheet" | "region";
  /** The size a `WordCardSheet` gives its children is `"peek"`. */
  atPeek?: boolean;
  /** Another number for each tap: the card then starts again, also for the same word. */
  tap?: number;
  onClose?(): void;
  /** The panel that holds the card is shut, and the card is still in it. */
  shut?: boolean;
  onDone?(act: CardAct, key: string): void;
  /** The word that was pressed on the page, by its key, once it is read. */
  onLookup?: ((key: string) => void) | undefined;
}

/**
 * The entry with the exercise's English, when it has none and is of the exercise's word. With a
 * form in the exercise the tap must be on it: "zijn" (his) is not the verb zijn.
 */
function withEnglish(
  entry: InspectorEntry,
  about: AboutWord | undefined,
  isAsked: boolean,
  sentence: string | undefined,
) {
  if (!about?.meaning || entry.glosses.length || entry.sentenceGloss) return entry;
  const same = splitMeaningKey(entry.key).lemma === splitMeaningKey(about.key).lemma;
  if (!(about.form ? isAsked : same)) return entry;
  // The same form twice in the sentence: which one was tapped is not known.
  const form = about.form && normalizeKey(about.form);
  const places = normalizeKey(sentence ?? "").match(/[\p{L}'-]+/gu);
  if (places && places.filter((w) => w === form).length > 1) return entry;
  return { ...entry, glosses: [about.meaning] };
}

/** A word opened from the card, and the word it was opened from. */
type Step = { key: string; from: string };

export function WordCardPane(p: WordCardPaneProps) {
  const { word, written = false, sentence, about, as, onClose } = p;
  const services = useServices();

  const asked = JSON.stringify([p.tap, written, word, sentence]);
  const fresh = { asked, tab: "word" as CardTab, steps: [] as Step[] };
  const [kept, setAt] = useState(fresh);
  if (kept.asked !== asked) setAt(fresh);
  const at = kept.asked === asked ? kept : fresh;
  const step = at.steps.at(-1);
  const wordId = JSON.stringify([asked, ...at.steps.map((s) => s.key)]);
  const setTab = (tab: CardTab) => setAt({ ...at, tab });
  const openWord = (key: string) =>
    setAt({ ...at, tab: "word", steps: [...at.steps, { key, from: entry?.lemma ?? word }] });
  const backWord = () => setAt({ ...at, tab: "word", steps: at.steps.slice(0, -1) });

  // The system Back goes one word back, as Esc does. A sheet does this itself.
  useBackClose(as === "region" && !!step && !p.shut, backWord);

  const byForm = written && !step;
  const key = step?.key ?? word;
  const isAsked = byForm && !!about?.form && normalizeKey(about.form) === normalizeKey(word);
  const asks = isAsked ? about.key : undefined;
  const inspect = useQuery({
    // "inspect-word" first: the word actions refresh it after Add, Mark known…
    queryKey: ["inspect-word", "card", key, byForm, byForm ? (sentence ?? null) : null, asks],
    queryFn: () =>
      byForm ? services.inspectForm(word, sentence, asks) : services.inspectWord(key),
    select: (e) => withEnglish(e, byForm ? about : undefined, isAsked, sentence),
  });
  // A failed read leaves no old copy to act on.
  const entry: InspectorEntry | null = inspect.isError ? null : (inspect.data ?? null);
  const looked = useEffectEvent((found: string) => p.onLookup?.(found));
  const pressed = byForm ? entry?.key : undefined;
  useEffect(() => {
    if (pressed) looked(pressed);
  }, [asked, pressed]);
  // The text that the word's own sentence is from.
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: at.tab === "sentence" && !!entry?.textId,
  });
  const title =
    entry && (step || !sentence || sentence === entry.sentence)
      ? texts.data?.find((t) => t.id === entry.textId)?.title
      : undefined;
  const failed = !entry && inspect.isError && !inspect.isFetching;

  return (
    <WordCardBody
      entry={entry}
      wordId={wordId}
      said={key}
      error={inspect.error}
      failed={failed}
      onRetry={() => void inspect.refetch()}
      rereading={inspect.isStale && inspect.isFetching}
      tab={at.tab}
      onTab={setTab}
      as={as}
      atPeek={p.atPeek}
      onClose={onClose}
      back={step ? { label: step.from, onBack: backWord } : undefined}
      onOpenWord={openWord}
      source={p.source}
      onDone={p.onDone}
      sentence={
        entry ? (
          <SentenceTab
            entry={entry}
            sentence={step ? undefined : sentence}
            from={title ? { title, textId: entry.textId } : undefined}
          />
        ) : null
      }
    />
  );
}
