/**
 * The word card with its word loaded: the tabs, the foot and what its buttons do. `WordCardPane`
 * loads the word for the pages outside the reader, `ReaderCard` for the reader's page.
 */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type InspectorEntry, splitMeaningKey } from "@app/core";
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
import type { AddSource } from "../../services/profileTypes.js";
import { useWordActions } from "../useWordActions.js";
import { useCredited } from "./useCredited.js";
import { type FormSaid, WordPeek, WordTab } from "./WordTab.js";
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

export interface WordCardBodyProps {
  /** The word, or null while it loads and when it did not load. */
  entry: InspectorEntry | null;
  /** Names the word that was asked for. */
  wordId: string;
  /** The word as it was asked for: the head until the entry is here. */
  said: string;
  /** What was thrown when it did not load. */
  error: unknown;
  failed: boolean;
  onRetry(): void;
  /** A copy kept from before is read again: its buttons would act on an old state. */
  rereading: boolean;
  tab: CardTab;
  onTab(tab: CardTab): void;
  as: "sheet" | "region";
  atPeek?: boolean | undefined;
  onClose?: (() => void) | undefined;
  /** The way back from a word opened from the card. */
  back?: { label: string; onBack(): void } | undefined;
  onOpenWord(key: string): void;
  /** The page takes Esc itself, in its own order. */
  pageEscapes?: boolean;
  /** The deck that a new card goes to. */
  source: AddSource;
  /** What the page does after an action, as in `useWordActions`. */
  refresh?: Parameters<typeof useWordActions>[1];
  changed?: Parameters<typeof useWordActions>[2];
  onDone?: ((act: CardAct, key: string) => void) | undefined;
  /** The word as the page has it, where the page knows. */
  form?: FormSaid | null;
  /** Grammar of this word, where the page has the text's analysis. */
  grammar?: ReactNode;
  /** The Sentence tab. */
  sentence: ReactNode;
}

export function WordCardBody(p: WordCardBodyProps) {
  const { entry, wordId, failed, rereading, as, onClose, back } = p;
  // The word's own card says it too, before the app has read where the cards are.
  const nativeMode = useNativeMode();
  const native = nativeMode || entry?.anki.native === true;
  const audio = useReaderAudio();
  const mark = useRef<HTMLSpanElement>(null);

  // Whether the card is open and shows this word: then it says the new state itself.
  const shows = useRef<string | null>(null);
  useLayoutEffect(() => {
    shows.current = entry ? splitMeaningKey(entry.key).lemma : null;
    return () => void (shows.current = null);
  }, [entry]);
  const isOpen = () => !!mark.current && !mark.current.closest("[inert]");
  const pressed = useRef(-Infinity);
  const actions = useWordActions(p.source, p.refresh, p.changed, {
    quiet: useCallback((k: string) => isOpen() && shows.current === splitMeaningKey(k).lemma, []),
    onDone: (k, act) => p.onDone?.(act, k),
  });
  const does = actions.props(entry);
  const credited = useCredited(entry);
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
    if (act === "retry") return p.onRetry();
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
    if (!isOpen() || p.pageEscapes) return;
    const card = mark.current?.closest(".k-sheet");
    if ([...document.querySelectorAll(OVER)].some((el) => el !== card)) return;
    if (back) back.onBack();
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
        said={p.said}
        failed={failed}
        tab={p.tab}
        onTab={p.onTab}
        as={as}
        atPeek={p.atPeek ?? false}
        {...(onClose ? { onClose } : {})}
        {...(back ? { back } : {})}
        play={audio.wordButton(entry, { key: wordId, isNew })}
        peek={
          entry ? (
            <WordPeek entry={entry} form={p.form} onOpenSentence={() => p.onTab("sentence")} />
          ) : null
        }
        word={
          entry ? (
            <WordTab
              entry={entry}
              zipf={entry.zipf}
              onOpenWord={p.onOpenWord}
              grammar={p.grammar}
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
        sentence={entry ? p.sentence : null}
        yours={entry ? <YourCardTab entry={entry} /> : null}
        footer={
          <WordCardFooter
            state={wordCardState({
              entry,
              error: failed ? p.error : null,
              native,
              busy,
              canUndo: !does.onUndo ? null : does.undoLabel ? "known" : "added",
              meaning: entry?.glosses[0],
              deck: addDeck?.deck,
              credited,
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
