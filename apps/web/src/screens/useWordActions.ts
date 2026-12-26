/**
 * The word card's actions (Add to Anki or to my words with the deck picker, Learn next,
 * Mark known, Ignore, Follow your Anki card), shared by every screen that opens the inspector.
 */
import { type Query, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { type SenseCard, type WordChange, senseEntry, splitMeaningKey } from "@app/core";
import { type AddDeckChoice, type CardAct, deckName, useNativeMode, useToast } from "@app/ui";
import { useServices } from "../services/context.js";
import { errorText } from "../services/errors.js";
import { RUNGS } from "../shell/todayBadge.js";
import type { AddSource } from "../services/profileTypes.js";
import type { InspectorEntry, KnownUndo } from "../services/types.js";
import { useDeckChoice } from "./useDeckChoice.js";
import { forgetOldReads, tellLists, tellRead, tellUndone } from "./words/toldState.js";

/**
 * On a page that opens the next word after "I know it": whether it leaves this one. The card then
 * can't hold the Undo, so the toast does.
 */
export const CardMovesOn = createContext<(key: string) => boolean>(() => false);

interface ActionProps {
  /** A request is in flight. */
  busy?: boolean | undefined;
  addDeck?: AddDeckChoice | undefined;
  onAddToAnki?: (() => void) | undefined;
  /** Move the word's new card to the front of its deck (unsuspends it if needed). */
  onLearnNext?: (() => void) | undefined;
  onMarkKnown?: (() => void) | undefined;
  /** Drop a state set by hand, so the card's own applies again. */
  onReset?: (() => void) | undefined;
  /** Your own cards, a word marked known: its cards become new again ("Learn it again"). */
  onRelearn?: (() => void) | undefined;
  /** The word was just added or marked known: takes it back. */
  onUndo?: (() => void) | undefined;
  /** What was just done: "✓ Added" without it, else "✓ Known". */
  undoLabel?: string | undefined;
}

/** Names the word actions, so that a card opened again knows that one still runs. */
const WORD_ACT = ["word-act"];
const WORD_UNDO = [...WORD_ACT, "undo"];
const lemmaOf = (key: string) => splitMeaningKey(key).lemma;
/** A message can come after the person went on to another word, so it names its own. */
const about = (what: string, key: string) => `${what}: ${lemmaOf(key)}`;
/** The notes of a word's card and of its meanings' cards. */
const notesOf = (e: InspectorEntry) => [e, ...(e.senseCards ?? [])].flatMap((c) => c.anki.noteIds);
/** How long "✓ Added · Undo" (or "✓ Known · Undo") stays after the action. */
const UNDO_MS = 5000;

/** Cached views that show word states; refreshed after any word action. */
export const WORD_VIEWS = ["texts", "words", "learner", "textWords", "home", "practice", "reading"];

/**
 * Mutations for the inspector. `refresh` runs after a successful action, with the word's new
 * state when the action knows it (e.g. the reader plans its text again); the word lists and
 * summaries are marked stale either way. `changed` hears the word's new state at once, so a
 * screen can update every place the word shows. `quiet` is true for a word whose open card says its
 * new state itself: then there is no toast. A failure always has one. `onDone` hears each success and what
 * was done.
 */
export function useWordActions(
  source: AddSource,
  refresh?: (key: string, change: WordChange | undefined, act: CardAct) => Promise<unknown>,
  changed?: (key: string, change: WordChange, act: CardAct) => void,
  card: { quiet?: (key: string) => boolean; onDone?: (key: string, act: CardAct) => void } = {},
) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const movesOn = useContext(CardMovesOn);
  const say = (key: string, ...what: Parameters<typeof toast>) => {
    if (!card.quiet?.(key)) toast(...what);
  };
  const nativeMode = useNativeMode();
  // The word's own card says it too, before the app has read where the cards are.
  const isNative = (e: InspectorEntry | null) => nativeMode || e?.anki.native === true;
  // The open word card shows the new state at once, before its refetch comes back.
  const tell = (key: string, change: WordChange, act: CardAct) => {
    const patch = (d: InspectorEntry | null | undefined) =>
      d && d.key === key ? { ...d, state: change } : d;
    qc.setQueriesData<InspectorEntry | null>({ queryKey: ["inspect"] }, patch);
    qc.setQueriesData<InspectorEntry | null>({ queryKey: ["inspect-word"] }, patch);
    tellLists(qc, key, change);
    changed?.(key, change, act);
  };
  const deckChoice = useDeckChoice(source);
  // Talk's words go to Talk's deck: the add itself only tells a story from another text.
  const deck = source === "converse" ? deckChoice.deck : deckChoice.chosen;
  const deckOpts =
    source === "converse"
      ? { ...(deck ? { deck } : {}), from: source }
      : deck
        ? { deck }
        : undefined;

  /** Undo shows in the lists before it is saved. Returns what a failure calls. */
  const takeBack = async (key: string) => {
    await forgetOldReads(qc);
    return tellUndone(qc, key);
  };

  const done = async (act: CardAct, key: string, change?: WordChange) => {
    card.onDone?.(key, act);
    // Only this word's copies, and what still loads: another word's copy is true, and its
    // buttons stay on. A word merged into another one has two names and one note.
    const isCard = (q: Query) => q.queryKey[0] === "inspect" || q.queryKey[0] === "inspect-word";
    const entryOf = (q: Query) => q.state.data as InspectorEntry | null | undefined;
    const named = (d: InspectorEntry) => lemmaOf(d.key) === lemmaOf(key);
    const notes = new Set(
      qc
        .getQueryCache()
        .findAll({ predicate: isCard })
        .flatMap((q) => {
          const d = entryOf(q);
          return d && named(d) ? notesOf(d) : [];
        }),
    );
    const old = (q: Query) => {
      if (!isCard(q)) return false;
      const d = entryOf(q);
      return !d || named(d) || notesOf(d).some((id) => notes.has(id));
    };
    // A read that began before the save would come back after it as a new copy.
    await Promise.all([qc.cancelQueries({ predicate: old }), forgetOldReads(qc)]);
    // Before the card hears the new state, so that no old rung speaks for it.
    void qc.invalidateQueries({ queryKey: RUNGS });
    if (change) tell(key, change, act);
    // Only the word card's pane keeps its buttons off on an old copy, so elsewhere none is left.
    qc.removeQueries({ type: "inactive", predicate: (q) => old(q) && q.queryKey[1] !== "card" });
    await Promise.all([refresh?.(key, change, act), qc.invalidateQueries({ predicate: old })]);
    if (!change && act !== "undo") {
      const read = qc
        .getQueryCache()
        .findAll({ predicate: isCard })
        .map(entryOf)
        .find((d) => d?.key === key);
      await tellRead(qc, read, services.creditRung);
    }
    // The reader's own `refresh` has just refetched its page: not a second time.
    for (const k of WORD_VIEWS) {
      if (refresh && k === "reading") continue;
      void qc.invalidateQueries({ queryKey: [k] });
    }
  };

  // The mutations take the entry they act on as a variable, never "whatever is loaded now".
  // The word just added to my words, for a few seconds: its card offers Undo (native only).
  const [justAdded, setJustAdded] = useState<{ key: string; noteId: number } | null>(null);
  // The word just marked known, for a few seconds: Undo puts its cards back (native only).
  const [justKnown, setJustKnown] = useState<{ key: string; undo: KnownUndo } | null>(null);
  const addToAnki = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.addToAnki(e, deckOpts),
    onSuccess: async ({ deck, noteId }, e) => {
      say(
        e.key,
        about(isNative(e) ? "Added to your words" : "Added to Anki", e.key),
        deckName(deck),
      );
      if (isNative(e) && services.removeWord) setJustAdded({ key: e.key, noteId });
      await done("add", e.key, "learning");
    },
    onError: (err, e) =>
      toast(
        about(isNative(e) ? "Could not add the word" : "Could not add to Anki", e.key),
        errorText(err),
      ),
  });
  const learnNext = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.learnNext(e),
    onSuccess: async (_r, e) => {
      // Also with the card open: the line of a word that you are learning stays the same.
      toast(about("Marked to learn next", e.key));
      await done("learn", e.key);
    },
    onError: (err, e) => toast(about("Could not move the card", e.key), errorText(err)),
  });
  const markKnown = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.markKnown(e, deckOpts),
    onSuccess: async ({ addedToDeck, undo }, e) => {
      if (undo && services.undoKnown) setJustKnown({ key: e.key, undo });
      // Undo on the toast too: a word list moves on to the next word, and the card with it.
      const tellIt = movesOn(e.key)
        ? toast
        : (...what: Parameters<typeof toast>) => say(e.key, ...what);
      tellIt(
        about("Marked as known", e.key),
        addedToDeck
          ? `${isNative(e) ? "Added to your words" : "Added to Anki"}, ${deckName(addedToDeck)}`
          : undefined,
        // Undo only where it really undoes: your own cards (Anki's cards change in Anki).
        undo && services.undoKnown
          ? { label: "Undo", onAct: () => undoKnown.mutate({ key: e.key, undo }) }
          : undefined,
      );
      await done("know", e.key, "known");
    },
    onError: (err, e) => toast(about("Could not mark the word as known", e.key), errorText(err)),
  });
  const resetState = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.resetWordState(e.key),
    onSuccess: async (_r, e) => {
      say(
        e.key,
        about(
          e.state === "known"
            ? "Not marked as known anymore"
            : e.state === "ignored"
              ? "Not ignored anymore"
              : isNative(e)
                ? "Following your practice here"
                : "Following your Anki card",
          e.key,
        ),
      );
      const act =
        e.state === "ignored"
          ? "unignore"
          : isNative(e)
            ? "followPractice"
            : ("followAnki" as const);
      await done(act, e.key);
    },
    onError: (err, e) => toast(about("Could not reset the word", e.key), errorText(err)),
  });
  const undo = useMutation({
    mutationKey: WORD_UNDO,
    mutationFn: (added: { key: string; noteId: number }) => services.removeWord!(added.noteId),
    onMutate: (added) => takeBack(added.key),
    onSuccess: async (_r, added) => {
      setJustAdded((cur) => (cur?.noteId === added.noteId ? null : cur));
      say(added.key, about("Taken out of your words", added.key));
      await done("undo", added.key);
    },
    onError: (e, { key }, again) => {
      toast(about("Could not undo", key), errorText(e));
      again?.();
      void qc.invalidateQueries({ queryKey: ["words"] });
    },
  });
  const undoKnown = useMutation({
    mutationKey: WORD_UNDO,
    mutationFn: (k: { key: string; undo: KnownUndo }) => services.undoKnown!(k.undo),
    onMutate: (k) => takeBack(k.key),
    onSuccess: async (_r, k) => {
      setJustKnown((cur) => (cur?.undo === k.undo ? null : cur));
      say(k.key, about("Not marked as known anymore", k.key));
      await done("undo", k.key);
    },
    onError: (e, { key }, again) => {
      toast(about("Could not undo", key), errorText(e));
      again?.();
      void qc.invalidateQueries({ queryKey: ["words"] });
    },
  });
  const relearn = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.relearnWord!(e),
    onSuccess: async (_r, e) => {
      say(e.key, about("Back to learning", e.key), "It comes back with your new words.");
      await done("relearn", e.key, "learning");
    },
    onError: (err, e) => toast(about("Could not change the word", e.key), errorText(err)),
  });
  // Of every screen, also of a card that was closed with its action still running.
  const acting = useMutationState({
    filters: { mutationKey: WORD_ACT, status: "pending" },
    select: (m) => ({
      word: lemmaOf((m.state.variables as { key: string }).key),
      undo: m.options.mutationKey?.[1] === "undo",
    }),
  });
  /** An action on this word runs: it ends when the word is read again. */
  const busyWith = (key: string | undefined) =>
    key !== undefined && acting.some((a) => a.word === lemmaOf(key));
  // Undo needs only what its save gave, so it does not wait for the word to be read again.
  const undoing = (key: string) => acting.some((a) => a.undo && a.word === lemmaOf(key));
  // Undo stays until the word is read again, and 5 seconds from then: its place is taken by
  // buttons that need the word's new state.
  const addedBusy = busyWith(justAdded?.key);
  const knownBusy = busyWith(justKnown?.key);
  useEffect(() => {
    if (!justAdded || addedBusy) return;
    const t = setTimeout(() => setJustAdded(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [justAdded, addedBusy]);
  useEffect(() => {
    if (!justKnown || knownBusy) return;
    const t = setTimeout(() => setJustKnown(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [justKnown, knownBusy]);

  return {
    deckChoice,
    /**
     * Study on a meaning's row of `entry`'s card (your own cards): a meaning with no card gets one,
     * a card not studied yet is studied first.
     */
    senseStudy(entry: InspectorEntry | null) {
      if (!entry?.senseCards) return undefined;
      return {
        busy: busyWith(entry.key),
        onStudy: (row: SenseCard) => {
          const e = senseEntry(entry, row);
          if (row.anki.status === "absent") addToAnki.mutate(e);
          else learnNext.mutate(e);
        },
      };
    },
    /** The actions on `entry`. */
    props(entry: InspectorEntry | null): ActionProps {
      const canUndo = !!entry && (justKnown?.key === entry.key || justAdded?.key === entry.key);
      return {
        busy: canUndo ? undoing(entry.key) : busyWith(entry?.key),
        addDeck: deckChoice.addDeck,
        onAddToAnki: () => entry && addToAnki.mutate(entry),
        onLearnNext: () => entry && learnNext.mutate(entry),
        onMarkKnown: () => entry && markKnown.mutate(entry),
        onReset: () => entry && resetState.mutate(entry),
        ...(isNative(entry) && services.relearnWord
          ? { onRelearn: () => entry && relearn.mutate(entry) }
          : {}),
        ...(entry && justKnown?.key === entry.key
          ? { onUndo: () => undoKnown.mutate(justKnown), undoLabel: "✓ Known" }
          : {
              onUndo:
                entry && justAdded?.key === entry.key ? () => undo.mutate(justAdded) : undefined,
            }),
      };
    },
  };
}
