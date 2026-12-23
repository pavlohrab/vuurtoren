/**
 * The word card outside the reader: it loads the word, its dictionary entry and its deck, and gives
 * them to `WordCard`. In a `WordCardSheet` on a phone, else a column.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { type InspectorEntry, normalizeKey, splitMeaningKey } from "@app/core";
import {
  AddToAnki,
  type CardAct,
  type CardTab,
  useNativeMode,
  WordCard,
  WordCardFooter,
  wordCardState,
} from "@app/ui";
import { useReaderAudio } from "../../audio/ReaderAudio.js";
import { useServices } from "../../services/context.js";
import type { AddSource } from "../../services/profileTypes.js";
import { useBackClose } from "../../shell/backStack.js";
import type { AboutWord } from "../lesson/aboutWord.js";
import { useWordActions } from "../useWordActions.js";
import { SentenceTab } from "./SentenceTab.js";
import { WordPeek, WordTab } from "./WordTab.js";
import { YourCardTab } from "./YourCardTab.js";

/** A second press this soon after the first is the end of a double tap. */
const DOUBLE_TAP_MS = 300;
/** A press this soon after Undo went was meant for Undo, not for the button in its place. */
const LATE_UNDO_MS = 500;

/**
 * Esc for the card that opened last. It listens from the start, so it hears the key before a
 * lesson does, which would ask to end.
 */
const escapes: ((e: KeyboardEvent) => void)[] = [];
if (typeof window !== "undefined")
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && !e.defaultPrevented) escapes.at(-1)?.(e);
    },
    true,
  );

/** What takes Esc before the card does: a dialog, a menu, the check that ends a lesson. */
const OVER =
  "[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open'], " +
  "[data-radix-popper-content-wrapper], [cmdk-root], [data-shortcuts-blocked]";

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
  const native = useNativeMode();
  const audio = useReaderAudio();
  const mark = useRef<HTMLSpanElement>(null);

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

  // Whether the card is open and shows this word: then it says the new state itself.
  const shows = useRef<string | null>(null);
  useLayoutEffect(() => {
    shows.current = entry ? splitMeaningKey(entry.key).lemma : null;
    return () => void (shows.current = null);
  }, [entry]);
  const isOpen = () => !!mark.current && !mark.current.closest("[inert]");
  const pressed = useRef(-Infinity);
  const actions = useWordActions(p.source, undefined, undefined, {
    quiet: useCallback((k: string) => isOpen() && shows.current === splitMeaningKey(k).lemma, []),
    onDone: (k, act) => p.onDone?.(act, k),
  });
  const does = actions.props(entry);
  // Also while a copy kept from before is read again: its buttons would act on an old state.
  const rereading = inspect.isStale && inspect.isFetching;
  // Undo acts on its save and not on the copy.
  const busy = !!does.busy || (rereading && !does.onUndo);
  const study = actions.senseStudy(entry);
  const { addDeck } = actions.deckChoice;

  /** False for the second press of a double tap. */
  const undoWent = useRef(-Infinity);
  const canUndo = !!does.onUndo;
  useLayoutEffect(() => {
    if (!canUndo) return;
    return () => void (undoWent.current = performance.now());
  }, [canUndo]);
  const take = (): boolean => {
    const now = performance.now();
    if (now - pressed.current < DOUBLE_TAP_MS) return false;
    pressed.current = now;
    return true;
  };
  const onAct = (act: CardAct) => {
    if (!take()) return;
    if (act === "relearn" && performance.now() - undoWent.current < LATE_UNDO_MS) return;
    if (act === "retry") return void inspect.refetch();
    const run = {
      add: does.onAddToAnki,
      learn: does.onLearnNext,
      know: does.onMarkKnown,
      relearn: does.onRelearn,
      undo: does.onUndo,
      unignore: does.onReset,
      followPractice: does.onReset,
      followAnki: does.onReset,
    }[act];
    run?.();
  };

  // Learn on a meaning goes once it is learned. The focus then stays at the meaning.
  const studied = useRef<{ button: Element; row: HTMLElement | null } | null>(null);
  useEffect(() => {
    const was = studied.current;
    if (!was || study?.busy || was.button.isConnected) return;
    studied.current = null;
    const now = document.activeElement;
    if ((now && now !== document.body) || !was.row?.isConnected) return;
    was.row.tabIndex = -1;
    was.row.focus({ preventScroll: true });
  });

  const onEscape = useEffectEvent((e: KeyboardEvent) => {
    if (!isOpen()) return;
    const card = mark.current?.closest(".k-sheet");
    if ([...document.querySelectorAll(OVER)].some((el) => el !== card)) return;
    if (step) backWord();
    // The sheet closes by Esc itself.
    else if (as === "region" && onClose) onClose();
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const hear = (e: KeyboardEvent) => onEscape(e);
    escapes.push(hear);
    return () => void escapes.splice(escapes.indexOf(hear), 1);
  }, []);

  // The speaker is on each tab, and the word is said once.
  const [isNew] = useState(() => {
    let last: string | null = null;
    return (k: string) => k !== last && ((last = k), true);
  });
  return (
    <>
      <span ref={mark} hidden />
      <WordCard
        entry={entry}
        entryFor={entry ? wordId : null}
        wordId={wordId}
        said={key}
        failed={failed}
        tab={at.tab}
        onTab={setTab}
        as={as}
        atPeek={p.atPeek ?? false}
        {...(onClose ? { onClose } : {})}
        {...(step ? { back: { label: step.from, onBack: backWord } } : {})}
        play={audio.wordButton(entry, { key: wordId, isNew })}
        peek={entry ? <WordPeek entry={entry} onOpenSentence={() => setTab("sentence")} /> : null}
        word={
          entry ? (
            <WordTab
              entry={entry}
              zipf={entry.zipf}
              onOpenWord={openWord}
              study={
                study
                  ? {
                      busy: study.busy || rereading,
                      onStudy: (row) => {
                        if (!take()) return;
                        const button = document.activeElement;
                        if (button?.closest(".card-sense-act"))
                          studied.current = { button, row: button.closest("li") };
                        study.onStudy(row);
                      },
                    }
                  : {}
              }
            />
          ) : null
        }
        sentence={
          entry ? (
            <SentenceTab
              entry={entry}
              sentence={step ? undefined : sentence}
              from={title ? { title, textId: entry.textId } : undefined}
            />
          ) : null
        }
        yours={entry ? <YourCardTab entry={entry} /> : null}
        footer={
          <WordCardFooter
            state={wordCardState({
              entry,
              error: failed ? inspect.error : null,
              native,
              busy,
              canUndo: !does.onUndo ? null : does.undoLabel ? "known" : "added",
              meaning: entry?.glosses[0],
              deck: addDeck?.deck,
            })}
            stateKey={wordId}
            onAct={onAct}
            deck={
              addDeck ? (
                <AddToAnki {...addDeck} label="New cards go to" disabled={busy} />
              ) : undefined
            }
          />
        }
      />
    </>
  );
}
